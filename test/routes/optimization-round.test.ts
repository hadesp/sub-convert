import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { aiRuleResponse } from '../../src/core/ai-rules';
import { saveHostedSubscription } from '../../src/services/hosted-subscriptions';
import {
  profileProvider,
  profileSources
} from '../../src/services/profile-providers';
import { normalizedNodeHash } from '../../src/services/provider-nodes';
import {
  readFetchAttempt,
  refreshLibraryItem
} from '../../src/services/subscription-library';
import {
  healthForPool,
  runSubscriptionChecks
} from '../../src/services/subscription-status';
import { mihomoRegex } from '../../src/shared/mihomo-regex';

const yaml = readFileSync(
  new URL('../fixtures/kv-subscription.yaml', import.meta.url),
  'utf8'
);
const app = createApp({ repo: null });
const password = 'synthetic-test-master';
function fixture() {
  const records = new Map<string, { value: any; metadata?: any }>();
  const kv: any = {
    get: vi.fn(async (key: string, type?: string) => {
      const v = records.get(key)?.value ?? null;
      return v === null
        ? null
        : type === 'json'
          ? JSON.parse(v)
          : type === 'stream'
            ? new Response(v).body
            : v;
    }),
    head: vi.fn(async (key: string) =>
      records.has(key) ? { metadata: records.get(key)?.metadata } : null
    ),
    getWithMetadata: vi.fn(
      async (key: string) =>
        records.get(key) ?? { value: null, metadata: null }
    ),
    put: vi.fn(async (key: string, value: any, options?: any) => {
      records.set(key, { value, metadata: options?.metadata });
    }),
    delete: vi.fn(async (key: string) => {
      records.delete(key);
    }),
    list: vi.fn(async ({ prefix = '', limit = 1000, cursor = '' } = {}) => {
      const all = [...records.keys()]
        .filter((key) => key.startsWith(prefix) && key > cursor)
        .sort();
      const keys = all
        .slice(0, limit)
        .map((name) => ({ name, metadata: records.get(name)?.metadata }));
      return {
        keys,
        list_complete: all.length <= limit,
        cursor: all.length > limit ? keys.at(-1)!.name : ''
      };
    })
  };
  const env: any = { ADMIN_KEY: password, SUB_KV: kv };
  const request = (path: string, init: RequestInit = {}) =>
    app.fetch(new Request(`https://worker.example${path}`, init), env);
  return { records, kv, env, request };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe('production optimization regressions', () => {
  it('keeps the failure quota working when the native rate-limit binding is unavailable', async () => {
    const { env, request } = fixture();
    env.LOGIN_RATE = {
      limit: vi.fn(async () => {
        throw new Error('rate binding unavailable');
      })
    };
    const login = () =>
      request('/desk/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"password":"wrong"}'
      });
    for (let i = 0; i < 5; i++) expect((await login()).status).toBe(401);
    expect((await login()).status).toBe(429);
  });
  it('resets consecutive login failures on success while retaining the per-minute failure quota', async () => {
    const { request } = fixture();
    const login = (wrong: boolean) =>
      request('/desk/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: wrong ? 'wrong' : password })
      });
    for (let i = 0; i < 3; i++) expect((await login(true)).status).toBe(401);
    expect((await login(false)).status).toBe(200);
    for (let i = 0; i < 2; i++) expect((await login(true)).status).toBe(401);
    expect((await login(true)).status).toBe(429);
  });
  it('evaluates scoped flags on Node 22 without changing case-sensitive sections or the emitted expression', () => {
    const expression = '(?i:HK)-Strict';
    expect(mihomoRegex(expression).test('hk-Strict')).toBe(true);
    expect(mihomoRegex(expression).test('hk-strict')).toBe(false);
    expect(expression).toBe('(?i:HK)-Strict');
  });
  it('clears an old 403 after success, removes contradictory labels and allows the next scheduled refresh before 24h', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T00:00:00Z'));
    const { records, kv, env } = fixture();
    const source = {
      mode: 'remote' as const,
      url: 'https://source.example/sub',
      autoRefresh: true,
      intervalSeconds: 3600
    };
    let failing = true;
    const fetch = vi.fn(
      async () =>
        new Response(failing ? 'denied' : yaml, {
          status: failing ? 403 : 200,
          headers: {
            'Subscription-Userinfo': 'download=1; total=100; expire=0'
          }
        })
    );
    vi.stubGlobal('fetch', fetch);
    await expect(refreshLibraryItem(kv, 'pool', source)).rejects.toThrow();
    expect(records.has('sys:sub-attempt:pool')).toBe(true);
    failing = false;
    vi.setSystemTime(Date.now() + 1000);
    const metadata = await refreshLibraryItem(kv, 'pool', source);
    expect(records.has('sys:sub-attempt:pool')).toBe(false);
    expect(await readFetchAttempt(kv, 'pool', source)).toBeNull();
    const health = healthForPool(
      metadata,
      null,
      {
        enabled: false,
        senderEmail: '',
        recipientEmail: '',
        webhookUrl: '',
        remainingPercent: 10,
        expiryDays: 7
      },
      Date.now(),
      false,
      true
    );
    expect(health).toMatchObject({
      state: 'HEALTHY',
      localOnly: false,
      fetchState: 'SUCCESS',
      fetchReason: null
    });
    expect(health.reasons.join(' ')).not.toMatch(/403|本地同步/);
    records.set('sys:sub-source:pool', { value: JSON.stringify(source) });
    records.set('profile:test', {
      value: JSON.stringify({
        id: 'test',
        name: 'test',
        enabled: true,
        slots: [
          {
            id: 'one',
            name: 'one',
            enabled: true,
            mode: 'once',
            storedName: 'pool'
          }
        ]
      })
    });
    vi.setSystemTime(Date.now() + 3600_001);
    fetch.mockClear();
    await runSubscriptionChecks(env, { auto: null });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('keeps a newer failure authoritative and preserves an explicitly local-only source', () => {
    const now = Date.now();
    const metadata: any = {
      nodes: 1,
      updatedAt: new Date(now - 1000).toISOString()
    };
    const attempt: any = {
      checkedAt: new Date(now).toISOString(),
      state: 'LOCAL_REQUIRED',
      httpStatus: 403,
      reason: '403'
    };
    const config: any = { remainingPercent: 10, expiryDays: 7 };
    expect(
      healthForPool(metadata, attempt, config, now, false, true)
    ).toMatchObject({ fetchState: 'LOCAL_REQUIRED', localOnly: true });
    expect(
      healthForPool(
        { ...metadata, updatedAt: new Date(now + 1000).toISOString() },
        attempt,
        config,
        now + 1000,
        true,
        true
      ).localOnly
    ).toBe(true);
  });
  it('does not read TV bodies for wrong keys, missing files, or HEAD; supplies content metadata', async () => {
    const { records, kv, request } = fixture();
    records.set('tvfile:test.m3u', {
      value: '#EXTM3U\n',
      metadata: {
        size: 8,
        contentType: 'application/x-mpegURL',
        updatedAt: '2026-12-12T00:00:00Z',
        subKey: 'file-secret'
      }
    });
    expect((await request('/tv/raw/test.m3u?v=wrong')).status).toBe(401);
    expect((await request(`/tv/raw/missing.m3u?v=${password}`)).status).toBe(
      404
    );
    const head = await request('/tv/raw/test.m3u?v=file-secret', {
      method: 'HEAD'
    });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect(head.headers.get('Content-Length')).toBe('8');
    expect(head.headers.get('Last-Modified')).toBe(
      'Sat, 12 Dec 2026 00:00:00 GMT'
    );
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
    expect(
      kv.get.mock.calls.filter(([key]: string[]) => key.startsWith('tvfile:'))
    ).toHaveLength(0);
  });
  it('locks only failed TV attempts for ten minutes and leaves valid playback requests out of the quota', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { records, request, kv } = fixture();
    records.set('tvfile:test.m3u', {
      value: '#EXTM3U\n',
      metadata: {
        size: 8,
        updatedAt: new Date().toISOString(),
        subKey: 'file-secret'
      }
    });
    for (let i = 0; i < 40; i++)
      expect((await request('/tv/raw/test.m3u?v=file-secret')).status).toBe(
        200
      );
    for (let i = 0; i < 10; i++)
      expect((await request('/tv/raw/test.m3u?v=wrong')).status).toBe(401);
    const denied = await request('/tv/raw/test.m3u?v=wrong');
    expect(denied.status).toBe(429);
    expect(denied.headers.get('Retry-After')).toBe('600');
    vi.setSystemTime(Date.now() + 600_001);
    expect((await request('/tv/raw/test.m3u?v=file-secret')).status).toBe(200);
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
  });
  it.each(['/desk/login', '/tv/login'])(
    'counts failed logins only and locks twenty consecutive failures for fifteen minutes: %s',
    async (path) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const { request } = fixture();
      const login = (wrong: boolean) =>
        request(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: wrong ? 'incorrect' : password })
        });
      for (let i = 0; i < 8; i++) expect((await login(false)).status).toBe(200);
      for (let i = 0; i < 5; i++) expect((await login(true)).status).toBe(401);
      expect((await login(true)).status).toBe(429);
      vi.setSystemTime(Date.now() + 60_001);
      expect((await login(true)).status).toBe(401);
      let last: Response | undefined;
      for (let i = 7; i < 20; i++) last = await login(true);
      expect(last!.status).toBe(429);
      expect(last!.headers.get('Retry-After')).toBe('900');
      vi.setSystemTime(Date.now() + 900_001);
      expect((await login(false)).status).toBe(200);
    }
  );
  it('does not charge valid playlists or repeated video segments to failed-TV or ordinary request limits', async () => {
    const { records, env, kv, request } = fixture();
    records.set('tvfile:test.m3u', {
      value: '#EXTM3U\n',
      metadata: {
        size: 8,
        updatedAt: new Date().toISOString(),
        subKey: 'file-secret'
      }
    });
    const limit = vi.fn(async () => ({ success: false }));
    env.TV_FAILURE_RATE = { limit };
    env.REQUEST_RATE = { limit };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: any) =>
          new Response(
            String(url).endsWith('.m3u8')
              ? '#EXTM3U\n#EXTINF:5,\nsegment.ts\n'
              : new Uint8Array([0, 1, 2]),
            {
              headers: {
                'Content-Type': String(url).endsWith('.m3u8')
                  ? 'application/vnd.apple.mpegurl'
                  : 'video/mp2t'
              }
            }
          )
      )
    );
    for (let i = 0; i < 40; i++) {
      const url =
        i % 4 === 0
          ? 'https://ott.mobaibox.com/live/list.m3u8'
          : 'https://ott.mobaibox.com/live/segment.ts';
      const response = await request(
        `/tv/proxy?v=file-secret&url=${encodeURIComponent(url)}`
      );
      expect(response.status).toBe(200);
      await response.arrayBuffer();
    }
    expect(limit).not.toHaveBeenCalled();
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
    const invalid = await request(
      `/tv/proxy?v=wrong&url=${encodeURIComponent('https://cdn.example/live/list.m3u8')}`
    );
    expect(invalid.status).toBe(429);
    expect(limit).toHaveBeenCalledOnce();
  });
  it('serves an authorized cached pool without any subscription body reads and reuses its key after metadata-only refresh', async () => {
    const { kv } = fixture();
    const cache = new Map<string, Response>();
    vi.stubGlobal('caches', {
      default: {
        match: vi.fn(async (key: string) => cache.get(key)?.clone()),
        put: vi.fn(async (key: string, response: Response) => {
          cache.set(key, response.clone());
        })
      }
    });
    const profile: any = {
      id: '001',
      name: 'test',
      enabled: true,
      slots: [
        {
          id: 'a',
          name: 'AI',
          mode: 'once',
          storedName: 'pool',
          enabled: true
        }
      ],
      sanitizeNodes: true,
      headerAuthEnabled: true,
      authHeaderName: 'X-Wlab',
      ageMode: 'off'
    };
    const key = 'profile-test-key';
    await saveHostedSubscription(kv, 'pool', yaml);
    const sources = await profileSources(
      profile,
      key,
      'https://worker.example'
    );
    const req = new Request(sources[0].url, {
      headers: { 'X-Key': sources[0].headers!['X-Key'][0] }
    });
    expect((await profileProvider(kv, profile, key, 'a', req))!.status).toBe(
      200
    );
    const keys = [...cache.keys()];
    await saveHostedSubscription(kv, 'pool', yaml);
    kv.getWithMetadata.mockClear();
    expect((await profileProvider(kv, profile, key, 'a', req))!.status).toBe(
      200
    );
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
    expect([...cache.keys()]).toEqual(keys);
    expect(await normalizedNodeHash(yaml)).toBe(
      await normalizedNodeHash(`# refreshed now\n${yaml}`)
    );
    expect(await normalizedNodeHash(yaml)).not.toBe(
      await normalizedNodeHash(yaml.replace('node.example', 'changed.example'))
    );
  });
  it('uses a bounded DO library page and passes through cursor and completion flags', async () => {
    const { kv, request } = fixture();
    kv.libraryPage = vi.fn(async () => ({
      keys: [{ name: 'pool', metadata: { nodes: 1, bytes: 20 } }],
      cursor: 'pool',
      list_complete: false
    }));
    const response = await request(
      `/desk/list?limit=1&cursor=before&key=${password}`
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      count: 1,
      cursor: 'pool',
      list_complete: false
    });
    expect(kv.libraryPage).toHaveBeenCalledWith(1, 'before');
    expect(kv.list).not.toHaveBeenCalled();
    expect((await request(`/desk/list?limit=0&key=${password}`)).status).toBe(
      400
    );
  });
  it('keeps anonymous conversion open, enforces its separate 30/minute budget, and returns hidden 404 only when both gates are enabled', async () => {
    const { request, records } = fixture();
    for (let i = 0; i < 30; i++)
      expect((await request('/sub')).status).toBe(400);
    expect((await request('/sub')).status).toBe(429);
    records.set('sys:convert_auth', {
      value: JSON.stringify({
        enabled: true,
        headerAuthEnabled: true,
        authHeaderName: 'X-Wlab',
        profileKey: 'dedicated-key'
      })
    });
    expect((await request('/sub')).status).toBe(404);
    expect(
      (await request('/sub', { headers: { 'X-Wlab': 'wrong' } })).status
    ).toBe(404);
    // Correct credentials get past the gate (400 here means the deliberately absent input URL).
    expect(
      (await request('/sub', { headers: { 'X-Wlab': 'dedicated-key' } }))
        .status
    ).toBe(400);
    records.set('sys:convert_auth', {
      value: JSON.stringify({
        enabled: false,
        headerAuthEnabled: true,
        profileKey: 'dedicated-key'
      })
    });
    expect(
      (await request('/sub', { headers: { 'CF-Connecting-IP': '192.0.2.9' } }))
        .status
    ).toBe(400);
  });
  it('returns wildcard CORS for public resources, no CORS for administration, and HSTS even on errors', async () => {
    const { request } = fixture();
    const preflight = await request('/sub', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://client.example',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'X-Wlab'
      }
    });
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain(
      'X-Wlab'
    );
    for (const path of [
      '/desk',
      '/desk/list',
      '/kv/sub/a',
      '/tv',
      '/tv/list'
    ]) {
      const response = await request(path);
      expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
      expect(response.headers.get('Strict-Transport-Security')).toBe(
        'max-age=31536000; includeSubDomains'
      );
    }
    for (const path of [
      '/sub',
      '/sub/profile/001',
      '/tv/raw/a.m3u',
      '/tv/proxy',
      '/rules/ai/unknown.yaml'
    ])
      expect(
        (await request(path)).headers.get('Access-Control-Allow-Origin')
      ).toBe('*');
  });
  it('caches validated AI rule responses at the edge with the required browser freshness policy', async () => {
    const cached = new Map<string, Response>();
    const fetch = vi.fn(async () => new Response('offline', { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('caches', {
      default: {
        match: async (key: string) => cached.get(key)?.clone(),
        put: async (key: string, response: Response) => {
          cached.set(key, response.clone());
        }
      }
    });
    const first = await aiRuleResponse(
      'google-gemini.yaml',
      'https://worker.example'
    );
    expect(first.status).toBe(200);
    expect(first.headers.get('Cache-Control')).toBe(
      'public, max-age=86400, stale-while-revalidate=604800'
    );
    const text = await first.text();
    fetch.mockClear();
    expect(
      await (
        await aiRuleResponse('google-gemini.yaml', 'https://worker.example')
      ).text()
    ).toBe(text);
    expect(fetch).not.toHaveBeenCalled();
  });
});
