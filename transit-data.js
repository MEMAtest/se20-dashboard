(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.TransitData = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const MAX_BOARD_AGE = 90 * 1000;
    const BACKUP_CACHE_MS = 30 * 1000;
    const backupState = new WeakMap();
    const formatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    const clock = value => formatter.format(new Date(value));
    const recent = (at, now) => Number.isFinite(at) && now - at <= MAX_BOARD_AGE && at <= now + 30000;
    const stationName = name => String(name || '').toLowerCase().replace(/\s+(?:(?:railway|rail|overground)\s+)?station$/, '').replace(/[^a-z0-9]/g, '');

    function freshBoard(board, now = Date.now()) {
        return !!board && Number.isFinite(board.at) && board.at <= now
            && now - board.at <= MAX_BOARD_AGE && !board.error && Array.isArray(board.deps);
    }

    function liveRequest(url) {
        return { url, options: { cache: 'no-store', signal: AbortSignal.timeout(10000) } };
    }

    async function json(fetcher, url) {
        const request = liveRequest(url);
        const response = await fetcher(request.url, request.options);
        if (!response.ok || response.headers?.get('X-Journey-Cached') === 'true') throw new Error('Live source unavailable');
        return response.json();
    }

    function backupBoard(data, { crs, name }, now) {
        const match = data?.request?.station?.resolution;
        const at = Date.parse(data?.generated_at);
        const feed = data?.live_data;
        const darwinImpaired = feed?.type === 'impaired' && (!Array.isArray(feed.feeds) || !feed.feeds.length
            || feed.feeds.some(item => !item?.id || item.id === 'darwin'));
        if (data?.type !== 'ok' || match?.type !== 'station' || !/^[A-Z]{3}$/.test(match.crs)
            || (crs ? match.crs !== crs : !stationName(name) || stationName(match.name) !== stationName(name))
            || !recent(at, now) || !['arriving', 'impaired'].includes(feed?.type) || darwinImpaired
            || !Array.isArray(data.data)) throw new Error('Unverified backup board');
        const departures = data.data.flatMap(row => {
            const destination = row?.destination?.name;
            const sched = Date.parse(row?.departs?.scheduled);
            const estimate = row?.departs?.estimate;
            if (row?.station?.crs !== match.crs || row.advertised !== true || typeof destination !== 'string' || !destination.trim()
                || !Number.isFinite(sched) || !['forecast', 'actual', 'cancelled', 'delayed_no_estimate', 'no_information'].includes(estimate?.type)) return [];
            if (estimate.type === 'actual') return [];
            const forecast = estimate.type === 'forecast' ? Date.parse(estimate.at) : NaN;
            if (estimate.type === 'forecast' && !Number.isFinite(forecast)) return [];
            const due = Number.isFinite(forecast) ? forecast : sched;
            if (due < now - 60000 || due > now + 2 * 60 * 60000) return [];
            const callingPoints = Array.isArray(row.calling_points) ? row.calling_points.slice(0, 100).flatMap(p => {
                if (p?.station?.type !== 'station' || typeof p.station.name !== 'string') return [];
                const time = Date.parse(p.time?.estimate?.at || p.time?.scheduled);
                return [{ name: p.station.name, crs: p.station.crs, time: Number.isFinite(time) ? clock(time) : '', cancelled: p.time?.estimate?.type === 'cancelled' }];
            }) : [];
            return [{
                destination, scheduledTime: clock(sched), expectedTime: Number.isFinite(forecast) ? clock(forecast) : '',
                due, mins: Math.ceil((due - now) / 60000), platform: row.platform?.type === 'known' && typeof row.platform.number === 'string' ? row.platform.number : '',
                forecastStatus: estimate.type, cancelled: estimate.type === 'cancelled',
                delayed: estimate.type === 'delayed_no_estimate' || forecast - sched >= 60000,
                reason: typeof row.delay_reason === 'string' ? row.delay_reason : null,
                line: typeof row.train?.operator?.name === 'string' ? row.train.operator.name : '',
                callingPoints: [{ name: match.name, crs: match.crs, time: clock(due) }, ...callingPoints], rid: null
            }];
        }).sort((a, b) => a.due - b.due);
        if (!departures.length && data.data.length) throw new Error('No verified upcoming backup rows');
        return { at: Math.min(at, now), provider: 'Trainiac', station: match, departures };
    }

    async function loadBackup(station, { fetcher, backupBase, now }) {
        const key = station.crs || station.name?.replace(/\s+(?:(?:railway|rail|overground)\s+)?station$/i, '').trim();
        if (!backupBase || !key || key.length > 100) throw new Error('No backup station');
        if (!backupState.has(fetcher)) backupState.set(fetcher, { boards: new Map(), retryAt: 0, pending: 0, queue: [] });
        const state = backupState.get(fetcher);
        const url = `${backupBase}/v1/departures/${encodeURIComponent(key)}?limit=15`;
        let entry = state.boards.get(url);
        if (!entry || now < entry.at || now - entry.at >= BACKUP_CACHE_MS) {
            if (now < state.retryAt) throw new Error('Rail backup temporarily throttled');
            if (state.boards.size >= 64) state.boards.delete(state.boards.keys().next().value);
            entry = { at: now };
            state.boards.set(url, entry);
            entry.result = (async () => {
                if (state.pending >= 3) await new Promise(resolve => state.queue.push(resolve));
                else state.pending++;
                try {
                    if (now < state.retryAt) throw new Error('Rail backup temporarily throttled');
                    const { options } = liveRequest(url);
                    const response = await fetcher(url, { ...options, credentials: 'omit', referrerPolicy: 'no-referrer' });
                    if (response.status === 429 || response.status === 503) {
                        const retry = response.headers?.get('Retry-After');
                        const delay = /^\d+$/.test(retry || '') ? Number(retry) * 1000 : Date.parse(retry) - now;
                        state.retryAt = Math.max(state.retryAt, now + (delay > 0 ? delay : BACKUP_CACHE_MS));
                    }
                    if (!response.ok || response.headers?.get('X-Journey-Cached') === 'true') throw new Error('Rail backup unavailable');
                    return await response.json();
                } finally {
                    const next = state.queue.shift();
                    if (next) next();
                    else state.pending--;
                }
            })().catch(error => {
                if (state.boards.get(url) === entry) state.boards.delete(url);
                throw error;
            });
        }
        return backupBoard(await entry.result, station, now);
    }

    async function loadRailBoard(station, { fetcher = fetch, railBase, backupBase, requireDirect = false, now = Date.now() } = {}) {
        const crs = /^[A-Z]{3}$/.test(station.crs || '') ? station.crs : '';
        try {
            const query = crs ? new URLSearchParams({ crs })
                : Number.isFinite(Number(station.lat)) && Number.isFinite(Number(station.lon)) && station.lat != null && station.lon != null
                    ? new URLSearchParams({ lat: station.lat, lon: station.lon }) : null;
            if (!query) throw new Error('Missing rail station');
            if (requireDirect) query.set('direct', '1');
            const data = await json(fetcher, `${railBase}/api/board?${query}`);
            if (!data || data.error || !Array.isArray(data.departures) || data.warming === true) throw new Error('Rail source unavailable');
            if (requireDirect && (data.source !== 'darwin' || !/^[A-Z]{3}$/.test(data.station?.crs || ''))) throw new Error('Direct Darwin unavailable');
            if (crs && data.station && data.station.crs !== crs) throw new Error('Wrong rail station');
            const at = Date.parse(data.source === 'huxley' ? data.timestamp : data.lastUpdate);
            if (!recent(at, now)) throw new Error('Rail source stale');
            return { at: Math.min(at, now), provider: null, source: data.source, station: data.station, departures: data.departures };
        } catch (error) {
            if (requireDirect) throw error;
            return loadBackup({ crs, name: station.name }, { fetcher, backupBase, now });
        }
    }

    async function loadBoard(station, { fetcher = fetch, railBase, backupBase, auth = '', now = Date.now() } = {}) {
        try {
            const data = await loadRailBoard(station, { fetcher, railBase, backupBase, now });
            return { at: data.at, error: false, source: 'National Rail', provider: data.provider, partial: false,
                deps: data.departures.filter(d => typeof d.destination === 'string').slice(0, 15).map(d => ({
                    dest: d.destination, sched: d.scheduledTime, exp: d.expectedTime,
                    expectedArrival: Number.isFinite(d.due) ? new Date(d.due).toISOString() : undefined,
                    plat: d.platform, cancelled: !!d.cancelled, rid: d.rid || null, delayed: !!d.delayed,
                    mins: d.mins, line: d.line || '', reason: d.reason || null, forecastStatus: d.forecastStatus,
                    callingPoints: d.callingPoints, exitAdvice: d.exitAdvice, loading: d.loading, association: d.association
                })) };
        } catch (_) { /* An independent, explicitly partial TfL source may still work. */ }
        try {
            const id = station.tflId || station.id;
            if (!/^[A-Za-z0-9]+$/.test(id || '')) throw new Error('Invalid stop');
            const data = await json(fetcher, `https://api.tfl.gov.uk/StopPoint/${id}/Arrivals${auth}`);
            if (!Array.isArray(data)) throw new Error('TfL unavailable');
            const deps = data.filter(d => d.naptanId === id && typeof d.destinationName === 'string'
                && ['tube', 'overground', 'dlr', 'elizabeth-line', 'tram'].includes(d.modeName)
                && Number.isFinite(Date.parse(d.expectedArrival)) && Date.parse(d.expectedArrival) >= now
                && Number.isFinite(Date.parse(d.timestamp)) && now - Date.parse(d.timestamp) <= MAX_BOARD_AGE
                && Date.parse(d.timestamp) <= now + 30000)
                .sort((a, b) => Date.parse(a.expectedArrival) - Date.parse(b.expectedArrival))
                .slice(0, 15).map(d => ({ dest: d.destinationName, exp: clock(d.expectedArrival),
                    expectedArrival: d.expectedArrival,
                    plat: /unknown/i.test(d.platformName || '') ? '' : (d.platformName || '').replace(/^Platform\s+/i, ''), cancelled: false,
                    mins: Math.max(0, Math.ceil((Date.parse(d.expectedArrival) - now) / 60000)), line: d.lineName || '', rid: null }));
            if (!deps.length) throw new Error('No verified TfL predictions');
            return { at: now, error: false, source: 'TfL', partial: true, deps };
        } catch (_) {
            return { at: now, error: true, source: null, partial: true, deps: [] };
        }
    }

    function isLiveUrl(url) {
        return /\/Arrivals(?:\/|$)/i.test(url.pathname)
            || (url.hostname === 'api.traini.ac' && url.pathname.startsWith('/v1/departures/'))
            || /\/api\/(?:board|service|journey|train)(?:\/|$)/i.test(url.pathname)
            || /\/Line\/.*\/(?:Status|Disruption)(?:\/|$)/i.test(url.pathname)
            || /\/StopPoint\/[^/]+\/Disruption(?:\/|$)/i.test(url.pathname)
            || /\/Journey\//i.test(url.pathname) || /\/crowding\//i.test(url.pathname);
    }
    return { loadBoard, loadRailBoard, freshBoard, isLiveUrl, MAX_BOARD_AGE };
}));
