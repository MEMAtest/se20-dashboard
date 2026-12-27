/*
 * Journey guidance data helpers.
 *
 * This module deliberately contains no fetches or DOM work.  It turns TfL
 * JourneyResults legs and StopPoint arrivals into conservative, display-ready
 * data that a UI can render safely.
 */
(function attachJourneyGuidance(root, factory) {
    const api = factory();
    root.JourneyGuidance = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function journeyGuidanceFactory() {
    'use strict';

    const WALK_MODES = new Set(['walking', 'walk']);
    const CYCLE_MODES = new Set(['cycle', 'cycling']);
    const IGNORED_DIRECTION_WORDS = new Set([
        'station', 'underground', 'rail', 'railway', 'bus', 'stop', 'the',
        'line', 'platform', 'via', 'to', 'towards'
    ]);

    function asArray(value) {
        return Array.isArray(value) ? value : (value == null ? [] : [value]);
    }

    function text(value) {
        return typeof value === 'string' ? value.trim() : (value == null ? '' : String(value).trim());
    }

    function normaliseId(value) {
        return text(value).toLowerCase();
    }

    function readMode(leg) {
        return normaliseId(leg && leg.mode && (leg.mode.id || leg.mode.name)) || 'walking';
    }

    // "East Croydon Rail Station" -> "East Croydon": TfL's suffixes add length,
    // not meaning, on a phone screen (same rule as PengeDash.cleanStationName).
    function tidyStationName(name) {
        return text(name).replace(/ (Underground|Rail|DLR|Overground) Station$/i, '').replace(/ Station$/i, '')
            .replace(/\bFairfield Halls?\b/gi, 'Fairfield Halls').trim();
    }

    function pointName(point, fallback) {
        return tidyStationName(text(point && (point.commonName || point.name || point.localName || point.id)) || text(fallback));
    }

    function pointId(point) {
        return text(point && (point.individualStopId || point.naptanId || point.id || point.stopPointId)) || null;
    }

    function pointCoordinates(point) {
        const lat = Number(point && point.lat);
        const lon = Number(point && (point.lon != null ? point.lon : point.lng));
        return Number.isFinite(lat) && Number.isFinite(lon) ? { lat: lat, lon: lon } : null;
    }

    function firstText(values) {
        for (const value of values) {
            const found = text(value);
            if (found) return found;
        }
        return '';
    }

    function lineFromRouteOption(option) {
        const identifier = option && option.lineIdentifier;
        const id = firstText([
            option && option.lineId,
            option && option.id,
            identifier && identifier.id,
            identifier && identifier.lineId,
            identifier && identifier.name,
            option && option.name
        ]);
        const name = firstText([
            option && option.name,
            identifier && identifier.name,
            identifier && identifier.id,
            option && option.lineId,
            option && option.id
        ]) || id;
        return id ? { id: id, name: name } : null;
    }

    function directionValues(option) {
        if (!option || typeof option !== 'object') return [];
        const values = [];
        for (const value of asArray(option.directions)) values.push(value);
        values.push(option.direction, option.destination, option.destinationName, option.towards);
        return values.map(text).filter(Boolean);
    }

    function uniqueStrings(values) {
        const seen = new Set();
        return values.filter(value => {
            const key = normaliseId(value);
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }

    function stopCountFor(leg) {
        const path = leg && leg.path;
        const candidates = [
            leg && leg.stopCount,
            path && path.stopCount,
            path && path.stopPoints,
            path && path.stopPoint,
            leg && leg.stopPoints
        ];
        for (const value of candidates) {
            if (Array.isArray(value)) return value.length;
            const parsed = Number(value);
            if (Number.isFinite(parsed) && parsed >= 0) return parsed;
        }
        return 0;
    }

    function buildSegment(leg, index, destination, finalIndex) {
        const source = leg && typeof leg === 'object' ? leg : {};
        const mode = readMode(source);
        const routeOptions = asArray(source.routeOptions);
        const lines = [];
        const lineKeys = new Set();
        const directions = [];

        routeOptions.forEach(option => {
            const line = lineFromRouteOption(option);
            if (line && !lineKeys.has(normaliseId(line.id))) {
                lineKeys.add(normaliseId(line.id));
                lines.push(line);
            }
            directions.push.apply(directions, directionValues(option));
        });

        // Some otherwise-valid API shapes put the chosen line directly on a leg.
        if (!lines.length) {
            const direct = lineFromRouteOption({
                lineId: source.lineId,
                id: source.routeNumber,
                name: source.lineName || source.routeName
            });
            if (direct) lines.push(direct);
        }

        const directionNames = uniqueStrings(directions);
        const departurePoint = source.departurePoint || source.from || null;
        const arrivalPoint = source.arrivalPoint || source.to || null;
        return {
            index: index,
            original: leg,
            kind: WALK_MODES.has(mode) ? 'walk' : (CYCLE_MODES.has(mode) ? 'cycle' : 'transport'),
            mode: mode,
            fromName: pointName(departurePoint, index === 0 ? source.fromName : ''),
            toName: pointName(arrivalPoint, finalIndex === index ? destination : source.toName),
            departureTime: text(source.departureTime) || null,
            arrivalTime: text(source.arrivalTime) || null,
            durationMinutes: Number.isFinite(Number(source.duration)) ? Number(source.duration) : 0,
            stopCount: stopCountFor(source),
            lines: lines,
            acceptedLineIds: lines.map(line => line.id),
            // A string is easy to render; directionNames retains all TfL routeOptions
            // for matching rather than incorrectly treating routeOptions[0] as truth.
            direction: directionNames[0] ? tidyStationName(directionNames[0]) : null,
            directionNames: directionNames,
            departureStopId: pointId(departurePoint),
            targetStopId: pointId(arrivalPoint),
            departureCoordinates: pointCoordinates(departurePoint)
        };
    }

    function buildJourneyGuidance(legs, destination) {
        const input = Array.isArray(legs) ? legs : [];
        return { segments: input.map((leg, index) => buildSegment(leg, index, destination, input.length - 1)) };
    }

    function namesMatch(left, right) {
        const a = directionTokens(left);
        const b = directionTokens(right);
        if (!a.length || !b.length) return false;
        if (a.join(' ') === b.join(' ')) return true;
        // This covers names such as "Brixton" vs "Brixton Underground Station"
        // without accepting an unrelated word embedded in a longer phrase.
        const shorter = a.length <= b.length ? a : b;
        const longer = a.length <= b.length ? b : a;
        return shorter.every(token => longer.indexOf(token) !== -1);
    }

    function directionTokens(value) {
        return text(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ')
            .split(/\s+/).filter(token => token && !IGNORED_DIRECTION_WORDS.has(token));
    }

    function sameLine(first, second) {
        const firstIds = (first && first.acceptedLineIds || []).map(normaliseId).filter(Boolean);
        const secondIds = new Set((second && second.acceptedLineIds || []).map(normaliseId).filter(Boolean));
        return firstIds.some(id => secondIds.has(id));
    }

    function explicitThroughService(segment) {
        const original = segment && segment.original;
        if (!original || typeof original !== 'object') return false;
        if (original.isThroughService === true || original.throughService === true) return true;
        return asArray(original.routeOptions).some(option => option &&
            (option.isThroughService === true || option.throughService === true));
    }

    function serviceIdentity(segment) {
        const original = segment && segment.original;
        if (!original || typeof original !== 'object') return '';
        return normaliseId(firstText([
            original.vehicleId, original.serviceId, original.rid, original.trainId,
            original.routeOptions && original.routeOptions[0] && original.routeOptions[0].serviceId
        ]));
    }

    function isThroughService(currentSegment, nextSegment) {
        if (!currentSegment || !nextSegment || currentSegment.kind !== 'transport' || nextSegment.kind !== 'transport') return false;
        const explicitlyThrough = explicitThroughService(currentSegment) || explicitThroughService(nextSegment);
        const currentService = serviceIdentity(currentSegment);
        const nextService = serviceIdentity(nextSegment);
        // A shared line/operator and direction do not prove that the passenger
        // remains on the same vehicle. Only trust an explicit through-service flag
        // or a stable service/run identity carried across both legs.
        if (explicitlyThrough && !sameLine(currentSegment, nextSegment)) return false;
        if (!explicitlyThrough && (!currentService || currentService !== nextService)) return false;
        if (!sameLine(currentSegment, nextSegment) && currentSegment.mode !== nextSegment.mode) return false;
        const joinsAtSameStop = (currentSegment.targetStopId && nextSegment.departureStopId &&
            normaliseId(currentSegment.targetStopId) === normaliseId(nextSegment.departureStopId)) ||
            namesMatch(currentSegment.toName, nextSegment.fromName);
        if (!joinsAtSameStop) return false;
        const firstDirection = currentSegment.direction;
        const nextDirection = nextSegment.direction;
        return !firstDirection || !nextDirection || namesMatch(firstDirection, nextDirection);
    }

    function parseTimeMs(value) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : NaN;
    }

    function transferMinutes(currentSegment, nextSegment) {
        if (!currentSegment || !nextSegment) return null;
        if (isThroughService(currentSegment, nextSegment)) return 0;
        const arrival = parseTimeMs(currentSegment.arrivalTime);
        const departure = parseTimeMs(nextSegment.departureTime);
        if (!Number.isFinite(arrival) || !Number.isFinite(departure)) return null;
        return Math.max(0, Math.round((departure - arrival) / 60000));
    }

    function cancelled(arrival) {
        if (!arrival || typeof arrival !== 'object') return true;
        if (arrival.cancelled === true || arrival.isCancelled === true) return true;
        return /cancelled|canceled/i.test(text(arrival.status) + ' ' + text(arrival.timing && arrival.timing.status));
    }

    function arrivalTimeMs(arrival, nowMs) {
        const direct = parseTimeMs(arrival && (arrival.expectedArrival || arrival.expectedTime || arrival.timeToLive));
        if (Number.isFinite(direct)) return direct;
        const seconds = Number(arrival && arrival.timeToStation);
        return Number.isFinite(seconds) ? nowMs + seconds * 1000 : NaN;
    }

    function arrivalMatchesSegment(arrival, segment) {
        const accepted = new Set((segment && segment.acceptedLineIds || []).map(normaliseId).filter(Boolean));
        const lineId = normaliseId(arrival && (arrival.lineId || arrival.lineName || arrival.routeNumber));
        if (accepted.size && (!lineId || !accepted.has(lineId))) return false;

        const targetStop = normaliseId(segment && segment.targetStopId);
        const arrivalTarget = normaliseId(arrival && (arrival.destinationNaptanId || arrival.destinationStopId));
        if (targetStop && arrivalTarget && targetStop === arrivalTarget) return true;

        const expectedDirections = uniqueStrings((segment && segment.directionNames && segment.directionNames.length
            ? segment.directionNames : (segment && segment.direction ? [segment.direction] : [])));
        // Only use the leg target as a fallback when TfL supplied no route direction.
        if (!expectedDirections.length && segment && segment.toName) expectedDirections.push(segment.toName);
        if (!expectedDirections.length) return true;

        const actualDirections = [arrival && arrival.destinationName, arrival && arrival.towards, arrival && arrival.direction]
            .map(text).filter(Boolean);
        if (!actualDirections.length) return false;
        return expectedDirections.some(expected => actualDirections.some(actual => namesMatch(expected, actual)));
    }

    function normaliseDeparture(arrival, segment, nowMs) {
        const at = arrivalTimeMs(arrival, nowMs);
        if (!Number.isFinite(at) || at <= nowMs) return null;
        const planned = parseTimeMs(segment && segment.departureTime);
        // Earlier trains may be going the right way but are not catchable within
        // the selected itinerary. Keep a two-minute tolerance for prediction drift.
        if (Number.isFinite(planned) && at < planned - 2 * 60000) return null;
        if (!arrivalMatchesSegment(arrival, segment)) return null;
        const lineId = text(arrival.lineId || arrival.lineName || arrival.routeNumber) || null;
        const line = (segment && segment.lines || []).find(item => normaliseId(item.id) === normaliseId(lineId));
        return {
            serviceId: text(arrival.vehicleId || arrival.serviceId || arrival.id || arrival.$id) || null,
            lineId: lineId,
            lineName: text(arrival.lineName) || (line && line.name) || lineId,
            destination: text(arrival.destinationName || arrival.towards).replace(/\bFairfield Halls?\b/gi, 'Fairfield Halls') || null,
            direction: text(arrival.towards || arrival.direction || arrival.destinationName) || null,
            expectedTime: new Date(at).toISOString(),
            minutes: Math.max(0, Math.ceil((at - nowMs) / 60000)),
            platform: text(arrival.platformName || arrival.platform) || null,
            cancelled: false
        };
    }

    function normalizeTflDepartures(arrivals, segment, nowMs) {
        const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const output = [];
        const seen = new Set();
        asArray(arrivals).forEach(arrival => {
            if (cancelled(arrival)) return;
            const item = normaliseDeparture(arrival, segment, now);
            if (!item) return;
            const key = item.serviceId
                ? [normaliseId(item.lineId), normaliseId(item.serviceId)].join('|')
                : [normaliseId(item.lineId), normaliseId(item.destination), item.expectedTime].join('|');
            if (seen.has(key)) return;
            seen.add(key);
            output.push(item);
        });
        return output.sort((first, second) => Date.parse(first.expectedTime) - Date.parse(second.expectedTime));
    }

    function isLiveEligible(departureTime, nowMs, windowMinutes) {
        const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const window = windowMinutes == null ? 30 : Number(windowMinutes);
        const departure = parseTimeMs(departureTime);
        return Number.isFinite(departure) && Number.isFinite(window) && window >= 0 &&
            departure >= now && departure <= now + window * 60000;
    }

    // TfL StopPoint/arrival data is inconsistent about how it labels a bus stop
    // letter/indicator: "->E", "Stop C", "C", or nothing at all. Normalise to a
    // short bare code (e.g. "C") or null when there isn't a usable one.
    function normalizeStopLetter(raw) {
        let value = text(raw).replace(/^->/, '').trim();
        value = value.replace(/^stop\s+/i, '').trim();
        if (!value || !/^[A-Za-z0-9]{1,3}$/.test(value)) return null;
        return value.toUpperCase();
    }

    // "Ride N stops" with correct singular/plural, or null when TfL didn't give
    // us a usable stop count (never render "Ride undefined stops").
    function formatBusStopCount(stopCount) {
        const n = Number(stopCount);
        if (!Number.isFinite(n) || n <= 0) return null;
        const rounded = Math.round(n);
        return `Ride ${rounded} stop${rounded === 1 ? '' : 's'}`;
    }

    // "towards X" for boarding guidance, suppressed when the direction is just
    // the leg's own destination restated (so we don't say "towards Brixton" right
    // next to "get off at Brixton").
    function directionLabel(direction, toName) {
        const dir = text(direction);
        if (!dir) return null;
        if (namesMatch(dir, toName)) return null;
        return `towards ${dir}`;
    }

    function isCallingPatternCompatible(callingPoints, fromName, toName) {
        const points = asArray(callingPoints);
        const boardingIndex = points.findIndex(point => namesMatch(
            point && (point.name || point.locationName || point.stationName) || point, fromName));
        const targetIndex = points.findIndex(point => namesMatch(
            point && (point.name || point.locationName || point.stationName) || point, toName));
        return boardingIndex >= 0 && targetIndex > boardingIndex;
    }

    // ---- Live "on the journey" follow-along helpers (pure — nowMs is always
    // passed in, never read from the clock here) ----

    // Which leg the passenger should be following right now. Defaults to the
    // first not-yet-arrived leg; before the journey starts that's leg 0, after
    // the last arrival it's the final leg (so the view never runs off the end).
    function currentLegIndex(segments, nowMs) {
        const list = Array.isArray(segments) ? segments : [];
        if (!list.length) return 0;
        const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : NaN;
        if (!Number.isFinite(now)) return 0;
        for (let i = 0; i < list.length; i++) {
            const arrival = parseTimeMs(list[i] && list[i].arrivalTime);
            // TfL routinely omits arrivalTime on a leg. Treat an unparseable time
            // as already passed (skip forward) rather than "still current forever"
            // — otherwise one bad leg permanently stalls progression through the
            // rest of the journey. minutesUntilAlight/stopsRemaining are untouched
            // and keep returning null for this leg's own timing.
            if (!Number.isFinite(arrival)) continue;
            if (arrival > now) return i;
        }
        return list.length - 1;
    }

    // Minutes until the current leg's alighting point, or null when the leg has
    // no usable arrival time (never guess/fabricate a countdown).
    function minutesUntilAlight(segment, nowMs) {
        const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : NaN;
        const arrival = parseTimeMs(segment && segment.arrivalTime);
        if (!Number.isFinite(arrival) || !Number.isFinite(now)) return null;
        return Math.max(0, Math.round((arrival - now) / 60000));
    }

    // Stops remaining on the current leg, scaled from the leg's total stop count
    // and duration by elapsed time. Conservative: null when we lack enough data
    // to estimate rather than showing a fabricated number.
    function stopsRemaining(segment, nowMs) {
        const total = Number(segment && segment.stopCount);
        if (!Number.isFinite(total) || total <= 0) return null;
        const departure = parseTimeMs(segment && segment.departureTime);
        const arrival = parseTimeMs(segment && segment.arrivalTime);
        const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : NaN;
        if (!Number.isFinite(departure) || !Number.isFinite(arrival) || !Number.isFinite(now) || arrival <= departure) {
            return Math.round(total);
        }
        const elapsed = Math.min(1, Math.max(0, (now - departure) / (arrival - departure)));
        return Math.max(0, Math.round(total * (1 - elapsed)));
    }

    // Fire an "get off soon" alert once minutes-to-alight drops to/below the
    // threshold, and never again for the same leg. `lastAlertedIndex` is
    // whatever this returned on the previous call (start with null/undefined) —
    // the caller stores it on the instance and passes it back in, so alerting
    // stays idempotent without this module touching any state itself.
    function shouldFireAlightAlert(segment, index, nowMs, lastAlertedIndex, thresholdMinutes) {
        const threshold = thresholdMinutes == null ? 2 : Number(thresholdMinutes);
        if (lastAlertedIndex === index) return false;
        const minutes = minutesUntilAlight(segment, nowMs);
        if (minutes == null) return false;
        return minutes <= threshold;
    }

    // Defect-2 fix: bundles currentLegIndex + shouldFireAlightAlert so a call
    // site cannot accidentally alert off a previewed/manually-selected display
    // leg. Always resolves the time-derived leg itself — a caller has no lever
    // here to substitute a different (e.g. manually navigated) index.
    function resolveLiveAlert(segments, nowMs, lastAlertedIndex, thresholdMinutes) {
        const list = Array.isArray(segments) ? segments : [];
        const index = currentLegIndex(list, nowMs);
        const segment = list[index] || null;
        const shouldFire = !!segment && shouldFireAlightAlert(segment, index, nowMs, lastAlertedIndex, thresholdMinutes);
        return { index: index, segment: segment, shouldFire: shouldFire };
    }

    // Number(...) coerces null/undefined/''/false to 0 — a legitimate walk time —
    // so "unknown" would silently read as "no walk at all". Only real numeric
    // input (including numeric strings) counts as known.
    function strictNumber(value) {
        if (value === null || value === undefined || value === '' || typeof value === 'boolean') return NaN;
        const n = Number(value);
        return Number.isFinite(n) ? n : NaN;
    }

    // Of a sorted-ascending list of later same-line/same-direction arrivals,
    // the first one that itself clears the walk (margin >= 0 — "run" or better).
    // A later bus that is STILL inside the walk window is exactly as uncatchable
    // as the one it would be replacing, so it must never be promoted. Returns
    // null when nothing in the list is catchable, or when walk isn't known (we
    // can't assert catchability without it).
    function selectCatchableNext(candidateMins, walkMins) {
        const walk = strictNumber(walkMins);
        if (!Number.isFinite(walk)) return null;
        const list = Array.isArray(candidateMins) ? candidateMins : [];
        for (let i = 0; i < list.length; i++) {
            const mins = strictNumber(list[i]);
            if (Number.isFinite(mins) && mins - walk >= 0) return mins;
        }
        return null;
    }

    // Walk-aware "can I catch it", resolved into what should actually be the
    // most prominent number on a bus card. A "miss" tier must never leave the
    // big number reading the unreachable bus's time OR a later bus that is
    // itself still inside the walk window — it promotes the first genuinely
    // catchable later arrival (via selectCatchableNext) and demotes the missed
    // one to a struck-through secondary note. `nextCandidateMins` is every
    // later same-line/same-direction arrival's minutes, sorted ascending —
    // not just "the next one".
    function resolveBusProminence(arrivalMins, walkMins, nextCandidateMins) {
        const arrival = strictNumber(arrivalMins);
        const walk = strictNumber(walkMins);
        const walkKnown = Number.isFinite(walk);
        const margin = walkKnown ? arrival - walk : NaN;
        const tier = (walkKnown && margin >= 2) ? 'go' : (walkKnown && margin >= 0) ? 'run' : 'miss';
        if (tier !== 'miss') {
            return { tier: tier, catchLabel: tier === 'go' ? `Leave in ${margin} min` : 'Leave now',
                displayMins: arrival, displayMuted: false, struckMins: null };
        }
        const candidates = Array.isArray(nextCandidateMins) ? nextCandidateMins
            : (typeof nextCandidateMins === 'number' ? [nextCandidateMins] : []);
        const nextCatchable = selectCatchableNext(candidates, walk);
        const hasNext = nextCatchable != null;
        return {
            tier: tier,
            catchLabel: hasNext ? `Too late — next in ${nextCatchable} min` : 'Just missed',
            displayMins: hasNext ? nextCatchable : arrival,
            displayMuted: !hasNext,
            struckMins: hasNext ? arrival : null
        };
    }

    // Which epoch a "leave in" countdown should tick from: live data (when we
    // have a live departure for the boarding leg) takes precedence over the
    // scheduled plan time, so a results-list card doesn't disagree with the
    // Details screen it links to. `source` tells the caller whether to show
    // this as live or scheduled, so it never implies precision we don't have.
    function resolveLeaveCountdown(scheduleEpochMs, liveEpochMs) {
        const live = Number(liveEpochMs);
        if (Number.isFinite(live) && live > 0) return { epochMs: live, source: 'live' };
        const scheduled = Number(scheduleEpochMs);
        return { epochMs: Number.isFinite(scheduled) ? scheduled : null, source: 'scheduled' };
    }

    const NON_TIME_BOARD_WORDS = /^(on time|delayed|cancelled|canceled|no report|not available|due|-)$/i;

    // A bare "HH:MM" clock reading, resolved to an epoch relative to `nowMs`.
    // Board data never carries a date, only a clock — so a reading that's more
    // than ~12h in the past is actually tomorrow (crossed midnight), and one
    // more than ~12h ahead is actually today/yesterday, not a ~24h countdown.
    function parseClockToEpoch(hhmm, nowMs) {
        const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
        if (!match) return null;
        const h = +match[1], m = +match[2];
        if (h > 23 || m > 59) return null;
        const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const candidate = new Date(now);
        candidate.setHours(h, m, 0, 0);
        let epoch = candidate.getTime();
        if (epoch < now - 12 * 3600000) epoch += 24 * 3600000;
        else if (epoch > now + 12 * 3600000) epoch -= 24 * 3600000;
        return epoch;
    }

    // Resolves a board departure record to an epoch, preferring the most
    // reliable field available rather than assuming any one field is present
    // or in a parseable shape: an integer minutes-to-departure field first
    // (most reliable — no clock-crossing ambiguity), then a real "HH:MM"
    // expectedTime, then falling back to scheduledTime when expectedTime is
    // missing or a non-time status word ("On time"/"Delayed"/"Cancelled"/etc).
    // `source` is 'live-mins' or 'live' only when we resolved an actual live
    // reading — a caller must treat anything else as schedule-only.
    function resolveBoardDeparture(departure, nowMs) {
        const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const d = departure && typeof departure === 'object' ? departure : {};
        if (Number.isFinite(Number(d.mins))) {
            return { epochMs: now + Math.max(0, Number(d.mins)) * 60000, source: 'live-mins' };
        }
        const expected = String(d.expectedTime || '').trim();
        if (expected && !NON_TIME_BOARD_WORDS.test(expected)) {
            const epoch = parseClockToEpoch(expected, now);
            if (epoch != null) return { epochMs: epoch, source: 'live' };
        }
        const scheduled = String(d.scheduledTime || '').trim();
        if (scheduled && !NON_TIME_BOARD_WORDS.test(scheduled)) {
            const epoch = parseClockToEpoch(scheduled, now);
            if (epoch != null) return { epochMs: epoch, source: 'scheduled' };
        }
        return { epochMs: null, source: 'unknown' };
    }

    function normaliseBoardText(value) {
        return text(value).toLowerCase().replace(/\b(underground|railway|rail|bus|station|stop)\b/g, ' ')
            .replace(/[^a-z0-9]+/g, ' ').trim();
    }

    // Picks the one departure (from a station board) we can confidently say IS
    // the boarding leg's service, for driving a "live" claim. An exact
    // scheduled-time string match is trusted outright; anything looser is only
    // trusted within a tight 1-minute tolerance AND a matching destination —
    // a platform badge can tolerate a fuzzy 3-minute nearest-match, but a
    // "live" countdown cannot: two departures a couple of minutes apart would
    // let it confidently show the wrong service's time. No corroborating
    // destination and no exact match means no confident match — stay on sched.
    function selectConfidentDeparture(departures, targetTime, targetDestination, nowMs) {
        const list = Array.isArray(departures) ? departures : [];
        const target = text(targetTime);
        if (!target) return null;
        const exact = list.find(d => text(d && d.scheduledTime) === target);
        if (exact) return exact;
        const targetDest = normaliseBoardText(targetDestination);
        if (!targetDest) return null;
        const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const targetClock = parseClockToEpoch(target, now);
        if (targetClock == null) return null;
        let best = null, bestDiff = Infinity;
        list.forEach(d => {
            const dClock = parseClockToEpoch(text(d && d.scheduledTime), now);
            if (dClock == null) return;
            const diff = Math.abs(dClock - targetClock);
            if (diff > 60000) return; // tight tolerance for a *live* claim only
            const dest = normaliseBoardText((d && (d.destination || d.dest)) || '');
            if (!dest || (!dest.includes(targetDest) && !targetDest.includes(dest))) return;
            if (diff < bestDiff) { best = d; bestDiff = diff; }
        });
        return best;
    }

    // Answers "get me there in N minutes" — a duration CONSTRAINT (journey takes
    // <= N minutes), never a departure offset. Pure/no-clock: caller supplies the
    // journeys array and the max; this never reads a fetch or the system clock.
    // Returns { maxMinutes, matchIndexes, allMatch, noneMatch, fastest, fastestIndex, message }.
    // - matchIndexes: indexes into `journeys` whose duration <= maxMinutes (a
    //   journey with a missing/non-numeric duration never counts as a match).
    // - fastest/fastestIndex: the shortest-duration journey with a usable
    //   duration, regardless of whether it matches — this is the near-miss
    //   fallback so "nothing fits" never means "show nothing".
    // - message: plain-language summary for the caller to surface.
    function applyDurationConstraint(journeys, maxMinutes) {
        const list = Array.isArray(journeys) ? journeys : [];
        const max = Number(maxMinutes);
        const hasMax = Number.isFinite(max) && max > 0;

        const usable = list
            .map((j, index) => ({ index, duration: (j && j.duration != null) ? Number(j.duration) : NaN }))
            .filter(e => Number.isFinite(e.duration));

        let fastest = null, fastestIndex = -1;
        usable.forEach(e => {
            if (fastest == null || e.duration < fastest) { fastest = e.duration; fastestIndex = e.index; }
        });

        if (!hasMax) {
            // No constraint set — every journey with a usable duration "matches".
            return {
                maxMinutes: null,
                matchIndexes: usable.map(e => e.index),
                allMatch: true,
                noneMatch: false,
                fastest, fastestIndex,
                message: null
            };
        }

        const matches = usable.filter(e => e.duration <= max);
        const matchIndexes = matches.map(e => e.index);
        const noneMatch = usable.length > 0 && matches.length === 0;
        const allMatch = usable.length > 0 && matches.length === usable.length;

        let message;
        if (usable.length === 0) {
            message = null; // no usable durations at all — nothing to say
        } else if (noneMatch) {
            message = `No route makes it in ${max} min — quickest is ${fastest} min.`;
        } else if (allMatch) {
            message = `All routes make it in ${max} min or less.`;
        } else {
            message = `${matchIndexes.length} of ${usable.length} routes make it in ${max} min or less.`;
        }

        return { maxMinutes: max, matchIndexes, allMatch, noneMatch, fastest, fastestIndex, message };
    }

    // TfL's unzoned timestamps are London wall time, even on a phone abroad.
    function tflJourneyInstant(value) {
        if (typeof value !== 'string') return NaN;
        if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) return Date.parse(value);
        const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(value);
        if (!match) return NaN;
        const parts = match.slice(1).map(Number);
        const wall = Date.UTC(parts[0], parts[1] - 1, ...parts.slice(2));
        const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London',
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
        const candidates = [wall, wall - 3600000].filter(epoch => {
            const actual = Object.fromEntries(formatter.formatToParts(new Date(epoch)).map(p => [p.type, p.value]));
            return ['year', 'month', 'day', 'hour', 'minute', 'second'].every((key, index) => Number(actual[key]) === parts[index]);
        });
        // Ambiguous clock-change times are not sufficient evidence of quickest.
        return candidates.length === 1 ? candidates[0] : NaN;
    }

    function tubeConnectionUrl(origin, destination, tubeOnly = false, now = Date.now()) {
        const endpoint = place => {
            if (place && /^(?:940G|910G)[A-Za-z0-9]+$/.test(place.routingId || '')) return place.routingId;
            if (place && /^(?:940G|910G)[A-Za-z0-9]+$/.test(place.id || '')) return place.id;
            if (place && Number.isFinite(place.lat) && Number.isFinite(place.lon)
                && Math.abs(place.lat) <= 90 && Math.abs(place.lon) <= 180) return `${place.lat},${place.lon}`;
            throw new Error('Select a valid origin and destination.');
        };
        if (!destination || !/^(?:940G|HUB)[A-Za-z0-9]+$/.test(destination.id || '')) throw new Error('Choose a Tube destination.');
        if (origin?.id && origin.id === destination.id) throw new Error('You have selected the same station. Choose another destination.');
        const from = endpoint(origin), to = endpoint(destination);
        if (from === to) throw new Error('You have selected the same station. Choose another destination.');
        const url = new URL(`https://api.tfl.gov.uk/Journey/JourneyResults/${encodeURIComponent(from)}/to/${encodeURIComponent(to)}`);
        url.searchParams.set('journeyPreference', 'leasttime');
        url.searchParams.set('mode', tubeOnly ? 'tube,walking' : 'tube,bus,national-rail,overground,dlr,elizabeth-line,tram,walking');
        const departureClock = journeyDepartureClock(now);
        for (const [key, value] of Object.entries(departureClock)) url.searchParams.set(key, value);
        return url.href;
    }

    function journeyDepartureClock(now = Date.now(), offset = 0) {
        const nextMinute = new Date(Math.ceil((now + 1) / 60000) * 60000 + Math.max(0, Number(offset) || 0) * 60000);
        const clock = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London',
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
            .formatToParts(nextMinute).map(p => [p.type, p.value]));
        return { date: `${clock.year}${clock.month}${clock.day}`, time: `${clock.hour}${clock.minute}`, timeIs: 'Departing' };
    }

    function journeyTargetClock(now = Date.now(), { mode = 'Departing', time = '', dayOffset = null, date = '' } = {}) {
        const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(time || '').trim());
        if (!match) return journeyDepartureClock(now, 0);
        const [, targetHour, targetMinute] = match;
        const fmt = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/London',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        });
        const partsOf = ms => Object.fromEntries(fmt.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
        const cur = partsOf(now);
        const curMins = Number(cur.hour) * 60 + Number(cur.minute);
        const targetMins = Number(targetHour) * 60 + Number(targetMinute);

        // Explicit YYYY-MM-DD or YYYYMMDD date wins when valid.
        const explicitDate = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(String(date || '').trim());
        let dateStr;
        if (explicitDate) {
            dateStr = `${explicitDate[1]}${explicitDate[2]}${explicitDate[3]}`;
        } else {
            let addDays = 0;
            if (Number.isInteger(dayOffset) && dayOffset >= 0) {
                addDays = dayOffset;
                if (addDays === 0 && targetMins <= curMins) addDays = 1;
            } else if (targetMins <= curMins) {
                addDays = 1;
            }
            const dateParts = addDays > 0
                ? partsOf(Date.UTC(Number(cur.year), Number(cur.month) - 1, Number(cur.day), 12, 0, 0) + addDays * 86400000)
                : cur;
            dateStr = `${dateParts.year}${dateParts.month}${dateParts.day}`;
        }
        return {
            date: dateStr,
            time: `${targetHour}${targetMinute}`,
            timeIs: mode === 'Arriving' ? 'Arriving' : 'Departing'
        };
    }

    function formatJourneyShareText({ origin = '', destination = '', journey = null, liveSegment = null } = {}) {
        const overview = journey ? journeyOverview(journey) : null;
        const londonTime = value => Number.isFinite(value)
            ? new Date(value).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })
            : '';
        const route = [text(origin), text(destination)].filter(Boolean).join(' → ');
        const parts = [];
        if (route) parts.push(route);
        if (overview && Number.isFinite(overview.duration)) {
            const dep = londonTime(overview.departure);
            const arr = londonTime(overview.arrival);
            const windowStr = dep && arr ? ` (${dep}–${arr})` : (arr ? ` (arrives ${arr})` : '');
            parts.push(`${overview.duration} min${windowStr}`);
        }
        const legs = Array.isArray(journey?.legs) ? journey.legs : [];
        const lines = legs
            .filter(l => !WALK_MODES.has(readMode(l)))
            .map(l => {
                const opt = Array.isArray(l.routeOptions) ? l.routeOptions[0] : null;
                return text(opt?.name || l.mode?.name || l.mode?.id);
            })
            .filter(Boolean);
        if (lines.length) parts.push(lines.join(' › '));
        if (journey?.fare && Number.isFinite(journey.fare.totalCost)) {
            parts.push(`£${(journey.fare.totalCost / 100).toFixed(2)}`);
        }
        if (liveSegment) {
            const stop = text(liveSegment.alightAt || liveSegment.boardAt);
            const arr = londonTime(liveSegment.arrivalMs || tflJourneyInstant(liveSegment.arrivalTime));
            if (stop && arr) parts.push(`Next: ${stop} at ${arr}`);
        }
        return parts.join(' · ') || 'Journey route';
    }

    function rankTubeConnections(data, now = Date.now(), tubeOnly = false) {
        if (!data || !Array.isArray(data.journeys)) throw new Error('TfL did not return a confirmed route. Please retry or check TfL Journey Planner.');
        const candidates = [];
        for (const journey of data.journeys.slice(0, 100)) {
            const legs = journey.legs;
            if (!Array.isArray(legs) || !legs.length || legs.length > 100 || !legs.some(l => l?.mode?.id === 'tube')) continue;
            if (legs.some(l => !l || typeof l.mode?.id !== 'string')) continue;
            if (tubeOnly && legs.some(l => !['tube', 'walking'].includes(l.mode?.id))) continue;
            const departure = tflJourneyInstant(journey.startDateTime), arrival = tflJourneyInstant(journey.arrivalDateTime);
            if (!Number.isFinite(departure) || !Number.isFinite(arrival) || departure < now - 1000
                || arrival <= now || arrival <= departure || arrival - now > 36 * 3600000
                || !Number.isFinite(journey.duration) || journey.duration <= 0) continue;
            const services = legs.filter(l => !['walking', 'walk'].includes(l.mode?.id));
            let changes = 0;
            for (let index = 1; index < services.length; index++) {
                if (!isThroughService(services[index - 1], services[index])) changes++;
            }
            const walks = legs.filter(l => ['walking', 'walk'].includes(l.mode?.id));
            const walking = walks.every(l => Number.isFinite(l.duration) && l.duration >= 0)
                ? Math.ceil(walks.reduce((sum, l) => sum + l.duration, 0)) : null;
            candidates.push({ journey, departure, arrival, changes, walking,
                totalMinutes: Math.ceil((arrival - now) / 60000),
                leaveInMinutes: Math.max(0, Math.ceil((departure - now) / 60000)) });
        }
        candidates.sort((a, b) => a.arrival - b.arrival || a.changes - b.changes || a.journey.duration - b.journey.duration);
        const seen = new Set();
        return candidates.filter(({ journey }) => {
            const signature = JSON.stringify(journey.legs.map(l => [l.mode?.id,
                l.departurePoint?.naptanId || l.departurePoint?.commonName,
                l.arrivalPoint?.naptanId || l.arrivalPoint?.commonName,
                (Array.isArray(l.routeOptions) ? l.routeOptions : []).filter(Boolean).map(r => r.lineIdentifier?.id || r.name).sort()]));
            if (seen.has(signature)) return false;
            seen.add(signature); return true;
        }).slice(0, 3);
    }

    function validJourneyCoordinates(point) {
        return !!point && Number.isFinite(point.lat) && Number.isFinite(point.lon) &&
            point.lat >= -90 && point.lat <= 90 && point.lon >= -180 && point.lon <= 180;
    }

    function journeyPhoneFix(position, now = Date.now()) {
        const point = { lat: position?.coords?.latitude, lon: position?.coords?.longitude };
        const accuracy = position?.coords?.accuracy;
        const timestamp = position?.timestamp;
        if (!validJourneyCoordinates(point) || !Number.isFinite(timestamp) || now - timestamp > 120000 || timestamp - now > 10000)
            throw new Error('Phone location is stale or invalid. Retry, or choose a station or postcode.');
        if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 500)
            throw new Error('Phone location is too approximate for routing. Retry outside, or choose a station or postcode.');
        return { ...point, accuracy, timestamp };
    }

    function widgetJourneySelection(search) {
        const query = new URLSearchParams(search);
        if (query.get('widget') !== '1') return null;
        const label = query.get('fromName') || '', latText = query.get('fromLat'), lonText = query.get('fromLon');
        const origin = { label, lat: latText === null || latText.trim() === '' ? NaN : Number(latText), lon: lonText === null || lonText.trim() === '' ? NaN : Number(lonText) };
        const safeLabel = value => value.length > 0 && value.length <= 120 && !/[\x00-\x1f\x7f<>]/.test(value);
        if (query.has('line')) {
            const lineId = query.get('line');
            if (!['windrush','victoria','jubilee','northern','elizabeth','bakerloo','central','circle','district','hammersmith-city','metropolitan','piccadilly','waterloo-city','dlr','tram','liberty','lioness','mildmay','suffragette','weaver'].includes(lineId) || ['from','fromLat','fromLon','fromName','to','toId'].some(k => query.has(k)))
                throw new Error('Widget line is invalid. Select a line again.');
            return { kind: 'line', lineId };
        }
        const phone = query.get('from') === 'phone';
        if (phone ? ['fromLat','fromLon','fromName'].some(k => query.has(k)) : !safeLabel(label) || !validJourneyCoordinates(origin)) throw new Error('Widget starting point is invalid. Select a station again.');
        const to = query.get('to'), id = query.get('toId');
        if ((to || id) && (!safeLabel(to || '') || !/^(?:\d{1,12}|(?:HUB|940G|910G|490)[A-Za-z0-9]{1,70})$/.test(id || '')))
            throw new Error('Widget destination is invalid. Select a station again.');
        if (phone && !(to && id)) throw new Error('Widget home destination is missing. Configure your home station.');
        return { kind: phone ? 'phone' : 'station', origin: phone ? null : origin, destination: to && id ? { label: to, id } : null };
    }

    function journeyOverview(journey) {
        const legs = Array.isArray(journey?.legs) ? journey.legs : [];
        const walking = legs.filter(l => l.mode?.id === 'walking');
        return {
            // Transit-leg distance values are not reliable enough to sum into a
            // total. Only show the explicitly labelled walking distance.
            walkingDistance: walking.length && walking.every(l => Number.isFinite(l.distance) && l.distance >= 0) ? walking.reduce((sum, l) => sum + l.distance, 0) : null,
            walking: walking.every(l => Number.isFinite(l.duration) && l.duration >= 0) ? walking.reduce((sum, l) => sum + l.duration, 0) : null,
            arrival: tflJourneyInstant(journey?.arrivalDateTime),
            departure: tflJourneyInstant(journey?.startDateTime),
            duration: Number.isFinite(journey?.duration) && journey.duration >= 0 ? journey.duration : null,
            services: legs.filter(l => !['walking', 'cycle'].includes(l.mode?.id)).length
        };
    }

    function journeyMapLegs(journey) {
        return (Array.isArray(journey?.legs) ? journey.legs : []).slice(0, 100).map(leg => {
            let points = [];
            try { points = JSON.parse(leg.path?.lineString || '[]'); } catch (e) { /* use labelled approximate endpoints */ }
            const valid = p => Array.isArray(p) && p.length === 2 && validJourneyCoordinates({ lat: p[0], lon: p[1] });
            const approximate = !Array.isArray(points) || points.length < 2 || points.length > 20000 || !points.every(valid);
            if (approximate) points = [leg.departurePoint, leg.arrivalPoint].filter(validJourneyCoordinates).map(p => [p.lat, p.lon]);
            return { points: points.length >= 2 ? points : [], approximate, mode: leg.mode?.id || 'unknown',
                from: leg.departurePoint?.commonName || 'Start', to: leg.arrivalPoint?.commonName || 'Stop' };
        });
    }

    return Object.freeze({
        validJourneyCoordinates,
        journeyPhoneFix,
        widgetJourneySelection,
        journeyDepartureClock,
        journeyTargetClock,
        formatJourneyShareText,
        journeyOverview,
        journeyMapLegs,
        tflJourneyInstant,
        tubeConnectionUrl,
        rankTubeConnections,
        buildJourneyGuidance: buildJourneyGuidance,
        applyDurationConstraint: applyDurationConstraint,
        resolveBusProminence: resolveBusProminence,
        selectCatchableNext: selectCatchableNext,
        resolveLeaveCountdown: resolveLeaveCountdown,
        resolveBoardDeparture: resolveBoardDeparture,
        selectConfidentDeparture: selectConfidentDeparture,
        isThroughService: isThroughService,
        transferMinutes: transferMinutes,
        normalizeTflDepartures: normalizeTflDepartures,
        isLiveEligible: isLiveEligible,
        isCallingPatternCompatible: isCallingPatternCompatible,
        normalizeStopLetter: normalizeStopLetter,
        formatBusStopCount: formatBusStopCount,
        directionLabel: directionLabel,
        currentLegIndex: currentLegIndex,
        minutesUntilAlight: minutesUntilAlight,
        stopsRemaining: stopsRemaining,
        shouldFireAlightAlert: shouldFireAlightAlert,
        resolveLiveAlert: resolveLiveAlert
    });
}));
