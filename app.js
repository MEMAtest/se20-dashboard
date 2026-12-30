// Penge Dash SE20 - Main Application

const PLATFORM_DIRECTIONS = {
    pnw: { '1': '→ London Br / Highbury & Islington', '2': '→ West Croydon / Crystal Palace' },
    pne: { '1': '→ Victoria / Brixton / London Br', '2': '→ Orpington / Beckenham Jct' },
    bkb: { '1': '→ Beckenham Jct / Elmers End', '2': '→ Crystal Palace / Wimbledon' },
    anr: { '1': '→ Highbury & Islington / London Br', '2': '→ West Croydon / Crystal Palace' }
};

// The 6 named Overground lines (TfL rename, late 2024)
const OVERGROUND_LINES = ['liberty', 'lioness', 'mildmay', 'suffragette', 'weaver', 'windrush'];

// Display name + CSS class per line id (Overground + common National Rail TOCs)
const LINE_META = {
    'liberty':     { name: 'Liberty',     class: 'overground' },
    'lioness':     { name: 'Lioness',     class: 'overground' },
    'mildmay':     { name: 'Mildmay',     class: 'overground' },
    'suffragette': { name: 'Suffragette', class: 'overground' },
    'weaver':      { name: 'Weaver',      class: 'overground' },
    'windrush':    { name: 'Windrush',    class: 'overground' },
    'jubilee':     { name: 'Jubilee',     class: 'jubilee' },
    'northern':    { name: 'Northern',    class: 'northern' },
    'victoria':    { name: 'Victoria',    class: 'victoria' },
    'elizabeth':   { name: 'Elizabeth',   class: 'elizabeth' },
    'central':     { name: 'Central',     class: 'central' },
    'district':    { name: 'District',    class: 'district' },
    'bakerloo':    { name: 'Bakerloo',    class: 'bakerloo' },
    'piccadilly':  { name: 'Piccadilly',  class: 'piccadilly' },
    'dlr':         { name: 'DLR',         class: 'dlr' },
    'southern':     { name: 'Southern',     class: 'southern' },
    'southeastern': { name: 'Southeastern', class: 'southeastern' },
    'thameslink':   { name: 'Thameslink',   class: 'thameslink' },
    'tram':         { name: 'Tram',         class: 'tram' }
};

class PengeDash {
    constructor() {
        this.isRefreshing = false;
        this.stationData = {}; // Store all departures for modal
        this.home = null;              // {lat, lon, postcode, label, isDefault}
        this.savedPlaces = [];         // [{label, postcode, lat, lon}]
        this.favStations = [];         // [{id, name, modes, isBus}] — pinned live boards
        this.nearbyStations = [];      // dynamic stations (relocated homes)
        this.nearbyBusStops = [];      // dynamic bus stops (relocated homes)
        this.lineStatusData = {};      // {id: {status, reason, disruption, name}}
        this.workPlace = null;         // {label, postcode, lat, lon} — commute destination
        this.pinnedTrain = null;       // {lat, lon, name, scheduledTime, dest} — tracked service
        this.crowdingData = {};        // {stationId: {level, pct}} — TfL live station busyness
        this._crowdingAt = 0;          // last crowding fetch (5-min cache)
        this.init();
    }

    init() {
        // Load persisted home + saved places before anything renders
        this.loadHome();
        this.loadSavedPlaces();
        this.seedDefaultSavedPlace();   // keep SE20 tappable even after GPS relocates
        this.loadFavStations();
        this.loadWork();                // commute destination (Home ⇄ Work)
        this.loadPinnedTrain();         // tracked-service strip
        this.loadCachedNearby();
        this.updateHeaderLocation();

        // Auto dark mode (8pm - 6am)
        this.updateTheme();
        setInterval(() => this.updateTheme(), 60000);

        // Offline detection
        this.setupOfflineDetection();

        // Navigation (top tabs + bottom nav) and shell links
        this.setupNav();
        this.setupShellLinks();
        this.setupNetworkMaps();
        this.setupNearbyLocation();

        // Modals (next-trains + generic detail)
        this.createModal();
        this.setupBusTracker();

        // Live-ticking countdowns (bus surfaces + tracker)
        this._startCountdownTicker();

        // Journey planner controls (where-to, chips, filters)
        this.setupJourneyPlanner();

        // Reload/app-switch shouldn't lose a search someone just made — re-render
        // it from sessionStorage if still fresh (never re-fetches).
        this._restoreJourneyState();

        // Settings + saved/recents (Saved screen)
        this.setupSettings();
        this.renderSavedPlaces();
        this.renderRecents();

        // Commute quick-boards + pinned-train strip (P1)
        this.renderCommuteCard();
        this.renderPinnedStrip();

        // Station search + favourite stations (Nearby screen)
        this.setupStationSearch();
        this.fetchFavArrivals();

        // Map (Leaflet) — guarded if library/offline
        this.initMap();

        // Reflect saved home in the journey "from" label
        this.applyHomeToJourney();
        this._applyWidgetLink(window.location.search);
        if (window.location.hash === '#tube') this.showScreen('tube');

        // Nearby placeholder until detection completes
        this.renderNearbyNow(this.nearbyStations.length === 0);

        // Live now board: paint the last saved boards instantly (times are clock
        // times, so they stay honest), then fetch fresh ones straight away.
        this.loadLiveNowCache();
        this.renderLiveNow();
        this.fetchLiveNow();

        // Initial data load
        this.refreshAll();

        // Detect nearby (all homes) — feeds the map + Nearby screen.
        // When cache exists, render it immediately; refreshAll() above already
        // fetches live arrivals via fetchActiveTransit (no duplicate fetch here).
        if (this.nearbyStations.length === 0) {
            this.detectNearbyForHome();
        } else {
            this.updateMap();
            this.renderNearbyNow();
        }

        // Auto-refresh intervals
        this.setupAutoRefresh();

        // Ask for the device's location on open — the whole app follows GPS when
        // granted, falling back to the saved home (SE20) when denied. Non-blocking
        // so it runs after the first paint above.
        this.initGeolocation();
    }

    // ==================== NAVIGATION (screens) ====================
    setupNav() {
        this.currentScreen = 'plan';
        this._scrollPositions = {};        // per-screen remembered scrollY
        this._navigatingFromPop = false;   // true while replaying a popstate — never re-push
        // Boot entry uses replaceState so the very first Back exits the app
        // instead of landing on a phantom "plan" entry it can never get past.
        try { history.replaceState({ screen: 'plan' }, ''); } catch (e) { /* ignore */ }
        window.addEventListener('popstate', (e) => {
            this._navigatingFromPop = true;
            const state = e.state || { screen: 'plan' };
            // journeyIndex is only a valid pointer into _lastJourneys when it was
            // stamped for the SAME result set that's currently in memory — a fresh
            // search or replan replaces _lastJourneys wholesale, so a positional
            // index from an older entry (reachable via native Forward, or Back past
            // a since-replaced search) can silently point at the wrong journey.
            // 'journey-live' entries share this exact check — never a second,
            // separately-maintained validation path.
            const isJourneyFlow = state.screen === 'journey' || state.screen === 'journey-live';
            const journey = isJourneyFlow ? this._resolveJourneyFromHistory(state) : null;
            if (state.screen === 'line' && this.lineDetails?.[state.lineId]) {
                this.openLineDetail(state.lineId);
            } else if (state.screen === 'station' && this._stationHubRefs?.has(state.stationId)) {
                this.openStationHub(this._stationHubRefs.get(state.stationId));
            } else if (journey) {
                // Restore the detail view from the journeys already in memory — no re-fetch.
                this.showJourneyDetail(journey, state.destination, { returnScreen: state.returnScreen, originLabel: state.originLabel });
                if (state.screen === 'journey-live') this.startLiveJourney();
            } else {
                // Can't safely resolve this entry (stale/out-of-range/no cache) — never
                // show a blank journey screen. Fall back to results/plan, and repair
                // this history slot in place so landing on it again (native Forward,
                // or another Back) replays the same safe fallback instead of a blank one.
                const fallback = isJourneyFlow ? 'plan' : ['line', 'station'].includes(state.screen) ? 'lines' : (state.screen || 'plan');
                this.showScreen(fallback);
                try { history.replaceState({ screen: fallback }, ''); } catch (err) { /* ignore */ }
            }
            this._navigatingFromPop = false;
        });
        const handler = (btn) => this.showScreen(btn.dataset.screen);
        document.querySelectorAll('#top-tabs .top-tab').forEach(b =>
            b.addEventListener('click', () => handler(b)));
        document.querySelectorAll('#bottom-nav .bn-btn').forEach(b =>
            b.addEventListener('click', () => handler(b)));
        try {
            const savedView = localStorage.getItem('pengedash-buses-view');
            this.busesViewMode = savedView === 'soonest' ? 'soonest' : 'by-stop';
        } catch (_) { this.busesViewMode = 'by-stop'; }
        document.querySelectorAll('[data-buses-view]').forEach(btn => {
            btn.setAttribute('aria-pressed', String(btn.dataset.busesView === this.busesViewMode));
            btn.addEventListener('click', () => {
                this.busesViewMode = btn.dataset.busesView === 'by-stop' ? 'by-stop' : 'soonest';
                try { localStorage.setItem('pengedash-buses-view', this.busesViewMode); } catch (_) {}
                document.querySelectorAll('[data-buses-view]').forEach(b =>
                    b.setAttribute('aria-pressed', String(b.dataset.busesView === this.busesViewMode)));
                this.renderBusesScreen();
            });
        });
    }

    // The single source of truth for "is this history state's journeyIndex
    // still safe to resolve", shared by the popstate handler for BOTH the
    // 'journey' and 'journey-live' screens (see there) — never duplicated.
    _resolveJourneyFromHistory(state) {
        const resolvable = Number.isInteger(state.journeyIndex) &&
            state.resultSetId === this._resultSetId &&
            this._lastJourneys && this._lastJourneys[state.journeyIndex];
        return resolvable ? this._lastJourneys[state.journeyIndex] : null;
    }

    showScreen(name, extra = {}) {
        if (!name) return;
        if (name !== 'lines') {
            const expand = document.getElementById('network-map-expand');
            if (expand?.getAttribute?.('aria-pressed') === 'true') expand.click();
        }
        if (this.currentScreen === 'station' && name !== 'station') {
            this._hubRevision = (this._hubRevision || 0) + 1;
            clearTimeout(this._hubExpiry);
        }
        if (this.currentScreen === 'line' && name !== 'line') this._lineRevision = (this._lineRevision || 0) + 1;
        if (this._busTrackTimer) this.closeBusTracker();   // don't leave the tracker polling over a new screen
        this.closeModal?.();
        this.closeDetailModal?.();
        // Journey-detail arrivals are deliberately short lived. Do not keep polling
        // once the person has gone back to results (or another part of the app).
        // 'journey' and 'journey-live' share one guidance object/timer (see
        // _activateJourneyDetail) — only clear when leaving BOTH, not when
        // switching between them (Start journey / End journey).
        const JOURNEY_FLOW = new Set(['journey', 'journey-live']);
        if (JOURNEY_FLOW.has(this.currentScreen) && !JOURNEY_FLOW.has(name)) this._clearJourneyDetailRefresh();
        // Remember where we scrolled to on the screen we're leaving, so returning
        // to it (tab, back button) can restore it instead of always landing at top.
        if (this.currentScreen) this._scrollPositions[this.currentScreen] = window.scrollY;
        this.currentScreen = name;
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        const screen = document.getElementById(`screen-${name}`);
        if (screen) screen.classList.add('active');
        // Sync tab highlights and aria-current="page"
        document.querySelectorAll('#top-tabs .top-tab').forEach(b => {
            const active = b.dataset.screen === name;
            b.classList.toggle('active', active);
            if (active) b.setAttribute('aria-current', 'page');
            else b.removeAttribute('aria-current');
        });
        document.querySelectorAll('#bottom-nav .bn-btn').forEach(b => {
            const active = b.dataset.screen === name;
            b.classList.toggle('active', active);
            if (active) b.setAttribute('aria-current', 'page');
            else b.removeAttribute('aria-current');
        });

        // Only a popstate replay restores the remembered scroll position — a fresh
        // navigation (tab tap, new search) always starts at the top.
        if (this._navigatingFromPop) {
            window.scrollTo({ top: this._scrollPositions[name] || 0, behavior: 'auto' });
        } else {
            window.scrollTo(0, 0);
        }

        // Push a real history entry so device/browser Back steps through screens
        // instead of exiting the PWA — skipped while replaying a popstate so we
        // never create a duplicate (unescapable) entry.
        if (!this._navigatingFromPop) {
            const state = Object.assign({ screen: name }, extra.state || {});
            try { history.pushState(state, '', name === 'tube' ? '#tube' : window.location.hash === '#tube' ? '#' : undefined); } catch (e) { /* ignore */ }
        }

        // Leaflet measures 0×0 while its screen is hidden — recompute size on show
        // (markers are already drawn by updateMap during detection; no need to re-add)
        if (name === 'nearby') {
            if (!this._locatingNearby) this.updateNearbyLocationUI();
            if (this.map) requestAnimationFrame(() => { this.map.invalidateSize(); this._applyMapFrame(); });
        }
        if (name === 'buses') {
            this.renderBusesScreen();
            this.updateNearbyLocationUI();
        }
        if (name === 'tube') this._openTubePage();
        if (name === 'saved') this.renderSavedTubeRoutes();
        // Re-render from whatever guidance is already in memory (set by
        // showJourneyDetail/_activateJourneyDetail) — covers both the normal
        // Start-journey entry and a native-Forward replay landing back here.
        if (name === 'journey-live') this._renderLiveJourneyScreen();
    }

    setupShellLinks() {
        const go = (id, screen) => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('click', () => this.showScreen(screen));
        };
        go('bell-btn', 'alerts');
        go('location-chip', 'saved');
        go('plan-alerts-link', 'alerts');
        document.getElementById('plan-tube-link')?.addEventListener('click', () => {
            this._tubePrefill = {
                originChoice: this.journeyOrigin,
                origin: this.selectedOrigin ? { ...this.selectedOrigin } : null,
                destination: this._selectedDestination?.label === document.getElementById('destination-input').value ? { ...this._selectedDestination } : null
            };
            this.showScreen('tube');
            const details = document.getElementById('tube-planner-details'); if (details) details.open = true;
            this._applyTubePrefill();
            document.getElementById('tube-route-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        go('nearby-alerts-link', 'alerts');
        const back = document.getElementById('journey-back');
        if (back) back.addEventListener('click', () => this.showScreen(this._journeyReturnScreen === 'tube' ? 'tube' : 'plan'));
        const liveBack = document.getElementById('journey-live-back');
        if (liveBack) liveBack.addEventListener('click', () => this.showScreen('journey', {
            state: { journeyIndex: this._journeyLiveIndex, resultSetId: this._resultSetId, destination: this._lastDestination,
                returnScreen: this._journeyReturnScreen, originLabel: this._journeyDetailOrigin }
        }));
    }

    // ==================== HOME / SAVED PLACES PERSISTENCE ====================
    loadHome() {
        try {
            const saved = localStorage.getItem('pengedash-home');
            this.home = saved ? JSON.parse(saved) : { ...CONFIG.DEFAULT_HOME };
        } catch (e) {
            this.home = { ...CONFIG.DEFAULT_HOME };
        }
        // Back-compat / safety: ensure required fields exist (lat/lon may legitimately be 0)
        if (!this.home || this.home.lat == null || this.home.lon == null) this.home = { ...CONFIG.DEFAULT_HOME };
        if (this.home.isDefault === undefined) {
            this.home.isDefault = (this.home.postcode || '').replace(/\s/g, '').toUpperCase()
                === CONFIG.DEFAULT_HOME.postcode.replace(/\s/g, '').toUpperCase();
        }
        // If on the default home, always trust the current (corrected) default
        // coordinates — fixes stale coords persisted by older versions.
        if (this.home.isDefault) {
            this.home.lat = CONFIG.DEFAULT_HOME.lat;
            this.home.lon = CONFIG.DEFAULT_HOME.lon;
        }
        this.savedHome = { ...this.home };
    }

    saveHome() {
        this.savedHome = { ...this.home };
        try {
            localStorage.setItem('pengedash-home', JSON.stringify(this.home));
            window.dispatchEvent(new Event('journey:settings-saved'));
        } catch (e) { /* ignore quota */ }
    }

    loadSavedPlaces() {
        try {
            const saved = localStorage.getItem('pengedash-saved-places');
            this.savedPlaces = saved ? JSON.parse(saved) : [];
        } catch (e) {
            this.savedPlaces = [];
        }
    }

    saveSavedPlace(place) {
        if (!place || !place.label) return;
        this.savedPlaces = this.savedPlaces.filter(
            p => p.label.toLowerCase() !== place.label.toLowerCase()
        );
        this.savedPlaces.unshift(place);
        this.savedPlaces = this.savedPlaces.slice(0, 8);
        try {
            localStorage.setItem('pengedash-saved-places', JSON.stringify(this.savedPlaces));
        } catch (e) { /* ignore */ }
    }

    removeSavedPlace(label) {
        this.savedPlaces = this.savedPlaces.filter(
            p => p.label.toLowerCase() !== label.toLowerCase()
        );
        try {
            localStorage.setItem('pengedash-saved-places', JSON.stringify(this.savedPlaces));
        } catch (e) { /* ignore */ }
    }

    _coordSig(lat, lon) { return `${(+lat).toFixed(4)},${(+lon).toFixed(4)}`; }

    loadCachedNearby() {
        const cached = this.getCachedData('nearby-cache-v2');
        // Only reuse the cache when BOTH the postcode and the coordinates match —
        // otherwise a corrected/relocated home would show stale nearby stations.
        const sigOk = cached && cached.sig && this.home &&
            cached.sig === this._coordSig(this.home.lat, this.home.lon);
        if (cached && cached.home && cached.home === (this.home && this.home.postcode) && sigOk) {
            this.nearbyStations = cached.stations || [];
            this.nearbyBusStops = cached.busStops || [];
        }
    }

    updateHeaderLocation() {
        const el = document.getElementById('header-location');
        if (el && this.home) {
            // When using live phone GPS, show the reverse-geocoded street name (e.g. "Tremaine Road");
            // when using Saved Home, show the postcode district (e.g. "SE20").
            const cleanLbl = String(this.home.label || '').replace(/^📍\s*/, '').trim();
            if (this.home.isCurrentLocation && cleanLbl && !/^current\s+(location|area)$/i.test(cleanLbl)) {
                const shortStreet = cleanLbl.split(',')[0].trim();
                el.textContent = shortStreet.length > 22 ? shortStreet.slice(0, 21) + '…' : shortStreet;
            } else {
                const pc = (this.home.postcode || '').toUpperCase();
                const district = pc.split(' ')[0] || cleanLbl || 'Home';
                el.textContent = district;
            }
        }
        const homeBtn = document.getElementById('origin-home');
        if (homeBtn) {
            const saved = this.savedHome || this.home || CONFIG.DEFAULT_HOME;
            const pc = (saved?.postcode || '').toUpperCase().trim();
            homeBtn.textContent = pc ? `Home · ${pc}` : 'Saved Home';
        }
    }

    applyHomeToJourney() {
        const fromText = document.getElementById('from-text');
        if (fromText && this.home && this.journeyOrigin !== 'here') {
            fromText.textContent = this.homeLabel();
        }
    }

    // Show curated SE20 cards for the default home; show dynamic nearby cards when relocated
    // ==================== GEOCODING + NEARBY DETECTION ====================
    async geocodePostcode(postcode) {
        const clean = (postcode || '').trim();
        if (!clean) throw new Error('Empty postcode');

        // Primary: postcodes.io (full postcode, or UK outcode such as "SE20")
        try {
            const res = await fetch(`${CONFIG.GEOCODE_URL}/postcodes/${encodeURIComponent(clean)}`);
            if (res.ok) {
                const json = await res.json();
                if (json.result) {
                    return {
                        lat: json.result.latitude,
                        lon: json.result.longitude,
                        postcode: json.result.postcode || clean.toUpperCase(),
                        label: `Home (${(json.result.postcode || clean).split(' ')[0].toUpperCase()})`
                    };
                }
            }
            if (/^[A-Z]{1,2}\d[A-Z\d]?$/i.test(clean)) {
                const outRes = await fetch(`${CONFIG.GEOCODE_URL}/outcodes/${encodeURIComponent(clean)}`);
                if (outRes.ok) {
                    const outJson = await outRes.json();
                    if (outJson.result && Number.isFinite(outJson.result.latitude)) {
                        const code = (outJson.result.outcode || clean).toUpperCase();
                        return {
                            lat: outJson.result.latitude,
                            lon: outJson.result.longitude,
                            postcode: code,
                            label: `Home (${code})`
                        };
                    }
                }
            }
        } catch (e) { /* fall through to TfL */ }

        // Fallback: TfL StopPoint search (handles place names too)
        let url = `https://api.tfl.gov.uk/StopPoint/Search?query=${encodeURIComponent(clean)}&maxResults=1`;
        if (CONFIG.TFL_APP_KEY) url += `&app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}`;
        const res = await fetch(url);
        const data = await res.json();
        const match = data.matches && data.matches[0];
        if (match && match.lat != null && match.lon != null) {
            return {
                lat: match.lat,
                lon: match.lon,
                // Not a real postcode (place-name lookup) — leave null so journey
                // planning uses the coordinates instead of a bogus "LIVERPOOL STREET".
                postcode: null,
                label: `Home (${match.name})`
            };
        }
        throw new Error('Could not find that postcode or place');
    }

    async detectNearby(lat, lon, radius) {
        const stationRadius = radius || CONFIG.NEARBY.stationRadius;
        const tflAuth = this._tflAuth('&');

        const stationsUrl = `https://api.tfl.gov.uk/StopPoint?lat=${lat}&lon=${lon}` +
            `&stopTypes=NaptanMetroStation,NaptanRailStation&radius=${stationRadius}${tflAuth}`;
        const busUrl = `https://api.tfl.gov.uk/StopPoint?lat=${lat}&lon=${lon}` +
            `&stopTypes=NaptanPublicBusCoachTram&radius=${CONFIG.NEARBY.busRadius}${tflAuth}`;

        const read = async url => {
            try {
                const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
                if (!response.ok) throw new Error('Nearby source unavailable');
                const data = await response.json();
                if (!Array.isArray(data.stopPoints)) throw new Error('Invalid nearby source');
                return data;
            } catch (_) { return { stopPoints: [], unavailable: true }; }
        };
        const [stationsRes, busRes] = await Promise.all([read(stationsUrl), read(busUrl)]);
        if (stationsRes.unavailable && busRes.unavailable) throw new Error('Nearby transport is unavailable. Your previous area has not changed.');
        const validStop = sp => sp && Number.isFinite(sp.lat) && Number.isFinite(sp.lon)
            && Math.abs(sp.lat) <= 90 && Math.abs(sp.lon) <= 180;

        const stations = (stationsRes.stopPoints || [])
            .filter(validStop)
            .map(sp => ({ ...sp, distance: this.calculateDistance(lat, lon, sp.lat, sp.lon) * 1000 }))
            .sort((a, b) => (a.distance || 0) - (b.distance || 0))
            .map(sp => ({
                id: sp.id || sp.naptanId,
                name: this.cleanStationName(sp.commonName || ''),
                modes: sp.modes || [],
                lat: sp.lat,
                lon: sp.lon,
                distance: Math.round(sp.distance || 0),
                lines: (sp.lines || []).map(l => ({ id: l.id, name: l.name })),
                platformDirections: {}
            }))
            .filter(s => s.id && s.name);

        // Dedup name variants ("Birkbeck" + "Birkbeck Tram Stop" are one place),
        // preferring the variant that has live TfL arrivals, then the nearest.
        const groups = new Map();
        stations.forEach(s => {
            const key = s.name.toLowerCase().replace(/ (tram stop|station)$/i, '').trim();
            const cur = groups.get(key);
            const sLive = (s.modes || []).some(m => ['tube', 'overground', 'dlr', 'elizabeth-line', 'tram'].includes(m));
            const curLive = cur && (cur.modes || []).some(m => ['tube', 'overground', 'dlr', 'elizabeth-line', 'tram'].includes(m));
            if (!cur || (sLive && !curLive)) groups.set(key, s);
        });
        // Mode diversity: tram stops are dense and can crowd out train stations —
        // cap tram-only entries so rail/overground stations still make the list.
        const sorted = [...groups.values()].sort((a, b) => (a.distance || 0) - (b.distance || 0));
        const MAX_TRAM = 3;
        let tramCount = 0;
        const dedupedStations = [];
        for (const s of sorted) {
            if (dedupedStations.length >= CONFIG.NEARBY.maxStations) break;
            const tramOnly = (s.modes || []).every(m => m === 'tram');
            if (tramOnly && tramCount >= MAX_TRAM) continue;
            if (tramOnly) tramCount++;
            dedupedStations.push(s);
        }

        const busStops = (busRes.stopPoints || [])
            .filter(sp => validStop(sp) && (sp.modes || []).includes('bus'))
            .map(sp => ({ ...sp, distance: this.calculateDistance(lat, lon, sp.lat, sp.lon) * 1000 }))
            .filter(sp => sp.id || sp.naptanId)
            .sort((a, b) => (a.distance || 0) - (b.distance || 0))
            .slice(0, CONFIG.NEARBY.maxBusStops)
            .map(sp => ({
                id: sp.id || sp.naptanId,
                name: (sp.commonName || '').replace(/ \(Stop [A-Z0-9]+\)$/i, ''),
                indicator: sp.stopLetter || sp.indicator || '',
                towards: this._stopProp(sp, 'Towards') || sp.towards || '',
                lat: sp.lat,
                lon: sp.lon,
                distance: Math.round(sp.distance || 0)
            }));

        return { stations: dedupedStations, busStops, partial: !!(stationsRes.unavailable || busRes.unavailable) };
    }

    _stopProp(stopPoint, key) {
        const props = stopPoint.additionalProperties || [];
        const found = props.find(p => p.key === key);
        return found ? found.value : '';
    }

    // Full relocation: geocode -> detect nearby -> persist -> rebuild everything.
    // opts.persist (default true): when false, don't overwrite the saved home in
    //   localStorage — used for a live GPS fix so a denied location next open still
    //   falls back to the saved SE20/explicit home.
    // opts.isCurrentLocation (default false): treat as a transient GPS position —
    //   label from the nearest detected stop and never store it as a saved place.
    async resolveLocation(input, opts = {}) {
        const revision = this._locationRevision = (this._locationRevision || 0) + 1;
        // input can be a postcode string, or {lat, lon, label} for "use current location"
        let home;
        if (typeof input === 'string') {
            home = await this.geocodePostcode(input);
        } else {
            home = {
                lat: input.lat,
                lon: input.lon,
                postcode: input.postcode || '',
                label: input.label || 'Current area'
            };
        }
        if (!Number.isFinite(home.lat) || !Number.isFinite(home.lon) || Math.abs(home.lat) > 90 || Math.abs(home.lon) > 180) {
            throw new Error('Invalid location coordinates');
        }

        // Is this the SE20 default?
        const defPc = CONFIG.DEFAULT_HOME.postcode.replace(/\s/g, '').toUpperCase();
        home.isDefault = (home.postcode || '').replace(/\s/g, '').toUpperCase() === defPc;
        home.isCurrentLocation = !!opts.isCurrentLocation;
        // An explicit, persisted choice (not a transient GPS fix) is a "locked" home:
        // it should survive across sessions and NOT be overridden by the GPS-on-open
        // follow. Carry the flag forward once set.
        home.userSet = opts.isCurrentLocation ? !!(this.home && this.home.userSet)
            : (opts.persist !== false ? true : !!(this.home && this.home.userSet));

        // Detect nearby + reverse-geocode street name in parallel for live GPS fixes
        const streetLookup = opts.isCurrentLocation && (!input || !input.label || input.label === 'Current area')
            ? this._reverseGeocodeStreet(home.lat, home.lon).catch(() => null)
            : Promise.resolve(null);
        let nearby = await this.detectNearby(home.lat, home.lon);
        if (nearby.stations.length === 0) {
            nearby = await this.detectNearby(home.lat, home.lon, CONFIG.NEARBY.stationRadius * 2);
        }
        const streetInfo = await streetLookup;
        if (revision !== this._locationRevision) return null;

        // Name live GPS locations with the actual street (e.g. "Tremaine Road, SE20"),
        // falling back to the nearest detected stop if street lookup is unavailable.
        if (opts.isCurrentLocation && (!input || !input.label || input.label === 'Current area')) {
            if (streetInfo?.label) {
                home.label = streetInfo.label;
                if (streetInfo.postcode && !home.postcode) home.postcode = streetInfo.postcode;
            } else {
                const nearest = nearby.stations[0] || nearby.busStops[0];
                home.label = nearest ? `Near ${nearest.name}` : 'Current location';
            }
        }

        this.home = home;
        this.nearbyStations = nearby.stations;
        this.nearbyBusStops = nearby.busStops;
        this._nearbyPartial = nearby.partial;
        this.stationData = {};        // clear previous location's departures
        this.busStopData = {};
        this.liveDepartures = [];
        this.crowdingData = {};       // stale for the old area; re-fetch for the new one
        this._crowdingAt = 0;
        this.busDisruptions = {}; this._busDisruptAt = 0;   // old area's diversions
        this._accessCache = {}; this._busRouteCache = {};   // old area's station/route caches
        // Clear any open Nearby peek card / walk path from the previous Home area and stale postcode text
        const oldPeek = document.getElementById('nearby-map-peek');
        if (oldPeek) oldPeek.hidden = true;
        this._peekStopId = null;
        this.walkLayer?.clearLayers?.();
        const pcInput = document.getElementById('settings-postcode');
        if (pcInput) pcInput.value = '';
        if (opts.persist !== false) this.saveHome();
        if (!home.isCurrentLocation) this.cacheData('nearby-cache-v2', { home: home.postcode, sig: this._coordSig(home.lat, home.lon), stations: nearby.stations, busStops: nearby.busStops });

        // Optionally remember as a saved place (never for a transient GPS position)
        if (opts.savePlace !== false && !opts.isCurrentLocation) {
            this.saveSavedPlace({ label: home.label, postcode: home.postcode, lat: home.lat, lon: home.lon });
        }

        // Rebuild UI
        this.updateHeaderLocation();
        this.applyHomeToJourney();
        this.renderSavedPlaces();
        if (this.updateSettingsUI) this.updateSettingsUI();
        this.renderNearbyNow();
        this.updateMap();
        this.updateNearbyLocationUI();
        // A slow weather/traffic provider must not block a completed area switch.
        const refresh = this.isRefreshing ? this.fetchNearbyArrivals() : this.refreshAll();
        Promise.resolve(refresh).catch(() => this.updateNearbyLocationUI('Area selected, but live departures could not be refreshed.'));
        return home;
    }

    // Recentre the whole app on live GPS coordinates (Nearby, map, journey "From").
    // Transient: does not overwrite the saved home, so denying location next open
    // still falls back to SE20. Coalesced so rapid taps don't stack detections.
    async relocateToCoords(lat, lon) {
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        this._userPickedLocation = true;   // suppress a late startup fix from overriding
        this._relocating = this.resolveLocation(
            { lat, lon, postcode: '', label: 'Current area' },
            { isCurrentLocation: true, persist: false, savePlace: false }
        ).finally(() => { this._relocating = null; });
        return this._relocating;
    }

    // Ask for the device's location once on open. On success the whole app
    // recentres on the user (transiently — see relocateToCoords). On denial /
    // timeout we keep the saved home (SE20) and never nag again. Non-blocking:
    // called after the first paint so the UI upgrades in place when GPS resolves.
    initGeolocation() {
        this.updateNearbyLocationUI();
        if (new URLSearchParams(window.location.search).get('widget') === '1') return;
        // Only auto-follow an already granted permission; a fresh permission is
        // requested by the explicit Near me control, not on every launch.
        navigator.permissions?.query({ name: 'geolocation' })?.then(permission => {
            if (permission.state === 'granted' && !this._userPickedLocation) this.locateMe({ navigate: false });
        }).catch(() => {});
    }

    // Ensure SE20 is always available as a saved place so the user can tap back to
    // it (which persists and re-enables the SE20 board), even after GPS has
    // transiently moved the app elsewhere. Appended (not unshifted) so it sits
    // below the user's own places.
    seedDefaultSavedPlace() {
        const d = CONFIG.DEFAULT_HOME;
        const exists = (this.savedPlaces || []).some(p =>
            (p.label || '').toLowerCase() === d.label.toLowerCase());
        if (exists) return;
        this.savedPlaces = [...(this.savedPlaces || []),
            { label: d.label, postcode: d.postcode, lat: d.lat, lon: d.lon }].slice(0, 8);
        try { localStorage.setItem('pengedash-saved-places', JSON.stringify(this.savedPlaces)); } catch (e) { /* ignore */ }
    }

    async detectNearbyForHome() {
        // Coalesce concurrent calls (init + refreshAll can both trigger detection)
        if (this._detecting) return this._detecting;
        this._detecting = (async () => {
            const revision = this._locationRevision;
            const area = this.home;
            try {
                let nearby = await this.detectNearby(area.lat, area.lon);
                if (nearby.stations.length === 0) {
                    nearby = await this.detectNearby(area.lat, area.lon, CONFIG.NEARBY.stationRadius * 2);
                }
                if (revision !== this._locationRevision || area !== this.home) return;
                this.nearbyStations = nearby.stations;
                this.nearbyBusStops = nearby.busStops;
                this._nearbyPartial = nearby.partial;
                if (!area.isCurrentLocation) this.cacheData('nearby-cache-v2', { home: area.postcode, sig: this._coordSig(area.lat, area.lon), stations: nearby.stations, busStops: nearby.busStops });
                this.updateNearbyLocationUI();
                this.renderNearbyNow();
                this.updateMap();
                await this.fetchNearbyArrivals();
            } catch (e) {
                if (revision !== this._locationRevision || area !== this.home) return;
                console.error('Nearby detection failed:', e);
                this.updateNearbyLocationUI('Nearby transport could not be refreshed. Try again.');
                // Don't leave the Nearby screen stuck on "Finding…"
                this.renderNearbyNow(false);
                this.liveDepartures = [];
                this.renderLiveDepartures();
            } finally {
                this._detecting = null;
            }
        })();
        return this._detecting;
    }

    // ==================== NEARBY SCREEN ====================
    _londonClockInfo(now = Date.now()) {
        try {
            const parts = {};
            new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', hour12: false
            }).formatToParts(new Date(now)).forEach(p => { parts[p.type] = p.value; });
            return { weekday: parts.weekday || '', hour: parseInt(parts.hour || '12', 10) % 24 };
        } catch (_) { return { weekday: '', hour: 12 }; }
    }

    _noTrainsReason(st, { board = null, checked = false, now = Date.now() } = {}) {
        const { weekday, hour } = this._londonClockInfo(now);
        const crs = String(st?.crs || '').toUpperCase();
        const id = String(st?.id || '');
        const name = String(st?.name || '');
        const isTramOnly = /tram/i.test(name) || ((st?.modes || []).length === 1 && st.modes[0] === 'tram');
        const isBirkbeckRail = !isTramOnly && (crs === 'BIK' || id === '910GBIRKBCK' || /\bbirkbeck\b/i.test(name));
        if (isBirkbeckRail && weekday === 'Sun') {
            return 'No trains running today (Mon–Sat rail service)';
        }
        const lateNight = hour >= 23 || hour < 5;
        if (lateNight && (checked || !board || board.error || (board.deps && !board.deps.length))) {
            return 'No more trains tonight';
        }
        if (checked && (!board || !board.error)) {
            return 'No trains running right now';
        }
        if (board && !board.error && Array.isArray(board.deps) && !board.deps.length) {
            return 'No trains running right now';
        }
        return 'Live times unavailable';
    }

    async _reverseGeocodeStreet(lat, lon) {
        if (!Number.isFinite(+lat) || !Number.isFinite(+lon) || typeof fetch !== 'function') return null;
        this._streetGeoCache = this._streetGeoCache || new Map();
        const key = `${(+lat).toFixed(4)},${(+lon).toFixed(4)}`;
        if (this._streetGeoCache.has(key)) return this._streetGeoCache.get(key);
        const latQ = encodeURIComponent((+lat).toFixed(5));
        const lonQ = encodeURIComponent((+lon).toFixed(5));
        // Primary: edge-cached Worker endpoint (/api/reverse-geocode, 24h TTL per ~11m cell)
        const canUseEdge = typeof location !== 'undefined' && /^https?:$/i.test(location.protocol || '');
        if (canUseEdge) {
            try {
                const edgeRes = await fetch(`/api/reverse-geocode?lat=${latQ}&lon=${lonQ}`, {
                    signal: AbortSignal.timeout(3500),
                    headers: { Accept: 'application/json' }
                });
                if (edgeRes.ok) {
                    const info = await edgeRes.json();
                    if (info?.label) {
                        this._streetGeoCache.set(key, info);
                        return info;
                    }
                }
            } catch (_) { /* fall back to direct Nominatim below */ }
        }
        try {
            const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latQ}&lon=${lonQ}&zoom=18`;
            const res = await fetch(url, { signal: AbortSignal.timeout(3500), headers: { Accept: 'application/json' } });
            if (!res.ok) return null;
            const data = await res.json();
            const a = data?.address || {};
            const road = a.road || a.pedestrian || a.footway || a.residential || a.path || a.neighbourhood || a.suburb || '';
            const pc = String(a.postcode || '').trim().toUpperCase();
            const outcode = pc ? pc.split(/\s+/)[0] : '';
            if (!road && !outcode) return null;
            const label = road && outcode ? `${road}, ${outcode}` : (road || outcode);
            const result = { road, postcode: pc, outcode, label };
            this._streetGeoCache.set(key, result);
            return result;
        } catch (_) { return null; }
    }

    _stationMode(st) {
        const m = st.modes || [];
        return m.includes('tube') ? 'tube' : m.includes('overground') ? 'overground'
            : m.includes('dlr') ? 'dlr' : m.includes('elizabeth-line') ? 'elizabeth' : m.includes('tram') ? 'tram' : 'rail';
    }
    _jIcon(kind, size = 16) {
        const s = Number(size) || 16;
        const paths = {
            rail: '<rect x="5" y="3.5" width="14" height="14" rx="3"/><path d="M5 10.5h14M8.5 17.5l-2 3M15.5 17.5l2 3M7.5 20.5h9"/><circle cx="9" cy="14" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="14" r="1" fill="currentColor" stroke="none"/>',
            tube: '<rect x="4.5" y="4" width="15" height="14" rx="5"/><path d="M4.5 11h15M8 18l-1.5 2.5M16 18l1.5 2.5"/><circle cx="9" cy="14.5" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="14.5" r="1" fill="currentColor" stroke="none"/>',
            overground: '<rect x="2.5" y="6.5" width="19" height="10" rx="3"/><path d="M2.5 12h19M7 6.5v5.5M12 6.5v5.5M17 6.5v5.5"/><circle cx="7" cy="17.5" r="1.4"/><circle cx="17" cy="17.5" r="1.4"/>',
            dlr: '<rect x="4" y="4" width="16" height="14" rx="3.5"/><path d="M4 11h16M8 18l-1.5 2.5M16 18l1.5 2.5"/><circle cx="12" cy="14.5" r="1.2" fill="currentColor" stroke="none"/>',
            elizabeth: '<rect x="4.5" y="4" width="15" height="14" rx="5"/><path d="M4.5 10.5h15M8.5 18l-1.5 2.5M15.5 18l1.5 2.5"/><circle cx="9" cy="14.5" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="14.5" r="1" fill="currentColor" stroke="none"/>',
            tram: '<path d="M9 2.5h6M12 2.5V5"/><rect x="5.5" y="5" width="13" height="13" rx="3"/><path d="M5.5 11.5h13M8.5 18l-1.5 3M15.5 18l1.5 3"/><circle cx="9" cy="14.8" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="14.8" r="1" fill="currentColor" stroke="none"/>',
            bus: '<rect x="4" y="4" width="16" height="14" rx="3"/><path d="M4 11h16M7 18v2M17 18v2"/><circle cx="8" cy="14.5" r="1" fill="currentColor" stroke="none"/><circle cx="16" cy="14.5" r="1" fill="currentColor" stroke="none"/>',
            'cargo-bike': '<circle cx="5.5" cy="17" r="3"/><circle cx="18.5" cy="17" r="3"/><path d="M5.5 17l3.5-7.5h3.5M10 9.5l2 7.5h3.5M12.5 11.5h8l-1 4.5h-6.5zM8 6.5h3"/>',
            bike: '<circle cx="5.5" cy="17" r="3"/><circle cx="18.5" cy="17" r="3"/><path d="M5.5 17l3.5-7.5h3.5M10 9.5l2 7.5h3.5M12.5 11.5h8l-1 4.5h-6.5zM8 6.5h3"/>',
            walk: '<circle cx="13" cy="4.5" r="1.8" fill="currentColor" stroke="none"/><path d="M12.5 8l-2 4.5 3 2.5v5.5M10.5 12.5L8 20M12.5 8.5l3 2.5 2-.5M10.5 9.5l-2.5 2"/>',
            home: '<path d="M4 10.5L12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8.5z"/><path d="M9.5 20.5v-5.5h5v5.5"/>',
            pin: '<path d="M19.5 10.5c0 6.2-7.5 11.2-7.5 11.2s-7.5-5-7.5-11.2a7.5 7.5 0 1 1 15 0z"/><circle cx="12" cy="10.2" r="2.6"/>',
            locate: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
            clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.8l3.2 2"/>',
            map: '<path d="M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2v-13zM9 4.5v13M15 6.5v13"/>',
            route: '<circle cx="6" cy="18" r="2.6"/><circle cx="18" cy="6" r="2.6"/><path d="M8.2 15.8l2.5-2.5a2.4 2.4 0 0 1 1.7-.7h.2a2.4 2.4 0 0 0 1.7-.7l1.5-1.5"/>',
            bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 20.5a2 2 0 0 1-3.4 0"/>',
            unavailable: '<circle cx="12" cy="12" r="8.5" stroke-dasharray="3 3"/><path d="M12 8v4.5M12 15.8h.01"/>',
            alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.2h.01"/>',
            swap: '<circle cx="6" cy="8" r="2.2"/><path d="M8.5 8h11m-3-3 3 3-3 3"/><circle cx="18" cy="16" r="2.2"/><path d="M15.5 16h-11m3-3-3 3 3 3"/>',
            share: '<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>',
            bookmark: '<path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4V4.5z"/><circle cx="12" cy="9.5" r="2"/>',
            sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>',
            cloud: '<circle cx="9.5" cy="9.5" r="3"/><path d="M9.5 3.5V5M3.5 9.5H5M5.3 5.3l1.1 1.1M13.7 5.3l-1.1 1.1M8.5 19h9a3.5 3.5 0 0 0 .5-6.95A4.8 4.8 0 0 0 8.5 13a3 3 0 0 0 0 6z"/>',
            rain: '<path d="M7.5 15h9.5a3.5 3.5 0 0 0 .5-6.95A4.8 4.8 0 0 0 8 9a3 3 0 0 0-.5 6z"/><path d="M8.5 18.5l-1 2.5M12.5 18.5l-1 2.5M16.5 18.5l-1 2.5"/>',
            umbrella: '<path d="M12 3v2M4 13a8 8 0 0 1 16 0H4zM12 13v6a2 2 0 0 1-4 0"/>'
        };
        const key = paths[kind] ? kind : 'rail';
        return `<svg class="j-ico j-ico-${key}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[key]}</svg>`;
    }

    _boardingBuffer() {
        try {
            const raw = parseInt(localStorage.getItem('pengedash-board-buffer'), 10);
            if ([0, 2, 5].includes(raw)) return raw;
        } catch (e) { /* ignore */ }
        return 2;
    }

    _stationCatchability(mins, walkMins) {
        const m = Number(mins);
        const w = Math.max(1, Number(walkMins) || 1);
        const buf = this._boardingBuffer();
        const needed = w + buf;
        if (!Number.isFinite(m)) return { tier: 'unknown', label: '', catchable: true };
        if (m < needed) return { tier: 'too-late', label: 'Too late', catchable: false };
        const slack = m - needed;
        if (slack <= 3) return { tier: 'leave-now', label: 'Leave now', catchable: true };
        return { tier: 'leave-in', label: `Leave in ${slack}m`, catchable: true };
    }

    _modeEmoji(mode, isBus) {
        if (isBus) return this._jIcon('bus', 15);
        return this._jIcon(mode || 'rail', 15);
    }
    _mapIcon(kind) {
        const shapes = {
            home: '<path d="m3 11 9-8 9 8M5 10v11h5v-6h4v6h5V10"/>',
            here: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
            bus: '<rect x="5" y="3" width="14" height="16" rx="4"/><path d="M5 11h14M8 19v2m8-2v2M8 15h1m6 0h1"/>',
            rail: '<rect x="5" y="3" width="14" height="15" rx="4"/><path d="M5 10h14M8 18l-2 3m10-3 2 3M8 14h1m6 0h1"/>',
            overground: '<circle cx="12" cy="12" r="8"/><path d="M2 10h20v4H2z"/>',
            elizabeth: '<circle cx="12" cy="12" r="8"/><path d="M2 10h20v4H2z"/>',
            dlr: '<rect x="5" y="4" width="14" height="14" rx="4"/><path d="M5 11h14M9 18l-2 3m8-3 2 3"/>',
            tube: '<circle cx="12" cy="12" r="8"/><path d="M2 10h20v4H2z"/>',
            tram: '<rect x="5" y="5" width="14" height="13" rx="3"/><path d="M8 2h8m-4 0v3M5 11h14M8 18l-2 3m10-3 2 3"/>'
        };
        const mode = Object.hasOwn(shapes, kind) ? kind : 'rail';
        return L.divIcon({ className: `map-pin map-pin--${mode}`,
            html: `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${shapes[mode]}</svg>`,
            iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -20] });
    }
    // TfL only provides live arrivals for these modes (National Rail is not covered)
    _hasLiveArrivals(st) {
        return (st.modes || []).some(m => ['tube', 'overground', 'dlr', 'elizabeth-line', 'tram'].includes(m));
    }

    // ==================== LIVE NOW (top of Plan) ====================
    loadLiveNowCache() {
        this._liveNow = {};
        try {
            const saved = JSON.parse(localStorage.getItem('pengedash-live-now') || '{}');
            if (saved && typeof saved === 'object') {
                this._liveNow = Object.fromEntries(Object.entries(saved).filter(([, board]) => TransitData.freshBoard(board)));
            }
        } catch (e) { /* first run */ }
    }

    async fetchLiveNow() {
        const stations = CONFIG.LIVE_NOW_STATIONS || [];
        await Promise.all(stations.map(async st => {
            this._liveNow[st.crs] = await TransitData.loadBoard(st, {
                railBase: CONFIG.DARWIN_API_URL, backupBase: CONFIG.RAIL_BACKUP_URL, auth: this._tflAuth()
            });
        }));
        try { localStorage.setItem('pengedash-live-now', JSON.stringify(this._liveNow)); } catch (e) { /* ignore */ }
        this.renderLiveNow();
    }

    _formatDistance(meters) {
        const m = Math.round(Number(meters));
        if (!Number.isFinite(m) || m < 0) return '';
        if (m < 1000) return `${m} m`;
        const km = (m / 1000).toFixed(1);
        const mi = (m / 1609.34).toFixed(1);
        return `${km} km (${mi} mi)`;
    }

    renderLiveNow() {
        const el = document.getElementById('live-now');
        if (!el) return;
        const now = Date.now();
        const home = this.home || CONFIG.DEFAULT_HOME;
        const buf = this._boardingBuffer();
        const distMetersFor = (lat, lon) => Math.round(this.calculateDistance(home.lat, home.lon, lat, lon) * 1000);
        const rows = [];

        // 1. Soonest genuinely catchable bus (clears walk + boarding buffer)
        const buses = (typeof this._flattenNearbyBuses === 'function' ? this._flattenNearbyBuses() : [])
            .filter(b => Number.isFinite(b.mins) && b.mins >= (b.walk + buf))
            .sort((a, b) => a.mins - b.mins);
        if (buses.length) {
            const b = buses[0];
            const catch_ = this._stationCatchability(b.mins, b.walk);
            const due = now + b.mins * 60000;
            rows.push(`<button type="button" class="ln-compact-row" data-ln-bus="1">
                <span class="ln-cr-left">
                    ${this._jIcon('bus', 15)}
                    <span class="nd-plat">${this.escapeHtml(b.line)}</span>
                    <span class="ln-cr-text"><b>${this.escapeHtml(b.dest || 'Bus')}</b><small>${this.escapeHtml(b.stopName || '')} · ${b.walk}m walk</small></span>
                </span>
                <span class="ln-cr-mid"><span class="nd-catch ${catch_.tier}">${this.escapeHtml(catch_.label)}</span></span>
                <span class="nd-due ${b.mins <= 3 ? 'urgent' : ''}" data-due="${due}" data-zero="DUE">${b.mins <= 0 ? 'DUE' : `${b.mins} MIN`}</span>
            </button>`);
        }

        // 2. Top 2 closest genuinely catchable trains (never show unreachable trains on Plan)
        const sortedStations = [...(CONFIG.LIVE_NOW_STATIONS || [])]
            .sort((a, b) => distMetersFor(a.lat, a.lon) - distMetersFor(b.lat, b.lon));
        let railAdded = 0;
        for (const st of sortedStations) {
            if (railAdded >= 2) break;
            const board = (this._liveNow || {})[st.crs];
            if (!board || !TransitData.freshBoard(board, now)) continue;
            const distM = distMetersFor(st.lat, st.lon);
            const walk = Math.max(1, Math.round(distM / 80));
            const all = (board.deps || []).map(d => {
                const clock = d.exp || d.sched;
                const mins = d.expectedArrival ? Math.ceil((Date.parse(d.expectedArrival) - now) / 60000) : this._minutesUntilClock(clock, now);
                return Object.assign({}, d, { mins });
            }).filter(d => !d.cancelled && !['no_information', 'delayed_no_estimate'].includes(d.forecastStatus)
                && Number.isFinite(d.mins) && this._stationCatchability(d.mins, walk).catchable);
            if (!all.length) continue;
            const d = all[0];
            const catch_ = this._stationCatchability(d.mins, walk);
            const platform = String(d.plat || '').replace(/^Platform\s+/i, '').replace(/\s+Platform$/i, '');
            const plat = platform && platform !== '-' ? `<span class="nd-plat">${/^\d+[a-z]?$/i.test(platform) ? 'P' : ''}${this.escapeHtml(platform)}</span>` : '';
            const due = d.expectedArrival ? Date.parse(d.expectedArrival) : now + d.mins * 60000;
            rows.push(`<button type="button" class="ln-compact-row" data-ln-station="${this.escapeAttr(st.id)}" data-ln-name="${this.escapeAttr(st.name)}">
                <span class="ln-cr-left">
                    ${this._jIcon('rail', 15)}
                    <span class="ln-cr-text"><b>${this.escapeHtml(st.name)} → ${this.escapeHtml(d.dest)}</b><small>${walk}m walk · ${this.escapeHtml(this._formatDistance(distM))}</small></span>
                </span>
                <span class="ln-cr-mid">${plat}<span class="nd-catch ${catch_.tier}">${this.escapeHtml(catch_.label)}</span></span>
                <span class="nd-due ${d.mins <= 3 ? 'urgent' : ''}" data-due="${due}" data-zero="DUE">${d.mins <= 0 ? 'DUE' : `${d.mins} MIN`}</span>
            </button>`);
            railAdded++;
        }

        const bodyHtml = rows.length
            ? `<div class="ln-compact-list">${rows.join('')}</div>`
            : `<button type="button" class="ln-compact-empty" data-ln-all="1">${this._jIcon('pin', 14)} <span>Check all nearby departures &amp; walk times →</span></button>`;

        el.innerHTML = `<div class="ln-compact-head">
                <span class="ln-ch-title">${this._jIcon('pin', 14)} NEARBY LIVE UPDATES</span>
                <button type="button" class="ln-view-all" data-ln-all="1">VIEW ALL →</button>
            </div>
            ${bodyHtml}`;

        el.querySelectorAll('[data-ln-station]').forEach(btn => btn.addEventListener('click', () => {
            const st = (CONFIG.LIVE_NOW_STATIONS || []).find(s => s.id === btn.dataset.lnStation);
            if (st) this.openLiveNowStation(st);
        }));
        el.querySelector('[data-ln-bus]')?.addEventListener('click', () => this.showScreen && this.showScreen('buses'));
        el.querySelectorAll('[data-ln-all]').forEach(btn => btn.addEventListener('click', () => this.showScreen && this.showScreen('nearby')));
    }

    // Full board for a Live-now station, straight from Darwin by CRS (TfL's own
    // arrivals miss Southern/Thameslink at Norwood Junction and Birkbeck).
    async openLiveNowStation(st) {
        const board = await TransitData.loadBoard(st, { railBase: CONFIG.DARWIN_API_URL, backupBase: CONFIG.RAIL_BACKUP_URL, auth: this._tflAuth() });
        this._liveNow[st.crs] = board;
        let deps = [];
        try {
            const self = st.name.toLowerCase();
            deps = (board.deps || [])
                .map(d => ({ ...d, mins: Number.isFinite(d.mins) ? d.mins : this._minutesUntilClock(d.exp || d.sched) }))
                .filter(d => typeof d.mins === 'number' && d.mins >= -1)
                .map(d => ({
                    dest: d.dest ? this.cleanStationName(d.dest) : null,
                    platform: (d.plat && d.plat !== '-') ? String(d.plat) : '-',
                    line: d.line || '', mins: d.mins, scheduledTime: d.sched || d.exp || '',
                    cancelled: d.cancelled || false, delayed: d.delayed || false, forecastStatus: d.forecastStatus, callingPoints: d.callingPoints,
                    reason: d.reason || null, rid: d.rid || null,
                    exitAdvice: d.exitAdvice || null, loading: d.loading || null, association: d.association || null
                }))
                .filter(d => d.dest && d.dest.toLowerCase() !== self)
                .sort((a, b) => a.mins - b.mins);
        } catch (e) { /* modal shows its empty state */ }
        this.stationData[st.id] = deps;
        this._currentModalStop = { id: st.id, name: st.name, isBus: false, modes: ['national-rail'], lat: st.lat, lon: st.lon };
        this.openStopModal(st.id, st.name, false);
        const subtitle = document.querySelector('#next-trains-modal .modal-subtitle');
        if (subtitle) subtitle.textContent = board.error ? 'Live departures unavailable' : board.partial ? 'TfL services only · National Rail unavailable'
            : board.provider === 'Trainiac' ? 'National Rail via Trainiac' : 'Live National Rail departures';
        if (board.error) document.getElementById('modal-departures').innerHTML = '<div class="no-data">Live departure sources are unavailable. This does not mean no trains are running. Check the station board or National Rail.</div>';
        else if (!deps.length) document.getElementById('modal-departures').innerHTML = '<div class="no-data">No upcoming departures on this board</div>';
    }

    setupNetworkMaps() {
        this.setupNetworkUI();
        this.setupTubeConnections();
        document.getElementById('network-open-tube')?.addEventListener('click', () => this.showScreen('tube'));
        document.getElementById('tube-page-status')?.addEventListener('click', () => {
            this.networkMode = 'tube';
            document.querySelectorAll('[data-network-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.networkMode === 'tube')));
            this.showScreen('lines'); document.getElementById('network-status-tab')?.click(); this._renderNetworkLines();
        });
        document.getElementById('tube-page-plan')?.addEventListener('click', () => document.getElementById('tube-route-form').scrollIntoView({ behavior: 'smooth', block: 'start' }));
        document.getElementById('quick-tube-fit')?.addEventListener('click', () => { this._quickTubeMap?.setMode?.('tube'); this._quickTubeMap?.fitRoutes?.(); });
        document.getElementById('quick-tube-central')?.addEventListener('click', () => { this._quickTubeMap?.setMode?.('tube'); this._quickTubeMap?.showCentral?.(); });
        document.getElementById('quick-tube-route')?.addEventListener('click', () => this._quickTubeMap?.fitRoute?.());
        const tubeExpand = document.getElementById('tube-map-expand');
        const expandTube = active => {
            document.getElementById('tube-map-canvas')?.classList.toggle('full-screen', active);
            tubeExpand?.setAttribute('aria-pressed', String(active));
            if (tubeExpand) tubeExpand.textContent = active ? 'Close full screen' : 'Full screen';
            this._quickTubeMap?.invalidateSize(); this._quickTubeMap?.fitRoute?.();
        };
        tubeExpand?.addEventListener('click', () => expandTube(tubeExpand.getAttribute('aria-pressed') !== 'true'));
        document.addEventListener('keydown', event => { if (event.key === 'Escape') expandTube(false); });
        const tubeKey = document.getElementById('tube-page-lines');
        if (tubeKey) {
            const names = { 'hammersmith-city': 'Hammersmith & City', 'waterloo-city': 'Waterloo & City' };
            tubeKey.innerHTML = JourneyNetworkMap.networkLines.filter(([, , mode]) => mode === 'tube').map(([id, colour]) => `<button type="button" data-tube-line="${id}" style="--service-colour:${colour}"><i></i>${this.escapeHtml(LINE_META[id]?.name || names[id] || id[0].toUpperCase() + id.slice(1))}</button>`).join('');
            tubeKey.querySelectorAll('[data-tube-line]').forEach(b => b.addEventListener('click', () => this.openLineDetail(b.dataset.tubeLine)));
        }
        document.getElementById('tube-origin-departures')?.addEventListener('click', () => {
            const station = this._tubeOrigins?.get(document.getElementById('tube-route-from').value);
            if (station) this.openStationHub(station);
        });
        document.getElementById('network-map-fit')?.addEventListener('click', () => this._tubeMap?.fitRoutes?.());
        const expand = document.getElementById('network-map-expand');
        const setExpanded = active => {
            document.querySelector('.network-map-canvas')?.classList.toggle('expanded', active);
            expand?.setAttribute('aria-pressed', String(active));
            if (expand) expand.textContent = active ? 'Close map' : 'Expand map';
            this._tubeMap?.invalidateSize();
        };
        expand?.addEventListener('click', () => setExpanded(expand.getAttribute('aria-pressed') !== 'true'));
        document.addEventListener('keydown', event => { if (event.key === 'Escape') setExpanded(false); });
        document.getElementById('tube-map-home')?.addEventListener('click', () => {
            this._networkLineFocus = null;
            this._networkFocusStation = { ...(this.savedHome || this.home), name: this.homeLabel() };
            this.centerOnHome({ network: true });
        });
        document.getElementById('tube-map-here')?.addEventListener('click', () => {
            this._networkFocusStation = null; this._networkLineFocus = null;
            this.locateMe({ network: true });
        });
        const tabs = ['network-status-tab', 'network-map-tab'].map(id => document.getElementById(id));
        const select = selected => {
            tabs.forEach(tab => {
                const active = tab === selected;
                tab.setAttribute('aria-selected', String(active));
                tab.tabIndex = active ? 0 : -1;
                document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
            });
            if (selected.id === 'network-map-tab') {
                if (!this._tubeMapStarted) document.getElementById('tube-location-status').textContent = 'Schematic · drag to explore, pinch or use + / − to zoom. Tap a station for its hub.';
                if (!this._tubeMapStarted) {
                    this._tubeMapStarted = true;
                    JourneyNetworkMap.mount({ element: document.getElementById('tube-map-frame'),
                        stationSelect: document.getElementById('tube-map-station'),
                        multiMode: true,
                        onNetworkStations: stations => {
                            this._stationHubRefs = this._stationHubRefs || new Map();
                            stations.forEach(station => this._stationHubRefs.set(station.id, station));
                        },
                        onRouteTarget: station => {
                            this.showScreen('tube');
                            const target = document.getElementById('tube-route-to');
                            if (target) { target.value = station.id; target.dispatchEvent(new Event('change')); }
                            const details = document.getElementById('tube-planner-details'); if (details) details.open = true;
                            document.getElementById('tube-route-submit')?.focus();
                            document.getElementById('tube-route-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        },
                        status: document.getElementById('tube-map-status'), leaflet: window.L,
                        onStation: station => this.openStationHub(station),
                        onPlanTarget: station => this._planToNetworkStation(station)
                    }).then(map => { this._tubeMap = map; this._applyNetworkMapFilter(); this._applyTubePrefill(); }).catch(() => {
                        document.getElementById('tube-map-status').textContent = 'Map unavailable. Open the official Tube map above.';
                    });
                } else this._tubeMap?.invalidateSize();
            }
        };
        tabs.forEach((tab, index) => {
            tab.addEventListener('click', () => select(tab));
            tab.addEventListener('keydown', event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[1] : tabs[1 - index];
                select(next); next.focus();
            });
        });
    }

    _openTubePage() {
        if (this._quickTubeStarted) { this._quickTubeMap?.invalidateSize(); return; }
        this._quickTubeStarted = true;
        const status = document.getElementById('quick-tube-map-status');
        const bundle = window.JourneyTubeNetwork;
        if (!bundle) { status.textContent = 'Bundled Tube diagram unavailable. Use the official TfL map link.'; return; }
        document.getElementById('tube-topology-date').textContent = `TfL station connections saved ${new Date(bundle.retrievedAt).toLocaleDateString('en-GB', { timeZone: 'Europe/London' })}. Diagram only; check live status before travelling.`;
        this._quickTubeMapReady = JourneyTubeMap.mount({ element: document.getElementById('quick-tube-map'), status,
            leaflet: window.L, initialData: bundle,
            stationSelect: document.getElementById('quick-tube-station'),
            routeFromSelect: document.getElementById('tube-route-from'), routeToSelect: document.getElementById('tube-route-to'),
            onStations: stations => { this._tubeStations = new Map(stations.map(s => [s.id, s])); },
            onNetworkStations: stations => {
                this._tubeOrigins = new Map(stations.map(s => [s.id, s]));
                this._tubeSearchFrom?.update(stations); this._tubeSearchTo?.update(stations); this._tubeSearchInfo?.update(stations);
                for (const id of ['tube-locate','tube-use-home']) { const shortcut=document.getElementById(id);if(shortcut)shortcut.disabled=!stations.length; }
                this._stationHubRefs = this._stationHubRefs || new Map();
                stations.forEach(s => this._stationHubRefs.set(s.id, s));
                const submit = document.getElementById('tube-route-submit'); if (submit) submit.disabled = !stations.length;
            },
            onRouteClear: () => {
                const summary = document.getElementById('tube-selection-summary'); if (summary) summary.hidden = true;
                const fit = document.getElementById('quick-tube-route'); if (fit) fit.hidden = true;
            },
            onStation: station => this.openStationHub(station),
            isSavedStation: station => this.isFavStation(station.id),
            onSaveStation: station => this.toggleFavStation({ ...station, modes: ['tube'], isBus: false }),
            onRouteTarget: station => {
                const to = document.getElementById('tube-route-to'); to.value = station.id; to.dispatchEvent(new Event('change',{bubbles:true}));
                document.getElementById('tube-route-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }).then(map => {
            this._quickTubeMap = map;
            if (map) {
                map.showCentral?.(); this._applyTubePrefill();
                window.dispatchEvent(new Event('journey:tube-ready'));
                status.textContent = 'Hand-positioned Tube diagram. Pinch or use + to read more stations; tap a station for next trains.';
            }
            return map;
        }).catch(() => { status.textContent = 'Tube diagram could not be loaded. Use the official TfL map link.'; });
    }

    setupNetworkUI() {
        this.networkMode = 'tube';
        try {
            const saved = JSON.parse(localStorage.getItem('pengedash-fav-lines') || '[]');
            this._favLineIds = Array.isArray(saved) ? saved.filter(id => /^[a-z0-9-]{1,80}$/.test(id)).slice(0, 60) : [];
        } catch (e) { this._favLineIds = []; }
        try { this._lineAlertsOn = localStorage.getItem('pengedash-line-alerts') === '1'; } catch (_) { this._lineAlertsOn = false; }
        document.querySelectorAll('[data-network-mode]').forEach(button => button.addEventListener('click', () => {
            this.networkMode = button.dataset.networkMode;
            this._networkLineFocus = null;
            document.querySelectorAll('[data-network-mode]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
            this._renderNetworkLines(); this._applyNetworkMapFilter();
            if (this._tubeMap) {
                this._tubeMap.fitRoutes?.();
                const status = document.getElementById('tube-location-status');
                if (status) status.textContent = `Showing ${JourneyNetworkMap.modes[this.networkMode] || (this.networkMode === 'favourites' ? 'saved' : 'all available')} routes. Home and Near me choose a local centre.`;
            }
        }));
        for (const [id, screen] of [['line-back', 'line'], ['station-back', 'station']]) document.getElementById(id)?.addEventListener('click', () => {
            if (history.state?.screen === screen) history.back(); else this.showScreen('lines');
        });
        const legend = document.getElementById('network-legend');
        if (legend && JourneyNetworkMap.networkLines) legend.innerHTML = JourneyNetworkMap.networkLines.map(([id, colour]) => `<span><i style="background:${colour}"></i>${this.escapeHtml(LINE_META[id]?.name || id.replace(/-/g, ' '))}</span>`).join('');
    }

    _applyNetworkMapFilter() {
        this._tubeMap?.setMode?.(this.networkMode || 'all', this._favLineIds || []);
        if (this._networkLineFocus) this._tubeMap?.focusLine?.(this._networkLineFocus);
        if (this._networkFocusStation && this._tubeMap) {
            this._tubeMap.focusLocation([this._networkFocusStation.lat, this._networkFocusStation.lon]);
            const status = document.getElementById('tube-location-status');
            if (status) status.textContent = `Schematic focus: ${this._tubeMap.focusedStation || this._networkFocusStation.name || 'selected station'}. Diagram distances are not walking distances.`;
            this._networkFocusStation = null;
        }
    }

    _toggleLineFavourite(lineId) {
        const saved = this._favLineIds || [];
        this._favLineIds = saved.includes(lineId) ? saved.filter(id => id !== lineId) : [...saved, lineId].slice(-60);
        try { localStorage.setItem('pengedash-fav-lines', JSON.stringify(this._favLineIds)); } catch (e) { /* preferences unavailable */ }
        this._renderNetworkLines();
        this._openPendingWidgetLine();
        if (this._lineAlertsOn) this._syncLineDisruptionAlerts();
    }

    _pinCommuteLines() {
        const defaults = ['windrush', 'jubilee', 'southern', 'southeastern'];
        const merged = [...new Set([...(this._favLineIds || []), ...defaults])].slice(0, 60);
        this._favLineIds = merged;
        try { localStorage.setItem('pengedash-fav-lines', JSON.stringify(merged)); } catch (_) {}
        this._renderNetworkLines();
        if (this._lineAlertsOn) this._syncLineDisruptionAlerts();
        this._toast?.('★ Pinned Windrush, Jubilee, Southern & Southeastern');
    }

    async toggleLineDisruptionAlerts() {
        if (this._lineAlertsOn) return this._disableLineDisruptionAlerts();
        return this._enableLineDisruptionAlerts();
    }

    async _enableLineDisruptionAlerts() {
        const ids = (this._favLineIds || []).slice(0, 20);
        if (!ids.length) { this._toast?.('Star at least one line first to enable alerts.'); return; }
        const enableInApp = (msg) => {
            this._lineAlertsOn = true;
            try { localStorage.setItem('pengedash-line-alerts', '1'); } catch (_) {}
            this._renderNetworkLines();
            this._toast?.(msg);
        };
        if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
            enableInApp('In-app favourite-line delay alerts enabled.');
            return;
        }
        try {
            const meta = await fetch(`${CONFIG.DARWIN_API_URL}/api/push/vapid`, { cache: 'no-store', signal: AbortSignal.timeout(6000) }).then(r => r.json());
            if (!meta || !meta.enabled || !meta.publicKey) {
                enableInApp('In-app favourite-line delay alerts enabled.');
                return;
            }
            const perm = await Notification.requestPermission();
            if (perm !== 'granted') {
                enableInApp('In-app favourite-line delay alerts enabled (browser push blocked).');
                return;
            }
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription()
                || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: this._vapidToBytes(meta.publicKey) });
            const res = await fetch(`${CONFIG.DARWIN_API_URL}/api/push/lines/subscribe`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ subscription: sub, lineIds: ids }),
                signal: AbortSignal.timeout(6000)
            });
            if (!res.ok) {
                enableInApp('In-app favourite-line delay alerts enabled.');
                return;
            }
            enableInApp(`Delay alerts enabled for ${ids.length === 1 ? 'your saved line' : `${ids.length} saved lines`}.`);
        } catch (_) {
            enableInApp('In-app favourite-line delay alerts enabled.');
        }
    }

    async _disableLineDisruptionAlerts() {
        try {
            const reg = ('serviceWorker' in navigator) ? await navigator.serviceWorker.ready : null;
            const sub = reg ? await reg.pushManager.getSubscription() : null;
            if (sub) {
                await fetch(`${CONFIG.DARWIN_API_URL}/api/push/lines/unsubscribe`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ endpoint: sub.endpoint }),
                    signal: AbortSignal.timeout(6000)
                });
            }
        } catch (_) { /* best effort */ }
        this._lineAlertsOn = false;
        try { localStorage.removeItem('pengedash-line-alerts'); } catch (_) {}
        this._renderNetworkLines();
        this._toast?.('Favourite-line delay alerts turned off.');
    }

    async _syncLineDisruptionAlerts() {
        const ids = (this._favLineIds || []).slice(0, 20);
        if (!ids.length) { return this._disableLineDisruptionAlerts(); }
        try {
            const reg = ('serviceWorker' in navigator) ? await navigator.serviceWorker.ready : null;
            const sub = reg ? await reg.pushManager.getSubscription() : null;
            if (!sub) return;
            await fetch(`${CONFIG.DARWIN_API_URL}/api/push/lines/subscribe`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ subscription: sub, lineIds: ids }),
                signal: AbortSignal.timeout(6000)
            });
        } catch (_) { /* ignore background sync error */ }
    }

    _renderLineHealthSchematic(colour, tone, statusText = '') {
        const closed = /service closed|no service|suspended|planned closure/i.test(String(statusText || ''));
        const isBad = tone === 'bad' && closed;
        const isWarn = tone === 'warn' || (tone === 'bad' && !closed);
        const lineCol = isBad ? '#ef4444' : colour || '#0b24a8';
        const midNode = isBad
            ? '<span class="lh-node lh-bad" aria-hidden="true">×</span>'
            : isWarn
                ? '<span class="lh-node lh-warn" aria-hidden="true">!</span>'
                : '<span class="lh-node" aria-hidden="true"></span>';
        return `<span class="line-health-track" style="--lh-col:${lineCol}" aria-hidden="true"><span class="lh-rail"></span><span class="lh-node"></span><span class="lh-node"></span>${midNode}<span class="lh-node"></span></span>`;
    }

    _renderJourneyTrack({ from = '', mid = '', to = '', mode = 'rail', walkMins = 0, isBike = false, isLive = false } = {}) {
        const clean = s => {
            const raw = String(s || '')
                .replace(/^(?:Home|Work)\s*\(([^)]+)\)$/i, '$1')
                .replace(/\s+(Underground|Rail|DLR|Overground)\s+Station$/i, '')
                .trim();
            return this.escapeHtml(raw.length > 18 ? raw.slice(0, 17).replace(/[,\s(]+$/, '') + '…' : raw);
        };
        const icon = this._jIcon(isBike ? 'cargo-bike' : mode === 'bus' ? 'bus' : 'rail', 15);
        const cls = isBike ? 'j-track bike' : 'j-track transit';
        const badge = isLive ? '<span class="jt-badge live">LIVE</span>' : '<span class="jt-badge est">EST</span>';
        const walkHtml = (!isBike && walkMins > 0)
            ? `<span class="jt-walk-seg"><span class="jt-walk-lbl">${this._jIcon('walk', 11)} ${walkMins}m</span><span class="jt-dots"></span></span>` : '';
        const midHtml = mid
            ? `<span class="jt-mid-stop"><span class="jt-node"></span><span class="jt-stop-lbl">${clean(mid)}</span></span>` : '';
        return `<div class="${cls}${mid ? ' has-mid' : ''}" aria-hidden="true">
            <div class="jt-line-row">
                <span class="jt-node start"></span>
                ${walkHtml}
                <span class="jt-solid"><span class="jt-veh">${icon}</span></span>
                ${midHtml}
                <span class="jt-rem"></span>
                <span class="jt-node end"></span>
            </div>
            <div class="jt-labels">
                <span>${clean(from)}</span>
                ${badge}
                <span>${clean(to)}</span>
            </div>
        </div>`;
    }

    _renderPlanFavLineAlert() {
        const box = document.getElementById('plan-fav-alert');
        if (!box) return;
        const all = this._networkLines || [];
        const favIssues = (this._favLineIds || [])
            .map(id => all.find(l => l.id === id))
            .filter(Boolean)
            .filter(l => ['bad', 'warn'].includes(JourneyNetworkMap.statusSummary(l).tone));
        if (!favIssues.length) { box.innerHTML = ''; return; }
        box.innerHTML = `<span class="pfa-icon" aria-hidden="true">▲</span><div class="pfa-items">${favIssues.map(line => {
            const state = JourneyNetworkMap.statusSummary(line);
            const name = LINE_META[line.id]?.name || line.name;
            return `<button type="button" class="pfa-pill" data-plan-fav-line="${this.escapeAttr(line.id)}"><b>${this.escapeHtml(name)}</b> <span class="pfa-status">${this.escapeHtml(state.text)}</span></button>`;
        }).join('')}</div><span class="pfa-arrow" aria-hidden="true">→</span>`;
        box.querySelectorAll('[data-plan-fav-line]').forEach(btn =>
            btn.addEventListener('click', () => this.openLineDetail(btn.dataset.planFavLine)));
    }

    _openPendingWidgetLine() {
        const id = this._pendingWidgetLine;
        if (!id || !this.lineDetails?.[id]) return;
        this._pendingWidgetLine = null;
        this.openLineDetail(id);
    }

    _localLineIds() {
        const all = this._networkLines || [];
        const allIds = new Set(all.map(l => l.id));
        const found = [];
        const add = id => { if (id && allIds.has(id) && !found.includes(id)) found.push(id); };
        (this.nearbyStations || []).forEach(st => {
            (st.lines || []).forEach(l => add(typeof l === 'string' ? l : l?.id));
            const modes = st.modes || [];
            if (modes.includes('overground')) add('windrush');
            if (modes.includes('tram')) add('tram');
            if (modes.includes('elizabeth-line')) add('elizabeth');
            if (modes.includes('dlr')) add('dlr');
        });
        if (!found.length) ['windrush', 'southern', 'thameslink', 'southeastern', 'tram'].forEach(add);
        return found.slice(0, 6);
    }

    _renderLinesLocalMap() {
        const el = document.getElementById('lines-local-map');
        if (!el || typeof L === 'undefined') return;
        if (this._linesLocalMap) {
            this._linesLocalMap.remove();
            this._linesLocalMap = null;
        }
        const lat = Number.isFinite(+this.home?.lat) ? +this.home.lat : CONFIG.LOCATION.lat;
        const lon = Number.isFinite(+this.home?.lon) ? +this.home.lon : CONFIG.LOCATION.lon;
        const map = L.map(el, { zoomControl: true, attributionControl: true }).setView([lat, lon], 14);
        this._linesLocalTileLayer = this._createMapTileLayer(map);
        this._linesLocalMap = map;
        const onCurrent = !!this.home?.isCurrentLocation;
        const center = [lat, lon];
        L.marker(center, { icon: this._mapIcon(onCurrent ? 'here' : 'home'), title: onCurrent ? 'You are here' : (this.home?.label || 'Home'), zIndexOffset: 1000 })
            .addTo(map).bindPopup(this.escapeHtml(onCurrent ? 'You are here' : (this.home?.label || 'Home')));
        const bounds = [center];
        (this.nearbyStations || []).slice(0, 10).forEach(st => {
            if (!Number.isFinite(+st.lat) || !Number.isFinite(+st.lon)) return;
            const m = L.marker([+st.lat, +st.lon], { icon: this._mapIcon(this._stationMode(st)), title: st.name }).addTo(map);
            m.bindPopup(`<b>${this.escapeHtml(st.name)}</b>`);
            m.on('click', () => this.openStopModal(st.id, st.name, false));
            bounds.push([+st.lat, +st.lon]);
        });
        if (bounds.length > 1) map.fitBounds(L.latLngBounds(bounds).pad(0.22), { maxZoom: 15 });
        setTimeout(() => map.invalidateSize(), 120);
    }

    _renderNetworkLines() {
        const target = document.getElementById('line-statuses');
        if (!target) return;
        const all = this._networkLines || [];
        const mode = this.networkMode || 'all';
        const favIds = this._favLineIds || [];
        const selected = all.filter(line => mode === 'all' || (mode === 'favourites' ? favIds.includes(line.id) : JourneyNetworkMap.lineMode(line) === mode));
        const issues = selected.filter(line => ['bad', 'warn'].includes(JourneyNetworkMap.statusSummary(line).tone));
        const unknown = selected.filter(line => JourneyNetworkMap.statusSummary(line).tone === 'unknown').length;
        const heroTitle = document.getElementById('lines-hero-title');
        if (heroTitle && selected.length) {
            heroTitle.textContent = issues.length
                ? `${issues.length} REPORTED CHANGE${issues.length === 1 ? '' : 'S'}`
                : 'ALL LINES GOOD SERVICE';
        }
        const summary = document.getElementById('network-alert-summary');
        const renderEditorialLineRow = (line, { highlight = false } = {}) => {
            const state = JourneyNetworkMap.statusSummary(line);
            const colour = JourneyNetworkMap.networkLines.find(([id]) => id === line.id)?.[1] || '#0b24a8';
            const name = LINE_META[line.id]?.name || line.name;
            return `<button type="button" class="ed-line-row${highlight ? ' is-fav-alert' : ''}" data-ed-line="${this.escapeAttr(line.id)}">
                <span class="ed-line-pill" style="background:${colour}" aria-hidden="true"></span>
                <span class="ed-line-name">${this.escapeHtml(name)}</span>
                <span class="ed-line-status ${state.tone}">${this.escapeHtml(state.text)}</span>
                ${this._renderLineHealthSchematic(colour, state.tone, state.text)}
                <span class="ed-line-chev" aria-hidden="true">›</span>
            </button>`;
        };
        if (summary) {
            const shownIssues = this._showAllLineChanges ? issues : issues.slice(0, 6);
            const moreBtn = issues.length > 6
                ? `<button type="button" class="ed-more-btn" id="ed-toggle-all-changes">${this._showAllLineChanges ? 'Show fewer' : `Show all ${issues.length} changes`}</button>` : '';
            const rowsHtml = shownIssues.length
                ? `<div class="ed-sec-kicker">LINE CHANGES</div><div class="ed-line-table">${shownIssues.map(l => renderEditorialLineRow(l)).join('')}</div>${moreBtn}`
                : `<div class="ed-line-empty">${unknown ? 'Some service statuses are unavailable.' : 'No disruption reported in this selection.'}</div>`;
            summary.innerHTML = selected.length ? rowsHtml : '';
            summary.querySelectorAll('[data-ed-line]').forEach(btn => btn.addEventListener('click', () => this.openLineDetail(btn.dataset.edLine)));
            document.getElementById('ed-toggle-all-changes')?.addEventListener('click', () => {
                this._showAllLineChanges = !this._showAllLineChanges;
                this._renderNetworkLines();
            });
        }
        const nearBox = document.getElementById('lines-near-you');
        if (nearBox) {
            const favLines = favIds.map(id => all.find(l => l.id === id)).filter(Boolean);
            const favIssues = favLines.filter(l => ['bad', 'warn'].includes(JourneyNetworkMap.statusSummary(l).tone));
            const favAlertHtml = favIssues.length
                ? `<div class="ed-sec-kicker ed-kicker-coral" role="status">FAVOURITE ALERT</div><div class="ed-line-table">${favIssues.map(l => renderEditorialLineRow(l, { highlight: true })).join('')}</div>` : '';
            const localLines = this._localLineIds().map(id => all.find(l => l.id === id)).filter(Boolean);
            const mapOpen = !!this._linesLocalMapOpen;
            nearBox.innerHTML = all.length ? `${favAlertHtml}
                <div class="ed-sec-kicker">CLOSEST LINES</div>
                <div class="ed-line-table">${localLines.map(l => renderEditorialLineRow(l)).join('')}</div>
                <button type="button" class="ed-full-cta" id="lines-local-map-toggle" aria-expanded="${mapOpen}" aria-controls="lines-local-map">${this._jIcon('map', 16)} <span>${mapOpen ? 'HIDE LOCAL MAP' : 'LOCAL MAP →'}</span></button>
                <div id="lines-local-map" ${mapOpen ? '' : 'hidden'} role="region" aria-label="Map of closest stations and lines"></div>` : '';
            nearBox.querySelectorAll('[data-ed-line]').forEach(btn => btn.addEventListener('click', () => this.openLineDetail(btn.dataset.edLine)));
            const toggle = document.getElementById('lines-local-map-toggle');
            if (toggle) {
                toggle.addEventListener('click', () => {
                    this._linesLocalMapOpen = !this._linesLocalMapOpen;
                    const mapEl = document.getElementById('lines-local-map');
                    toggle.setAttribute('aria-expanded', String(this._linesLocalMapOpen));
                    toggle.innerHTML = `${this._jIcon('map', 16)} <span>${this._linesLocalMapOpen ? 'HIDE LOCAL MAP' : 'LOCAL MAP →'}</span>`;
                    if (mapEl) mapEl.hidden = !this._linesLocalMapOpen;
                    if (this._linesLocalMapOpen) this._renderLinesLocalMap();
                });
                if (mapOpen) this._renderLinesLocalMap();
            }
        }
        const source = document.getElementById('network-source-status');
        if (source) source.textContent = this._networkStatusSource === 'live'
            ? `TfL status checked ${this._departureClock(new Date(this._networkStatusAt).toISOString())} London time. Status is network-wide, not a promise about your train.`
            : 'Cached status, not a current check. Refresh before relying on it.';
        const saved = document.getElementById('network-saved');
        if (saved) {
            const stations = (this.favStations || []).filter(s => !s.isBus).slice(0, 8);
            const alertsBtn = favIds.length
                ? `<button type="button" class="ed-alert-switch" id="line-alerts-toggle" aria-pressed="${!!this._lineAlertsOn}">${this._jIcon('bell', 14)} <span>ALERT ME ON DELAYS</span><span class="ed-switch-pill${this._lineAlertsOn ? ' on' : ''}" aria-hidden="true"></span></button>`
                : '';
            const quickPinBtn = !favIds.length
                ? `<button type="button" class="line-quick-pin" id="line-quick-pin-commute">Pin my commute lines (Windrush, Jubilee, Southern, Southeastern)</button>`
                : '';
            const savedLineRows = favIds.map(id => {
                const detail = this.lineDetails?.[id];
                const colour = JourneyNetworkMap.networkLines.find(([lid]) => lid === id)?.[1] || '#0b24a8';
                const tone = detail?.raw ? JourneyNetworkMap.statusSummary(detail.raw).tone : 'ok';
                const stText = detail?.status || 'Good Service';
                return `<button type="button" class="ed-saved-line-row" data-saved-line="${this.escapeAttr(id)}"><span class="ed-line-pill" style="background:${colour}" aria-hidden="true"></span><span class="ed-line-name">${this.escapeHtml(detail?.name || id)}</span><span class="ed-line-status ${tone}">${this.escapeHtml(stText)}</span><span class="ed-line-chev" aria-hidden="true">›</span></button>`;
            }).join('');
            const savedStationRows = stations.map((s, i) => `<button type="button" class="ed-saved-line-row" data-saved-station="${i}">${this._jIcon('pin', 15)}<span class="ed-line-name">${this.escapeHtml(s.name)}</span><span class="ed-line-chev" aria-hidden="true">›</span></button>`).join('');
            saved.innerHTML = `<div class="ed-saved-head"><span class="ed-sec-kicker">SAVED LINES</span>${alertsBtn}</div><div class="ed-line-table">${savedLineRows}${savedStationRows}</div>${!stations.length && !favIds.length ? '<p class="saved-empty">Tap ☆ next to any line below to pin it here and get instant disruption warnings.</p>' : ''}${quickPinBtn}`;
            saved.querySelectorAll('[data-saved-line]').forEach(b => b.addEventListener('click', () => this.openLineDetail(b.dataset.savedLine)));
            saved.querySelectorAll('[data-saved-station]').forEach(b => b.addEventListener('click', () => this.openStationHub(stations[+b.dataset.savedStation])));
            document.getElementById('line-alerts-toggle')?.addEventListener('click', () => this.toggleLineDisruptionAlerts());
            document.getElementById('line-quick-pin-commute')?.addEventListener('click', () => this._pinCommuteLines());
        }
        this._renderPlanFavLineAlert();
        this.renderCommuteCard?.();
        target.innerHTML = Object.entries(JourneyNetworkMap.modes).filter(([key]) => key !== 'bus').map(([key, title]) => {
            const group = selected.filter(line => JourneyNetworkMap.lineMode(line) === key);
            if (!group.length) return '';
            return `<section class="network-line-group"><h3>${title}<span>${group.length} service${group.length === 1 ? '' : 's'}</span></h3>${group.map(line => {
                const state = JourneyNetworkMap.statusSummary(line);
                const gloss = this._statusGloss(state.text);
                const colour = JourneyNetworkMap.networkLines.find(([id]) => id === line.id)?.[1] || '#556778';
                const isFav = favIds.includes(line.id);
                const name = LINE_META[line.id]?.name || line.name;
                return `<div class="network-line-item"><button type="button" class="network-line-row" data-line-id="${this.escapeAttr(line.id)}" style="--service-colour:${colour}"><span class="nlr-main"><b>${this.escapeHtml(name)}</b><small>${this.escapeHtml(gloss || (state.text === 'Good Service' ? 'No disruption reported by TfL' : 'Check service details'))}</small>${this._renderLineHealthSchematic(colour, state.tone, state.text)}</span><span class="network-status ${state.tone}">${this.escapeHtml(state.text)}</span><span aria-hidden="true">›</span></button><button type="button" class="network-line-star" data-fav-line="${this.escapeAttr(line.id)}" aria-pressed="${isFav}" aria-label="${isFav ? 'Remove' : 'Save'} ${this.escapeAttr(name)} ${isFav ? 'from' : 'to'} favourite lines">${isFav ? '★' : '☆'}</button></div>`;
            }).join('')}</section>`;
        }).join('') || '<p class="empty-hint">No services in this selection. Tap ☆ on any line to save it, or select another mode.</p>';
        target.querySelectorAll('[data-line-id]').forEach(button => button.addEventListener('click', () => this.openLineDetail(button.dataset.lineId)));
        target.querySelectorAll('[data-fav-line]').forEach(button => button.addEventListener('click', () => this._toggleLineFavourite(button.dataset.favLine)));
    }

    async _networkJson(path, live = false) {
        const response = await fetch(`https://api.tfl.gov.uk/${path}`, { cache: live ? 'no-store' : 'default', signal: AbortSignal.timeout(12000) });
        if (!response.ok || (live && response.headers?.get('X-Journey-Cached') === 'true')) throw new Error('TfL source unavailable.');
        return response.json();
    }

    _planToNetworkStation(station) {
        const ref = JourneyNetworkMap.networkStationReference(station);
        if (!ref) return;
        this._invalidateJourneySearch();
        document.getElementById('destination-input').value = ref.name;
        this._selectedDestination = { label: ref.name, id: ref.id };
        this.showScreen('plan');
        document.getElementById('from-text')?.focus();
    }

    async openStationHub(station, { refresh = false } = {}) {
        const ref = JourneyNetworkMap.networkStationReference(station);
        if (!ref) { if (station?.id) this.openStopModal(station.id, station.name, false); return; }
        this._stationHubRefs = this._stationHubRefs || new Map(); this._stationHubRefs.set(ref.id, ref);
        if (!refresh) this.showScreen('station', { state: { stationId: ref.id } });
        const revision = this._hubRevision = (this._hubRevision || 0) + 1;
        clearTimeout(this._hubExpiry);
        const target = document.getElementById('station-hub-content');
        target.innerHTML = `<div class="network-detail-head"><div><p>Station hub</p><h2>${this.escapeHtml(ref.name)}</h2></div></div><p role="status">Loading verified station information...</p>`;
        try {
            const raw = await this._networkJson(`StopPoint/${encodeURIComponent(ref.id)}`);
            const profile = JourneyNetworkMap.stationProfile(raw, ref);
            if (revision !== this._hubRevision || this.currentScreen !== 'station') return;
            const knownRail = [...(CONFIG.LIVE_NOW_STATIONS || []), ...(this.nearbyStations || [])].find(s => /^[A-Z]{3}$/.test(s.crs || '') && (s.id === ref.id || profile.arrivalsIds.includes(s.id)));
            const rail = knownRail && profile.modes.includes('national-rail') ? TransitData.loadBoard(knownRail, {
                railBase: CONFIG.DARWIN_API_URL,
                backupBase: CONFIG.RAIL_BACKUP_URL,
                fetcher: fetch
            }).catch(() => null) : Promise.resolve(null);
            const [responses, disruptions, railBoard] = await Promise.all([
                Promise.all(profile.arrivalsIds.map(id => this._networkJson(`StopPoint/${encodeURIComponent(id)}/Arrivals`, true).catch(() => null))),
                this._networkJson(`StopPoint/${encodeURIComponent(ref.id)}/Disruption`, true).catch(() => null), rail
            ]);
            if (revision !== this._hubRevision || this.currentScreen !== 'station') return;
            const predictions = JourneyNetworkMap.verifiedArrivals(responses.filter(Array.isArray).flat(), profile.arrivalsIds);
            const warnings = Array.isArray(disruptions) ? disruptions.map(d => d.description).filter(s => typeof s === 'string').slice(0, 12) : null;
            const railRows = railBoard && TransitData.freshBoard(railBoard) && railBoard.source === 'National Rail' ? railBoard.deps : [];
            const checked = new Date().toISOString();
            const partial = !responses.length || responses.some(r => !Array.isArray(r)) || (profile.modes.includes('national-rail') && !railRows.length);
            const favourite = this.isFavStation(ref.id);
            const badges = profile.modes.map(m => `<span class="network-mode-badge" data-service-mode="${m}">${this.escapeHtml(JourneyNetworkMap.modes[m])}</span>`).join('');
            const arrivalRows = predictions.map(a => `<article class="hub-departure"><div><b>${this.escapeHtml(a.lineName || a.lineId || JourneyNetworkMap.modes[a.modeName])}</b><span>${this.escapeHtml(a.destinationName)}</span>${a.platformName && !/unknown/i.test(a.platformName) ? `<small>${this.escapeHtml(a.platformName)}</small>` : ''}</div><div><b>${Math.max(0, Math.ceil((Date.parse(a.expectedArrival) - Date.now()) / 60000))} min</b><small>${this._departureClock(a.expectedArrival)}</small></div></article>`).join('');
            const nationalRows = railRows.slice(0, 8).map(a => `<article class="hub-departure"><div><b>National Rail${a.line ? ` · ${this.escapeHtml(a.line)}` : ''}</b><span>${this.escapeHtml(a.dest)}</span>${a.plat ? `<small>Platform ${this.escapeHtml(a.plat)}</small>` : ''}</div><div><b>${a.cancelled ? 'Cancelled'
                : a.forecastStatus === 'delayed_no_estimate' ? 'Delayed · no estimate' : a.forecastStatus === 'no_information' ? `Scheduled ${this.escapeHtml(a.sched)}`
                    : Number.isFinite(a.mins) ? `${Math.max(0, a.mins)} min` : this.escapeHtml(a.exp || a.sched || 'Check station board')}</b>${railBoard.provider === 'Trainiac' ? '<small>via Trainiac</small>' : ''}</div></article>`).join('');
            target.innerHTML = `<div class="network-detail-head"><div><p>Station hub${profile.zone ? ` · Zone ${this.escapeHtml(profile.zone)}` : ''}</p><h2>${profile.modes.includes('tube') ? this._routeRoundel('tube') : ''}<span>${this.escapeHtml(profile.name)}</span></h2></div><button id="hub-star" class="network-star" aria-pressed="${favourite}" aria-label="${favourite ? 'Unsave' : 'Save'} station">${favourite ? '★' : '☆'}</button></div>
                <div class="network-mode-badges">${badges}</div>
                <div class="hub-tabs" role="group" aria-label="Station sections">${['Departures', 'Station', 'Accessibility', 'Connections'].map((label, i) => `<button data-hub-tab="${i}" aria-pressed="${!i}" aria-controls="hub-panel-${i}">${label}</button>`).join('')}</div>
                <section id="hub-panel-0"><div class="section-head"><h3>Next departures</h3><button id="hub-refresh" class="hub-refresh">Refresh</button></div><p id="hub-freshness" class="map-source" role="status">Checked ${this._departureClock(checked)} London time${partial ? ' · partial coverage' : ''}. Rail predictions only, grouped by source. TfL${railRows.length ? ' and National Rail' : ''} may not represent every service. Bus services are listed in Connections.</p><div id="hub-live-rows">${arrivalRows ? `<h4 class="hub-source-title">TfL predictions</h4>${arrivalRows}` : ''}${nationalRows ? `<h4 class="hub-source-title">National Rail board</h4>${nationalRows}` : ''}${!arrivalRows && !nationalRows ? '<p class="empty-hint">No verified upcoming predictions were received. This does not mean no trains are running.</p>' : ''}</div>${profile.modes.includes('national-rail') && !railRows.length ? '<p class="map-source">A verified National Rail board is not available here. TfL predictions may omit National Rail services.</p>' : ''}${profile.modes.includes('national-rail') ? '<a class="hub-external" href="https://www.nationalrail.co.uk/live-trains/departures/" target="_blank" rel="noopener noreferrer">Check National Rail live departures</a>' : '<a class="hub-external" href="https://tfl.gov.uk/status-updates/" target="_blank" rel="noopener noreferrer">Check TfL service updates</a>'}</section>
                <section id="hub-panel-1" hidden class="network-status-card"><h3>Station information</h3><p>${this.escapeHtml(profile.address || 'Address not provided by TfL.')}</p><p class="map-source">Registered station information, not a live staffing or facilities check.</p><button id="hub-on-map">Show on network map</button></section>
                <section id="hub-panel-2" hidden><div class="hub-facilities"><article><b>Lifts</b><span>${this.escapeHtml(profile.properties.Lifts || 'Not reported')}</span></article><article><b>Step-free route</b><span>Check official station guidance</span></article><article><b>Toilets</b><span>${this.escapeHtml(profile.properties.Toilets || 'Not reported')}</span></article></div><p class="map-source">A registered lift count does not confirm it is operating, serves every platform, or provides step-free access to your train.</p><div class="network-status-card"><h3>Station updates</h3>${warnings === null ? '<p>Current station disruption source unavailable.</p>' : warnings.length ? warnings.map(w => `<p>${this.escapeHtml(w)}</p>`).join('') : '<p>No station disruption was returned by TfL. This is not a guarantee that every lift or route is available.</p>'}</div><a class="hub-external" href="https://tfl.gov.uk/transport-accessibility/" target="_blank" rel="noopener noreferrer">Check TfL accessibility guidance</a></section>
                <section id="hub-panel-3" hidden class="network-status-card"><h3>Services at this station</h3><p class="map-source">TfL-reported services, not estimated walking links or confirmation that a connection is running.</p>${profile.services.map(s => `<div class="hub-service"><b>${this.escapeHtml(s.name)}</b><span>${this.escapeHtml(JourneyNetworkMap.modes[s.mode] || 'Mode not reported')}</span></div>`).join('') || '<p>Service connections were not supplied.</p>'}</section>
                <div class="network-detail-actions"><button id="hub-plan">Plan a journey here</button><button id="hub-map">On the network</button></div>`;
            document.querySelectorAll('[data-hub-tab]').forEach(button => button.addEventListener('click', () => {
                document.querySelectorAll('[data-hub-tab]').forEach(b => {
                    const active = b === button; b.setAttribute('aria-pressed', String(active));
                    document.getElementById(`hub-panel-${b.dataset.hubTab}`).hidden = !active;
                });
            }));
            document.getElementById('hub-refresh').onclick = () => this.openStationHub(ref, { refresh: true });
            document.getElementById('hub-plan').onclick = () => this._planToNetworkStation(profile);
            const onMap = () => {
                if (profile.modes.includes('tube')) {
                    this.showScreen('tube');
                    this._quickTubeMapReady?.then(map => { map?.setMode?.('tube'); map?.focusLocation?.([profile.lat, profile.lon]); });
                    return;
                }
                this._networkFocusStation = profile; this._networkLineFocus = null;
                if (!profile.modes.includes(this.networkMode)) this.networkMode = profile.modes.find(m => m !== 'bus') || 'all';
                document.querySelectorAll('[data-network-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.networkMode === this.networkMode)));
                this.showScreen('lines'); document.getElementById('network-map-tab').click(); this._applyNetworkMapFilter();
            };
            document.getElementById('hub-map').onclick = onMap; document.getElementById('hub-on-map').onclick = onMap;
            document.getElementById('hub-star').onclick = () => {
                try { this.toggleFavStation({ ...ref, modes: profile.modes, isBus: false }); }
                catch (error) { this._toast(error.message); return; }
                const button = document.getElementById('hub-star'), saved = this.isFavStation(ref.id);
                button.textContent = saved ? '★' : '☆'; button.setAttribute('aria-pressed', String(saved)); button.setAttribute('aria-label', `${saved ? 'Unsave' : 'Save'} station`);
                this._renderNetworkLines();
            };
            const maxAge = Math.min(90000, ...predictions.map(a => 90000 - (Date.now() - Date.parse(a.timestamp))),
                railRows.length ? 90000 - (Date.now() - railBoard.at) : 90000);
            this._hubExpiry = setTimeout(() => {
                if (revision !== this._hubRevision || this.currentScreen !== 'station') return;
                document.getElementById('hub-live-rows').textContent = 'These departure predictions have expired. Refresh for a current check.';
                document.getElementById('hub-freshness').textContent = 'Departure check expired. Station information is separate.';
            }, Math.max(1000, maxAge));
        } catch (error) {
            if (revision !== this._hubRevision || this.currentScreen !== 'station') return;
            target.innerHTML = `<div class="network-detail-head"><h2>${this.escapeHtml(ref.name)}</h2></div><p role="status">Station data could not be verified. No saved departure times are being reused.</p><button id="hub-retry" class="go-btn">Retry station check</button>`;
            document.getElementById('hub-retry').onclick = () => this.openStationHub(ref, { refresh: true });
        }
    }

    setupTubeConnections() {
        const form = document.getElementById('tube-route-form');
        if (!form) return;
        const invalidate = () => {
            this._tubeRouteGeneration = (this._tubeRouteGeneration || 0) + 1;
            this._tubeRouteAbort?.abort();
            clearTimeout(this._tubeRouteExpiry);
            document.getElementById('tube-route-results').replaceChildren();
            this._tubeRouteOptions = []; this._quickTubeMap?.clearRoute?.();
            document.getElementById('tube-route-status').textContent = 'Choose your origin and destination, then find the quickest connection.';
            const button = document.getElementById('tube-route-submit');
            button.disabled = !this._tubeStations?.size;
            button.setAttribute('aria-busy', 'false');
            const departures = document.getElementById('tube-origin-departures');
            if (departures) departures.disabled = !this._tubeOrigins?.has(document.getElementById('tube-route-from').value);
        };
        form.addEventListener('change', invalidate);
        form.addEventListener('submit', event => { event.preventDefault(); this.findTubeConnection(); });
        this.setupTubeSearch();
    }

    setupTubeSearch() {
        if (typeof JourneyTubeSearch === 'undefined' || !document.getElementById('tube-from-query')) return;
        const labelFor = value => value === 'here' ? this._tubeLocationLabel || 'Your current location'
            : value === 'home' ? this.homeLabel() : value === 'selected-origin' ? this._tubeCustomOrigin?.name : '';
        for (const side of ['from','to']) {
            const picker=JourneyTubeSearch.mount({root:document.getElementById(`tube-${side}-search`),input:document.getElementById(`tube-${side}-query`),
                list:document.getElementById(`tube-${side}-suggestions`),status:document.getElementById(`tube-${side}-search-status`),
                select:document.getElementById(`tube-route-${side}`),labelFor});
            this[side==='from'?'_tubeSearchFrom':'_tubeSearchTo']=picker;
        }
        document.getElementById('tube-locate').addEventListener('click',()=>this._locateTubeOrigin());
        this._tubeSearchInfo=JourneyTubeSearch.mount({root:document.getElementById('tube-info-search'),input:document.getElementById('tube-info-query'),
            list:document.getElementById('tube-info-suggestions'),status:document.getElementById('tube-info-search-status'),
            select:document.getElementById('quick-tube-station'),labelFor:()=>''});
        document.getElementById('tube-use-home').addEventListener('click',()=>{
            const from=document.getElementById('tube-route-from');from.value='home';from.dispatchEvent(new Event('change',{bubbles:true}));
        });
        document.getElementById('tube-route-form').addEventListener('change',()=>{
            this._tubeLocationGeneration=(this._tubeLocationGeneration||0)+1;
            const choice=document.getElementById('tube-route-from').value;
            if(choice!=='here') {
                this._tubeLocatedPosition=null;
                document.getElementById('tube-nearby-options').replaceChildren();
                document.getElementById('tube-origin-status').textContent=choice==='home' ? `${this.homeLabel()} selected. Not your phone location.`
                    : choice ? 'Starting point selected. Location will not be used.' : 'Choose a station suggestion, Locate me or Home.';
            }
        });
    }

    async _locateTubeOrigin() {
        const button=document.getElementById('tube-locate'),status=document.getElementById('tube-origin-status');
        // Clear an old origin before requesting a fix; never fall back to Home.
        const from=document.getElementById('tube-route-from');from.value='';from.dispatchEvent(new Event('change',{bubbles:true}));
        const generation=this._tubeLocationGeneration=(this._tubeLocationGeneration||0)+1;
        button.disabled=true;button.setAttribute('aria-busy','true');status.textContent='Locating you. Your browser may ask for permission…';
        try {
            const position=await this._acquirePosition();
            if(generation!==this._tubeLocationGeneration)return;
            const fix=JourneyTubeSearch.locationFix(position),nearest=JourneyTubeSearch.nearby([...this._tubeStations.values()],fix);
            this._tubeLocatedPosition=position;
            this._tubeLocationLabel=nearest[0]?.distance<3000 ? `Your location near ${nearest[0].name}` : 'Your current location';
            from.value='here';from.dispatchEvent(new Event('change',{bubbles:true}));
            const distance=m=>m<1000 ? `${Math.round(m/10)*10} m` : `${(m/1000).toFixed(1)} km`;
            status.textContent=`${this._tubeLocationLabel} · accuracy ±${Math.ceil(fix.accuracy)} m. Routes start at your actual position, including walking. Location is sent to TfL only when you find a route.`;
            for(const station of nearest.filter(s=>s.distance<=5000)) {
                const b=document.createElement('button');b.type='button';b.textContent=`Start at ${station.name} · ${distance(station.distance)} away`;
                b.addEventListener('click',()=>{from.value=station.id;from.dispatchEvent(new Event('change',{bubbles:true}));});
                document.getElementById('tube-nearby-options').append(b);
            }
        } catch(error) {
            if(generation!==this._tubeLocationGeneration)return;
            status.textContent=error.code===1 ? 'Location permission denied. Search your starting station or choose Home. No fallback was used.'
                : error.code===3 ? 'Location timed out. Retry Locate me, or search your starting station.' : error.message || 'Location unavailable. Search your starting station instead.';
        } finally {button.disabled=false;button.setAttribute('aria-busy','false');}
    }

    _applyTubePrefill() {
        const selection = this._tubePrefill;
        if (!selection) return;
        if (!this._tubeStations?.size || !this._tubeOrigins?.size) {
            const status = document.getElementById('tube-route-status');
            if (status) status.textContent = `Loading station connections for ${selection.origin?.label || (selection.originChoice === 'home' ? 'Saved Home' : 'selected starting point')} to ${selection.destination?.label || 'selected destination'}...`;
            return;
        }
        const from = document.getElementById('tube-route-from'), to = document.getElementById('tube-route-to');
        from.querySelector('[value="selected-origin"]')?.remove();
        this._tubeCustomOrigin = null;
        if (selection.originChoice === 'place' && JourneyGuidance.validJourneyCoordinates(selection.origin)) {
            this._tubeCustomOrigin = { ...selection.origin, name: selection.origin.label || 'Selected starting point' };
            const option = document.createElement('option'); option.value = 'selected-origin'; option.textContent = this._tubeCustomOrigin.name;
            from.append(option); from.value = option.value;
        } else from.value = ['here', 'home'].includes(selection.originChoice) ? selection.originChoice : '';
        const destination = selection.destination;
        const chosen = destination && [...this._tubeStations.values()].find(s => s.id === destination.id || s.routingId === destination.id || s.icsId === destination.id);
        to.value = chosen?.id || '';
        document.getElementById('tube-route-form').dispatchEvent(new Event('change'));
        this._tubeSearchFrom?.sync(); this._tubeSearchTo?.sync();
        this._tubePrefill = null;
    }

    async findTubeConnection() {
        const status = document.getElementById('tube-route-status');
        const results = document.getElementById('tube-route-results');
        const button = document.getElementById('tube-route-submit');
        const generation = this._tubeRouteGeneration = (this._tubeRouteGeneration || 0) + 1;
        this._tubeRouteAbort?.abort();
        clearTimeout(this._tubeRouteExpiry);
        this._tubeRouteAbort = new AbortController();
        const controller = this._tubeRouteAbort;
        const timeout = setTimeout(() => controller.abort(), 20000);
        results.replaceChildren(); button.disabled = true; button.setAttribute('aria-busy', 'true');
        this._quickTubeMap?.clearRoute?.(); this._tubeRouteOptions = [];
        status.textContent = 'Finding the quickest Tube connection...';
        try {
            const destination = this._tubeStations?.get(document.getElementById('tube-route-to').value);
            if (!destination) throw new Error('Choose a destination Tube station first.');
            const selected = document.getElementById('tube-route-from').value;
            let origin, originLabel;
            if (selected === 'here') {
                status.textContent = 'Getting this phone\'s location...';
                const held=this._tubeLocatedPosition;
                const position = held && Date.now()-held.timestamp<=120000 ? held : await this._acquirePosition();
                if (typeof JourneyTubeSearch !== 'undefined') {
                    const fix=JourneyTubeSearch.locationFix(position);
                    if (generation !== this._tubeRouteGeneration) return;
                    if(position!==held) {
                        this._tubeLocatedPosition=position;this._tubeLocationLabel='Your current location';this._tubeSearchFrom?.sync();
                        const hint=document.getElementById('tube-origin-status');
                        if(hint)hint.textContent=`Fresh location obtained · accuracy ±${Math.ceil(fix.accuracy)} m. Walking access is included.`;
                        document.getElementById('tube-nearby-options')?.replaceChildren();
                    }
                }
                if (!Number.isFinite(position.timestamp) || Date.now() - position.timestamp > 120000 || position.timestamp > Date.now() + 10000) {
                    throw new Error('Your phone returned an old location. Retry or select Saved Home.');
                }
                origin = { lat: position.coords.latitude, lon: position.coords.longitude }; originLabel = this._tubeLocationLabel || 'Phone location';
            } else if (selected === 'home') {
                origin = this.savedHome || CONFIG.DEFAULT_HOME; originLabel = this.homeLabel();
            } else {
                origin = selected === 'selected-origin' ? this._tubeCustomOrigin : this._tubeOrigins?.get(selected) || this._tubeStations?.get(selected);
                originLabel = origin?.name;
            }
            if (generation !== this._tubeRouteGeneration) return;
            if (controller.signal.aborted) throw new Error('Route request timed out.');
            const tubeOnly = document.getElementById('tube-route-tube-only').checked;
            const url = JourneyGuidance.tubeConnectionUrl(origin, destination, tubeOnly);
            status.textContent = 'Checking TfL route estimates...';
            const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
            if (response.status === 300) throw new Error('TfL could not identify the selected endpoints exactly. Choose the exact stations again; no suggested place has been substituted.');
            if (!response.ok) throw new Error('TfL routing is unavailable. Please retry or use TfL Journey Planner.');
            const data = await response.json();
            const checkedAt = Date.now();
            const routes = JourneyGuidance.rankTubeConnections(data, checkedAt, tubeOnly);
            if (generation !== this._tubeRouteGeneration) return;
            if (controller.signal.aborted) throw new Error('Route request timed out.');
            if (!routes.length) throw new Error('TfL returned no usable Tube connection among these options. Try changing the origin or unticking Tube + walking only.');
            const time = epoch => new Date(epoch).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
            const arrivalLabel = epoch => new Date(epoch).toLocaleString('en-GB', { timeZone: 'Europe/London',
                weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
            status.textContent = `Checked ${time(checkedAt)} London time. Estimates, not guaranteed live connections.`;
            this._tubeSelection = { from: selected === 'selected-origin' ? origin?.id : selected,
                fromName: originLabel, to: destination.id, toName: destination.name, tubeOnly };
            const escape = value => this.escapeHtml(String(value || ''));
            results.innerHTML = routes.map((route, index) => {
                const steps = route.journey.legs.map(leg => {
                    const from = leg.departurePoint?.commonName || '', to = leg.arrivalPoint?.commonName || '';
                    const instruction = leg.instruction?.summary || leg.mode?.name || leg.mode?.id;
                    const depart = JourneyGuidance.tflJourneyInstant(leg.departureTime);
                    const warnings = [...new Set((Array.isArray(leg.disruptions) ? leg.disruptions : []).slice(0, 8).map(d => d.description).filter(d => typeof d === 'string' && d.length < 3000))];
                    return `<li><strong>${escape(instruction)}</strong><span class="tube-step-endpoints">${escape(from)} &rarr; ${escape(to)}</span><span>${Number.isFinite(leg.duration) ? `${Math.ceil(leg.duration)} min` : 'Time unavailable'}${Number.isFinite(depart) ? ` · Depart ${time(depart)} London (estimate)` : ''}</span>${warnings.map(w => `<details class="tube-route-warning"><summary>TfL route update: ${escape(w.split(' - ')[0].slice(0,160))}</summary><p>${escape(w)}</p></details>`).join('')}</li>`;
                }).join('');
                return `<article class="tube-route-card"><p class="tube-route-label">${index === 0 ? 'Quickest returned connection' : 'Alternative connection'}</p>
                    <h3>${route.totalMinutes} min from now <span>Arrive ${arrivalLabel(route.arrival)} London</span></h3>
                    <p class="tube-result-endpoints"><span><small>START</small><b>${escape(originLabel)}</b></span><span aria-hidden="true">&rarr;</span><span><small>FINISH</small><b>${escape(destination.name)}</b></span></p>
                    <p>${route.changes} change${route.changes === 1 ? '' : 's'} &middot; ${route.walking == null ? 'Walking time unavailable' : `${route.walking} min walking`} &middot; ${route.leaveInMinutes ? `Leave in ${route.leaveInMinutes} min` : 'Leave now'}</p>
                    <div class="tube-result-buttons"><button type="button" class="tube-follow-route" data-follow-tube-route="${index}">Follow this journey</button><button type="button" class="tube-show-route" data-show-tube-route="${index}">Show on map</button><button type="button" data-save-tube-route="${index}">Save route</button></div>
                    <p class="map-source">Follow uses the timetable and manual steps, not GPS or vehicle tracking. Check station boards.</p>
                    <h4>Your route, step by step</h4><ol class="tube-itinerary">${steps}</ol></article>`;
            }).join('');
            this._tubeRouteOptions = routes;
            results.querySelectorAll?.('[data-show-tube-route]').forEach(b => b.addEventListener('click', () => this._showTubeRoute(+b.dataset.showTubeRoute)));
            results.querySelectorAll?.('[data-follow-tube-route]').forEach(b => b.addEventListener('click', () => {
                const route = this._tubeRouteOptions?.[+b.dataset.followTubeRoute]; if (!route) return;
                this._lastJourneys = this._tubeRouteOptions.map(r => r.journey); this._resultSetId = (this._resultSetId || 0) + 1;
                this.showJourneyDetail(route.journey, destination.name, { returnScreen: 'tube', originLabel });
            }));
            results.querySelectorAll?.('[data-save-tube-route]').forEach(b => b.addEventListener('click', () => {
                try { this._saveTubeSelection(this._tubeSelection); b.textContent = 'Saved in Saved'; }
                catch (error) { b.textContent = 'Not saved'; this._toast(error.message); }
            }));
            this._showTubeRoute(0, { scroll: false });
            results.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
            const actions = document.createElement('div'); actions.className = 'tube-result-actions';
            const originStation = this._tubeOrigins?.get(selected);
            if (originStation) {
                const departures = document.createElement('button'); departures.type = 'button'; departures.textContent = `Next trains at ${originStation.name}`;
                departures.addEventListener('click', () => this.openStationHub(originStation)); actions.append(departures);
            }
            const lineIds = [...new Set(routes[0].journey.legs.flatMap(leg => (leg.routeOptions || []).flatMap(option => option.lineIdentifier?.id ? [option.lineIdentifier.id] : [])))];
            lineIds.filter(id => JourneyNetworkMap.tubeLineIds.includes(id)).forEach(id => {
                const line = document.createElement('button'); line.type = 'button'; line.textContent = `${LINE_META[id]?.name || id} status & delays`;
                line.addEventListener('click', () => this.openLineDetail(id)); actions.append(line);
            });
            results.append(actions);
            this._tubeRouteExpiry = setTimeout(() => {
                if (generation !== this._tubeRouteGeneration) return;
                results.replaceChildren(); status.textContent = 'These route estimates have expired. Find the quickest connection again for current options.';
                this._tubeRouteOptions = []; this._quickTubeMap?.clearRoute?.();
            }, 120000);
        } catch (error) {
            if (generation !== this._tubeRouteGeneration) return;
            status.textContent = error.code === 1
                ? 'Phone location was denied. Allow location, or choose Saved Home / a station. No other origin has been substituted.'
                : controller.signal.aborted ? 'The route request timed out. Please try again.' : error.message || 'Could not check routes. Please retry.';
        } finally {
            clearTimeout(timeout);
            if (generation === this._tubeRouteGeneration) { button.disabled = false; button.setAttribute('aria-busy', 'false'); }
        }
    }

    _showTubeRoute(index, { scroll = true } = {}) {
        const route = this._tubeRouteOptions?.[index];
        if (!route || !this._quickTubeMap?.showJourney) return;
        const result = this._quickTubeMap.showJourney(route.journey);
        document.querySelectorAll('[data-show-tube-route]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.showTubeRoute === index)));
        const summary = document.getElementById('tube-selection-summary');
        if (summary) {
            summary.replaceChildren(); summary.hidden = false;
            const title = document.createElement('b'), detail = document.createElement('span');
            title.textContent = this._tubeSelection ? `${this._tubeSelection.fromName} → ${this._tubeSelection.toName}` : 'Your selected route';
            detail.textContent = `${route.totalMinutes} min · ${route.changes} change${route.changes === 1 ? '' : 's'}. ${result.complete ? 'Highlighted below; follow the itinerary for each step.' : 'Partial map highlight; follow the full itinerary.'}`;
            summary.append(title, detail);
        }
        const fit = document.getElementById('quick-tube-route'); if (fit) fit.hidden = !result.drawn;
        if (scroll) document.getElementById('tube-map-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    _readSavedTubeRoutes() {
        try {
            const raw = localStorage.getItem('journey-saved-tube-routes');
            if (!raw || raw.length > 20000) return [];
            const routes = JSON.parse(raw);
            return Array.isArray(routes) ? routes.filter(r => r && typeof r.from === 'string' && typeof r.to === 'string'
                && /^(?:here|home|[A-Z0-9]{5,32})$/.test(r.from) && /^[A-Z0-9]{5,32}$/.test(r.to)
                && typeof r.fromName === 'string' && r.fromName.length <= 160 && typeof r.toName === 'string'
                && r.toName.length <= 160 && typeof r.tubeOnly === 'boolean').slice(0, 12) : [];
        } catch { return []; }
    }

    _saveTubeSelection(selection) {
        if (!selection || !['here','home'].includes(selection.from) && !this._tubeOrigins?.has(selection.from)
            && !this._tubeStations?.has(selection.from)) throw new Error('Choose a named station, Home or current location before saving this route.');
        if (!this._tubeStations?.has(selection.to)) throw new Error('Choose an exact destination station before saving.');
        const saved = { from: selection.from, fromName: String(selection.fromName).slice(0,160), to: selection.to,
            toName: String(selection.toName).slice(0,160), tubeOnly: !!selection.tubeOnly };
        const routes = this._readSavedTubeRoutes().filter(r => r.from !== saved.from || r.to !== saved.to || r.tubeOnly !== saved.tubeOnly);
        try { localStorage.setItem('journey-saved-tube-routes', JSON.stringify([saved, ...routes].slice(0,12))); }
        catch { throw new Error('Could not save this route on this device. Check available storage.'); }
        this.renderSavedTubeRoutes();
    }

    renderSavedTubeRoutes() {
        const list = document.getElementById('saved-tube-routes'); if (!list) return;
        const routes = this._readSavedTubeRoutes();
        list.innerHTML = routes.length ? routes.map((r,i) => `<div class="saved-item"><button type="button" class="saved-item-go" data-open-tube-saved="${i}">${this._jIcon('route', 16)} <span>${this.escapeHtml(r.fromName)} &rarr; ${this.escapeHtml(r.toName)}</span></button><button type="button" class="saved-item-x" data-remove-tube-saved="${i}" aria-label="Remove saved Tube route">&times;</button></div>`).join('')
            : `<div class="saved-empty-hero">
                <div class="saved-empty-motif" aria-hidden="true"><span class="sem-node"></span><span class="sem-rail"></span><span class="sem-node mid"></span><span class="sem-rail"></span><span class="sem-node"></span></div>
                <p class="saved-empty">Save a Tube route after searching. Reopening checks fresh times, not old predictions.</p>
                <button type="button" class="ed-full-cta" id="saved-plan-route-cta">PLAN A ROUTE →</button>
            </div>`;
        document.getElementById('saved-plan-route-cta')?.addEventListener('click', () => this.showScreen('tube'));
        list.querySelectorAll('[data-open-tube-saved]').forEach(b => b.addEventListener('click', () => this._openSavedTubeRoute(+b.dataset.openTubeSaved)));
        list.querySelectorAll('[data-remove-tube-saved]').forEach(b => b.addEventListener('click', () => {
            const updated = this._readSavedTubeRoutes(); updated.splice(+b.dataset.removeTubeSaved,1);
            try { localStorage.setItem('journey-saved-tube-routes', JSON.stringify(updated)); this.renderSavedTubeRoutes(); }
            catch { this._toast('Could not remove this saved route.'); }
        }));
    }

    async _openSavedTubeRoute(index) {
        const route = this._readSavedTubeRoutes()[index]; if (!route) return;
        this.showScreen('tube'); await this._quickTubeMapReady;
        if (!this._tubeStations?.has(route.to) || !['here','home'].includes(route.from) && !this._tubeOrigins?.has(route.from)) {
            this._toast('A saved station is not available in the current map. Choose the endpoints again.'); return;
        }
        document.getElementById('tube-route-from').value = route.from;
        document.getElementById('tube-route-to').value = route.to;
        document.getElementById('tube-route-tube-only').checked = route.tubeOnly;
        document.getElementById('tube-route-form').dispatchEvent(new Event('change', {bubbles:true}));
        this._tubeSearchFrom?.sync(); this._tubeSearchTo?.sync();
        document.getElementById('tube-route-status').textContent = 'Saved endpoints loaded. Find quickest connection to check current times.';
    }

    renderNearbyNow(detecting = false) {
        this.renderLiveNow();
        const list = document.getElementById('nearby-now-list');
        if (!list) return;
        if (this.nearbyStations.length === 0 && this.nearbyBusStops.length === 0) {
            list.innerHTML = detecting
                ? '<div class="loading">Finding nearby stations…</div>'
                : `<div class="no-data">No stations or stops found near ${this.escapeHtml(this.home.label || 'here')}.</div>`;
            return;
        }
        const modeName = { tube: 'Tube', overground: 'Overground', dlr: 'DLR',
            'elizabeth-line': 'Elizabeth line', 'national-rail': 'National Rail', tram: 'Tram' };
        const items = [];
        [...this.nearbyStations].sort((a, b) => (a.distance || 0) - (b.distance || 0)).forEach(st => {
            const walk = Math.max(1, Math.round(st.distance / 80));
            const mode = this._stationMode(st);
            // "live" = TfL live mode OR we have departures (e.g. National Rail via Darwin)
            const live = this._hasLiveArrivals(st) || !!(st.nextDepartures && st.nextDepartures.length);
            const tagList = (st.modes || []).slice(0, 2)
                .map(m => `<span class="ni-tag line">${this.escapeHtml(modeName[m] || m)}</span>`);
            if (!live) tagList.push(st.liveBoardChecked
                ? '<span class="ni-tag">No trains due</span>'
                : '<span class="ni-tag">No live times</span>');
            const cr = this.crowdingData[st.id];
            if (cr) {
                const label = cr.level === 'quiet' ? 'Quiet' : cr.level === 'busy' ? 'Busy' : 'Moderate';
                tagList.push(`<span class="ni-tag crowd ${cr.level}">${label}</span>`);
            }
            const tags = tagList.join('');
            // Dense editorial 2-column departure rows with walk-aware catchability
            let nextHtml = '';
            if (live && st.nextDepartures && st.nextDepartures.length) {
                nextHtml = '<span class="nd-deps">' + st.nextDepartures.slice(0, 3).map(d => {
                    const catch_ = this._stationCatchability(d.mins, walk);
                    const plat = d.platform && d.platform !== '-' ? `<span class="nd-plat">P${this.escapeHtml(String(d.platform))}</span>` : '';
                    const dueTxt = d.mins <= 0 ? 'DUE' : `${d.mins} MIN`;
                    const dest = (d.line ? `${d.line} · ` : '') + (d.dest || 'Departure');
                    const statusBadge = catch_.label
                        ? `<span class="nd-catch ${catch_.tier}">${this.escapeHtml(catch_.label)}</span>` : '';
                    return `<span class="nd-dep-row ${catch_.tier}"><span class="nd-dep-left">${this._jIcon(mode, 14)}<span class="nd-dep-dest">${this.escapeHtml(dest)}</span></span><span class="nd-dep-mid">${plat}${statusBadge}</span><span class="nd-due ${catch_.tier === 'too-late' ? 'missed' : d.mins <= 3 ? 'urgent' : ''}">${dueTxt}</span></span>`;
                }).join('') + '</span>';
            } else {
                const reason = this._noTrainsReason(st, { checked: !!st.liveBoardChecked });
                nextHtml = `<span class="ni-next-empty nd-empty-row">${this._jIcon('unavailable', 14)} <span>${this.escapeHtml(reason)}</span></span>`;
            }
            const distLabel = this._formatDistance(st.distance);
            items.push(`
                <button class="nearby-item nd-station-row" title="${this.escapeAttr(`${st.name} · ~${walk} min walk · ${distLabel} away`)}" data-distance="${st.distance}" data-modes="${this.escapeAttr((st.modes || []).join(' '))}" data-station-id="${this.escapeAttr(st.id)}" data-station-name="${this.escapeAttr(st.name)}">
                    <span class="nd-st-col">
                        <span class="nd-st-top">
                            <span class="ni-name">${this.escapeHtml(st.name)}</span>
                            <span class="ni-sub">${this._jIcon('walk', 12)} ${walk} MIN · ${this.escapeHtml(distLabel)}</span>
                        </span>
                    </span>
                    <span class="nd-dep-col">${nextHtml}</span>
                </button>`);
        });
        this.nearbyBusStops.forEach(stop => {
            const walk = Math.max(1, Math.round(stop.distance / 80));
            const towards = stop.towards ? `Towards ${stop.towards}` : '';
            const arrivals = (this.busStopData && this.busStopData[stop.id]) || [];
            let nextHtml = '';
            if (arrivals.length) {
                nextHtml = '<span class="nd-deps">' + arrivals.slice(0, 2).map(d => {
                    const laterSame = arrivals
                        .filter(x => x.line === d.line && x.direction === d.direction && x.mins > d.mins)
                        .sort((x, y) => x.mins - y.mins);
                    const catch_ = this._catchability(d.mins, walk, laterSame.map(x => x.mins));
                    const promoted = catch_.struckMins != null ? laterSame.find(x => x.mins === catch_.displayMins) : null;
                    const dueEpoch = promoted ? (promoted.due || '') : (d.due || '');
                    const stCatch = this._stationCatchability(catch_.displayMins, walk);
                    const tier = catch_.displayMuted ? 'too-late' : stCatch.tier;
                    const statusBadge = stCatch.label
                        ? `<span class="nd-catch ${tier}">${this.escapeHtml(tier === 'too-late' ? 'Too late' : stCatch.label)}</span>` : '';
                    const dueTxt = catch_.displayMins <= 0 ? 'DUE' : `${catch_.displayMins} MIN`;
                    return `<span class="nd-dep-row ${tier}"><span class="nd-dep-left">${this._jIcon('bus', 14)}<span class="nd-plat">${this.escapeHtml(d.line)}</span><span class="nd-dep-dest">${this.escapeHtml(d.dest)}</span></span><span class="nd-dep-mid">${statusBadge}</span><span class="nd-due ${tier === 'too-late' ? 'missed' : catch_.displayMins <= 3 ? 'urgent' : ''}" data-due="${dueEpoch}">${dueTxt}</span></span>`;
                }).join('') + '</span>';
            } else {
                const { hour } = this._londonClockInfo();
                const busEmpty = (hour >= 23 || hour < 5) ? 'No night buses due right now' : 'No buses due right now';
                nextHtml = `<span class="ni-next-empty nd-empty-row">${this._jIcon('unavailable', 14)} <span>${busEmpty}</span></span>`;
            }
            const stopDistLabel = this._formatDistance(stop.distance);
            const stopLetterBadge = stop.indicator ? `<span class="bus-stop-badge">Stop ${this.escapeHtml(String(stop.indicator).replace(/^Stop\s+/i, '').trim())}</span>` : '';
            items.push(`
                <button class="nearby-item nd-station-row" title="${this.escapeAttr(`${stop.name} · ~${walk} min walk · ${stopDistLabel} away`)}" data-distance="${stop.distance}" data-modes="bus" data-busstop-id="${this.escapeAttr(stop.id)}" data-busstop-name="${this.escapeAttr(stop.name)}">
                    <span class="nd-st-col">
                        <span class="nd-st-top">
                            <span class="ni-name">${stopLetterBadge}${this.escapeHtml(stop.name)}</span>
                            <span class="ni-sub">${this._jIcon('walk', 12)} ${walk} MIN · ${this.escapeHtml(stopDistLabel)}</span>
                        </span>
                        ${towards ? `<span class="nd-st-towards">${this.escapeHtml(towards)}</span>` : ''}
                    </span>
                    <span class="nd-dep-col">${nextHtml}</span>
                </button>`);
        });
        list.innerHTML = items.join('');
        // Bus stops and stations share one nearest-first list, not two mode blocks.
        [...list.querySelectorAll('.nearby-item')].sort((a, b) => Number(a.dataset.distance) - Number(b.dataset.distance))
            .forEach(item => list.append(item));
        this.filterNearby();
        list.querySelectorAll('.nearby-item').forEach(el => {
            el.addEventListener('click', () => {
                if (el.dataset.stationId) this.openStopModal(el.dataset.stationId, el.dataset.stationName, false);
                else if (el.dataset.busstopId) this.openStopModal(el.dataset.busstopId, el.dataset.busstopName, true);
            });
        });
    }

    renderLiveDepartures() {
        const list = document.getElementById('live-departures-list');
        if (!list) return;
        const filterMode = this._nearbyMode || 'all';
        const matchesFilter = (d) => {
            if (filterMode === 'all') return true;
            if (filterMode === 'bus') return !!d.isBus || d.mode === 'bus';
            if (d.isBus) return false;
            const m = String(d.mode || '').toLowerCase();
            if (filterMode === 'rail') return ['rail', 'national-rail', 'overground', 'elizabeth', 'elizabeth-line', 'dlr'].includes(m);
            return m === filterMode;
        };
        const walkById = new Map();
        (this.nearbyStations || []).forEach(s => walkById.set(s.id, Math.max(1, Math.round((s.distance || 0) / 80))));
        (this.nearbyBusStops || []).forEach(b => walkById.set(b.id, Math.max(1, Math.round((b.distance || 0) / 80))));
        const all = (this.liveDepartures || []).filter(matchesFilter).map(d => {
            const walk = walkById.get(d.id) || 5;
            const catch_ = this._stationCatchability(d.mins, walk);
            return Object.assign({}, d, { walk, catch_ });
        });
        const catchable = all.filter(d => d.catch_.catchable);
        const deps = (catchable.length ? catchable : all).slice(0, 6);
        if (deps.length === 0) {
            const modeLabel = { tube: 'Tube', bus: 'bus', rail: 'rail / DLR', tram: 'tram' }[filterMode] || '';
            list.innerHTML = `<div class="no-data">${modeLabel ? `No ${modeLabel} departures within walking distance.` : 'No catchable departures right now.'}</div>`;
            return;
        }
        list.innerHTML = deps.map(d => {
            const icon = this._modeEmoji(d.mode, d.isBus);
            const title = d.isBus
                ? `${d.line ? d.line + ' → ' : ''}${d.dest}`
                : `${d.station} → ${d.dest}`;
            const sub = `${d.isBus ? d.station : (d.line || 'Rail')} · ${d.walk}m walk`;
            const pClean = String(d.platform || '').replace(/^Platform\s+/i, '').trim();
            const platBadge = (!d.isBus && pClean && pClean !== '-')
                ? `<span class="nd-plat">${/^\d+[a-z]?$/i.test(pClean) ? 'P' : ''}${this.escapeHtml(pClean)}</span>` : '';
            const catchBadge = d.catch_.label
                ? `<span class="nd-catch ${d.catch_.tier}">${this.escapeHtml(d.catch_.label)}</span>` : '';
            const dueTxt = d.mins <= 0 ? 'DUE' : `${d.mins} MIN`;
            return `
            <button type="button" class="ln-compact-row dep-item ${d.catch_.tier}" data-id="${this.escapeAttr(d.id)}" data-bus="${d.isBus ? '1' : ''}" data-name="${this.escapeAttr(d.name)}">
                <span class="ln-cr-left">
                    ${icon}
                    <span class="ln-cr-text"><b>${this.escapeHtml(title)}</b><small>${this.escapeHtml(sub)}</small></span>
                </span>
                <span class="ln-cr-mid">${platBadge}${catchBadge}</span>
                <span class="nd-due ${d.catch_.tier === 'too-late' ? 'missed' : d.mins <= 3 ? 'urgent' : ''}">${dueTxt}</span>
            </button>`;
        }).join('');
        list.querySelectorAll('.dep-item').forEach(el =>
            el.addEventListener('click', () => this.openStopModal(el.dataset.id, el.dataset.name, el.dataset.bus === '1')));
    }

    // Expand/collapse a departure's calling pattern (lazy-fetched from /api/service).
    async _toggleCallingPoints(btn, callingPoints) {
        const wrap = btn.closest('.md-wrap');
        if (!wrap) return;
        const box = wrap.querySelector('.calling-points');
        if (box.style.display !== 'none' && box.dataset.loaded) {
            box.style.display = 'none'; btn.textContent = 'Calling at ›'; return;
        }
        btn.textContent = 'Calling at ⌄';
        box.style.display = 'block';
        if (box.dataset.loaded) return;
        box.innerHTML = '<span class="cp-loading">Loading stops…</span>';
        try {
            const data = callingPoints ? { callingPoints } : await fetch(`${CONFIG.DARWIN_API_URL}/api/service?rid=${encodeURIComponent(btn.dataset.rid)}`)
                .then(r => r.ok ? r.json() : null);
            box.dataset.loaded = '1';
            box.innerHTML = this._renderCallingPoints((data && data.callingPoints) || [], this._currentModalStop && this._currentModalStop.name);
        } catch (e) {
            box.innerHTML = '<span class="cp-loading">Couldn\'t load the calling pattern.</span>';
        }
    }

    // Bus "Next stops ›": onward stops for this bus from the current stop, via the TfL
    // line route sequence (cached per line+direction). Mirrors _toggleCallingPoints.
    async _toggleBusCallingPoints(btn) {
        const wrap = btn.closest('.md-wrap');
        if (!wrap) return;
        const box = wrap.querySelector('.calling-points');
        if (box.style.display !== 'none' && box.dataset.loaded) {
            box.style.display = 'none'; btn.textContent = 'Next stops ›'; return;
        }
        btn.textContent = 'Next stops ⌄';
        box.style.display = 'block';
        if (box.dataset.loaded) return;
        box.innerHTML = '<span class="cp-loading">Loading stops…</span>';
        try {
            const lineId = btn.dataset.busline;
            const dir = btn.dataset.busdir || 'all';
            const stopId = this._currentModalStop && this._currentModalStop.id;
            this._busRouteCache = this._busRouteCache || {};
            const key = `${lineId}:${dir}`;
            if (!this._busRouteCache[key]) {
                const auth = this._tflAuth('&');
                this._busRouteCache[key] = fetch(`https://api.tfl.gov.uk/Line/${encodeURIComponent(lineId)}/Route/Sequence/${encodeURIComponent(dir)}?serviceTypes=Regular${auth}`)
                    .then(r => r.ok ? r.json() : null).catch(() => null);
            }
            const data = await this._busRouteCache[key];
            const onward = this._busOnwardStops(data, stopId, btn.dataset.busdest);
            box.dataset.loaded = '1';
            box.innerHTML = onward.length
                ? '<div class="cp-list">' + onward.map(n => `<span class="cp-stop">${this.escapeHtml(this.cleanStationName(n))}</span>`).join('<span class="cp-arrow">›</span>') + '</div>'
                : '<span class="cp-loading">Onward stops not available.</span>';
        } catch (e) {
            box.dataset.loaded = '1';
            box.innerHTML = '<span class="cp-loading">Couldn\'t load the route.</span>';
        }
    }

    // From a TfL Route/Sequence response, the ordered stop NAMES after the current stop.
    // Picks the branch containing the current stop (preferring one that also reaches dest).
    _busOnwardStops(routeData, stopId, destName) {
        const seqs = (routeData && routeData.stopPointSequences) || [];
        const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        let best = null;
        for (const sq of seqs) {
            const pts = sq.stopPoint || [];
            const idx = pts.findIndex(p => p.id === stopId);
            if (idx < 0) continue;
            const onward = pts.slice(idx + 1).map(p => p.name);
            const reachesDest = destName && onward.some(n => norm(n).includes(norm(destName)) || norm(destName).includes(norm(n)));
            if (reachesDest) return onward;           // exact branch to the destination
            if (!best) best = onward;                 // fallback: first branch containing the stop
        }
        return best || [];
    }

    // "Did you know" service frequency, estimated from the median gap between
    // consecutive services already on the board. null when < 2 services.
    _frequencyLabel(minsArr) {
        const m = [...new Set((minsArr || []).filter(x => typeof x === 'number' && x >= -1))].sort((a, b) => a - b);
        if (m.length < 2) return null;
        const gaps = [];
        for (let i = 1; i < m.length; i++) gaps.push(m[i] - m[i - 1]);
        gaps.sort((a, b) => a - b);
        const mid = Math.floor(gaps.length / 2);
        const every = gaps.length % 2 ? gaps[mid] : Math.round((gaps[mid - 1] + gaps[mid]) / 2);
        if (every <= 0) return null;
        let label, icon = '';
        if (every <= 6) label = `Turn up & go — about every ${every} min`;
        else if (every <= 12) label = `Frequent · about every ${every} min`;
        else if (every <= 30) label = `About every ${every} min`;
        else { label = `About every ${every} min · check times`; }
        return { everyMin: every, label, icon };
    }

    // Frequency of the soonest line at a bus stop (for the compact Nearby chip).
    _soonestLineFreq(arrivals) {
        if (!arrivals || !arrivals.length) return null;
        const line = arrivals[0].line;
        return this._frequencyLabel(arrivals.filter(a => a.line === line).map(a => a.mins));
    }

    // ==================== BUSES TAB + LIVE TRACKER ====================
    // Walk-aware "can I catch it": compares the bus's arrival to the walk to the stop,
    // and resolves which number is safe to show prominently (journey-guidance.js — a
    // "miss" tier must never leave the big number reading a bus you can't reach).
    // `nextCandidateMins` is every later same-line/same-direction arrival's
    // minutes, sorted ascending (not just "the next one") — resolveBusProminence
    // picks the first that actually clears the walk, so a later bus that is
    // itself still inside the walk window is never promoted as "catchable".
    _catchability(arrivalMins, walkMins, nextCandidateMins) {
        const helper = globalThis.JourneyGuidance;
        if (helper && typeof helper.resolveBusProminence === 'function') {
            const r = helper.resolveBusProminence(arrivalMins, walkMins, nextCandidateMins);
            return { tier: r.tier, label: r.catchLabel, displayMins: r.displayMins, displayMuted: r.displayMuted, struckMins: r.struckMins };
        }
        // Fallback if the module failed to load — same tiers, no prominence fix.
        const margin = arrivalMins - walkMins;
        const tier = margin >= 2 ? 'go' : (margin >= 0 ? 'run' : 'miss');
        const candidates = Array.isArray(nextCandidateMins) ? nextCandidateMins : [];
        const nextCatchable = candidates.find(m => typeof m === 'number' && m - walkMins >= 0);
        const label = tier === 'go' ? `Leave in ${margin} min` : tier === 'run' ? 'Leave now'
            : (nextCatchable != null ? `Too late — next in ${nextCatchable} min` : 'Just missed');
        return { tier, label, displayMins: tier === 'miss' && nextCatchable != null ? nextCatchable : arrivalMins,
            displayMuted: tier === 'miss' && nextCatchable == null, struckMins: tier === 'miss' && nextCatchable != null ? arrivalMins : null };
    }

    // Flatten every nearby bus arrival into one list, annotated with its stop + walk +
    // catchability, deduped by vehicle, sorted by the soonest bus you can actually board.
    _flattenNearbyBuses() {
        const rows = [];
        (this.nearbyBusStops || []).forEach(stop => {
            const walk = Math.max(1, Math.round((stop.distance || 0) / 80));
            const arrivals = (this.busStopData && this.busStopData[stop.id]) || [];
            arrivals.forEach(a => {
                // Same line AND same direction, so the fallback isn't the opposite-way
                // bus. ALL later ones (not just the very next), sorted ascending, so
                // resolveBusProminence can pick the first that actually clears the walk.
                const laterSame = arrivals
                    .filter(x => x.line === a.line && x.direction === a.direction && x.mins > a.mins)
                    .sort((x, y) => x.mins - y.mins);
                rows.push({
                    line: a.line, lineId: a.lineId, dest: a.dest, direction: a.direction,
                    mins: a.mins, due: a.due, vehicleId: a.vehicleId,
                    stopId: stop.id, stopName: stop.name, stopIndicator: stop.indicator || '', stopTowards: stop.towards || '', walk,
                    boardIn: a.mins - walk,
                    nextCandidates: laterSame
                });
            });
        });
        // Dedupe a bus seen at multiple nearby stops — keep the best boardIn.
        const byVeh = new Map();
        const noVeh = [];
        rows.forEach(r => {
            if (!r.vehicleId) { noVeh.push(r); return; }
            const cur = byVeh.get(r.vehicleId);
            if (!cur || r.boardIn < cur.boardIn) byVeh.set(r.vehicleId, r);
        });
        return [...byVeh.values(), ...noVeh]
            .sort((a, b) => a.boardIn - b.boardIn)
            .slice(0, 20);
    }

    _groupNearbyBusesByStop() {
        const groups = [];
        (this.nearbyBusStops || []).forEach(stop => {
            const walk = Math.max(1, Math.round((stop.distance || 0) / 80));
            const arrivals = ((this.busStopData && this.busStopData[stop.id]) || [])
                .slice()
                .sort((a, b) => (a.mins ?? 999) - (b.mins ?? 999));
            if (!arrivals.length) return;
            // Group by route + direction at this stop so each row shows the #1 coming bus
            // prominently alongside the next 2 arrivals behind it ("Then: 11 min · 19 min").
            const seenRoutes = new Set();
            const rows = [];
            arrivals.forEach(a => {
                const rKey = `${a.line || ''}|${a.direction || a.dest || ''}`;
                if (seenRoutes.has(rKey)) return;
                seenRoutes.add(rKey);
                const laterSame = arrivals
                    .filter(x => x !== a && x.line === a.line && (x.direction || x.dest) === (a.direction || a.dest) && x.mins >= a.mins)
                    .sort((x, y) => x.mins - y.mins);
                rows.push({
                    line: a.line, lineId: a.lineId, dest: a.dest, direction: a.direction,
                    mins: a.mins, due: a.due, vehicleId: a.vehicleId,
                    stopId: stop.id, stopName: stop.name, stopIndicator: stop.indicator || '', stopTowards: stop.towards || '',
                    walk, distance: stop.distance || 0, boardIn: a.mins - walk, nextCandidates: laterSame
                });
            });
            rows.sort((a, b) => a.boardIn - b.boardIn);
            groups.push({
                id: stop.id, name: stop.name,
                indicator: (stop.indicator || '').replace(/^Stop\s+/i, '').trim(),
                towards: stop.towards || '', walk, distance: stop.distance || 0, rows: rows.slice(0, 6)
            });
        });
        return groups.sort((a, b) => a.distance - b.distance);
    }

    _busRowHtml(r, { compactStop = false } = {}) {
        const catch_ = this._catchability(r.mins, r.walk, (r.nextCandidates || []).map(c => c.mins));
        const disrupt = (this.busDisruptions && this.busDisruptions[r.lineId]) ? `<span class="disrupt-chip">${this._jIcon('alert', 12)} Diversion</span>` : '';
        const missedNote = catch_.struckMins != null
            ? `<span class="mins-missed">${catch_.struckMins <= 0 ? 'due' : catch_.struckMins + ' min'}</span>` : '';
        const promoted = catch_.struckMins != null ? (r.nextCandidates || []).find(c => c.mins === catch_.displayMins) : null;
        const dueEpoch = promoted ? promoted.due : r.due;
        // Next 2 coming buses AFTER the displayed #1 arrival for this same route & direction
        const followingTwo = (r.nextCandidates || [])
            .filter(c => c !== promoted && Number.isFinite(c.mins) && c.mins > catch_.displayMins)
            .slice(0, 2);
        const nextTwoHtml = followingTwo.length
            ? `<span class="bus-next-two">Then: ${followingTwo.map(c => `${c.mins} min`).join(' · ')}</span>` : '';
        const stopLetter = (r.stopIndicator || '').replace(/^Stop\s+/i, '').trim();
        const stopBadge = stopLetter ? `<span class="bus-stop-badge">Stop ${this.escapeHtml(stopLetter)}</span>` : '';
        const fromLine = compactStop
            ? (disrupt ? `<span class="bus-from">${disrupt}</span>` : '')
            : `<span class="bus-from">${stopBadge}<span class="bus-station-name">${this.escapeHtml(r.stopName)}</span> · ${r.walk} min walk ${disrupt}</span>`;
        return `
        <button class="bus-row catch-${catch_.tier}" data-vehicle="${this.escapeAttr(r.vehicleId)}" data-line="${this.escapeAttr(r.line)}" data-lineid="${this.escapeAttr(r.lineId)}" data-dest="${this.escapeAttr(r.dest)}" data-stopid="${this.escapeAttr(r.stopId)}" data-stopname="${this.escapeAttr(r.stopName)}" data-stopletter="${this.escapeAttr(stopLetter)}" data-dir="${this.escapeAttr(r.direction || '')}">
            <span class="bus-line">${this.escapeHtml(r.line)}</span>
            <span class="bus-mid">
                <span class="bus-dest">${this.escapeHtml(r.dest)}</span>
                <span class="ni-mini-track bus-mini-track" aria-hidden="true"><span class="ni-mt-dot"></span><span class="ni-mt-bar"><span class="ni-mt-veh">${this._jIcon('bus', 14)}</span></span><span class="ni-mt-dot end"></span></span>
                ${fromLine}
                <span class="bus-meta-row"><span class="catch-chip ${catch_.tier}">${catch_.label}</span>${nextTwoHtml}</span>
            </span>
            <span class="bus-right">
                ${missedNote}
                <span class="mins ${catch_.displayMuted ? 'muted' : ''} ${catch_.displayMins <= 3 ? 'urgent' : ''}" data-due="${dueEpoch}">${catch_.displayMins <= 0 ? 'due' : catch_.displayMins + ' min'}</span>
                <span class="ni-chev">›</span>
            </span>
        </button>`;
    }

    renderBusesScreen() {
        const el = document.getElementById('buses-list');
        if (!el) return;
        const upd = document.getElementById('buses-updated');
        if (upd) upd.textContent = this.getTimeAgo(new Date());
        const hint = document.getElementById('buses-hint');
        const byStop = this.busesViewMode === 'by-stop';
        if (hint) {
            hint.textContent = byStop
                ? 'Starting from your immediate closest stop, then moving outward. Tap a bus to track it live.'
                : 'Sorted by the soonest bus you can actually catch. Tap one to see where it is.';
        }
        if (byStop) {
            const groups = this._groupNearbyBusesByStop();
            if (!groups.length) {
                el.innerHTML = (this.nearbyBusStops || []).length
                    ? '<div class="no-data">No live buses right now — check back in a moment.</div>'
                    : '<div class="no-data">No bus stops nearby.</div>';
                return;
            }
            const nearestDist = groups[0]?.distance || 0;
            el.innerHTML = groups.map((g, idx) => {
                const badge = g.indicator ? `<span class="bus-stop-badge">Stop ${this.escapeHtml(g.indicator)}</span>` : '';
                const isImmediate = idx === 0 || (g.distance - nearestDist) <= 50;
                const closestTag = isImmediate ? '<span class="bus-closest-pill">CLOSEST STOP</span>' : '';
                const distTxt = this._formatDistance(g.distance);
                const meta = `${g.walk} min walk · ${distTxt}${g.towards ? ` · towards ${this.escapeHtml(g.towards)}` : ''}`;
                return `<section class="bus-stop-group${isImmediate ? ' is-immediate' : ''}">
                    <button type="button" class="bus-stop-group-head" data-open-stop="${this.escapeAttr(g.id)}" data-open-stop-name="${this.escapeAttr(g.indicator ? `${g.name} (Stop ${g.indicator})` : g.name)}">
                        <span class="bus-stop-group-title"><strong>${badge}${this.escapeHtml(g.name)} ${closestTag}</strong><small>${meta}</small></span>
                        <span class="bus-stop-group-board">Full board ›</span>
                    </button>
                    <div class="bus-stop-group-rows">${g.rows.map(r => this._busRowHtml(r, { compactStop: true })).join('')}</div>
                </section>`;
            }).join('');
            el.querySelectorAll('[data-open-stop]').forEach(btn => btn.addEventListener('click', () =>
                this.openStopModal(btn.dataset.openStop, btn.dataset.openStopName, true)));
        } else {
            const rows = this._flattenNearbyBuses();
            if (!rows.length) {
                el.innerHTML = (this.nearbyBusStops || []).length
                    ? '<div class="no-data">No live buses right now — check back in a moment.</div>'
                    : '<div class="no-data">No bus stops nearby.</div>';
                return;
            }
            el.innerHTML = rows.map(r => this._busRowHtml(r)).join('');
        }
        el.querySelectorAll('.bus-row').forEach(btn => btn.addEventListener('click', () => {
            const d = btn.dataset;
            this.openBusTracker({ vehicleId: d.vehicle, line: d.line, lineId: d.lineid, dest: d.dest,
                stopId: d.stopid, stopName: d.stopname, stopLetter: d.stopletter || '', direction: d.dir });
        }));
    }

    async _vehicleArrivals(vehicleId) {
        if (!vehicleId) return [];
        const auth = this._tflAuth();
        try {
            const data = await fetch(`https://api.tfl.gov.uk/Vehicle/${encodeURIComponent(vehicleId)}/Arrivals${auth}`)
                .then(r => r.ok ? r.json() : null);
            return Array.isArray(data) ? data.sort((a, b) => (a.timeToStation || 0) - (b.timeToStation || 0)) : [];
        } catch (e) { return []; }
    }

    setupBusTracker() {
        const modal = document.getElementById('bus-track-modal');
        const close = document.getElementById('bus-track-close');
        if (close) close.addEventListener('click', () => this.closeBusTracker());
        if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) this.closeBusTracker(); });
    }

    openBusTracker(ctx) {
        this._trackCtx = ctx;
        const modal = document.getElementById('bus-track-modal');
        document.getElementById('bus-track-title').textContent = `Bus ${ctx.line} → ${ctx.dest}`;
        document.getElementById('bus-track-sub').textContent = ctx.stopName
            ? `From ${ctx.stopName}${ctx.stopLetter ? ` (Stop ${ctx.stopLetter})` : ''}`
            : 'Live position';
        document.getElementById('bus-track-body').innerHTML = '<div class="cp-loading">Locating the bus…</div>';
        modal.classList.add('active');
        this._refreshBusTracker();
        clearInterval(this._busTrackTimer);
        this._busTrackTimer = setInterval(() => this._refreshBusTracker(), 20000);
    }

    closeBusTracker() {
        clearInterval(this._busTrackTimer);
        this._busTrackTimer = null;
        this._trackCtx = null;
        const modal = document.getElementById('bus-track-modal');
        if (modal) modal.classList.remove('active');
    }

    async _refreshBusTracker() {
        const ctx = this._trackCtx;
        if (!ctx) return;
        const body = document.getElementById('bus-track-body');
        const stops = await this._vehicleArrivals(ctx.vehicleId);
        if (!this._trackCtx) return; // closed while fetching
        body.innerHTML = this.renderBusTracker(stops, ctx);
    }

    renderBusTracker(stops, ctx) {
        const disrupt = (this.busDisruptions && this.busDisruptions[ctx.lineId])
            ? `<div class="track-disrupt">${this._jIcon('alert', 14)} ${this.escapeHtml(this.busDisruptions[ctx.lineId][0] || 'Service disruption on this line')}</div>` : '';
        if (!stops.length) {
            return `${disrupt}<div class="no-data">Live position isn’t available for this bus right now.</div>`;
        }
        // Match the current stop by naptan, falling back to name (ids vary by source).
        const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        let yourIdx = stops.findIndex(s => s.naptanId === ctx.stopId);
        if (yourIdx < 0 && ctx.stopName) yourIdx = stops.findIndex(s => norm(s.stationName).includes(norm(ctx.stopName)) || norm(ctx.stopName).includes(norm(s.stationName)));
        const nowNear = this.cleanStationName(stops[0].stationName || stops[0].destinationName || 'the route');
        let head;
        if (yourIdx < 0) {
            head = `<div class="track-head"><span class="track-now">${this._jIcon('bus', 14)} Now near ${this.escapeHtml(nowNear)}</span>
                <span class="track-sub">This bus isn’t heading to your stop right now.</span></div>`;
        } else {
            const yourMins = Math.floor((stops[yourIdx].timeToStation || 0) / 60);
            // Fill by how few stops remain to you (≥10 away = empty, at your stop = full).
            const fill = Math.max(6, Math.round((1 - Math.min(yourIdx, 10) / 10) * 100));
            head = `<div class="track-head">
                <span class="track-count ${yourMins <= 3 ? 'urgent' : ''}" data-due="${Date.now() + (stops[yourIdx].timeToStation || 0) * 1000}" data-zero="Due now">${yourMins <= 0 ? 'Due now' : yourMins + ' min'}</span>
                <span class="track-now">${this._jIcon('bus', 14)} Now near ${this.escapeHtml(nowNear)} · ${yourIdx} stop${yourIdx === 1 ? '' : 's'} away</span>
                <span class="track-progress"><span class="track-progress-fill" style="width:${fill}%"></span></span>
            </div>`;
        }
        const list = stops.map((s, i) => {
            const mins = Math.floor((s.timeToStation || 0) / 60);
            const mine = i === yourIdx ? ' your-stop' : '';
            return `<div class="track-stop${mine}">
                <span class="track-stop-name">${i === yourIdx ? `${this._jIcon('pin', 13)} ` : ''}${this.escapeHtml(this.cleanStationName(s.stationName || ''))}</span>
                <span class="track-stop-mins" data-due="${Date.now() + (s.timeToStation || 0) * 1000}" data-zero="now">${mins <= 0 ? 'now' : mins + ' min'}</span>
            </div>`;
        }).join('');
        return `${disrupt}${head}<div class="track-stops">${list}</div>`;
    }

    // Batch line-level disruption for the bus lines currently nearby (5-min cache).
    async _fetchBusDisruptions() {
        if (Date.now() - (this._busDisruptAt || 0) < 5 * 60 * 1000) return;
        const lineIds = [...new Set(Object.values(this.busStopData || {}).flat().map(a => a.lineId).filter(Boolean))];
        if (!lineIds.length) return;
        this._busDisruptAt = Date.now();
        const auth = this._tflAuth();
        try {
            const data = await fetch(`https://api.tfl.gov.uk/Line/${lineIds.map(encodeURIComponent).join(',')}/Disruption${auth}`)
                .then(r => r.ok ? r.json() : []);
            const map = {};
            (Array.isArray(data) ? data : []).forEach(d => {
                const ids = (d.affectedRoutes || []).map(r => r.lineId).concat(d.lineId ? [d.lineId] : []);
                const desc = d.description || d.closureText || 'Service disruption';
                (ids.length ? ids : lineIds).forEach(id => { (map[id] = map[id] || []).push(desc); });
            });
            this.busDisruptions = map;
            if (this.currentScreen === 'buses') this.renderBusesScreen();
        } catch (e) { /* leave previous */ }
    }

    // Single 1s ticker: decrement every countdown carrying a data-due epoch so times
    // never look frozen between the 60s data fetches.
    _startCountdownTicker() {
        if (this._tickTimer) return;
        this._tickTimer = setInterval(() => {
            if (document.hidden) return;   // don't sweep the DOM while backgrounded (battery)
            const now = Date.now();
            this._ageRouteOptions(now);
            document.querySelectorAll('[data-due]').forEach(el => {
                const due = +el.dataset.due;
                if (!due) return;
                // floor to match the initial render (a bus 1:59 away is "1 min", not "2").
                const m = Math.max(0, Math.floor((due - now) / 60000));
                // data-prefix lets a countdown read "in 5 min" and still collapse to
                // a bare "now" at zero, instead of the ungrammatical "in now".
                el.textContent = m <= 0 ? (el.dataset.zero || 'due') : (el.dataset.prefix || '') + m + ' min';
                el.classList.toggle('urgent', m <= 3);
            });
        }, 1000);
    }

    _ageRouteOptions(now = Date.now()) {
        if (this.currentScreen !== 'plan' || !this._lastJourneys?.length) return;
        const results = document.getElementById('journey-results');
        if (results?.classList.contains?.('jp-loading-overlay')) return;
        const upcoming = this._lastJourneys.map(j => JourneyGuidance.tflJourneyInstant(j.startDateTime) >= now);
        if (!upcoming.some(Boolean)) {
            this._invalidateJourneySearch();
            if (results) results.innerHTML = '<p class="empty-hint">These departure times have passed. Find routes again for current options.</p>';
            const updated = document.getElementById('journey-updated'); if (updated) updated.textContent = 'Route options expired';
            return;
        }
        results?.querySelectorAll('.route-card').forEach(card => {
            card.hidden = !upcoming[+card.dataset.index] || !!card.classList?.contains?.('route-card--duration-miss');
        });
        const updated = document.getElementById('journey-updated');
        if (updated && Number.isFinite(this._journeyResultsCheckedAt)) updated.textContent = `${this.getTimeAgo(new Date(this._journeyResultsCheckedAt))} · estimates`;
    }

    // Per-coach loading strip: a coloured dot per coach + the quietest coach to aim for.
    _renderCoachLoading(loading) {
        if (!loading || !loading.length) return '';
        const cls = p => p < 40 ? 'quiet' : (p <= 70 ? 'moderate' : 'busy');
        const quietest = loading.reduce((a, b) => (b.pct < a.pct ? b : a));
        const dots = loading.map(c =>
            `<span class="coach-dot ${cls(c.pct)}" title="Coach ${this.escapeAttr(String(c.n))}: ${c.pct}%"></span>`).join('');
        return `<span class="coach-loading">${this._jIcon('rail', 12)} <span class="coach-dots">${dots}</span> quietest: coach ${this.escapeHtml(String(quietest.n))}</span>`;
    }

    _renderCallingPoints(pts, currentName) {
        if (!pts.length) return '<span class="cp-loading">Calling pattern not available yet.</span>';
        // Show only the onward stops from the current station.
        const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const cur = norm(currentName);
        // Only try to locate the current station when we actually have its name —
        // an empty cur would substring-match the first stop and drop it.
        const idx = cur ? pts.findIndex(p => { const n = norm(p.name); return n && (n.includes(cur) || cur.includes(n)); }) : -1;
        const onward = idx >= 0 ? pts.slice(idx + 1) : pts;
        if (!onward.length) return '<span class="cp-loading">Terminates here.</span>';
        return '<div class="cp-list">' + onward.map(p =>
            `<span class="cp-stop${p.cancelled ? ' cancelled' : ''}">${this.escapeHtml(this.cleanStationName(p.name))}${p.time ? ` <span class="cp-time">${this.escapeHtml(p.time)}</span>` : ''}</span>`
        ).join('<span class="cp-arrow">›</span>') + '</div>';
    }

    openStopModal(id, name, isBus = false) {
        const modal = document.getElementById('next-trains-modal');
        document.getElementById('modal-station-name').textContent = name || 'Departures';
        const sub = modal.querySelector('.modal-subtitle');
        if (sub) sub.textContent = 'Next live departures';
        // Remember which stop this modal is showing (for the favourite toggle)
        const station = isBus ? null : (this.nearbyStations || []).concat(this.favStations || []).find(s => s.id === id);
        // Preserve caller-provided meta (e.g. from the search path) when the station
        // isn't in the nearby/favourite lists, so modes/coords aren't lost.
        const prev = (this._currentModalStop && this._currentModalStop.id === id) ? this._currentModalStop : null;
        this._currentModalStop = {
            id, name, isBus,
            modes: (station && station.modes) || (prev && prev.modes) || [],
            lat: station ? station.lat : (prev ? prev.lat : undefined),
            lon: station ? station.lon : (prev ? prev.lon : undefined)
        };
        this._updateModalFav();
        const el = document.getElementById('modal-departures');
        const data = isBus ? ((this.busStopData || {})[id] || []) : (this.stationData[id] || []);
        const isNR = station && (station.modes || []).includes('national-rail');
        if (data.length === 0 && isNR && !this._hasLiveArrivals(station)) {
            // Pure National Rail station whose live board hasn't populated yet — the
            // backend warms a station shortly after it's first requested.
            el.innerHTML = `<div class="no-data">Loading live National Rail departures — check back in a moment.<br><br>
                <a href="https://www.nationalrail.co.uk/live-trains/departures/" target="_blank" rel="noopener" style="color:var(--blue);font-weight:600;">Check National Rail live times ↗</a></div>`;
        } else if (data.length === 0) {
            const msg = isBus ? 'No buses due right now' : this._noTrainsReason({ id, name }, { checked: true });
            el.innerHTML = `<div class="no-data">${this.escapeHtml(msg)}</div>`;
        } else {
            const rows = data.slice(0, 8);
            // Frequency per group — line for buses, destination for trains — shown once
            // per group (on its first non-cancelled row).
            const groupKey = d => isBus ? d.line : d.dest;
            const freqByGroup = {};
            data.forEach(d => { if (d.cancelled) return; const k = groupKey(d); (freqByGroup[k] = freqByGroup[k] || []).push(d.mins); });
            const shownFreq = new Set();
            el.innerHTML = rows.map((d, i) => {
                if (d.cancelled) {
                    // Find the next non-cancelled service to the same destination
                    const next = rows.slice(i + 1).find(x => !x.cancelled && x.dest === d.dest)
                        || data.slice(8).find(x => !x.cancelled && x.dest === d.dest);
                    const nextHint = next
                        ? `<span class="next-service-hint">Next: ${this.escapeHtml(next.dest)} · ${next.mins} min${next.platform && next.platform !== '-' ? ' · <b>Plat ' + this.escapeHtml(next.platform) + '</b>' : ''}</span>` : '';
                    const reasonHtml = d.reason ? `<span class="delay-reason">Due to ${this.escapeHtml(d.reason)}</span>` : '';
                    return `
                    <div class="modal-departure cancelled-row">
                        <div class="modal-departure-info">
                            <span class="modal-departure-dest">${isBus && d.line ? this.escapeHtml(d.line) + ' · ' : ''}${this.escapeHtml(d.dest)} <span class="cancelled-badge">Cancelled</span></span>
                            ${reasonHtml}${nextHint}
                        </div>
                        <div class="modal-departure-time-col">
                            <span class="modal-departure-time" style="color:#e53e3e">${d.scheduledTime || ''}</span>
                        </div>
                    </div>`;
                }
                // Darwin-served stations (NR/Overground/Elizabeth) get platform, pin,
                // and calling-point affordances resolved from the Darwin board.
                const darwinServed = (this._currentModalStop?.modes || [])
                    .some(m => ['national-rail', 'overground', 'elizabeth-line'].includes(m));
                // Platform: show the number, or — for a National Rail service without one
                // yet — a muted note explaining it's pending (big stations assign platforms
                // ~10 min before departure) rather than showing nothing.
                let platHtml;
                if (!isBus && !darwinServed && d.platformDir) {
                    // Tube / DLR / Overground: show direction + platform ("Northbound · Platform 2").
                    platHtml = `<span class="plat-badge tube">${this.escapeHtml(this._tidyPlatformName(d.platformDir))}</span>`;
                } else if (d.platform && d.platform !== '-') {
                    platHtml = `<span class="plat-badge">Platform ${this.escapeHtml(d.platform)}</span>`;
                } else if (darwinServed && !isBus) {
                    const soon = typeof d.mins === 'number' && d.mins <= 20;
                    platHtml = `<span class="plat-tbc">Platform ${soon ? 'to be confirmed' : 'shown nearer departure'}</span>`;
                } else {
                    platHtml = '';
                }
                const reasonHtml = (d.delayed && d.reason)
                    ? `<span class="delay-reason">Due to ${this.escapeHtml(d.reason)}</span>` : '';
                // "Which carriage" boarding tip (curated exit positioning).
                const ex = d.exitAdvice;
                const exitHtml = (ex && ex.carriage)
                    ? `<span class="exit-advice">${this._jIcon('rail', 13)} Board ${this.escapeHtml(ex.carriage === 'any' ? 'any carriage' : ex.carriage)}${ex.note ? ' — ' + this.escapeHtml(ex.note) : ''}</span>` : '';
                const loadingHtml = this._renderCoachLoading(d.loading);
                const assocHtml = (d.association && d.association.label)
                    ? `<span class="assoc-chip ${this.escapeAttr(d.association.kind || '')}">${this.escapeHtml(d.association.label)}</span>` : '';
                const canPin = !isBus && d.scheduledTime && darwinServed && typeof d.rid === 'string' && d.rid && !d.rid.startsWith('hx:')
                    && Number.isFinite(+this._currentModalStop.lat);
                const pinBtn = canPin
                    ? `<button class="dep-pin" data-time="${this.escapeAttr(d.scheduledTime)}" data-dest="${this.escapeAttr(d.dest)}" data-rid="${this.escapeAttr(d.rid || '')}" aria-label="Track this train">${this._jIcon('pin', 14)}</button>` : '';
                // "Calling at ›" (trains, via Darwin rid) / "Next stops ›" (buses, via TfL route).
                const callBtn = darwinServed && (d.rid || d.callingPoints?.length > 1)
                    ? `<button class="call-toggle" data-rid="${this.escapeAttr(d.rid || '')}" data-row="${i}">Calling at ›</button>` : '';
                const busCallBtn = (isBus && d.lineId)
                    ? `<button class="call-toggle" data-busline="${this.escapeAttr(d.lineId)}" data-busdir="${this.escapeAttr(d.direction || '')}" data-busdest="${this.escapeAttr(d.destName || d.dest || '')}">Next stops ›</button>` : '';
                const busTrackBtn = (isBus && d.vehicleId)
                    ? `<button class="bus-track-btn" data-vehicle="${this.escapeAttr(d.vehicleId)}" data-line="${this.escapeAttr(d.line)}" data-lineid="${this.escapeAttr(d.lineId)}" data-dest="${this.escapeAttr(d.dest)}" data-dir="${this.escapeAttr(d.direction || '')}">${this._jIcon('locate', 13)} Track ›</button>` : '';
                // "Did you know" frequency — once per group.
                const gkey = groupKey(d);
                let freqHtml = '';
                if (!shownFreq.has(gkey)) {
                    const f = this._frequencyLabel(freqByGroup[gkey]);
                    if (f) { freqHtml = `<span class="freq-chip">${f.icon} ${this.escapeHtml(f.label)}</span>`; shownFreq.add(gkey); }
                }
                return `
                <div class="md-wrap">
                    <div class="modal-departure">
                        <div class="modal-departure-info">
                            <span class="modal-departure-dest">${isBus && d.line ? this.escapeHtml(d.line) + ' · ' : ''}${this.escapeHtml(d.dest)}</span>
                            ${platHtml}${exitHtml}${loadingHtml}${assocHtml}${reasonHtml}${freqHtml}${callBtn}${busCallBtn}${busTrackBtn}
                        </div>
                        <div class="modal-departure-time-col">
                            <span class="modal-departure-time">${d.forecastStatus === 'delayed_no_estimate' ? 'Delayed · no estimate' : d.forecastStatus === 'no_information' ? 'Scheduled' : `${d.mins} min`}</span>
                            ${d.scheduledTime ? `<span class="departure-scheduled">${d.scheduledTime}</span>` : ''}
                        </div>
                        ${pinBtn}
                    </div>
                    <div class="calling-points" style="display:none;"></div>
                </div>`;
            }).join('');
            // Wire the pin buttons to track a specific train in the strip.
            el.querySelectorAll('.dep-pin').forEach(btn => btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                const s = this._currentModalStop || {};
                this.pinTrain({ lat: s.lat, lon: s.lon, name: s.name, stopId: s.id,
                    dest: btn.dataset.dest, scheduledTime: btn.dataset.time, rid: btn.dataset.rid || null });
                btn.innerHTML = this._jIcon('locate', 14);
            }));
            // Wire the calling-points / next-stops toggles (lazy-fetch on first open).
            el.querySelectorAll('.call-toggle').forEach(btn => btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                if (btn.dataset.busline) this._toggleBusCallingPoints(btn);
                else this._toggleCallingPoints(btn, rows[Number(btn.dataset.row)]?.callingPoints);
            }));
            // Wire "Track ›" — open the live bus tracker for this vehicle.
            el.querySelectorAll('.bus-track-btn').forEach(btn => btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                const s = this._currentModalStop || {};
                this.openBusTracker({ vehicleId: btn.dataset.vehicle, line: btn.dataset.line, lineId: btn.dataset.lineid,
                    dest: btn.dataset.dest, direction: btn.dataset.dir, stopId: s.id, stopName: s.name });
            }));
        }
        modal.classList.add('active');
        if (!isBus) this._fillStationAccess(id);
    }

    // Accessibility line in the station modal: lifts / toilets + step-free/lift
    // disruption warnings from TfL (cached per station).
    async _fillStationAccess(id) {
        const el = document.getElementById('modal-departures');
        if (!el) return;
        this._accessCache = this._accessCache || {};
        let info = this._accessCache[id];
        if (!info) {
            const auth = this._tflAuth();
            try {
                const [sp, dis] = await Promise.all([
                    fetch(`https://api.tfl.gov.uk/StopPoint/${id}${auth}`).then(r => r.ok ? r.json() : null).catch(() => null),
                    fetch(`https://api.tfl.gov.uk/StopPoint/${id}/Disruption${auth}`).then(r => r.ok ? r.json() : []).catch(() => [])
                ]);
                const props = {}; ((sp && sp.additionalProperties) || []).forEach(p => props[p.key] = p.value);
                const warnings = (Array.isArray(dis) ? dis : []).map(d => d.description || '')
                    .filter(t => /step[- ]?free|lift|escalator/i.test(t));
                info = { lifts: props.Lifts, toilets: props.Toilets, warnings: [...new Set(warnings)] };
                this._accessCache[id] = info;
            } catch (e) { return; }
        }
        if (!this._currentModalStop || this._currentModalStop.id !== id) return; // modal moved on
        const bits = [];
        if (info.lifts && info.lifts !== '0') bits.push(`${this.escapeHtml(info.lifts)} lift${info.lifts === '1' ? '' : 's'}`);
        if (info.toilets && /yes/i.test(info.toilets)) bits.push('Toilets');
        const warn = info.warnings.length
            ? `<div class="access-warn">${this._jIcon('alert', 14)} ${this.escapeHtml(info.warnings[0].replace(/^[^:]+:\s*/, ''))}</div>` : '';
        const infoLine = bits.length ? `<div class="access-info">${bits.join(' · ')}</div>` : '';
        if ((warn || infoLine) && !el.querySelector('.modal-access')) {
            el.insertAdjacentHTML('afterbegin', `<div class="modal-access">${warn}${infoLine}</div>`);
        }
    }

    // ==================== FAVOURITE STATIONS ====================
    loadFavStations() {
        try {
            const saved = localStorage.getItem('pengedash-fav-stations');
            this.favStations = saved ? JSON.parse(saved) : [];
        } catch (e) { this.favStations = []; }
    }

    saveFavStations() {
        try { localStorage.setItem('pengedash-fav-stations', JSON.stringify(this.favStations)); } catch (e) { /* ignore */ }
    }

    isFavStation(id) {
        return (this.favStations || []).some(s => s.id === id);
    }

    toggleFavStation(stop) {
        if (!stop || typeof stop.id !== 'string' || !/^[A-Za-z0-9:_-]{1,64}$/.test(stop.id) || typeof stop.name !== 'string') throw new Error('Choose an exact station before saving.');
        const removing = this.isFavStation(stop.id);
        const next = (this.favStations || []).filter(s => s.id !== stop.id);
        if (!removing) next.unshift({id:stop.id,name:stop.name.slice(0,160),modes:Array.isArray(stop.modes)?stop.modes.slice(0,10):[],isBus:!!stop.isBus,lat:stop.lat,lon:stop.lon});
        try { localStorage.setItem('pengedash-fav-stations', JSON.stringify(next.slice(0,8))); }
        catch { throw new Error('Could not save this station on this device. Check available storage.'); }
        this.favStations = next.slice(0,8); this.renderFavStations();
        return !removing;
    }

    toggleModalFav() {
        const stop = this._currentModalStop;
        if (!stop || !stop.id) return;
        if (this.isFavStation(stop.id)) {
            this.favStations = this.favStations.filter(s => s.id !== stop.id);
        } else {
            this.favStations.unshift({ id: stop.id, name: stop.name, modes: stop.modes || [], isBus: !!stop.isBus, lat: stop.lat, lon: stop.lon });
            this.favStations = this.favStations.slice(0, 8);
        }
        this.saveFavStations();
        this._updateModalFav();
        this.fetchFavArrivals();
    }

    _updateModalFav() {
        const btn = document.getElementById('modal-fav');
        if (!btn || !this._currentModalStop) return;
        const fav = this.isFavStation(this._currentModalStop.id);
        btn.textContent = fav ? '★' : '☆';
        btn.classList.toggle('active', fav);
        btn.title = fav ? 'Remove from saved' : 'Save station';
    }

    // Fetch + render live boards for favourite stations (also reuses nearby data when overlapping)
    async fetchFavArrivals() {
        const favs = this.favStations || [];
        const head = document.getElementById('fav-stations-head');
        const list = document.getElementById('fav-stations-list');
        if (!head || !list) return;
        if (favs.length === 0) { head.style.display = 'none'; list.innerHTML = ''; return; }
        head.style.display = '';

        await Promise.all(favs.map(async (fav) => {
            // Reuse data only for stops the nearby cycle keeps fresh; others refetch
            const isNearby = (this.nearbyStations || []).some(s => s.id === fav.id) ||
                (this.nearbyBusStops || []).some(s => s.id === fav.id);
            const cached = fav.isBus ? (this.busStopData || {})[fav.id] : this.stationData[fav.id];
            if (isNearby && cached && cached.length) { fav.nextDepartures = cached.slice(0, 3); return; }
            try {
                const deps = await this._fetchStopArrivals(fav.id);
                fav.nextDepartures = deps.slice(0, 3);
                if (fav.isBus) { this.busStopData = this.busStopData || {}; this.busStopData[fav.id] = deps; }
                else this.stationData[fav.id] = deps;
            } catch (e) { fav.nextDepartures = []; }
        }));

        this.renderFavStations();
        const upd = document.getElementById('fav-updated');
        if (upd) upd.textContent = this.getTimeAgo(new Date());
    }

    renderFavStations() {
        const list = document.getElementById('fav-stations-list');
        if (!list) return;
        const favs = this.favStations || [];
        list.innerHTML = favs.map(fav => {
            const mode = fav.isBus ? 'bus' : this._stationMode(fav);
            const next = (fav.nextDepartures || []).slice(0, 2).map(d =>
                `<span class="ni-next-row"><span class="ni-next-dest">${d.line ? this.escapeHtml(d.line) + ' → ' : ''}${this.escapeHtml(d.dest)}</span><span class="ni-next-mins ${d.mins <= 3 ? 'urgent' : ''}">${d.mins} min</span></span>`).join('');
            const nextHtml = next ? `<span class="ni-next">${next}</span>`
                : '<span class="ni-next-empty">No live departures right now</span>';
            return `
                <div class="nearby-item fav-item" data-id="${this.escapeAttr(fav.id)}" data-name="${this.escapeAttr(fav.name)}" data-bus="${fav.isBus ? '1' : ''}">
                    <span class="ni-icon ${mode}">${this._modeEmoji(mode, fav.isBus)}</span>
                    <span class="ni-body">
                        <span class="ni-name">⭐ ${this.escapeHtml(fav.name)}</span>
                        ${nextHtml}
                    </span>
                    <button class="saved-item-x fav-x" data-remove="${this.escapeAttr(fav.id)}" aria-label="Remove">&times;</button>
                </div>`;
        }).join('');

        list.querySelectorAll('.fav-item').forEach(el => {
            el.addEventListener('click', (e) => {
                if (e.target.closest('.fav-x')) return;
                this.openStopModal(el.dataset.id, el.dataset.name, el.dataset.bus === '1');
            });
        });
        list.querySelectorAll('.fav-x').forEach(x => x.addEventListener('click', (e) => {
            e.stopPropagation();
            this.favStations = this.favStations.filter(s => s.id !== x.dataset.remove);
            this.saveFavStations();
            this.fetchFavArrivals();
        }));
    }

    // Hub ids (HUB...) have no arrivals of their own — resolve to child station ids
    async _resolveHubChildren(hubId) {
        const tflAuth = this._tflAuth();
        try {
            const sp = await fetch(`https://api.tfl.gov.uk/StopPoint/${hubId}${tflAuth}`).then(r => r.json());
            const ids = [];
            const walk = (node) => {
                if (!node) return;
                if (/^(940G|910G)/.test(node.id || '') && node.id !== hubId) ids.push(node.id);
                (node.children || []).forEach(walk);
            };
            walk(sp);
            return [...new Set(ids)].slice(0, 3); // cap requests
        } catch (e) { return []; }
    }

    // Shared: fetch + map TfL arrivals for any stop id (hubs resolved to children)
    // Single source of truth for turning a TfL arrival prediction into our row shape.
    // Buses keep the raw destination + no platform; stations get the cleaned name +
    // platform/direction. Both carry lineId/vehicleId/due so tracking + ticking work.
    _mapArrival(a, isBus) {
        const tts = a.timeToStation || 0;
        const due = Date.now() + tts * 1000;
        const fmt = ms => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        let scheduledTime = '';
        if (a.expectedArrival) scheduledTime = fmt(new Date(a.expectedArrival).getTime());
        else if (isBus) scheduledTime = fmt(due);
        return {
            dest: isBus ? this._tidyBusDest(a.destinationName || a.towards || 'Check board')
                : this.cleanStationName(a.destinationName || a.towards || 'Check board'),
            platform: isBus ? '-' : this.cleanPlatform(a.platformName),
            platformDir: isBus ? '' : (a.platformName || ''),
            line: a.lineName || '', lineId: a.lineId || '', direction: a.direction || '',
            destName: a.destinationName || '', vehicleId: a.vehicleId || '',
            mins: Math.floor(tts / 60), due, scheduledTime
        };
    }
    _mapArrivals(data, isBus) {
        return (Array.isArray(data) ? data : []).map(x => this._mapArrival(x, isBus))
            .filter(d => d.mins >= 0).sort((a, b) => a.mins - b.mins);
    }

    // TfL auth query params. Pass '&' when the URL already has a query string.
    _tflAuth(sep = '?') {
        return CONFIG.TFL_APP_KEY ? `${sep}app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}` : '';
    }

    async _fetchTflArrivalDepartures(stopId) {
        if (!/^910G/i.test(stopId || '')) return [];
        const tflAuth = this._tflAuth('&');
        try {
            const url = `https://api.tfl.gov.uk/StopPoint/${encodeURIComponent(stopId)}/ArrivalDepartures?lineIds=thameslink,elizabeth,liberty,lioness,mildmay,suffragette,weaver,windrush${tflAuth}`;
            const raw = await fetch(url).then(r => r.ok ? r.json() : []).catch(() => []);
            if (!Array.isArray(raw)) return [];
            const now = Date.now();
            return raw.map(item => {
                const depIso = item.estimatedTimeOfDeparture || item.scheduledTimeOfDeparture || item.estimatedTimeOfArrival || item.scheduledTimeOfArrival;
                const due = depIso ? Date.parse(depIso) : NaN;
                if (!Number.isFinite(due)) return null;
                const mins = Math.floor((due - now) / 60000);
                if (mins < -1 || mins > 180) return null;
                const fmt = ms => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
                const schedIso = item.scheduledTimeOfDeparture || item.scheduledTimeOfArrival || depIso;
                const estIso = item.estimatedTimeOfDeparture || item.estimatedTimeOfArrival || '';
                const schedMs = schedIso ? Date.parse(schedIso) : NaN;
                const estMs = estIso ? Date.parse(estIso) : NaN;
                return {
                    dest: this.cleanStationName(item.destinationName || 'Check board'),
                    destination: this.cleanStationName(item.destinationName || 'Check board'),
                    platform: this.cleanPlatform(item.platformName),
                    platformDir: item.platformName || '',
                    line: item.lineName || 'Thameslink',
                    lineId: item.lineId || 'thameslink',
                    direction: '',
                    destName: item.destinationName || '',
                    vehicleId: item.vehicleId || '',
                    mins: Math.max(0, mins),
                    due,
                    scheduledTime: Number.isFinite(schedMs) ? fmt(schedMs) : '',
                    expectedTime: Number.isFinite(estMs) ? fmt(estMs) : '',
                    cancelled: /cancel/i.test(item.departureStatus || '')
                };
            }).filter(Boolean).sort((a, b) => a.mins - b.mins);
        } catch (e) { return []; }
    }

    async _fetchStopArrivals(id) {
        const tflAuth = this._tflAuth();
        let ids = [id];
        if (/^HUB/i.test(id)) {
            const children = await this._resolveHubChildren(id);
            if (children.length) ids = children;
        }
        const [arrivalSets, railDepSets] = await Promise.all([
            Promise.all(ids.map(i =>
                fetch(`https://api.tfl.gov.uk/StopPoint/${i}/Arrivals${tflAuth}`).then(r => r.ok ? r.json() : []).catch(() => []))),
            Promise.all(ids.filter(i => /^910G/i.test(i)).map(i => this._fetchTflArrivalDepartures(i)))
        ]);
        const data = arrivalSets.flat();
        const railDeps = railDepSets.flat();
        // Search/favourite stops can be bus OR rail; detect from the arrival modes.
        const isBus = !railDeps.length && data.some(a => (a.modeName || '') === 'bus') && !data.some(a => /tube|rail|overground|dlr|elizabeth/i.test(a.modeName || ''));
        const mapped = [...this._mapArrivals(data, isBus), ...railDeps];
        const seen = new Set();
        return mapped.filter(d => {
            const key = `${d.lineId}|${d.dest}|${d.scheduledTime || d.mins}|${d.platform}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        }).sort((a, b) => a.mins - b.mins);
    }

    // ==================== STATION SEARCH (Nearby screen) ====================
    setupStationSearch() {
        const input = document.getElementById('station-search-input');
        const dropdown = document.getElementById('station-search-dropdown');
        const clearBtn = document.getElementById('station-search-clear');
        if (!input || !dropdown) return;

        let timer = null;
        let revision = 0;
        const hide = () => { clearTimeout(timer); revision += 1; dropdown.classList.remove('visible'); dropdown.innerHTML = ''; };
        const iconKind = { tube: 'tube', bus: 'bus', 'national-rail': 'rail', overground: 'overground', dlr: 'rail', 'elizabeth-line': 'rail', tram: 'tram' };

        const renderMatches = (matches) => {
            dropdown.innerHTML = matches.map(m => `
                <button type="button" class="autocomplete-item" data-id="${this.escapeAttr(m.id)}" data-name="${this.escapeAttr(m.name)}" data-modes="${this.escapeAttr((m.modes || []).join(','))}" data-lat="${m.lat != null ? this.escapeAttr(String(m.lat)) : ''}" data-lon="${m.lon != null ? this.escapeAttr(String(m.lon)) : ''}">
                    <span class="ac-name">${this.escapeHtml(m.name)}</span>
                    <span class="ac-modes">${(m.modes || []).map(x => iconKind[x] ? this._jIcon(iconKind[x], 13) : '').filter(Boolean).join(' ')}</span>
                </button>`).join('');
            dropdown.classList.add('visible');
            dropdown.querySelectorAll('button.autocomplete-item').forEach(item => {
                item.addEventListener('pointerdown', (e) => e.preventDefault());
                item.addEventListener('mousedown', (e) => e.preventDefault());
                item.addEventListener('click', async () => {
                    hide();
                    input.value = item.dataset.name;
                    input.blur?.();
                    clearBtn.style.display = 'flex';
                    await this.openSearchedStation(item.dataset.id, item.dataset.name, (item.dataset.modes || '').split(','), {
                        lat: item.dataset.lat ? Number(item.dataset.lat) : null,
                        lon: item.dataset.lon ? Number(item.dataset.lon) : null
                    });
                });
            });
        };

        const runSearch = async (q) => {
            const myRev = ++revision;
            try {
                let url = `https://api.tfl.gov.uk/StopPoint/Search?query=${encodeURIComponent(q)}&modes=tube,bus,national-rail,overground,dlr,elizabeth-line,tram&maxResults=6`;
                if (CONFIG.TFL_APP_KEY) url += `&app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}`;
                const data = await fetch(url).then(r => r.json());
                if (myRev !== revision || input.value.trim() !== q) return;
                const matches = this.stationMatches(q, (data.matches || []).filter(m => m.id));
                if (!matches.length) {
                    dropdown.innerHTML = '<div class="autocomplete-item autocomplete-empty">No matching station or stop.</div>';
                    dropdown.classList.add('visible');
                    return;
                }
                renderMatches(matches);
            } catch (err) {
                if (myRev === revision && !this.stationMatches(q).length) hide();
            }
        };

        input.addEventListener('input', () => {
            clearTimeout(timer);
            clearBtn.style.display = input.value ? 'flex' : 'none';
            const q = input.value.trim();
            if (q.length < 2) { hide(); return; }
            const local = this.stationMatches(q);
            if (local.length) renderMatches(local);
            timer = setTimeout(() => runSearch(q), 300);
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { hide(); return; }
            if (e.key === 'Enter') {
                if (e.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                const first = dropdown.querySelector('button.autocomplete-item');
                if (first) { first.click(); return; }
                const q = input.value.trim();
                if (q.length >= 2) { clearTimeout(timer); runSearch(q); }
            }
        });
        document.addEventListener('pointerdown', (e) => {
            if (!e.target?.closest?.('.station-search')) hide();
        });
        clearBtn.addEventListener('click', () => { input.value = ''; clearBtn.style.display = 'none'; hide(); input.focus(); });
    }

    // Open a searched station: fetch its live board (TfL + National Rail Darwin/Huxley),
    // then show the modal (with ☆ to save)
    async openSearchedStation(id, name, modes, { lat = null, lon = null } = {}) {
        const modeList = (modes || []).filter(Boolean);
        const isBus = modeList.includes('bus') && !modeList.some(m => ['tube', 'overground', 'dlr', 'elizabeth-line', 'tram', 'national-rail'].includes(m));
        const hasRail = !isBus && (modeList.includes('national-rail') || /^(HUB|910G)/i.test(id || ''));
        let rLat = lat, rLon = lon;
        if (hasRail && (!Number.isFinite(rLat) || !Number.isFinite(rLon))) {
            const local = this.stationMatches(name || '').find(s => JourneyGuidance.validJourneyCoordinates(s));
            if (local) { rLat = local.lat; rLon = local.lon; }
        }
        let railResult = null;
        try {
            const [tflDeps, railBoard] = await Promise.all([
                this._fetchStopArrivals(id).catch(() => []),
                hasRail
                    ? this._fetchNationalRailBoard(rLat, rLon, { name, id })
                    : Promise.resolve({ error: false, departures: [] })
            ]);
            railResult = railBoard;
            const selfName = (name || '').toLowerCase();
            const railDeps = (!railBoard.error && Array.isArray(railBoard.departures) ? railBoard.departures : [])
                .filter(d => typeof d.mins === 'number' && d.mins >= -1)
                .map(d => ({
                    dest: d.destination ? this.cleanStationName(d.destination) : null,
                    platform: (d.platform && d.platform !== '-') ? String(d.platform) : '-',
                    line: d.line || 'National Rail',
                    lineId: 'national-rail',
                    mins: Math.max(0, d.mins),
                    due: Date.now() + Math.max(0, d.mins) * 60000,
                    scheduledTime: d.scheduledTime || '',
                    cancelled: !!d.cancelled,
                    delayed: !!d.delayed,
                    forecastStatus: d.forecastStatus,
                    callingPoints: d.callingPoints,
                    reason: d.reason || null,
                    rid: d.rid || null,
                    exitAdvice: d.exitAdvice || null,
                    loading: d.loading || null,
                    association: d.association || null
                }))
                .filter(d => d.dest && d.dest.toLowerCase() !== selfName);
            const merged = [...railDeps, ...(Array.isArray(tflDeps) ? tflDeps : []).filter(d =>
                !railDeps.length || !railBoard.provider || !['overground', 'elizabeth-line', 'tflrail'].includes(d.lineId)
                && !/overground|windrush|liberty|lioness|mildmay|suffragette|weaver|elizabeth line/i.test(d.line || ''))];
            const seen = new Set();
            const deps = merged.filter(d => {
                const key = `${(d.dest || '').toLowerCase()}|${d.scheduledTime || d.mins}|${d.platform}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            }).sort((a, b) => a.mins - b.mins);
            if (isBus) { this.busStopData = this.busStopData || {}; this.busStopData[id] = deps; }
            else this.stationData[id] = deps;
        } catch (e) { /* modal will show empty state */ }
        this._currentModalStop = { id, name, isBus, modes: modeList, lat: rLat, lon: rLon };
        this.openStopModal(id, name, isBus);
        if (hasRail && typeof document.querySelector === 'function') {
            const subtitle = document.querySelector('#next-trains-modal .modal-subtitle');
            if (subtitle && railResult?.provider === 'Trainiac') subtitle.textContent = 'National Rail via Trainiac';
            if (subtitle && railResult?.error) subtitle.textContent = 'National Rail unavailable · check station board';
            if (railResult?.error && !this.stationData[id]?.length) {
                const target = document.getElementById('modal-departures');
                if (target) target.innerHTML = '<div class="no-data">Live trains unavailable. Check the station board or National Rail.</div>';
            }
        }
    }

    async fetchActiveTransit() {
        // Unified: live arrivals for nearby stations/buses via TfL (correct for all homes)
        if (this.nearbyStations.length === 0 && this.nearbyBusStops.length === 0) {
            await this.detectNearbyForHome();
        } else {
            await this.fetchNearbyArrivals();
        }
    }

    async fetchNearbyArrivals() {
        const tflAuth = this._tflAuth();
        this.busStopData = this.busStopData || {};
        this.stationData = this.stationData || {};

        // Fetch Tube/TfL rail, National Rail Darwin boards, and Bus arrivals in
        // parallel so Buses render immediately instead of waiting behind rail calls.
        const tflStations = this.nearbyStations.filter(st =>
            (st.modes || []).some(m => ['tube', 'overground', 'dlr', 'elizabeth-line', 'tram'].includes(m)));

        const tflPromise = Promise.all(tflStations.map(async (st) => {
            try {
                const data = await fetch(`https://api.tfl.gov.uk/StopPoint/${st.id}/Arrivals${tflAuth}`).then(r => r.json());
                const deps = this._mapArrivals(data, false);

                st.platformDirections = this.getPlatformDirections(deps);
                st.nextDepartures = deps.slice(0, 3);
                this.stationData[st.id] = deps;
            } catch (e) { /* skip */ }
        }));

        const busPromise = Promise.all((this.nearbyBusStops || []).map(async (stop) => {
            try {
                const data = await fetch(`https://api.tfl.gov.uk/StopPoint/${stop.id}/Arrivals${tflAuth}`).then(r => r.json());
                this.busStopData[stop.id] = this._mapArrivals(data, true);
            } catch (e) { /* skip */ }
        })).then(() => {
            if (this.currentScreen === 'buses') this.renderBusesScreen();
            this._fetchBusDisruptions();
        });

        // Live Tube-station busyness (cached 5 min, non-blocking).
        this.fetchCrowding();

        // Wait for TfL rail first, then overlay Darwin National Rail, while buses run concurrently.
        await Promise.all([
            tflPromise.then(() => this.fetchNationalRailBoards()),
            busPromise
        ]);

        // Build the merged Live-departures list from the per-station data
        const merged = [];
        (this.nearbyStations || []).forEach(st => {
            const mode = this._stationMode(st);
            (this.stationData[st.id] || []).filter(d => !d.cancelled && Number.isFinite(d.mins) && d.mins >= 0).slice(0, 2).forEach(d => merged.push({
                mode, station: st.name, dest: d.dest, line: d.line || '', mins: d.mins,
                platform: d.platform, id: st.id, name: st.name, isBus: false,
                delayed: d.delayed || false, reason: d.reason || null
            }));
        });
        (this.nearbyBusStops || []).forEach(stop => {
            const arr = this.busStopData[stop.id] || [];
            if (arr[0]) merged.push({
                mode: 'bus', station: stop.name, dest: arr[0].dest, line: arr[0].line,
                mins: arr[0].mins, id: stop.id, name: stop.name, isBus: true
            });
        });

        merged.sort((a, b) => a.mins - b.mins);
        this.liveDepartures = merged;
        this.renderLiveDepartures();
        this.renderNearbyNow();   // refresh station rows with inline live times
        this.updateMap({ refit: false }); // refresh floating live countdowns on Nearby map pins
        this.fetchFavArrivals();  // keep favourite stations' boards current too
        this._fetchBusDisruptions();                              // line-level bus disruptions (cached)
        if (this.currentScreen === 'buses') this.renderBusesScreen();
        const now = this.getTimeAgo(new Date());
        ['departures-updated', 'nearby-updated'].forEach(id => {
            const el = document.getElementById(id); if (el) el.textContent = now;
        });
    }

    // TfL live station busyness (percentageOfBaseline) for nearby Tube stations.
    // Cached 5 min. Renders a Quiet / Moderate / Busy pill on the Nearby list.
    async fetchCrowding() {
        if (Date.now() - (this._crowdingAt || 0) < 5 * 60 * 1000) return;
        const tube = (this.nearbyStations || []).filter(st => (st.modes || []).includes('tube') && st.id);
        if (!tube.length) return;
        this._crowdingAt = Date.now();
        const auth = this._tflAuth();
        await Promise.all(tube.map(async st => {
            try {
                const d = await fetch(`https://api.tfl.gov.uk/crowding/${encodeURIComponent(st.id)}/Live${auth}`)
                    .then(r => r.ok ? r.json() : null);
                if (d && d.dataAvailable && typeof d.percentageOfBaseline === 'number') {
                    const p = d.percentageOfBaseline;
                    this.crowdingData[st.id] = { level: p < 0.6 ? 'quiet' : (p <= 1.0 ? 'moderate' : 'busy'), pct: p };
                }
            } catch (e) { /* skip this station */ }
        }));
        this.renderNearbyNow();
    }

    // Live National Rail departures + platforms from the Darwin backend, for every
    // nearby national-rail station (nationwide — the backend resolves the station
    // from its coordinates). Overlays any TfL data with the platform-bearing board.
    async fetchNationalRailBoards() {
        const nr = (this.nearbyStations || []).filter(st =>
            (st.modes || []).includes('national-rail') && Number.isFinite(+st.lat) && Number.isFinite(+st.lon));
        if (!nr.length) return;
        await Promise.all(nr.map(async (st) => {
            try {
                const data = await this._fetchNationalRailBoard(st.lat, st.lon, st);
                st.liveBoardChecked = !data.error;
                if (data.error) return;
                const selfName = (st.name || '').toLowerCase();
                const deps = data.departures
                    .filter(d => typeof d.mins === 'number' && d.mins >= -1)
                    .map(d => ({
                        dest: d.destination ? this.cleanStationName(d.destination) : null,
                        platform: (d.platform && d.platform !== '-') ? String(d.platform) : '-',
                        line: '',
                        mins: d.mins,
                        scheduledTime: d.scheduledTime || '',
                        cancelled: d.cancelled || false,
                        delayed: d.delayed || false,
                        forecastStatus: d.forecastStatus,
                        callingPoints: d.callingPoints,
                        reason: d.reason || null,
                        rid: d.rid || null,
                        exitAdvice: d.exitAdvice || null,
                        loading: d.loading || null,
                        association: d.association || null
                    }))
                    // Drop rows with no resolved destination and self-referential rows
                    .filter(d => d.dest && d.dest.toLowerCase() !== selfName)
                    .sort((a, b) => a.mins - b.mins);
                // Board answered: remember it so an empty board reads "no trains
                // due", not "No live times" (which implies we can't see them).
                st.liveBoardChecked = true;
                if (deps.length) {
                    // Overlay TfL: the Darwin board carries real platform numbers
                    st.platformDirections = this.getPlatformDirections(deps);
                    // Inline preview shows running trains only (the modal handles cancelled).
                    st.nextDepartures = deps.filter(d => !d.cancelled && (!d.forecastStatus || d.forecastStatus === 'forecast') && Number.isFinite(d.mins) && d.mins >= 0).slice(0, 3);
                    this.stationData[st.id] = deps;
                }
            } catch (e) { /* skip */ }
        }));
    }

    // TfL spells the same terminus two ways ("Croydon, Fairfield Hall" and
    // "... Halls"), so one bus looked like two destinations. Normalise known ones.
    _tidyBusDest(name) {
        return String(name || '').replace(/\bFairfield Halls?\b/gi, 'Fairfield Halls');
    }

    cleanStationName(name) {
        return (name || '').replace(/ (Underground|Rail|DLR|Overground) Station$/i, '').replace(/ Station$/i, '').trim();
    }

    // TfL platform names look like "Westbound - Platform 1" — reduce to just the number when present
    cleanPlatform(platformName) {
        if (!platformName) return '-';
        const num = String(platformName).match(/Platform\s*(\d+)/i) || String(platformName).match(/\b(\d+)\b/);
        return num ? num[1] : '-';
    }

    // "Northbound - Platform 2" → "Northbound · Platform 2" (keep the direction).
    _tidyPlatformName(pn) {
        return String(pn || '').replace(/\s*-\s*/g, ' · ').trim();
    }

    // Derive platform -> direction labels from live arrivals (replaces hardcoded PLATFORM_DIRECTIONS)
    getPlatformDirections(departures) {
        const byPlatform = {};
        departures.forEach(d => {
            if (!d.platform || d.platform === '-') return;
            const key = String(d.platform).match(/\d+/)?.[0] || d.platform;
            byPlatform[key] = byPlatform[key] || {};
            byPlatform[key][d.dest] = (byPlatform[key][d.dest] || 0) + 1;
        });
        const result = {};
        Object.keys(byPlatform).forEach(p => {
            const top = Object.entries(byPlatform[p]).sort((a, b) => b[1] - a[1])[0];
            if (top) result[p] = `→ ${top[0]}`;
        });
        return result;
    }

    // ==================== OFFLINE DETECTION & CACHING ====================
    setupOfflineDetection() {
        this.isOnline = navigator.onLine;
        this.updateOfflineBanner();

        window.addEventListener('online', () => {
            this.isOnline = true;
            this.updateOfflineBanner();
            // Auto-refresh when back online
            this.refreshAll();
        });

        window.addEventListener('offline', () => {
            this.isOnline = false;
            this.updateOfflineBanner();
            // Load cached data when offline
            this.loadCachedData();
        });
    }

    updateOfflineBanner() {
        const banner = document.getElementById('offline-banner');
        if (!banner) return;

        if (!this.isOnline) {
            const cachedTime = localStorage.getItem('pengedash-cache-time');
            if (cachedTime) {
                const ago = this.getTimeAgo(new Date(parseInt(cachedTime)));
                banner.querySelector('.offline-text').textContent = `Offline - data from ${ago}`;
            }
            banner.style.display = 'flex';
        } else {
            banner.style.display = 'none';
        }
    }

    cacheData(key, data) {
        try {
            localStorage.setItem(`pengedash-${key}`, JSON.stringify(data));
            localStorage.setItem('pengedash-cache-time', Date.now().toString());
        } catch (e) {
            // Handle QuotaExceededError - clear old cache and retry
            if (e.name === 'QuotaExceededError' || e.code === 22) {
                console.warn('Storage quota exceeded, clearing old cache...');
                this.clearOldCache();
                try {
                    localStorage.setItem(`pengedash-${key}`, JSON.stringify(data));
                    localStorage.setItem('pengedash-cache-time', Date.now().toString());
                } catch (e2) {
                    console.error('Cache storage failed after cleanup:', e2);
                }
            } else {
                console.warn('Cache storage failed:', e);
            }
        }
    }

    getCachedData(key) {
        try {
            const data = localStorage.getItem(`pengedash-${key}`);
            return data ? JSON.parse(data) : null;
        } catch (e) {
            console.warn('Cache retrieval failed:', e);
            return null;
        }
    }

    clearOldCache() {
        // Remove all pengedash cache entries to free up space
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            const preserve = ['pengedash-destinations', 'pengedash-favorite-journeys',
                'pengedash-home', 'pengedash-saved-places', 'pengedash-fav-stations',
                'pengedash-work', 'pengedash-pinned-train', 'pengedash-stepfree', 'pengedash-live-now'];
            if (key && key.startsWith('pengedash-') && !preserve.includes(key)) {
                keysToRemove.push(key);
            }
        }
        keysToRemove.forEach(key => localStorage.removeItem(key));
        console.log('Cleared', keysToRemove.length, 'cache entries');
    }

    loadCachedData() {
        const cachedWeather = this.getCachedData('weather');
        if (cachedWeather) this.displayWeather(cachedWeather);

        const cachedLines = this.getCachedData('lines');
        if (cachedLines) {
            this.displayLineStatus(cachedLines);
            this.checkServiceAlerts(cachedLines);
        }
    }

    _updateHeaderClock() {
        const el = document.getElementById('header-clock-text');
        if (!el) return;
        const now = new Date();
        const day = now.toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase().replace(',', '');
        const hm = now.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        el.textContent = `${day} · ${hm}`;
    }

    updateTheme() {
        let pref = 'light';
        try { pref = localStorage.getItem('pengedash-theme-pref') || 'light'; } catch (e) { /* ignore */ }
        const next = pref === 'dark' ? 'dark' : 'light';
        const changed = document.documentElement.getAttribute('data-theme') !== next;
        document.documentElement.setAttribute('data-theme', next);
        const btn = document.getElementById('theme-toggle-btn');
        if (btn) btn.textContent = next === 'dark' ? 'Night Dark' : 'Editorial Cream';
        this._updateHeaderClock();
        if (!this._clockInterval) this._clockInterval = setInterval(() => this._updateHeaderClock(), 30000);
        if (changed && this.map && this._nearbyTileLayer) {
            this.map.removeLayer(this._nearbyTileLayer);
            this._nearbyTileLayer = this._createMapTileLayer(this.map);
        }
        if (changed && this._linesLocalMap && this._linesLocalTileLayer) {
            this._linesLocalMap.removeLayer(this._linesLocalTileLayer);
            this._linesLocalTileLayer = this._createMapTileLayer(this._linesLocalMap);
        }
    }

    _createMapTileLayer(map, onError, style = null) {
        const chosen = style || this._nearbyMapStyle || 'transit';
        const dark = document.documentElement.getAttribute('data-theme') === 'dark';
        let primaryUrl, attribution, maxZoom = 19, fallbacks;
        if (chosen === 'bike') {
            primaryUrl = 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png';
            attribution = '&copy; OpenStreetMap &copy; CyclOSM';
            fallbacks = [
                'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
                'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
            ];
        } else if (chosen === 'aerial') {
            primaryUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
            attribution = '&copy; Esri &copy; OpenStreetMap contributors';
            fallbacks = [
                'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
                'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
            ];
        } else {
            // Crisp English basemap (Esri World Street Map) with OSM & Dark Gray fallbacks
            primaryUrl = dark
                ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
                : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
            attribution = '&copy; Esri &copy; OpenStreetMap contributors';
            fallbacks = [
                'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
            ];
        }
        const layer = L.tileLayer(primaryUrl, { maxZoom, attribution }).addTo(map);
        let fallbackStep = 0;
        layer.on('tileerror', () => {
            if (fallbackStep < fallbacks.length) {
                layer.setUrl(fallbacks[fallbackStep++]);
            } else if (onError) {
                onError();
            }
        });
        return layer;
    }

    setNearbyMapStyle(style) {
        const next = ['transit', 'bike', 'aerial'].includes(style) ? style : 'transit';
        this._nearbyMapStyle = next;
        try { localStorage.setItem('pengedash-map-style', next); } catch (_) {}
        document.querySelectorAll('#map-style-switch [data-map-style]').forEach(btn =>
            btn.setAttribute('aria-pressed', String(btn.dataset.mapStyle === next)));
        if (this.map && this._nearbyTileLayer) {
            this.map.removeLayer(this._nearbyTileLayer);
            this._nearbyTileLayer = this._createMapTileLayer(this.map, null, next);
        }
    }

    // ==================== QUIRKY PERSONALITY ====================
    createModal() {
        const modal = document.createElement('div');
        modal.id = 'next-trains-modal';
        modal.className = 'next-trains-modal';
        modal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <div>
                        <div class="modal-title" id="modal-station-name">Station</div>
                        <div class="modal-subtitle">Tap a train to see next departures</div>
                    </div>
                    <div class="modal-actions">
                        <button class="modal-fav" id="modal-fav" title="Save station" aria-label="Save station">☆</button>
                        <button class="modal-close" id="modal-close">&times;</button>
                    </div>
                </div>
                <div class="modal-departures" id="modal-departures"></div>
            </div>
        `;
        document.body.appendChild(modal);

        // Close modal handlers
        document.getElementById('modal-close').addEventListener('click', () => this.closeModal());
        // Favourite toggle (state + handler set per-open)
        document.getElementById('modal-fav').addEventListener('click', () => this.toggleModalFav());
        modal.addEventListener('click', (e) => {
            if (e.target === modal) this.closeModal();
        });

        // Generic detail modal (alerts, settings, etc.)
        const detail = document.createElement('div');
        detail.id = 'detail-modal';
        detail.className = 'next-trains-modal';
        detail.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <div class="modal-title" id="detail-modal-title">Details</div>
                    <button class="modal-close" id="detail-modal-close">&times;</button>
                </div>
                <div class="modal-departures" id="detail-modal-body"></div>
            </div>
        `;
        document.body.appendChild(detail);
        document.getElementById('detail-modal-close').addEventListener('click', () => this.closeDetailModal());
        detail.addEventListener('click', (e) => {
            if (e.target === detail) this.closeDetailModal();
        });
        window.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const ntm = document.getElementById('next-trains-modal');
            const dm = document.getElementById('detail-modal');
            const btm = document.getElementById('bus-track-modal');
            if (ntm?.classList.contains('active')) { this.closeModal(); e.stopPropagation(); }
            if (dm?.classList.contains('active')) { this.closeDetailModal(); e.stopPropagation(); }
            if (btm?.classList.contains('active')) { this.closeBusTracker(); e.stopPropagation(); }
        }, true);
    }

    openDetailModal(title, bodyHtml) {
        const modal = document.getElementById('detail-modal');
        document.getElementById('detail-modal-title').textContent = title;
        document.getElementById('detail-modal-body').innerHTML = bodyHtml;
        modal.classList.add('active');
        return modal;
    }

    closeDetailModal() {
        document.getElementById('detail-modal')?.classList.remove('active');
    }

    closeModal() {
        document.getElementById('next-trains-modal')?.classList.remove('active');
    }

    // ==================== COMMUTE BOARDS (Home ⇄ Work + Cargo Bike Briefing) ====================
    _defaultWorkPlace() {
        return { label: 'Work (Canary Wharf)', postcode: 'E14 5AB', lat: 51.5051, lon: -0.0209, isDefault: true };
    }
    loadWork() {
        try { this.workPlace = JSON.parse(localStorage.getItem('pengedash-work')) || this._defaultWorkPlace(); }
        catch (e) { this.workPlace = this._defaultWorkPlace(); }
        try {
            const prof = localStorage.getItem('pengedash-bike-prof');
            this.bikeProficiency = ['Easy', 'Moderate', 'Fast'].includes(prof) ? prof : 'Moderate';
        } catch (_) { this.bikeProficiency = 'Moderate'; }
    }
    saveWork(place) {
        this.workPlace = place;
        this._commuteBriefCache = {};
        try { localStorage.setItem('pengedash-work', JSON.stringify(place)); } catch (e) { /* ignore */ }
        this.renderCommuteCard();
        this._fetchCommuteBriefing(true);
    }
    _placeShort(label) {
        return (label || '').replace(/^(Home|Work)\s*\(?/i, '').replace(/\)\s*$/, '').trim() || (label || '');
    }
    _commuteGreeting(hour = new Date().getHours()) {
        if (hour < 12) return 'Good morning';
        if (hour < 18) return 'Good afternoon';
        return 'Good evening';
    }
    _commuteDefaultDir() { return new Date().getHours() < 14 ? 'toWork' : 'toHome'; }  // AM → Work, PM → Home

    _commuteVerdict(lineIds = []) {
        const all = this._networkLines || [];
        if (!all.length) return { cls: 'clear', text: 'Checking live line status for your commute…' };
        const defaults = ['windrush', 'jubilee', 'southern', 'thameslink'];
        let tracked = (lineIds || []).map(id => all.find(l => l.id === id)).filter(Boolean);
        if (!tracked.length) tracked = defaults.map(id => all.find(l => l.id === id)).filter(Boolean);
        if (!tracked.length) return { cls: 'clear', text: '✓ Live TfL status checked' };
        const bad = tracked.filter(l => JourneyNetworkMap.statusSummary(l).tone === 'bad');
        const warn = tracked.filter(l => JourneyNetworkMap.statusSummary(l).tone === 'warn');
        const issues = [...bad, ...warn];
        if (!issues.length) {
            const names = tracked.slice(0, 2).map(l => LINE_META[l.id]?.name || l.name).join(' or ');
            return { cls: 'clear', text: `✓ All clear — no blockages on ${names}` };
        }
        const first = issues[0];
        const st = JourneyNetworkMap.statusSummary(first);
        const name = LINE_META[first.id]?.name || first.name;
        const extra = issues.length > 1 ? ` (+${issues.length - 1} more)` : '';
        return { cls: bad.length ? 'bad' : 'warn', text: `Heads up: ${name} has ${st.text}${extra}` };
    }

    _bikeWeatherNudge() {
        const w = this.currentWeather;
        if (!w) return '';
        if (w.rainChance >= 60) return `${w.temp}°C · Rain ${w.rainChance}% — maybe take the train today`;
        if (w.windSpeed >= 22) return `${w.temp}°C · Windy (${w.windSpeed} mph) — extra headwind on the cargo bike`;
        if (w.rainChance >= 30) return `${w.temp}°C · ${w.rainChance}% rain chance — pack waterproofs`;
        return `${w.temp}°C · Dry & calm — great ride or walk weather`;
    }

    _londonFareWindow(now = Date.now()) {
        const d = new Date(now);
        const parts = {};
        try {
            new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
            }).formatToParts(d).forEach(p => { parts[p.type] = p.value; });
        } catch (_) {
            return { isPeak: false, label: 'Off-peak', waitForOffPeakMins: 0, nextOffPeakClock: null };
        }
        const day = parts.weekday || '';
        const isWeekend = day === 'Sat' || day === 'Sun';
        const hour = parseInt(parts.hour || '0', 10) % 24;
        const minute = parseInt(parts.minute || '0', 10);
        const mins = hour * 60 + minute;
        if (isWeekend) return { isPeak: false, label: 'Off-peak', waitForOffPeakMins: 0, nextOffPeakClock: null };
        const amPeak = mins >= 390 && mins < 570;   // 06:30–09:30
        const pmPeak = mins >= 960 && mins < 1140;  // 16:00–19:00
        if (amPeak) {
            const left = 570 - mins;
            return { isPeak: true, label: 'Peak', waitForOffPeakMins: left <= 20 ? left : 0, nextOffPeakClock: '09:30' };
        }
        if (pmPeak) {
            const left = 1140 - mins;
            return { isPeak: true, label: 'Peak', waitForOffPeakMins: left <= 20 ? left : 0, nextOffPeakClock: '19:00' };
        }
        return { isPeak: false, label: 'Off-peak', waitForOffPeakMins: 0, nextOffPeakClock: null };
    }

    async _fetchCargoBikeRoute(from, to, profile = 'trekking') {
        if (typeof fetch !== 'function') return null;
        const fLat = +from?.lat, fLon = +from?.lon, tLat = +to?.lat, tLon = +to?.lon;
        if (![fLat, fLon, tLat, tLon].every(Number.isFinite)) return null;
        const safeProf = ['trekking', 'safety', 'fastbike-lowtraffic', 'fastbike'].includes(profile) ? profile : 'trekking';
        this._cargoRouteCache = this._cargoRouteCache || new Map();
        const odKey = `${fLat.toFixed(4)},${fLon.toFixed(4)}->${tLat.toFixed(4)},${tLon.toFixed(4)}`;
        const cacheKey = `${odKey}|${safeProf}`;
        const hit = this._cargoRouteCache.get(cacheKey);
        if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.journey;

        const parseGeo = (geo, usedProf, baseUrl) => {
            const feat = geo?.features?.[0];
            const props = feat?.properties || {};
            const coords = feat?.geometry?.coordinates || [];
            if (!coords.length) return null;
            const distM = Number(props['track-length']) || 0;
            const secs = Number(props['total-time']) || 0;
            const ascendM = Math.round(Number(props['filtered ascend']) || 0);
            const duration = Math.max(1, Math.round(secs / 60));
            const km = (distM / 1000).toFixed(1);
            const now = Date.now();
            const startIso = new Date(now + 60_000).toISOString();
            const endIso = new Date(now + (duration + 1) * 60_000).toISOString();
            const leafletPoints = coords.map(c => [c[1], c[0]]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
            const gpxUrl = `${baseUrl}&format=gpx`;
            const gmapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${fLat.toFixed(5)},${fLon.toFixed(5)}&destination=${tLat.toFixed(5)},${tLon.toFixed(5)}&travelmode=bicycling`;
            const profileLabel = usedProf === 'safety' ? 'Quiet & safe' : usedProf === 'fastbike-lowtraffic' ? 'Direct low-traffic' : 'Low-hill cargo';
            return {
                startDateTime: startIso,
                arrivalDateTime: endIso,
                duration,
                isCargoBike: true,
                cargoMeta: { km, distM: Math.round(distM), ascendM, profile: usedProf, profileLabel, gpxUrl, gmapsUrl },
                legs: [{
                    mode: { id: 'cycle', name: 'Cargo Bike' },
                    duration,
                    distance: Math.round(distM),
                    departureTime: startIso,
                    arrivalTime: endIso,
                    departurePoint: { commonName: from.label || 'Start', lat: fLat, lon: fLon },
                    arrivalPoint: { commonName: to.label || 'Destination', lat: tLat, lon: tLon },
                    routeOptions: [{ name: `Cargo bike (${profileLabel})` }],
                    instruction: {
                        summary: `Cycle ${km} km via ${profileLabel.toLowerCase()} route (↑ ${ascendM}m climb, avoids tight barriers & steep hills)`,
                        detailed: `BRouter ${usedProf} profile: ${km} km · ↑ ${ascendM} m total climb`
                    },
                    path: { lineString: JSON.stringify(leafletPoints) }
                }]
            };
        };

        // Public brouter.de occasionally returns HTTP 400 from its thread-priority-watchdog
        // under concurrent bursts; retry across fallback profiles with a short backoff.
        const attempts = [...new Set([safeProf, 'fastbike-lowtraffic', 'trekking'])];
        if (attempts.length === 1) attempts.push('trekking');
        for (let i = 0; i < attempts.length; i++) {
            const prof = attempts[i];
            const base = `https://brouter.de/brouter?lonlats=${fLon.toFixed(5)},${fLat.toFixed(5)}|${tLon.toFixed(5)},${tLat.toFixed(5)}&profile=${prof}&alternativeidx=0`;
            try {
                if (i > 0) await new Promise(r => setTimeout(r, 350));
                const res = await fetch(`${base}&format=geojson`, { signal: AbortSignal.timeout(7000) });
                if (!res.ok) continue;
                const geo = await res.json();
                const journey = parseGeo(geo, prof, base);
                if (journey) {
                    const entry = { at: Date.now(), journey };
                    this._cargoRouteCache.set(cacheKey, entry);
                    this._cargoRouteCache.set(`${odKey}|any`, entry);
                    return journey;
                }
            } catch (_) { /* try fallback */ }
        }
        // Final fallback: reuse any recent cached BRouter route for this exact O-D pair (e.g. Commute Card).
        const anyHit = this._cargoRouteCache.get(`${odKey}|any`);
        return (anyHit && Date.now() - anyHit.at < 15 * 60 * 1000) ? anyHit.journey : null;
    }

    async _fetchCommuteBriefing(force = false) {
        if (!this.workPlace || typeof fetch !== 'function') return;
        const dir = this._commuteDir || this._commuteDefaultDir();
        const home = this.home || (typeof CONFIG !== 'undefined' && CONFIG.LOCATION) || { label: 'Home (SE20)', lat: 51.405312, lon: -0.0566 };
        const from = dir === 'toHome' ? this.workPlace : home;
        const to = dir === 'toHome' ? home : this.workPlace;
        if (!Number.isFinite(+from?.lat) || !Number.isFinite(+to?.lat)) return;
        this._commuteBriefCache = this._commuteBriefCache || {};
        const key = `${dir}:${(+from.lat).toFixed(4)},${(+from.lon).toFixed(4)}->${(+to.lat).toFixed(4)},${(+to.lon).toFixed(4)}`;
        const cached = this._commuteBriefCache[key];
        if (!force && cached && Date.now() - cached.at < 3 * 60 * 1000) return;
        if (this._commuteFetchingKey === key) return;
        this._commuteFetchingKey = key;
        const auth = this._tflAuth('&');
        const base = `https://api.tfl.gov.uk/Journey/JourneyResults/${from.lat},${from.lon}/to/${to.lat},${to.lon}`;
        try {
            const [transitRes, cargoJourney, bikeFastRes] = await Promise.all([
                fetch(`${base}?mode=tube,overground,dlr,elizabeth-line,national-rail,bus,walking&journeyPreference=LeastTime${auth}`, { signal: AbortSignal.timeout(8000) }).then(r => r.ok ? r.json() : null).catch(() => null),
                this._fetchCargoBikeRoute(from, to, 'trekking'),
                fetch(`${base}?mode=cycle&bikeProficiency=Fast${auth}`, { signal: AbortSignal.timeout(8000) }).then(r => r.ok ? r.json() : null).catch(() => null)
            ]);
            const bestTransit = (transitRes?.journeys || []).slice().sort((a, b) => (a.duration || 999) - (b.duration || 999))[0] || null;
            const fastBike = bikeFastRes?.journeys?.[0] || null;
            const transitLines = [];
            (bestTransit?.legs || []).forEach(l => {
                const lid = l.routeOptions?.[0]?.lineIdentifier?.id;
                if (lid && !transitLines.includes(lid)) transitLines.push(lid);
            });
            const transitSteps = (bestTransit?.legs || [])
                .filter(l => l.mode?.id !== 'walking' || (l.duration || 0) >= 3)
                .map(l => l.mode?.id === 'walking' ? `Walk ${l.duration}m` : (l.routeOptions?.[0]?.name || l.mode?.id || ''))
                .filter(Boolean).slice(0, 4).join(' › ');
            const arrClock = bestTransit?.arrivalDateTime
                ? new Date(bestTransit.arrivalDateTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
            const fare = bestTransit?.fare?.totalCost != null ? `£${(bestTransit.fare.totalCost / 100).toFixed(2)}` : '';
            this._commuteBriefCache[key] = {
                at: Date.now(),
                transit: bestTransit ? { duration: bestTransit.duration, steps: transitSteps, arrClock, fare, lineIds: transitLines } : null,
                bike: cargoJourney ? {
                    fastMins: cargoJourney.duration,
                    fastKm: cargoJourney.cargoMeta.km,
                    ascendM: cargoJourney.cargoMeta.ascendM,
                    source: 'BRouter',
                    journey: cargoJourney
                } : (fastBike ? {
                    fastMins: fastBike.duration,
                    fastKm: fastBike.legs?.[0]?.distance ? (fastBike.legs[0].distance / 1000).toFixed(1) : null,
                    ascendM: null,
                    source: 'TfL'
                } : null)
            };
        } finally {
            if (this._commuteFetchingKey === key) this._commuteFetchingKey = null;
        }
        this.renderCommuteCard();
    }

    renderCommuteCard() {
        const el = document.getElementById('commute-card');
        if (!el) return;
        if (!this.workPlace) this.workPlace = this._defaultWorkPlace();
        const dir = this._commuteDir || (this._commuteDir = this._commuteDefaultDir());
        const home = this.home || (typeof CONFIG !== 'undefined' && CONFIG.LOCATION) || { label: 'Home (SE20)', lat: 51.405312, lon: -0.0566 };
        const homeName = this._placeShort(home.label || 'Home');
        const workName = this._placeShort(this.workPlace.label || 'Canary Wharf');
        const from = dir === 'toHome' ? this.workPlace : home;
        const to = dir === 'toHome' ? home : this.workPlace;
        const key = `${dir}:${(+from.lat).toFixed(4)},${(+from.lon).toFixed(4)}->${(+to.lat).toFixed(4)},${(+to.lon).toFixed(4)}`;
        const brief = this._commuteBriefCache?.[key] || null;
        if (!brief && !this._commuteFetchingKey) this._fetchCommuteBriefing();

        const verdict = this._commuteVerdict(brief?.transit?.lineIds || []);
        const fareWin = this._londonFareWindow();
        const routeTitle = dir === 'toHome'
            ? `${workName} → ${homeName}`
            : `${homeName} → ${workName}`;
        const transitMain = brief?.transit ? `${brief.transit.duration} min` : 'Checking…';
        const transitSub = brief?.transit
            ? `${brief.transit.steps}${brief.transit.arrClock ? ` · Arr ${brief.transit.arrClock}` : ''}${brief.transit.fare ? ` · ${brief.transit.fare} (${fareWin.label})` : ''}`
            : 'Finding quickest live route…';
        const bikeMain = brief?.bike ? `~${brief.bike.fastMins} min` : 'Checking…';
        const bikeSub = brief?.bike
            ? `${brief.bike.fastKm ? `${brief.bike.fastKm} km` : 'Low-hill route'}${brief.bike.ascendM != null ? ` · ↑ ${brief.bike.ascendM}m climb` : ''}${brief.bike.source === 'BRouter' ? ' · flattest' : ''}`
            : 'Checking cargo bike route…';
        const weatherNudge = this._bikeWeatherNudge();
        const offPeakTip = fareWin.waitForOffPeakMins
            ? `<div class="commute-fare-tip">${this._jIcon('clock', 13)} Wait ${fareWin.waitForOffPeakMins} min (${fareWin.nextOffPeakClock}) for off-peak contactless fare</div>` : '';

        const fromShort = dir === 'toHome' ? workName : homeName;
        const toShort = dir === 'toHome' ? homeName : workName;
        const transitTrack = typeof this._renderJourneyTrack === 'function'
            ? this._renderJourneyTrack({ from: fromShort, to: toShort, mode: 'rail', isBike: false, isLive: false }) : '';
        const bikeTrack = typeof this._renderJourneyTrack === 'function'
            ? this._renderJourneyTrack({ from: fromShort, to: toShort, mode: 'bike', isBike: true, isLive: false }) : '';

        el.innerHTML = `
            <div class="commute-head">
                <div class="commute-title-wrap">
                    <span class="commute-greeting">${this.escapeHtml(this._commuteGreeting())} · YOUR COMMUTE</span>
                    <span class="commute-title">${this.escapeHtml(routeTitle)}</span>
                </div>
                <div class="commute-head-actions">
                    <button type="button" class="commute-swap-btn" id="commute-flip-dir" aria-label="Switch commute direction">⇄ ${dir === 'toHome' ? 'To work' : 'To home'}</button>
                    <button type="button" class="commute-edit" id="commute-edit-work" aria-label="Change work location">Edit</button>
                </div>
            </div>
            <div class="commute-verdict ${verdict.cls}">${this.escapeHtml(verdict.text)}</div>
            <div class="commute-grid">
                <button type="button" class="commute-tile primary" id="commute-open-transit">
                    <span class="commute-tile-kicker"><span>${this._jIcon('rail', 14)} TRANSIT</span><span>Routes ›</span></span>
                    <span class="commute-tile-main">${this.escapeHtml(transitMain)}</span>
                    ${transitTrack}
                    <span class="commute-tile-sub">${this.escapeHtml(transitSub)}</span>
                </button>
                <button type="button" class="commute-tile bike" id="commute-open-bike">
                    <span class="commute-tile-kicker"><span>${this._jIcon('cargo-bike', 15)} CARGO BIKE</span><span>GPX · Map ›</span></span>
                    <span class="commute-tile-main">${this.escapeHtml(bikeMain)}</span>
                    ${bikeTrack}
                    <span class="commute-tile-sub">${this.escapeHtml(bikeSub)}</span>
                </button>
            </div>
            ${offPeakTip}
            ${weatherNudge ? `<div class="commute-weather-nudge">${this.escapeHtml(weatherNudge)}</div>` : ''}`;

        document.getElementById('commute-flip-dir')?.addEventListener('click', () => {
            this._commuteDir = dir === 'toHome' ? 'toWork' : 'toHome';
            this.renderCommuteCard();
            this._fetchCommuteBriefing();
        });
        document.getElementById('commute-open-transit')?.addEventListener('click', () => this.planCommute(dir));
        document.getElementById('commute-open-bike')?.addEventListener('click', () => this.planCommuteBike(dir));
        document.getElementById('commute-edit-work')?.addEventListener('click', () => this.setWorkLocation());
    }

    async setWorkLocation() {
        const input = prompt('Your work postcode or station (e.g. "Canary Wharf" or "EC2M 7PY"):');
        if (!input || !input.trim()) return;
        try {
            const geo = await this.geocodePostcode(input.trim());
            const short = this._placeShort(geo.label) || input.trim();
            this.saveWork({ label: `Work (${short})`, postcode: geo.postcode, lat: geo.lat, lon: geo.lon });
        } catch (e) {
            alert('Could not find that location. Try a postcode or a station name.');
        }
    }

    planCommute(dir) {
        if (!this.workPlace) this.workPlace = this._defaultWorkPlace();
        const home = this.home || (typeof CONFIG !== 'undefined' && CONFIG.LOCATION) || { label: 'Home (SE20)', lat: 51.405312, lon: -0.0566 };
        if (this.journeyModes === 'cycle') {
            this.journeyModes = null;
            document.querySelectorAll('#journey-mode-row .pill').forEach(p => p.classList.toggle('active', p.dataset.mode === 'all'));
            const bikeRow = document.getElementById('journey-bike-row');
            if (bikeRow) bikeRow.hidden = true;
            this._updateOptionsSummary();
        }
        const destLabel = dir === 'toHome'
            ? (this.homeLabel ? this.homeLabel() : (this._placeShort(home.label || 'Home') || 'Home'))
            : (this._placeShort(this.workPlace.label) || 'Work');
        const input = document.getElementById('destination-input');
        if (input) input.value = destLabel;
        const clearBtn = document.getElementById('destination-clear');
        if (clearBtn) clearBtn.style.display = 'flex';
        this._selectedDestination = null;
        if (dir === 'toHome') {
            this._selectJourneyOrigin({ lat: this.workPlace.lat, lon: this.workPlace.lon, label: this._placeShort(this.workPlace.label) || 'Work' });
            this.planJourney(destLabel, { originPlace: this.workPlace, destPlace: home });
        } else {
            this.selectedOrigin = null;
            this.setJourneyOrigin('home');
            this.planJourney(destLabel, { originPlace: home, destPlace: this.workPlace });
        }
    }

    planCommuteBike(dir) {
        if (!this.workPlace) this.workPlace = this._defaultWorkPlace();
        const home = this.home || (typeof CONFIG !== 'undefined' && CONFIG.LOCATION) || { label: 'Home (SE20)', lat: 51.405312, lon: -0.0566 };
        this.journeyModes = 'cycle';
        this.bikeProficiency = 'Fast';
        document.querySelectorAll('#journey-mode-row .pill').forEach(p => p.classList.toggle('active', p.dataset.mode === 'cycle'));
        const bikeRow = document.getElementById('journey-bike-row');
        if (bikeRow) {
            bikeRow.hidden = false;
            bikeRow.querySelectorAll('.bike-prof').forEach(b => b.classList.toggle('active', b.dataset.bikeProf === this.bikeProficiency));
        }
        this._updateOptionsSummary();
        const destLabel = dir === 'toHome'
            ? (this.homeLabel ? this.homeLabel() : (this._placeShort(home.label || 'Home') || 'Home'))
            : (this._placeShort(this.workPlace.label) || 'Work');
        const input = document.getElementById('destination-input');
        if (input) input.value = destLabel;
        const clearBtn = document.getElementById('destination-clear');
        if (clearBtn) clearBtn.style.display = 'flex';
        this._selectedDestination = null;
        if (dir === 'toHome') {
            this._selectJourneyOrigin({ lat: this.workPlace.lat, lon: this.workPlace.lon, label: this._placeShort(this.workPlace.label) || 'Work' });
            this.planJourney(destLabel, { originPlace: this.workPlace, destPlace: home });
        } else {
            this.selectedOrigin = null;
            this.setJourneyOrigin('home');
            this.planJourney(destLabel, { originPlace: home, destPlace: this.workPlace });
        }
    }

    // ==================== PINNED TRAIN STRIP ====================
    loadPinnedTrain() {
        try { this.pinnedTrain = JSON.parse(localStorage.getItem('pengedash-pinned-train')) || null; }
        catch (e) { this.pinnedTrain = null; }
    }
    savePinnedTrain() {
        try {
            if (this.pinnedTrain) localStorage.setItem('pengedash-pinned-train', JSON.stringify(this.pinnedTrain));
            else localStorage.removeItem('pengedash-pinned-train');
        } catch (e) { /* ignore */ }
    }
    async pinTrain(train) {
        // train: {lat, lon, name, stopId, dest, scheduledTime}
        if (!train || !Number.isFinite(+train.lat) || !Number.isFinite(+train.lon)) return;
        const prior = this.pinnedTrain;
        if (prior?.alertOn && !(await this.unsubscribeTrainAlerts())) return;
        if (this.pinnedTrain !== prior) return;
        this.pinnedTrain = { ...train, live: null, pinnedAt: Date.now() };
        this.savePinnedTrain();
        this.renderPinnedStrip();
        this.updatePinnedTrain();
    }
    async unpinTrain() {
        // Stop server-side push tracking for this train before dropping it.
        if (this.pinnedTrain?.alertOn && !(await this.unsubscribeTrainAlerts())) return;
        this.pinnedTrain = null;
        this.savePinnedTrain();
        this.renderPinnedStrip();
    }
    async updatePinnedTrain() {
        const p = this.pinnedTrain;
        if (!p || !Number.isFinite(+p.lat) || !Number.isFinite(+p.lon)) return;
        try {
            const data = await TransitData.loadRailBoard({ crs: p.crs, lat: p.lat, lon: p.lon }, {
                railBase: CONFIG.DARWIN_API_URL, requireDirect: true
            });
            if (this.pinnedTrain !== p) return;
            const match = p.rid && data.departures.find(d => d.rid === p.rid);
            p.crs = data.station.crs;
            if (match) {
                p.live = {
                    mins: match.mins, platform: match.platform, cancelled: match.cancelled,
                    delayed: match.delayed, reason: match.reason, dest: match.destination || p.dest, stale: false,
                    forecastStatus: match.forecastStatus
                };
            } else if (p.live) {
                p.live.stale = true; // train left the board — keep last known, mark stale
            }
            if (!match) p._directUnavailable = true;
            else p._directUnavailable = false;
            p.lastChecked = Date.now();
            this.renderPinnedStrip();
        } catch (_) {
            if (this.pinnedTrain !== p) return;
            if (p.live) p.live.stale = true;
            p._directUnavailable = true;
            this.renderPinnedStrip();
        }
    }
    // ---- Push alerts for the pinned train (platform change / cancellation) ----
    _vapidToBytes(base64) {
        const pad = '='.repeat((4 - base64.length % 4) % 4);
        const b64 = (base64 + pad).replace(/-/g, '+').replace(/_/g, '/');
        const raw = atob(b64);
        return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
    }

    async toggleTrainAlerts() {
        const p = this.pinnedTrain;
        if (!p) return;
        if (p.alertOn) return this.unsubscribeTrainAlerts();
        return this.subscribeTrainAlerts();
    }

    async subscribeTrainAlerts() {
        const p = this.pinnedTrain;
        if (!p) return;
        if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
            this._toast('Alerts aren’t supported on this device.'); return;
        }
        if (!p.rid || !p.crs) { this._toast('Waiting for live train info — try again in a moment.'); return; }
        try {
            if (p._directUnavailable) { this._toast('Live Darwin train alerts are unavailable.'); return; }
            const meta = await fetch(`${CONFIG.DARWIN_API_URL}/api/push/vapid`, { cache: 'no-store', signal: AbortSignal.timeout(6000) }).then(r => r.json());
            if (!meta || !meta.enabled || !meta.publicKey) { this._toast('Alerts aren’t available yet.'); return; }
            if (this.pinnedTrain !== p) return;
            const perm = await Notification.requestPermission();
            if (perm !== 'granted') { this._toast('Turn on notifications to get platform alerts.'); return; }
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription()
                || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: this._vapidToBytes(meta.publicKey) });
            const res = await fetch(`${CONFIG.DARWIN_API_URL}/api/push/subscribe`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ subscription: sub, rid: p.rid, crs: p.crs }),
                signal: AbortSignal.timeout(6000)
            });
            if (!res.ok) { this._toast('Couldn’t enable alerts.'); return; }
            if (this.pinnedTrain !== p) return;
            p.alertOn = true;
            this.savePinnedTrain(); this.renderPinnedStrip();
            this._toast('You’ll be alerted about the platform for this train.');
        } catch (e) { this._toast('Couldn’t enable alerts.'); }
    }

    async unsubscribeTrainAlerts() {
        const p = this.pinnedTrain;
        try {
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription();
            // Only tell the server to stop tracking; keep the browser subscription so
            // re-enabling (or pinning another train) reuses it.
            const res = sub && await fetch(`${CONFIG.DARWIN_API_URL}/api/push/unsubscribe`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ endpoint: sub.endpoint }),
                signal: AbortSignal.timeout(6000)
            });
            if (res && !res.ok) throw new Error('Alert unsubscribe not confirmed');
        } catch (_) {
            this._toast('Couldn’t turn off the train alert. Try again.');
            return false;
        }
        if (this.pinnedTrain === p && p) { p.alertOn = false; this.savePinnedTrain(); this.renderPinnedStrip(); }
        return true;
    }

    renderPinnedStrip() {
        const el = document.getElementById('pinned-strip');
        if (!el) return;
        const p = this.pinnedTrain;
        if (!p) { el.style.display = 'none'; el.innerHTML = ''; return; }
        const live = p.live || {};
        const dest = live.dest || p.dest || 'Train';
        let status, cls = '';
        if (p._directUnavailable || live.stale) { status = 'Live status unavailable'; cls = 'gone'; }
        else if (live.cancelled) { status = 'Cancelled'; cls = 'cancelled'; }
        else if (live.forecastStatus === 'no_information') { status = 'Scheduled'; }
        else if (live.forecastStatus === 'delayed_no_estimate') { status = 'Delayed · no estimate'; cls = 'warn'; }
        else if (live.mins != null && live.mins <= -2) { status = 'Departed'; cls = 'gone'; }
        else if (live.mins != null) {
            status = (live.mins <= 0 ? 'Due' : `${live.mins} min`) + (live.delayed ? ' · delayed' : '');
            cls = live.delayed ? 'warn' : 'ok';
        } else { status = 'Checking…'; }
        const plat = (!live.stale && live.platform && live.platform !== '-')
            ? `<span class="ps-plat">Plat ${this.escapeHtml(String(live.platform))}</span>` : '';
        const pushOk = ('serviceWorker' in navigator) && ('PushManager' in window);
        const bell = pushOk && (!p._directUnavailable || p.alertOn)
            ? `<button class="ps-bell ${p.alertOn ? 'on' : ''}" id="ps-bell" aria-label="${p.alertOn ? 'Alerts on' : 'Alert me about the platform'}">${this._jIcon('bell', 14)}</button>` : '';
        el.style.display = 'flex';
        el.className = `pinned-strip ${cls}`;
        el.innerHTML = `
            <button class="ps-body" id="ps-open">
                <span class="ps-pin">${this._jIcon('pin', 14)}</span>
                <span class="ps-main">
                    <span class="ps-dest">${this.escapeHtml(dest)}</span>
                    <span class="ps-sub">${this.escapeHtml(p.scheduledTime || '')}${p.name ? ' · ' + this.escapeHtml(this._placeShort(p.name)) : ''}</span>
                </span>
            </button>
            <span class="ps-right">${plat}<span class="ps-status ${cls}">${status}</span></span>
            ${bell}
            <button class="ps-close" id="ps-unpin" aria-label="Unpin train">✕</button>`;
        const open = document.getElementById('ps-open');
        if (open && p.stopId) open.addEventListener('click', () => this.openStopModal(p.stopId, p.name, false));
        const bellBtn = document.getElementById('ps-bell');
        if (bellBtn) bellBtn.addEventListener('click', () => this.toggleTrainAlerts());
        const close = document.getElementById('ps-unpin');
        if (close) close.addEventListener('click', () => this.unpinTrain());
    }

    setupAutoRefresh() {
        setInterval(() => this.fetchLiveNow(), 30 * 1000);
        setInterval(() => this.fetchWeather(), CONFIG.REFRESH_INTERVALS.weather);
        setInterval(() => this.fetchActiveTransit(), CONFIG.REFRESH_INTERVALS.trains);
        setInterval(() => this.fetchLineStatus(), CONFIG.REFRESH_INTERVALS.trains);
        setInterval(() => this.fetchTrafficDisruptions(), CONFIG.REFRESH_INTERVALS.traffic);
        setInterval(() => this.updatePinnedTrain(), CONFIG.REFRESH_INTERVALS.trains);
        this.updatePinnedTrain();
    }

    // ==================== DARWIN KEEP-ALIVE ====================
    // ==================== AIR QUALITY ====================
    async refreshAll() {
        if (this.isRefreshing) return;
        this.isRefreshing = true;
        const status = document.getElementById('status-message');
        if (status) status.textContent = 'Refreshing…';

        try {
            await Promise.all([
                this.fetchWeather(),
                this.fetchActiveTransit(),
                this.fetchLineStatus(),
                this.fetchTrafficDisruptions()
            ]);
            const now = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
            if (status) status.textContent = `Updated ${now}`;
        } catch (error) {
            console.error('Refresh error:', error);
            if (status) status.textContent = 'Some data failed to load';
        } finally {
            this.isRefreshing = false;
        }
    }

    // ==================== WEATHER (Open-Meteo - No API key needed!) ====================
    async fetchWeather() {
        try {
            const { lat, lon } = this.home || CONFIG.LOCATION;
            const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,weather_code&timezone=Europe/London&forecast_hours=12`;
            const response = await fetch(url);
            const data = await response.json();
            this.cacheData('weather', data);
            this.displayWeather(data);
        } catch (error) {
            console.error('Weather fetch error:', error);
            const cachedWeather = this.getCachedData('weather');
            if (cachedWeather) this.displayWeather(cachedWeather);
            else this.displayMockWeather();
        }
    }

    displayWeather(data) {
        if (!data || !data.current) return;
        const current = data.current;
        const temp = Math.round(current.temperature_2m);
        const feelsLike = Math.round(current.apparent_temperature);
        const windSpeed = Math.round(current.wind_speed_10m * 0.621371);
        const currentHour = new Date().getHours();
        const rainChance = data.hourly?.precipitation_probability?.[currentHour] || 0;
        const { icon, condition } = this.getWeatherFromCode(current.weather_code);

        // Store for smart journey insights
        this.currentWeather = { temp, feelsLike, rainChance, condition, windSpeed, icon, hourlyData: data.hourly };

        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        const wKind = current.weather_code === 0 ? 'sun' : (current.weather_code >= 51 ? 'rain' : 'cloud');
        set('temp', `${temp}°`);
        set('weather-condition', condition);
        const wEl = document.getElementById('weather-icon'); if (wEl) wEl.innerHTML = this._jIcon(wKind, 22);
        set('feels-like-row', `Feels ${feelsLike}°`);
        set('rain-row', `Rain ${rainChance}%`);
        const mw = document.getElementById('mini-weather'); if (mw) mw.innerHTML = `${this._jIcon(wKind, 15)} ${temp}°`;
        this.updateClothingAdvice(feelsLike, rainChance, windSpeed);
        this.renderCommuteCard?.();
    }

    displayMockWeather() {
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        set('temp', '12°'); set('weather-condition', 'Partly cloudy');
        const wEl = document.getElementById('weather-icon'); if (wEl) wEl.innerHTML = this._jIcon('cloud', 22);
        set('feels-like-row', 'Feels 10°'); set('rain-row', 'Rain 30%');
        const mw = document.getElementById('mini-weather'); if (mw) mw.innerHTML = `${this._jIcon('cloud', 15)} 12°`;
        this.updateClothingAdvice(10, 30, 8);
    }

    getWeatherFromCode(code) {
        // WMO Weather interpretation codes
        // https://open-meteo.com/en/docs
        if (code === 0) return { icon: '☀️', condition: 'Clear sky' };
        if (code === 1) return { icon: '🌤️', condition: 'Mostly clear' };
        if (code === 2) return { icon: '⛅', condition: 'Partly cloudy' };
        if (code === 3) return { icon: '☁️', condition: 'Overcast' };
        if (code === 45) return { icon: '🌫️', condition: 'Foggy' };
        if (code === 48) return { icon: '🌫️', condition: 'Icy fog' };
        if (code >= 51 && code <= 55) return { icon: '🌦️', condition: 'Drizzle' };
        if (code >= 56 && code <= 57) return { icon: '🌧️', condition: 'Freezing drizzle' };
        if (code >= 61 && code <= 63) return { icon: '🌧️', condition: 'Rain' };
        if (code === 65) return { icon: '🌧️', condition: 'Heavy rain' };
        if (code >= 66 && code <= 67) return { icon: '🌧️', condition: 'Freezing rain' };
        if (code >= 71 && code <= 75) return { icon: '🌨️', condition: 'Snow' };
        if (code === 77) return { icon: '🌨️', condition: 'Snow grains' };
        if (code >= 80 && code <= 82) return { icon: '🌦️', condition: 'Rain showers' };
        if (code >= 85 && code <= 86) return { icon: '🌨️', condition: 'Snow showers' };
        if (code === 95) return { icon: '⛈️', condition: 'Thunderstorm' };
        if (code >= 96) return { icon: '⛈️', condition: 'Thunderstorm with hail' };
        return { icon: '🌤️', condition: 'Fair' };
    }

    updateClothingAdvice(feelsLike, rainChance, windSpeed) {
        const adviceEl = document.getElementById('clothing-advice');
        const iconEl = document.getElementById('clothing-icon');
        const textEl = document.getElementById('clothing-text');

        let icon, text, tempClass;

        if (feelsLike <= 5) {
            // Freezing cold
            icon = '🧥';
            text = 'Parka weather! Layer up, it\'s freezing out there.';
            tempClass = 'cold';
        } else if (feelsLike <= 10) {
            // Cold
            icon = '🧥';
            text = 'Bring a warm coat. Consider gloves too.';
            tempClass = 'cold';
        } else if (feelsLike <= 14) {
            // Cool
            icon = '🧥';
            text = 'Jacket weather. A light coat will do.';
            tempClass = 'mild';
        } else if (feelsLike <= 18) {
            // Mild
            icon = '👔';
            text = 'Nice and mild. Light layers are fine.';
            tempClass = 'mild';
        } else if (feelsLike <= 23) {
            // Warm
            icon = '👕';
            text = 'T-shirt weather! Maybe a light layer for later.';
            tempClass = 'warm';
        } else {
            // Hot
            icon = '🩳';
            text = 'Shorts and t-shirt! Stay cool out there.';
            tempClass = 'hot';
        }

        // Add rain warning
        if (rainChance >= 60) {
            icon = '☔';
            text += ' Grab an umbrella!';
        } else if (rainChance >= 30) {
            text += ' Maybe pack a brolly.';
        }

        // Add wind warning
        if (windSpeed >= 20) {
            text += ' It\'s windy!';
        }

        const cKind = rainChance >= 60 ? 'umbrella' : (feelsLike >= 19 ? 'sun' : 'cloud');
        if (iconEl) iconEl.innerHTML = this._jIcon(cKind, 18);
        if (textEl) textEl.textContent = text;
        if (adviceEl) adviceEl.className = `clothing-advice ${tempClass}`;
    }

    // ==================== SUNRISE/SUNSET ====================
    // ==================== DYNAMIC WEATHER BACKGROUNDS ====================
    // ==================== DARWIN TRAINS (All stations via backend) ====================
    // Parse "HH:MM" clock time into minutes-from-now (handles midnight rollover).
    // Falls back to the provided value if parsing fails.
    // ==================== ANERLEY OVERGROUND (TfL Fallback) ====================
    // ==================== BUSES ====================
    // ==================== LINE STATUS ====================
    async fetchLineStatus() {
        const container = document.getElementById('line-statuses');

        try {
            // Fetch status for relevant lines (location-aware)
            let url = 'https://api.tfl.gov.uk/Line/Mode/tube,dlr,overground,elizabeth-line,tram,national-rail/Status';

            if (CONFIG.TFL_APP_KEY) {
                url += `?app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}`;
            }

            const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
            if (!response.ok) throw new Error('Line status unavailable');
            const data = await response.json();
            if (!Array.isArray(data) || !data.length) throw new Error('No line statuses returned');
            this._networkStatusSource = 'live'; this._networkStatusAt = Date.now();

            // Cache line status
            this.cacheData('lines', data);

            this.displayLineStatus(data);
            this.checkServiceAlerts(data);
            document.getElementById('lines-updated').textContent = this.getTimeAgo(new Date());
        } catch (error) {
            console.error('Line status fetch error:', error);
            this._networkStatusSource = 'cached';
            // Try cached data first
            const cachedLines = this.getCachedData('lines');
            if (cachedLines) {
                this.displayLineStatus(cachedLines);
                this.checkServiceAlerts(cachedLines);
                document.getElementById('lines-updated').textContent = 'Cached';
            } else {
                container.innerHTML = '<div class="no-data">Unable to load line status</div>';
            }
        }
    }

    getRelevantLineIds() {
        const base = ['jubilee', 'northern', 'victoria', 'elizabeth',
            'southern', 'southeastern', 'thameslink', 'tram', ...OVERGROUND_LINES];
        const nearby = [];
        (this.nearbyStations || []).forEach(s =>
            (s.lines || []).forEach(l => { if (l.id) nearby.push(l.id); }));
        return [...new Set([...base, ...nearby])];
    }

    // TfL's statusSeverityDescription strings are its own operational jargon — a
    // commuter can't tell from "Special Service" alone whether their train runs.
    // Supplement (never rewrite) the raw text with a short plain-English gloss.
    _statusGloss(statusText) {
        const GLOSS = {
            'special service': 'a revised, non-standard timetable is running',
            'part suspended': 'part of this line has no service',
            'suspended': 'no service on this line right now',
            'part closure': 'part of the line is closed',
            'planned closure': 'a planned engineering closure',
            'reduced service': 'fewer trains than usual',
            'bus service': 'a bus replaces trains for part of this line',
            'diverted': 'services are taking a different route',
            'not running': 'no service on this line',
            'exit only': 'trains stop but do not pick up passengers here',
            'change of frequency': 'trains are running less often than usual',
            'severe delays': 'long delays across the line',
            'minor delays': 'some delays — services are still running',
            'no step free access': 'step-free access is unavailable',
            'issues reported': 'problems reported, extent unclear'
        };
        return GLOSS[String(statusText || '').toLowerCase().trim()] || null;
    }

    // SE20 is served directly by Windrush (Anerley/Penge West Overground), Southern,
    // Thameslink, Southeastern and Tram — pin those first (in that order) so they
    // aren't buried in an alphabetical list of lines from across London, then the
    // rest alphabetically by display name.
    _sortLinesForSE20(lines) {
        const PRIORITY = ['windrush', 'southern', 'thameslink', 'southeastern', 'tram'];
        const nameOf = (line) => (LINE_META[line.id] && LINE_META[line.id].name) || line.name || '';
        return [...lines].sort((a, b) => {
            const pa = PRIORITY.indexOf(a.id), pb = PRIORITY.indexOf(b.id);
            if (pa !== -1 || pb !== -1) {
                if (pa === -1) return 1;
                if (pb === -1) return -1;
                return pa - pb;
            }
            return nameOf(a).localeCompare(nameOf(b));
        });
    }

    displayLineStatus(lines) {
        lines = this._sortLinesForSE20((Array.isArray(lines) ? lines : []).filter(l => /^[a-z0-9-]{1,80}$/.test(l?.id || '') && typeof l.name === 'string'));
        this._networkLines = lines;

        // Store line status data for smart journey insights (string map, used elsewhere)
        this.lineStatusData = {};
        // Store full details for the tappable alert modal
        this.lineDetails = {};
        lines.forEach(line => {
            const summary = JourneyNetworkMap.statusSummary(line);
            const ls = summary.statuses.find(s => s.statusSeverityDescription === summary.text);
            const status = summary.text;
            this.lineStatusData[line.id] = status;
            if (line.name) this.lineStatusData[line.name.toLowerCase()] = status;
            this.lineDetails[line.id] = {
                name: (LINE_META[line.id] && LINE_META[line.id].name) || line.name,
                status,
                reason: (ls && ls.reason) || '',
                disruption: (ls && ls.disruption && ls.disruption.description) || '',
                raw: line, mode: JourneyNetworkMap.lineMode(line)
            };
        });

        this._renderNetworkLines();
        this._openPendingWidgetLine();
    }

    async openLineDetail(lineId) {
        const d = (this.lineDetails || {})[lineId];
        if (!d) return;
        // TfL's own reason/disruption text wins when it gave one; otherwise fall
        // back to our plain-English gloss of its status category rather than a
        // dead-end "no detail" message for opaque wording like "Special Service".
        const detail = d.reason || d.disruption || this._statusGloss(d.status) ||
            (d.status === 'Good Service' ? 'Good service on the whole line.' : 'No further detail provided by TfL.');
        this.showScreen('line', { state: { lineId } });
        const revision = this._lineRevision = (this._lineRevision || 0) + 1;
        const target = document.getElementById('line-detail-content');
        const state = JourneyNetworkMap.statusSummary(d.raw);
        const saved = (this._favLineIds || []).includes(lineId);
        target.innerHTML = `<div class="network-detail-head"><div><p>${this.escapeHtml(JourneyNetworkMap.modes[d.mode] || 'Service')}</p><h2>${this.escapeHtml(d.name)}</h2></div><button id="line-star" class="network-star" aria-pressed="${saved}" aria-label="${saved ? 'Unsave' : 'Save'} ${this.escapeAttr(d.name)}">${saved ? '★' : '☆'}</button></div>
            <div class="network-detail-actions"><button id="line-view-map">View on map</button><button id="line-plan">Plan using this mode</button></div>
            <section class="network-status-card"><p>Line status · ${this._networkStatusSource === 'live' ? `TfL check at ${this._departureClock(new Date(this._networkStatusAt).toISOString())} London time` : 'cached, not a fresh check'}</p><span class="network-status ${state.tone}">${this.escapeHtml(d.status)}</span><p>${this.escapeHtml(detail)}</p>
            ${state.statuses.filter(s => s.statusSeverityDescription !== state.text).map(s => `<p>${this.escapeHtml(s.statusSeverityDescription || 'Additional status')}: ${this.escapeHtml(s.reason || s.disruption?.description || 'No further detail provided.')}</p>`).join('')}
            <p class="map-source">Check the exact service before travelling. No unreported end time or affected segment is assumed.</p></section>
            <section class="network-status-card"><h3>Departures by station</h3><p>Choose a served station for its current board.</p><label for="line-station-select">Station</label><select id="line-station-select" disabled><option>Loading stations...</option></select></section>
            <section class="network-status-card"><h3>Stations served</h3><p class="map-source">Alphabetical list, not stop order or a claim of a direct connection.</p><label for="line-station-query">Filter stations</label><input type="search" id="line-station-query" placeholder="Station name" maxlength="100"><div id="line-station-list"><p>Loading TfL station directory...</p></div></section>`;
        document.getElementById('line-star').onclick = () => {
            this._toggleLineFavourite(lineId);
            const active = this._favLineIds.includes(lineId), button = document.getElementById('line-star');
            button.textContent = active ? '★' : '☆'; button.setAttribute('aria-pressed', String(active)); button.setAttribute('aria-label', `${active ? 'Unsave' : 'Save'} ${d.name}`);
        };
        document.getElementById('line-view-map').onclick = () => {
            if (d.mode === 'tube') {
                this.showScreen('tube'); this._quickTubeMapReady?.then(map => map?.focusLine?.(lineId)); return;
            }
            this.networkMode = d.mode;
            document.querySelectorAll('[data-network-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.networkMode === d.mode)));
            this._networkLineFocus = lineId; this.showScreen('lines'); document.getElementById('network-map-tab').click(); this._applyNetworkMapFilter();
        };
        document.getElementById('line-plan').onclick = () => {
            this._invalidateJourneySearch(); this._hasSearched = false;
            this.journeyModes = d.mode;
            document.querySelectorAll('#journey-mode-row .pill').forEach(p => p.classList.toggle('active', p.dataset.mode === d.mode));
            this._updateOptionsSummary();
            this.showScreen('plan');
            this._toast?.('Choose a destination. The mode filter does not guarantee a particular operator.');
        };
        try {
            const data = await this._networkJson(`Line/${encodeURIComponent(lineId)}/StopPoints`);
            if (revision !== this._lineRevision || this.currentScreen !== 'line') return;
            if (!Array.isArray(data)) throw new Error('Station directory unavailable.');
            const stations = data.map(JourneyNetworkMap.networkStationReference).filter(Boolean).slice(0, 500).sort((a, b) => a.name.localeCompare(b.name));
            this._stationHubRefs = this._stationHubRefs || new Map(); stations.forEach(s => this._stationHubRefs.set(s.id, s));
            const select = document.getElementById('line-station-select');
            select.innerHTML = '<option value="">Choose a station</option>' + stations.map((s, i) => `<option value="${i}">${this.escapeHtml(s.name)}</option>`).join('');
            select.disabled = !stations.length; select.onchange = () => { if (select.value !== '') this.openStationHub(stations[+select.value]); };
            const render = () => {
                const query = document.getElementById('line-station-query').value.trim().toLowerCase();
                const matches = stations.filter(s => s.name.toLowerCase().includes(query));
                const list = document.getElementById('line-station-list');
                list.innerHTML = `<p class="map-source">${matches.length} stations${matches.length > 30 ? ' · first 30 shown; filter to narrow the list' : ''}</p>` + matches.slice(0, 30).map(s => `<button class="network-station-row" data-station-id="${this.escapeAttr(s.id)}"><b>${this.escapeHtml(s.name)}</b><span>${s.modes.filter(m => m !== 'bus').map(m => JourneyNetworkMap.modes[m]).join(' / ')} ›</span></button>`).join('');
                list.querySelectorAll('[data-station-id]').forEach(b => b.addEventListener('click', () => this.openStationHub(this._stationHubRefs.get(b.dataset.stationId))));
            };
            document.getElementById('line-station-query').oninput = render; render();
        } catch (error) {
            if (revision !== this._lineRevision || this.currentScreen !== 'line') return;
            document.getElementById('line-station-list').textContent = 'Station directory unavailable. Try another service or refresh Lines.';
            document.getElementById('line-station-select').innerHTML = '<option>Station directory unavailable</option>';
        }
    }

    checkServiceAlerts(lines) {
        lines = this._sortLinesForSE20(lines);
        // Lines with issues (not "Good Service")
        const issues = lines.filter(line => {
            return ['bad', 'warn'].includes(JourneyNetworkMap.statusSummary(line).tone);
        });
        this._alertIssues = issues.map(line => {
            const summary = JourneyNetworkMap.statusSummary(line);
            const ls = summary.statuses.find(s => s.statusSeverityDescription === summary.text) || {};
            return {
                name: (LINE_META[line.id] && LINE_META[line.id].name) || line.name,
                status: ls.statusSeverityDescription,
                reason: ls.reason || '',
                disruption: (ls.disruption && ls.disruption.description) || ''
            };
        });
        // Bell indicator
        const dot = document.getElementById('bell-dot');
        if (dot) dot.style.display = issues.length > 0 ? 'block' : 'none';
        this.renderAlerts();
    }

    renderAlerts() {
        const list = document.getElementById('alerts-list');
        if (!list) return;
        const issues = this._alertIssues || [];
        const upd = document.getElementById('alerts-updated');
        if (upd) upd.textContent = this.getTimeAgo(new Date());
        if (issues.length === 0) {
            const unknown = (this._networkLines || []).some(line => JourneyNetworkMap.statusSummary(line).tone === 'unknown');
            list.innerHTML = `<div class="all-good">${unknown ? 'Some service statuses are unknown. Check the exact service before travelling.' : this._networkStatusSource === 'live' && (this._networkLines || []).length ? 'No disruption reported in the returned line statuses. Check your exact service before travelling.' : 'No fresh status check is available. Refresh before travelling.'}</div>`;
            return;
        }
        list.innerHTML = issues.map(i => {
            const detail = i.reason || i.disruption || 'No further detail provided by TfL.';
            const bad = /suspend|severe|closed|part/i.test(i.status);
            return `
                <div class="alert-card ${bad ? 'bad' : ''}">
                    <div class="alert-card-line">${this.escapeHtml(i.name)}</div>
                    <div class="alert-card-status">${this.escapeHtml(i.status)}</div>
                    <div class="alert-card-reason">${this._linkifyAlert(detail)}</div>
                </div>`;
        }).join('');
    }

    // Operators sometimes publish nothing but a URL as the reason; show it as a
    // tappable "Details" link instead of a raw address.
    _linkifyAlert(text) {
        const parts = String(text).split(/(https?:\/\/[^\s]+)/g);
        const html = parts.map(part => /^https?:\/\//.test(part)
            ? `<a class="alert-link" href="${this.escapeAttr(part)}" target="_blank" rel="noopener">Details on ${this.escapeHtml(new URL(part).hostname.replace(/^www\./, ''))} ›</a>`
            : this.escapeHtml(part)).join('');
        return html.trim() || this.escapeHtml(text);
    }

    // ==================== TRAFFIC DISRUPTIONS ====================
    async fetchTrafficDisruptions() {
        const container = document.getElementById('traffic-disruptions');
        const updateTime = document.getElementById('traffic-updated');

        if (!container) return; // Card not in DOM yet

        try {
            let url = 'https://api.tfl.gov.uk/Road/all/Disruption';
            if (CONFIG.TFL_APP_KEY) {
                url += `?app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}`;
            }

            const response = await fetch(url);
            const data = await response.json();

            // Filter to SE20 area (approximately 3km radius)
            const localDisruptions = this.filterLocalDisruptions(data);
            this.displayTrafficDisruptions(localDisruptions);
            if (updateTime) updateTime.textContent = this.getTimeAgo(new Date());
        } catch (error) {
            console.error('Traffic disruption fetch error:', error);
            if (container) container.innerHTML = '<div class="no-data">Unable to load traffic</div>';
        }
    }

    filterLocalDisruptions(disruptions) {
        const { lat: homeLat, lon: homeLon } = this.home || CONFIG.LOCATION;
        const radiusKm = 3;

        return disruptions.filter(d => {
            // Check if point coordinates exist
            if (d.point) {
                const coords = d.point.split(',').map(Number);
                if (coords.length === 2) {
                    const [lon, lat] = coords; // TfL returns [lon, lat]
                    if (!isNaN(lat) && !isNaN(lon)) {
                        const distance = this.calculateDistance(homeLat, homeLon, lat, lon);
                        return distance <= radiusKm;
                    }
                }
            }

            // Fallback: check if location mentions SE20 area
            const location = (d.location || '').toLowerCase();
            return location.includes('penge') ||
                   location.includes('crystal palace') ||
                   location.includes('anerley') ||
                   location.includes('beckenham') ||
                   location.includes('sydenham') ||
                   location.includes('se20') ||
                   location.includes('se26') ||
                   location.includes('se19');
        }).slice(0, 5);
    }

    calculateDistance(lat1, lon1, lat2, lon2) {
        // Haversine formula
        const R = 6371;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLon/2) * Math.sin(dLon/2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
        return R * c;
    }

    displayTrafficDisruptions(disruptions) {
        const container = document.getElementById('traffic-disruptions');
        if (!container) return;

        if (!disruptions || disruptions.length === 0) {
            container.innerHTML = `
                <div class="traffic-clear">
                    <span class="traffic-icon">${this._jIcon('route', 15)}</span>
                    <span>No major disruptions nearby</span>
                </div>
            `;
            return;
        }

        container.innerHTML = disruptions.map(d => {
            const severityClass = this.getSeverityClass(d.severity);
            const icon = this.getDisruptionIcon(d.category);
            const desc = d.comments || d.currentUpdate || 'No details';
            const shortDesc = desc.length > 80 ? desc.substring(0, 80) + '...' : desc;

            return `
                <div class="traffic-disruption ${severityClass}">
                    <div class="disruption-header">
                        <span class="disruption-icon">${icon}</span>
                        <span class="disruption-severity ${severityClass}">${this.escapeHtml(d.severity || 'Info')}</span>
                    </div>
                    <div class="disruption-location">${this.escapeHtml(d.location || 'Unknown')}</div>
                    <div class="disruption-desc">${this.escapeHtml(shortDesc)}</div>
                </div>
            `;
        }).join('');
    }

    getSeverityClass(severity) {
        if (!severity) return 'unknown';
        const s = severity.toLowerCase();
        if (s.includes('severe') || s.includes('serious')) return 'severe';
        if (s.includes('moderate')) return 'moderate';
        return 'minimal';
    }

    getDisruptionIcon(category) {
        return this._jIcon('alert', 14);
    }

    // ==================== JOURNEY PLANNER (CityMapper-style) ====================
    setupJourneyPlanner() {
        this.defaultDestinations = ['Victoria', 'London Bridge', 'Croydon', 'Bromley South', 'Canary Wharf', 'Anerley'];
        // Default origin is the user's current location; only an explicit toggle
        // (setJourneyOrigin) persists a choice, so absence of a stored value means 'here'.
        let storedOrigin = null;
        try { storedOrigin = localStorage.getItem('pengedash-journey-origin'); } catch (e) { /* ignore */ }
        this.journeyOrigin = storedOrigin === 'home' ? 'home' : 'here';
        this.journeyTimeOffset = 0;
        this.journeyModes = null;      // null = all modes
        this.journeyPref = '';         // '' | leastwalking | leastinterchange
        this.journeyStepFree = false;
        // Duration CONSTRAINT ("get me there in N mins" — journey takes <= N mins).
        // Distinct from journeyTimeOffset (a departure offset). Purely a client-side
        // filter/annotation over results already fetched — changing it must NOT
        // trigger a replan/refetch (see the duration pill handler below).
        this.journeyMaxDuration = 0;   // 0 = no constraint ("Any length")
        try { this.journeyStepFree = localStorage.getItem('pengedash-stepfree') === '1'; } catch (e) { /* ignore */ }
        this.currentLocation = null;
        this._currentLocationAt = 0;
        this.fetchingLocation = false;
        this._geoUnavailable = false;
        this._hasSearched = false;

        this.loadDestinations();
        this.renderDestinationChips();
        this.loadFavouriteJourneys();
        this.renderFavouriteJourneys();

        this.setupOriginPicker();
        const fromBtn = document.getElementById('from-text');
        if (this.journeyOrigin === 'here') {
            if (fromBtn) fromBtn.textContent = 'Phone location';
            navigator.permissions?.query({ name: 'geolocation' })?.then(permission => {
                if (permission.state === 'granted' && this.journeyOrigin === 'here' && new URLSearchParams(window.location.search).get('widget') !== '1') this.getCurrentLocation();
            }).catch(() => {});
        }

        // Search + clear
        const input = document.getElementById('destination-input');
        const goBtn = document.getElementById('journey-search-btn');
        const clearBtn = document.getElementById('destination-clear');
        goBtn.addEventListener('click', () => {
            if (this.journeyOrigin === 'search' && !this.selectedOrigin) {
                this._toggleOriginPicker(true);
                const originInput = document.getElementById('origin-query');
                const originQuery = originInput?.value.trim() || '';
                const candidates = document.getElementById('origin-candidates');
                if (originQuery && (!candidates || !candidates.querySelector('[data-origin-choice]'))) {
                    this.searchJourneyOrigins();
                } else if (!originQuery) {
                    this._originStatus('Enter a station or postcode, then choose it from the results.');
                    originInput?.focus();
                } else {
                    this._originStatus('Tap a starting point below before finding routes.');
                    candidates.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
                }
                this._toast && this._toast('Choose your starting point first');
                return;
            }
            const dest = input.value.trim();
            if (dest) this.planJourney(dest);
            else { input.focus(); this._toast && this._toast('Type where you’re going'); }
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                if (e.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                this.hideAutocomplete();
                goBtn.click();
            }
        });
        input.addEventListener('input', () => {
            this._selectedDestination = null;
            this._invalidateJourneySearch();
            clearBtn.style.display = input.value ? 'flex' : 'none';
        });
        clearBtn.addEventListener('click', () => {
            input.value = ''; clearBtn.style.display = 'none';
            this._selectedDestination = null;
            this._invalidateJourneySearch();
            this.hideAutocomplete(); input.focus();
        });

        this.setupAutocomplete();

        // Preference pills (Fastest / Least walking / Fewest changes / Step-free toggle)
        document.querySelectorAll('#journey-pref-row .pill').forEach(pill => {
            pill.addEventListener('click', () => {
                if (pill.dataset.stepfree) {
                    this.journeyStepFree = !this.journeyStepFree;
                    pill.classList.toggle('active', this.journeyStepFree);
                    try { localStorage.setItem('pengedash-stepfree', this.journeyStepFree ? '1' : '0'); } catch (e) { /* ignore */ }
                } else {
                    document.querySelectorAll('#journey-pref-row .pill:not([data-stepfree])').forEach(p => p.classList.remove('active'));
                    pill.classList.add('active');
                    this.journeyPref = pill.dataset.pref || '';
                }
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });
        // Reflect the persisted step-free preference in the pill on load.
        if (this.journeyStepFree) document.querySelector('#journey-pref-row .pill[data-stepfree]')?.classList.add('active');

        // Mode pills
        const bikeRow = document.getElementById('journey-bike-row');
        document.querySelectorAll('#journey-mode-row .pill').forEach(pill => {
            pill.addEventListener('click', () => {
                document.querySelectorAll('#journey-mode-row .pill').forEach(p => p.classList.remove('active'));
                pill.classList.add('active');
                this.journeyModes = pill.dataset.mode === 'all' ? null : pill.dataset.mode;
                if (bikeRow) bikeRow.hidden = this.journeyModes !== 'cycle';
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });
        // Bike pace/comfort pills (Quietest / Balanced / Cargo-Direct)
        document.querySelectorAll('#journey-bike-row .bike-prof').forEach(pill => {
            pill.classList.toggle('active', pill.dataset.bikeProf === (this.bikeProficiency || 'Moderate'));
            pill.addEventListener('click', () => {
                document.querySelectorAll('#journey-bike-row .bike-prof').forEach(p => p.classList.remove('active'));
                pill.classList.add('active');
                this.bikeProficiency = pill.dataset.bikeProf || 'Moderate';
                try { localStorage.setItem('pengedash-bike-prof', this.bikeProficiency); } catch (_) {}
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });

        // Time pills + Quick Time Bar + Visual Timeline Scrubber
        this.journeyCustomTime = '';
        this.journeyDayOffset = null;
        this.journeyCustomDate = '';
        this.journeyTimeIs = 'Departing';
        const customTimeInput = document.getElementById('journey-custom-time');
        const customTimeClear = document.getElementById('journey-custom-time-clear');
        const departModeBtn = document.getElementById('journey-time-mode-depart');
        const arriveModeBtn = document.getElementById('journey-time-mode-arrive');
        const scrubberToggle = document.getElementById('qt-scrubber-toggle');
        const scrubberPanel = document.getElementById('time-scrubber-panel');
        const tsDateInput = document.getElementById('ts-date-input');
        const tsExactTime = document.getElementById('ts-exact-time');
        const tsTrack = document.getElementById('ts-track');
        const tsFareBadge = document.getElementById('ts-fare-badge');

        const londonParts = (ms) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));

        const defaultCustomTime = () => {
            const target = new Date(Math.ceil((Date.now() + 30 * 60000) / 900000) * 900000);
            const parts = londonParts(target.getTime());
            return `${parts.hour}:${parts.minute}`;
        };

        const parseMins = (hhmm) => {
            const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim());
            return m ? (Number(m[1]) * 60 + Number(m[2])) : 480;
        };
        const formatMins = (total) => {
            const wrapped = ((total % 1440) + 1440) % 1440;
            return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
        };

        const renderTimelineScrubber = () => {
            if (!tsTrack) return;
            const activeTime = this.journeyCustomTime || defaultCustomTime();
            const baseMins = Math.round(parseMins(activeTime) / 15) * 15;
            const stops = [-30, -15, 0, 15, 30].map(delta => {
                const label = formatMins(baseMins + delta);
                const isCenter = delta === 0;
                return `<button type="button" class="ts-stop${isCenter ? ' active' : ''}" data-ts-stop="${label}" aria-pressed="${isCenter}">
                    <span class="ts-stop-label">${label}</span>
                    <span class="ts-stop-dot" aria-hidden="true"></span>
                </button>`;
            }).join('');
            tsTrack.innerHTML = `<div class="ts-rail" aria-hidden="true"></div>${stops}`;
            tsTrack.querySelectorAll('[data-ts-stop]').forEach(btn => {
                btn.addEventListener('click', () => {
                    this.journeyCustomTime = btn.dataset.tsStop;
                    if (this.journeyDayOffset === null && !this.journeyCustomDate) this.journeyDayOffset = 0;
                    syncTimeModeUi();
                    this._updateOptionsSummary();
                    this._replanIfActive();
                });
            });
            if (tsExactTime) tsExactTime.value = activeTime;
            if (tsFareBadge && typeof this._londonFareWindow === 'function') {
                const clock = JourneyGuidance.journeyTargetClock(Date.now(), {
                    mode: this.journeyTimeIs, time: activeTime,
                    dayOffset: this.journeyDayOffset, date: this.journeyCustomDate
                });
                const previewDate = new Date(`${clock.date.slice(0, 4)}-${clock.date.slice(4, 6)}-${clock.date.slice(6, 8)}T${clock.time.slice(0, 2)}:${clock.time.slice(2, 4)}:00`);
                const fw = this._londonFareWindow(previewDate);
                tsFareBadge.className = `ts-fare-badge ${fw.isPeak ? 'peak' : 'offpeak'}`;
                tsFareBadge.textContent = fw.isPeak ? 'Peak contactless window' : 'Off-peak contactless fare';
            }
        };

        const syncTimeModeUi = () => {
            const arriving = this.journeyTimeIs === 'Arriving';
            departModeBtn?.classList.toggle('active', !arriving);
            departModeBtn?.setAttribute('aria-pressed', String(!arriving));
            arriveModeBtn?.classList.toggle('active', arriving);
            arriveModeBtn?.setAttribute('aria-pressed', String(arriving));
            if (customTimeClear) customTimeClear.hidden = !this.journeyCustomTime;
            if (customTimeInput) customTimeInput.value = this.journeyCustomTime || '';
            // Sync #journey-time-row pills
            document.querySelectorAll('#journey-time-row .pill').forEach(p => {
                p.classList.toggle('active', !this.journeyCustomTime && parseInt(p.dataset.offset, 10) === this.journeyTimeOffset);
            });
            // Sync #quick-time-bar pills
            document.querySelectorAll('#quick-time-bar .qt-pill[data-qt-offset]').forEach(p => {
                p.classList.toggle('active', !this.journeyCustomTime && parseInt(p.dataset.qtOffset, 10) === this.journeyTimeOffset);
            });
            document.querySelectorAll('#quick-time-bar .qt-pill[data-qt-time]').forEach(p => {
                const match = this.journeyCustomTime === p.dataset.qtTime
                    && this.journeyDayOffset === parseInt(p.dataset.qtDay, 10)
                    && !this.journeyCustomDate && !arriving;
                p.classList.toggle('active', match);
            });
            if (scrubberToggle) {
                const hasCustom = !!this.journeyCustomTime && !document.querySelector('#quick-time-bar .qt-pill[data-qt-time].active');
                scrubberToggle.classList.toggle('active', hasCustom || (scrubberPanel && !scrubberPanel.hidden));
                scrubberToggle.textContent = hasCustom ? this._formatShortTimeLabel() : 'Pick time';
            }
            // Sync day & mode buttons inside scrubber
            document.querySelectorAll('[data-ts-day]').forEach(b => {
                const d = parseInt(b.dataset.tsDay, 10);
                b.classList.toggle('active', !this.journeyCustomDate && (this.journeyDayOffset ?? 0) === d);
            });
            document.querySelectorAll('[data-ts-mode]').forEach(b => {
                b.classList.toggle('active', b.dataset.tsMode === this.journeyTimeIs);
            });
            if (tsDateInput) {
                if (this.journeyCustomDate) {
                    tsDateInput.value = this.journeyCustomDate;
                } else {
                    const baseMs = Date.now() + ((this.journeyDayOffset ?? 0) * 86400000);
                    const lp = londonParts(baseMs);
                    tsDateInput.value = `${lp.year}-${lp.month}-${lp.day}`;
                }
            }
            renderTimelineScrubber();
        };

        document.querySelectorAll('#journey-time-row .pill').forEach(pill => {
            pill.addEventListener('click', () => {
                this.journeyTimeOffset = parseInt(pill.dataset.offset, 10);
                this.journeyCustomTime = '';
                this.journeyDayOffset = null;
                this.journeyCustomDate = '';
                this.journeyTimeIs = 'Departing';
                syncTimeModeUi();
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });

        // Quick Time Bar 1-tap presets
        document.querySelectorAll('#quick-time-bar .qt-pill[data-qt-offset]').forEach(pill => {
            pill.addEventListener('click', () => {
                this.journeyTimeOffset = parseInt(pill.dataset.qtOffset, 10);
                this.journeyCustomTime = '';
                this.journeyDayOffset = null;
                this.journeyCustomDate = '';
                this.journeyTimeIs = 'Departing';
                if (scrubberPanel) { scrubberPanel.hidden = true; scrubberToggle?.setAttribute('aria-expanded', 'false'); }
                syncTimeModeUi();
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });
        document.querySelectorAll('#quick-time-bar .qt-pill[data-qt-time]').forEach(pill => {
            pill.addEventListener('click', () => {
                this.journeyTimeOffset = 0;
                this.journeyCustomTime = pill.dataset.qtTime;
                this.journeyDayOffset = parseInt(pill.dataset.qtDay, 10);
                this.journeyCustomDate = '';
                this.journeyTimeIs = 'Departing';
                syncTimeModeUi();
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });
        scrubberToggle?.addEventListener('click', () => {
            if (!scrubberPanel) return;
            const willOpen = scrubberPanel.hidden;
            scrubberPanel.hidden = !willOpen;
            scrubberToggle.setAttribute('aria-expanded', String(willOpen));
            if (willOpen && !this.journeyCustomTime) {
                this.journeyCustomTime = defaultCustomTime();
                this.journeyDayOffset = 0;
            }
            syncTimeModeUi();
            this._updateOptionsSummary();
        });
        document.querySelectorAll('[data-ts-day]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.journeyDayOffset = parseInt(btn.dataset.tsDay, 10);
                this.journeyCustomDate = '';
                if (!this.journeyCustomTime) this.journeyCustomTime = this.journeyDayOffset === 1 ? '08:00' : defaultCustomTime();
                syncTimeModeUi();
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });
        tsDateInput?.addEventListener('change', () => {
            const dVal = (tsDateInput.value || '').trim();
            if (/^\d{4}-\d{2}-\d{2}$/.test(dVal)) {
                this.journeyCustomDate = dVal;
                this.journeyDayOffset = null;
                if (!this.journeyCustomTime) this.journeyCustomTime = '08:30';
            } else {
                this.journeyCustomDate = '';
                this.journeyDayOffset = 0;
            }
            syncTimeModeUi();
            this._updateOptionsSummary();
            this._replanIfActive();
        });
        document.querySelectorAll('[data-ts-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.journeyTimeIs = btn.dataset.tsMode === 'Arriving' ? 'Arriving' : 'Departing';
                if (!this.journeyCustomTime) this.journeyCustomTime = defaultCustomTime();
                syncTimeModeUi();
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });
        const stepScrubber = (deltaMins) => {
            const cur = parseMins(this.journeyCustomTime || defaultCustomTime());
            const next = cur + deltaMins;
            if (next >= 1440) this.journeyDayOffset = (this.journeyDayOffset ?? 0) + 1;
            else if (next < 0 && (this.journeyDayOffset ?? 0) > 0) this.journeyDayOffset -= 1;
            this.journeyCustomTime = formatMins(next);
            if (this.journeyDayOffset === null && !this.journeyCustomDate) this.journeyDayOffset = 0;
            syncTimeModeUi();
            this._updateOptionsSummary();
            this._replanIfActive();
        };
        document.getElementById('ts-step-prev')?.addEventListener('click', () => stepScrubber(-15));
        document.getElementById('ts-step-next')?.addEventListener('click', () => stepScrubber(15));
        document.querySelectorAll('[data-ts-preset]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.journeyCustomTime = btn.dataset.tsPreset;
                if (this.journeyDayOffset === null && !this.journeyCustomDate) this.journeyDayOffset = 0;
                syncTimeModeUi();
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        });
        tsExactTime?.addEventListener('change', () => {
            const val = (tsExactTime.value || '').trim();
            if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(val)) {
                this.journeyCustomTime = val;
                if (this.journeyDayOffset === null && !this.journeyCustomDate) this.journeyDayOffset = 0;
                syncTimeModeUi();
                this._updateOptionsSummary();
                this._replanIfActive();
            }
        });

        for (const modeBtn of [departModeBtn, arriveModeBtn]) {
            modeBtn?.addEventListener('click', () => {
                this.journeyTimeIs = modeBtn.dataset.timeIs === 'Arriving' ? 'Arriving' : 'Departing';
                if (!this.journeyCustomTime && customTimeInput) {
                    const fallback = defaultCustomTime();
                    customTimeInput.value = fallback;
                    this.journeyCustomTime = fallback;
                    this.journeyDayOffset = 0;
                }
                syncTimeModeUi();
                this._updateOptionsSummary();
                this._replanIfActive();
            });
        }

        customTimeInput?.addEventListener('change', () => {
            const val = (customTimeInput.value || '').trim();
            if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(val)) {
                this.journeyCustomTime = val;
                if (this.journeyDayOffset === null && !this.journeyCustomDate) this.journeyDayOffset = 0;
            } else {
                this.journeyCustomTime = '';
                this.journeyDayOffset = null;
                this.journeyCustomDate = '';
                this.journeyTimeIs = 'Departing';
                this.journeyTimeOffset = 0;
            }
            syncTimeModeUi();
            this._updateOptionsSummary();
            this._replanIfActive();
        });

        customTimeClear?.addEventListener('click', () => {
            document.querySelector('#journey-time-row .pill[data-offset="0"]')?.click();
        });

        // Boarding buffer toggle (0 / 2 / 5 min) for Nearby walk-aware catchability
        const bufBtn = document.getElementById('buffer-toggle-btn');
        const syncBufBtn = () => { if (bufBtn) bufBtn.textContent = `${this._boardingBuffer()} min`; };
        syncBufBtn();
        bufBtn?.addEventListener('click', () => {
            const seq = [0, 2, 5];
            const next = seq[(seq.indexOf(this._boardingBuffer()) + 1) % seq.length];
            try { localStorage.setItem('pengedash-board-buffer', String(next)); } catch (e) { /* ignore */ }
            syncBufBtn();
            this.renderNearbyNow?.();
            this.renderBusesScreen?.();
        });

        // Saved segmented tabs (All / Places / Routes / Recent) + Clear history
        document.querySelectorAll('#saved-seg-tabs [data-saved-tab]').forEach(tab => {
            tab.addEventListener('click', () => {
                const chosen = tab.dataset.savedTab;
                document.querySelectorAll('#saved-seg-tabs [data-saved-tab]').forEach(t => t.setAttribute('aria-selected', String(t === tab)));
                document.querySelectorAll('.ed-saved-section[data-saved-group]').forEach(sec => {
                    sec.hidden = chosen !== 'all' && sec.dataset.savedGroup !== chosen;
                });
            });
        });
        document.getElementById('clear-recents-btn')?.addEventListener('click', () => {
            this.favouriteJourneys = [];
            try { localStorage.setItem('pengedash-favorite-journeys', '[]'); } catch (e) { /* ignore */ }
            this.renderFavouriteJourneys();
            this.renderRecents();
            this._toast && this._toast('Recent history cleared');
        });

        // Theme toggle (Editorial Cream default vs Night Dark)
        const themeBtn = document.getElementById('theme-toggle-btn');
        themeBtn?.addEventListener('click', () => {
            const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
            const next = cur === 'dark' ? 'light' : 'dark';
            try { localStorage.setItem('pengedash-theme-pref', next); } catch (e) { /* ignore */ }
            this.updateTheme();
        });

        // Background ambient animation toggle (On / Paused — consistent state label, WCAG 2.2.2)
        const motionBtn = document.getElementById('motion-toggle-btn');
        const applyMotionPref = (paused) => {
            document.body?.classList?.toggle('motion-paused', paused);
            if (motionBtn) motionBtn.textContent = paused ? 'Paused' : 'On';
        };
        try {
            applyMotionPref(localStorage.getItem('pengedash-bg-motion') === 'paused');
        } catch (e) { /* ignore */ }
        motionBtn?.addEventListener('click', () => {
            const nextPaused = !document.body.classList.contains('motion-paused');
            applyMotionPref(nextPaused);
            try { localStorage.setItem('pengedash-bg-motion', nextPaused ? 'paused' : 'playing'); } catch (e) { /* ignore */ }
        });

        syncTimeModeUi();

        const refreshBtn = document.getElementById('journey-refresh-btn');
        refreshBtn?.addEventListener('click', () => {
            const dest = (this._lastDestination || input.value || '').trim();
            if (dest) this.planJourney(dest);
        });

        // Duration constraint pills ("get me there in N mins"). Deliberately does
        // NOT call _replanIfActive — the constraint is a pure filter/annotation over
        // journeys already in hand (their `duration` field), so no TfL call is needed.
        document.querySelectorAll('#journey-duration-row .pill').forEach(pill => {
            pill.addEventListener('click', () => {
                document.querySelectorAll('#journey-duration-row .pill').forEach(p => p.classList.remove('active'));
                pill.classList.add('active');
                this.journeyMaxDuration = parseInt(pill.dataset.max, 10) || 0;
                this._persistJourneyState();
                this._applyDurationConstraintToCards();
                this._updateOptionsSummary();
            });
        });

        // Collapsed-by-default "Options" summary button that expands/collapses
        // the four filter rows in place — same pills, same behaviour, just hidden
        // until asked for.
        const optionsToggle = document.getElementById('options-toggle');
        const filterStrip = document.getElementById('filter-strip');
        if (optionsToggle && filterStrip) {
            optionsToggle.addEventListener('click', () => {
                const open = filterStrip.classList.toggle('open');
                optionsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
            });
        }
        this._updateOptionsSummary();
    }

    _formatShortTimeLabel() {
        if (!this.journeyCustomTime) {
            if (!this.journeyTimeOffset) return 'Now';
            return this.journeyTimeOffset >= 60 && this.journeyTimeOffset % 60 === 0
                ? `+${this.journeyTimeOffset / 60}h` : `+${this.journeyTimeOffset}m`;
        }
        const prefix = this.journeyTimeIs === 'Arriving' ? 'Arrive' : '';
        let dayTxt = '';
        if (this.journeyCustomDate) {
            const dt = new Date(`${this.journeyCustomDate}T12:00:00`);
            dayTxt = Number.isNaN(dt.getTime()) ? this.journeyCustomDate
                : dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
        } else if (this.journeyDayOffset === 1) {
            dayTxt = 'Tomorrow';
        } else if (this.journeyDayOffset > 1) {
            dayTxt = `+${this.journeyDayOffset}d`;
        }
        return [prefix, dayTxt, this.journeyCustomTime].filter(Boolean).join(' ');
    }

    // Builds the one-line "⚡ Fastest · Any mode · Now" summary shown on the
    // collapsed Options button, reading whichever pills are currently active.
    _updateOptionsSummary() {
        const el = document.getElementById('options-summary');
        if (!el) return;
        const pref = document.querySelector('#journey-pref-row .pill.active:not([data-stepfree])');
        const mode = document.querySelector('#journey-mode-row .pill.active');
        const time = document.querySelector('#journey-time-row .pill.active');
        const timeLabel = this.journeyCustomTime
            ? this._formatShortTimeLabel()
            : (time ? time.textContent.trim() : 'Now');
        const parts = [pref ? pref.textContent.trim() : 'Fastest', mode ? mode.textContent.trim() : this.journeyModes ? this._modeLabel(this.journeyModes) : 'Any mode', timeLabel];
        if (this.journeyStepFree) parts.push('Step-free');
        el.textContent = parts.join(' · ');
        const headTitle = document.querySelector('#journey-results-head h3');
        if (headTitle) {
            headTitle.textContent = (this.journeyCustomTime || this.journeyTimeOffset)
                ? `Best routes · ${timeLabel}` : 'Best routes now';
        }
    }

    // Re-annotates the already-rendered route cards against journeyMaxDuration,
    // without touching _lastJourneys, the tags, or triggering any fetch. Safe to
    // call any time there may or may not be cards on screen.
    _applyDurationConstraintToCards() {
        const container = document.getElementById('journey-results');
        const summary = document.getElementById('journey-duration-summary');
        if (!container) return;
        const helper = globalThis.JourneyGuidance;
        if (!helper || typeof helper.applyDurationConstraint !== 'function') return;
        const journeys = this._lastJourneys || [];
        const result = helper.applyDurationConstraint(journeys, this.journeyMaxDuration);

        container.querySelectorAll('.route-card').forEach(card => {
            const idx = parseInt(card.dataset.index, 10);
            const matches = !this.journeyMaxDuration || result.matchIndexes.includes(idx);
            card.classList.toggle('route-card--duration-match', !!this.journeyMaxDuration && matches);
            card.classList.toggle('route-card--duration-miss', !!this.journeyMaxDuration && !matches);
            card.hidden = !!this.journeyMaxDuration && !matches;
        });

        if (summary) {
            if (this.journeyMaxDuration && result.message) {
                summary.innerHTML = `<span>${this.escapeHtml(result.message)}</span> <button type="button" class="duration-reset-btn" id="duration-show-all">Show all</button>`;
                summary.style.display = 'flex';
                summary.querySelector('#duration-show-all')?.addEventListener('click', () => {
                    this.journeyMaxDuration = 0;
                    document.querySelectorAll('#journey-duration-row .pill').forEach(p => p.classList.toggle('active', !parseInt(p.dataset.max, 10)));
                    this._persistJourneyState();
                    this._applyDurationConstraintToCards();
                    this._updateOptionsSummary();
                });
            } else {
                summary.textContent = '';
                summary.style.display = 'none';
            }
        }
    }

    _replanIfActive() {
        const dest = document.getElementById('destination-input').value.trim();
        if (dest && this._hasSearched) this.planJourney(dest);
    }

    // ==================== AUTOCOMPLETE ====================
    stationMatches(query, extra = []) {
        const needle = query.toLowerCase().trim().replace(/\s+/g, ' ');
        const local = (globalThis.JourneyTubeNetwork?.datasets || [])
            .flatMap(line => line.data.stations)
            .filter(s => (' ' + s.name.toLowerCase()).includes(' ' + needle))
            .sort((a, b) => Number(b.name.toLowerCase().startsWith(needle)) - Number(a.name.toLowerCase().startsWith(needle))
                || a.name.localeCompare(b.name));
        const seen = new Set();
        return [...local, ...extra].filter(s => {
            const key = s.icsId || s.id;
            if (!key || !s.name || seen.has(String(key))) return false;
            seen.add(String(key));
            return true;
        }).slice(0, 8);
    }

    setupAutocomplete() {
        const input = document.getElementById('destination-input');
        const dropdown = document.getElementById('autocomplete-dropdown');
        if (!input || !dropdown) return;

        this._acDebounceTimer = null;

        input.addEventListener('input', () => {
            this.hideAutocomplete();
            const query = input.value.trim();

            if (query.length < 2) {
                this.hideAutocomplete();
                return;
            }

            const matches = this.stationMatches(query);
            if (matches.length) this.renderAutocomplete(matches);
            this._acDebounceTimer = setTimeout(() => {
                this.fetchAutocompleteSuggestions(query);
            }, 300);
        });

        // Hide on Escape
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.hideAutocomplete();
            }
        });

        // Close suggestions on clicks outside the route input box (using click rather
        // than pointerdown so collapsing the dropdown never shifts Find routes or
        // quick chips out from under a finger before the tap completes).
        document.addEventListener('click', (e) => {
            if (!e.target?.closest?.('.route-input-fields')) {
                this.hideAutocomplete();
            }
        });
    }

    async fetchAutocompleteSuggestions(query) {
        const revision = this._autocompleteRevision = (this._autocompleteRevision || 0) + 1;
        try {
            let url = `https://api.tfl.gov.uk/StopPoint/Search?query=${encodeURIComponent(query)}&modes=tube,bus,national-rail,overground,dlr,elizabeth-line&maxResults=5`;
            if (CONFIG.TFL_APP_KEY) {
                url += `&app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}`;
            }

            const response = await fetch(url);
            if (!response.ok) throw new Error('Destination lookup unavailable');
            const data = await response.json();

            if (revision !== this._autocompleteRevision || document.getElementById('destination-input')?.value.trim() !== query) return;
            const matches = this.stationMatches(query, data.matches || []);
            if (matches.length) {
                this.renderAutocomplete(matches);
            } else {
                this.hideAutocomplete();
            }
        } catch (error) {
            if (revision === this._autocompleteRevision && !this.stationMatches(query).length) this.hideAutocomplete();
        }
    }

    renderAutocomplete(results) {
        const dropdown = document.getElementById('autocomplete-dropdown');
        if (!dropdown) return;

        const modeKinds = {
            'tube': 'tube', 'bus': 'bus', 'national-rail': 'rail',
            'overground': 'overground', 'dlr': 'dlr', 'elizabeth-line': 'elizabeth', 'tram': 'tram'
        };

        dropdown.innerHTML = results.map(result => {
            const modes = (result.modes || [])
                .map(m => modeKinds[m] ? this._jIcon(modeKinds[m], 13) : '')
                .filter(Boolean)
                .join(' ');
            const endpoint = /^\d{1,12}$/.test(String(result.icsId || '')) ? String(result.icsId)
                : (/^[A-Za-z0-9_-]{3,80}$/.test(result.id || '') ? result.id : '');

            return `
                <button type="button" class="autocomplete-item" data-name="${this.escapeAttr(result.name)}" data-stop-id="${this.escapeAttr(endpoint)}">
                    <span class="ac-name">${this.escapeHtml(result.name)}</span>
                    ${modes ? `<span class="ac-modes">${modes}</span>` : ''}
                </button>
            `;
        }).join('');

        dropdown.classList.add('visible');

        // Click handlers on items
        document.getElementById('destination-input')?.scrollIntoView?.({ block: 'start' });
        dropdown.querySelectorAll('.autocomplete-item').forEach(item => {
            item.addEventListener('pointerdown', e => e.preventDefault());
            item.addEventListener('mousedown', e => e.preventDefault());
            item.addEventListener('click', () => {
                const name = item.dataset.name;
                const input = document.getElementById('destination-input');
                input.value = name;
                input.blur?.();
                const clearBtn = document.getElementById('destination-clear');
                if (clearBtn) clearBtn.style.display = 'flex';
                this._selectedDestination = item.dataset.stopId ? { label: name, id: item.dataset.stopId } : null;
                this.hideAutocomplete();
                document.querySelectorAll('.destination-chip').forEach(c => c.classList.remove('active'));
                if (this.journeyOrigin === 'search' && !this.selectedOrigin) {
                    document.getElementById('journey-search-btn')?.click();
                    return;
                }
                this.planJourney(name);
            });
        });
    }

    hideAutocomplete() {
        clearTimeout(this._acDebounceTimer);
        this._autocompleteRevision = (this._autocompleteRevision || 0) + 1;
        const dropdown = document.getElementById('autocomplete-dropdown');
        if (dropdown) {
            dropdown.classList.remove('visible');
            dropdown.innerHTML = '';
        }
    }

    _invalidateJourneySearch() {
        this._journeySearchRevision = (this._journeySearchRevision || 0) + 1;
        this._journeySearchController?.abort();
        const results = document.getElementById('journey-results');
        if (results) { results.innerHTML = ''; results.classList.remove('jp-loading-overlay'); }
        const updated = document.getElementById('journey-updated');
        if (updated) updated.textContent = 'Choose your route, then find routes';
        const refreshBtn = document.getElementById('journey-refresh-btn');
        if (refreshBtn) refreshBtn.hidden = true;
        this._lastJourneys = null;
        try { sessionStorage.removeItem('pengedash-journey-cache'); } catch (e) { /* unavailable storage */ }
    }

    _originStatus(message) {
        const status = document.getElementById('origin-status');
        if (status) status.textContent = message;
        const inner = document.getElementById('origin-search-status');
        if (inner) inner.textContent = message;
    }

    _toggleOriginPicker(open) {
        const picker = document.getElementById('origin-picker');
        if (!picker) return;
        const expanded = typeof open === 'boolean' ? open : picker.hidden;
        picker.hidden = !expanded;
        document.getElementById('from-text')?.setAttribute('aria-expanded', String(expanded));
    }

    setupOriginPicker() {
        document.getElementById('from-text')?.addEventListener('click', () => this._toggleOriginPicker());
        document.getElementById('origin-picker-close')?.addEventListener('click', () => this._toggleOriginPicker(false));
        document.getElementById('origin-swap-btn')?.addEventListener('click', () => this.swapJourneyEndpoints());
        document.getElementById('origin-phone')?.addEventListener('click', () => this.setJourneyOrigin('here'));
        document.getElementById('origin-home')?.addEventListener('click', () => this.setJourneyOrigin('home'));
        document.getElementById('origin-query')?.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') this._toggleOriginPicker(false);
        });
        this.updateHeaderLocation?.();
        const work = document.getElementById('origin-work');
        if (work && this.workPlace) {
            work.hidden = false;
            work.addEventListener('click', () => this._selectJourneyOrigin(this.workPlace));
        }
        const saved = document.getElementById('origin-saved');
        if (saved) {
            const normLbl = s => String(s || '').toLowerCase().trim();
            const sameSpot = (a, b) => !!(a && b && (
                (normLbl(a.label) && normLbl(a.label) === normLbl(b.label)) ||
                (a.postcode && b.postcode && normLbl(a.postcode) === normLbl(b.postcode)) ||
                (Number.isFinite(+a.lat) && Number.isFinite(+b.lat) && Math.abs(+a.lat - +b.lat) < 0.0008 && Math.abs(+a.lon - +b.lon) < 0.0008)
            ));
            const places = (this.savedPlaces || [])
                .filter(p => JourneyGuidance.validJourneyCoordinates(p) && !sameSpot(p, this.home) && !sameSpot(p, this.workPlace))
                .slice(0, 8);
            saved.innerHTML = places.map((p, i) => `<button type="button" data-origin-saved="${i}">${this.escapeHtml(p.label || p.postcode || 'Saved place')}</button>`).join('');
            saved.querySelectorAll('[data-origin-saved]').forEach(b => b.addEventListener('click', () => this._selectJourneyOrigin(places[+b.dataset.originSaved])));
        }
        document.getElementById('origin-query')?.addEventListener('input', () => {
            clearTimeout(this._originDebounceTimer);
            this._originLookupRevision = (this._originLookupRevision || 0) + 1;
            this._originLookupController?.abort();
            this._invalidateJourneySearch();
            this.journeyOrigin = 'search'; this.selectedOrigin = null;
            document.getElementById('from-text').textContent = 'Choose a search result';
            document.getElementById('origin-candidates').innerHTML = '';
            const query = document.getElementById('origin-query')?.value.trim() || '';
            if (query.length >= 2) {
                if (!this.showOriginStations(query)) this._originStatus('Searching starting points…');
                this._originDebounceTimer = setTimeout(() => {
                    if (document.getElementById('origin-query')?.value.trim() === query) return this.searchJourneyOrigins();
                }, 350);
            } else {
                this._originStatus('Search, then select the exact starting point.');
            }
        });
        document.getElementById('origin-search-form')?.addEventListener('submit', e => { e.preventDefault(); this.searchJourneyOrigins(); });
        if (this.journeyOrigin === 'home') {
            document.getElementById('from-text').textContent = this.homeLabel();
            this._originStatus('Saved Home selected. Postcodes locate the postcode centre, not your doorway.');
        } else this._originStatus('Phone location selected. Tap the starting point to locate or choose somewhere else.');
    }

    _selectJourneyOrigin(place) {
        if (!place || !JourneyGuidance.validJourneyCoordinates(place)) return;
        clearTimeout(this._originDebounceTimer);
        this._originLookupRevision = (this._originLookupRevision || 0) + 1;
        this._originLookupController?.abort();
        this._invalidateJourneySearch();
        this.selectedOrigin = { lat: place.lat, lon: place.lon, label: place.label || place.name || place.postcode || 'Selected place' };
        this.journeyOrigin = 'place';
        document.getElementById('from-text').textContent = this.selectedOrigin.label;
        this._originStatus(place.postcode ? 'Postcode centre selected, not an exact street address.' : 'Selected starting point. Saved Home is unchanged.');
        this._toggleOriginPicker(false);
    }

    _applyWidgetLink(search) {
        try {
            const selection = JourneyGuidance.widgetJourneySelection(search);
            if (!selection) return;
            if (selection.kind === 'line') {
                this._pendingWidgetLine = selection.lineId;
                this.showScreen('lines'); this._openPendingWidgetLine(); return;
            }
            this.showScreen('plan');
            if (selection.kind === 'phone') {
                this._invalidateJourneySearch(); this.journeyOrigin = 'here'; this.selectedOrigin = null;
                this.currentLocation = null; this._currentLocationAt = 0;
                document.getElementById('from-text').textContent = 'Phone location';
            } else this._selectJourneyOrigin(selection.origin);
            const input = document.getElementById('destination-input');
            input.value = selection.destination?.label || '';
            this._selectedDestination = selection.destination;
            document.getElementById('destination-clear').style.display = selection.destination ? 'flex' : 'none';
            this._originStatus(selection.kind === 'phone' ? 'Home station loaded. Tap Find route to use your phone location. Saved Home is unchanged.' : 'Widget station loaded. Check your destination, then find routes. Saved Home is unchanged.');
        } catch (error) {
            this._invalidateJourneySearch();
            this.journeyOrigin = 'search'; this.selectedOrigin = null; this._selectedDestination = null;
            document.getElementById('from-text').textContent = 'Choose a starting point';
            document.getElementById('destination-input').value = '';
            this._originStatus(error.message);
        }
    }

    showOriginStations(query, extra = []) {
        const stations = this.stationMatches(query, extra)
            .filter(s => JourneyGuidance.validJourneyCoordinates(s))
            .map(s => ({ lat: s.lat, lon: s.lon, label: s.name, modes: s.modes }));
        if (stations.length) this.showOriginChoices(stations);
        return stations.length;
    }

    showOriginChoices(valid) {
        const target = document.getElementById('origin-candidates');
        target.innerHTML = valid.map((p, i) => `<button type="button" data-origin-choice="${i}"><b>${this.escapeHtml(p.label)}</b><span>${this.escapeHtml(p.postcode ? 'Confirm this postcode centre' : (p.modes || []).join(' / '))}</span></button>`).join('');
        target.querySelectorAll('[data-origin-choice]').forEach(b => b.addEventListener('click', () => {
            document.getElementById('origin-query')?.blur?.();
            this._selectJourneyOrigin(valid[+b.dataset.originChoice]);
            document.getElementById('destination-input')?.scrollIntoView?.({ block: 'center' });
        }));
        this._originStatus(valid.length ? 'Choose a starting point.' : 'No matching starting point. Try a full postcode or a more specific station name.');
        if (valid.length) document.getElementById('origin-query')?.scrollIntoView?.({ block: 'start' });
    }

    async searchJourneyOrigins() {
        clearTimeout(this._originDebounceTimer);
        const query = document.getElementById('origin-query')?.value.trim();
        if (!query) { this._originStatus('Enter a station or full UK postcode.'); return; }
        const revision = this._originLookupRevision = (this._originLookupRevision || 0) + 1;
        this._originLookupController?.abort();
        const controller = this._originLookupController = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        const target = document.getElementById('origin-candidates');
        const submitBtn = document.getElementById('origin-search-btn');
        if (submitBtn) submitBtn.setAttribute('aria-busy', 'true');
        const hasLocal = this.stationMatches(query).length > 0;
        if (!hasLocal) {
            target.innerHTML = '';
            this._originStatus('Searching starting points...');
        }
        try {
            const isPostcode = /^(?:GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/i.test(query);
            const isOutcode = !isPostcode && /^[A-Z]{1,2}\d[A-Z\d]?$/i.test(query);
            let url;
            if (isPostcode) {
                url = `${CONFIG.GEOCODE_URL}/postcodes/${encodeURIComponent(query)}`;
            } else if (isOutcode) {
                url = `${CONFIG.GEOCODE_URL}/outcodes/${encodeURIComponent(query)}`;
            } else {
                url = `https://api.tfl.gov.uk/StopPoint/Search?query=${encodeURIComponent(query)}&modes=tube,bus,national-rail,overground,dlr,elizabeth-line,tram&maxResults=8`;
                if (CONFIG.TFL_APP_KEY) {
                    url += `&app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}`;
                }
            }
            const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
            if (isOutcode && response.status === 404) {
                if (revision !== this._originLookupRevision) return;
                this._originStatus('No matching starting point. Try a full postcode or a more specific station name.');
                return;
            }
            if (!response.ok) throw new Error('Starting-point lookup unavailable. Please retry.');
            const data = await response.json();
            if (revision !== this._originLookupRevision) return;
            const inLondon = p => p.lat >= 51.25 && p.lat <= 51.72 && p.lon >= -0.55 && p.lon <= 0.35;
            const railScore = p => (p.modes || []).some(m => ['tube', 'overground', 'dlr', 'elizabeth-line', 'national-rail', 'tram'].includes(m)) ? 1 : 0;
            const candidates = isPostcode
                ? (data.status === 200 && data.result ? [{ lat: data.result.latitude, lon: data.result.longitude, postcode: data.result.postcode, label: `${data.result.postcode} (postcode centre)` }] : [])
                : isOutcode
                    ? (data.status === 200 && data.result ? [{ lat: data.result.latitude, lon: data.result.longitude, postcode: data.result.outcode, label: `${data.result.outcode} (postcode area centre)` }] : [])
                    : (Array.isArray(data.matches) ? data.matches : [])
                        .filter(p => /^[A-Za-z0-9_-]{3,80}$/.test(p.id || ''))
                        .map(p => ({ ...p, label: p.name }));
            const valid = candidates
                .filter(p => JourneyGuidance.validJourneyCoordinates(p) && typeof p.label === 'string')
                .sort((a, b) => Number(inLondon(b)) - Number(inLondon(a)) || railScore(b) - railScore(a))
                .slice(0, 8);
            if (isPostcode || isOutcode || !this.showOriginStations(query, valid)) this.showOriginChoices(valid);
        } catch (error) {
            if (!hasLocal && revision === this._originLookupRevision) this._originStatus(controller.signal.aborted ? 'Starting-point search timed out. Please retry.' : error.message);
        } finally {
            clearTimeout(timer);
            if (submitBtn && controller === this._originLookupController) submitBtn.setAttribute('aria-busy', 'false');
        }
    }

    _resolveSavedPlaceByLabel(text) {
        const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
        const q = norm(text);
        if (!q) return null;
        const home = this.savedHome || this.home || (typeof CONFIG !== 'undefined' ? CONFIG.LOCATION : null);
        const homeLbl = norm(this.homeLabel ? this.homeLabel() : (home?.label || 'Home'));
        const homeOutcode = norm(home?.postcode || '');
        if (home && JourneyGuidance.validJourneyCoordinates(home) && (q === 'home' || q === homeLbl || (homeOutcode && q === homeOutcode))) {
            return { lat: Number(home.lat), lon: Number(home.lon), label: this.homeLabel ? this.homeLabel() : (home.label || 'Home'), isHome: true };
        }
        const match = (this.savedPlaces || []).find(p => JourneyGuidance.validJourneyCoordinates(p) && norm(p.label) === q);
        if (match) return { lat: Number(match.lat), lon: Number(match.lon), label: match.label };
        if (this.workPlace && JourneyGuidance.validJourneyCoordinates(this.workPlace) && (q === 'work' || norm(this.workPlace.label) === q || norm(this._placeShort(this.workPlace.label)) === q)) {
            return { lat: Number(this.workPlace.lat), lon: Number(this.workPlace.lon), label: this._placeShort(this.workPlace.label) || this.workPlace.label };
        }
        return null;
    }

    swapJourneyEndpoints() {
        const input = document.getElementById('destination-input');
        const dest = input?.value.trim() || '';
        if (!dest) { this._toggleOriginPicker(); return; }

        let nextOrigin = null;
        const savedDest = this._resolveSavedPlaceByLabel(dest);
        if (savedDest) nextOrigin = savedDest;
        if (!nextOrigin && this._selectedDestination && JourneyGuidance.validJourneyCoordinates(this._selectedDestination)) {
            nextOrigin = { lat: Number(this._selectedDestination.lat), lon: Number(this._selectedDestination.lon), label: this._selectedDestination.label || dest };
        }
        const localCandidates = this.stationMatches(dest).filter(s => JourneyGuidance.validJourneyCoordinates(s));
        if (!nextOrigin && this._selectedDestination?.id) {
            const byId = localCandidates.find(s => String(s.icsId || '') === String(this._selectedDestination.id) || String(s.id || '') === String(this._selectedDestination.id));
            if (byId) nextOrigin = { lat: byId.lat, lon: byId.lon, label: byId.name };
        }
        if (!nextOrigin) {
            const known = this._resolveKnownLocalStation(dest);
            if (known) nextOrigin = { lat: Number(known.lat), lon: Number(known.lon), label: known.name };
        }
        if (!nextOrigin && localCandidates.length) {
            const exact = localCandidates.find(s => s.name.toLowerCase() === dest.toLowerCase()) || localCandidates[0];
            nextOrigin = { lat: exact.lat, lon: exact.lon, label: exact.name };
        }
        if (!nextOrigin && this._lastDestination === dest && this._lastJourneys?.[0]?.legs?.length) {
            const arr = this._lastJourneys[0].legs[this._lastJourneys[0].legs.length - 1]?.arrivalPoint;
            if (JourneyGuidance.validJourneyCoordinates(arr)) {
                nextOrigin = { lat: arr.lat, lon: arr.lon, label: dest };
            }
        }

        let prevDestLabel = '';
        let prevDestPlace = null;
        if (this.journeyOrigin === 'place' && this.selectedOrigin) {
            prevDestLabel = this.selectedOrigin.label;
            if (JourneyGuidance.validJourneyCoordinates(this.selectedOrigin)) prevDestPlace = { lat: Number(this.selectedOrigin.lat), lon: Number(this.selectedOrigin.lon), label: this.selectedOrigin.label };
        } else if (this.journeyOrigin === 'home') {
            const home = this.savedHome || this.home || CONFIG.LOCATION;
            prevDestLabel = this.homeLabel();
            if (JourneyGuidance.validJourneyCoordinates(home)) prevDestPlace = { lat: Number(home.lat), lon: Number(home.lon), label: prevDestLabel };
        } else if (this.journeyOrigin === 'here' && this.currentLocation && JourneyGuidance.validJourneyCoordinates(this.currentLocation)) {
            prevDestLabel = this._activeOriginLabel || 'Phone location';
            prevDestPlace = { lat: Number(this.currentLocation.lat), lon: Number(this.currentLocation.lon), label: prevDestLabel };
        } else if (this._lastJourneys?.[0]?.legs?.[0]?.departurePoint) {
            const dep = this._lastJourneys[0].legs[0].departurePoint;
            prevDestLabel = this._activeOriginLabel || dep.commonName || '';
            if (JourneyGuidance.validJourneyCoordinates(dep)) prevDestPlace = { lat: Number(dep.lat), lon: Number(dep.lon), label: prevDestLabel };
        }

        if (!nextOrigin || !prevDestLabel) {
            this._toggleOriginPicker(true);
            this._originStatus('Choose a starting point, or pick a destination suggestion first to swap.');
            return;
        }

        if (nextOrigin.isHome) {
            this.selectedOrigin = null;
            this.setJourneyOrigin('home');
        } else {
            this._selectJourneyOrigin(nextOrigin);
        }
        if (input) input.value = prevDestLabel;
        const clearBtn = document.getElementById('destination-clear');
        if (clearBtn) clearBtn.style.display = 'flex';
        this._selectedDestination = prevDestPlace ? { label: prevDestLabel, lat: prevDestPlace.lat, lon: prevDestPlace.lon } : null;
        this._toast && this._toast(`Swapped: ${nextOrigin.label} → ${prevDestLabel}`);
        this.planJourney(prevDestLabel, prevDestPlace ? { destPlace: prevDestPlace } : {});
    }

    planReturnJourney(journey, destination, originLabel) {
        const legs = Array.isArray(journey?.legs) ? journey.legs : [];
        const dep = legs[0]?.departurePoint;
        const arr = legs[legs.length - 1]?.arrivalPoint;
        const nextOriginLabel = destination || arr?.commonName || 'Return start';
        const nextDestLabel = originLabel || dep?.commonName || this.homeLabel();
        if (JourneyGuidance.validJourneyCoordinates(arr)) {
            this._selectJourneyOrigin({ lat: arr.lat, lon: arr.lon, label: nextOriginLabel });
        } else {
            const local = this.stationMatches(nextOriginLabel).find(s => JourneyGuidance.validJourneyCoordinates(s));
            if (local) this._selectJourneyOrigin({ lat: local.lat, lon: local.lon, label: local.name });
        }
        const input = document.getElementById('destination-input');
        if (input) input.value = nextDestLabel;
        const clearBtn = document.getElementById('destination-clear');
        if (clearBtn) clearBtn.style.display = 'flex';
        this._selectedDestination = null;
        const destPlace = JourneyGuidance.validJourneyCoordinates(dep) ? { lat: dep.lat, lon: dep.lon, label: nextDestLabel } : null;
        this.planJourney(nextDestLabel, destPlace ? { destPlace } : {});
    }

    async _shareJourneySummary(text, button, statusEl) {
        if (!text) return;
        const announce = (msg, copiedLabel) => {
            if (statusEl) {
                const next = msg === this._lastShareAnnouncement ? `${msg}\u00A0` : msg;
                this._lastShareAnnouncement = next;
                statusEl.textContent = next;
            }
            if (button && copiedLabel) {
                const orig = button.dataset.origLabel || button.textContent;
                button.dataset.origLabel = orig;
                clearTimeout(button._shareTimer);
                button.textContent = copiedLabel;
                button._shareTimer = setTimeout(() => { button.textContent = orig; }, 2000);
            }
        };
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: 'Journey', text });
                announce('Journey shared', '✓ Shared');
                return;
            } catch (err) {
                if (err && err.name === 'AbortError') return;
            }
        }
        try {
            if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(text);
                announce('Journey copied to clipboard', '✓ Copied');
                this._toast && this._toast('Route copied to clipboard');
                return;
            }
        } catch (err) { /* fall through to failure report */ }
        announce('Unable to share or copy', 'Copy failed');
    }

    toggleOrigin() {
        if (this.journeyOrigin === 'home') {
            this.setJourneyOrigin('here');
        } else {
            this.setJourneyOrigin('home');
        }
    }

    loadDestinations() {
        try {
            const saved = localStorage.getItem('pengedash-destinations');
            this.destinations = saved ? JSON.parse(saved) : [...this.defaultDestinations];
        } catch (e) {
            this.destinations = [...this.defaultDestinations];
        }
    }

    saveDestinations() {
        localStorage.setItem('pengedash-destinations', JSON.stringify(this.destinations));
    }

    renderDestinationChips() {
        const container = document.getElementById('journey-quick-picks');
        if (!container) return;
        const chips = this.destinations.map(dest => `
            <span class="chip" data-destination="${this.escapeAttr(dest)}"><span class="chip-node" aria-hidden="true"></span>${this.escapeHtml(dest)}<button class="chip-x" data-remove="${this.escapeAttr(dest)}" aria-label="Remove">&times;</button></span>`).join('');
        container.innerHTML = chips + `<button class="chip add" id="add-dest-chip">+ Add</button>`;

        container.querySelectorAll('.chip[data-destination]').forEach(chip => {
            chip.addEventListener('click', (e) => {
                if (e.target.closest('.chip-x')) return;
                this._selectedDestination = null;
                const input = document.getElementById('destination-input');
                input.value = chip.dataset.destination;
                const clr = document.getElementById('destination-clear'); if (clr) clr.style.display = 'flex';
                this.planJourney(chip.dataset.destination);
            });
        });
        container.querySelectorAll('.chip-x').forEach(x =>
            x.addEventListener('click', (e) => { e.stopPropagation(); this.removeDestination(x.dataset.remove); }));
        const add = document.getElementById('add-dest-chip');
        if (add) add.addEventListener('click', () => {
            const dest = prompt('Add a quick destination:');
            if (dest && dest.trim() && !this.destinations.some(d => d.toLowerCase() === dest.trim().toLowerCase())) {
                this.destinations.push(dest.trim());
                this.saveDestinations();
                this.renderDestinationChips();
            }
        });
    }

    removeDestination(destination) {
        this.destinations = this.destinations.filter(d => d !== destination);
        this.saveDestinations();
        this.renderDestinationChips();
    }

    appendJourneyParams(url, now = Date.now()) {
        const sep = () => url.includes('?') ? '&' : '?';
        const clock = this.journeyCustomTime
            ? JourneyGuidance.journeyTargetClock(now, {
                mode: this.journeyTimeIs,
                time: this.journeyCustomTime,
                dayOffset: this.journeyDayOffset,
                date: this.journeyCustomDate
            })
            : JourneyGuidance.journeyDepartureClock(now, this.journeyTimeOffset);
        url += `${sep()}date=${clock.date}&time=${clock.time}&timeIs=${clock.timeIs}`;
        if (this.journeyModes) url += `${sep()}mode=${this.journeyModes}`;
        // Bike routes: honour the selected comfort/pace (Quiet=Easy, Balanced=Moderate, Cargo/Direct=Fast).
        if (this.journeyModes === 'cycle') url += `${sep()}bikeProficiency=${this.bikeProficiency || 'Moderate'}`;
        url += `${sep()}journeyPreference=${this.journeyPref || 'leasttime'}`;
        if (this.journeyStepFree) url += `${sep()}accessibilityPreference=stepFreeToVehicle`;
        return url;
    }

    // Find a station/stop we already know about (nearby list or favourites) whose
    // name matches the typed text closely enough to trust for direct lat/lon
    // routing — see the comment at its call site in planJourney.
    _resolveKnownLocalStation(text) {
        const norm = s => String(s || '').toLowerCase()
            .replace(/\b(rail|railway|tram|underground|overground|station|stop)\b/g, ' ')
            .replace(/[^a-z0-9]+/g, ' ').trim();
        const q = norm(text);
        if (!q) return null;
        const pool = [...(this.nearbyStations || []), ...(this.favStations || [])];
        return pool.find(s => Number.isFinite(+s.lat) && Number.isFinite(+s.lon) && norm(s.name) === q) || null;
    }

    // Resolve unambiguous canonical London stations/hubs (e.g. "Victoria",
    // "London Victoria", "London Bridge", "King's Cross") directly to their TfL
    // ICS/interchange ID so TfL Journey Planner doesn't return 17 unrelated places.
    _resolveCanonicalLondonStation(text) {
        const norm = s => String(s || '').toLowerCase()
            .replace(/\b(underground|rail|railway|overground|dlr|elizabeth line|station)\b/g, ' ')
            .replace(/['’.]/g, '')
            .replace(/\s+/g, ' ').trim();
        let q = norm(text);
        if (!q) return null;
        const aliases = {
            'london victoria': 'victoria',
            'london waterloo': 'waterloo',
            'london paddington': 'paddington',
            'london euston': 'euston',
            'london liverpool street': 'liverpool street',
            'london charing cross': 'charing cross',
            'london cannon street': 'cannon street',
            'london blackfriars': 'blackfriars',
            'london marylebone': 'marylebone',
            'london st pancras': 'kings cross & st pancras international',
            'st pancras': 'kings cross & st pancras international',
            'st pancras international': 'kings cross & st pancras international',
            'kings cross': 'kings cross & st pancras international',
            'kings cross st pancras': 'kings cross & st pancras international'
        };
        if (aliases[q]) q = aliases[q];
        const builtinHubs = {
            'canary wharf': '1000038',
            'victoria': '1000248',
            'london bridge': '1000139',
            'waterloo': '1000254',
            'liverpool street': '1000138',
            'kings cross & st pancras international': '1000129',
            'paddington': '1000174',
            'euston': '1000077',
            'bank': '1000013',
            'oxford circus': '1000173',
            'charing cross': '1000045',
            'stratford': '1000226',
            'croydon': '1001089',
            'east croydon': '1001089',
            'bromley south': '1001037',
            'clapham junction': '1001069',
            'orpington': '1001220'
        };
        if (builtinHubs[q]) return builtinHubs[q];
        const datasets = (globalThis.JourneyTubeNetwork || (typeof window !== 'undefined' ? window.JourneyTubeNetwork : null))?.datasets;
        if (!Array.isArray(datasets) || !datasets.length) return null;
        const stations = datasets.flatMap(line => line.data?.stations || []);
        const exact = stations.find(s => norm(s.name) === q && /^\d{1,12}$/.test(String(s.icsId || '')));
        return exact ? String(exact.icsId) : null;
    }

    async planJourney(destination, opts = {}) {
        this.hideAutocomplete();
        const searchKey = [
            String(destination || '').trim().toLowerCase(),
            this.journeyOrigin, this.journeyModes || '', this.journeyPref || '',
            this.journeyStepFree ? '1' : '0', this.journeyTimeOffset || 0,
            this.journeyCustomTime || '', this.journeyDayOffset ?? '', this.journeyCustomDate || '',
            this.journeyTimeIs || '', opts.destParameter || '', opts.originPlace?.label || ''
        ].join('|');
        if (this._inFlightJourneyKey === searchKey && this._journeySearchController && !this._journeySearchController.signal.aborted) {
            return;
        }
        this._inFlightJourneyKey = searchKey;
        const revision = this._journeySearchRevision = (this._journeySearchRevision || 0) + 1;
        this._journeySearchController?.abort();
        const controller = this._journeySearchController = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        const current = () => revision === this._journeySearchRevision;
        const resultsContainer = document.getElementById('journey-results');
        const updateTime = document.getElementById('journey-updated');
        this._hasSearched = true;
        // Remember an explicit origin label (e.g. "Work") for the detail header.
        this._activeOriginLabel = opts.originPlace ? opts.originPlace.label : null;
        if (this.currentScreen !== 'plan') this.showScreen('plan');

        // Show loading state — but if there are already results on screen (e.g. a
        // pill change replanning an active search) don't wipe them, layer a small
        // "updating" indicator on top so the old cards stay visible until the new
        // ones are ready (or stay put entirely if the fetch fails).
        const hadResults = !!resultsContainer.querySelector('.route-card');
        if (hadResults) {
            resultsContainer.classList.add('jp-loading-overlay');
            if (!document.getElementById('journey-updating-indicator')) {
                const indicator = document.createElement('div');
                indicator.id = 'journey-updating-indicator';
                indicator.className = 'empty-hint';
                indicator.textContent = 'Updating routes…';
                resultsContainer.prepend(indicator);
            }
            updateTime.textContent = 'Updating…';
        } else {
            resultsContainer.style.display = 'block';
            resultsContainer.innerHTML = '<div class="empty-hint">Finding the best routes…</div>';
            updateTime.textContent = 'Searching…';
        }

        try {
            // Determine origin based on mode
            let from;
            if (opts.originPlace) {
                // Explicit origin (commute boards): use its postcode or coordinates.
                const o = opts.originPlace;
                if (!JourneyGuidance.validJourneyCoordinates(o)) throw new Error('Choose a valid starting point.');
                from = `${o.lat},${o.lon}`;
            } else if (this.journeyOrigin === 'place' && this.selectedOrigin) {
                const o = this.selectedOrigin;
                if (!JourneyGuidance.validJourneyCoordinates(o)) throw new Error('Choose a valid starting point.');
                from = `${o.lat},${o.lon}`;
                this._activeOriginLabel = o.label;
            } else {
                // A GPS fix older than ~2 minutes is stale for routing — re-acquire
                // before building the URL. The "Finding the best routes…" loading
                // state set above stays visible while we wait. The user can toggle
                // origin (Home <-> Here) while this await is in flight, so we must
                // NOT act on a snapshot taken before the await.
                if (this.journeyOrigin === 'here') {
                    const stale = !this.currentLocation || (Date.now() - (this._currentLocationAt || 0)) > 120000;
                    if (stale) await this.getCurrentLocation();
                }
                if (!current()) return;
                if (controller.signal.aborted) throw new Error('Route search timed out. Please retry.');
                if (!['here', 'home'].includes(this.journeyOrigin)) throw new Error('Select an exact starting point from the search results first.');
                if (this.journeyOrigin === 'here' && !this.currentLocation) throw new Error('Phone location unavailable. Retry or explicitly choose Home, a station or a postcode.');
                // Re-read journeyOrigin/currentLocation AFTER the await — the only
                // safe point to decide what was actually routed from. This is the
                // single source of truth for both `from` and the result label below,
                // so the two can never disagree.
                const usingHere = this.journeyOrigin === 'here' && !!this.currentLocation;
                if (usingHere) {
                    from = `${this.currentLocation.lat},${this.currentLocation.lon}`;
                } else {
                    // Home is used only when explicitly selected, never as a GPS fallback.
                    const home = this.savedHome || this.home || CONFIG.LOCATION;
                    if (!JourneyGuidance.validJourneyCoordinates(home)) throw new Error('Saved Home is invalid. Choose a station or postcode.');
                    from = `${home.lat},${home.lon}`;
                }
                // Keep the result card's origin label honest against what was
                // actually routed from, not the (possibly since-changed) flag.
                const hereIsHome = usingHere && this.currentLocation &&
                    this._isNearHome(this.currentLocation.lat, this.currentLocation.lon);
                this._activeOriginLabel = usingHere
                    ? (this.currentLocation?.label || (hereIsHome ? 'Phone location near Home' : 'Phone location'))
                    : this.homeLabel();
            }
            // Explicit destination place (commute boards) → use coords/postcode, which
            // TfL resolves without disambiguation. Otherwise resolve the typed string.
            // A short local-station name ("Birkbeck", "Anerley"...) sent as free text
            // to TfL's JourneyResults gets disambiguated against every "Birkbeck Road"
            // bus stop and "Birkbeck, Camden" point of interest nationwide — its own
            // text search never surfaces the actual nearby station, so it silently
            // "wins" on the FIRST (often wrong) option (defect: sent someone from SE20
            // to a 67-minute trip near Euston Road for "Birkbeck"). If a known nearby
            // station's name matches what was typed, route to its coordinates instead
            // of trusting that disambiguation at all.
            const knownStation = opts.destPlace ? null : this._resolveKnownLocalStation(destination);
            const savedPlaceDest = opts.destPlace ? null : this._resolveSavedPlaceByLabel(destination);
            const canonicalHubId = (opts.destPlace || savedPlaceDest) ? null : this._resolveCanonicalLondonStation(destination);
            const selectedId = (this._selectedDestination?.label === destination && this._selectedDestination.id) ? this._selectedDestination.id : null;
            const selectedCoords = (this._selectedDestination?.label === destination && JourneyGuidance.validJourneyCoordinates(this._selectedDestination))
                ? `${this._selectedDestination.lat},${this._selectedDestination.lon}` : null;
            const destPlaceTarget = opts.destPlace
                ? (JourneyGuidance.validJourneyCoordinates(opts.destPlace)
                    ? `${opts.destPlace.lat},${opts.destPlace.lon}`
                    : (opts.destPlace.postcode ? opts.destPlace.postcode.replace(/\s/g, '') : encodeURIComponent(destination)))
                : null;
            const to = opts.destParameter ? encodeURIComponent(opts.destParameter)
                : destPlaceTarget ? destPlaceTarget
                : selectedId ? encodeURIComponent(selectedId)
                : selectedCoords ? selectedCoords
                : canonicalHubId ? encodeURIComponent(canonicalHubId)
                : savedPlaceDest ? `${savedPlaceDest.lat},${savedPlaceDest.lon}`
                : (knownStation ? `${knownStation.lat},${knownStation.lon}` : encodeURIComponent(destination));

            // Prevent accidental same-origin routing (e.g. Home (SE20) -> Home (SE20))
            const normPlace = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
            const originNorm = normPlace(opts.originPlace?.label || (this.journeyOrigin === 'home' ? this.homeLabel() : (this.selectedOrigin?.label || '')));
            const destNorm = normPlace(destination);
            const sameLabel = !!(originNorm && destNorm && (originNorm === destNorm || (!opts.originPlace && this.journeyOrigin === 'home' && destNorm === 'home')));
            if (sameLabel && !opts.destParameter) {
                resultsContainer.classList.remove('jp-loading-overlay');
                resultsContainer.innerHTML = '<div class="journey-error">Starting point and destination are the same — choose another destination.</div>';
                updateTime.textContent = 'Same origin and destination';
                this._toast && this._toast('Choose a different destination');
                return;
            }

            let url = `https://api.tfl.gov.uk/Journey/JourneyResults/${from}/to/${to}`;
            if (CONFIG.TFL_APP_KEY) {
                url += `?app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}`;
            }

            url = this.appendJourneyParams(url);

            let response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
            if (!response.ok && response.status !== 300) throw new Error('Journey provider unavailable. Please retry.');
            let data = await response.json();
            if (!current()) return;
            if (controller.signal.aborted) throw new Error('Route search timed out. Please retry.');

            // Handle disambiguation - TfL API returns this when destination is ambiguous
            // (e.g., "Victoria" could be multiple places)
            if (data.toLocationDisambiguation &&
                data.toLocationDisambiguation.matchStatus === 'list' &&
                data.toLocationDisambiguation.disambiguationOptions &&
                data.toLocationDisambiguation.disambiguationOptions.length > 0) {

                const qNorm = String(destination || '').toLowerCase().trim();
                const stationScore = o => {
                    const name = String(o.place?.commonName || '').toLowerCase();
                    const isRail = o.place?.placeType === 'StopPoint' && (o.place.modes || []).some(m => ['tube', 'national-rail', 'overground', 'dlr', 'elizabeth-line', 'tram'].includes(m));
                    const exactStart = qNorm && (name.startsWith(qNorm) || name.startsWith(`london ${qNorm}`));
                    return (isRail ? 2 : 0) + (exactStart ? 1 : 0);
                };
                const options = data.toLocationDisambiguation.disambiguationOptions.filter(o => {
                    const pv = String(o?.parameterValue || '').trim();
                    const cn = String(o?.place?.commonName || '').trim();
                    return pv.length > 0 && pv.length <= 200 && !/^[\s,]+$/.test(pv) && (cn.length > 0 && !/^[\s,]+$/.test(cn));
                }).sort((a, b) => stationScore(b) - stationScore(a)).slice(0, 6);
                if (!options.length) throw new Error(`Couldn't find "${destination}". Try picking a station from suggestions.`);
                resultsContainer.classList.remove('jp-loading-overlay');
                resultsContainer.innerHTML = '<h3>Which destination?</h3><p class="origin-note">Choose the exact place. We will not guess the first match.</p><div class="origin-candidates">' + options.map((o, i) => `<button type="button" data-destination-choice="${i}">${this.escapeHtml(o.place?.commonName || o.parameterValue)}</button>`).join('') + '</div>';
                resultsContainer.querySelectorAll('[data-destination-choice]').forEach(b => b.addEventListener('click', () => {
                    const option = options[+b.dataset.destinationChoice];
                    const label = option.place?.commonName || destination;
                    document.getElementById('destination-input').value = label;
                    this.planJourney(label, { ...opts, destParameter: option.parameterValue });
                }));
                updateTime.textContent = 'Destination needs confirmation';
                resultsContainer.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
                return;
            }

            if (Array.isArray(data.journeys)) data.journeys = data.journeys.slice(0, 100).filter(j => {
                const departure = JourneyGuidance.tflJourneyInstant(j?.startDateTime);
                const arrival = JourneyGuidance.tflJourneyInstant(j?.arrivalDateTime);
                return Number.isFinite(departure) && departure >= Date.now() - 1000 && Number.isFinite(arrival) && arrival > departure;
            });
            // In Bike mode, augment TfL cycle results with a dedicated low-hill, barrier-aware
            // BRouter cargo-bike route (with real elevation gain + GPX/Google Maps export).
            if (this.journeyModes === 'cycle') {
                const firstLeg = data.journeys?.[0]?.legs?.[0];
                const lastLeg = data.journeys?.[0]?.legs?.at(-1);
                const fromPt = opts.originPlace?.lat != null ? opts.originPlace
                    : (firstLeg?.departurePoint?.lat != null ? { label: firstLeg.departurePoint.commonName, lat: firstLeg.departurePoint.lat, lon: firstLeg.departurePoint.lon } : null);
                const toPt = opts.destPlace?.lat != null ? opts.destPlace
                    : (lastLeg?.arrivalPoint?.lat != null ? { label: lastLeg.arrivalPoint.commonName || destination, lat: lastLeg.arrivalPoint.lat, lon: lastLeg.arrivalPoint.lon } : null);
                if (fromPt && toPt) {
                    const bProf = this.bikeProficiency === 'Easy' ? 'safety' : 'trekking';
                    const cargo = await this._fetchCargoBikeRoute(fromPt, toPt, bProf);
                    if (cargo) data.journeys = [cargo, ...(data.journeys || [])];
                }
            }
            if (data.journeys && data.journeys.length > 0) {
                this.displayRouteOptions(data.journeys, destination);
                updateTime.textContent = this.getTimeAgo(new Date());
                if (!document.getElementById('filter-strip')?.classList.contains('open')) {
                    (document.getElementById('journey-results-head') || resultsContainer).scrollIntoView?.({ behavior: 'smooth', block: 'start' });
                }
            } else if (hadResults) {
                // Keep the previous cards on screen — surface the failure without
                // discarding results the person can still use.
                resultsContainer.classList.remove('jp-loading-overlay');
                document.getElementById('journey-updating-indicator')?.remove();
                updateTime.textContent = 'No new route found — showing previous results';
                this._toast && this._toast(`No route found to "${destination}"`);
            } else {
                resultsContainer.innerHTML = `
                    <div class="journey-error">
                        Couldn't find a route to "${this.escapeHtml(destination)}".<br>
                        Try a more specific location or station name.
                    </div>
                `;
                updateTime.textContent = 'No route found';
            }
        } catch (error) {
            if (!current()) return;
            console.error('Journey planner error:', error);
            if (hadResults) {
                resultsContainer.classList.remove('jp-loading-overlay');
                document.getElementById('journey-updating-indicator')?.remove();
                updateTime.textContent = 'Update failed — showing previous results';
                this._toast && this._toast('Could not refresh routes');
            } else {
                resultsContainer.innerHTML = `
                    <div class="journey-error">
                        ${this.escapeHtml(controller.signal.aborted ? 'Route search timed out. Please retry.' : (error.message || 'Could not find routes. Please retry.'))}
                    </div>
                `;
                updateTime.textContent = 'Error';
            }
        } finally { clearTimeout(timer); if (current()) this._inFlightJourneyKey = null; }
    }

    displayRouteOptions(journeys, destination, opts = {}) {
        this._journeyResultsCheckedAt = opts.fromCache ? opts.checkedAt : Date.now();
        const container = document.getElementById('journey-results');
        const updatingIndicator = document.getElementById('journey-updating-indicator');
        if (updatingIndicator) updatingIndicator.remove();
        container.classList.remove('jp-loading-overlay');
        this._lastJourneys = journeys;
        this._lastDestination = destination;
        // Stamp this result set's identity so a history entry pointing at a journey
        // index can be verified against the set it was pointing at (Defect 2) — a
        // fresh fetch/replan always gets a new id; a cache restore keeps the id it
        // was persisted with so history entries from before a reload still resolve.
        this._resultSetId = opts.fromCache && Number.isInteger(opts.resultSetId)
            ? opts.resultSetId : (this._resultSetId || 0) + 1;
        if (!opts.fromCache) this.saveFavouriteJourney(destination);
        if (!opts.fromCache) this._persistJourneyState();

        // Tagging: fastest / cheapest / least-walking
        const durations = journeys.map(j => j.duration);
        const fares = journeys.map(j => (j.fare && j.fare.totalCost != null) ? j.fare.totalCost : Infinity);
        const walks = journeys.map(j => (j.legs || []).filter(l => l.mode?.id === 'walking').reduce((s, l) => s + (l.duration || 0), 0));
        const idxFast = durations.indexOf(Math.min(...durations));
        const idxCheap = Math.min(...fares) < Infinity ? fares.indexOf(Math.min(...fares)) : -1;
        const idxLeast = walks.indexOf(Math.min(...walks));
        const validFares = fares.filter(f => Number.isFinite(f));
        const maxFare = validFares.length > 1 ? Math.max(...validFares) : 0;
        const tagFor = (i) => journeys[i]?.isCargoBike ? { cls: 'tag-best', label: 'Cargo bike · low-hill' }
            : i === idxFast ? { cls: 'tag-best', label: 'Fastest' }
            : i === idxCheap ? { cls: 'tag-cheapest', label: 'Cheapest' }
            : i === idxLeast ? { cls: 'tag-least', label: 'Least walking' } : null;

        const cards = journeys.map((journey, index) => {
            const tag = tagFor(index);
            const dep = new Date(journey.startDateTime);
            // Math.floor to match the ticker (app.js _startCountdownTicker) — Math.round
            // here made the number visibly jump by a minute one second after render.
            const leaveMins = Math.max(0, Math.floor((dep - new Date()) / 60000));
            const depStr = dep.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
            // Board slot's data-time is reused to resolve a live departure for this leg
            // (see _enrichJourneyPlatforms), so the "Leaves in" countdown can be upgraded
            // from the TfL schedule to the live estimate instead of silently disagreeing
            // with the Details screen.
            const arrStr = new Date(journey.arrivalDateTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
            const status = this.routeStatus(journey);
            const isBikeJourney = !!journey.isCargoBike || (journey.legs || []).some(l => l.mode?.id === 'cycle');
            const fareCost = (journey.fare && journey.fare.totalCost != null) ? journey.fare.totalCost : null;
            const fare = fareCost != null ? `£${(fareCost / 100).toFixed(2)}` : (isBikeJourney ? 'Free' : '—');
            const fareWin = fareCost != null ? this._londonFareWindow(dep.getTime()) : null;
            const fareWinPill = fareWin
                ? `<span class="fare-pill ${fareWin.isPeak ? 'peak' : 'offpeak'}">${fareWin.label}</span>` : '';
            const savingsPence = (fareCost != null && maxFare > fareCost && (maxFare - fareCost) >= 50) ? (maxFare - fareCost) : 0;
            const savingsPill = savingsPence
                ? `<span class="fare-save-pill">Saves £${(savingsPence / 100).toFixed(2)}</span>` : '';
            const walkTotal = walks[index];
            const cargoBar = journey.cargoMeta
                ? `<div class="cargo-meta-bar">
                    <span class="cargo-pill">${this.escapeHtml(journey.cargoMeta.km)} km</span>
                    <span class="cargo-pill">↑ ${journey.cargoMeta.ascendM}m climb</span>
                    <span class="cargo-pill">${this.escapeHtml(journey.cargoMeta.profileLabel)}</span>
                </div>` : '';
            // Where you board the first train + a live platform slot (filled async).
            const board = this._boardingLeg(journey);
            const busLineHint = board && board.busStop
                ? `<div class="route-bus-stop">${this._jIcon('bus', 14)} Catch <b>${this.escapeHtml(board.busStop.line || 'bus')}</b> at ${this.escapeHtml(board.busStop.stopName)}${board.busStop.stopLetter ? ` · <b class="rc-plat-badge">Stop ${this.escapeHtml(board.busStop.stopLetter)}</b>` : ''}</div>`
                : '';
            const usualPlat = board && board.station ? this._usualPlatformHint(board.station, board.dest, board.direction) : null;
            const initialPlatHtml = usualPlat ? ` · <b class="rc-plat-badge--usual" title="Usual platform for this direction — check station board">Usually P${this.escapeHtml(usualPlat)}</b>` : '';
            const boardLineLabel = board && board.lineName ? `<b>${this.escapeHtml(board.lineName)}</b> at ` : 'at ';
            const isFutureTrip = leaveMins > 90;
            const boardLine = board && board.station
                ? `${busLineHint}<div class="route-board">${this._jIcon('rail', 14)} Board ${boardLineLabel}<b>${this.escapeHtml(board.station)}</b><span class="jp-plat" data-fmt="short" data-lat="${board.lat}" data-lon="${board.lon}" data-stop-id="${this.escapeAttr(board.naptanId || '')}" data-mode="${this.escapeAttr(board.mode || '')}" data-line-id="${this.escapeAttr(board.lineId || '')}" data-station="${this.escapeAttr(board.station)}" data-time="${this.escapeAttr(board.time)}" data-dest="${this.escapeAttr(board.dest || '')}" data-direction="${this.escapeAttr(board.direction || '')}">${initialPlatHtml}</span></div>
                    ${isFutureTrip ? '' : `<div class="jp-next-trains" data-lat="${board.lat}" data-lon="${board.lon}" data-stop-id="${this.escapeAttr(board.naptanId || '')}" data-mode="${this.escapeAttr(board.mode || '')}" data-line-id="${this.escapeAttr(board.lineId || '')}" data-line-name="${this.escapeAttr(board.lineName || '')}" data-time="${this.escapeAttr(board.time)}" data-dest="${this.escapeAttr(board.dest || '')}" data-direction="${this.escapeAttr(board.direction || '')}" data-station="${this.escapeAttr(board.station)}"><div class="jp-nt-loading">${this._jIcon('rail', 14)} Checking live trains from ${this.escapeHtml(board.station)}…</div></div>`}`
                : busLineHint;
            const originShort = this._activeOriginLabel || (this.journeyOrigin === 'home' ? this.homeLabel() : 'Start');
            const firstWalkLeg = (journey.legs || []).find(l => l.mode?.id === 'walking');
            const firstWalkMin = firstWalkLeg ? Math.round(firstWalkLeg.duration || 0) : 0;
            const bikeDistKm = journey.cargoMeta?.km || (isBikeJourney ? (((journey.legs || []).reduce((s, l) => s + (Number(l.distance) || 0), 0)) / 1000).toFixed(1) : '');
            const visualTrack = typeof this._renderJourneyTrack === 'function'
                ? this._renderJourneyTrack({
                    from: originShort,
                    mid: isBikeJourney ? '' : (board?.station || ''),
                    to: destination,
                    mode: board?.mode === 'bus' ? 'bus' : 'rail',
                    walkMins: firstWalkMin,
                    isBike: isBikeJourney,
                    isLive: false
                }) : '';
            return `
                <div class="route-card ${tag ? tag.cls : ''}" data-index="${index}" role="button" tabindex="0">
                    ${tag ? `<span class="route-tag">${tag.label}</span>` : ''}
                    <div class="route-top">
                        <div>
                            <div class="route-time"><span class="rt-num">${journey.duration}</span><span class="rt-unit">min</span></div>
                            <div class="route-time-label">Total time</div>
                        </div>
                        ${status.label ? `<span class="route-status ${status.cls}">${status.label}</span>` : ''}
                    </div>
                    ${visualTrack}
                    <div class="route-modes">${this.buildModeStrip(journey, board, usualPlat)}</div>
                    ${cargoBar}
                    ${boardLine}
                    <div class="route-meta">Leave ${leaveMins > 90
                        // Far ahead (e.g. planning tonight for the morning): a clock time,
                        // not "in 1449 min". No data-due, so the ticker leaves it alone.
                        ? `<b class="route-leave-mins" data-sched-due="${dep.getTime()}">at ${depStr}${dep.toDateString() !== new Date().toDateString() ? ' tomorrow' : ''}</b>`
                        : `<b class="route-leave-mins" data-due="${dep.getTime()}" data-sched-due="${dep.getTime()}" data-zero="now" data-prefix="in ">${leaveMins <= 0 ? 'now' : 'in ' + leaveMins + ' min'}</b>`} <span class="route-leave-tag sched" data-role="route-leave-tag">sched</span> · <span class="route-dep-time">${depStr}</span>–${arrStr}</div>
                    <div class="route-foot">
                        <span class="route-foot-item">${fare}${fareWinPill}${savingsPill}</span>
                        <span class="route-foot-item">${isBikeJourney && Number(bikeDistKm) > 0 ? `${this._jIcon('cargo-bike', 14)} ${this.escapeHtml(bikeDistKm)} km` : `${this._jIcon('walk', 13)} ${walkTotal} min`}</span>
                        <span class="route-foot-item">›  Details</span>
                    </div>
                </div>`;
        }).join('');

        container.style.display = 'block';
        container.innerHTML = cards;
        const refreshBtn = document.getElementById('journey-refresh-btn');
        if (refreshBtn) refreshBtn.hidden = false;

        // Jump straight to the best routes (they render below the fold on a phone) —
        // skipped when re-rendering a restored/cached result set on boot.
        if (!opts.fromCache && !document.getElementById('filter-strip')?.classList.contains('open')) {
            const head = document.querySelector('#screen-plan .section-head') || container;
            head.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }

        // Fill live platform numbers on the cards (async, non-blocking).
        this._enrichJourneyPlatforms();

        // Draw fastest on the map (no auto-scroll)
        this.drawJourneyRoute(journeys[idxFast >= 0 ? idxFast : 0]);

        container.querySelectorAll('.route-card').forEach(card => {
            card.addEventListener('click', () => {
                const idx = parseInt(card.dataset.index, 10);
                if (!isNaN(idx) && journeys[idx]) this.showJourneyDetail(journeys[idx], destination);
            });
        });

        // Re-apply any active duration constraint to the freshly-rendered cards
        // (a replan/restore replaces the cards, so the highlight would otherwise
        // silently drop even though journeyMaxDuration is still set).
        this._applyDurationConstraintToCards();
    }

    routeStatus(journey) {
        let cls = 'ok';
        (journey.legs || []).forEach(leg => {
            const name = (leg.routeOptions?.[0]?.name || '').toLowerCase();
            const st = this.lineStatusData ? this.lineStatusData[name] : null;
            if (st && st !== 'Good Service') {
                if (/sever|suspend|closed|part/i.test(st)) cls = 'bad';
                else if (cls !== 'bad') cls = 'warn';
            }
        });
        // Quieter by design: a chip for every journey (even "On time") is noise
        // once one local line (e.g. Southeastern) is running "Minor delays" —
        // every route on it lit up. Only surface a chip when there's something
        // to say; good service on every leg used means no chip at all.
        return { cls, label: cls === 'warn' ? 'Minor delays' : cls === 'bad' ? 'Disruption' : null };
    }

    buildModeStrip(journey, board = null, usualPlat = null) {
        const RAIL_MODES = ['national-rail', 'overground', 'elizabeth-line', 'tflrail', 'tube', 'dlr', 'tram'];
        const parts = [];
        let railLegSeen = false;
        (journey.legs || []).forEach(leg => {
            const mode = leg.mode?.id || 'walking';
            const dur = leg.duration || 0;
            if (mode === 'walking') {
                if (dur >= 1) parts.push(`<span class="route-mode-seg">${this._jIcon('walk', 13)} ${dur} min</span>`);
            } else if (mode === 'cycle') {
                parts.push(`<span class="route-mode-seg">${this._jIcon('cargo-bike', 14)} ${dur} min</span>`);
            } else if (mode === 'bus') {
                const line = leg.routeOptions?.[0]?.name || '';
                parts.push(`<span class="route-mode-seg"><span class="bus-badge">${this.escapeHtml(line)}</span> Bus</span>`);
            } else {
                const line = leg.routeOptions?.[0]?.name || mode;
                if (!railLegSeen && RAIL_MODES.includes(mode)) {
                    railLegSeen = true;
                    const platSeed = usualPlat ? `<b class="rc-plat-badge--usual">P${this.escapeHtml(usualPlat)}</b>` : '';
                    parts.push(`<span class="route-mode-seg">${this._routeRoundel(mode)} ${this.escapeHtml(line)}<span class="jp-strip-plat">${platSeed}</span></span>`);
                } else {
                    const dp = leg.departurePoint || {};
                    const stopId = dp.naptanId || dp.individualStopId || dp.id || '';
                    const lineId = leg.routeOptions?.[0]?.lineIdentifier?.id || '';
                    const freqSlot = (stopId && ['tube', 'overground', 'dlr', 'elizabeth-line', 'tram'].includes(mode))
                        ? `<span class="jp-leg-freq" data-stop-id="${this.escapeAttr(stopId)}" data-line-id="${this.escapeAttr(lineId)}" data-mode="${this.escapeAttr(mode)}"></span>`
                        : '';
                    parts.push(`<span class="route-mode-seg">${this._routeRoundel(mode)} ${this.escapeHtml(line)}${freqSlot}</span>`);
                }
            }
        });
        return parts.join('<span class="route-sep">›</span>') || `<span class="route-mode-seg">${this._jIcon('walk', 13)} Walk</span>`;
    }

    _routeRoundel(mode) {
        const cls = mode === 'tube' ? 'tube' : mode === 'overground' ? 'overground'
            : mode === 'dlr' ? 'dlr' : mode === 'elizabeth-line' ? 'elizabeth' : 'rail';
        return `<span class="roundel ${cls}"></span>`;
    }

    // Warm each rail leg's origin station on the Darwin backend and fill in the
    // platform number, matched by scheduled departure time. Runs after the journey
    // card renders so it never blocks the UI. Leaves the slot blank if the backend
    // has no live board for that station yet (it warms on first request).
    _usualPlatformHint(stationName, dest = '', direction = '') {
        const st = String(stationName || '').toLowerCase();
        const toward = `${dest || ''} ${direction || ''}`.toLowerCase();
        if (!st || !toward) return null;
        if (st.includes('penge east')) {
            if (/victoria|brixton|herne hill|sydenham hill|west dulwich|london|blackfriars|city thameslink|st pancras/.test(toward)) return '1';
            if (/orpington|beckenham|bromley|kent house|shortlands|bickley|sevenoaks|dover|ramsgate/.test(toward)) return '2';
        }
        if (st.includes('penge west') || st.includes('anerley')) {
            if (/london bridge|highbury|dalston|canada water|forest hill|new cross|shoreditch|whitechapel|victoria/.test(toward)) return '1';
            if (/croydon|crystal palace|norwood|sutton|caterham|tattenham|coulsdon|epsom/.test(toward)) return '2';
        }
        return null;
    }

    async _fetchLiveBoardForSlot({ lat, lon, stopId, mode, lineId, station }) {
        const darwinModes = ['national-rail', 'overground', 'elizabeth-line', 'tflrail'];
        let darwinResult = { error: false, departures: [] };
        if (darwinModes.includes(mode)) {
            darwinResult = await this._fetchNationalRailBoard(lat, lon, { name: station, id: stopId });
        }
        if (!darwinResult.error && darwinResult.departures.length) {
            return { ...darwinResult, source: 'darwin' };
        }
        if (stopId) {
            try {
                const tfl = await this._fetchStopArrivals(stopId);
                const filtered = lineId
                    ? tfl.filter(d => !d.lineId || d.lineId.toLowerCase() === lineId.toLowerCase() || (d.line || '').toLowerCase().includes(lineId.toLowerCase()))
                    : tfl;
                const rows = (filtered.length ? filtered : tfl).map(d => ({
                    destination: d.dest || d.destName || 'Train',
                    dest: d.dest || d.destName || 'Train',
                    platform: d.platform || '-',
                    platformDir: d.platformDir || '',
                    line: d.line || '',
                    lineId: d.lineId || '',
                    scheduledTime: d.scheduledTime || '',
                    expectedTime: d.expectedTime || d.scheduledTime || '',
                    mins: d.mins,
                    due: d.due,
                    cancelled: !!d.cancelled
                }));
                if (rows.length) return { error: false, departures: rows, source: 'tfl' };
            } catch (e) { /* fall through */ }
        }
        return { ...darwinResult, source: 'darwin' };
    }

    async _enrichJourneyPlatforms() {
        const toMins = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
        const slots = [...document.querySelectorAll('.jp-plat[data-lat]')];
        const nextTrainSlots = [...document.querySelectorAll('.jp-next-trains[data-lat]')];
        const boardCache = new Map();
        const fetchBoard = (lat, lon, meta = {}) => {
            const key = `${lat},${lon},${meta.stopId || ''},${meta.mode || ''}`;
            if (!boardCache.has(key)) boardCache.set(key, this._fetchLiveBoardForSlot({ lat, lon, ...meta }));
            return boardCache.get(key);
        };
        const helper = globalThis.JourneyGuidance;
        await Promise.all(slots.map(async slot => {
            const { lat, lon, time, fmt, dest, direction, station, stopId, mode, lineId } = slot.dataset;
            if (!lat || !lon || !time) return;
            try {
                const board = await fetchBoard(lat, lon, { stopId, mode, lineId, station });
                const deps = board.error ? [] : board.departures;
                const withPlat = deps.filter(d => d.platform && d.platform !== '-');
                if (withPlat.length) {
                    let plat = withPlat.find(d => d.scheduledTime === time);
                    if (!plat && withPlat.some(d => d.scheduledTime)) {
                        const timed = withPlat.filter(d => d.scheduledTime);
                        const target = toMins(time);
                        timed.sort((a, b) => Math.abs(toMins(a.scheduledTime) - target) - Math.abs(toMins(b.scheduledTime) - target));
                        if (Math.abs(toMins(timed[0].scheduledTime) - target) <= 4) plat = timed[0];
                    }
                    if (!plat && (dest || direction)) {
                        plat = withPlat.find(d => this._journeyNamesMatch(d.destination || d.dest, dest) || this._journeyNamesMatch(d.destination || d.dest, direction));
                    }
                    if (!plat && board.source === 'tfl') plat = withPlat[0];
                    if (plat) {
                        const p = this.escapeHtml(String(plat.platform));
                        slot.innerHTML = fmt === 'short'
                            ? ` · <b class="rc-plat-badge">P${p}</b>`
                            : ` · <b class="tl-plat-badge">Platform ${p}</b>`;
                        if (fmt === 'short') {
                            const stripPlat = slot.closest('.route-card')?.querySelector('.jp-strip-plat');
                            if (stripPlat) stripPlat.innerHTML = `<b class="rc-plat-badge">P${p}</b>`;
                        }
                    }
                } else {
                    const usual = this._usualPlatformHint(station, dest, direction);
                    if (usual) {
                        const p = this.escapeHtml(usual);
                        slot.innerHTML = fmt === 'short'
                            ? ` · <b class="rc-plat-badge--usual" title="Usual platform for this direction — check station board">Usually P${p}</b>`
                            : ` · <b class="rc-plat-badge--usual">Usually Platform ${p} · check board</b>`;
                    }
                }
                if (fmt === 'short' && helper && typeof helper.selectConfidentDeparture === 'function') {
                    const now = Date.now();
                    const confident = helper.selectConfidentDeparture(deps.filter(d => !d.forecastStatus || d.forecastStatus === 'forecast'), time, dest, now);
                    if (confident) {
                        const resolvedBoard = helper.resolveBoardDeparture(confident, now);
                        if ((resolvedBoard.source === 'live' || resolvedBoard.source === 'live-mins') && Number.isFinite(resolvedBoard.epochMs)) {
                            const card = slot.closest('.route-card');
                            const leaveEl = card && card.querySelector('.route-leave-mins');
                            const scheduleEpoch = leaveEl ? +leaveEl.dataset.schedDue : NaN;
                            const resolved = typeof helper.resolveLeaveCountdown === 'function'
                                ? helper.resolveLeaveCountdown(scheduleEpoch, resolvedBoard.epochMs)
                                : { epochMs: resolvedBoard.epochMs, source: 'live' };
                            if (resolved.source === 'live' && Number.isFinite(resolved.epochMs)) {
                                const tagEl = card && card.querySelector('[data-role="route-leave-tag"]');
                                const trainSched = toMins(confident.scheduledTime);
                                const trainLive = toMins(new Date(resolved.epochMs).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
                                let lateBy = trainLive - trainSched;
                                if (lateBy < -720) lateBy += 1440;
                                if (tagEl) {
                                    tagEl.textContent = lateBy >= 2 ? `train +${lateBy} min late` : 'live';
                                    tagEl.classList.remove('sched');
                                    tagEl.classList.add(lateBy >= 2 ? 'late' : 'live');
                                }
                            }
                        }
                    }
                }
            } catch (e) { /* leave slot blank on failure */ }
        }));
        await Promise.all([
            ...nextTrainSlots.map(slot => this._renderCardNextTrains(slot, fetchBoard)),
            ...this._enrichConnectingLegCadence()
        ]);
    }

    _enrichConnectingLegCadence() {
        const freqSlots = [...document.querySelectorAll('.jp-leg-freq[data-stop-id]')];
        const stopCache = new Map();
        return freqSlots.map(async slot => {
            const { stopId, lineId } = slot.dataset;
            if (!stopId) return;
            try {
                if (!stopCache.has(stopId)) stopCache.set(stopId, this._fetchStopArrivals(stopId).catch(() => []));
                const arrivals = await stopCache.get(stopId);
                const mine = lineId
                    ? arrivals.filter(a => !a.lineId || a.lineId.toLowerCase() === lineId.toLowerCase())
                    : arrivals;
                const freq = this._frequencyLabel((mine.length ? mine : arrivals).map(a => a.mins));
                if (freq && freq.everyMin > 0 && freq.everyMin <= 30) {
                    slot.textContent = `· ~${freq.everyMin}m`;
                    slot.title = `Runs about every ${freq.everyMin} min`;
                }
            } catch (_) { /* skip */ }
        });
    }

    async _renderCardNextTrains(slot, fetchBoard) {
        const { lat, lon, time, dest, direction, station, stopId, mode, lineId, lineName } = slot.dataset;
        if (!lat || !lon) return;
        const label = station || 'this station';
        const linePrefix = lineName ? `${lineName} ` : '';
        let board;
        try { board = await fetchBoard(lat, lon, { stopId, mode, lineId, station }); } catch (e) { board = { error: true, departures: [] }; }
        if (!board || board.error) {
            slot.innerHTML = `<div class="jp-nt-error">${this._jIcon('unavailable', 14)} Live trains from ${this.escapeHtml(label)} are unavailable right now — check the departure boards at the station.</div>`;
            return;
        }
        const now = Date.now();
        const plannedClock = this._clockMinutes(time);
        const matchForBoard = async (b) => {
            const all = Array.isArray(b?.departures) ? b.departures : [];
            const reachable = all.filter(d => {
                if (d.cancelled) return false;
                if (!Number.isFinite(plannedClock) || b.source === 'tfl') return true;
                let rel = this._clockMinutes(d.expectedTime || d.scheduledTime) - plannedClock;
                if (rel < -720) rel += 1440;
                return !Number.isFinite(rel) || rel >= -2;
            });
            let rel = b.source === 'darwin'
                ? await this._filterCompatibleDarwinDepartures(
                    reachable.slice(0, 8), { fromName: label, toName: dest, direction, plannedClock })
                : reachable.filter(d => this._journeyNamesMatch(d.destination || d.dest, dest) ||
                    this._journeyNamesMatch(d.destination || d.dest, direction) ||
                    (d.platformDir && direction && d.platformDir.toLowerCase().includes(direction.toLowerCase().split(' ')[0])));
            if (!rel.length) {
                rel = reachable.filter(d => this._journeyNamesMatch(d.destination || d.dest, dest) ||
                    this._journeyNamesMatch(d.destination || d.dest, direction));
            }
            if (!rel.length && b.source === 'tfl') {
                const resolvedPlat = slot.closest('.route-card')?.querySelector('.jp-plat .rc-plat-badge')?.textContent?.replace(/^P/i, '').trim()
                    || this._usualPlatformHint(label, dest, direction);
                const samePlat = resolvedPlat
                    ? reachable.filter(d => d.platform && String(d.platform) === String(resolvedPlat))
                    : [];
                rel = (samePlat.length ? samePlat : reachable).slice(0, 4);
            }
            return rel;
        };
        let relevant = await matchForBoard(board);
        // For Overground / Elizabeth / Tube / DLR legs where Darwin didn't match the
        // intermediate TfL destination, fall back to live TfL arrivals for that line.
        if (!relevant.length && board.source === 'darwin' && stopId && ['overground', 'elizabeth-line', 'tflrail', 'tube', 'dlr', 'tram'].includes(mode)) {
            const tflBoard = await this._fetchLiveBoardForSlot({ lat, lon, stopId, mode: 'tube', lineId, station });
            if (tflBoard && !tflBoard.error && tflBoard.departures.length) {
                board = tflBoard;
                relevant = await matchForBoard(tflBoard);
            }
        }
        if (!relevant.length) {
            const which = Number.isFinite(plannedClock) && time ? `your ${this.escapeHtml(time)} train` : 'your train';
            slot.innerHTML = `<div class="jp-nt-loading">${this._jIcon('rail', 14)} Live times for ${which} from ${this.escapeHtml(label)} will appear nearer departure.</div>`;
            return;
        }
        const shown = relevant.slice(0, 3);
        const minsList = relevant.map(d => Number.isFinite(d.mins) ? d.mins : this._minutesUntilClock(d.expectedTime || d.scheduledTime, now)).filter(Number.isFinite);
        const freq = this._frequencyLabel(minsList);
        const freqPill = freq && freq.everyMin > 0 && freq.everyMin <= 45
            ? `<span class="jp-nt-freq">Every ~${freq.everyMin} min</span>` : '';
        // If the card's boarding platform badge is still a "Usually" hint, upgrade it from the first live departure.
        const firstPlat = shown.find(d => d.platform && d.platform !== '-')?.platform;
        if (firstPlat) {
            const card = slot.closest('.route-card');
            const platSlot = card?.querySelector('.jp-plat');
            if (platSlot && (!platSlot.querySelector('.rc-plat-badge'))) {
                const p = this.escapeHtml(String(firstPlat));
                platSlot.innerHTML = ` · <b class="rc-plat-badge">P${p}</b>`;
                const stripPlat = card?.querySelector('.jp-strip-plat');
                if (stripPlat) stripPlat.innerHTML = `<b class="rc-plat-badge">P${p}</b>`;
            }
        }
        const rows = shown.map(d => {
            const mins = Number.isFinite(d.mins) ? d.mins : this._minutesUntilClock(d.expectedTime || d.scheduledTime, now);
            const dueEpoch = Number.isFinite(d.due) ? d.due : (Number.isFinite(mins) ? now + mins * 60000 : null);
            const cancelled = !!d.cancelled;
            const delayed = !cancelled && d.expectedTime && d.scheduledTime && d.expectedTime !== d.scheduledTime;
            let lateBy = delayed ? this._clockMinutes(d.expectedTime) - this._clockMinutes(d.scheduledTime) : 0;
            if (lateBy < -720) lateBy += 1440;
            const scheduledOnly = ['delayed_no_estimate', 'no_information'].includes(d.forecastStatus);
            const statusHtml = cancelled ? '<span class="jp-nt-status cancelled">Cancelled</span>'
                : scheduledOnly ? `<span class="jp-nt-status">${d.delayed ? 'Delayed · no estimate' : 'Scheduled'}</span>`
                : delayed ? `<span class="jp-nt-status delayed">${lateBy > 0 ? '+' + lateBy + ' min' : 'Delayed'}</span>` : '';
            const clockStr = d.expectedTime || d.scheduledTime || (dueEpoch ? new Date(dueEpoch).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
            const clockHtml = clockStr ? `<span class="jp-nt-clock">${this.escapeHtml(clockStr)}</span>` : '';
            const platform = (d.platform && d.platform !== '-') ? ` · <b class="rc-plat-badge">P${this.escapeHtml(String(d.platform))}</b>` : '';
            const timeHtml = (!cancelled && !scheduledOnly && dueEpoch != null)
                ? `<b class="jp-nt-mins" data-due="${dueEpoch}" data-zero="Now" data-prefix="in ">${mins <= 0 ? 'Now' : 'in ' + mins + ' min'}</b>`
                : `<b class="jp-nt-mins">${this.escapeHtml(d.scheduledTime || '')}</b>`;
            return `<div class="jp-nt-row${cancelled ? ' cancelled' : ''}">
                <span class="jp-nt-dest">${clockHtml}${this.escapeHtml(d.destination || d.dest || 'Train')}${platform}</span>
                ${statusHtml}
                ${timeHtml}
            </div>`;
        }).join('');
        const headIcon = this._jIcon(mode === 'tube' ? 'tube' : 'rail', 14);
        const headText = mode === 'tube'
            ? `Next ${shown.length} ${linePrefix}from ${label}`
            : `Next ${shown.length} ${linePrefix}from ${label} · If you miss this`;
        slot.innerHTML = `<div class="jp-nt-head">${headIcon} ${this.escapeHtml(headText)}${freqPill}${board.provider === 'Trainiac' ? ' · via Trainiac' : ''}</div><div class="jp-nt-list">${rows}</div>`;
    }

    // Replace a journey's scheduled bus-leg time with the live next arrivals of that
    // line at the boarding stop, plus a "Track ›" link to the live tracker.
    async _enrichBusLegs() {
        const slots = [...document.querySelectorAll('.jp-bus[data-stop]')];
        const auth = this._tflAuth();
        const cache = new Map();
        await Promise.all(slots.map(async slot => {
            const { stop, line } = slot.dataset;
            if (!stop || !line) return;
            try {
                if (!cache.has(stop)) {
                    cache.set(stop, fetch(`https://api.tfl.gov.uk/StopPoint/${encodeURIComponent(stop)}/Arrivals${auth}`)
                        .then(r => r.ok ? r.json() : []).catch(() => []));
                }
                const all = await cache.get(stop);
                const mine = (Array.isArray(all) ? all : [])
                    .filter(a => (a.lineName || '') === line)
                    .sort((a, b) => (a.timeToStation || 0) - (b.timeToStation || 0));
                if (!mine.length) return;
                const soon = mine.slice(0, 2).map(a => Math.round((a.timeToStation || 0) / 60));
                const v = mine[0].vehicleId;
                const trackAttr = v ? ` data-vehicle="${this.escapeAttr(v)}" data-line="${this.escapeAttr(line)}" data-lineid="${this.escapeAttr(mine[0].lineId || '')}" data-dest="${this.escapeAttr(mine[0].destinationName || '')}" data-stopid="${this.escapeAttr(stop)}"` : '';
                slot.innerHTML = ` · <b class="jp-bus-live">next ${soon[0] <= 0 ? 'due' : soon[0] + ' min'}${soon[1] != null ? ' · then ' + soon[1] + ' min' : ''}</b>`
                    + (v ? ` <button class="jp-bus-track"${trackAttr}>Track ›</button>` : '');
                const tb = slot.querySelector('.jp-bus-track');
                if (tb) tb.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    const d = tb.dataset;
                    this.openBusTracker({ vehicleId: d.vehicle, line: d.line, lineId: d.lineid, dest: d.dest, stopId: d.stopid, stopName: '' });
                });
            } catch (e) { /* leave scheduled time */ }
        }));
    }

    // First Darwin-served rail leg of a journey: where the passenger boards a train
    // (the station + scheduled time we can resolve a live platform for). null if the
    // journey has no such leg (e.g. bus/tube only).
    _boardingLeg(journey) {
        const RAIL_MODES = ['national-rail', 'overground', 'elizabeth-line', 'tflrail', 'tube', 'dlr', 'tram'];
        const legs = journey.legs || [];
        const busLeg = legs.find(l => l.mode?.id === 'bus' && l.departurePoint);
        const busStop = busLeg ? {
            line: busLeg.routeOptions?.[0]?.name || '',
            stopName: this.cleanStationName(busLeg.departurePoint.commonName || ''),
            stopLetter: (busLeg.departurePoint.stopLetter || busLeg.departurePoint.platformName || '').replace(/^Stop\s+/i, '').trim()
        } : null;
        const leg = legs.find(l =>
            RAIL_MODES.includes(l.mode?.id) && l.departurePoint &&
            Number.isFinite(l.departurePoint.lat) && Number.isFinite(l.departurePoint.lon));
        if (!leg) return busStop ? { station: '', busStop } : null;
        const dp = leg.departurePoint;
        const time = leg.departureTime
            ? new Date(leg.departureTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
        const dest = this.cleanStationName((leg.arrivalPoint && leg.arrivalPoint.commonName) || '');
        const direction = (leg.routeOptions?.[0]?.direction || leg.routeOptions?.[0]?.directions?.[0] || leg.routeOptions?.[0]?.destination || '');
        const naptanId = dp.naptanId || dp.individualStopId || dp.id || '';
        const lineId = leg.routeOptions?.[0]?.lineIdentifier?.id || '';
        const lineName = leg.routeOptions?.[0]?.name || '';
        return { station: this.cleanStationName(dp.commonName || ''), lat: dp.lat, lon: dp.lon, naptanId, mode: leg.mode?.id || '', lineId, lineName, time, dest, direction, busStop };
    }

    _applyMapFrame() {
        const f = this._mapFrame;
        if (!this.map || !f) return;
        const size = this.map.getSize();
        if (!size.x || !size.y) return;   // still hidden — showScreen re-applies
        if (f.bounds) this.map.fitBounds(L.latLngBounds(f.bounds).pad(0.2), { maxZoom: 15 });
        else this.map.setView(f.center, 14);
    }

    _buildGpxDataUrl(journey, destination) {
        const legs = typeof JourneyGuidance !== 'undefined' && typeof JourneyGuidance.journeyMapLegs === 'function'
            ? JourneyGuidance.journeyMapLegs(journey) : [];
        const pts = legs.flatMap(l => l.points || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
        if (!pts.length) return '';
        const name = String(destination || 'Journey Bike Route').replace(/[<>&"]/g, '');
        const trkpts = pts.map(([lat, lon]) => `<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"></trkpt>`).join('');
        const xml = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Journey London Transit" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${name}</name><trkseg>${trkpts}</trkseg></trk></gpx>`;
        return `data:application/gpx+xml;charset=utf-8,${encodeURIComponent(xml)}`;
    }

    showJourneyDetail(journey, destination, { returnScreen = 'plan', originLabel } = {}) {
        const content = document.getElementById('journey-detail-content');
        if (!content) return;
        this._clearJourneyDetailRefresh();
        this._detailMapObserver?.disconnect();
        if (this._detailMap) { this._detailMap.remove(); this._detailMap = null; }
        this.drawJourneyRoute(journey, false);

        const atHome = this.journeyOrigin === 'here' && this.currentLocation &&
            this._isNearHome(this.currentLocation.lat, this.currentLocation.lon);
        this._journeyReturnScreen = returnScreen === 'tube' ? 'tube' : 'plan';
        const fromLabel = originLabel || this._activeOriginLabel || (this.journeyOrigin === 'here' && !atHome ? 'Here' : (this.home.label || 'Home'));
        this._journeyDetailOrigin = fromLabel;
        this._lastDestination = destination;
        const overview = JourneyGuidance.journeyOverview(journey);
        const londonTime = value => Number.isFinite(value) ? new Date(value).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }) : 'Unavailable';
        const arrStr = londonTime(overview.arrival);
        const travelDate = Number.isFinite(overview.departure) ? new Date(overview.departure).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' }) : 'Date unavailable';
        const status = this.routeStatus(journey);
        const fare = (journey.fare && journey.fare.totalCost != null) ? `£${(journey.fare.totalCost / 100).toFixed(2)}` : '—';
        const legs = journey.legs || [];
        const walkTotal = overview.walking;
        const serviceCount = overview.services;
        const distance = overview.walkingDistance === null ? 'Unavailable' : overview.walkingDistance >= 1000 ? `${(overview.walkingDistance / 1000).toFixed(1)} km` : `${Math.round(overview.walkingDistance)} m`;

        const guidance = this._buildJourneyGuidance(legs, destination);
        const steps = this._renderGuidedJourney(guidance, destination);

        const insights = [];
        const detailFareWin = Number.isFinite(overview.departure) ? this._londonFareWindow(overview.departure) : this._londonFareWindow();
        if (detailFareWin.waitForOffPeakMins && !journey.isCargoBike) {
            insights.push(`<div class="jd-insight" style="background:var(--amber-soft);color:var(--amber)">${this._jIcon('clock', 14)} <span class="jd-i-body"><b>Off-peak starts in ${detailFareWin.waitForOffPeakMins} min (${detailFareWin.nextOffPeakClock})</b> — waiting may drop your contactless fare.</span></div>`);
        }
        if (status.cls !== 'ok') insights.push(`<div class="jd-insight" style="background:var(--amber-soft);color:var(--amber)">${this._jIcon('alert', 14)} <span class="jd-i-body"><b>${status.label}</b> on part of this route.</span></div>`);
        if (this.currentWeather && this.currentWeather.rainChance >= 50 && walkTotal >= 3) {
            insights.push(`<div class="jd-insight info">${this._jIcon('alert', 14)} <span class="jd-i-body"><b>Rain likely</b> — ${this.currentWeather.rainChance}% chance, allow extra time walking.</span></div>`);
        }
        const firstLeg = legs[0], lastLeg = legs.at(-1);
        const isBikeRoute = !!journey.isCargoBike || legs.some(l => l.mode?.id === 'cycle');
        const gmapsBikeUrl = journey.cargoMeta?.gmapsUrl || (isBikeRoute && firstLeg?.departurePoint?.lat && lastLeg?.arrivalPoint?.lat
            ? `https://www.google.com/maps/dir/?api=1&origin=${firstLeg.departurePoint.lat},${firstLeg.departurePoint.lon}&destination=${lastLeg.arrivalPoint.lat},${lastLeg.arrivalPoint.lon}&travelmode=bicycling` : '');
        const gpxHref = journey.cargoMeta?.gpxUrl || (isBikeRoute ? this._buildGpxDataUrl(journey, destination) : '');
        const cargoExportHtml = isBikeRoute
            ? `<div class="cargo-export-row">
                ${gpxHref ? `<a class="cargo-export-btn primary" href="${this.escapeAttr(gpxHref)}" download="journey-cargo-bike.gpx" rel="noopener">Download GPX (Beeline / Komoot)</a>` : ''}
                ${gmapsBikeUrl ? `<a class="cargo-export-btn" href="${this.escapeAttr(gmapsBikeUrl)}" target="_blank" rel="noopener noreferrer">Google Maps (Bike) ↗</a>` : ''}
            </div>` : '';

        const shortStopLbl = s => String(s || '').replace(/\s+(Rail|Railway|Underground|Overground|DLR)\s+Station$/i, '').replace(/\s+Station$/i, '').trim();
        const multiLegStrip = (() => {
            const pts = [];
            const items = [];
            legs.forEach((l, i) => {
                const m = l.mode?.id || 'walking';
                const dur = Math.round(l.duration || 0);
                const fromNm = shortStopLbl(i === 0 ? fromLabel : (l.departurePoint?.commonName || ''));
                const toNm = shortStopLbl(i === legs.length - 1 ? destination : (l.arrivalPoint?.commonName || ''));
                if (i === 0) pts.push(fromNm);
                const label = m === 'walking' ? `Walk ${dur}m`
                    : m === 'cycle' ? `Bike ${dur}m`
                    : `${l.routeOptions?.[0]?.name || this._modeLabel(m)} ${dur}m`;
                items.push({ mode: m, label, toNm });
            });
            if (!items.length) return '';
            return `<div class="jd-schematic${items.length >= 3 ? ' compact' : ''}" aria-hidden="true">
                <div class="jds-node-col"><span class="jds-lbl">${this.escapeHtml(pts[0] || fromLabel)}</span><span class="jds-dot"></span></div>
                ${items.map(it => {
                    const isW = it.mode === 'walking';
                    const isB = it.mode === 'cycle';
                    const ico = isW ? '' : `<span class="jds-veh">${this._jIcon(isB ? 'cargo-bike' : it.mode === 'bus' ? 'bus' : 'rail', 13)}</span>`;
                    return `<div class="jds-seg${isW ? ' walk' : ''}${isB ? ' bike' : ''}"><span class="jds-rail">${ico}</span><span class="jds-sub">${this.escapeHtml(it.label)}</span></div>
                    <div class="jds-node-col"><span class="jds-lbl">${this.escapeHtml(it.toNm)}</span><span class="jds-dot"></span></div>`;
                }).join('')}
            </div>`;
        })();
        const mapSummaryRows = legs.map(l => {
            const m = l.mode?.id || 'walking';
            const dur = Math.round(l.duration || 0);
            const ico = this._jIcon(m === 'walking' ? 'walk' : m === 'cycle' ? 'cargo-bike' : m === 'bus' ? 'bus' : m === 'tube' ? 'tube' : 'rail', 14);
            const kindLbl = m === 'walking' ? 'WALK' : m === 'cycle' ? 'BIKE' : m === 'bus' ? `BUS ${l.routeOptions?.[0]?.name || ''}` : (l.routeOptions?.[0]?.name || 'TRAIN').toUpperCase();
            const fromNm = shortStopLbl(l.departurePoint?.commonName || fromLabel);
            const toNm = shortStopLbl(l.arrivalPoint?.commonName || destination);
            const stopsCnt = Array.isArray(l.path?.stopPoints) && l.path.stopPoints.length ? ` · ${l.path.stopPoints.length} stops` : '';
            const distBit = m === 'walking' && Number.isFinite(l.distance) && l.distance > 0 ? ` · ${Math.round(l.distance)} m` : stopsCnt;
            return `<div class="jd-map-sum-row"><span class="jd-ms-mode">${ico} <b>${this.escapeHtml(kindLbl)}</b></span><span class="jd-ms-od">${this.escapeHtml(fromNm)} → ${this.escapeHtml(toNm)}</span><span class="jd-ms-meta">${dur} min${this.escapeHtml(distBit)}</span></div>`;
        }).join('');
        const depClockStr = londonTime(overview.departure);

        content.innerHTML = `
            <div class="jd-summary ed-screen-hero">
                <span class="ed-coral-arc" aria-hidden="true"></span>
                <h2 class="ed-display jd-hero-title">YOUR ROUTE</h2>
                <div class="jd-route">
                    <span class="jd-od">${this._jIcon('pin', 15)} ${this.escapeHtml(fromLabel)} → ${this.escapeHtml(destination)}</span>
                    ${status.label ? `<span class="route-status ${status.cls}">${this.escapeHtml(status.label)}</span>` : ''}
                </div>
                <div class="jd-metrics-row1">
                    <span class="jd-plan-pill">${journey.isCargoBike ? 'CARGO BIKE' : 'PLANNED'}</span>
                    <span class="jd-total">${overview.duration ?? '—'}<span class="u"> MIN</span></span>
                    <span class="jd-arrive">ARRIVE<b>${arrStr}</b></span>
                    <span class="jd-arrive">${journey.isCargoBike ? 'CLIMB' : `${detailFareWin.label.toUpperCase()}`}<b>${journey.cargoMeta ? `↑ ${journey.cargoMeta.ascendM}m` : (journey.isCargoBike ? 'FREE' : fare)}</b></span>
                </div>
                <div class="jd-metrics-row2">
                    <span>${this._jIcon(journey.cargoMeta ? 'cargo-bike' : 'walk', 14)} ${journey.cargoMeta ? `${this.escapeHtml(journey.cargoMeta.km)} km` : `${distance} walk`}</span>
                    <span>${this._jIcon('rail', 14)} ${serviceCount} service${serviceCount === 1 ? '' : 's'}</span>
                    <span>DEPART <b>${this.escapeHtml(depClockStr)}</b></span>
                </div>
                <div class="jd-eyebrow-note">${journey.isCargoBike ? 'Cargo bike · low-hill (BRouter)' : 'Planned itinerary'} · ${travelDate} London time</div>
                ${multiLegStrip}
                ${cargoExportHtml}
            </div>
            ${insights.join('')}
            <div class="jd-view-switch" aria-label="Journey view">
                <button type="button" id="jd-view-journey" aria-pressed="true" aria-controls="jd-itinerary">${this._jIcon('route', 15)} Journey</button>
                <button type="button" id="jd-view-map" aria-pressed="false" aria-controls="jd-map-panel">${this._jIcon('map', 15)} Route map</button>
            </div>
            <section id="jd-map-panel" class="jd-map-panel" hidden aria-label="Route map">
                <div id="jd-map" class="jd-map" aria-label="Planned route and numbered stops"></div>
                <div class="jd-map-footer"><button type="button" id="jd-map-fit">Fit whole route</button><span>Dashed lines: walking or approximate connections. Not vehicle tracking.</span></div>
                <p id="jd-map-status" role="status" class="origin-note"></p>
                <div class="jd-map-summary">
                    <div class="ed-sec-kicker">ITINERARY SUMMARY</div>
                    ${mapSummaryRows}
                    <div class="jd-map-sum-foot"><span>${this._jIcon('clock', 13)} TOTAL <b>${overview.duration ?? '—'} MIN</b></span><span>ARRIVE <b>${arrStr}</b></span><span><b>${journey.isCargoBike ? 'FREE' : `${fare} ${detailFareWin.label}`}</b></span></div>
                </div>
            </section>
            <section id="jd-itinerary">
            <p class="jd-flow-hint">Numbered steps show the planned order, not completed travel. Check matched live departures and station displays before boarding.</p>
            <div class="journey-live-announcement" id="journey-live-announcement" role="status" aria-live="polite" aria-atomic="true"></div>
            <div class="timeline journey-guidance">${steps}</div>
            </section>
            <div class="jd-actions">
                <button type="button" class="jd-act primary" id="jd-start-live">${this._jIcon('route', 16)} Start journey →</button>
                <div class="jd-sub-actions">
                    <button type="button" class="jd-sub-btn" id="jd-return">${this._jIcon('swap', 14)} Return</button>
                    <button type="button" class="jd-sub-btn" id="jd-share">${this._jIcon('share', 14)} Share</button>
                    <button type="button" class="jd-sub-btn" id="jd-save">${this._jIcon('bookmark', 14)} Save</button>
                </div>
            </div>
            <span id="jd-share-status" class="journey-live-announcement" role="status" aria-live="polite"></span>`;

        for (const view of ['journey', 'map']) document.getElementById(`jd-view-${view}`)?.addEventListener('click', () => {
            const mapView = view === 'map';
            document.getElementById('jd-map-panel').hidden = !mapView;
            document.getElementById('jd-itinerary').hidden = mapView;
            document.getElementById('jd-view-journey').setAttribute('aria-pressed', String(!mapView));
            document.getElementById('jd-view-map').setAttribute('aria-pressed', String(mapView));
            if (mapView) this._showJourneyMap(journey);
        });

        const saveBtn = document.getElementById('jd-save');
        if (saveBtn) saveBtn.addEventListener('click', () => {
            this.saveFavouriteJourney(destination);
            saveBtn.textContent = '✓ Saved';
        });
        const returnBtn = document.getElementById('jd-return');
        if (returnBtn) returnBtn.addEventListener('click', () => this.planReturnJourney(journey, destination, fromLabel));
        const shareBtn = document.getElementById('jd-share');
        const shareStatus = document.getElementById('jd-share-status');
        if (shareBtn) shareBtn.addEventListener('click', () => {
            const summary = JourneyGuidance.formatJourneyShareText({ origin: fromLabel, destination, journey });
            this._shareJourneySummary(summary, shareBtn, shareStatus);
        });
        const startBtn = document.getElementById('jd-start-live');
        if (startBtn) startBtn.addEventListener('click', () => this.startLiveJourney());

        // Record which journey this is, AND which result set it came from, so Back
        // (popstate) can restore this exact detail view from _lastJourneys without
        // re-fetching — and refuse to if _lastJourneys has since been replaced by a
        // new search/replan (a bare positional index would silently open the wrong
        // journey in that case).
        const journeyIndex = this._lastJourneys ? this._lastJourneys.indexOf(journey) : -1;
        this._journeyLiveIndex = journeyIndex;   // remembered so "End journey" can rebuild the same Back state
        this.showScreen('journey', { state: { journeyIndex, resultSetId: this._resultSetId, destination, returnScreen: this._journeyReturnScreen, originLabel: fromLabel } });
        this._activateJourneyDetail(guidance);
    }

    _showJourneyMap(journey) {
        const status = document.getElementById('jd-map-status');
        if (typeof L === 'undefined') { status.textContent = 'Map library unavailable. Your Journey tab still has the complete itinerary.'; return; }
        if (this._detailMap) { this._detailMapFit?.(); return; }
        const legs = JourneyGuidance.journeyMapLegs(journey);
        const points = legs.flatMap(l => l.points);
        if (!points.length) { status.textContent = 'No usable map geometry was supplied. Follow the Journey tab and station signs.'; return; }
        const map = this._detailMap = L.map('jd-map', { scrollWheelZoom: false });
        const useBikeTiles = !!journey.isCargoBike || (journey.legs || []).some(l => l.mode?.id === 'cycle');
        this._createMapTileLayer(map, () => { if (this._detailMap === map) status.textContent = 'Some map tiles could not load. Route steps remain available in Journey.'; }, useBikeTiles ? 'bike' : 'transit');
        const bounds = L.latLngBounds(points).pad(0.14);
        const fit = () => { map.invalidateSize(); map.fitBounds(bounds, { maxZoom: 16, padding: [32, 32] }); };
        this._detailMapFit = fit;
        let stop = 0;
        legs.forEach((leg, index) => {
            if (!leg.points.length) return;
            L.polyline(leg.points, { color: leg.mode === 'cycle' ? '#059669' : leg.mode === 'walking' ? '#638071' : '#1261ed', weight: 5, opacity: .92,
                dashArray: leg.mode === 'walking' || leg.approximate ? '6 8' : null }).addTo(map);
            if (!index) {
                L.marker(leg.points[0], { icon: L.divIcon({ className: 'journey-map-pin start', html: '1', iconSize: [28, 28], iconAnchor: [14, 14] }) })
                    .addTo(map).bindPopup(`Start: ${this.escapeHtml(this._activeOriginLabel || leg.from)}`);
                stop = 1;
            }
            L.marker(leg.points.at(-1), { icon: L.divIcon({ className: `journey-map-pin${index === legs.length - 1 ? ' finish' : ''}`, html: String(++stop), iconSize: [28, 28], iconAnchor: [14, 14] }) })
                .addTo(map).bindPopup(`${stop}. ${this.escapeHtml(index === legs.length - 1 ? this._lastDestination || leg.to : leg.to)}`);
        });
        status.textContent = legs.some(l => l.approximate) ? 'Some legs use approximate straight-line connections, not street-by-street directions.' : 'Provider route geometry. Walking is dashed. Tap numbered stops for names.';
        document.getElementById('jd-map-fit').onclick = fit;
        if (typeof ResizeObserver !== 'undefined') {
            this._detailMapObserver = new ResizeObserver(() => {
                if (this._detailMap === map && document.getElementById('jd-map')?.offsetWidth) fit();
            });
            this._detailMapObserver.observe(document.getElementById('jd-map'));
        }
        fit();
        setTimeout(fit, 160);
    }

    // Trim one journey to exactly what displayRouteOptions, showJourneyDetail,
    // _buildJourneyGuidance (+ journey-guidance.js's buildJourneyGuidance /
    // isThroughService), _enrichJourneyPlatforms, _enrichBusLegs, _boardingLeg and
    // drawJourneyRoute dereference. departurePoint/arrivalPoint/routeOptions/path
    // are kept whole (rather than picked apart field-by-field) because guidance.js
    // reads deep into them (routeOptions[].directions, path.stopPoints, etc.) and
    // a partial copy would silently re-break the same fidelity gap later.
    _tripJourneyForStorage(j) {
        return {
            duration: j.duration,
            startDateTime: j.startDateTime,
            arrivalDateTime: j.arrivalDateTime,
            fare: j.fare,
            legs: (j.legs || []).map(l => ({
                mode: l.mode,
                duration: l.duration,
                distance: l.distance,                 // walk-leg "N min · X m" detail
                departureTime: l.departureTime,
                arrivalTime: l.arrivalTime,
                departurePoint: l.departurePoint,
                arrivalPoint: l.arrivalPoint,
                routeOptions: l.routeOptions,
                path: l.path,
                // Through-service detection (journey-guidance.js isThroughService/
                // explicitThroughService/serviceIdentity) reads these off the leg
                // itself, not just off routeOptions — dropping them silently turns
                // "Stay on this service" into "Get off and change".
                isThroughService: l.isThroughService,
                throughService: l.throughService,
                vehicleId: l.vehicleId,
                serviceId: l.serviceId,
                rid: l.rid,
                trainId: l.trainId
            }))
        };
    }

    // Persist just enough of the last result set to survive a reload/app-switch.
    // TfL journey objects are large, so skip persisting entirely (rather than
    // throwing) if it's still too big or storage is unavailable — and if the full
    // set doesn't fit, prefer fewer journeys at FULL fidelity over more journeys
    // with fields silently dropped (a truncated set is obviously incomplete; a
    // degraded one looks fine and quietly gives wrong guidance).
    _persistJourneyState() {
        try {
            if (!this._lastJourneys || !this._lastJourneys.length) return;
            const CAP = 250000;
            let count = this._lastJourneys.length;
            let payload = null;
            while (count > 0) {
                const trimmed = this._lastJourneys.slice(0, count).map(j => this._tripJourneyForStorage(j));
                const candidate = JSON.stringify({
                    journeys: trimmed,
                    truncated: count < this._lastJourneys.length,
                    resultSetId: this._resultSetId,
                    destination: this._lastDestination,
                    originLabel: this._activeOriginLabel,
                    originChoice: this.journeyOrigin,
                    homeSignature: this.savedHome ? this._coordSig(this.savedHome.lat, this.savedHome.lon) : null,
                    maxDuration: this.journeyMaxDuration || 0,
                    ts: Date.now()
                });
                if (candidate.length <= CAP) { payload = candidate; break; }
                count -= 1;
            }
            if (!payload) return; // even a single journey doesn't fit — skip persisting
            sessionStorage.setItem('pengedash-journey-cache', payload);
        } catch (e) { /* quota, private mode, etc — just skip persisting */ }
    }

    // Re-render the last result set on boot if it's fresh enough. Never re-fetches.
    _restoreJourneyState() {
        try {
            const raw = sessionStorage.getItem('pengedash-journey-cache');
            if (!raw) return;
            const data = JSON.parse(raw);
            if (!data || !Array.isArray(data.journeys) || !data.journeys.length) return;
            if (!Number.isFinite(data.ts) || data.ts > Date.now() || Date.now() - data.ts > 10 * 60000) return;
            // A restored result must not sit under a different "From" selection.
            // Phone/custom origins need fresh selection after reload, not replayed GPS.
            if (this.journeyOrigin !== 'home' || data.originChoice !== 'home' || data.originLabel !== this.homeLabel() ||
                !this.savedHome || data.homeSignature !== this._coordSig(this.savedHome.lat, this.savedHome.lon)) return;
            if (data.journeys.some(j => {
                const start = JourneyGuidance.tflJourneyInstant(j.startDateTime);
                return !Number.isFinite(start) || start < Date.now();
            })) return;
            this._lastDestination = data.destination;
            this._activeOriginLabel = data.originLabel || null;
            this._hasSearched = true;
            this.journeyMaxDuration = Number.isFinite(data.maxDuration) ? data.maxDuration : 0;
            if (this.journeyMaxDuration) {
                document.querySelectorAll('#journey-duration-row .pill').forEach(p =>
                    p.classList.toggle('active', parseInt(p.dataset.max, 10) === this.journeyMaxDuration));
            }
            const input = document.getElementById('destination-input');
            if (input && data.destination) {
                input.value = data.destination;
                const clr = document.getElementById('destination-clear');
                if (clr) clr.style.display = 'flex';
            }
            this.displayRouteOptions(data.journeys, data.destination, {
                fromCache: true,
                checkedAt: data.ts,
                resultSetId: Number.isInteger(data.resultSetId) ? data.resultSetId : undefined
            });
            const updateTime = document.getElementById('journey-updated');
            if (updateTime) {
                updateTime.textContent = data.truncated
                    ? `${this.getTimeAgo(new Date(data.ts))} · showing fewer routes (restored)`
                    : this.getTimeAgo(new Date(data.ts));
            }
        } catch (e) { /* corrupt cache — ignore, plan screen just stays empty */ }
    }

    // The helper deliberately owns the interpretation of TfL legs. Keep a small
    // conservative fallback so an old cached shell still shows a usable itinerary.
    _buildJourneyGuidance(legs, destination) {
        const helper = globalThis.JourneyGuidance;
        if (helper && typeof helper.buildJourneyGuidance === 'function') {
            const built = helper.buildJourneyGuidance(legs, destination);
            if (built && Array.isArray(built.segments)) return { ...built, helper };
        }
        return {
            helper: null,
            segments: (legs || []).map((leg, index) => {
                const mode = leg.mode?.id || 'walking';
                const route = leg.routeOptions?.[0] || {};
                const point = leg.departurePoint || {};
                return {
                    index, original: leg, kind: mode === 'walking' ? 'walk' : 'ride', mode,
                    fromName: this.cleanStationName(point.commonName || 'your stop'),
                    toName: this.cleanStationName(leg.arrivalPoint?.commonName || destination),
                    departureTime: leg.departureTime, arrivalTime: leg.arrivalTime,
                    durationMinutes: leg.duration || 0, stopCount: leg.path?.stopPoints?.length || 0,
                    lines: route.name ? [{ id: route.id || route.name, name: route.name }] : [],
                    acceptedLineIds: route.id ? [route.id] : [], direction: route.direction || route.destination || '',
                    departureStopId: point.individualStopId || point.naptanId || point.id || '',
                    targetStopId: leg.arrivalPoint?.individualStopId || leg.arrivalPoint?.naptanId || leg.arrivalPoint?.id || '',
                    departureCoordinates: Number.isFinite(point.lat) && Number.isFinite(point.lon) ? { lat: point.lat, lon: point.lon } : null
                };
            })
        };
    }

    _isTransitSegment(segment) {
        return !!segment && !['walking', 'cycle', 'walk', 'transfer'].includes(segment.mode || segment.kind);
    }

    _lineClass(line) {
        const id = String(line?.id || line?.name || 'service').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        return `journey-line--${id || 'service'}`;
    }

    _departureClock(value) {
        if (/^\d{1,2}:\d{2}$/.test(String(value || ''))) return String(value).padStart(5, '0');
        const timestamp = globalThis.JourneyGuidance?.tflJourneyInstant(value);
        const date = Number.isFinite(timestamp) ? new Date(timestamp) : null;
        return date && !Number.isNaN(date.getTime())
            ? date.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }) : 'Scheduled time unavailable';
    }

    _renderGuidedJourney(guidance, destination) {
        const segments = guidance.segments || [];
        const helper = guidance.helper;
        const isThrough = (current, next) => !!(current && next && this._isTransitSegment(current) && this._isTransitSegment(next) &&
            ((helper && typeof helper.isThroughService === 'function' && helper.isThroughService(current, next)) ||
                next.kind === 'through-service' || next.kind === 'stay-on'));
        const previousTransit = index => {
            for (let i = index - 1; i >= 0; i--) if (this._isTransitSegment(segments[i])) return segments[i];
            return null;
        };
        const changeBefore = (segment, index) => {
            const previous = previousTransit(index);
            if (!previous) return '';
            if (index > 0 && isThrough(segments[index - 1], segment)) {
                return `<div class="journey-connector stay-on"><span aria-hidden="true">↳</span><div><b>Stay on this service</b><span>It continues towards ${this.escapeHtml(segment.toName || 'your destination')}.</span></div></div>`;
            }
            const allowance = helper && typeof helper.transferMinutes === 'function'
                ? helper.transferMinutes(previous, segment) : null;
            const allowanceText = Number.isFinite(+allowance) && +allowance > 0
                ? `${Math.round(+allowance)} min to change` : 'Allow time to change';
            const route = (segment.lines || []).map(line => line.name || line.id).filter(Boolean).join(' / ') || this._modeLabel(segment.mode);
            const direction = segment.direction ? `Towards ${segment.direction}` : 'Check station displays for the direction';
            return `<div class="journey-connector change"><span class="connector-label">Change to</span><div><b>Change to ${this.escapeHtml(route)}</b><span>${this.escapeHtml(direction)} · ${this.escapeHtml(allowanceText)} · planned ${this.escapeHtml(this._departureClock(segment.departureTime))}</span></div></div>`;
        };
        const alightAfter = (segment, index) => {
            const next = segments[index + 1];
            if (isThrough(segment, next)) return '';
            const isFinal = index === segments.length - 1;
            const time = segment.arrivalTime ? `Arrive about ${this._departureClock(segment.arrivalTime)}` : 'Check the on-board displays';
            const stopName = segment.toName || destination || 'your stop';
            // Bus legs get "Ride N stops · get off at X (Stop C)"; the stop letter
            // fills in asynchronously via _enrichBusStopLetters (never left as a
            // dangling "()" — the span stays empty until we have a clean value).
            const stopsPhrase = segment.mode === 'bus' && helper && typeof helper.formatBusStopCount === 'function'
                ? helper.formatBusStopCount(segment.stopCount) : null;
            const headline = stopsPhrase
                ? `${this.escapeHtml(stopsPhrase)} · get off at ${this.escapeHtml(stopName)}`
                : `Get off at ${this.escapeHtml(stopName)}`;
            const offLetterSpan = segment.mode === 'bus'
                ? ` <span class="guided-stop-letter" data-guidance-offletter="${index}"></span>` : '';
            return `<div class="journey-connector alight${isFinal ? ' journey-final-alight' : ''}"><span class="connector-label">Get off</span><div><b>${headline}${offLetterSpan}</b><span>${this.escapeHtml(time)}.</span></div></div>`;
        };
        return segments.map((segment, index) => {
            const transit = this._isTransitSegment(segment);
            if (!transit) {
                const action = segment.mode === 'cycle' ? 'Cycle' : 'Walk';
                const metres = Number(segment.original?.distance);
                const distance = Number.isFinite(metres) && metres > 0
                    ? ` · ${metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`}` : '';
                const duration = Number.isFinite(segment.original?.duration) ? `${Math.round(segment.original.duration)} min` : 'Time unavailable';
                const iconKind = segment.mode === 'cycle' ? 'cargo-bike' : 'walk';
                return `<div class="guided-step guided-step--walk"><div class="guided-kicker">${this._jIcon(iconKind, 13)} ${index + 1} · ${action}</div><b>${action} to ${this.escapeHtml(segment.toName || destination)}</b><span>${duration}${this.escapeHtml(distance)}</span></div>`;
            }
            const before = changeBefore(segment, index);
            const lines = (segment.lines || []).length ? segment.lines : [{ id: segment.mode, name: this._modeLabel(segment.mode) }];
            const lineBadges = lines.map(line => `<span class="journey-line ${this._lineClass(line)}"><span class="journey-line-dot" aria-hidden="true"></span>${this.escapeHtml(line.name || line.id || this._modeLabel(segment.mode))}</span>`).join('');
            const stops = Number.isFinite(+segment.stopCount) && +segment.stopCount > 0
                ? `${Math.round(+segment.stopCount)} stop${+segment.stopCount === 1 ? '' : 's'}` : 'Stops shown by the service';
            const route = lines.map(line => line.name || line.id).filter(Boolean).join(' / ') || this._modeLabel(segment.mode);
            // Suppress "Towards X" when X just restates the leg's own destination —
            // otherwise show it on every mode (rail, tube, bus alike) so the rider
            // knows which platform/side to board from.
            const dirLabel = helper && typeof helper.directionLabel === 'function'
                ? helper.directionLabel(segment.direction, segment.toName) : (segment.direction ? `towards ${segment.direction}` : null);
            const directionLine = dirLabel
                ? `<p><b>${this.escapeHtml(dirLabel.charAt(0).toUpperCase() + dirLabel.slice(1))}</b></p>`
                : (segment.direction ? '' : '<p><b>Check station displays for the direction</b></p>');
            const boardLetterSpan = segment.mode === 'bus'
                ? ` <span class="guided-stop-letter" data-guidance-boardletter="${index}"></span>` : '';
            const departureLabel = this._departureClock(segment.departureTime);
            const arrivalLabel = this._departureClock(segment.arrivalTime);
            const duration = Number.isFinite(+segment.durationMinutes) && +segment.durationMinutes > 0 ? ` · ${Math.round(+segment.durationMinutes)} min` : '';
            const modeIcon = segment.mode === 'bus' ? 'bus' : segment.mode === 'tube' ? 'tube' : segment.mode === 'overground' ? 'overground' : segment.mode === 'tram' ? 'tram' : segment.mode === 'dlr' ? 'dlr' : 'rail';
            return `${before}
                <article class="guided-step guided-step--ride" data-guidance-index="${index}">
                    <div class="guided-kicker">${this._jIcon(modeIcon, 14)} ${index + 1} · Board service</div>
                    <h4>Take ${this.escapeHtml(route)}</h4>
                    <div class="guided-lines">${lineBadges}</div>
                    ${directionLine}
                    <p class="guided-route-points"><b>${this.escapeHtml(segment.fromName || 'your stop')}${boardLetterSpan} → ${this.escapeHtml(segment.toName || destination)}</b></p>
                    <p class="guided-route-meta">${this.escapeHtml(stops + duration)} · ${this.escapeHtml(departureLabel)}–${this.escapeHtml(arrivalLabel)}</p>
                    <div class="journey-platform-slot" data-guidance-platform="${index}"><span>Checking platform…</span></div>
                    <section class="guided-departures" data-guidance-departures="${index}" aria-label="Departures for ${this.escapeAttr(route)}">
                        <div class="guided-departures-loading">Checking live departures…</div>
                    </section>
                </article>${alightAfter(segment, index)}`;
        }).join('');
    }

    _modeLabel(mode) {
        return ({ bus: 'bus', tube: 'Tube', overground: 'London Overground', dlr: 'DLR', 'elizabeth-line': 'Elizabeth line', 'national-rail': 'train', tram: 'tram' })[mode] || String(mode || 'service');
    }

    _clearJourneyDetailRefresh() {
        clearInterval(this._journeyDetailTimer);
        this._journeyDetailTimer = null;
        this._journeyDetailGuidance = null;
        this._journeyRefreshInFlight = false;
        this._journeyLiveSignature = '';
        // Follow-along ("Start journey") state — reset so re-entering starts clean.
        this._journeyLiveManualIndex = null;
        this._journeyLiveManualOverride = false;
        this._journeyLiveAlertedIndex = null;
        this._journeyLiveExpanded = null;
        this._journeyLiveTrack = null;
        this._busStopLetters = null;
    }

    _activateJourneyDetail(guidance) {
        this._journeyDetailGuidance = guidance;
        this._refreshJourneyDetail();
        // Bus stop letters are static (not live) — fetch once, not on the 30s loop.
        this._enrichBusStopLetters(guidance);
        // Live arrivals change quickly; 30 seconds is enough while either the detail
        // or the live follow-along screen is open. One shared timer/loop drives both
        // — the live screen never gets a competing interval of its own — and it is
        // cleared by showScreen exactly when the bus tracker's timer is (see there).
        this._journeyDetailTimer = setInterval(() => {
            if (document.hidden) return;
            if (this.currentScreen === 'journey') this._refreshJourneyDetail();
            else if (this.currentScreen === 'journey-live') this._renderLiveJourneyScreen();
        }, 30000);
    }

    // Fill in the bus-stop letter/indicator ("Stop C") for the boarding and
    // alighting stop of every bus leg. Batched into a single TfL StopPoint
    // lookup per journey (comma-separated ids) — never one fetch per stop per
    // leg — reusing the same id resolution (individualStopId || naptanId || id,
    // via journey-guidance.js's pointId()) already used for the live-departures
    // call in _guidedTflDepartures.
    async _enrichBusStopLetters(guidance) {
        const helper = guidance && guidance.helper;
        const segments = (guidance && guidance.segments) || [];
        const busSegments = segments.filter(s => this._isTransitSegment(s) && s.mode === 'bus');
        if (!busSegments.length) return;
        const ids = [...new Set(busSegments.flatMap(s => [s.departureStopId, s.targetStopId]).filter(Boolean))];
        if (!ids.length) return;
        try {
            const raw = await fetch(`https://api.tfl.gov.uk/StopPoint/${ids.map(encodeURIComponent).join(',')}${this._tflAuth()}`)
                .then(r => r.ok ? r.json() : null);
            if (this._journeyDetailGuidance !== guidance ||
                (this.currentScreen !== 'journey' && this.currentScreen !== 'journey-live')) return;
            const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
            const letters = new Map();
            list.forEach(sp => {
                const id = sp && (sp.id || sp.naptanId);
                if (!id) return;
                const rawLetter = (sp.stopLetter || sp.indicator || this._stopProp(sp, 'Indicator') || '');
                const clean = helper && typeof helper.normalizeStopLetter === 'function' ? helper.normalizeStopLetter(rawLetter) : null;
                if (clean) letters.set(String(id), clean);
            });
            // Cache so the live follow-along screen (a separate DOM tree) can read
            // the same resolved letters without a second TfL fetch.
            this._busStopLetters = letters;
            if (this.currentScreen === 'journey-live') this._renderLiveJourneyScreen();
            busSegments.forEach(segment => {
                const boardSlot = document.querySelector(`[data-guidance-boardletter="${segment.index}"]`);
                const boardLetter = letters.get(String(segment.departureStopId));
                if (boardSlot && boardLetter) boardSlot.textContent = `(Stop ${boardLetter})`;
                const offSlot = document.querySelector(`[data-guidance-offletter="${segment.index}"]`);
                const offLetter = letters.get(String(segment.targetStopId));
                if (offSlot && offLetter) offSlot.textContent = `(Stop ${offLetter})`;
            });
        } catch (e) { /* leave letter slots blank */ }
    }

    async _refreshJourneyDetail() {
        const guidance = this._journeyDetailGuidance;
        if (!guidance || this.currentScreen !== 'journey' || this._journeyRefreshInFlight) return;
        this._journeyRefreshInFlight = true;
        const now = Date.now();
        const segments = guidance.segments || [];
        try {
            await Promise.all(segments.map((segment, index) => this._refreshGuidedSegment(segment, index, guidance.helper, now)));
            if (this.currentScreen !== 'journey' || this._journeyDetailGuidance !== guidance) return;
            const signature = [...document.querySelectorAll('[data-guidance-departures]')]
                .map(panel => (panel.querySelector('.guided-departures-list') || panel).textContent.replace(/\s+/g, ' ').trim()).join('|');
            const live = document.getElementById('journey-live-announcement');
            if (live && signature && signature !== this._journeyLiveSignature) {
                const hasLiveRows = !!document.querySelector('.guided-departures-head');
                live.textContent = this._journeyLiveSignature
                    ? (hasLiveRows ? 'Live departure information changed.' : 'Scheduled journey information changed.')
                    : (hasLiveRows ? 'Live departures loaded.' : 'Scheduled journey information loaded.');
                this._journeyLiveSignature = signature;
            }
        } finally {
            this._journeyRefreshInFlight = false;
        }
    }

    _liveEligible(segment, helper, now) {
        const dep = new Date(segment.departureTime).getTime();
        const recentlyScheduled = Number.isFinite(dep) && dep >= now - 2 * 60000 && dep <= now + 30 * 60000;
        return recentlyScheduled || !!(helper && typeof helper.isLiveEligible === 'function' && helper.isLiveEligible(segment.departureTime, now, 30));
    }

    async _refreshGuidedSegment(segment, index, helper, now) {
        const panel = document.querySelector(`[data-guidance-departures="${index}"]`);
        if (!panel || !this._isTransitSegment(segment)) return;
        if (!this._liveEligible(segment, helper, now)) {
            panel.innerHTML = `<p class="scheduled-fallback"><b>Scheduled service</b><span>Live departures will appear 30 minutes before this leg.</span></p>`;
            this._renderGuidedPlatform(index, [], segment, true);
            return;
        }
        const tfL = await this._guidedTflDepartures(segment, helper, now);
        const rail = this._isRailMode(segment.mode) ? await this._guidedDarwinDepartures(segment, now) : { compatible: [], all: [], status: 'n/a' };
        if (this.currentScreen !== 'journey' || this._journeyDetailGuidance?.segments?.[index] !== segment) return;
        const feed = tfL.compatible.length ? tfL : (rail.compatible.length ? rail : (tfL.all.length ? tfL : rail));
        const stationLabel = segment.fromName || 'this stop';
        // "Next trains from Anerley" etc — always name the boarding station so it's
        // never ambiguous which board this is, rather than a generic "TfL live".
        const source = tfL.compatible.length || tfL.all.length || rail.all.length
            ? `Next ${segment.mode === 'bus' ? 'buses' : segment.mode === 'tram' ? 'trams' : 'trains'} from ${stationLabel}${feed.provider === 'Trainiac' ? ' · via Trainiac' : ''}` : 'Scheduled';
        this._renderGuidedDepartures(panel, segment, index, feed.compatible, source, feed.all, this._isRailMode(segment.mode) ? rail.status : 'ok', stationLabel);
        this._renderGuidedPlatform(index, feed.compatible, segment);
    }

    _isRailMode(mode) { return ['national-rail', 'overground', 'elizabeth-line', 'tflrail'].includes(mode); }

    async _guidedTflDepartures(segment, helper, now) {
        if (!segment.departureStopId) return { compatible: [], all: [] };
        try {
            const [arrivals, railDeps] = await Promise.all([
                fetch(`https://api.tfl.gov.uk/StopPoint/${encodeURIComponent(segment.departureStopId)}/Arrivals${this._tflAuth()}`)
                    .then(r => r.ok ? r.json() : []).catch(() => []),
                /^910G/i.test(segment.departureStopId) ? this._fetchTflArrivalDepartures(segment.departureStopId) : Promise.resolve([])
            ]);
            const synth = (railDeps || []).map(d => ({
                lineId: d.lineId,
                lineName: d.line,
                destinationName: d.destName || d.dest,
                platformName: d.platformDir || (d.platform && d.platform !== '-' ? `Platform ${d.platform}` : ''),
                expectedArrival: Number.isFinite(d.due) ? new Date(d.due).toISOString() : undefined,
                timeToStation: Number.isFinite(d.mins) ? d.mins * 60 : undefined,
                vehicleId: d.vehicleId || `${d.lineId}-${d.scheduledTime}-${d.dest}`
            }));
            const raw = [...(Array.isArray(arrivals) ? arrivals : []), ...synth];
            const all = this._allCurrentTflDepartures(raw, now);
            if (helper && typeof helper.normalizeTflDepartures === 'function') {
                const normalized = helper.normalizeTflDepartures(raw, segment, now);
                return { compatible: Array.isArray(normalized) ? normalized : [], all };
            }
            const accepted = new Set((segment.acceptedLineIds || []).map(id => String(id).toLowerCase()));
            return { compatible: all.filter(a => !accepted.size || accepted.has(String(a.lineId || '').toLowerCase())), all };
        } catch (e) { return { compatible: [], all: [] }; }
    }

    _allCurrentTflDepartures(raw, now) {
        const seen = new Set();
        return (Array.isArray(raw) ? raw : []).filter(row => {
            if (!row || row.cancelled || row.isCancelled || /cancelled|canceled/i.test(String(row.status || ''))) return false;
            const at = row.expectedArrival ? new Date(row.expectedArrival).getTime()
                : (Number.isFinite(+row.timeToStation) ? now + (+row.timeToStation * 1000) : NaN);
            if (!Number.isFinite(at) || at <= now) return false;
            const key = row.vehicleId || row.serviceId || `${row.lineId || row.lineName}|${row.destinationName || row.towards}|${at}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        }).sort((a, b) => this._departureView(a, now).mins - this._departureView(b, now).mins);
    }

    async _fetchNationalRailBoard(lat, lon, { id, crs, name } = {}) {
        const known = (CONFIG.LIVE_NOW_STATIONS || []).find(st => st.id === id || (name && st.name.toLowerCase() === name.toLowerCase()));
        try {
            const result = await TransitData.loadRailBoard({ lat, lon, crs: crs || known?.crs, name }, {
                railBase: CONFIG.DARWIN_API_URL, backupBase: CONFIG.RAIL_BACKUP_URL
            });
            return { ...result, error: false };
        } catch (_) {
            return { error: true, departures: [] };
        }
    }

    // Shared compatibility filter for a raw Darwin board: destination/direction
    // name match first (cheap), falling back to the calling-points endpoint so a
    // through service to a different blind isn't wrongly excluded — used by both
    // the journey-detail "Next trains" panel and the results-card mini board.
    async _filterCompatibleDarwinDepartures(all, { fromName, toName, direction, plannedClock } = {}) {
        return (await Promise.all((all || []).map(async departure => {
            if (Number.isFinite(plannedClock)) {
                const serviceClock = this._clockMinutes(departure.expectedTime || departure.scheduledTime);
                let relativeToPlan = serviceClock - plannedClock;
                if (relativeToPlan < -720) relativeToPlan += 1440;
                if (Number.isFinite(relativeToPlan) && relativeToPlan < -2) return null;
            }
            const destinationMatches = this._journeyNamesMatch(departure.destination || departure.dest, toName) ||
                this._journeyNamesMatch(departure.destination || departure.dest, direction);
            if (destinationMatches) return departure;
            if (!departure.rid && !departure.callingPoints) return null;
            try {
                const service = departure.callingPoints ? { callingPoints: departure.callingPoints } : await fetch(`${CONFIG.DARWIN_API_URL}/api/service?rid=${encodeURIComponent(departure.rid)}`)
                    .then(r => r.ok ? r.json() : null);
                const points = service?.callingPoints || [];
                const helper = globalThis.JourneyGuidance;
                const callsAtTarget = helper && typeof helper.isCallingPatternCompatible === 'function'
                    ? helper.isCallingPatternCompatible(points, fromName, toName)
                    : (() => {
                        const boardingIndex = points.findIndex(point => this._journeyNamesMatch(point?.name || point?.locationName || point, fromName));
                        const targetIndex = points.findIndex(point => this._journeyNamesMatch(point?.name || point?.locationName || point, toName));
                        return boardingIndex >= 0 && targetIndex > boardingIndex;
                    })();
                return callsAtTarget ? (departure.destination || departure.dest
                    ? departure : { ...departure, destination: direction || toName }) : null;
            } catch (e) { return null; }
        }))).filter(Boolean);
    }

    async _guidedDarwinDepartures(segment, now) {
        const c = segment.departureCoordinates;
        if (!c || !Number.isFinite(+c.lat) || !Number.isFinite(+c.lon)) return { compatible: [], all: [], status: 'unavailable' };
        const board = await this._fetchNationalRailBoard(c.lat, c.lon, { name: segment.fromName, id: segment.departureStopId });
        if (board.error) return { compatible: [], all: [], status: 'error' };
        const plannedClock = this._clockMinutes(this._departureClock(segment.departureTime));
        // Drop trains that leave before the traveller can reach this platform
        // BEFORE capping to 8 (same reasoning as _renderCardNextTrains).
        const reachable = d => {
            if (!Number.isFinite(plannedClock)) return true;
            let rel = this._clockMinutes(d.expectedTime || d.scheduledTime) - plannedClock;
            if (rel < -720) rel += 1440;
            return !Number.isFinite(rel) || rel >= -2;
        };
        const all = board.departures
            .filter(d => d && reachable(d)).slice(0, 8)
            .map(d => ({ ...d, minutes: Number.isFinite(d.due) ? Math.ceil((d.due - now) / 60000) : this._minutesUntilClock(d.expectedTime || d.scheduledTime, now) }))
            .filter(d => d.minutes == null || d.minutes >= -1);
        const compatible = await this._filterCompatibleDarwinDepartures(
            all.filter(d => !d.cancelled && (!d.forecastStatus || d.forecastStatus === 'forecast')), { fromName: segment.fromName, toName: segment.toName, direction: segment.direction, plannedClock });
        return { compatible, all, provider: board.provider, status: all.length ? 'ok' : 'empty' };
    }

    _journeyNamesMatch(left, right) {
        const normal = value => String(value || '').toLowerCase()
            .replace(/\b(underground|railway|rail|bus|station|stop)\b/g, ' ')
            .replace(/[^a-z0-9]+/g, ' ').trim();
        const a = normal(left), b = normal(right);
        return !!(a && b && (a === b || a.includes(b) || b.includes(a)));
    }

    _clockMinutes(value) {
        const match = String(value || '').match(/(\d{1,2}):(\d{2})/);
        return match ? (+match[1] * 60) + +match[2] : NaN;
    }

    _minutesUntilClock(value, now = Date.now()) {
        const clock = this._clockMinutes(value);
        if (!Number.isFinite(clock)) return null;
        const date = new Date(now);
        let delta = clock - (date.getHours() * 60 + date.getMinutes());
        if (delta < -720) delta += 1440;
        return delta;
    }

    _departureView(row, now = Date.now()) {
        const seconds = row.timeToStation;
        const mins = row.minutes != null && Number.isFinite(+row.minutes) ? +row.minutes
            : (row.mins != null && Number.isFinite(+row.mins) ? +row.mins
                : (seconds != null && Number.isFinite(+seconds) ? Math.floor(+seconds / 60) : this._minutesUntilClock(row.expectedTime || row.scheduledTime, now)));
        const scheduled = row.expectedTime || row.scheduledTime || row.expectedArrival || row.aimedDepartureTime || '';
        const destination = this._tidyBusDest(row.destinationName || row.destination || row.towards || row.dest || 'Destination not shown');
        return { mins, scheduled: this._departureClock(scheduled), destination, platform: row.platformName || row.platform || '', vehicleId: row.vehicleId || row.serviceId || row.rid || '', line: row.lineName || row.line || '', lineId: row.lineId || '', works: !!row.works, cancelled: !!row.cancelled, forecastStatus: row.forecastStatus };
    }

    _departureKey(row) {
        const view = this._departureView(row);
        return view.vehicleId || `${String(view.lineId || view.line).toLowerCase()}|${String(view.destination).toLowerCase()}|${view.scheduled}`;
    }

    _renderGuidedDepartures(panel, segment, index, departures, source, allDepartures = [], boardStatus = 'ok', stationLabel = 'this stop') {
        // Rail leg whose board genuinely failed or is still cold — say so plainly
        // rather than falling through to the "no suitable departure" copy, which
        // reads as a normal/expected state rather than a fault (absence-is-not-
        // assurance: a dead backend must never look like "nothing due").
        if (this._isRailMode(segment.mode) && !departures.length && !allDepartures.length) {
            if (boardStatus === 'error') {
                panel.innerHTML = `<p class="scheduled-fallback board-error">${this._jIcon('unavailable', 14)} <b>Live trains unavailable</b><span>Couldn't reach live departures for ${this.escapeHtml(stationLabel)} — check the departure boards at the station.</span></p>`;
                return;
            }
            if (boardStatus === 'empty') {
                panel.innerHTML = `<p class="scheduled-fallback"><b>No upcoming departures</b><span>None on the board for ${this.escapeHtml(stationLabel)}.</span></p>`;
                return;
            }
        }
        const compatibleKeys = new Set((departures || []).map(row => this._departureKey(row)));
        const compatibleRows = (departures || []).map(row => ({ ...this._departureView(row), works: true }));
        const seen = new Set();
        const allRows = [...compatibleRows, ...(allDepartures || []).map(row => ({
            ...this._departureView(row), works: compatibleKeys.has(this._departureKey(row))
        }))].filter(row => {
            const key = row.vehicleId || `${String(row.lineId || row.line).toLowerCase()}|${String(row.destination).toLowerCase()}|${row.scheduled}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        }).slice(0, 8);
        const visible = compatibleRows.slice(0, 3);
        const visibleKeys = new Set(visible.map(row => row.vehicleId || `${row.lineId}|${row.destination}|${row.scheduled}`));
        const extra = allRows.filter(row => !visibleKeys.has(row.vehicleId || `${row.lineId}|${row.destination}|${row.scheduled}`));
        const wasExpanded = panel.dataset.expanded === '1';
        const restoreExpandFocus = document.activeElement === panel.querySelector('.guided-expand');
        const rowHtml = (row, i) => {
            const pClean = String(row.platform || '').replace(/^Platform\s+/i, '').trim();
            const platBadge = segment.mode !== 'bus' && pClean && pClean !== '-'
                ? `<span class="nd-plat">${/^\d+[a-z]?$/i.test(pClean) ? 'P' : ''}${this.escapeHtml(pClean)}</span>` : '';
            const isFirstSuitable = row.works && i === 0;
            const timeLabel = row.cancelled ? 'Cancelled' : row.forecastStatus === 'delayed_no_estimate' ? 'Delayed · no estimate'
                : row.forecastStatus === 'no_information' ? 'Scheduled' : row.mins == null ? '' : row.mins <= 0 ? 'DUE' : `IN ${row.mins} MIN`;
            return `<div class="guided-departure${row.works ? ' suitable' : ''}${isFirstSuitable ? ' next-suitable' : ''}">
            <span class="guided-departure-main"><span class="gd-dest-row">${this._jIcon(segment.mode === 'bus' ? 'bus' : 'rail', 14)}<b class="gd-clock">${this.escapeHtml(row.scheduled || '')}</b><span class="gd-dest-name">${this.escapeHtml(row.destination)}</span></span></span>
            <span class="guided-departure-time${isFirstSuitable ? ' coral' : ''}">${this.escapeHtml(timeLabel)}</span>
            <span class="gd-badges">${platBadge}${isFirstSuitable ? '<span class="gd-next-pill">NEXT SUITABLE</span>' : ''}${row.vehicleId && segment.mode === 'bus' ? `<button class="journey-track-bus" data-vehicle="${this.escapeAttr(row.vehicleId)}" data-line="${this.escapeAttr(row.line || segment.lines?.[0]?.name || '')}" data-lineid="${this.escapeAttr(row.lineId || '')}" data-dest="${this.escapeAttr(row.destination || '')}" data-stop="${this.escapeAttr(segment.departureStopId || '')}" aria-label="Track this bus">Track</button>` : ''}</span>
        </div>`;
        };
        const fallback = `<p class="scheduled-fallback"><b>Scheduled ${this.escapeHtml(this._departureClock(segment.departureTime))}</b><span>No suitable live departure is available yet.</span></p>`;
        panel.innerHTML = `<div class="guided-departures-head"><b>${this.escapeHtml(source)}</b><span>${compatibleRows.length} suitable departure${compatibleRows.length === 1 ? '' : 's'}</span></div><div class="guided-departures-list">${visible.length ? visible.map(rowHtml).join('') : fallback}</div>${extra.length ? `<button class="guided-expand" aria-expanded="${wasExpanded ? 'true' : 'false'}" aria-controls="guided-more-${index}" data-guidance-expand="${index}">${wasExpanded ? 'Show fewer departures' : `All departures from ${this.escapeHtml(segment.fromName || 'this stop')}`}</button><div class="guided-departures-more" id="guided-more-${index}"${wasExpanded ? '' : ' hidden'}>${extra.map((row, n) => rowHtml(row, n + visible.length)).join('')}</div>` : ''}`;
        panel.querySelectorAll('.guided-expand').forEach(button => button.addEventListener('click', () => {
            const more = panel.querySelector(`#guided-more-${index}`);
            const expanded = button.getAttribute('aria-expanded') === 'true';
            button.setAttribute('aria-expanded', String(!expanded));
            more.hidden = expanded;
            panel.dataset.expanded = expanded ? '0' : '1';
            button.textContent = expanded ? `All departures from ${segment.fromName || 'this stop'}` : 'Show fewer departures';
        }));
        if (restoreExpandFocus) panel.querySelector('.guided-expand')?.focus();
        panel.querySelectorAll('.journey-track-bus').forEach(button => button.addEventListener('click', event => {
            event.stopPropagation();
            const d = button.dataset;
            this.openBusTracker({ vehicleId: d.vehicle, line: d.line, lineId: d.lineid || d.line, dest: d.dest || '', stopId: d.stop, stopName: segment.fromName || '' });
        }));
    }

    _renderGuidedPlatform(index, departures, segment, isFuture = false) {
        const slot = document.querySelector(`[data-guidance-platform="${index}"]`);
        if (!slot) return;
        if (segment?.mode === 'bus') {
            const letter = (segment.stopLetter || '').replace(/^Stop\s+/i, '').trim();
            slot.innerHTML = letter ? `<b class="nd-plat">Stop ${this.escapeHtml(letter)}</b>` : '';
            return;
        }
        const platform = (departures || []).find(d => d.platform && d.platform !== '-')?.platform;
        if (platform) {
            const pClean = String(platform).replace(/^Platform\s+/i, '').trim();
            slot.innerHTML = `<b class="nd-plat">${/^\d+[a-z]?$/i.test(pClean) ? 'P' : ''}${this.escapeHtml(pClean)}</b> <span class="jd-plat-note">Current platform ${this.escapeHtml(pClean)}</span>`;
            return;
        }
        const usual = this._usualPlatformHint(segment?.fromName, segment?.toName, segment?.direction);
        if (usual) {
            slot.innerHTML = `<b class="rc-plat-badge--usual">Usually P${this.escapeHtml(usual)}</b> <span class="jd-plat-note">Check station board</span>`;
            return;
        }
        slot.innerHTML = isFuture ? '<span>Platform available closer to departure</span>' : '<span>Current platform not yet shown</span>';
    }

    // ==================== LIVE JOURNEY (follow-along) ====================
    // Entry point for the "Start journey" button on the detail screen. Reuses
    // whatever guidance _activateJourneyDetail already built and is refreshing —
    // no re-fetch, no second timer.
    startLiveJourney() {
        if (!this._journeyDetailGuidance) return;
        this._journeyLiveManualIndex = null;
        this._journeyLiveManualOverride = false;
        this._journeyLiveAlertedIndex = null;
        this._journeyLiveExpanded = new Set();
        // Stamp the same journeyIndex/resultSetId 'journey' uses, so a
        // journey-live history entry can be validated by the SAME popstate
        // check instead of falling through to .live-empty as a substitute
        // for correctness (see the popstate handler in setupNav).
        this.showScreen('journey-live', {
            state: { journeyIndex: this._journeyLiveIndex, resultSetId: this._resultSetId, destination: this._lastDestination,
                returnScreen: this._journeyReturnScreen, originLabel: this._journeyDetailOrigin }
        });
    }

    // Render (or re-render) the live follow-along view from whatever guidance is
    // already in memory. MUST degrade gracefully: no guidance, no live-eligible
    // legs, a dead network or a failed enrichment call must never produce a blank
    // screen or a stuck spinner — the manual step-through below always works.
    _renderLiveJourneyScreen() {
        const content = document.getElementById('journey-live-content');
        if (!content) return;
        if (!this._journeyLiveExpanded) this._journeyLiveExpanded = new Set();
        const guidance = this._journeyDetailGuidance;
        const segments = (guidance && guidance.segments) || [];
        if (!segments.length) {
            content.innerHTML = `
                <div class="live-empty">
                    <p>No active journey to follow.</p>
                    <button class="jd-act primary" id="live-empty-back">Back to planner</button>
                </div>`;
            const back = document.getElementById('live-empty-back');
            if (back) back.addEventListener('click', () => this.showScreen('plan'));
            return;
        }
        const helper = guidance.helper;
        const now = Date.now();
        // Auto-follow real progress; a manual Prev/Next pick "sticks" (wins over
        // the time-derived leg) until the user explicitly taps "Back to live" —
        // otherwise Previous leg would be a dead button for any already-completed
        // leg, since auto would silently snap the display back every refresh.
        const auto = helper && typeof helper.currentLegIndex === 'function' ? helper.currentLegIndex(segments, now) : 0;
        if (!this._journeyLiveManualOverride) this._journeyLiveManualIndex = null;
        const activeIndex = Math.min(segments.length - 1,
            Math.max(0, this._journeyLiveManualIndex != null ? this._journeyLiveManualIndex : auto));
        const segment = segments[activeIndex];
        const destination = this._lastDestination || '';

        const pinned = this._liveJourneyPinnedCard(segment, helper, now);
        const legs = segments.map((s, i) => this._liveJourneyLegRow(s, i, activeIndex)).join('');
        const backLiveBtn = this._journeyLiveManualOverride
            ? `<button class="live-nav-btn live-back-live" id="live-back-to-live">${this._jIcon('locate', 14)} Back to live</button>` : '';

        // Visual multi-leg live trip progress strip (inspired by lock-screen live widget)
        const stopsChain = [];
        const firstFrom = this._cleanStationLabel?.(segments[0]?.fromName || this._journeyDetailOrigin || 'Start') || (segments[0]?.fromName || 'Start');
        stopsChain.push(firstFrom);
        for (const s of segments) {
            const toLbl = this._cleanStationLabel?.(s.toName || '') || (s.toName || '');
            if (toLbl && toLbl !== stopsChain[stopsChain.length - 1]) stopsChain.push(toLbl);
        }
        const shortStop = (s) => String(s || '').replace(/\s+(Underground|Rail|DLR|Overground)\s+Station$/i, '').slice(0, 18).replace(/[,\s]+$/, '');
        const trackNodesHtml = segments.map((s, i) => {
            const done = i < activeIndex;
            const current = i === activeIndex;
            const isWalk = s.mode === 'walking' || s.mode === 'walk';
            const fromLbl = shortStop(s.fromName || (i === 0 ? (this._journeyDetailOrigin || 'Start') : ''));
            const toLbl = shortStop(s.toName || destination || 'Finish');
            const showEnd = i === segments.length - 1;
            return `<div class="lt-seg${done ? ' done' : current ? ' current' : ' upcoming'}${isWalk ? ' walk' : ''}">
                <span class="lt-node${done ? ' done' : current ? ' current' : ''}" title="${this.escapeAttr(fromLbl)}">${done ? '✓' : ''}</span>
                <span class="lt-rail">${current ? `<span class="lt-capsule" aria-hidden="true">${this._jIcon(isWalk ? 'walk' : (s.mode === 'bus' ? 'bus' : 'rail'), 14)}</span>` : ''}</span>
                ${showEnd ? `<span class="lt-node end" title="${this.escapeAttr(toLbl)}"></span>` : ''}
            </div>`;
        }).join('');
        const lastArrMs = new Date(segments[segments.length - 1]?.arrivalTime || 0).getTime();
        const etaStr = Number.isFinite(lastArrMs) && lastArrMs > 0
            ? new Date(lastArrMs).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })
            : '';
        const isFinalLeg = activeIndex === segments.length - 1;
        const isWalkLeg = segment.mode === 'walking' || segment.mode === 'walk' || segment.kind === 'walk';
        const isChangeWalk = isWalkLeg && activeIndex > 0 && activeIndex < segments.length - 1;
        const liveHeroTitle = isChangeWalk ? 'CHANGE HERE'
            : isWalkLeg ? 'WALKING'
            : segment.mode === 'bus' ? 'ON THE BUS'
            : 'ON THE TRAIN';
        const arrSegMs = Date.parse(segment.arrivalTime || '');
        const depSegMs = Date.parse(segment.departureTime || '');
        const minsLeft = Number.isFinite(arrSegMs) ? Math.max(0, Math.round((arrSegMs - now) / 60000))
            : Math.round(segment.durationMinutes || 0);
        const heroKicker = isChangeWalk ? 'INTERCHANGE' : isFinalLeg ? 'NEXT ACTION' : isWalkLeg ? 'WALK TO' : 'NEXT STOP';
        const heroTarget = isFinalLeg
            ? `GET OFF AT ${shortStop(segment.toName || destination || 'DESTINATION')}`
            : shortStop(segment.toName || destination || 'NEXT STOP');
        const liveTrack = (this._journeyLiveTrack && this._journeyLiveTrack.index === activeIndex)
            ? this._journeyLiveTrack : null;
        const statusSourceLabel = liveTrack?.verified
            ? liveTrack.statusText
            : 'ESTIMATED SCHEDULE POSITION';
        const statusLiveCls = liveTrack?.verified ? ' is-live-verified' : '';
        const livePlatformHtml = liveTrack?.platform
            ? `<span class="nd-plat">${/^\d+[a-z]?$/i.test(liveTrack.platform) ? 'P' : ''}${this.escapeHtml(liveTrack.platform)}</span>` : '';
        const liveNowNearHtml = liveTrack?.currentStop
            ? `<div class="live-vehicle-now">${this._jIcon(segment.mode === 'bus' ? 'bus' : 'rail', 13)} <span>Now near <b>${this.escapeHtml(liveTrack.currentStop)}</b></span></div>` : '';
        const effectiveMins = Number.isFinite(liveTrack?.minsToTarget) ? liveTrack.minsToTarget : minsLeft;
        const heroCount = !Number.isFinite(liveTrack?.minsToTarget) && minsLeft > 90 && Number.isFinite(depSegMs)
            ? this._departureClock(segment.departureTime)
            : (effectiveMins <= 0 ? 'DUE NOW' : `IN ${effectiveMins} MIN`);
        const totalJourneyMins = (() => {
            const s0 = Date.parse(segments[0]?.departureTime || '');
            return Number.isFinite(s0) && Number.isFinite(lastArrMs) && lastArrMs > s0
                ? `${Math.round((lastArrMs - s0) / 60000)} MIN` : '';
        })();
        const totalStops = Number.isFinite(+segment.stopCount) && +segment.stopCount > 0 ? Math.round(+segment.stopCount) : 0;
        const remStops = totalStops && helper && typeof helper.stopsRemaining === 'function'
            ? helper.stopsRemaining(segment, now) : totalStops;
        const effectiveTotalStops = Number.isFinite(liveTrack?.totalStops) && liveTrack.totalStops > 0 ? liveTrack.totalStops : totalStops;
        const effectiveRemStops = Number.isFinite(liveTrack?.stopsRemaining) ? liveTrack.stopsRemaining : remStops;
        const effectiveDoneStops = effectiveTotalStops
            ? Math.max(0, Math.min(effectiveTotalStops, effectiveTotalStops - (Number.isFinite(effectiveRemStops) ? effectiveRemStops : 0))) : 0;
        const liveEtaClock = liveTrack?.etaClock || etaStr;
        const stopDotsHtml = effectiveTotalStops && !isWalkLeg
            ? `<div class="live-stops-progress">
                <div class="ed-sec-kicker">${segment.mode === 'bus' ? 'BUS STOP TRACKING' : 'TRAIN PROGRESS'} — ${effectiveTotalStops} STOP${effectiveTotalStops === 1 ? '' : 'S'}${liveTrack?.verified ? ' · LIVE' : ''}</div>
                <div class="lsp-row">
                    <div class="lsp-rail">${Array.from({ length: Math.min(effectiveTotalStops, 8) }, (_, idx) => {
                        const threshold = Math.round((effectiveDoneStops / effectiveTotalStops) * Math.min(effectiveTotalStops, 8));
                        const cls = idx < threshold ? 'done' : idx === threshold ? 'active' : '';
                        return `<span class="lsp-dot ${cls}"></span>`;
                    }).join('')}</div>
                    <span class="lsp-count">${effectiveDoneStops} / ${effectiveTotalStops} STOPS</span>
                </div>
            </div>` : '';
        const primaryCtaLabel = isFinalLeg
            ? `END TRACKING →`
            : isChangeWalk
                ? `BOARD NEXT SERVICE →`
                : `GET OFF AT ${shortStop(segment.toName || 'NEXT STOP')} →`;

        content.innerHTML = `
            <div class="ed-screen-hero live-hero">
                <div>
                    <h2 class="ed-display live-hero-title">${liveHeroTitle}</h2>
                    <div class="live-progress${statusLiveCls}" id="live-status-pill">${this._jIcon('locate', 13)} <span>${this.escapeHtml(statusSourceLabel)} · LEG ${activeIndex + 1} OF ${segments.length}</span>${livePlatformHtml}</div>
                </div>
                <span class="ed-coral-arc" aria-hidden="true"></span>
            </div>
            ${liveNowNearHtml}
            <div class="live-split-hero">
                <div class="lsh-left">
                    <span class="lsh-kicker">${heroKicker}</span>
                    <span class="lsh-target">${this.escapeHtml(heroTarget)}</span>
                </div>
                <div class="lsh-right">
                    <span class="lsh-count" id="live-hero-count">${this.escapeHtml(heroCount)}</span>
                    ${liveEtaClock ? `<span class="lsh-eta">ARRIVE ${this.escapeHtml(liveEtaClock)}</span>` : ''}
                </div>
            </div>
            <div class="live-trip-visual" aria-label="Live journey progress">
                <div class="lt-stops-head">
                    <span>${this.escapeHtml(shortStop(this._journeyDetailOrigin || this.homeLabel() || segments[0]?.fromName || 'Start'))}</span>
                    <span>${this.escapeHtml(shortStop(destination || segments[segments.length - 1]?.toName || 'Finish'))}</span>
                </div>
                <div class="lt-track">${trackNodesHtml}</div>
            </div>
            <div class="live-eta-strip">
                <div><span class="les-k">DESTINATION ETA</span><b class="les-v">${this.escapeHtml(liveEtaClock || '—')}</b></div>
                <div><span class="les-k">${totalJourneyMins ? 'TOTAL JOURNEY' : 'CURRENT LEG'}</span><b class="les-v">${this.escapeHtml(totalJourneyMins || `${Math.round(segment.durationMinutes || 0)} MIN`)}</b></div>
            </div>
            <button type="button" class="ed-full-cta live-primary-cta" id="live-primary-cta">${this._jIcon(isWalkLeg ? 'walk' : segment.mode === 'bus' ? 'bus' : 'rail', 16)} ${this.escapeHtml(primaryCtaLabel)}</button>
            ${stopDotsHtml}
            ${pinned}
            <div class="live-manual-controls">
                <button type="button" class="live-nav-btn" id="live-prev-leg" ${activeIndex <= 0 ? 'disabled' : ''}>‹ Previous leg</button>
                <button type="button" class="live-nav-btn" id="live-next-leg" ${activeIndex >= segments.length - 1 ? 'disabled' : ''}>Next leg ›</button>
            </div>
            <div class="live-manual-controls">
                ${backLiveBtn}
                <button type="button" class="live-nav-btn" id="live-share-eta">${this._jIcon('share', 14)} Share ETA</button>
            </div>
            <span id="live-share-status" class="journey-live-announcement" role="status" aria-live="polite"></span>
            <div class="live-legs">${legs}</div>`;

        document.getElementById('live-primary-cta')?.addEventListener('click', () => {
            if (isFinalLeg) {
                this.showScreen('journey');
            } else {
                this._journeyLiveManualIndex = Math.min(segments.length - 1, activeIndex + 1);
                this._journeyLiveManualOverride = true;
                this._renderLiveJourneyScreen();
            }
        });

        const prev = document.getElementById('live-prev-leg');
        const next = document.getElementById('live-next-leg');
        const backLive = document.getElementById('live-back-to-live');
        const liveShareBtn = document.getElementById('live-share-eta');
        const liveShareStatus = document.getElementById('live-share-status');
        if (liveShareBtn) liveShareBtn.addEventListener('click', () => {
            const activeJourney = this._lastJourneys?.[this._journeyLiveIndex] || null;
            const summary = JourneyGuidance.formatJourneyShareText({
                origin: this._journeyDetailOrigin || '',
                destination,
                journey: activeJourney,
                liveSegment: segment
            });
            this._shareJourneySummary(summary, liveShareBtn, liveShareStatus);
        });
        if (prev) prev.addEventListener('click', () => {
            this._journeyLiveManualIndex = Math.max(0, activeIndex - 1);
            this._journeyLiveManualOverride = true;
            this._renderLiveJourneyScreen();
        });
        if (next) next.addEventListener('click', () => {
            this._journeyLiveManualIndex = Math.min(segments.length - 1, activeIndex + 1);
            this._journeyLiveManualOverride = true;
            this._renderLiveJourneyScreen();
        });
        if (backLive) backLive.addEventListener('click', () => {
            // Explicit return to live tracking — resume time-derived leg selection.
            this._journeyLiveManualOverride = false;
            this._journeyLiveManualIndex = null;
            this._renderLiveJourneyScreen();
        });
        content.querySelectorAll('.live-leg-row').forEach(row => row.addEventListener('click', () => {
            const i = parseInt(row.dataset.legIndex, 10);
            if (Number.isNaN(i)) return;
            if (this._journeyLiveExpanded.has(i)) this._journeyLiveExpanded.delete(i);
            else this._journeyLiveExpanded.add(i);
            this._renderLiveJourneyScreen();
        }));

        // Idempotent "get off soon" alert through the SAME aria-live region the
        // detail screen uses — never a second live region. Always driven by the
        // time-derived leg (resolveLiveAlert -> currentLegIndex), NEVER by
        // activeIndex/segment above — those can be a manually previewed leg the
        // rider hasn't boarded yet, and alerting off that would be a false alert.
        const alertState = helper && typeof helper.resolveLiveAlert === 'function'
            ? helper.resolveLiveAlert(segments, now, this._journeyLiveAlertedIndex, 2) : null;
        if (alertState && alertState.shouldFire) {
            this._journeyLiveAlertedIndex = alertState.index;
            const text = `Get off soon at ${alertState.segment.toName || destination || 'your stop'}.`;
            const live = document.getElementById('journey-live-announcement');
            if (live) live.textContent = text;
            this._liveJourneyPushNotify('Get off soon', text);
        }

        // isLiveEligible decides whether polling this leg is worth it at all —
        // never polled just because the screen is open. Any failure here leaves
        // the manual/scheduled view already rendered above untouched.
        this._refreshLiveJourneyData(segment, activeIndex, helper, now);
    }

    _liveJourneyPinnedCard(segment, helper, now) {
        const isWalk = segment.kind === 'walk' || segment.kind === 'cycle';
        if (isWalk) {
            const mins = Math.round(segment.durationMinutes || 0);
            const verb = segment.kind === 'cycle' ? 'Cycle' : 'Walk';
            return `<div class="live-pinned-card walk">
                <div class="live-pinned-kicker">${verb}</div>
                <div class="live-pinned-action">${this.escapeHtml(verb)} to ${this.escapeHtml(segment.toName || 'your stop')}</div>
                <div class="live-pinned-meta">${mins} min</div>
            </div>`;
        }
        const boardLetter = segment.mode === 'bus' && this._busStopLetters
            ? this._busStopLetters.get(String(segment.departureStopId)) : null;
        const offLetter = segment.mode === 'bus' && this._busStopLetters
            ? this._busStopLetters.get(String(segment.targetStopId)) : null;
        const route = (segment.lines || []).map(l => l.name || l.id).filter(Boolean).join(' / ') || this._modeLabel(segment.mode);
        const departure = Date.parse(segment.departureTime);
        const boarding = !Number.isFinite(departure) || now < departure;
        if (boarding) {
            const minsToDep = Number.isFinite(departure) ? Math.max(0, Math.round((departure - now) / 60000)) : null;
            const depTimingText = minsToDep == null ? ''
                : minsToDep > 90
                    ? ` · Departs ${this._departureClock(segment.departureTime)}${new Date(departure).toDateString() !== new Date(now).toDateString() ? ' tomorrow' : ''}`
                    : ` · ${minsToDep} min`;
            const dir = helper && typeof helper.directionLabel === 'function' ? helper.directionLabel(segment.direction, segment.toName) : null;
            const stopBit = boardLetter ? `Stop ${boardLetter}` : (segment.fromName || 'your stop');
            return `<div class="live-pinned-card ride" data-live-role="board">
                <div class="live-pinned-kicker">Board</div>
                <div class="live-pinned-action">Board the ${this.escapeHtml(route)}${dir ? ' ' + this.escapeHtml(dir) : ''}</div>
                <div class="live-pinned-meta">${this.escapeHtml(stopBit)}${this.escapeHtml(depTimingText)}</div>
            </div>`;
        }
        const stops = helper && typeof helper.stopsRemaining === 'function' ? helper.stopsRemaining(segment, now) : segment.stopCount;
        const stopsText = Number.isFinite(stops) ? `${stops} stop${stops === 1 ? '' : 's'}` : 'Check the on-board displays';
        const offBit = offLetter ? ` (Stop ${offLetter})` : '';
        return `<div class="live-pinned-card ride" data-live-role="alight">
            <div class="live-pinned-kicker">Get off</div>
            <div class="live-pinned-action">Get off at ${this.escapeHtml(segment.toName || 'your stop')}${this.escapeHtml(offBit)}</div>
            <div class="live-pinned-meta">${this.escapeHtml(stopsText)}</div>
        </div>`;
    }

    _liveJourneyLegRow(segment, index, activeIndex) {
        const state = index < activeIndex ? 'done' : (index === activeIndex ? 'current' : 'upcoming');
        const expanded = !!(this._journeyLiveExpanded && this._journeyLiveExpanded.has(index));
        const isWalk = segment.kind === 'walk' || segment.kind === 'cycle';
        const route = isWalk ? (segment.kind === 'cycle' ? 'Cycle' : 'Walk')
            : ((segment.lines || []).map(l => l.name || l.id).filter(Boolean).join(' / ') || this._modeLabel(segment.mode));
        const detail = expanded
            ? `<div class="live-leg-detail">${this.escapeHtml(this._departureClock(segment.departureTime))}–${this.escapeHtml(this._departureClock(segment.arrivalTime))}${Number.isFinite(+segment.stopCount) && +segment.stopCount > 0 ? ` · ${Math.round(+segment.stopCount)} stops` : ''}</div>`
            : '';
        return `<button type="button" class="live-leg-row live-leg-row--${state}" data-leg-index="${index}" aria-expanded="${expanded ? 'true' : 'false'}">
            <span class="live-leg-main">${this.escapeHtml(route)} to ${this.escapeHtml(segment.toName || 'destination')}</span>${detail}
        </button>`;
    }

    // Live vehicle & train tracking for the active leg — never blocks the view
    // already rendered, and explicitly distinguishes verified live vehicle/Darwin
    // feeds from schedule-estimated positions.
    async _refreshLiveJourneyData(segment, index, helper, now) {
        if (!this._isTransitSegment(segment)) return;
        if (!this._liveEligible(segment, helper, now)) return;
        // Avoid re-polling the exact same leg within 12s after an in-place re-render
        if (this._journeyLiveTrack && this._journeyLiveTrack.index === index && (now - (this._journeyLiveTrack.updatedAt || 0)) < 12000) {
            return;
        }
        try {
            const [tfL, rail] = await Promise.all([
                this._guidedTflDepartures(segment, helper, now),
                this._isRailMode(segment.mode) ? this._guidedDarwinDepartures(segment, now) : Promise.resolve({ compatible: [] })
            ]);
            if (this.currentScreen !== 'journey-live' || this._journeyDetailGuidance?.segments?.[index] !== segment) return;
            const best = (tfL.compatible && tfL.compatible[0]) || (rail.compatible && rail.compatible[0]);
            if (!best) return;

            const view = this._departureView(best, now);
            const platform = String(view.platform || best.platform || '').replace(/^Platform\s+/i, '').trim();
            const departure = Date.parse(segment.departureTime);
            const boarding = !Number.isFinite(departure) || now < departure;
            const track = {
                index,
                verified: true,
                statusText: rail.compatible?.length ? 'LIVE — DARWIN TRAIN FEED' : 'LIVE — TFL ARRIVALS',
                platform: platform && platform !== '-' ? platform : '',
                currentStop: '',
                stopsRemaining: null,
                totalStops: Number.isFinite(+segment.stopCount) && +segment.stopCount > 0 ? Math.round(+segment.stopCount) : null,
                minsToTarget: boarding && Number.isFinite(view.mins) ? view.mins : null,
                etaClock: null,
                updatedAt: Date.now()
            };

            // 1. Live TfL bus vehicle tracking via /Vehicle/{id}/Arrivals
            if (segment.mode === 'bus' && best.vehicleId) {
                const stops = await this._vehicleArrivals(best.vehicleId);
                if (this.currentScreen !== 'journey-live' || this._journeyDetailGuidance?.segments?.[index] !== segment) return;
                if (Array.isArray(stops) && stops.length) {
                    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
                    const findIdx = (stopId, stopName) => {
                        let idx = stopId ? stops.findIndex(s => s.naptanId === stopId) : -1;
                        if (idx < 0 && stopName) {
                            const target = norm(stopName);
                            idx = stops.findIndex(s => norm(s.stationName).includes(target) || target.includes(norm(s.stationName)));
                        }
                        return idx;
                    };
                    track.statusText = 'LIVE — VEHICLE TRACKED';
                    track.currentStop = this.cleanStationName(stops[0].stationName || stops[0].destinationName || '');
                    const alightIdx = findIdx(segment.targetStopId, segment.toName);
                    const boardIdx = findIdx(segment.departureStopId, segment.fromName);
                    if (boarding && boardIdx >= 0) {
                        track.minsToTarget = Math.max(0, Math.floor((stops[boardIdx].timeToStation || 0) / 60));
                    } else if (alightIdx >= 0) {
                        track.stopsRemaining = alightIdx;
                        track.minsToTarget = Math.max(0, Math.floor((stops[alightIdx].timeToStation || 0) / 60));
                        const alightTs = Date.now() + (stops[alightIdx].timeToStation || 0) * 1000;
                        track.etaClock = new Date(alightTs).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
                    }
                }
            }

            // 2. Live Darwin rail calling-point tracking via /api/service?rid=...
            if (this._isRailMode(segment.mode) && best.rid && !String(best.rid).startsWith('hx:')) {
                try {
                    const svc = await fetch(`${CONFIG.DARWIN_API_URL}/api/service?rid=${encodeURIComponent(best.rid)}`, { signal: AbortSignal.timeout(4500) })
                        .then(r => r.ok ? r.json() : null);
                    if (this.currentScreen !== 'journey-live' || this._journeyDetailGuidance?.segments?.[index] !== segment) return;
                    const pts = Array.isArray(svc?.callingPoints) ? svc.callingPoints : [];
                    if (pts.length) {
                        const boardIdx = pts.findIndex(p => this._journeyNamesMatch(p?.name || p?.locationName, segment.fromName));
                        const alightIdx = pts.findIndex(p => this._journeyNamesMatch(p?.name || p?.locationName, segment.toName));
                        const lastActualIdx = pts.reduce((acc, p, i) => (p.actualDeparture || p.actualArrival || p.atd || p.ata ? i : acc), -1);
                        if (lastActualIdx >= 0) {
                            track.currentStop = pts[lastActualIdx].name || pts[lastActualIdx].locationName || '';
                        }
                        if (boardIdx >= 0 && alightIdx > boardIdx) {
                            track.totalStops = alightIdx - boardIdx;
                            const nextUnpassed = Math.max(boardIdx, lastActualIdx + 1);
                            track.stopsRemaining = Math.max(0, alightIdx - nextUnpassed);
                            const alightPt = pts[alightIdx];
                            const targetClock = alightPt.expectedArrival || alightPt.expectedTime || alightPt.scheduledArrival || alightPt.scheduledTime || '';
                            if (targetClock) {
                                track.etaClock = this._departureClock(targetClock);
                                const mToAlight = this._minutesUntilClock(targetClock, Date.now());
                                if (!boarding && Number.isFinite(mToAlight) && mToAlight >= 0) track.minsToTarget = mToAlight;
                            }
                        }
                        track.statusText = 'LIVE — DARWIN TRAIN TRACKED';
                    }
                } catch (_) { /* keep station-board live status */ }
            }

            const prevSig = this._journeyLiveTrack ? JSON.stringify({ ...this._journeyLiveTrack, updatedAt: 0 }) : '';
            const nextSig = JSON.stringify({ ...track, updatedAt: 0 });
            this._journeyLiveTrack = track;
            if (prevSig !== nextSig) {
                this._renderLiveJourneyScreen();
            }
        } catch (e) { /* keep whatever scheduled/manual text is already on screen */ }
    }

    // Opportunistic local notification for the alight alert — ONLY when the user
    // has already granted permission at runtime. Push subscription (VAPID) is a
    // separate, backend-gated feature (see subscribeTrainAlerts) and is not
    // required here; this must never throw when it's unavailable/disabled.
    async _liveJourneyPushNotify(title, body) {
        try {
            if (!('Notification' in window) || Notification.permission !== 'granted') return;
            if (!('serviceWorker' in navigator)) return;
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg && typeof reg.showNotification === 'function') {
                reg.showNotification(title, { body, tag: 'journey-live-alight' });
            }
        } catch (e) { /* notification unavailable — the aria-live announcement already covers this */ }
    }

    _legMode(mode) {
        return mode === 'overground' ? 'overground' : mode === 'dlr' ? 'dlr'
            : mode === 'tube' ? 'tube' : mode === 'elizabeth-line' ? 'elizabeth' : 'rail';
    }

    // ==================== SMART INSIGHTS ====================
    // ==================== ORIGIN TOGGLE (From Home / Current Location) ====================
    // Within ~250m of the saved home counts as "at home" for labels (GPS drift
    // indoors is routinely 50-150m). Routing still uses the exact GPS fix.
    _isNearHome(lat, lon) {
        const home = this.savedHome || this.home;
        if (!home || home.lat == null || home.lon == null) return false;
        return this.calculateDistance(lat, lon, home.lat, home.lon) <= 0.25;
    }

    homeLabel() {
        const home = this.savedHome || this.home;
        return (home && home.label) || `Home (${((home && home.postcode) || 'SE20').split(' ')[0]})`;
    }

    // Only an explicit toggle (this method) persists the chosen origin —
    // a missing/failed GPS fix falls back to Home for THIS session without
    // overwriting that persisted choice.
    setJourneyOrigin(origin) {
        clearTimeout(this._originDebounceTimer);
        this._originLookupRevision = (this._originLookupRevision || 0) + 1;
        this._originLookupController?.abort();
        this._invalidateJourneySearch();
        this.selectedOrigin = null;
        this.journeyOrigin = origin;
        try { localStorage.setItem('pengedash-journey-origin', origin); } catch (e) { /* ignore */ }
        const fromText = document.getElementById('from-text');
        if (origin === 'here') {
            if (fromText) fromText.textContent = 'Locating…';
            this._originStatus('Getting a fresh phone location. We will not substitute Home if this fails.');
            this.getCurrentLocation();
        } else {
            // Invalidate the held fix so a stale-but-truthy currentLocation can't
            // be picked up if the user switches back to 'here' without a fresh GPS wait.
            this.currentLocation = null;
            this._currentLocationAt = 0;
            if (fromText) fromText.textContent = this.homeLabel();
            this._originStatus('Saved Home selected. Postcodes locate the postcode centre, not your doorway.');
        }
        this._toggleOriginPicker(false);
    }

    // Shares ONE in-flight getCurrentPosition() call between the planner
    // (getCurrentLocation) and the Nearby-map follow (initGeolocation) so
    // opening the app never fires two GPS requests at once.
    _acquirePosition() {
        if (!navigator.geolocation) return Promise.reject(new Error('Phone location is unavailable.'));
        if (this._geoPromise) return this._geoPromise;
        this._geoPromise = new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: true, timeout: 8000, maximumAge: 60000
            });
        }).finally(() => { this._geoPromise = null; });
        return this._geoPromise;
    }

    // Re-entrant: a second call while one is already in flight joins the same
    // promise rather than firing a duplicate request.
    getCurrentLocation() {
        if (this.fetchingLocation) return this._locatingPromise || Promise.resolve();
        this.fetchingLocation = true;
        this._locatingPromise = this._fetchCurrentLocation().finally(() => { this.fetchingLocation = false; });
        return this._locatingPromise;
    }

    async _fetchCurrentLocation() {
        const fromText = document.getElementById('from-text');
        const setFrom = (t) => { if (fromText && this.journeyOrigin === 'here') fromText.textContent = t; };
        this.currentLocation = null;
        this._currentLocationAt = 0;

        if (!navigator.geolocation) {
            this._geoUnavailable = true;
            setFrom('Phone location unavailable');
            this._originStatus('Phone location unavailable. Choose Home, a station or a postcode.');
            return;
        }
        setFrom('Locating…');

        try {
            const position = await this._acquirePosition();
            if (this.journeyOrigin !== 'here') return;
            const fix = JourneyGuidance.journeyPhoneFix(position);
            this.currentLocation = { lat: fix.lat, lon: fix.lon };
            this._currentLocationAt = fix.timestamp;
            this._geoUnavailable = false;
            setFrom('Phone location');
            this._originStatus(`Phone fix accurate to approximately ${Math.ceil(fix.accuracy)} m. Refreshed before routing when older than 2 minutes. No background tracking.`);
            // Routing depends ONLY on the coordinates set above. Resolve the user's real
            // street name (e.g. "Tremaine Road, SE20") out of band so Plan From displays
            // their actual road even when close to Home.
            const location = this.currentLocation;
            this._reverseGeocodeStreet(location.lat, location.lon)
                .then(street => {
                    if (this.currentLocation !== location) return;
                    if (street?.label) {
                        location.label = street.label;
                        setFrom(`Phone · ${street.label}`);
                        return;
                    }
                    if (this._isNearHome(location.lat, location.lon)) {
                        setFrom(`Phone location near ${this.homeLabel()}`);
                        return;
                    }
                    return this.reverseGeocode(location).then(locationName => {
                        if (this.currentLocation === location && locationName) {
                            location.label = locationName;
                            setFrom(`Phone · ${locationName}`);
                        }
                    });
                })
                .catch(() => {
                    if (this.currentLocation === location && this._isNearHome(location.lat, location.lon)) {
                        setFrom(`Phone location near ${this.homeLabel()}`);
                    }
                });
        } catch (error) {
            console.error('Geolocation error:', error);
            if (this.journeyOrigin !== 'here') return;
            this.currentLocation = null;
            this._currentLocationAt = 0;
            this._geoUnavailable = true;
            setFrom('Phone location unavailable');
            this._originStatus(error.code === 1 ? 'Location permission denied. Enable it in your browser, or explicitly choose Home, a station or a postcode.' : (error.message || 'Location unavailable. Retry or choose a starting point.'));
        }
    }

    async reverseGeocode(coords) {
        try {
            // Use TfL's StopPoint search to find nearby stations/stops. Widened to
            // include bus/tram stops and a bigger radius than the original 500m —
            // a 500m rail/tube-only search came back empty in plenty of ordinary
            // residential spots (e.g. near Gipsy Hill), silently dropping straight
            // to raw coordinates even though a friendly name was one query away.
            let url = `https://api.tfl.gov.uk/StopPoint?lat=${coords.lat}&lon=${coords.lon}&stopTypes=NaptanRailStation,NaptanMetroStation,NaptanPublicBusCoachTram&radius=800`;
            if (CONFIG.TFL_APP_KEY) {
                url += `&app_id=${CONFIG.TFL_APP_ID}&app_key=${CONFIG.TFL_APP_KEY}`;
            }

            // Never let a hung TfL lookup wedge the label indefinitely.
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 5000);
            let response;
            try {
                response = await fetch(url, { signal: controller.signal });
            } finally {
                clearTimeout(timer);
            }
            const data = await response.json();

            if (data.stopPoints && data.stopPoints.length > 0) {
                return `Near ${this.cleanStationName(data.stopPoints[0].commonName)}`;
            }
        } catch (error) { /* fall through to the postcode lookup below */ }

        // Second-choice fallback: postcodes.io reverse lookup, so a spot with no
        // nearby stop/station still gets a real place name (its postcode ward)
        // instead of a bare lat/lon, which means nothing to the user.
        try {
            const res = await fetch(`${CONFIG.GEOCODE_URL}/postcodes?lon=${coords.lon}&lat=${coords.lat}&limit=1`);
            if (res.ok) {
                const json = await res.json();
                const r = json.result && json.result[0];
                const area = r && (r.admin_ward || r.parish || r.postcode);
                if (area) return `Near ${area}`;
            }
        } catch (error) { /* fall through to raw coordinates */ }

        return `${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)}`;
    }

    // ==================== FAVOURITE JOURNEYS ====================
    loadFavouriteJourneys() {
        try {
            const saved = localStorage.getItem('pengedash-favorite-journeys');
            this.favouriteJourneys = saved ? JSON.parse(saved) : [];
        } catch (e) {
            this.favouriteJourneys = [];
        }
    }

    saveFavouriteJourney(destination) {
        if (!destination) return;
        // Remove existing duplicate (case-insensitive)
        this.favouriteJourneys = this.favouriteJourneys.filter(
            f => f.destination.toLowerCase() !== destination.toLowerCase()
        );
        // Add to front
        this.favouriteJourneys.unshift({ destination, timestamp: Date.now() });
        // Max 5
        this.favouriteJourneys = this.favouriteJourneys.slice(0, 5);
        try {
            localStorage.setItem('pengedash-favorite-journeys', JSON.stringify(this.favouriteJourneys));
        } catch (e) { /* ignore */ }
        this.renderFavouriteJourneys();
    }

    removeFavouriteJourney(destination) {
        this.favouriteJourneys = this.favouriteJourneys.filter(
            f => f.destination.toLowerCase() !== destination.toLowerCase()
        );
        try {
            localStorage.setItem('pengedash-favorite-journeys', JSON.stringify(this.favouriteJourneys));
        } catch (e) { /* ignore */ }
        this.renderFavouriteJourneys();
    }

    renderFavouriteJourneys() {
        const list = document.getElementById('favourites-list');
        if (list) {
            const quickSet = new Set((this.destinations || []).map(d => String(d || '').toLowerCase().trim()));
            const display = (this.favouriteJourneys || [])
                .filter(f => !quickSet.has(String(f.destination || '').toLowerCase().trim()))
                .slice(0, 4);
            list.innerHTML = display.map(f =>
                `<span class="chip" data-destination="${this.escapeAttr(f.destination)}">${this._jIcon('clock', 12)} ${this.escapeHtml(f.destination)}<button class="chip-x" data-remove="${this.escapeAttr(f.destination)}" aria-label="Remove">&times;</button></span>`
            ).join('');
            list.querySelectorAll('.chip[data-destination]').forEach(chip => {
                chip.addEventListener('click', (e) => {
                    if (e.target.closest('.chip-x')) return;
                    const input = document.getElementById('destination-input');
                    input.value = chip.dataset.destination;
                    const clr = document.getElementById('destination-clear'); if (clr) clr.style.display = 'flex';
                    this.planJourney(chip.dataset.destination);
                });
            });
            list.querySelectorAll('.chip-x').forEach(x =>
                x.addEventListener('click', (e) => { e.stopPropagation(); this.removeFavouriteJourney(x.dataset.remove); }));
        }
        this.renderRecents();
    }

    // ==================== MAP (Leaflet) ====================
    setupNearbyLocation() {
        document.getElementById('nearby-here')?.addEventListener('click', () => { this._busesPreferHome = false; this.locateMe(); });
        document.getElementById('nearby-home')?.addEventListener('click', () => this.centerOnHome());
        document.getElementById('buses-here')?.addEventListener('click', () => { this._busesPreferHome = false; this.locateMe({ navigate: false }); });
        document.getElementById('buses-home')?.addEventListener('click', () => { this._busesPreferHome = true; this.centerOnHome({ navigate: false }); });
        document.querySelectorAll('[data-nearby-mode]').forEach(button => button.addEventListener('click', () => {
            this._nearbyMode = button.dataset.nearbyMode; this.filterNearby();
        }));
        // Nearby LIST | MAP toggle
        document.querySelectorAll('#nearby-view-switch [data-nearby-view]').forEach(tab => {
            tab.addEventListener('click', () => {
                const view = tab.dataset.nearbyView;
                this._nearbyView = view;
                document.querySelectorAll('#nearby-view-switch [data-nearby-view]').forEach(t => t.setAttribute('aria-selected', String(t === tab)));
                const mapCard = document.getElementById('map-card');
                const listWrap = document.getElementById('nearby-list-wrap');
                if (mapCard) mapCard.hidden = view !== 'map';
                if (listWrap) listWrap.hidden = view === 'map';
                if (view === 'map') {
                    setTimeout(() => {
                        if (!this.map) this.initMap?.();
                        this.map?.invalidateSize?.();
                        this.updateMap?.({ refit: true });
                    }, 80);
                }
            });
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && this.home?.isCurrentLocation
                && Date.now() - (this._nearbyPositionAt || 0) > 60000) this.locateMe({ navigate: false });
        });
        this.updateNearbyLocationUI();
    }

    filterNearby() {
        const mode = this._nearbyMode || 'all';
        let count = 0;
        document.querySelectorAll('#nearby-now-list .nearby-item').forEach(item => {
            const modes = (item.dataset.modes || '').split(' ');
            item.hidden = mode !== 'all' && !(mode === 'rail'
                ? modes.some(m => ['national-rail', 'overground', 'elizabeth-line', 'dlr'].includes(m)) : modes.includes(mode));
            if (!item.hidden) count++;
        });
        document.querySelectorAll('[data-nearby-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.nearbyMode === mode)));
        const empty = document.getElementById('nearby-filter-empty');
        if (empty) empty.hidden = mode === 'all' || count > 0;
        this.renderLiveDepartures?.();
        if (this.map) this.updateMap({ refit: false });
    }

    updateNearbyLocationUI(message) {
        const live = !!this.home?.isCurrentLocation;
        for (const [hereId, homeId] of [['nearby-here', 'nearby-home'], ['buses-here', 'buses-home']]) {
            document.getElementById(hereId)?.setAttribute('aria-pressed', String(live));
            document.getElementById(homeId)?.setAttribute('aria-pressed', String(!live));
        }
        const accuracy = this._nearbyAccuracy > 250 ? ` Approximate fix (+/-${Math.round(this._nearbyAccuracy)} m).` : '';
        const text = message || (live
            ? `Near your phone - fixed at ${new Date(this._nearbyPositionAt || Date.now()).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.${accuracy} Refresh Near me after moving.`
            : `Around ${this.home?.label || this.homeLabel()}. Tap Near me to use this phone's location.`)
            + (this._nearbyPartial ? ' Some nearby transport sources are unavailable.' : '');
        for (const id of ['nearby-location-status', 'buses-location-status']) {
            const node = document.getElementById(id); if (node) node.textContent = text;
        }
    }

    async centerOnHome({ network = false, navigate = true } = {}) {
        this._geoSelection = (this._geoSelection || 0) + 1;
        this._userPickedLocation = true;
        this._setLocateBusy(false);
        this.updateNearbyLocationUI('Returning to Home and finding nearby transport...');
        try {
            const home = this.savedHome || CONFIG.DEFAULT_HOME;
            const area = await this.resolveLocation(home, { persist: false, savePlace: false });
            if (!area) return;
            this.userLayer?.clearLayers();
            if (network) {
                this._tubeMap?.focusLocation([home.lat, home.lon]);
                const status = document.getElementById('tube-location-status');
                if (status) status.textContent = `Schematic station nearest Home: ${this._tubeMap?.focusedStation || 'not available'}. Not a walking-distance map.`;
            }
            else if (navigate) this.showScreen('nearby');
            if (this.currentScreen === 'buses') this.renderBusesScreen();
        } catch (error) { this.updateNearbyLocationUI(error.message); }
    }

    initMap() {
        if (this._mapInit) return;
        const el = document.getElementById('map');
        if (!el) return;
        if (typeof L === 'undefined') {
            // Leaflet not ready yet (slow CDN / offline) — try again on window load
            window.addEventListener('load', () => { if (typeof L !== 'undefined') this.initMap(); }, { once: true });
            return;
        }
        this._mapInit = true;
        try {
            const savedStyle = localStorage.getItem('pengedash-map-style');
            this._nearbyMapStyle = ['transit', 'bike', 'aerial'].includes(savedStyle) ? savedStyle : 'transit';
        } catch (_) { this._nearbyMapStyle = 'transit'; }
        document.querySelectorAll('#map-style-switch [data-map-style]').forEach(btn => {
            btn.setAttribute('aria-pressed', String(btn.dataset.mapStyle === this._nearbyMapStyle));
            btn.addEventListener('click', () => this.setNearbyMapStyle(btn.dataset.mapStyle));
        });
        const center = this.home ? [this.home.lat, this.home.lon] : [CONFIG.LOCATION.lat, CONFIG.LOCATION.lon];
        this.map = L.map(el, { zoomControl: true, attributionControl: true }).setView(center, 14);
        this._nearbyTileLayer = this._createMapTileLayer(this.map, null, this._nearbyMapStyle);
        this.radiusLayer = L.layerGroup().addTo(this.map);
        this.walkLayer = L.layerGroup().addTo(this.map);
        this.markersLayer = L.layerGroup().addTo(this.map);
        this.userLayer = L.layerGroup().addTo(this.map);
        this.routeLayer = L.layerGroup().addTo(this.map);

        // "Locate me" control (pinpoints the user's real position)
        const LocateCtl = L.Control.extend({
            options: { position: 'bottomright' },
            onAdd: () => {
                const btn = L.DomUtil.create('button', 'map-locate-btn');
                btn.innerHTML = '◎';
                btn.title = 'Find my location';
                btn.setAttribute('aria-label', 'Find my location');
                L.DomEvent.on(btn, 'click', (e) => { L.DomEvent.stop(e); this.locateMe(); });
                return btn;
            }
        });
        this.map.addControl(new LocateCtl());
        this.map.on('zoomend', () => this.updateMap({ refit: false }));

        this.updateMap();
    }

    _shortMapLabel(name) {
        return String(name || '')
            .replace(/\s+(Rail|Railway|Underground|Overground|Tram|DLR)\s+(Station|Stop)$/i, '')
            .replace(/\s+(Station|Stop)$/i, '')
            .replace(/\bJunction\b/i, 'Jn')
            .replace(/\bRoad\b/i, 'Rd')
            .trim();
    }

    _cmStationIcon(st, mode, nextMins, catchTier = '') {
        const icon = this._modeEmoji(mode);
        const shortName = this._shortMapLabel(st.name);
        const minsBadge = Number.isFinite(nextMins) && nextMins >= 0
            ? `<span class="cm-pin-mins${nextMins <= 3 ? ' urgent' : ''}">${nextMins <= 0 ? 'due' : nextMins + 'm'}</span>` : '';
        const selected = this._peekStopId === st.id ? ' selected' : '';
        const catchCls = catchTier === 'leave-in' ? ' cm-pin--catch-ok'
            : catchTier === 'leave-now' ? ' cm-pin--catch-now'
            : catchTier === 'too-late' ? ' cm-pin--catch-miss' : '';
        return L.divIcon({
            className: 'cm-pin-wrap',
            html: `<div class="cm-pin cm-pin--${mode}${catchCls}${selected}"><span>${icon}</span><span class="cm-pin-name">${this.escapeHtml(shortName)}</span>${minsBadge}</div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0]
        });
    }

    _cmBusIcon(stop, nextMins, compact = false) {
        const letter = String(stop.indicator || '').replace(/^Stop\s+/i, '').trim();
        const label = letter ? letter : 'Bus';
        const minsBadge = Number.isFinite(nextMins) && nextMins >= 0
            ? `<span class="cm-pin-mins${nextMins <= 3 ? ' urgent' : ''}">${nextMins <= 0 ? 'due' : nextMins + 'm'}</span>` : '';
        const selected = this._peekStopId === stop.id ? ' selected' : '';
        if (compact && !selected) {
            return L.divIcon({
                className: 'cm-pin-wrap',
                html: `<div class="cm-pin cm-pin--bus-dot" title="${this.escapeAttr(stop.name)}"></div>`,
                iconSize: [0, 0],
                iconAnchor: [0, 0]
            });
        }
        return L.divIcon({
            className: 'cm-pin-wrap',
            html: `<div class="cm-pin cm-pin--bus${selected}"><span>${this._jIcon('bus', 13)}</span><span>${this.escapeHtml(label)}</span>${minsBadge}</div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0]
        });
    }

    _buildMapTooltipHtml({ name, indicator, walk, distMeters, deps, isBus }) {
        const stopBadge = isBus && indicator
            ? `<span class="bus-stop-badge">Stop ${this.escapeHtml(String(indicator).replace(/^Stop\s+/i, '').trim())}</span>` : '';
        const distText = this._formatDistance(distMeters);
        const fromWho = this.home?.isCurrentLocation ? 'from you' : 'from Home';
        const depRows = (deps || []).slice(0, 2).map(d => {
            const label = (isBus && d.line ? `${d.line} → ` : (d.line ? `${d.line} · ` : '')) + (d.dest || 'Departure');
            const plat = (!isBus && d.platform && d.platform !== '-') ? ` P${this.escapeHtml(String(d.platform))}` : '';
            const mins = Number.isFinite(d.mins) ? (d.mins <= 0 ? 'due' : `${d.mins} min`) : (d.scheduledTime || '');
            return `<div class="cm-tt-dep"><span>${this.escapeHtml(label)}${plat}</span><b class="${Number.isFinite(d.mins) && d.mins <= 3 ? 'urgent' : ''}">${this.escapeHtml(mins)}</b></div>`;
        }).join('');
        return `<div class="cm-tt-head">${stopBadge}<span>${this.escapeHtml(name)}</span></div>
            <div class="cm-tt-dist">${this._jIcon('walk', 12)} ~${walk} min walk · ${this.escapeHtml(distText)} ${fromWho}</div>
            ${depRows ? `<div class="cm-tt-deps">${depRows}</div>` : ''}`;
    }

    async _drawNearbyWalkPath(item) {
        if (!this.map || !this.walkLayer || typeof L === 'undefined' || !this.home) return;
        const fromLat = +this.home.lat, fromLon = +this.home.lon, toLat = +item.lat, toLon = +item.lon;
        if (![fromLat, fromLon, toLat, toLon].every(Number.isFinite)) return;
        this.walkLayer.clearLayers();
        // Instant dashed guide line while street walking path resolves
        L.polyline([[fromLat, fromLon], [toLat, toLon]], {
            color: '#2563eb', weight: 3.5, opacity: 0.65, dashArray: '6 8'
        }).addTo(this.walkLayer);

        this._walkPathCache = this._walkPathCache || new Map();
        const key = `${fromLat.toFixed(4)},${fromLon.toFixed(4)}->${toLat.toFixed(4)},${toLon.toFixed(4)}`;
        const stopId = item.id;
        try {
            let walkInfo = this._walkPathCache.get(key);
            if (!walkInfo && typeof fetch === 'function') {
                const auth = this._tflAuth('&');
                const res = await fetch(`https://api.tfl.gov.uk/Journey/JourneyResults/${fromLat},${fromLon}/to/${toLat},${toLon}?mode=walking${auth}`, { signal: AbortSignal.timeout(6000) });
                if (res.ok) {
                    const data = await res.json();
                    const j = data?.journeys?.[0];
                    const leg = j?.legs?.[0];
                    let pts = [];
                    if (leg?.path?.lineString) {
                        const parsed = JSON.parse(leg.path.lineString);
                        if (Array.isArray(parsed)) pts = parsed.filter(p => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1]));
                    }
                    if (pts.length >= 2) {
                        walkInfo = { pts, mins: j.duration, distM: Math.round(leg.distance || 0) };
                        this._walkPathCache.set(key, walkInfo);
                    }
                }
            }
            if (!walkInfo || this._peekStopId !== stopId) return;
            this.walkLayer.clearLayers();
            L.polyline(walkInfo.pts, { color: '#2563eb', weight: 4.5, opacity: 0.9, dashArray: '8 7' }).addTo(this.walkLayer);
            const distEl = document.querySelector('#nearby-map-peek .nmp-dist');
            if (distEl && walkInfo.mins) {
                const fromWho = this.home?.isCurrentLocation ? 'from you' : 'from Home';
                const dTxt = walkInfo.distM ? this._formatDistance(walkInfo.distM) : this._formatDistance(item.distMeters);
                distEl.innerHTML = `${this._jIcon('walk', 12)} ${walkInfo.mins} min street walk · ${this.escapeHtml(dTxt)} ${this.escapeHtml(fromWho)}`;
            }
        } catch (_) { /* keep dashed guide line */ }
    }

    _showNearbyMapPeek(item) {
        const box = document.getElementById('nearby-map-peek');
        if (!box || !item) return;
        this._peekStopId = item.id;
        this._drawNearbyWalkPath(item);
        const accentMap = { overground: '#f97316', tube: '#dc241f', elizabeth: '#7c3aed', dlr: '#06b6d4', tram: '#10b981', bus: '#dc2626', rail: '#2563eb' };
        box.style.setProperty('--peek-accent', accentMap[item.mode] || '#2563eb');
        const stopBadge = item.isBus && item.indicator
            ? `<span class="bus-stop-badge">Stop ${this.escapeHtml(String(item.indicator).replace(/^Stop\s+/i, '').trim())}</span>` : '';
        const distText = this._formatDistance(item.distMeters);
        const fromWho = this.home?.isCurrentLocation ? 'from you' : 'from Home';
        const deps = (item.deps || []).slice(0, 3);
        const bufMins = this._boardingBuffer();
        const firstNumeric = deps.find(d => !d.cancelled && Number.isFinite(d.mins));
        const bestCatchable = deps.find(d => !d.cancelled && Number.isFinite(d.mins) && this._stationCatchability(d.mins, item.walk).catchable) || firstNumeric;
        const heroCatch = bestCatchable ? this._stationCatchability(bestCatchable.mins, item.walk) : { tier: 'unknown', label: '' };
        const catchPillText = heroCatch.tier === 'leave-in' ? 'CAN CATCH'
            : heroCatch.tier === 'leave-now' ? 'LEAVE NOW'
            : heroCatch.tier === 'too-late' ? 'CANNOT CATCH' : '';
        const catchPillHtml = catchPillText
            ? `<span class="nmp-catch-pill ${heroCatch.tier}">${catchPillText}</span>` : '';
        const totalNeeded = item.walk + bufMins;
        const breakdownHtml = bestCatchable
            ? `<div class="nmp-breakdown">
                <div><span class="nmp-bk">DEPARTURE IN</span><b class="nmp-bv">${bestCatchable.mins <= 0 ? 'DUE' : `${bestCatchable.mins} MIN`}</b></div>
                <div><span class="nmp-bk">WALK</span><b class="nmp-bv">${item.walk} MIN</b></div>
                <div><span class="nmp-bk">BUFFER</span><b class="nmp-bv">${bufMins} MIN</b></div>
                <div><span class="nmp-bk">NEEDED</span><b class="nmp-bv">${totalNeeded} MIN</b></div>
            </div>` : '';
        const depsHtml = deps.length
            ? deps.map(d => {
                const dest = (item.isBus && d.line ? `${d.line} → ` : (d.line ? `${d.line} · ` : '')) + (d.dest || 'Departure');
                const plat = (!item.isBus && d.platform && d.platform !== '-')
                    ? `<span class="nd-plat">P${this.escapeHtml(String(d.platform))}</span>` : '';
                const mins = Number.isFinite(d.mins) ? (d.mins <= 0 ? 'DUE' : `${d.mins} MIN`) : (d.scheduledTime || '');
                const catch_ = Number.isFinite(d.mins) ? this._stationCatchability(d.mins, item.walk) : { tier: 'unknown', label: '' };
                const badge = catch_.label ? `<span class="nd-catch ${catch_.tier}">${this.escapeHtml(catch_.label)}</span>` : '';
                return `<div class="nmp-dep ${catch_.tier}"><span class="nmp-dep-dest">${this._jIcon(item.isBus ? 'bus' : item.mode, 13)} ${this.escapeHtml(dest)}</span>${plat}${badge}<span class="nmp-dep-mins${catch_.tier === 'too-late' ? ' missed' : Number.isFinite(d.mins) && d.mins <= 3 ? ' urgent' : ''}">${this.escapeHtml(mins)}</span></div>`;
            }).join('')
            : `<div class="nmp-dep"><span class="nmp-dep-dest">${this._jIcon('unavailable', 13)} ${this.escapeHtml(item.isBus ? 'No buses due right now' : this._noTrainsReason(item, { checked: true }))}</span></div>`;
        box.hidden = false;
        box.innerHTML = `
            <div class="nmp-head">
                <div class="nmp-head-main">
                    <div class="nmp-title-row"><h4 class="nmp-title">${stopBadge}${this.escapeHtml(item.name)}</h4>${catchPillHtml}</div>
                    <p class="nmp-dist">${this._jIcon('walk', 12)} Walking route · ~${item.walk} min · ${this.escapeHtml(distText)} ${fromWho}</p>
                </div>
                <button type="button" class="nmp-close" id="nmp-close" aria-label="Close station preview">&times;</button>
            </div>
            ${breakdownHtml}
            <div class="nmp-deps">${depsHtml}</div>
            <footer class="nmp-actions">
                <button type="button" class="primary" id="nmp-route">${this._jIcon('route', 15)} PLAN ROUTE →</button>
                <button type="button" id="nmp-board">Live board ›</button>
            </footer>`;
        box.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        document.getElementById('nmp-close')?.addEventListener('click', () => {
            this._peekStopId = null;
            this.walkLayer?.clearLayers();
            box.hidden = true;
            this.updateMap({ refit: false });
        });
        document.getElementById('nmp-board')?.addEventListener('click', () => this.openStopModal(item.id, item.name, item.isBus));
        document.getElementById('nmp-route')?.addEventListener('click', () => {
            this._invalidateJourneySearch();
            const destInput = document.getElementById('destination-input');
            if (destInput) destInput.value = item.name;
            this.showScreen('plan');
            this.planJourney(item.name, { destPlace: { label: item.name, lat: item.lat, lon: item.lon } });
        });
    }

    updateMap({ refit = true } = {}) {
        if (!this.map || typeof L === 'undefined' || !this.home) return;
        this.markersLayer.clearLayers();
        this.radiusLayer.clearLayers();

        // Validate the centre — an undefined/NaN coord makes Leaflet fall back to a
        // zoomed-out world view (the "map shows the whole world" bug). Fall back to
        // the SE20 default coordinates if the home coords are somehow invalid.
        let lat = +this.home.lat, lon = +this.home.lon;
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            lat = CONFIG.LOCATION.lat; lon = CONFIG.LOCATION.lon;
        }
        const center = [lat, lon];

        // Walk-radius catchment rings (~80 m/min): 5, 10, and 15 min walk
        [{ r: 400, label: '5 min walk', op: 0.06 }, { r: 800, label: '10 min walk', op: 0.04 }, { r: 1200, label: '15 min walk', op: 0.025 }].forEach(c => {
            L.circle(center, { radius: c.r, color: '#0b24a8', weight: 1.4, opacity: 0.45, fillColor: '#0b24a8', fillOpacity: c.op, dashArray: '5 5' }).addTo(this.radiusLayer);
            const northLat = lat + (c.r / 111320);
            L.marker([northLat, lon], {
                interactive: false,
                icon: L.divIcon({
                    className: 'map-ring-label-wrap',
                    html: `<span class="map-ring-label">${c.label}</span>`,
                    iconSize: [0, 0], iconAnchor: [0, 0]
                })
            }).addTo(this.radiusLayer);
        });

        // Centre pin — "you are here" on a live GPS position, else the home base
        const onCurrent = !!this.home.isCurrentLocation;
        const centreLabel = this.home.label || (onCurrent ? 'You are here' : 'Home');
        L.marker(center, { icon: this._mapIcon(onCurrent ? 'here' : 'home'), title: centreLabel, zIndexOffset: 1000 }).addTo(this.markersLayer)
            .bindTooltip(`<b>${this.escapeHtml(centreLabel)}</b>`, { direction: 'top', offset: [0, -14], className: 'cm-map-tooltip' });
        const centreText = document.getElementById('nearby-map-centre');
        if (centreText) centreText.textContent = onCurrent ? 'Your location' : this.home.label || 'Home';

        const filterMode = this._nearbyMode || 'all';
        const matchesMode = (modes) => {
            if (filterMode === 'all') return true;
            if (filterMode === 'rail') return modes.some(m => ['national-rail', 'overground', 'elizabeth-line', 'dlr'].includes(m));
            return modes.includes(filterMode);
        };

        const zoom = typeof this.map.getZoom === 'function' ? this.map.getZoom() : 14;
        const compactBusPins = filterMode === 'all' && zoom < 15;
        const bounds = [center];
        const addItemMarker = (item) => {
            if (item.lat == null || item.lon == null || !Number.isFinite(+item.lat) || !Number.isFinite(+item.lon)) return;
            const validDeps = (item.deps || []).filter(d => !d.cancelled && Number.isFinite(d.mins) && d.mins >= 0);
            const catchableDep = validDeps.find(d => this._stationCatchability(d.mins, item.walk).catchable);
            const displayDep = catchableDep || validDeps[0];
            const catchTier = displayDep ? this._stationCatchability(displayDep.mins, item.walk).tier : '';
            const icon = item.isBus
                ? this._cmBusIcon(item, displayDep?.mins, compactBusPins)
                : this._cmStationIcon(item, item.mode, displayDep?.mins, catchTier);
            const m = L.marker([+item.lat, +item.lon], {
                icon,
                title: `${item.name} · ~${item.walk} min walk · ${this._formatDistance(item.distMeters)}`,
                zIndexOffset: item.isBus ? 200 : 500
            }).addTo(this.markersLayer);
            m.bindTooltip(this._buildMapTooltipHtml(item), {
                direction: 'top',
                offset: [0, -14],
                opacity: 1,
                className: 'cm-map-tooltip'
            });
            m.on('click', () => {
                this.map?.closePopup?.();
                this.markersLayer?.eachLayer?.(l => l.closeTooltip?.());
                this._showNearbyMapPeek(item);
                this.map.panTo([+item.lat, +item.lon], { animate: true });
                this.updateMap({ refit: false });
            });
            bounds.push([+item.lat, +item.lon]);
        };

        (this.nearbyStations || []).forEach(s => {
            const modes = s.modes || [];
            if (!matchesMode(modes)) return;
            const distMeters = Number.isFinite(+s.distance) ? +s.distance : Math.round(this.calculateDistance(lat, lon, s.lat, s.lon) * 1000);
            const walk = Math.max(1, Math.round(distMeters / 80));
            const deps = (this.stationData && this.stationData[s.id]) || s.nextDepartures || [];
            addItemMarker({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, mode: this._stationMode(s), isBus: false, distMeters, walk, deps });
        });
        (this.nearbyBusStops || []).forEach(b => {
            if (!matchesMode(['bus'])) return;
            const distMeters = Number.isFinite(+b.distance) ? +b.distance : Math.round(this.calculateDistance(lat, lon, b.lat, b.lon) * 1000);
            const walk = Math.max(1, Math.round(distMeters / 80));
            const deps = (this.busStopData && this.busStopData[b.id]) || [];
            addItemMarker({ id: b.id, name: b.name, indicator: b.indicator || '', lat: b.lat, lon: b.lon, mode: 'bus', isBus: true, distMeters, walk, deps });
        });

        // Frame the local area only when refit is requested (so live departure refreshes
        // or clicking a marker never fight the user's current pan/zoom).
        if (refit || !this._mapFrame) {
            this._mapFrame = { bounds: bounds.length > 1 ? bounds.slice() : null, center };
            this._applyMapFrame();
            setTimeout(() => { if (this.map) this.map.invalidateSize(); }, 200);
        }
    }

    // Small transient toast (used for location errors etc.)
    _toast(msg) {
        if (!msg) return;
        let el = document.getElementById('app-toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'app-toast';
            el.className = 'app-toast';
            document.body.appendChild(el);
        }
        el.textContent = msg;
        // reflow so the transition runs each time
        void el.offsetWidth;
        el.classList.add('show');
        clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
    }

    _setLocateBusy(busy) {
        document.querySelectorAll('#nearby-here, #tube-map-here, .map-locate-btn').forEach(btn => {
            btn.disabled = busy;
            btn.classList.toggle('busy', busy);
            btn.setAttribute('aria-busy', String(busy));
        });
    }

    // Blue map button: find the user's real position, drop a "you are here" dot,
    // AND recentre the whole app (Nearby list + map + journey) on it — not just a
    // temporary map pan. Fast, low-accuracy fix; visible error if it fails.
    async locateMe({ navigate = true, network = false } = {}) {
        if (this._locatingNearby && !network && !navigate) return this._locatingNearby;
        const report = message => {
            this.updateNearbyLocationUI(message);
            if (network) {
                const status = document.getElementById('tube-location-status');
                if (status) status.textContent = message || `Schematic station nearest phone: ${this._tubeMap?.focusedStation || 'not available'}. Not a walking-distance map.`;
            }
        };
        if (!navigator.geolocation) {
            report('Phone location is unavailable. Use Home or search a station instead.');
            return;
        }
        const selection = this._geoSelection = (this._geoSelection || 0) + 1;
        this._userPickedLocation = true;
        if (navigate && !network) this.showScreen('nearby');
        this._setLocateBusy(true);
        report('Finding your phone location...');
        const run = (async () => {
            try {
                const pos = await this._acquirePosition();
                if (selection !== this._geoSelection) return;
                if (!Number.isFinite(pos.coords.latitude) || !Number.isFinite(pos.coords.longitude)
                    || Math.abs(pos.coords.latitude) > 90 || Math.abs(pos.coords.longitude) > 180
                    || !Number.isFinite(pos.timestamp) || Date.now() - pos.timestamp > 120000 || pos.timestamp > Date.now() + 10000) {
                    throw new Error('Your phone returned an old or invalid location. Please try again.');
                }
                const here = [pos.coords.latitude, pos.coords.longitude];
                this._nearbyPositionAt = pos.timestamp;
                this._nearbyAccuracy = pos.coords.accuracy;
                this.currentLocation = { lat: here[0], lon: here[1] };
                this._currentLocationAt = pos.timestamp;
                const area = await this.relocateToCoords(here[0], here[1]);
                if (!area || selection !== this._geoSelection) return;
                if (this.userLayer && typeof L !== 'undefined') {
                    this.userLayer.clearLayers();
                    L.circleMarker(here, { radius: 8, color: '#fff', weight: 3, fillColor: '#2f6bff', fillOpacity: 1 })
                        .addTo(this.userLayer).bindPopup('You are here');
                }
                if (network) this._tubeMap?.focusLocation(here);
                if (this.currentScreen === 'buses') this.renderBusesScreen();
                report();
            } catch (error) {
                if (selection !== this._geoSelection) return;
                report(error.code === 1
                    ? 'Location permission denied. Allow location in browser settings, or use Home / station search. Your previous area is unchanged.'
                    : error.message || 'Could not get your location. Your previous area is unchanged; tap Near me to retry.');
            } finally {
                if (selection === this._geoSelection) this._setLocateBusy(false);
                if (this._locatingNearby === run) this._locatingNearby = null;
            }
        })();
        this._locatingNearby = run;
        return run;
    }

    drawJourneyRoute(journey, scrollToMap = false) {
        if (!this.map || typeof L === 'undefined' || !journey) return;
        this.routeLayer.clearLayers();
        const allPoints = [];
        const modeColour = { tube: '#dc241f', bus: '#e3221b', overground: '#ee7c0e',
            'dlr': '#00afad', 'national-rail': '#1d1d1b', walking: '#888', 'elizabeth-line': '#6950a1', cycle: '#12a150' };

        (journey.legs || []).forEach(leg => {
            const mode = leg.mode?.id || 'walking';
            const colour = modeColour[mode] || '#4361ee';
            let pts = [];
            try {
                const ls = leg.path && leg.path.lineString;
                if (ls) pts = JSON.parse(ls); // "[[lat,lon],...]"
            } catch (e) { /* fall back below */ }
            if (!pts || pts.length === 0) {
                // Fall back to straight line between leg endpoints
                const dp = leg.departurePoint, ap = leg.arrivalPoint;
                if (dp && ap) pts = [[dp.lat, dp.lon], [ap.lat, ap.lon]];
            }
            if (pts.length > 0) {
                L.polyline(pts, { color: colour, weight: 5, opacity: 0.8 }).addTo(this.routeLayer);
                allPoints.push(...pts);
            }
        });

        if (allPoints.length > 0) {
            this.map.fitBounds(L.latLngBounds(allPoints).pad(0.15));
            if (scrollToMap) document.getElementById('map-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }

    // ==================== SETTINGS (Saved screen) ====================
    setupSettings() {
        const setStatus = (msg, isErr) => {
            const s = document.getElementById('settings-status');
            if (s) { s.textContent = msg || ''; s.className = `settings-status ${isErr ? 'error' : ''}`; }
        };
        this._settingsResolve = async (input) => {
            setStatus('Locating…', false);
            try {
                const home = await this.resolveLocation(input);
                setStatus(`Moved to ${home.label}`, false);
                this.updateSettingsUI();
            } catch (e) {
                setStatus(e.message || 'Could not set that location', true);
            }
        };

        const setBtn = document.getElementById('settings-set-home');
        const input = document.getElementById('settings-postcode');
        if (setBtn && input) {
            setBtn.addEventListener('click', () => { const v = input.value.trim(); if (v) this._settingsResolve(v); });
            input.addEventListener('keypress', (e) => { if (e.key === 'Enter') setBtn.click(); });
        }
        const locBtn = document.getElementById('settings-use-location');
        if (locBtn) locBtn.addEventListener('click', () => {
            setStatus('Getting GPS…', false);
            if (!navigator.geolocation) { setStatus('Geolocation not supported', true); return; }
            navigator.geolocation.getCurrentPosition(
                (pos) => this._settingsResolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'Current area', postcode: '' }),
                () => setStatus('Location denied or unavailable', true),
                { enableHighAccuracy: true, timeout: 8000 }
            );
        });
        const reset = document.getElementById('settings-reset');
        if (reset) reset.addEventListener('click', () => this._settingsResolve(CONFIG.DEFAULT_HOME.postcode));

        this.updateSettingsUI();
    }

    updateSettingsUI() {
        const cur = document.getElementById('settings-current-label');
        if (cur) cur.textContent = this.homeLabel();
        const reset = document.getElementById('settings-reset');
        if (reset) reset.style.display = this.home.isDefault ? 'none' : 'block';
    }

    renderSavedPlaces() {
        const list = document.getElementById('saved-places-list');
        if (!list) return;
        if (!this.savedPlaces || this.savedPlaces.length === 0) {
            list.innerHTML = '<div class="saved-empty">No saved places yet — set a home or search to add some.</div>';
            return;
        }
        list.innerHTML = this.savedPlaces.map(p => `
            <div class="saved-item">
                <button class="saved-item-go" data-postcode="${this.escapeAttr(p.postcode || '')}" data-lat="${p.lat}" data-lon="${p.lon}" data-label="${this.escapeAttr(p.label)}">${this._jIcon('home', 16)} <span>${this.escapeHtml(p.label)}</span></button>
                <button class="saved-item-x" data-label="${this.escapeAttr(p.label)}" aria-label="Remove">&times;</button>
            </div>`).join('');
        list.querySelectorAll('.saved-item-go').forEach(b => b.addEventListener('click', () => {
            if (b.dataset.postcode) { this._settingsResolve(b.dataset.postcode); return; }
            const lat = parseFloat(b.dataset.lat), lon = parseFloat(b.dataset.lon);
            if (Number.isFinite(lat) && Number.isFinite(lon)) {
                this._settingsResolve({ lat, lon, label: b.dataset.label, postcode: '' });
            }
        }));
        list.querySelectorAll('.saved-item-x').forEach(x => x.addEventListener('click', () => {
            this.removeSavedPlace(x.dataset.label);
            this.renderSavedPlaces();
        }));
    }

    renderRecents() {
        const list = document.getElementById('saved-recents-list');
        if (!list) return;
        const recents = this.favouriteJourneys || [];
        if (recents.length === 0) {
            list.innerHTML = '<div class="saved-empty">No recent journeys yet.</div>';
            return;
        }
        list.innerHTML = recents.map(f => `
            <div class="saved-item">
                <button class="saved-item-go" data-destination="${this.escapeAttr(f.destination)}">${this._jIcon('clock', 16)} <span>${this.escapeHtml(f.destination)}</span></button>
                <button class="saved-item-x" data-remove="${this.escapeAttr(f.destination)}" aria-label="Remove">&times;</button>
            </div>`).join('');
        list.querySelectorAll('.saved-item-go').forEach(b => b.addEventListener('click', () => {
            const input = document.getElementById('destination-input');
            input.value = b.dataset.destination;
            this.planJourney(b.dataset.destination);
        }));
        list.querySelectorAll('.saved-item-x').forEach(x => x.addEventListener('click', () => {
            this.removeFavouriteJourney(x.dataset.remove);
            this.renderRecents();
        }));
    }

    // ==================== UTILITIES ====================
    escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    escapeAttr(str) {
        return String(str == null ? '' : str).replace(/'/g, "\\'").replace(/"/g, '&quot;');
    }

    getTimeAgo(date) {
        const seconds = Math.floor((new Date() - date) / 1000);

        if (seconds < 60) return 'Just now';
        if (seconds < 120) return '1 min ago';
        if (seconds < 3600) return `${Math.floor(seconds / 60)} mins ago`;

        return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    }
}

// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    window.pengeDash = new PengeDash();
});

// Web release checks and service-worker lifecycle live in app-updates.js.
