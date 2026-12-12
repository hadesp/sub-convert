import { describe, expect, it, vi } from 'vitest';
import { createBackup, restoreBackup } from '../../src/services/desk-backup';
import { saveHostedSubscription } from '../../src/services/hosted-subscriptions';
import { refreshLibraryItem } from '../../src/services/subscription-library';
import { runSubscriptionChecks } from '../../src/services/subscription-status';
import {
  durableNamespace,
  readControlValues,
  StateStore
} from '../../src/storage/state-store';

function fixture(seed: Record<string, any> = {}) {
  const values = new Map<string, any>();
  let tail = Promise.resolve();
  const storage: any = {
    fail: '',
    async get(key: string | string[]) {
      return Array.isArray(key)
        ? new Map(
            key
              .filter((k) => values.has(k))
              .map((k) => [k, structuredClone(values.get(k))])
          )
        : structuredClone(values.get(key));
    },
    async put(key: any, value?: any) {
      if (typeof key === 'object') {
        for (const [k, v] of Object.entries(key)) await storage.put(k, v);

        return;
      }
      if (key === storage.fail) throw new Error('Injected write failure');
      values.set(key, structuredClone(value));
    },
    async delete(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key);
    },
    async list({ prefix = '' } = {}) {
      return new Map(
        [...values]
          .filter(([key]) => key.startsWith(prefix))
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, v]) => [key, structuredClone(v)])
      );
    },
    async setAlarm() {},
    transaction(callback: any) {
      const run = tail.then(async () => {
        const before = structuredClone(values);
        try {
          return await callback(storage);
        } catch (error) {
          values.clear();
          for (const [k, v] of before) values.set(k, v);

          throw error;
        }
      });
      tail = run.catch(() => {});
      return run;
    }
  };
  const legacy: any = {
    async list() {
      return {
        keys: Object.keys(seed).map((name) => ({ name })),
        list_complete: true
      };
    },
    async getWithMetadata(key: string) {
      return seed[key] ?? { value: null, metadata: null };
    }
  };
  const instance = new StateStore(
    { storage, blockConcurrencyWhile: (fn: any) => fn() } as any,
    { SUB_KV: legacy }
  );
  const namespace: any = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (url: string, init: any) => instance.fetch(new Request(url, init))
    })
  };
  return { client: () => durableNamespace(namespace), storage, values };
}
const raw =
  'proxies:\n- name: Test\n  type: ss\n  server: node.example.com\n  port: 443\n  cipher: aes-128-gcm\n  password: test\n';

describe('transactional cloud state', () => {
  it('does not write manifests, chunks, or derived indexes for an identical record', async () => {
    const f = fixture();
      const kv = f.client();
    await kv.put('sub:pool', 'same body', { metadata: { nodes: 1 } });
    f.storage.sql = { exec: vi.fn(() => []) };
    const put = vi.spyOn(f.storage, 'put');
      const remove = vi.spyOn(f.storage, 'delete');
    await kv.put('sub:pool', 'same body', { metadata: { nodes: 1 } });
    expect(put).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(f.storage.sql.exec).not.toHaveBeenCalled();
  });
  it('updates derived metadata once and never deletes/reinserts a stable library id while replacing a body', async () => {
    const f = fixture();
      const kv = f.client();
    await kv.put('sub:pool', 'old body', { metadata: { nodes: 1 } });
    f.storage.sql = { exec: vi.fn(() => []) };
    const remove = vi.spyOn(f.storage, 'delete');
    await kv.put('sub:pool', 'new body', { metadata: { nodes: 2 } });
    expect(f.storage.sql.exec).toHaveBeenCalledTimes(1);
    expect(f.storage.sql.exec.mock.calls[0][0]).toContain(
      'INSERT INTO record_index'
    );
    expect(remove).not.toHaveBeenCalled();
    expect(await kv.get('sub:pool')).toBe('new body');
  });
  it('removes only surplus chunks when shrinking and leaves indexes untouched when indexed metadata is unchanged', async () => {
    const f = fixture();
      const kv = f.client();
    await kv.put('sub:pool', 'a'.repeat(40_000), { metadata: { nodes: 1 } });
    f.storage.sql = { exec: vi.fn(() => []) };
    const remove = vi.spyOn(f.storage, 'delete');
    await kv.put('sub:pool', 'small', { metadata: { nodes: 1 } });
    expect(remove).toHaveBeenCalledExactlyOnceWith([
      'value:sub:pool:1',
      'value:sub:pool:2'
    ]);
    expect(f.storage.sql.exec).not.toHaveBeenCalled();
    expect(await kv.get('sub:pool')).toBe('small');
  });
  it('imports legacy records and credentials but excludes obsolete public snapshots', async () => {
    const f = fixture({
      'sub:pool': { value: raw, metadata: { subKey: 'keep-key' } },
      'sys:public-base:v3:old': { value: 'unsafe' }
    });
    const kv = f.client();
    expect((await kv.getWithMetadata('sub:pool')).metadata).toMatchObject({
      subKey: 'keep-key'
    });
    expect(await kv.get('sys:public-base:v3:old')).toBeNull();
  });
  it('roundtrips a large multilingual value in chunks, retaining metadata and paginating', async () => {
    const kv = fixture().client();
    const body = '节点😀'.repeat(150_000);
    await kv.put('sub:large', body, { metadata: { nodes: 99 } });
    await kv.put('sub:small', 'small');
    expect(await kv.get('sub:large')).toBe(body);
    const page = await kv.list({ prefix: 'sub:', limit: 1 });
    expect(page.list_complete).toBe(false);
    expect(
      (await kv.list({ prefix: 'sub:', cursor: page.cursor })).keys.map(
        (k) => k.name
      )
    ).toEqual(['sub:small']);
  });
  it('preserves binary files and exposes both new and legacy text values as streams', async () => {
    const kv = fixture({
      'tvfile:legacy': {
        value: new Uint8Array([0, 255, 128]).buffer,
        metadata: { size: 3 }
      }
    }).client();
    const legacy = await kv.getWithMetadata('tvfile:legacy', 'stream');
    expect(
      new Uint8Array(await new Response(legacy.value as any).arrayBuffer())
    ).toEqual(new Uint8Array([0, 255, 128]));
    await kv.put('tvfile:new', new Uint8Array([1, 254, 0]).buffer);
    expect(
      new Uint8Array(
        (await kv.get('tvfile:new', 'arrayBuffer')) as ArrayBuffer
      )
    ).toEqual(new Uint8Array([1, 254, 0]));
    await kv.put('tvfile:text', '#EXTM3U\n');
    expect(
      await new Response(
        (await kv.getWithMetadata('tvfile:text', 'stream')).value as any
      ).text()
    ).toBe('#EXTM3U\n');
  });
  it('preserves a new password when an already running refresh saves its old snapshot', async () => {
    const f = fixture();
    const writer = f.client();
    await saveHostedSubscription(
      writer,
      'pool',
      raw,
      undefined,
      'old-access-key'
    );
    const refreshClient = f.client();
    const get = refreshClient.getWithMetadata.bind(refreshClient);
    let release: () => void, reached: () => void;
    const started = new Promise<void>((resolve) => (reached = resolve));
    refreshClient.getWithMetadata = (async (key: string) => {
      const old = await get(key);
      reached();
      await new Promise<void>((resolve) => (release = resolve));
      return old;
    }) as any;
    const refresh = saveHostedSubscription(refreshClient, 'pool', raw);
    await started;
    await writer.updateCredential('sub:pool', 'new-access-key');
    release!();
    await refresh;
    expect((await writer.getWithMetadata('sub:pool')).metadata).toMatchObject({
      subKey: 'new-access-key'
    });
  });
  it('rolls back every restore write after a mid-transaction failure', async () => {
    const f = fixture();
    const kv = f.client();
    await kv.put('sys:custom_rules', '["DOMAIN,old.example,DIRECT"]');
    f.storage.fail = 'record:sys:sub-inspection-config';
    await expect(
      restoreBackup(
        kv,
        JSON.stringify({
          format: 'site-blog-hub-v1',
          entries: [
            { key: 'sys:custom_rules', value: '["DOMAIN,new.example,DIRECT"]' },
            {
              key: 'sys:sub-inspection-config',
              value: '{"enabled":true,"intervalHours":24}'
            }
          ]
        })
      )
    ).rejects.toThrow();
    expect(await kv.get('sys:custom_rules')).toBe(
      '["DOMAIN,old.example,DIRECT"]'
    );
  });
  it('rejects in-flight writes across a completed restore epoch', async () => {
    const f = fixture();
    const older = f.client();
    const admin = f.client();
    await older.get('test');
    await admin.atomicRestore([{ key: 'test', value: 'restored' }], []);
    await expect(older.put('test', 'stale')).rejects.toMatchObject({
      status: 409
    });
    expect(await f.client().get('test')).toBe('restored');
  });
  it('reads control records coherently and keeps unchanged node body chunks intact', async () => {
    const f = fixture();
    const kv = f.client();
    await kv.put('profile:test', '{"id":"test"}');
    await kv.put('sys:profile-key:test', 'credential');
    expect(
      await readControlValues(kv, [
        'profile:test',
        'sys:profile-key:test',
        'sys:missing'
      ])
    ).toEqual(['{"id":"test"}', 'credential', null]);
    await kv.put('sub:pool', raw, {
      metadata: { nodes: 1, fetchedAt: 'first' }
    });
    const put = vi.spyOn(f.storage, 'put');
    const remove = vi.spyOn(f.storage, 'delete');
    await kv.put('sub:pool', raw, {
      metadata: { nodes: 1, fetchedAt: 'second' }
    });
    expect(put.mock.calls.map((call) => call[0])).toEqual(['record:sub:pool']);
    expect(remove).not.toHaveBeenCalled();
    expect((await kv.getWithMetadata('sub:pool')).metadata).toMatchObject({
      fetchedAt: 'second'
    });
    expect(await kv.get('sub:pool')).toBe(raw);
  });
  it('exports a single consistent snapshot and invalidates derived status after restore', async () => {
    const f = fixture();
    const kv = f.client();
    await kv.put('sys:custom_rules', '["DOMAIN,old.example,DIRECT"]');
    await kv.put('sys:sub-slot-status:p:s', 'stale status');
    const backup = JSON.parse(await createBackup(kv));
    expect(backup.entries).toEqual([
      { key: 'sys:custom_rules', value: '["DOMAIN,old.example,DIRECT"]' }
    ]);
    await restoreBackup(kv, JSON.stringify(backup));
    expect(await kv.get('sys:sub-slot-status:p:s')).toBeNull();
  });
  it('allows a deliberate retry after a temporary 403 and respects disabled automatic pool refresh', async () => {
    const kv = fixture().client();
    const source = {
      mode: 'remote' as const,
      url: 'https://source.example/sub',
      autoRefresh: false,
      intervalSeconds: 3600
    };
    let status = 403;
    const fetch = vi.fn(
      async () => new Response(status === 200 ? raw : 'forbidden', { status })
    );
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(refreshLibraryItem(kv, 'pool', source)).rejects.toThrow();
      status = 200;
      await refreshLibraryItem(kv, 'pool', source);
      expect(fetch).toHaveBeenCalledTimes(3);
      await kv.put('sys:sub-source:pool', JSON.stringify(source));
      await kv.put(
        'profile:test',
        JSON.stringify({
          id: 'test',
          name: 'Test',
          enabled: true,
          slots: [
            {
              id: 'slot',
              name: 'Slot',
              enabled: true,
              mode: 'once',
              storedName: 'pool'
            }
          ]
        })
      );
      fetch.mockClear();
      await runSubscriptionChecks({ SUB_KV: kv }, { auto: null });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
