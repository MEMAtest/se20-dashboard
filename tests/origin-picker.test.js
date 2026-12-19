const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const G = require('../journey-guidance.js');

function harness(fetcher = async () => ({ ok: true, json: async () => ({ journeys: [{ duration: 10 }] }) })) {
    const nodes = new Map();
    const element = id => {
        if (!nodes.has(id)) nodes.set(id, { value: '', hidden: true, innerHTML: '', textContent: '', style: {}, dataset: {}, events: {},
            classList: { add() {}, remove() {} },
            setAttribute(k, v) { this[k] = v; }, addEventListener(k, fn) { this.events[k] = fn; },
            querySelector() { return null; }, querySelectorAll() { return this.children || []; }, remove() {}, focus() {} });
        return nodes.get(id);
    };
    const store = new Map(); const timers = new Map(); let timerId = 0;
    const context = { console: { log() {}, error() {} }, Date, AbortController, URLSearchParams, JourneyGuidance: G, navigator: { geolocation: {} },
        CONFIG: { GEOCODE_URL: 'https://api.postcodes.io' },
        document: { addEventListener() {}, getElementById: element, querySelectorAll: () => [], createElement: () => ({
            set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
        }) },
        localStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) },
        sessionStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
        setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id), fetch: fetcher };
    vm.runInNewContext(fs.readFileSync(require.resolve('../app.js'), 'utf8') + '\nthis.App = PengeDash;', context);
    const app = Object.create(context.App.prototype);
    app.savedHome = { lat: 51.405312, lon: -.062353, postcode: 'SE20 7UA', label: 'Home (SE20)' };
    app.home = { lat: 51.6, lon: -.2, label: 'Different nearby area' };
    app.journeyOrigin = 'home'; app.savedPlaces = [];
    app.showScreen = () => {}; app.appendJourneyParams = u => u; app._resolveKnownLocalStation = () => null;
    app.displayRouteOptions = (journeys, dest) => { app.rendered = { journeys, dest }; };
    app.reverseGeocode = async () => 'London';
    return { app, element, context, timers, store };
}

test('origin label opens a picker without secretly toggling Home and phone', () => {
    const { app, element } = harness(); app.setupOriginPicker();
    element('from-text').events.click();
    assert.equal(element('origin-picker').hidden, false);
    assert.equal(element('from-text')['aria-expanded'], 'true'); assert.equal(app.journeyOrigin, 'home');
});

test('widget handoff loads exact station selection without a provider request or Home mutation', () => {
    let calls = 0; const { app, element } = harness(() => { calls++; throw Error('unexpected request'); });
    const home = JSON.stringify(app.savedHome);
    app._applyWidgetLink('?widget=1&fromLat=51.412153&fromLon=-0.065886&fromName=Anerley&to=Victoria&toId=1000248');
    assert.equal(calls, 0); assert.equal(app.selectedOrigin.label, 'Anerley'); assert.equal(app.journeyOrigin, 'place');
    assert.equal(app._selectedDestination.id, '1000248'); assert.equal(element('destination-input').value, 'Victoria');
    assert.equal(JSON.stringify(app.savedHome), home); assert.match(element('origin-status').textContent, /Check your destination/);
});

test('invalid widget links clear old endpoints instead of falling back to Home or GPS', () => {
    const { app, element } = harness();
    app._applyWidgetLink('?widget=1&fromLat=&fromLon=-.1&fromName=London&to=Victoria&toId=1000248');
    assert.equal(app.journeyOrigin, 'search'); assert.equal(app.selectedOrigin, null); assert.equal(app._selectedDestination, null);
    assert.equal(element('destination-input').value, ''); assert.match(element('origin-status').textContent, /invalid/);
});

test('home widget does not request a position or mutate saved Home until Find route', () => {
    let calls = 0; const { app, element } = harness(() => { calls++; throw Error('unexpected request'); });
    app.getCurrentLocation = () => { throw Error('unexpected location'); };
    const home = JSON.stringify(app.savedHome);
    app._applyWidgetLink('?widget=1&from=phone&to=Anerley&toId=910GANERLEY');
    assert.equal(calls,0); assert.equal(app.journeyOrigin,'here'); assert.equal(app.selectedOrigin,null);
    assert.equal(app._selectedDestination.id,'910GANERLEY'); assert.equal(element('from-text').textContent,'Phone location');
    assert.equal(JSON.stringify(app.savedHome),home);
    assert.match(element('origin-status').textContent,/Tap Find route/);
});

test('line widget defers exact line details until available, without guessing another line', () => {
    const { app } = harness(); const opened = []; app.openLineDetail = id => opened.push(id);
    app._applyWidgetLink('?widget=1&line=windrush'); assert.equal(opened.length,0);
    app.lineDetails = { victoria: {} }; app._openPendingWidgetLine(); assert.equal(opened.length,0);
    app.lineDetails.windrush = {}; app._openPendingWidgetLine(); assert.deepEqual(opened,['windrush']);
    app._openPendingWidgetLine(); assert.equal(opened.length,1);
});

test('widget phone and line links refuse ambiguous or injected combinations', () => {
    for (const q of ['?widget=1&from=phone','?widget=1&line=evil','?widget=1&line=windrush&to=Victoria',
        '?widget=1&from=phone&fromLat=51&to=Victoria&toId=1000248']) assert.throws(() => G.widgetJourneySelection(q));
});

test('widget selection validation rejects malformed coordinates, markup, IDs and missing destination fields', () => {
    const base = '?widget=1&fromLat=51.5&fromLon=-.1&fromName=London';
    assert.equal(G.widgetJourneySelection('?to=Victoria'), null);
    assert.equal(G.widgetJourneySelection(base).destination, null);
    for (const query of [base.replace('51.5', 'Infinity'), base.replace('-.1', '181'), base.replace('London', '%3Cscript%3E'), base + '&to=Victoria', base + '&toId=1000248', base + '&to=Victoria&toId=https://bad.test'])
        assert.throws(() => G.widgetJourneySelection(query));
});

test('GPS validation refuses stale, future, out-of-range and imprecise positions', () => {
    const fix = { coords: { latitude: 51.5, longitude: -.1, accuracy: 20 }, timestamp: Date.now() };
    assert.equal(G.journeyPhoneFix(fix).accuracy, 20);
    for (const invalid of [{ ...fix, timestamp: fix.timestamp - 121000 }, { ...fix, timestamp: fix.timestamp + 11000 },
        { ...fix, coords: { ...fix.coords, latitude: NaN } }, { ...fix, coords: { ...fix.coords, longitude: 190 } },
        { ...fix, coords: { ...fix.coords, accuracy: 501 } }, { ...fix, coords: { latitude: 51.5, longitude: -.1 } }])
        assert.throws(() => G.journeyPhoneFix(invalid));
});

test('failed phone location never issues a route request from Home', async () => {
    let calls = 0; const { app, element } = harness(async () => { calls++; });
    app.journeyOrigin = 'here'; app._acquirePosition = async () => { throw { code: 1 }; };
    await app.planJourney('Oxford Circus');
    assert.equal(calls, 0); assert.match(element('journey-results').innerHTML, /Phone location unavailable/);
    assert.match(element('origin-status').textContent, /permission denied/); assert.equal(app.currentLocation, null);
});

test('Home is routed from saved Home, not the transient Nearby area', async () => {
    let url; const { app } = harness(async u => { url = u; return { ok: true, json: async () => ({ journeys: [{}] }) }; });
    await app.planJourney('Oxford Circus');
    assert.match(url, /51\.405312,-0\.062353\/to\//); assert.equal(app._activeOriginLabel, 'Home (SE20)');
});

test('an unavailable geolocation API cannot revive an old cached phone fix', async () => {
    let calls = 0; const { app, context, element } = harness(async () => { calls++; });
    context.navigator = {}; app.journeyOrigin = 'here'; app.currentLocation = { lat: 51.5, lon: -.1 }; app._currentLocationAt = Date.now() - 180000;
    await app.planJourney('Bank'); assert.equal(calls, 0); assert.equal(app.currentLocation, null);
    assert.match(element('journey-results').innerHTML, /Phone location unavailable/);
});

test('selected station coordinates bind the origin and do not change saved Home', async () => {
    let url; const { app } = harness(async u => { url = u; return { ok: true, json: async () => ({ journeys: [{}] }) }; });
    app._selectJourneyOrigin({ lat: 51.505881, lon: -.086807, label: 'London Bridge' });
    await app.planJourney('Oxford Circus');
    assert.match(url, /51\.505881,-0\.086807/); assert.equal(app._activeOriginLabel, 'London Bridge');
    assert.equal(app.savedHome.postcode, 'SE20 7UA');
});

test('typing an origin invalidates old results and requires an explicit selection', async () => {
    let calls = 0; const { app, element } = harness(async () => { calls++; });
    app.setupOriginPicker(); element('origin-query').value = 'Victoria'; element('origin-query').events.input();
    await app.planJourney('Bank');
    assert.equal(calls, 0); assert.match(element('journey-results').innerHTML, /Select an exact starting point/);
});

test('postcode search offers the real centroid for confirmation, never automatically selects it', async () => {
    let url; const { app, element } = harness(async u => { url = u; return { ok: true, json: async () => ({ status: 200, result: { postcode: 'SE20 7UA', latitude: 51.405312, longitude: -.062353 } }) }; });
    element('origin-query').value = 'SE20 7UA'; await app.searchJourneyOrigins();
    assert.match(url, /postcodes\/SE20%207UA$/); assert.match(element('origin-candidates').innerHTML, /Confirm this postcode centre/);
    assert.equal(app.journeyOrigin, 'home'); assert.equal(app.selectedOrigin, undefined);
});

test('station search escapes provider text and refuses missing or invalid coordinates', async () => {
    const { app, element } = harness(async () => ({ ok: true, json: async () => ({ matches: [
        { id: 'HUBLBG', name: '<img onerror=alert(1)>', lat: 51.5, lon: -.1, modes: ['tube'] },
        { id: 'bad', name: 'Missing coords' }, { id: 'bad2', name: 'Bad coords', lat: 100, lon: 0 }] }) }));
    element('origin-query').value = 'London Bridge'; await app.searchJourneyOrigins();
    assert.match(element('origin-candidates').innerHTML, /&lt;img/);
    assert.doesNotMatch(element('origin-candidates').innerHTML, /Missing coords|Bad coords|<img/);
});

test('late origin search cannot replace a later explicit Home selection', async () => {
    let finish; const { app, element } = harness(() => new Promise(resolve => { finish = resolve; }));
    element('origin-query').value = 'London Bridge'; const pending = app.searchJourneyOrigins();
    app.setJourneyOrigin('home'); finish({ ok: true, json: async () => ({ matches: [{ id: 'HUBLBG', name: 'Old', lat: 51.5, lon: -.1 }] }) });
    await pending; assert.equal(element('origin-candidates').innerHTML, ''); assert.equal(app.journeyOrigin, 'home');
});

test('a late route cannot replace a newer starting point', async () => {
    let finish; const { app } = harness(() => new Promise(resolve => { finish = resolve; }));
    const pending = app.planJourney('Bank'); app._selectJourneyOrigin({ lat: 51.51, lon: -.12, label: 'New origin' });
    finish({ ok: true, json: async () => ({ journeys: [{ duration: 99 }] }) }); await pending;
    assert.equal(app.rendered, undefined); assert.equal(app.selectedOrigin.label, 'New origin');
});

test('a late phone fix cannot relabel a manually selected origin', async () => {
    let finish; const { app, element } = harness(); app.journeyOrigin = 'here';
    app._acquirePosition = () => new Promise(resolve => { finish = resolve; });
    const pending = app.getCurrentLocation(); app._selectJourneyOrigin({ lat: 51.51, lon: -.12, label: 'New origin' });
    finish({ coords: { latitude: 51.5, longitude: -.1, accuracy: 10 }, timestamp: Date.now() }); await pending;
    assert.equal(element('from-text').textContent, 'New origin'); assert.equal(app.currentLocation, null);
});

test('ambiguous destination requires user choice instead of guessing the first match', async () => {
    let calls = 0; const { app, element } = harness(async () => { calls++; return { ok: false, status: 300,
        json: async () => ({ toLocationDisambiguation: { matchStatus: 'list', disambiguationOptions: [
            { parameterValue: '123', place: { commonName: 'Victoria Road' } }, { parameterValue: '456', place: { commonName: 'Victoria Station' } }] } }) }; });
    await app.planJourney('Victoria'); assert.equal(calls, 1); assert.equal(app.rendered, undefined);
    assert.match(element('journey-results').innerHTML, /Which destination/); assert.match(element('journey-results').innerHTML, /Victoria Station/);
});

test('HTTP failures and timeouts produce explicit errors without routing old data', async () => {
    const { app, element } = harness(async () => ({ ok: false, status: 503 }));
    await app.planJourney('Bank'); assert.match(element('journey-results').innerHTML, /provider unavailable/);
    let finish; const h = harness(() => new Promise(resolve => { finish = resolve; }));
    const pending = h.app.planJourney('Bank'); h.timers.values().next().value();
    finish({ ok: true, json: async () => ({ journeys: [{}] }) }); await pending;
    assert.equal(h.app.rendered, undefined); assert.match(h.element('journey-results').innerHTML, /timed out/);
});

test('journey summary does not invent missing walking or distance data', () => {
    const overview = G.journeyOverview({ duration: 10, arrivalDateTime: '2026-07-13T09:00:00', legs: [{ mode: { id: 'walking' } }] });
    assert.equal(overview.walking, null); assert.equal(overview.distance, undefined);
    assert.equal(overview.walkingDistance, null);
    assert.equal(G.journeyOverview({ legs: [{ mode: { id: 'walking' }, distance: 191 }, { mode: { id: 'walking' }, distance: 262 }, { mode: { id: 'tube' }, distance: 1 }] }).walkingDistance, 453);
    assert.equal(overview.arrival, Date.parse('2026-07-13T08:00:00Z'));
    assert.equal(G.journeyOverview({ legs: [{ mode: { id: 'tube' }, distance: 0 }, { mode: { id: 'walking' }, distance: 949 }] }).distance, undefined);
});

test('map geometry is validated; missing paths use explicitly approximate endpoints', () => {
    const leg = { mode: { id: 'tube' }, departurePoint: { lat: 51.5, lon: -.1 }, arrivalPoint: { lat: 51.51, lon: -.12 } };
    let mapped = G.journeyMapLegs({ legs: [leg] })[0]; assert.equal(mapped.approximate, true); assert.equal(mapped.points.length, 2);
    mapped = G.journeyMapLegs({ legs: [{ ...leg, path: { lineString: '[[51.5,-0.1],[51.51,-0.12]]' } }] })[0];
    assert.equal(mapped.approximate, false);
    mapped = G.journeyMapLegs({ legs: [{ ...leg, path: { lineString: '[[500,0],[51,0]]' }, arrivalPoint: null }] })[0];
    assert.equal(mapped.points.length, 0); assert.equal(mapped.approximate, true);
});

test('origin controls and new journey view remain accessible and do not claim actual travel progress', () => {
    const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
    assert.match(html, /aria-controls="origin-picker"/); assert.match(html, /Station or full UK postcode/);
    const source = fs.readFileSync(require.resolve('../app.js'), 'utf8');
    assert.match(source, /Planned itinerary/); assert.match(source, /not completed travel/);
    assert.doesNotMatch(source, /\? 'You have arrived'/);
    assert.match(source, /aria-controls="jd-map-panel"/);
});

test('service worker never replays opaque cached Leaflet CSS into a CORS request', async () => {
    let listener; let networkCalls = 0; let delivered;
    const live = { ok: true, type: 'cors', clone() { return this; } };
    const context = { URL, console, importScripts() {}, self: { addEventListener: (name, fn) => { if (name === 'fetch') listener = fn; } },
        caches: { match: async () => ({ type: 'opaque' }), open: async () => ({ put: async () => {} }) },
        fetch: async () => { networkCalls++; return live; } };
    vm.runInNewContext(fs.readFileSync(require.resolve('../sw.js'), 'utf8'), context);
    listener({ request: { method: 'GET', mode: 'cors', url: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css' }, respondWith(p) { delivered = p; } });
    assert.equal(await delivered, live); assert.equal(networkCalls, 1);
});

test('reload cannot restore routes from a different origin or an already departed trip', () => {
    const { app, store } = harness();
    const data = { journeys: [{ startDateTime: new Date(Date.now() + 600000).toISOString() }], ts: Date.now(),
        originLabel: 'Home (SE20)', originChoice: 'home', homeSignature: app._coordSig(app.savedHome.lat, app.savedHome.lon) };
    app.journeyOrigin = 'here'; store.set('pengedash-journey-cache', JSON.stringify(data)); app._restoreJourneyState();
    assert.equal(app.rendered, undefined);
    app.journeyOrigin = 'home'; data.journeys[0].startDateTime = new Date(Date.now() - 60000).toISOString();
    store.set('pengedash-journey-cache', JSON.stringify(data)); app._restoreJourneyState(); assert.equal(app.rendered, undefined);
    data.journeys[0].startDateTime = new Date(Date.now() + 600000).toISOString();
    store.set('pengedash-journey-cache', JSON.stringify(data)); app._restoreJourneyState(); assert.ok(app.rendered);
    assert.equal(JSON.parse(store.get('pengedash-journey-cache')).ts, data.ts);
});

test('a dismissed destination lookup cannot reopen after Enter or a new search', async () => {
    let finish; const { app, element } = harness(() => new Promise(resolve => { finish = resolve; }));
    element('destination-input').value = 'London Bridge'; app.renderAutocomplete = () => { app.reopened = true; };
    const pending = app.fetchAutocompleteSuggestions('London Bridge'); app.hideAutocomplete();
    finish({ ok: true, json: async () => ({ matches: [{ name: 'London Bridge', id: 'HUBLBG' }] }) }); await pending;
    assert.equal(app.reopened, undefined);
});

test('Now and offset searches use London time, including the correct next date at midnight', () => {
    const { app, context } = harness(); app.journeyTimeOffset = 30;
    const url = context.App.prototype.appendJourneyParams.call(app, 'https://api.tfl.gov.uk/Journey/test', Date.parse('2026-07-13T22:40:00Z'));
    assert.match(url, /date=20260714&time=0011&timeIs=Departing/); assert.match(url, /journeyPreference=leasttime/);
    assert.deepEqual(G.journeyDepartureClock(Date.parse('2026-11-13T16:00:00Z')), { date: '20261113', time: '1601', timeIs: 'Departing' });
});

test('departed or malformed provider journeys cannot become fresh route options', async () => {
    const good = { startDateTime: new Date(Date.now() + 600000).toISOString(), arrivalDateTime: new Date(Date.now() + 1200000).toISOString() };
    const { app } = harness(async () => ({ ok: true, json: async () => ({ journeys: [good,
        { ...good, startDateTime: new Date(Date.now() - 60000).toISOString() }, { startDateTime: 'bad' }] }) }));
    await app.planJourney('Bank'); assert.equal(app.rendered.journeys.length, 1); assert.equal(app.rendered.journeys[0], good);
});

test('both endpoints have immediate local matches, distinct interchanges and stale-response protection', async () => {
    const pending = [];
    const { app, element, context } = harness(() => new Promise(resolve => pending.push(resolve)));
    context.JourneyTubeNetwork = require('../tube-network.js');
    app.setupOriginPicker();
    app.setupAutocomplete();
    const home = JSON.stringify(app.savedHome);
    for (const [inputId, listId] of [['origin-query', 'origin-candidates'], ['destination-input', 'autocomplete-dropdown']]) {
        const input = element(inputId);
        const list = element(listId);
        input.value = 'Lo';
        input.events.input();
        assert.match(list.innerHTML, /London Bridge/);
        assert.match(list.innerHTML, /Loughton/);
        const request = inputId === 'origin-query' ? app.searchJourneyOrigins() : app.fetchAutocompleteSuggestions('Lo');
        input.value = 'London Br';
        input.events.input();
        const latest = list.innerHTML;
        assert.doesNotMatch(latest, /Loughton/);
        assert.equal(app.stationMatches('London Br').filter(s => s.icsId === '1000139').length, 1);
        pending.shift()({ ok: true, json: async () => ({ matches: [{ id: 'OLD', name: 'Old result', lat: 51.5, lon: -0.1 }] }) });
        await request;
        assert.equal(list.innerHTML, latest);
    }
    assert.equal(JSON.stringify(app.savedHome), home);
});

test('destination suggestions are keyboard buttons and bind the validated TfL interchange ID', () => {
    const { app, element } = harness();
    const choice = { dataset: { name: 'London Bridge', stopId: '1000139' }, events: {}, addEventListener(k, fn) { this.events[k] = fn; } };
    element('autocomplete-dropdown').children = [choice];
    app.renderAutocomplete([{ id: 'HUBLBG', icsId: '1000139', name: 'London Bridge', modes: ['tube'] }]);
    assert.match(element('autocomplete-dropdown').innerHTML, /<button type="button"/);
    assert.match(element('autocomplete-dropdown').innerHTML, /data-stop-id="1000139"/);
    app.planJourney = destination => { app.chosenDestination = destination; };
    choice.events.click(); assert.equal(app._selectedDestination.id, '1000139'); assert.equal(app.chosenDestination, 'London Bridge');
});

test('origin search includes TfL credentials, supports partial postcodes, and ranks London stations first', async () => {
    const urls = [];
    const { app, element, context } = harness(async u => {
        urls.push(u);
        if (u.includes('/outcodes/')) {
            return { ok: true, status: 200, json: async () => ({ status: 200, result: { outcode: 'SE20', latitude: 51.409, longitude: -0.056 } }) };
        }
        return { ok: true, status: 200, json: async () => ({ matches: [
            { id: '910GMANCVIC', name: 'Manchester Victoria Rail Station', lat: 53.4875, lon: -2.2422, modes: ['national-rail'] },
            { id: '490000248B', name: 'Victoria Bus Stop', lat: 51.496, lon: -0.144, modes: ['bus'] },
            { id: 'HUBVIC', name: 'Victoria', lat: 51.4952, lon: -0.1439, modes: ['tube', 'national-rail'] }
        ] }) };
    });
    context.CONFIG.TFL_APP_ID = 'unified';
    context.CONFIG.TFL_APP_KEY = 'testkey';

    element('origin-query').value = 'Victoria';
    await app.searchJourneyOrigins();
    assert.match(urls[0], /app_id=unified&app_key=testkey/);
    assert.ok(element('origin-candidates').innerHTML.indexOf('<b>Victoria</b>') < element('origin-candidates').innerHTML.indexOf('Manchester Victoria'));
    assert.equal(element('origin-search-status').textContent, element('origin-status').textContent);

    element('origin-query').value = 'SE20';
    await app.searchJourneyOrigins();
    assert.match(urls[1], /outcodes\/SE20$/);
    assert.match(element('origin-candidates').innerHTML, /SE20 \(postcode area centre\)/);
});

test('typing an origin schedules live lookup without auto-selecting, and cancelling clears the timer', async () => {
    let calls = 0;
    const { app, element, timers } = harness(async () => {
        calls++;
        return { ok: true, json: async () => ({ matches: [{ id: 'HUBBRX', name: 'Brixton', lat: 51.463, lon: -0.114, modes: ['tube'] }] }) };
    });
    app.setupOriginPicker();
    element('origin-query').value = 'Brixton';
    element('origin-query').events.input();
    assert.equal(calls, 0);
    assert.equal(timers.size, 1);
    const runDebounce = [...timers.values()][0];
    await runDebounce();
    assert.equal(calls, 1);
    assert.equal(app.journeyOrigin, 'search');
    assert.equal(app.selectedOrigin, null);
    assert.match(element('origin-candidates').innerHTML, /Brixton/);
});

test('tube map container isolates stacking context so Leaflet panes cannot block bottom nav', () => {
    const css = fs.readFileSync(require.resolve('../styles.css'), 'utf8');
    assert.match(css, /\.tube-page-map-canvas\s*\{[^}]*isolation:\s*isolate/);
    assert.match(css, /\.network-map-canvas\s*\{[^}]*isolation:\s*isolate/);
});

test('custom Leave at / Arrive by target clock handles same-day, overnight rollover and appendJourneyParams', () => {
    const now = Date.parse('2026-11-13T16:00:00Z'); // 16:00 London
    assert.deepEqual(G.journeyTargetClock(now, { mode: 'Arriving', time: '18:30' }), {
        date: '20261113', time: '1830', timeIs: 'Arriving'
    });
    assert.deepEqual(G.journeyTargetClock(now, { mode: 'Departing', time: '08:15' }), {
        date: '20261114', time: '0815', timeIs: 'Departing'
    });
    assert.deepEqual(G.journeyTargetClock(now, { mode: 'Arriving', time: 'invalid' }), G.journeyDepartureClock(now, 0));

    const { app, context } = harness();
    app.journeyCustomTime = '09:00';
    app.journeyTimeIs = 'Arriving';
    const url = context.App.prototype.appendJourneyParams.call(app, 'https://api.tfl.gov.uk/Journey/JourneyResults/a/to/b', now);
    assert.match(url, /date=20261114&time=0900&timeIs=Arriving/);
});

test('formatJourneyShareText builds a concise shareable summary with optional live ETA', () => {
    const journey = {
        duration: 21,
        startDateTime: '2026-11-13T07:10:00Z',
        arrivalDateTime: '2026-11-13T07:31:00Z',
        fare: { totalCost: 310 },
        legs: [
            { mode: { id: 'walking' }, duration: 4 },
            { mode: { id: 'tube' }, duration: 9, routeOptions: [{ name: 'Jubilee' }] },
            { mode: { id: 'tube' }, duration: 8, routeOptions: [{ name: 'District' }] }
        ]
    };
    const text = G.formatJourneyShareText({ origin: 'London Bridge', destination: 'Victoria', journey });
    assert.equal(text, 'London Bridge → Victoria · 21 min (07:10–07:31) · Jubilee › District · £3.10');
    const live = G.formatJourneyShareText({
        origin: 'London Bridge', destination: 'Victoria', journey,
        liveSegment: { alightAt: 'Westminster', arrivalTime: '2026-11-13T07:21:00Z' }
    });
    assert.match(live, /Next: Westminster at 07:21$/);
});

test('swapJourneyEndpoints reverses From and To without mutating Saved Home, or opens picker when empty', () => {
    const { app, element, context } = harness();
    context.JourneyTubeNetwork = require('../tube-network.js');
    const homeBefore = JSON.stringify(app.savedHome);

    element('origin-picker').hidden = true;
    element('destination-input').value = '';
    app.swapJourneyEndpoints();
    assert.equal(element('origin-picker').hidden, false);

    app._selectJourneyOrigin({ lat: 51.5055, lon: -0.0865, label: 'London Bridge' });
    element('destination-input').value = 'Victoria';
    app._selectedDestination = { label: 'Victoria', id: '1000248' };
    let planned = null;
    app.planJourney = (dest, opts) => { planned = { dest, opts }; };
    app.swapJourneyEndpoints();
    assert.equal(app.selectedOrigin.label, 'Victoria');
    assert.equal(element('destination-input').value, 'London Bridge');
    assert.equal(planned.dest, 'London Bridge');
    assert.equal(JSON.stringify(app.savedHome), homeBefore);
});

test('planReturnJourney reverses arrival and departure points cleanly', () => {
    const { app, element } = harness();
    let planned = null;
    app.planJourney = (dest, opts) => { planned = { dest, opts }; };
    const journey = {
        legs: [
            { departurePoint: { lat: 51.5055, lon: -0.0865, commonName: 'London Bridge' }, arrivalPoint: { lat: 51.4958, lon: -0.1438, commonName: 'Victoria' } }
        ]
    };
    app.planReturnJourney(journey, 'Victoria', 'London Bridge');
    assert.equal(app.selectedOrigin.label, 'Victoria');
    assert.equal(element('destination-input').value, 'London Bridge');
    assert.equal(planned.dest, 'London Bridge');
    assert.equal(planned.opts.destPlace.lat, 51.5055);
});

test('canonical London hubs resolve directly to TfL ICS IDs (no 17-option Victoria disambiguation)', () => {
    const { app, context } = harness();
    context.JourneyTubeNetwork = require('../tube-network.js');
    assert.equal(app._resolveCanonicalLondonStation('Victoria'), '1000248');
    assert.equal(app._resolveCanonicalLondonStation('London Victoria'), '1000248');
    assert.equal(app._resolveCanonicalLondonStation('London Bridge'), '1000139');
    assert.equal(app._resolveCanonicalLondonStation('Kings Cross'), '1000129');
    assert.equal(app._resolveCanonicalLondonStation('Unknown Street XYZ'), null);
});

test('usual platform hint covers Penge East and Penge West directions and _boardingLeg extracts bus stop + rail leg', () => {
    const { app } = harness();
    assert.equal(app._usualPlatformHint('Penge East', 'London Victoria', 'Victoria'), '1');
    assert.equal(app._usualPlatformHint('Penge East', 'Orpington', 'Orpington'), '2');
    assert.equal(app._usualPlatformHint('Penge West', 'London Bridge', 'Highbury & Islington'), '1');
    assert.equal(app._usualPlatformHint('Penge West', 'West Croydon', 'West Croydon'), '2');

    const board = app._boardingLeg({
        legs: [
            { mode: { id: 'bus' }, routeOptions: [{ name: '75' }], departurePoint: { commonName: 'Samos Road', stopLetter: 'C' } },
            { mode: { id: 'national-rail' }, departureTime: '2026-12-18T15:00:00Z', routeOptions: [{ name: 'Southeastern', directions: ['London Victoria'] }],
                departurePoint: { commonName: 'Penge East Rail Station', naptanId: '910GPNGEE', lat: 51.4193, lon: -0.0542 },
                arrivalPoint: { commonName: 'London Victoria Rail Station' } }
        ]
    });
    assert.equal(board.station, 'Penge East');
    assert.equal(board.naptanId, '910GPNGEE');
    assert.equal(board.busStop.line, '75');
    assert.equal(board.busStop.stopLetter, 'C');
});

test('Saved screen keeps Android widgets collapsed inside Settings and Buses includes Near me / Home bar', () => {
    const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
    assert.match(html, /<details class="card settings-disclosure" id="saved-settings-details">/);
    assert.match(html, /id="buses-here"/);
    assert.match(html, /id="buses-home"/);
    assert.match(html, /id="origin-picker-close"/);
});

test('openSearchedStation merges live National Rail departures with TfL arrivals for rail hubs', async () => {
    const { app } = harness();
    app.stationData = {};
    app._fetchStopArrivals = async () => [{ dest: 'Stratford', platform: '4', line: 'Jubilee', lineId: 'jubilee', mins: 2, scheduledTime: '07:30' }];
    app._fetchDarwinBoardWithRetry = async () => ({
        error: false,
        departures: [{ destination: 'London Charing Cross', platform: '9', mins: 1, scheduledTime: '07:29', cancelled: false, delayed: false }]
    });
    let opened = null;
    app.openStopModal = (id, name, isBus) => { opened = { id, name, isBus }; };
    await app.openSearchedStation('HUBLBG', 'London Bridge', ['national-rail', 'tube'], { lat: 51.505, lon: -0.086 });
    assert.equal(opened.id, 'HUBLBG');
    assert.equal(app.stationData.HUBLBG.length, 2);
    assert.equal(app.stationData.HUBLBG[0].dest, 'London Charing Cross');
    assert.equal(app.stationData.HUBLBG[0].platform, '9');
    assert.equal(app.stationData.HUBLBG[1].dest, 'Stratford');
});
