import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { templateDigest } from '../../src/core/confuse/public-cache';
import { appendAudit, readAudit } from '../../src/services/desk-audit';
import { saveHostedSubscription } from '../../src/services/hosted-subscriptions';
import { profileProvider } from '../../src/services/profile-providers';
import { normalizedNodeHash } from '../../src/services/provider-nodes';
import {
  readFetchAttempt,
  refreshLibraryItem
} from '../../src/services/subscription-library';
import {
  readStatusDashboard,
  runSubscriptionChecks
} from '../../src/services/subscription-status';

const yaml = (server = 'a.example') =>
  `proxies:\n  - name: 日本 01\n    type: ss\n    server: ${server}\n    port: 443\n    cipher: aes-128-gcm\n    password: synthetic\n`;
const source = {
  mode: 'remote' as const,
  url: 'https://source.example/sub',
  autoRefresh: false,
  intervalSeconds: 3600
};
const profile: any = {
  id: '001',
  name: 'test',
  enabled: true,
  authHeaderName: 'X-Wlab',
  headerAuthEnabled: true,
  slots: ['one', 'two'].map((id) => ({
    id,
    name: id,
    enabled: true,
    mode: 'once',
    storedName: 'pool'
  }))
};
function fixture() {
  const records = new Map<string, any>();
  const kv: any = {
    get: vi.fn(async (key: string, type?: string) => {
      const value = records.get(key)?.value ?? null;
      return value !== null && type === 'json' ? JSON.parse(value) : value;
    }),
    getWithMetadata: vi.fn(
      async (key: string) =>
        records.get(key) ?? { value: null, metadata: null }
    ),
    head: vi.fn(async (key: string) =>
      records.has(key) ? { metadata: records.get(key).metadata } : null
    ),
    put: vi.fn(async (key: string, value: any, options: any = {}) => {
      records.set(key, { value, metadata: options.metadata });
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
        .map((name) => ({ name, metadata: records.get(name).metadata }));
      return {
        keys,
        list_complete: all.length <= limit,
        cursor: all.length > limit ? keys.at(-1)!.name : ''
      };
    })
  };
  records.set('profile:001', { value: JSON.stringify(profile) });
  records.set('sys:sub-source:pool', { value: JSON.stringify(source) });
  const nativeState = () => {
    kv.poolState = vi.fn(async (name: string) => {
      const stored =
        records.get(`sub:${name}`) ?? records.get(`subscription:${name}`);
      return {
        exists: !!stored,
        metadata: stored?.metadata ?? null,
        source: records.get(`sys:sub-source:${name}`)?.value ?? null,
        attempt: records.get(`sys:sub-attempt:${name}`)?.value ?? null
      };
    });
  };
  return { records, kv, nativeState };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe('seven-fix regressions', () => {
  it('delegates audit append to one DO transaction without reading logs in the Worker', async () => {
    const { kv } = fixture();
    kv.appendAudit = vi.fn(async () => {});
    await appendAudit(kv, '/sub/profile/001', 'client-hash', 1234);
    expect(kv.appendAudit).toHaveBeenCalledExactlyOnceWith(
      '/sub/profile/001',
      'client-hash',
      1234
    );
    expect(kv.get).not.toHaveBeenCalled();
    expect(kv.put).not.toHaveBeenCalled();
  });
  it('also serializes audit append in the single-process adapter without dropping distinct same-second events', async () => {
    const { kv } = fixture();
    const now = Date.now();
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        appendAudit(kv, String(i), 'client-hash', now)
      )
    );
    expect(await readAudit(kv, now)).toHaveLength(12);
    kv.put.mockClear();
    await appendAudit(kv, '0', 'client-hash', now + 10);
    expect(kv.put).not.toHaveBeenCalled();
  });
  it('shows success on the very next dashboard GET after a 403 recovery, without rerunning inspection or refetching upstream', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T03:00:00Z'));
    const { kv, nativeState } = fixture();
    nativeState();
    await saveHostedSubscription(
      kv,
      'pool',
      yaml(),
      'download=1; total=100; expire=0'
    );
    vi.setSystemTime(Date.now() + 1000);
    const fetch = vi.fn(async () => new Response('denied', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    await expect(refreshLibraryItem(kv, 'pool', source)).rejects.toThrow();
    await runSubscriptionChecks({ SUB_KV: kv }, { auto: null });
    expect(
      (await readStatusDashboard(kv)).profiles[0].slots[0].status?.localOnly
    ).toBe(true);
    vi.setSystemTime(Date.now() + 1000);
    fetch.mockImplementation(
      async () =>
        new Response(yaml(), {
          headers: {
            'Subscription-Userinfo': 'download=1; total=100; expire=0'
          }
        })
    );
    await refreshLibraryItem(kv, 'pool', source);
    fetch.mockClear();
    kv.poolState.mockClear();
    const dashboard = await readStatusDashboard(kv);
    for (const slot of dashboard.profiles[0].slots)
      expect(slot.status).toMatchObject({
        fetchState: 'SUCCESS',
        localOnly: false,
        fetchReason: null,
        state: 'HEALTHY'
      });
    expect(dashboard.alerts).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(kv.poolState).toHaveBeenCalledTimes(1);
  });
  it('never stores a new node body under an older version during an update and rollback', async () => {
    const { kv, records } = fixture();
    const a = yaml();
      const b = yaml('b.example');
    const hashA = await normalizedNodeHash(a);
      const hashB = await normalizedNodeHash(b);
    records.set('sub:pool', { value: a, metadata: { contentHash: hashA } });
    let update = true;
    const head = kv.head;
    kv.head = vi.fn(async (key: string) => {
      const saved = await head(key);
      if (update && key === 'sub:pool') {
        update = false;
        records.set(key, { value: b, metadata: { contentHash: hashB } });
      }
      return saved;
    });
    const cache = new Map<string, Response>();
    vi.stubGlobal('caches', {
      default: {
        match: async (key: string) => cache.get(key)?.clone(),
        put: async (key: string, response: Response) => {
          cache.set(key, response.clone());
        }
      }
    });
    const request = new Request('https://worker.example/sub/provider/001/one', {
      headers: { 'X-Wlab': 'profile-secret' }
    });
    expect(
      await (await profileProvider(
        kv,
        profile,
        'profile-secret',
        'one',
        request
      ))!.text()
    ).toContain('b.example');
    records.set('sub:pool', { value: a, metadata: { contentHash: hashA } });
    expect(
      await (await profileProvider(
        kv,
        profile,
        'profile-secret',
        'one',
        request
      ))!.text()
    ).toContain('a.example');
    kv.getWithMetadata.mockClear();
    expect(
      await (await profileProvider(
        kv,
        profile,
        'profile-secret',
        'one',
        request
      ))!.text()
    ).toContain('a.example');
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
  });
  it('inspects each unique populated pool once through metadata, with zero full-body reads', async () => {
    const { kv, nativeState } = fixture();
    nativeState();
    await saveHostedSubscription(
      kv,
      'pool',
      yaml(),
      'download=1; total=100; expire=0'
    );
    kv.getWithMetadata.mockClear();
    const run = await runSubscriptionChecks({ SUB_KV: kv }, { auto: null });
    expect(run.run.counts.HEALTHY).toBe(2);
    expect(kv.poolState).toHaveBeenCalledTimes(1);
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
  });
  it('reconstructs missing legacy metadata from one body read and preserves shared-pool deduplication', async () => {
    const { kv, records } = fixture();
    records.set('subscription:pool', { value: yaml() });
    await runSubscriptionChecks({ SUB_KV: kv }, { auto: null });
    expect(
      kv.getWithMetadata.mock.calls.filter(
        ([key]: string[]) => key === 'subscription:pool'
      )
    ).toHaveLength(1);
    const dashboard = await readStatusDashboard(kv);
    expect(dashboard.profiles[0].slots[0].status?.nodes).toBe(1);
  });
  it('skips metadata reads for absent/mismatched failures and reuses metadata supplied by a list page', async () => {
    const { kv, records } = fixture();
    expect(await readFetchAttempt(kv, 'pool', source)).toBeNull();
    expect(kv.head).not.toHaveBeenCalled();
    records.set('sys:sub-attempt:pool', {
      value: JSON.stringify({
        source: 'different',
        checkedAt: '2026-12-12T03:00:00Z'
      })
    });
    expect(await readFetchAttempt(kv, 'pool', source)).toBeNull();
    expect(kv.head).not.toHaveBeenCalled();
    records.set('sys:sub-attempt:pool', {
      value: JSON.stringify({
        source: await templateDigest(source.url),
        checkedAt: '2026-12-12T03:00:00Z',
        state: 'LOCAL_REQUIRED'
      })
    });
    expect(
      await readFetchAttempt(kv, 'pool', source, {
        fetchedAt: '2026-12-12T03:01:00Z'
      } as any)
    ).toBeNull();
    expect(kv.head).not.toHaveBeenCalled();
  });
  it('uses the DO token lookup for repeated valid TV segments without listing files or reading hosted bodies', async () => {
    const { kv } = fixture();
    kv.hasHostedFileKey = vi.fn(async (key: string) => key === 'file-secret');
    const app = createApp({ repo: null });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new Uint8Array([0, 1, 2]), {
            headers: { 'Content-Type': 'video/mp2t' }
          })
      )
    );
    for (let i = 0; i < 40; i++) {
      const response = await app.fetch(
        new Request(
          `https://worker.example/tv/proxy?v=file-secret&url=${
          encodeURIComponent('https://ott.mobaibox.com/live/part.ts')}`
        ),
        { SUB_KV: kv, ADMIN_KEY: 'master-secret' }
      );
      expect(response.status).toBe(200);
      await response.arrayBuffer();
    }
    expect(kv.hasHostedFileKey).toHaveBeenCalledTimes(40);
    expect(kv.list).not.toHaveBeenCalled();
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
  });
});
