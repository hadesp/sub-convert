import type { AlertMessage } from '../../src/services/subscription-alerts';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { load } from 'js-yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/adapters/cloudflare';
import { createApp } from '../../src/app';
import { DEFAULT_CONFIG } from '../../src/config';
import { templateDigest } from '../../src/core/confuse/public-cache';
import { downloadSubscription } from '../../src/core/parser/subscription';
import { runSubscriptionChecks } from '../../src/services/subscription-status';
import { sourceUrl } from '../../src/shared/sourceUrl';

const host = 'https://blog.52052009.xyz';
const app = createApp({ repo: null });
const activeMaster = 'current-synthetic-master';
const fallback = 'legacy-admin-secret';
const snapshotKey = 'independent-snapshot-secret';
const yaml = readFileSync(
  new URL('../fixtures/kv-subscription.yaml', import.meta.url),
  'utf8'
);
const template =
  '[custom]\ncustom_proxy_group=Default`select`[]DIRECT\nruleset=Default,[]GEOSITE,private\nruleset=Default,[]FINAL';
const base = {
  proxies: [{ name: 'seed', server: 'example.invalid' }],
  'proxy-groups': [
    { name: 'Default', type: 'select', proxies: ['seed', 'DIRECT'] }
  ],
  rules: ['GEOSITE,private,Default', 'MATCH,Default']
};

function environment() {
  const records = new Map<string, { value: string; metadata?: unknown }>();
  records.set('sys:admin_key', { value: activeMaster });
  const kv = {
    get: vi.fn(async (name: string, type?: string) => {
      const value = records.get(name)?.value;
      return value === undefined
        ? null
        : type === 'json'
          ? JSON.parse(value)
          : value;
    }),
    put: vi.fn(
      async (name: string, value: string, options?: { metadata?: unknown }) => {
        records.set(name, { value, metadata: options?.metadata });
      }
    ),
    delete: vi.fn(async (name: string) => {
      records.delete(name);
    }),
    getWithMetadata: vi.fn(
      async (name: string) =>
        records.get(name) ?? { value: null, metadata: null }
    ),
    list: vi.fn(
      async ({ prefix, limit }: { prefix: string; limit?: number }) => ({
        keys: Array.from(records.keys())
          .filter((name) => name.startsWith(prefix))
          .sort()
          .slice(0, limit)
          .map((name) => ({ name, metadata: records.get(name)?.metadata })),
        list_complete: true
      })
    )
  };
  const env = { ADMIN_KEY: fallback, SUB_KV: kv as unknown as KVNamespace };
  return { env, kv, records };
}

function fakeEdge() {
  const edge = new Map<string, Response>();
  vi.stubGlobal('caches', {
    default: {
      match: async (key: string) => edge.get(key)?.clone(),
      put: async (key: string, response: Response) => {
        edge.set(key, response.clone());
      }
    }
  });
  return edge;
}

function desk(
  env: Env,
  path: string,
  method = 'GET',
  data?: unknown,
  key = activeMaster
) {
  return app.request(
    `${host}/desk${path}`,
    {
      method,
      headers: { 'X-Key': key, 'Content-Type': 'application/json' },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {})
    },
    env
  );
}

const pool = (id: string, storedName = id, enabled = true) => ({
  id,
  name: id,
  mode: 'once',
  storedName,
  enabled
});
const once = {
  id: 'once',
  name: '固化',
  mode: 'once',
  enabled: true,
  storedName: 'stored'
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('private subscription profiles', () => {
  it('serves the new admin controls only after login and emits valid browser JavaScript', async () => {
    const { env } = environment();
    const publicHtml = await (
      await app.request(`${host}/desk`, {}, env)
    ).text();
    expect(publicHtml).not.toContain('id="profile-panel"');
    const login = await app.request(
      `${host}/desk/login`,
      {
        method: 'POST',
        headers: { Origin: host, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: activeMaster })
      },
      env
    );
    expect(login.status).toBe(200);
    const Cookie = login.headers.get('Set-Cookie')!.split(';')[0];
    const response = await app.request(
      `${host}/desk`,
      { headers: { Cookie } },
      env
    );
    expect(response.headers.get('Referrer-Policy')).toBe('same-origin');
    const html = await response.text();
    for (const id of [
      'profile-panel',
      'alert-settings',
      'rule-names',
      'desk-alert-banner',
      'alert-test'
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g));
    expect(scripts).toHaveLength(1);
    expect(() => new Script(scripts[0][1])).not.toThrow();
    const cookieOnly = await app.request(
      `${host}/desk/test-rules`,
      {
        method: 'POST',
        headers: { Cookie, Origin: host, 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodes: ['[订阅 5] 香港 IPLC'] })
      },
      env
    );
    expect(cookieOnly.status).toBe(200);
  });

  it('checks header-only auth, retains slot positions, and keeps every enabled source a direct HTTP provider', async () => {
    const { env, kv, records } = environment();
    const edge = fakeEdge();
    records.set('sub:stored', {
      value: yaml,
      metadata: { subKey: snapshotKey }
    });
    const slots = [
      pool('ai1'),
      once,
      pool('off', 'off', false),
      pool('backup'),
      pool('daily')
    ];
    expect((await desk(env, '/profiles', 'GET', undefined, 'bad')).status).toBe(
      401
    );
    const create = await desk(env, '/profiles', 'POST', {
      id: 'main_demo',
      name: '主档案',
      slots,
      options: { emoji: true }
    });
    expect(create.status).toBe(201);
    const profile = (await create.json()) as {
      profileKey: string;
      headerAuthOnly: boolean;
    };
    expect(profile.profileKey.length).toBeGreaterThan(24);
    expect(profile.headerAuthOnly).toBe(true);
    const url = `${host}/sub/profile/main_demo`;
    const fetch = vi.fn(async (input: URL) => {
      if (String(input) === DEFAULT_CONFIG.REMOTE_CONFIG)
        return new Response(template);
      expect(input.origin).toBe(DEFAULT_CONFIG.BACKEND);
      expect(input.href).not.toMatch(
        /stored|disabled|upstream-key|private-value|snapshot-secret|admin-secret|synthetic-master/
      );
      return Response.json(base);
    });
    vi.stubGlobal('fetch', fetch);
    for (const parameter of ['key', 'token', 'v']) {
      const denied = await app.request(
        `${url}?${parameter}=${profile.profileKey}`,
        {},
        env
      );
      expect(denied.status).toBe(403);
      expect(denied.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(fetch).not.toHaveBeenCalled();
    for (const headers of [
      { 'X-Key': profile.profileKey },
      { Authorization: `Bearer ${profile.profileKey}` }
    ]) {
      const response = await app.request(url, { headers }, env);
      expect(response.status).toBe(200);
      expect(response.headers.get('X-Template-Hash')).toBe(
        (await templateDigest(template)).slice(0, 8)
      );
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      const body = await response.text();
      for (const secret of [activeMaster, fallback, profile.profileKey])
        expect(body).not.toContain(secret);
      const config = load(body) as Record<string, any>;
      expect(config.proxies ?? []).toEqual([]);
      const providers = config['proxy-providers'];
      expect(Object.keys(providers)).toEqual([
        'pool-a',
        'pool-b',
        'pool-c',
        'pool-d'
      ]);
      expect(
        Object.values(providers).every((p: any) => p.type === 'http')
      ).toBe(true);
      expect(providers['pool-a']).toMatchObject({
        url: `${host}/sub/provider/main_demo/ai1`,
        interval: 86400
      });
      expect(providers['pool-b']).toMatchObject({
        url: `${host}/sub/provider/main_demo/once`,
        interval: 86400,
        header: { 'X-Key': [expect.stringMatching(/^[0-9a-f]{64}$/)] }
      });
      expect(body).not.toMatch(/upstream-key|snapshot-secret|订阅 1/);
      expect(providers['pool-d'].interval).toBe(86400);
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
    for (const cached of edge.values())
      expect(await cached.clone().text()).not.toContain(snapshotKey);
    expect(
      await (
        await app.request(
          `${host}/kv/sub/stored`,
          { headers: { 'X-Key': snapshotKey } },
          env
        )
      ).text()
    ).toBe(yaml);

    const updated = await desk(env, '/profiles/main_demo', 'PUT', {
      name: '兼容模式',
      headerAuthOnly: false,
      slots,
      options: { emoji: true }
    });
    expect(updated.status).toBe(200);
    expect(
      (await app.request(`${url}?key=${profile.profileKey}`, {}, env)).status
    ).toBe(200);
    expect(
      (await app.request(`${url}?v=${profile.profileKey}`, {}, env)).status
    ).toBe(403);
    const rotated = (await (
      await desk(env, '/profiles/main_demo/reset-key', 'POST')
    ).json()) as { profileKey: string };
    expect(rotated.profileKey).not.toBe(profile.profileKey);
    expect(
      (
        await app.request(
          url,
          { headers: { 'X-Key': profile.profileKey } },
          env
        )
      ).status
    ).toBe(403);
    expect((await desk(env, '/profiles/main_demo', 'DELETE')).status).toBe(200);
    expect(
      (
        await app.request(
          url,
          { headers: { 'X-Key': rotated.profileKey } },
          env
        )
      ).status
    ).toBe(403);
  });

  it('captures exactly once using the hosted snapshot flow and refuses to serialize a privileged stored key', async () => {
    const { env, records } = environment();
    const fetch = vi.fn(
      async () =>
        new Response(yaml, {
          headers: {
            'Subscription-Userinfo': 'download=1; total=100; expire=0'
          }
        })
    );
    vi.stubGlobal('fetch', fetch);
    records.set('sub:stored', {
      value: yaml,
      metadata: { subKey: activeMaster }
    });
    const profile = (await (
      await desk(env, '/profiles', 'POST', {
        id: 'once',
        name: 'Once',
        slots: [once]
      })
    ).json()) as { profileKey: string };
    expect(profile.profileKey).not.toBe(activeMaster);
    expect(fetch).not.toHaveBeenCalled();
    const capture = await desk(env, '/profiles/capture', 'POST', {
      storedName: 'stored',
      url: 'https://one-time.example/private?secret=safe-fixture'
    });
    expect(capture.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    const record = records.get('sub:stored')!;
    const key = (record.metadata as { subKey: string }).subKey;
    expect(key).not.toBe(activeMaster);
    expect(key).not.toBe(fallback);
    expect(JSON.stringify(record)).not.toContain('one-time.example');
    await runSubscriptionChecks(env);
    expect(fetch).toHaveBeenCalledTimes(2);
    const status = (await (await desk(env, '/sub-status')).json()) as any;
    expect(status.profiles[0].slots[0].status.state).toBe('HEALTHY');
  });
});

describe('public template cache and subscription URL checks', () => {
  it('rejects unauthenticated conversion before fetching and recovers the last valid base for authenticated clients', async () => {
    const { env, kv, records } = environment();
    const edge = fakeEdge();
    const href = `${host}/sub?${new URLSearchParams({ target: 'clash', url: 'https://upstream.example/sub' })}`;
    let raw = template;
    let config = base;
    const fetch = vi.fn(async (input: URL, init?: RequestInit) => {
      if (String(input) === DEFAULT_CONFIG.REMOTE_CONFIG) {
        if (raw.endsWith('#forced'))
          expect(init).toMatchObject({ cache: 'no-store' });
        return raw ? new Response(raw) : new Response(null, { status: 503 });
      }
      expect(input.origin).toBe(DEFAULT_CONFIG.BACKEND);
      return Response.json(config);
    });
    vi.stubGlobal('fetch', fetch);
    const convert = (
      suffix = '',
      headers: HeadersInit = { 'X-Key': activeMaster }
    ) => app.request(href + suffix, { headers }, env);
    const check = async (response: Response, status: string, ini: string) => {
      expect(response.status).toBe(200);
      expect(response.headers.get('X-Template-Cache')).toBe(status);
      expect(response.headers.get('X-Template-Hash')).toBe(
        (await templateDigest(ini)).slice(0, 8)
      );
    };
    records.set('sys:convert_auth', {
      value: JSON.stringify({
        enabled: true,
        headerAuthEnabled: true,
        authHeaderName: 'X-Key',
        profileKey: activeMaster
      })
    });
    expect((await convert('', {})).status).toBe(404);
    expect((await convert('&refresh=1', { 'X-Key': fallback })).status).toBe(
      404
    );
    expect((await convert(`&refresh=1&key=${activeMaster}`, {})).status).toBe(
      404
    );
    expect(fetch).not.toHaveBeenCalled();
    await check(await convert(), 'MISS', template);
    expect(fetch).toHaveBeenCalledTimes(2);
    raw = `${template}\n#forced`;
    await check(
      await convert('&refresh=1', { Authorization: `Bearer ${activeMaster}` }),
      'BYPASS',
      raw
    );
    await check(
      await convert('&refresh=1', { 'X-Key': activeMaster }),
      'BYPASS',
      raw
    );
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(
      kv.put.mock.calls.filter(([key]) => key.startsWith('sys:public-base:'))
        .length
    ).toBeGreaterThanOrEqual(1);
    const cold = Array.from(records)
      .filter(([key]) => key.startsWith('sys:public-base:'))
      .at(-1)![1].value;
    expect(JSON.parse(cold)).toMatchObject({
      ini: raw,
      hash: await templateDigest(raw),
      savedAt: expect.any(Number)
    });
    expect(cold).not.toMatch(/upstream\.example|synthetic-master/);
    const stable = raw;
    config = { ...base, rules: ['MATCH,Default'] };
    raw = `${template}\n#invalid-render`;
    await check(
      await convert('&refresh=1', { 'X-Key': activeMaster }),
      'KV-FALLBACK',
      stable
    );
    edge.clear();
    raw = '';
    await check(await convert(), 'KV-FALLBACK', stable);
  });

  it.each([
    'http://127.0.0.1',
    'http://0x7f000001',
    'http://10.0.0.1',
    'http://localhost.',
    'https://host.local',
    'https://100.64.0.2',
    'https://192.168.1.1',
    'https://169.254.0.5',
    'http://[::1]',
    'http://[::ffff:8.8.8.8]',
    'http://[fc00::1]',
    'http://[fe80::1]',
    'http://[2001:db8::1]',
    'ftp://public.example'
  ])(
    'rejects non-public subscription target %s before fetching',
    async (address) => {
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      expect(() => sourceUrl(address)).toThrow();
      await expect(downloadSubscription(address)).rejects.toMatchObject({
        status: 400
      });
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it('validates redirected destinations and strips private headers on a different public host', async () => {
    const redirect = (location: string) =>
      new Response(null, { status: 302, headers: { Location: location } });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(redirect('http://100.64.0.1/internal'))
      .mockResolvedValueOnce(redirect('https://second.example/sub'))
      .mockResolvedValueOnce(new Response(yaml));
    vi.stubGlobal('fetch', fetch);
    await expect(
      downloadSubscription('https://public.example/sub')
    ).rejects.toMatchObject({ status: 400 });
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(
      downloadSubscription('https://public.example/sub', {
        'X-Key': snapshotKey
      })
    ).resolves.toBe(yaml);
    expect(new Headers(fetch.mock.calls[2][1].headers).has('X-Key')).toBe(
      false
    );
    expect(sourceUrl('https://[2606:4700::1111]').protocol).toBe('https:');
  });
});

describe('subscription health dashboard, cron and alerts', () => {
  it('detects invalid subscriptions, deduplicates upstream checks, and exposes reasons through the authenticated dashboard', async () => {
    const { env, records } = environment();
    records.set('sub:stored', {
      value: yaml,
      metadata: { userinfo: 'upload=10; download=5; total=15' }
    });
    const slots = [
      'empty',
      'html',
      'timeout',
      'expired',
      'exhausted',
      'healthy',
      'http-error',
      'broken-links'
    ].map((id) => pool(id));
    for (const { id } of slots)
      records.set(`sys:sub-source:${id}`, {
        value: JSON.stringify({
          mode: 'remote',
          url: `https://${id}.example/sub`,
          autoRefresh: false,
          intervalSeconds: 21600
        })
      });
    expect(
      (
        await desk(env, '/profiles', 'POST', {
          id: 'first',
          name: 'Primary',
          slots: [...slots, once]
        })
      ).status
    ).toBe(201);
    expect(
      (
        await desk(env, '/profiles', 'POST', {
          id: 'second',
          name: 'Duplicate',
          slots: [slots[0], once]
        })
      ).status
    ).toBe(201);
    expect(
      (
        await desk(env, '/profiles', 'POST', {
          id: 'off',
          name: 'Disabled',
          enabled: false,
          slots: [pool('off')]
        })
      ).status
    ).toBe(201);
    const fetch = vi.fn(async (url: URL) => {
      const userinfo = (value: string) =>
        new Response(yaml, { headers: { 'Subscription-Userinfo': value } });
      switch (url.hostname) {
        case 'empty.example':
          return new Response('proxies: []');
        case 'html.example':
          return new Response('<html>upstream-key=private-value</html>');
        case 'timeout.example':
          throw new DOMException(
            'sensitive upstream exception',
            'TimeoutError'
          );
        case 'expired.example':
          return userinfo('download=1; total=15; expire=1');
        case 'exhausted.example':
          return userinfo('upload=12; download=3; total=15');
        case 'healthy.example':
          return userinfo('upload=5; total=15; expire=0');
        case 'http-error.example':
          return new Response(null, { status: 403 });
        case 'broken-links.example':
          return new Response('ss://invalid');
        default:
          throw new Error('Unexpected upstream');
      }
    });
    vi.stubGlobal('fetch', fetch);
    const denied = await desk(
      env,
      '/sub-status/refresh',
      'POST',
      undefined,
      'wrong'
    );
    expect(denied.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    const response = await desk(env, '/sub-status/refresh', 'POST');
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(9);
    const result = (await response.json()) as any;
    expect(result.profiles).toHaveLength(2);
    const primary = result.profiles.find((p: any) => p.id === 'first');
    const state = Object.fromEntries(
      primary.slots.map((s: any) => [s.name, s.status.state])
    );
    expect(state).toEqual({
      empty: 'INVALID',
      html: 'INVALID',
      timeout: 'INVALID',
      expired: 'INVALID',
      exhausted: 'INVALID',
      healthy: 'HEALTHY',
      'http-error': 'INVALID',
      'broken-links': 'INVALID',
      固化: 'INVALID'
    });
    expect(
      primary.slots.find((s: any) => s.name === 'http-error').status.httpStatus
    ).toBe(403);
    expect(
      primary.slots.find((s: any) => s.name === 'html').status.fetchState
    ).toBe('FAILED');
    expect(
      primary.slots.find((s: any) => s.id === 'once').status.httpStatus
    ).toBeNull();
    expect(result.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          profile: 'Primary',
          slot: 'expired',
          reasons: ['订阅已到期']
        })
      ])
    );
    expect(JSON.stringify(result)).not.toMatch(
      /private-value|sensitive upstream exception|unused\.example/
    );
    const timestamp = Date.now() + 3600_000;
    fetch.mockClear();
    await worker.scheduled(
      { scheduledTime: timestamp } as ScheduledController,
      env
    );
    expect(
      fetch.mock.calls.some(([url]) => url.hostname === 'http-error.example')
    ).toBe(false);
    const before = fetch.mock.calls.length;
    await worker.scheduled(
      { scheduledTime: timestamp + 3600_000 } as ScheduledController,
      env
    );
    expect(fetch).toHaveBeenCalledTimes(before);
  });

  it('sends one structured aggregate on escalation, cooldown and recurrence after recovery', async () => {
    const { env, records } = environment();
    const send = vi.fn(async (_message: AlertMessage) => ({}));
    const emailEnv = { ...env, EMAIL: { send } };
    const saved = await desk(emailEnv, '/alerts', 'GET');
    const defaults = (await saved.json()) as any;
    expect(defaults.enabled).toBe(false);
    expect(
      (
        await desk(emailEnv, '/alerts', 'PUT', {
          ...defaults,
          enabled: true,
          senderEmail: 'alert@example.net'
        })
      ).status
    ).toBe(400);
    expect(
      (await desk(emailEnv, '/alerts', 'PUT', { ...defaults, enabled: true }))
        .status
    ).toBe(200);
    const slots = [pool('primary', 'alert'), pool('secondary', 'alert')];
    records.set('sys:sub-source:alert', {
      value: JSON.stringify({
        mode: 'remote',
        url: 'https://alert.example/sub',
        autoRefresh: true,
        intervalSeconds: 21600
      })
    });
    slots[0].name = '机场 https://secret.example/?token=homepage-secret <tag>';
    await desk(emailEnv, '/profiles', 'POST', {
      id: 'notify',
      name: 'Monitor',
      slots
    });
    let used = 95;
    const upstream = vi.fn(
      async () =>
        new Response(yaml, {
          headers: {
            'Subscription-Userinfo': `download=${used}; total=100; expire=0`
          }
        })
    );
    vi.stubGlobal('fetch', upstream);
    const hour = 3_600_000;
    const start = 2_000_000_000_000;
    const check = async (hours: number, expected: number) => {
      await runSubscriptionChecks(emailEnv, {
        auto: null,
        now: start + hour * hours
      });
      expect(send).toHaveBeenCalledTimes(expected);
    };
    await check(0, 1);
    const first = send.mock.calls[0][0];
    expect(first).toMatchObject({
      from: { email: 'alert@52052009.xyz', name: 'Sub Monitor' },
      to: 'a12340478@126.com',
      text: expect.stringContaining('WARNING'),
      html: expect.stringContaining('&lt;tag&gt;')
    });
    expect(JSON.stringify(first)).not.toMatch(
      /secret\.example|homepage-secret|private-value/
    );
    expect(first.text).toContain('secondary');
    expect(upstream).toHaveBeenCalledTimes(1);
    await check(1, 1);
    used = 100;
    await check(2, 2);
    await check(73, 2);
    await check(74, 3);
    expect(send.mock.calls[2][0].text).toContain('INVALID');
    used = 2;
    await check(75, 3);
    used = 91;
    await check(76, 4);
    expect(
      (await desk(emailEnv, '/alerts/test', 'POST', undefined, 'wrong')).status
    ).toBe(401);
    expect((await desk(emailEnv, '/alerts/test', 'POST')).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(5);
  });

  it('diagnoses representative groups without returning subscribed credentials or requiring network', async () => {
    const { env } = environment();
    expect(
      (await desk(env, '/test-rules', 'POST', { nodes: ['foo'] }, 'bad'))
        .status
    ).toBe(401);
    const response = await desk(env, '/test-rules', 'POST', {
      nodes: [
        '[订阅 1] 🇯🇵 日本 下载专用 | x0.01',
        '[订阅 1] 🇭🇰 香港 | x0.8',
        '[订阅 5] 🇭🇰 香港 IPLC 01'
      ]
    });
    expect(response.status).toBe(200);
    const { results } = (await response.json()) as any;
    expect(results[0].matched).toContain('🐢 低倍率节点');
    expect(results[0].excluded).toContain('🇯🇵 AI日本');
    expect(results[1].matched).toContain('🇭🇰 AI香港');
    expect(results[1].excluded).toContain('🐢 低倍率节点');
    expect(results[2].matched).toContain('💎 高质量节点');
  });
});
