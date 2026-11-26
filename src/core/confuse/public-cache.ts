const CACHE_SECONDS = 300;
const CREATED_AT_HEADER = 'X-Sub-Convert-Cached-At';

export async function publicCacheKey(origin: string, kind: string, input: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return new URL('/.sub-convert-cache/v2/' + kind + '/' + hash, origin).href;
}

function edgeCache(): Cache | undefined {
    return (globalThis as unknown as { caches?: CacheStorage & { default?: Cache } }).caches?.default;
}

export async function readPublicCache(key: string): Promise<string | undefined> {
    try {
        const response = await edgeCache()?.match(key);
        if (!response) return undefined;
        const createdAt = Number(response.headers.get(CREATED_AT_HEADER));
        const age = Date.now() - createdAt;
        // Enforce freshness in code as well as HTTP metadata. Missing or stale
        // metadata is a miss, including entries written by older deployments.
        if (!Number.isFinite(createdAt) || createdAt <= 0 || age < 0 || age >= CACHE_SECONDS * 1000) {
            await edgeCache()?.delete(key);
            return undefined;
        }
        return await response.text();
    } catch {
        return undefined;
    }
}

export async function writePublicCache(key: string, body: string): Promise<void> {
    try {
        await edgeCache()?.put(key, new Response(body, {
            headers: {
                'Cache-Control': 'public, max-age=' + CACHE_SECONDS,
                [CREATED_AT_HEADER]: String(Date.now())
            }
        }));
    } catch {
        // Cache availability must not affect conversion.
    }
}
