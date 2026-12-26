const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

function loadAppClass() {
    const context = {
        document: {
            addEventListener() {},
            createElement() { return { set textContent(v) { this.innerHTML = String(v); }, innerHTML: '' }; }
        },
        L: { divIcon: x => x }
    };
    vm.runInNewContext(read('app.js') + '\nthis.App = PengeDash;', context);
    return context.App;
}

test('navigation places Tube map directly after Buses and before Lines on desktop and mobile', () => {
    const html = read('index.html');
    const topMatch = html.match(/<nav class="top-tabs"[\s\S]*?<\/nav>/);
    const botMatch = html.match(/<nav class="bottom-nav"[\s\S]*?<\/nav>/);
    assert.ok(topMatch && botMatch);
    const screensOf = block => [...block.matchAll(/data-screen="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(screensOf(topMatch[0]), ['plan', 'nearby', 'buses', 'tube', 'lines']);
    assert.deepEqual(screensOf(botMatch[0]), ['plan', 'nearby', 'buses', 'tube', 'lines', 'saved']);
});

test('service worker uses v3 tile cache for OSM France, CyclOSM, and Esri without CARTO API-key tiles', () => {
    const sw = read('sw.js');
    assert.match(sw, /TILE_CACHE = 'penge-dash-tiles-v3'/);
    assert.match(sw, /tile-cyclosm\.openstreetmap\.fr/);
    assert.match(sw, /server\.arcgisonline\.com/);
    assert.match(sw, /tile\.openstreetmap\.fr/);
    assert.doesNotMatch(sw, /basemaps\.cartocdn\.com/);
});

test('buildModeStrip renders walking duration, inline rail platform slot, and connecting leg cadence slot', () => {
    const App = loadAppClass();
    const app = Object.create(App.prototype);
    const journey = {
        legs: [
            { mode: { id: 'walking' }, duration: 13 },
            { mode: { id: 'overground' }, duration: 18, routeOptions: [{ name: 'Windrush', lineIdentifier: { id: 'windrush' } }], departurePoint: { naptanId: '910GANERLEY' } },
            { mode: { id: 'tube' }, duration: 9, routeOptions: [{ name: 'Jubilee', lineIdentifier: { id: 'jubilee' } }], departurePoint: { naptanId: '940GZZLUCWR' } }
        ]
    };
    const html = app.buildModeStrip(journey, null, '1');
    assert.match(html, /🚶 13 min/);
    assert.match(html, /Windrush<span class="jp-strip-plat"><b class="rc-plat-badge--usual">P1<\/b><\/span>/);
    assert.match(html, /Jubilee<span class="jp-leg-freq" data-stop-id="940GZZLUCWR" data-line-id="jubilee" data-mode="tube"><\/span>/);
});

test('_flattenNearbyBuses preserves stop letter indicator and station name', () => {
    const App = loadAppClass();
    const app = Object.create(App.prototype);
    app.nearbyBusStops = [{ id: '490003152M', name: 'Anerley / The Mitre', indicator: 'M', towards: 'Peckham', distance: 160 }];
    app.busStopData = {
        '490003152M': [{ line: '197', lineId: '197', dest: 'Peckham', direction: 'inbound', mins: 5, due: Date.now() + 300000, vehicleId: 'VEH1' }]
    };
    const rows = app._flattenNearbyBuses();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].stopName, 'Anerley / The Mitre');
    assert.equal(rows[0].stopIndicator, 'M');
    assert.equal(rows[0].walk, 2);
});

test('_localLineIds derives closest lines from nearbyStations and falls back to SE20 lines', () => {
    const App = loadAppClass();
    const app = Object.create(App.prototype);
    app._networkLines = [{ id: 'windrush' }, { id: 'jubilee' }, { id: 'southern' }, { id: 'tram' }];
    app.nearbyStations = [{ lines: [{ id: 'jubilee' }], modes: ['tube'] }];
    assert.deepEqual([...app._localLineIds()], ['jubilee']);
    app.nearbyStations = [];
    assert.deepEqual([...app._localLineIds()], ['windrush', 'southern', 'tram']);
});

test('_groupNearbyBusesByStop groups arrivals by closest stop with stop letters', () => {
    const App = loadAppClass();
    const app = Object.create(App.prototype);
    app.nearbyBusStops = [
        { id: 'STOP_B', name: 'Anerley / The Mitre', indicator: 'B', towards: 'Peckham', distance: 240 },
        { id: 'STOP_M', name: 'Anerley / The Mitre', indicator: 'M', towards: 'Croydon', distance: 120 }
    ];
    app.busStopData = {
        STOP_B: [{ line: '197', lineId: '197', dest: 'Peckham', direction: 'inbound', mins: 8, due: Date.now() + 480000, vehicleId: 'V1' }],
        STOP_M: [
            { line: '356', lineId: '356', dest: 'Shirley', direction: 'outbound', mins: 2, due: Date.now() + 120000, vehicleId: 'V2' },
            { line: '75', lineId: '75', dest: 'Croydon', direction: 'outbound', mins: 4, due: Date.now() + 240000, vehicleId: 'V3' }
        ]
    };
    const groups = [...app._groupNearbyBusesByStop()];
    assert.equal(groups.length, 2);
    assert.equal(groups[0].indicator, 'M');
    assert.equal(groups[0].rows.length, 2);
    assert.equal(groups[1].indicator, 'B');
    assert.equal(groups[1].rows.length, 1);
});

test('personal commute defaults work to Canary Wharf and adapts weather/bike proficiency', () => {
    const App = loadAppClass();
    const app = Object.create(App.prototype);
    const def = app._defaultWorkPlace();
    assert.match(def.label, /Canary Wharf/);
    assert.equal(def.postcode, 'E14 5AB');
    assert.equal(app._commuteGreeting(9), 'Good morning');
    assert.equal(app._commuteGreeting(15), 'Good afternoon');
    assert.equal(app._commuteGreeting(21), 'Good evening');
    app.currentWeather = { temp: 11, rainChance: 70, windSpeed: 8, icon: '🌧️' };
    assert.match(app._bikeWeatherNudge(), /Rain 70%/);
    app.currentWeather = { temp: 14, rainChance: 10, windSpeed: 6, icon: '🌤️' };
    assert.match(app._bikeWeatherNudge(), /Dry & calm/);
});

test('index.html exposes Buses grouping toggle, bike pace pills, and plan favourite-line alert bar', () => {
    const html = read('index.html');
    assert.match(html, /id="buses-view-soonest"/);
    assert.match(html, /id="buses-view-grouped"/);
    assert.match(html, /id="journey-bike-row"/);
    assert.match(html, /id="plan-fav-alert"/);
    assert.match(html, /id="map-style-switch"/);
    assert.match(html, /id="nearby-map-peek"/);
});

test('_formatDistance and _buildMapTooltipHtml include exact walk time, distance, and live departures', () => {
    const App = loadAppClass();
    const app = Object.create(App.prototype);
    app.home = { isCurrentLocation: false };
    assert.equal(app._formatDistance(420), '420 m');
    assert.equal(app._formatDistance(1280), '1.3 km (0.8 mi)');
    const tt = app._buildMapTooltipHtml({
        name: 'Norwood Junction',
        walk: 16,
        distMeters: 1280,
        isBus: false,
        deps: [{ dest: 'London Bridge', platform: '3', mins: 4 }]
    });
    assert.match(tt, /Norwood Junction/);
    assert.match(tt, /~16 min walk · 1\.3 km \(0\.8 mi\) from Home/);
    assert.match(tt, /London Bridge P3/);
    assert.match(tt, /4 min/);
});
