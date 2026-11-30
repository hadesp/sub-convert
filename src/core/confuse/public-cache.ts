import type { ClashType } from '../../types';

const CACHE_SECONDS = 300;
const BASE_RETENTION_SECONDS = 24 * 60 * 60;
const CREATED_AT_HEADER = 'X-Sub-Convert-Cached-At';

export async function publicCacheKey(origin: string, kind: string, input: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return new URL('/.sub-convert-cache/v2/' + kind + '/' + hash, origin).href;
}

function edgeCache(): Cache | undefined {
    return (globalThis as unknown as { caches?: CacheStorage & { default?: Cache } }).caches?.default;
}

async function readEntry(key: string, maxAgeSeconds: number) {
    try {
        const response = await edgeCache()?.match(key);
        if (!response) return undefined;
        const createdAt = Number(response.headers.get(CREATED_AT_HEADER));
        const age = Date.now() - createdAt;
        // Enforce freshness in code as well as HTTP metadata. Missing or stale
        // metadata is a miss, including entries written by older deployments.
        // Do not delete on a miss: another request may already have replaced it.
        if (!Number.isFinite(createdAt) || createdAt <= 0 || age < 0 || age >= maxAgeSeconds * 1000) return;
        return { body: await response.text(), createdAt };
    } catch {
        return undefined;
    }
}

export async function readPublicCache(key: string): Promise<string | undefined> {
    return (await readEntry(key, CACHE_SECONDS))?.body;
}

async function writeEntry(key: string, body: string, retentionSeconds: number): Promise<void> {
    try {
        await edgeCache()?.put(key, new Response(body, {
            headers: {
                'Cache-Control': 'public, max-age=' + retentionSeconds,
                [CREATED_AT_HEADER]: String(Date.now())
            }
        }));
    } catch {
        // Cache availability must not affect conversion.
    }
}

export function writePublicCache(key: string, body: string): Promise<void> {
    return writeEntry(key, body, CACHE_SECONDS);
}

export interface PublicBase {
    ini: string;
    config: ClashType;
}

export interface CachedPublicBase extends PublicBase {
    freshUntil: number;
    expiresAt: number;
}

// One cache write links the INI used for node filters to its rendered base.
// The request's actual providers are attached later, outside this cache.
export async function readPublicBase(key: string): Promise<CachedPublicBase | undefined> {
    const entry = await readEntry(key, BASE_RETENTION_SECONDS);
    if (!entry) return;
    try {
        const base: PublicBase = JSON.parse(entry.body);
        if (typeof base.ini !== 'string' || !base.config || !Array.isArray(base.config['proxy-groups'])
            || !Array.isArray(base.config.rules) || !Array.isArray(base.config.proxies) || base.config.proxies.length
            || Object.keys(base.config['proxy-providers'] ?? {}).length) return;
        return { ...base, freshUntil: entry.createdAt + CACHE_SECONDS * 1000,
            expiresAt: entry.createdAt + BASE_RETENTION_SECONDS * 1000 };
    } catch { return undefined; }
}

export function writePublicBase(key: string, base: PublicBase): Promise<void> {
    return writeEntry(key, JSON.stringify(base), BASE_RETENTION_SECONDS);
}
