import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { createApp } from '../src/app';
import { DEFAULT_CONFIG } from '../src/config';
import { Confuse } from '../src/core/confuse';
import { subscriptionRegex } from '../src/core/parser/subscription';

const first =
  'https://first.example/sub?token=fake%2Bkey&inner=https%3A%2F%2Fexample.org%2Fa%7Cb%20c';
const second = 'https://second.example:8443/path?x=1&x=2';
const app = createApp({ repo: null });
function request(input: string, include?: string, exclude?: string): Request {
  const url = new URL('https://worker.example/sub');
  url.searchParams.set('target', 'clash');
  url.searchParams.set('url', input);
  if (include) url.searchParams.set('include', include);
  if (exclude) url.searchParams.set('exclude', exclude);
  return new Request(url);
}

const template = readFileSync(
  new URL('./fixtures/full.ini', import.meta.url),
  'utf8'
);
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.href === DEFAULT_CONFIG.REMOTE_CONFIG) return new Response(template);
  assert.equal(url.origin, DEFAULT_CONFIG.BACKEND);
  assert.equal(url.searchParams.has('exclude'), false);
  assert.equal(url.searchParams.has('include'), false);
  assert.equal(url.href.includes('first.example'), false);
  assert.equal(url.href.includes('second.example'), false);
  return Response.json({
    proxies: [],
    'proxy-groups': [
      { name: '🚀 手动选择', type: 'select', proxies: ['DIRECT'] }
    ],
    rules: ['MATCH,🚀 手动选择']
  });
};

try {
  for (const separator of ['|', '\r\n', '  ', '\t', ' |\n ']) {
    const response = await app.fetch(
      request(
        first + separator + second,
        '(?i)((?i)(JP|US))',
        '(?i)((?i)(Telegram|t\\.me))'
      ),
      {} as Env
    );
    assert.equal(response.status, 200);
    const config = load(await response.text()) as {
      'proxy-providers': Record<
        string,
        { url: string; filter: string; 'exclude-filter': string }
      >;
    };
    const providers = Object.values(config['proxy-providers']);
    assert.deepEqual(
      providers.map((p) => p.url),
      [first, second]
    );
    for (const p of providers) {
      assert.equal(p.filter, '(?i)((JP|US))');
      assert.equal(p['exclude-filter'], '(?i)((Telegram|t\\.me))');
      assert.ok(subscriptionRegex(p.filter)?.test('jp 01'));
      assert.ok(subscriptionRegex(p['exclude-filter'])?.test('TELEGRAM'));
    }
  }

  const mixed = new Confuse({} as Env);
  const share =
    'vless://11111111-1111-4111-8111-111111111111@node.example:443#Japan 01';
  await mixed.setSubUrls(request(`${share} ${first}`));
  assert.equal(mixed.parserState?.stats.parsed, 1);
  assert.equal(mixed.parserState?.directProviders[0]?.url, first);
  assert.match(
    decodeURIComponent([...mixed.vpsStore!.values()][0].originPs),
    /Japan 01/
  );

  for (const invalid of [
    'https:///missing-host',
    'https://host.example:invalid/fake-secret',
    `${first} garbage`
  ]) {
    const response = await app.fetch(
      request(`${second}\n${invalid}`),
      {} as Env
    );
    assert.equal(response.status, 422);
    const error = await response.text();
    assert.match(error, /Subscription 2 failed.*INVALID_SUBSCRIPTION_URL/);
    assert.doesNotMatch(error, /fake|\.example|missing-host/);
  }
  assert.throws(() => subscriptionRegex('(?i)(x(?-i)y)'), /Unsupported/);
  assert.throws(() => subscriptionRegex('(?i)((?i)[)'), /Unsupported/);
  assert.ok(subscriptionRegex(String.raw`(?i)\(\?i\)`)?.test('(?I)'));
  console.log(
    'OpenClash subscription URL, separator, filter and share-link regression passed.'
  );
} finally {
  globalThis.fetch = originalFetch;
}
