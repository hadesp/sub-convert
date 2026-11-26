import assert from 'node:assert/strict';
import { publicCacheKey, readPublicCache, writePublicCache } from '../src/core/confuse/public-cache';

const entries = new Map<string, Response>();
const originalNow = Date.now;
const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
let now = 2_000_000_000_000;
Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: {
    match: async (key: string) => entries.get(key)?.clone(),
    put: async (key: string, value: Response) => { entries.set(key, value.clone()); },
    delete: async (key: string) => entries.delete(key)
} } });
Date.now = () => now;
try {
    const key = await publicCacheKey('https://worker.example', 'template', 'public-template');
    assert.match(key, /\/v2\/template\/[0-9a-f]{64}$/);
    assert.equal(await readPublicCache(key), undefined);
    await writePublicCache(key, 'fresh public configuration');
    assert.equal(await readPublicCache(key), 'fresh public configuration');
    now += 299_999;
    assert.equal(await readPublicCache(key), 'fresh public configuration');
    now += 1;
    assert.equal(await readPublicCache(key), undefined);
    assert.equal(entries.has(key), false);
    entries.set(key, new Response('legacy body without creation metadata'));
    assert.equal(await readPublicCache(key), undefined);
    entries.set(key, new Response('invalid timestamp', { headers: { 'X-Sub-Convert-Cached-At': 'invalid' } }));
    assert.equal(await readPublicCache(key), undefined);
    entries.set(key, new Response('future timestamp', { headers: { 'X-Sub-Convert-Cached-At': String(now + 1) } }));
    assert.equal(await readPublicCache(key), undefined);
    assert.equal((entries.size), 0);
    console.log('Public cache freshness checks passed: fresh, expired, legacy, invalid and future entries.');
} finally {
    Date.now = originalNow;
    if (originalCaches) Object.defineProperty(globalThis, 'caches', originalCaches);
    else Reflect.deleteProperty(globalThis, 'caches');
}
