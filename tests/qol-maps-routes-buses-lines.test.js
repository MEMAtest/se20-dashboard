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

test('service worker uses v2 tile cache for Esri and OSM without CARTO API-key tiles', () => {
    const sw = read('sw.js');
    assert.match(sw, /TILE_CACHE = 'penge-dash-tiles-v2'/);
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
