// Journey — London Transit Cloudflare Worker
// Serves edge-cached API helpers (reverse geocoding) and falls back to static ASSETS.

const GEO_TTL_SECONDS = 86400; // 24 hours per ~11m grid cell

async function handleReverseGeocode(request, ctx) {
    if (request.method !== 'GET') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
            status: 405,
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
    }
    const url = new URL(request.url);
    const lat = Number(url.searchParams.get('lat'));
    const lon = Number(url.searchParams.get('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 49 || lat > 61 || lon < -9 || lon > 3) {
        return new Response(JSON.stringify({ error: 'Invalid UK coordinates' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
    }

    // Round to 4 decimal places (~11 m) to maximize edge cache hits without leaking exact doorway coords.
    const rLat = lat.toFixed(4);
    const rLon = lon.toFixed(4);
    const cacheKey = new Request(`https://journey-geo-cache.internal/v1/reverse?lat=${rLat}&lon=${rLon}`, { method: 'GET' });
    const cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    try {
        const upstream = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(rLat)}&lon=${encodeURIComponent(rLon)}&zoom=18`,
            {
                signal: AbortSignal.timeout(3500),
                headers: {
                    Accept: 'application/json',
                    'User-Agent': 'JourneyLondonTransit/1.0 (+https://journey.omosanya.com)'
                }
            }
        );
        if (!upstream.ok) {
            return new Response(JSON.stringify({ error: 'Geocoder unavailable' }), {
                status: 502,
                headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
            });
        }
        const data = await upstream.json();
        const a = data?.address || {};
        const road = a.road || a.pedestrian || a.footway || a.residential || a.path || a.neighbourhood || a.suburb || '';
        const postcode = String(a.postcode || '').trim().toUpperCase();
        const outcode = postcode ? postcode.split(/\s+/)[0] : '';
        const label = road && outcode ? `${road}, ${outcode}` : (road || outcode || '');
        const payload = JSON.stringify({ road, postcode, outcode, label });
        const response = new Response(payload, {
            status: 200,
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': `public, max-age=${GEO_TTL_SECONDS}, s-maxage=${GEO_TTL_SECONDS}`
            }
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
    } catch (err) {
        console.error(JSON.stringify({ event: 'reverse_geocode_error', message: String(err?.message || err) }));
        return new Response(JSON.stringify({ error: 'Geocoder timeout' }), {
            status: 504,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        });
    }
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        if (url.pathname === '/api/reverse-geocode') {
            return handleReverseGeocode(request, ctx);
        }
        return env.ASSETS.fetch(request);
    }
};
