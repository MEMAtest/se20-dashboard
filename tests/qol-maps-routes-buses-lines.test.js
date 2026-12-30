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
    assert.match(html, /j-ico-walk[\s\S]*?<\/svg> 13 min/);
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

test('_londonFareWindow classifies London peak, off-peak, weekends, and 20-min off-peak wait tips', () => {
    const App = loadAppClass();
    const app = Object.create(App.prototype);
    // Monday 2026-12-21 08:15 UTC (GMT = London time in December)
    const amPeak = app._londonFareWindow(Date.parse('2026-12-21T08:15:00Z'));
    assert.equal(amPeak.isPeak, true);
    assert.equal(amPeak.label, 'Peak');
    assert.equal(amPeak.waitForOffPeakMins, 0);

    // Monday 09:20 -> 10 min until 09:30 off-peak drop
    const amWait = app._londonFareWindow(Date.parse('2026-12-21T09:20:00Z'));
    assert.equal(amWait.isPeak, true);
    assert.equal(amWait.waitForOffPeakMins, 10);
    assert.equal(amWait.nextOffPeakClock, '09:30');

    // Monday 10:00 -> Off-peak
    const midday = app._londonFareWindow(Date.parse('2026-12-21T10:00:00Z'));
    assert.equal(midday.isPeak, false);
    assert.equal(midday.label, 'Off-peak');

    // Monday 18:50 -> 10 min until 19:00 off-peak drop
    const pmWait = app._londonFareWindow(Date.parse('2026-12-21T18:50:00Z'));
    assert.equal(pmWait.isPeak, true);
    assert.equal(pmWait.waitForOffPeakMins, 10);
    assert.equal(pmWait.nextOffPeakClock, '19:00');

    // Saturday 08:30 -> Off-peak
    const sat = app._londonFareWindow(Date.parse('2026-12-26T08:30:00Z'));
    assert.equal(sat.isPeak, false);
    assert.equal(sat.label, 'Off-peak');
});

test('_fetchCargoBikeRoute converts BRouter GeoJSON into a cargo-bike Journey with elevation and GPX/Maps links', async () => {
    const context = {
        document: {
            addEventListener() {},
            createElement() { return { set textContent(v) { this.innerHTML = String(v); }, innerHTML: '' }; }
        },
        L: { divIcon: x => x },
        AbortSignal: globalThis.AbortSignal,
        fetch: async () => ({
            ok: true,
            json: async () => ({
                features: [{
                    properties: { 'track-length': '15200', 'total-time': '2460', 'filtered ascend': '8' },
                    geometry: { coordinates: [[-0.0566, 51.4053, 32], [-0.0209, 51.5051, 14]] }
                }]
            })
        })
    };
    vm.runInNewContext(read('app.js') + '\nthis.App = PengeDash;', context);
    const app = Object.create(context.App.prototype);
    const j = await app._fetchCargoBikeRoute(
        { label: 'SE20', lat: 51.4053, lon: -0.0566 },
        { label: 'Canary Wharf', lat: 51.5051, lon: -0.0209 },
        'trekking'
    );
    assert.equal(j.isCargoBike, true);
    assert.equal(j.duration, 41);
    assert.equal(j.cargoMeta.km, '15.2');
    assert.equal(j.cargoMeta.ascendM, 8);
    assert.match(j.cargoMeta.gpxUrl, /format=gpx/);
    assert.match(j.cargoMeta.gmapsUrl, /travelmode=bicycling/);
    assert.deepEqual(JSON.parse(j.legs[0].path.lineString), [[51.4053, -0.0566], [51.5051, -0.0209]]);
});

test('journeyTargetClock supports explicit Tomorrow (dayOffset: 1) and explicit YYYY-MM-DD dates', () => {
    const JourneyGuidance = require('../journey-guidance.js');
    // 02:20 AM London time on 2026-12-27:
    const earlyMorning = Date.parse('2026-12-27T02:20:00Z');
    // Today 08:00 (dayOffset 0) -> same day 20261227
    const today8 = JourneyGuidance.journeyTargetClock(earlyMorning, { mode: 'Departing', time: '08:00', dayOffset: 0 });
    assert.equal(today8.date, '20261227');
    assert.equal(today8.time, '0800');
    // Tomorrow 08:00 (dayOffset 1) -> next day 20261228 even though 08:00 > 02:20
    const tomorrow8 = JourneyGuidance.journeyTargetClock(earlyMorning, { mode: 'Departing', time: '08:00', dayOffset: 1 });
    assert.equal(tomorrow8.date, '20261228');
    assert.equal(tomorrow8.time, '0800');
    assert.equal(tomorrow8.timeIs, 'Departing');
    // Explicit calendar date + Arriving
    const explicit = JourneyGuidance.journeyTargetClock(earlyMorning, { mode: 'Arriving', time: '09:30', date: '2026-12-30' });
    assert.equal(explicit.date, '20261230');
    assert.equal(explicit.time, '0930');
    assert.equal(explicit.timeIs, 'Arriving');
});

test('Quick Time Bar, Timeline Scrubber, ambient background motion, and WCAG pause control exist in HTML/CSS', () => {
    const html = read('index.html');
    const css = read('styles.css');
    assert.match(html, /id="quick-time-bar"/);
    assert.match(html, /data-qt-day="1" data-qt-time="08:00"/);
    assert.match(html, /id="time-scrubber-panel"/);
    assert.match(html, /id="ambient-transit-bg"/);
    assert.match(html, /id="motion-toggle-btn"/);
    assert.match(css, /prefers-reduced-motion:\s*no-preference/);
    assert.match(css, /body\.motion-paused/);
    assert.match(css, /#journey-results-head,\s*#journey-results\s*\{\s*scroll-margin-top:/);
});

test('_stationCatchability distinguishes Too late, Leave now, and Leave in Xm using configurable boarding buffer', () => {
    const store = {};
    const context = {
        localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
        document: { addEventListener() {} }
    };
    vm.runInNewContext(read('app.js') + '\nthis.App = PengeDash;', context);
    const app = Object.create(context.App.prototype);

    // Default buffer = 2 min, walk = 10 min => needed = 12 min
    assert.equal(app._boardingBuffer(), 2);
    assert.deepEqual({ ...app._stationCatchability(1, 10) }, { tier: 'too-late', label: 'Too late', catchable: false });
    assert.deepEqual({ ...app._stationCatchability(11, 10) }, { tier: 'too-late', label: 'Too late', catchable: false });
    assert.deepEqual({ ...app._stationCatchability(12, 10) }, { tier: 'leave-now', label: 'Leave now', catchable: true });
    assert.deepEqual({ ...app._stationCatchability(15, 10) }, { tier: 'leave-now', label: 'Leave now', catchable: true });
    assert.deepEqual({ ...app._stationCatchability(19, 10) }, { tier: 'leave-in', label: 'Leave in 7m', catchable: true });

    // Custom buffer = 0 min, walk = 10 min => 10 min is Leave now, 19 min is Leave in 9m
    store['pengedash-board-buffer'] = '0';
    assert.equal(app._boardingBuffer(), 0);
    assert.equal(app._stationCatchability(10, 10).tier, 'leave-now');
    assert.equal(app._stationCatchability(19, 10).label, 'Leave in 9m');

    // Custom buffer = 5 min, walk = 10 min => 14 min is Too late, 15 min is Leave now
    store['pengedash-board-buffer'] = '5';
    assert.equal(app._stationCatchability(14, 10).tier, 'too-late');
    assert.equal(app._stationCatchability(15, 10).tier, 'leave-now');
});

test('_jIcon returns bespoke 24px SVG pictograms and editorial Nearby/Saved/Lines controls exist', () => {
    const context = { document: { addEventListener() {} } };
    vm.runInNewContext(read('app.js') + '\nthis.App = PengeDash;', context);
    const app = Object.create(context.App.prototype);
    for (const kind of ['rail', 'tube', 'overground', 'tram', 'bus', 'cargo-bike', 'walk', 'home', 'pin', 'clock', 'route', 'unavailable', 'alert']) {
        const svg = app._jIcon(kind, 16);
        assert.match(svg, /^<svg class="j-ico j-ico-[a-z-]+" width="16" height="16" viewBox="0 0 24 24"/);
    }
    const html = read('index.html');
    assert.match(html, /id="nearby-view-switch"/);
    assert.match(html, /id="saved-seg-tabs"/);
    assert.match(html, /id="clear-recents-btn"/);
    assert.match(html, /id="buffer-toggle-btn"/);
    assert.match(html, /class="ed-coral-arc"/);
});

test('_noTrainsReason distinguishes Birkbeck Sunday no-service, late-night no-more-trains, and genuine outages', () => {
    const context = { document: { addEventListener() {} } };
    vm.runInNewContext(read('app.js') + '\nthis.App = PengeDash;', context);
    const app = Object.create(context.App.prototype);

    // Sunday 21:00 London time -> Birkbeck reports no Sunday service
    const sunEve = Date.parse('2026-12-27T21:00:00Z');
    assert.match(app._noTrainsReason({ crs: 'BIK', name: 'Birkbeck' }, { now: sunEve }), /No trains running today/i);

    // Late night 01:15 London time -> No more trains tonight
    const lateNight = Date.parse('2026-12-28T01:15:00Z');
    assert.match(app._noTrainsReason({ crs: 'ANZ', name: 'Anerley' }, { now: lateNight }), /No more trains tonight/i);

    // Daytime Monday 10:00 checked empty -> No trains running right now
    const monMorning = Date.parse('2026-12-28T10:00:00Z');
    assert.match(app._noTrainsReason({ crs: 'ANZ', name: 'Anerley' }, { checked: true, now: monMorning }), /No trains running right now/i);

    // Daytime Monday 10:00 unchecked error -> Live times unavailable
    assert.match(app._noTrainsReason({ crs: 'ANZ', name: 'Anerley' }, { board: { error: true }, checked: false, now: monMorning }), /Live times unavailable/i);
});

test('_reverseGeocodeStreet resolves road and postcode district from Nominatim and CSS locks horizontal swipe overflow', async () => {
    const context = {
        document: { addEventListener() {} },
        AbortSignal: globalThis.AbortSignal,
        fetch: async () => ({
            ok: true,
            json: async () => ({ address: { road: 'Tremaine Road', postcode: 'SE20 7UA' } })
        })
    };
    vm.runInNewContext(read('app.js') + '\nthis.App = PengeDash;', context);
    const app = Object.create(context.App.prototype);
    const info = await app._reverseGeocodeStreet(51.4085, -0.0568);
    assert.equal(info.road, 'Tremaine Road');
    assert.equal(info.label, 'Tremaine Road, SE20');

    const css = read('styles.css');
    assert.match(css, /overflow-x:\s*clip;/);
    assert.match(css, /overscroll-behavior-x:\s*none;/);
});

test('worker.js validates UK coordinates and caches reverse-geocode JSON responses', async () => {
    const src = read('worker.js');
    assert.match(src, /\/api\/reverse-geocode/);
    assert.match(src, /caches\.default/);
    assert.match(src, /env\.ASSETS\.fetch\(request\)/);
    assert.match(read('wrangler.jsonc'), /"main":\s*"worker\.js"/);
    assert.match(read('wrangler.jsonc'), /"run_worker_first":\s*\["\/api\/\*"\]/);
    assert.match(read('wrangler.jsonc'), /"observability":/);
});

test('_renderLiveJourneyScreen renders both schedule-estimated and live-vehicle-tracked states without ReferenceError', () => {
    const content = { innerHTML: '', querySelectorAll: () => [] };
    const context = {
        document: {
            addEventListener() {},
            createElement() { return { set textContent(v) { this.innerHTML = String(v); }, innerHTML: '' }; },
            getElementById: id => id === 'journey-live-content' ? content : null
        },
        JourneyGuidance: require('../journey-guidance.js')
    };
    vm.runInNewContext(read('app.js') + '\nthis.App = PengeDash;', context);
    const app = Object.create(context.App.prototype);
    app._refreshLiveJourneyData = () => {};
    app._journeyDetailOrigin = 'Home (SE20)';
    app._lastDestination = 'Canary Wharf';
    const now = Date.now();
    app._journeyDetailGuidance = {
        helper: context.JourneyGuidance,
        segments: [
            { mode: 'bus', kind: 'ride', fromName: 'Avenue Road', toName: 'Kent House', lineName: '358', lines: [{ id: '358', name: '358' }], stopCount: 4, durationMinutes: 6, departureTime: new Date(now - 60000).toISOString(), arrivalTime: new Date(now + 300000).toISOString() }
        ]
    };
    app._renderLiveJourneyScreen();
    assert.match(content.innerHTML, /ON THE BUS/);
    assert.match(content.innerHTML, /ESTIMATED SCHEDULE POSITION/);

    app._journeyLiveTrack = {
        index: 0, verified: true, statusText: 'LIVE — VEHICLE TRACKED',
        currentStop: 'Anerley Road', stopsRemaining: 2, totalStops: 4, minsToTarget: 3, etaClock: '21:40', updatedAt: now
    };
    app._renderLiveJourneyScreen();
    assert.match(content.innerHTML, /LIVE — VEHICLE TRACKED/);
    assert.match(content.innerHTML, /Now near <b>Anerley Road<\/b>/);
    assert.match(content.innerHTML, /2 \/ 4 STOPS/);
});

test('Buses groups by route per stop with next-2 arrivals, Nearby respects Tube filter on Live departures, and maxBusStops >= 10', () => {
    const App = loadAppClass();
    const app = Object.create(App.prototype);
    app.nearbyBusStops = [
        { id: 'S1', name: 'Felmingham Road', indicator: 'BC', towards: 'Anerley', distance: 157 },
        { id: 'S2', name: 'Anerley / the Mitre', indicator: 'B', towards: 'Crystal Palace', distance: 231 }
    ];
    app.busStopData = {
        S1: [
            { line: '356', lineId: '356', dest: 'Shirley', direction: 'outbound', mins: 4, due: Date.now() + 240000, vehicleId: 'V1' },
            { line: '356', lineId: '356', dest: 'Shirley', direction: 'outbound', mins: 14, due: Date.now() + 840000, vehicleId: 'V2' },
            { line: '356', lineId: '356', dest: 'Shirley', direction: 'outbound', mins: 26, due: Date.now() + 1560000, vehicleId: 'V3' }
        ],
        S2: [
            { line: '157', lineId: '157', dest: 'Crystal Palace', direction: 'inbound', mins: 5, due: Date.now() + 300000, vehicleId: 'V4' }
        ]
    };
    const groups = app._groupNearbyBusesByStop();
    assert.equal(groups.length, 2);
    assert.equal(groups[0].name, 'Felmingham Road');
    assert.equal(groups[0].rows.length, 1);
    const html = app._busRowHtml(groups[0].rows[0], { compactStop: true });
    assert.match(html, /Then: 14 min · 26 min/);

    // Verify CONFIG.NEARBY.maxBusStops is at least 10 so main stops aren't dropped
    assert.match(read('config.js'), /maxBusStops:\s*10/);
});

test('Canonical suburban icsIds, saved Home swap resolution, GPX fallback, and 3-leg compact schematic work', () => {
    const context = {
        document: { addEventListener() {} },
        JourneyGuidance: require('../journey-guidance.js')
    };
    vm.runInNewContext(read('app.js') + '\nthis.App = PengeDash;', context);
    const app = Object.create(context.App.prototype);

    // Verified TfL suburban station ICS IDs
    assert.equal(app._resolveCanonicalLondonStation('Croydon'), '1001089');
    assert.equal(app._resolveCanonicalLondonStation('East Croydon'), '1001089');
    assert.equal(app._resolveCanonicalLondonStation('Bromley South'), '1001037');
    assert.equal(app._resolveCanonicalLondonStation('Orpington'), '1001220');
    assert.equal(app._resolveCanonicalLondonStation('Clapham Junction'), '1001069');

    // Home / saved place resolution for Swap & To field
    app.savedHome = { label: 'Home (SE20)', postcode: 'SE20', lat: 51.405312, lon: -0.0566 };
    app.homeLabel = () => 'Home (SE20)';
    app.savedPlaces = [];
    const homeResolved = app._resolveSavedPlaceByLabel('Home (SE20)');
    assert.ok(homeResolved && homeResolved.isHome);
    assert.equal(homeResolved.lat, 51.405312);
    assert.equal(homeResolved.lon, -0.0566);

    // Client-side GPX fallback produces valid GPX 1.1 data URL from TfL cycle leg geometry
    const gpx = app._buildGpxDataUrl({
        legs: [{
            mode: { id: 'cycle' },
            departurePoint: { lat: 51.4053, lon: -0.0566, commonName: 'Home' },
            arrivalPoint: { lat: 51.5051, lon: -0.0209, commonName: 'Canary Wharf' },
            path: { lineString: JSON.stringify([[51.4053, -0.0566], [51.45, -0.04], [51.5051, -0.0209]]) }
        }]
    }, 'Canary Wharf');
    assert.match(gpx, /^data:application\/gpx\+xml;charset=utf-8,/);
    const decoded = decodeURIComponent(gpx.split(',')[1]);
    assert.match(decoded, /<gpx version="1\.1"/);
    assert.match(decoded, /lat="51\.405300" lon="-0\.056600"/);

    // 3-leg schematic applies compact class & no stray Updating routes emoji
    const src = read('app.js');
    assert.match(src, /jd-schematic\$\{items\.length >= 3 \? ' compact' : ''\}/);
    assert.doesNotMatch(src, /Updating routes… 🔄/);
});
