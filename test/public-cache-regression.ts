import type { ClashType } from '../src/types';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { DEFAULT_CONFIG } from '../src/config';
import { completePublicBase, Confuse } from '../src/core/confuse';
import {
  publicCacheKey,
  readPublicCache,
  writePublicCache
} from '../src/core/confuse/public-cache';

const entries = new Map<string, Response>();
const fullIniPath = process.argv[2];
if (fullIniPath) {
  const ini = readFileSync(fullIniPath, 'utf8');
  const definitions = [
    ...ini.matchAll(/^custom_proxy_group=([^`\r\n]+)`([^`\r\n]+)`([^\r\n]+)/gm)
  ];
  const groups = definitions.map(([, name, type]) => ({ name, type }));
  const [, , qualityType, qualityOptions] = definitions.find(
    ([, name]) => name === '💎 高质量节点'
  )!;
  assert.equal(qualityType, 'select');
  assert.equal(qualityOptions.split('`').length, 1);
  const nativeRules = [
    ...ini.matchAll(/^ruleset=([^,]+),\[\]([^\r\n]+)/gm)
  ].map(([, target, rule]) => {
    if (rule.trim() === 'FINAL') return `MATCH,${target}`;
    const fields = rule.trim().split(',');
    fields.splice(
      fields.at(-1) === 'no-resolve' ? fields.length - 1 : fields.length,
      0,
      target
    );
    return fields.join(',');
  });
  const base = {
    proxies: [],
    'proxy-groups': groups,
    rules: nativeRules
  } as ClashType;
  assert.ok(completePublicBase(ini, base));
  groups.find((group) => group.name === '💎 高质量节点')!.type = 'url-test';
  assert.equal(completePublicBase(ini, base), false);
  console.log(
    'Full INI select group and native rules pass public-base validation.'
  );
}
const originalNow = Date.now;
const originalFetch = globalThis.fetch;
const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
let now = 2_000_000_000_000;
Object.defineProperty(globalThis, 'caches', {
  configurable: true,
  value: {
    default: {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, value: Response) => {
        entries.set(key, value.clone());
      },
      delete: async (key: string) => entries.delete(key)
    }
  }
});
Date.now = () => now;
try {
  const key = await publicCacheKey(
    'https://worker.example',
    'template',
    'public-template'
  );
  assert.match(key, /\/v3\/template\/[0-9a-f]{64}$/);
  assert.equal(await readPublicCache(key), undefined);
  await writePublicCache(key, 'fresh public configuration');
  assert.equal(await readPublicCache(key), 'fresh public configuration');
  now += 299_999;
  assert.equal(await readPublicCache(key), 'fresh public configuration');
  now += 1;
  assert.equal(await readPublicCache(key), undefined);
  entries.set(key, new Response('legacy body without creation metadata'));
  assert.equal(await readPublicCache(key), undefined);
  entries.set(
    key,
    new Response('invalid timestamp', {
      headers: { 'X-Sub-Convert-Cached-At': 'invalid' }
    })
  );
  assert.equal(await readPublicCache(key), undefined);
  entries.set(
    key,
    new Response('future timestamp', {
      headers: { 'X-Sub-Convert-Cached-At': String(now + 1) }
    })
  );
  assert.equal(await readPublicCache(key), undefined);
  entries.clear();

  const secretUrl =
    'https://subscription.example/demo?token=private-test-secret';
  const filterName = '🇯🇵 日本节点';
  const template = (revision: string) =>
    [
      '[custom]',
      `custom_proxy_group=${filterName}\`url-test\`${revision}\`https://example.com\`600`,
      'custom_proxy_group=Default`select`[]DIRECT',
      'ruleset=Default,[]GEOSITE,private',
      'ruleset=Default,[]FINAL'
    ].join('\n');
  let upstream = template('filter-A');
  let backend = 'A';
  let templateCalls = 0;
  let backendCalls = 0;
  globalThis.fetch = (async (input) => {
    const url = String(input);
    assert.ok(!url.includes('private-test-secret'));
    if (url === DEFAULT_CONFIG.REMOTE_CONFIG) {
      templateCalls++;
      return upstream
        ? new Response(upstream)
        : new Response(null, { status: 503 });
    }
    assert.equal(new URL(url).origin, DEFAULT_CONFIG.BACKEND);
    backendCalls++;
    if (!backend) throw new Error('Backend unavailable');
    return new Response(
      JSON.stringify({
        proxies: [{ name: 'seed', server: 'example.invalid' }],
        'proxy-groups': [
          { name: filterName, type: 'url-test', proxies: ['seed'] },
          { name: 'Default', type: 'select', proxies: ['DIRECT'] }
        ],
        rules:
          backend === 'truncated'
            ? ['MATCH,Default']
            : ['GEOSITE,private,Default', 'MATCH,Default'],
        revision: backend
      })
    );
  }) as typeof fetch;
  async function convert(flags = '', url = secretUrl) {
    const request = new Request(
      `https://worker.example/sub?target=clash&url=${encodeURIComponent(url)}${flags}`
    );
    const conf = new Confuse({} as Env);
    await conf.setSubUrls(request);
    const config = await conf.getClashConfig();
    return [config.revision, conf.parserState!.regionFilters.get(filterName)];
  }
  const writtenAt = now;
  assert.deepEqual(await convert(), ['A', 'filter-A']);
  assert.equal(backendCalls, 1);
  assert.deepEqual(
    await convert(
      '&exclude=another-private-test-secret',
      'https://other.example/fresh-private-url'
    ),
    ['A', 'filter-A']
  );
  assert.equal(backendCalls, 1);
  assert.equal(templateCalls, 1);
  const pairKey = [...entries.keys()].find((value) =>
    value.includes('/base-pair/')
  )!;
  assert.ok(pairKey);
  const pair = entries.get(pairKey)!;
  assert.equal(pair.headers.get('Cache-Control'), 'public, max-age=86400');
  const stored = await pair.clone().text();
  for (const value of [
    'private-test-secret',
    'fresh-private-url',
    'subscription.example',
    'other.example',
    'example.invalid',
    '"seed"'
  ]) {
    assert.ok(
      !stored.includes(value),
      'Only the public seed-free base may be cached'
    );
  }
  now += 300_001;
  upstream = '';
  backend = 'wrong-version';
  assert.deepEqual(await convert(), ['A', 'filter-A']);
  assert.equal(
    backendCalls,
    1,
    'Never ask the backend to refetch a mutable URL after template failure'
  );
  await assert.rejects(() => convert('&sort=true'), /Failed to load Full INI/);
  await assert.rejects(
    () => convert('&backend=https%3A%2F%2Fother.example'),
    /Failed to load Full INI/
  );
  await assert.rejects(
    () => convert('&config=https%3A%2F%2Fother.example%2Ftemplate'),
    /configured Full INI/
  );
  await assert.rejects(
    () => convert('&custom=private-test-secret'),
    /Failed to load Full INI/
  );
  upstream = '<html>temporary error</html>';
  assert.deepEqual(await convert(), ['A', 'filter-A']);
  upstream = template('filter-B');
  backend = '';
  assert.deepEqual(
    await convert(),
    ['A', 'filter-A'],
    'Changed INI and backend failure must roll back as one pair'
  );
  backend = 'truncated';
  assert.deepEqual(
    await convert(),
    ['A', 'filter-A'],
    'Incomplete rules must not replace a validated base'
  );
  backend = 'B';
  assert.deepEqual(await convert(), ['B', 'filter-B']);
  const secondWrittenAt = now;
  now = writtenAt + 86_400_000;
  upstream = '';
  assert.deepEqual(await convert(), ['B', 'filter-B']);
  now = secondWrittenAt + 86_400_000;
  await assert.rejects(() => convert(), /Failed to load Full INI/);
  console.log(
    'Public cache checks passed: fresh hits, coherent template/base recovery, public-only isolation, recovery and hard expiry.'
  );
} finally {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
  if (originalCaches)
    Object.defineProperty(globalThis, 'caches', originalCaches);
  else Reflect.deleteProperty(globalThis, 'caches');
}
