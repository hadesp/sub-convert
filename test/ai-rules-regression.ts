import assert from 'node:assert/strict';
import { aiRuleResponse, validateAiDomains } from '../src/core/ai-rules';
import snapshots from '../src/core/ai-rule-fallbacks.json';
import { createApp } from '../src/app';

const entries = new Map<string, Response>();
const originalFetch = globalThis.fetch;
const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
const originalNow = Date.now;
let now = 2_000_000_000_000;
let fail = false;
let unsafe = false;
let fetches = 0;
const definitions = snapshots as Record<string, { source: string | null; mirror: string; minimum: number; required: string[]; domains: string[]; extras: string[] }>;
Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: {
    match: async (key: string) => entries.get(key)?.clone(),
    put: async (key: string, value: Response) => { entries.set(key, value.clone()); },
    delete: async (key: string) => entries.delete(key)
} } });
Date.now = () => now;
globalThis.fetch = async input => {
    fetches++;
    if (fail) throw new Error('Synthetic upstream unavailable');
    const url = String(input);
    if (url.endsWith('/overrides.json')) {
        return new Response(JSON.stringify(Object.fromEntries(Object.values(definitions).map(def => [def.mirror, def.extras]))));
    }
    const definition = Object.values(definitions).find(def => url.endsWith('/' + def.source + '.yaml'));
    if (!definition) throw new Error('Unexpected public source');
    return new Response(unsafe ? 'payload:\n  - +.googleapis.com\n' : 'payload:\n' + definition.domains.map(value => '  - ' + value + '\n').join(''));
};
try {
    const origin = 'https://worker.test';
    for (const [file, definition] of Object.entries(definitions)) {
        const response = await aiRuleResponse(file, origin);
        assert.equal(response.status, 200);
        assert.equal(Number(response.headers.get('X-Rule-Count')), definition.domains.length);
        assert.equal(response.headers.get('X-Rule-Source'), definition.source ? 'upstream' : 'custom-overrides');
    }
    const calls = fetches;
    assert.equal((await aiRuleResponse('unknown.yaml', origin)).status, 404);
    assert.equal((await aiRuleResponse('https://private.example/token', origin)).status, 404);
    assert.equal(fetches, calls);
    const cached = await aiRuleResponse('google-gemini.yaml', origin);
    const cachedBody = await cached.text();
    assert.equal(cached.headers.get('X-Rule-Source'), 'cache');
    assert.equal(fetches, calls);
    now += 300_001;
    fail = true;
    const stale = await aiRuleResponse('google-gemini.yaml', origin);
    assert.equal(stale.headers.get('X-Rule-Source'), 'last-good-cache');
    assert.equal(await stale.text(), cachedBody);
    entries.clear();
    const fallback = await aiRuleResponse('google-gemini.yaml', origin);
    assert.equal(fallback.status, 200);
    assert.equal(fallback.headers.get('X-Rule-Source'), 'bundled-fallback');
    assert.equal(Number(fallback.headers.get('X-Rule-Count')), definitions['google-gemini.yaml'].domains.length);
    entries.clear();
    fail = false;
    unsafe = true;
    const rejected = await aiRuleResponse('google-gemini.yaml', origin);
    assert.equal(rejected.headers.get('X-Rule-Source'), 'bundled-fallback');
    assert(!/^  - \+\.googleapis.com$/m.test(await rejected.text()));
    const app = createApp({ repo: null });
    const route = await app.request('https://worker.test/rules/ai/google-gemini.yaml');
    assert.equal(route.status, 200);
    assert(route.headers.get('Content-Type')?.includes('yaml'));
    assert.throws(() => validateAiDomains(['+.googleapis.com'], { ...definitions['google-gemini.yaml'], minimum: 1, required: [] }));
    console.log('8 live rule sources, caching, stale fallback, bundled fallback, unsafe input and routing checks passed.');
} finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
    if (originalCaches) Object.defineProperty(globalThis, 'caches', originalCaches);
    else Reflect.deleteProperty(globalThis, 'caches');
}
