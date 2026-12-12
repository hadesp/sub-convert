import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorker } from '../../scripts/build-worker.mjs';

const require = createRequire(
  realpathSync(resolve('node_modules/wrangler/package.json'))
);
const { Miniflare, convertV4MiniflareOptions } = require('miniflare');

let mf: any;
let namespace: any;
let currentOptions: any;
beforeAll(async () => {
  const result = await buildWorker(false);
  currentOptions = convertV4MiniflareOptions({
    name: 'optimization-test',
    modules: true,
    script: result.outputFiles[0].text,
    compatibilityDate: '2026-12-12',
    compatibilityFlags: ['nodejs_compat'],
    kvNamespaces: ['SUB_KV'],
    durableObjects: {
      STATE_STORE: { className: 'StateStore', useSQLite: true }
    },
    bindings: { ADMIN_KEY: 'integration-master' }
  });
  const seedScript = `export class StateStore {
    constructor(ctx) { this.ctx = ctx; }
    async fetch() {
      await this.ctx.storage.put({initialized:true,epoch:42,
        'record:sub:kept':{chunks:1,metadata:{nodes:1,subKey:'kept-sub-key'}},'value:sub:kept:0':'retained node body',
        'record:profile:001':{chunks:1,metadata:null},'value:profile:001:0':'{"slots":["AI1","AI2","AI3","backup","regular"],"ageMode":"top","authHeaderName":"X-Wlab"}',
        'record:sys:profile-key:001':{chunks:1,metadata:null},'value:sys:profile-key:001:0':'kept-profile-key',
        'record:tvfile:old.m3u':{chunks:1,metadata:{subKey:'kept-file-key',size:8}},'value:tvfile:old.m3u:0':String.fromCharCode(35,69,88,84,77,51,85,10)});
      return new Response('seeded');
    }
  }; export default {fetch(){return new Response('seed')}};`;
  const seeded = convertV4MiniflareOptions({
    name: 'optimization-test',
    modules: true,
    script: seedScript,
    compatibilityDate: '2026-12-12',
    durableObjects: {
      STATE_STORE: { className: 'StateStore', useSQLite: true }
    }
  });
  mf = new Miniflare(seeded);
  const oldNamespace = await mf.getDurableObjectNamespace('STATE_STORE');
  await oldNamespace
    .get(oldNamespace.idFromName('existing-production'))
    .fetch('https://seed.internal/');
  await mf.setOptions(currentOptions);
  namespace = await mf.getDurableObjectNamespace('STATE_STORE');
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});
async function client(name = crypto.randomUUID()) {
  const stub = namespace.get(namespace.idFromName(name));
  return async (op: string, args: any = {}, epoch = 1) => {
    const response = await stub.fetch('https://state.internal/', {
      method: 'POST',
      body: JSON.stringify({ op, args, epoch })
    });
    return { status: response.status, value: (await response.json()) as any };
  };
}
describe('real workerd SQLite optimization contracts', () => {
  it('reads one coherent metadata/source/failure snapshot and honors expired canonical fallback without loading node bodies', async () => {
    const call = await client();
    await call('put', {
      key: 'sub:pool',
      value: 'expired canonical body',
      metadata: { nodes: 9 },
      expiration: Date.now() / 1000 - 1
    });
    await call('put', {
      key: 'subscription:pool',
      value: 'legacy body',
      metadata: { nodes: 2 }
    });
    await call('put', {
      key: 'sys:sub-source:pool',
      value: JSON.stringify({
        mode: 'remote',
        url: 'https://source.example/sub'
      })
    });
    await call('put', {
      key: 'sys:sub-attempt:pool',
      value: JSON.stringify({ state: 'LOCAL_REQUIRED' })
    });
    expect((await call('poolState', { name: 'pool' })).value).toMatchObject({
      exists: true,
      metadata: { nodes: 2 },
      attempt: JSON.stringify({ state: 'LOCAL_REQUIRED' })
    });
    await call('put', {
      key: 'sys:sub-source:pool',
      value: JSON.stringify({ mode: 'manual' })
    });
    expect(
      (await call('poolState', { name: 'pool' })).value.attempt
    ).toBeNull();
  });
  it('rolls back token index changes with a failed restore', async () => {
    const call = await client();
    const digest = (key: string) =>
      require('node:crypto').createHash('sha256').update(key).digest('hex');
    await call('put', {
      key: 'tvfile:kept.m3u',
      value: 'old file',
      metadata: { subKey: 'kept' }
    });
    await call('restore', {
      entries: [
        {
          key: 'tvfile:kept.m3u',
          value: 'changed file',
          metadata: { subKey: 'uncommitted' }
        },
        { key: 'bad' }
      ],
      remove: []
    }).catch(() => undefined);
    expect((await call('tvKey', { hash: digest('kept') })).value).toBe(true);
    expect((await call('tvKey', { hash: digest('uncommitted') })).value).toBe(
      false
    );
    expect((await call('get', { key: 'tvfile:kept.m3u' })).value.value).toBe(
      'old file'
    );
  });
  it('serializes audit appends from separate callers, preserves legacy events, deduplicates, and bounds retention', async () => {
    const first = await client('audit-race');
      const second = await client('audit-race');
    const now = Date.now();
    await first('put', {
      key: 'sys:audit_logs',
      value: JSON.stringify([
        { target: 'legacy', client: 'legacy', time: now - 1000 }
      ])
    });
    await Promise.all([
      first('appendAudit', { target: 'first', client: 'a', now }),
      second('appendAudit', { target: 'second', client: 'b', now })
    ]);
    let logs = JSON.parse(
      (await first('get', { key: 'sys:audit_logs' })).value.value
    );
    expect(logs).toHaveLength(3);
    expect(new Set(logs.map((entry: any) => entry.target))).toEqual(
      new Set(['legacy', 'first', 'second'])
    );
    await second('appendAudit', {
      target: 'second',
      client: 'b',
      now: now + 10
    });
    expect(
      JSON.parse((await first('get', { key: 'sys:audit_logs' })).value.value)
    ).toHaveLength(3);
    for (let i = 0; i < 55; i++)
      await first('appendAudit', {
        target: String(i),
        client: 'new',
        now: now + i + 20
      });
    expect(
      JSON.parse((await first('get', { key: 'sys:audit_logs' })).value.value)
    ).toHaveLength(50);
    await first('appendAudit', {
      target: 'later',
      client: 'later',
      now: now + 8 * 86400_000
    });
    logs = JSON.parse(
      (await first('get', { key: 'sys:audit_logs' })).value.value
    );
    expect(logs.map((entry: any) => entry.target)).toEqual(['later']);
  });
  it('looks up TV token digests and revokes rotations/deletions immediately, including shared tokens and expiry', async () => {
    const call = await client();
    const digest = (key: string) =>
      require('node:crypto').createHash('sha256').update(key).digest('hex');
    const has = async (key: string) =>
      (await call('tvKey', { hash: digest(key) })).value;
    await call('put', {
      key: 'tvfile:a.m3u',
      value: '#EXTM3U\n',
      metadata: { subKey: 'shared' }
    });
    await call('put', {
      key: 'tvfile:b.m3u',
      value: '#EXTM3U\n',
      metadata: { subKey: 'shared' }
    });
    expect(await has('shared')).toBe(true);
    expect(await has('wrong')).toBe(false);
    await call('credential', { key: 'tvfile:a.m3u', credential: 'rotated' });
    expect(await has('rotated')).toBe(true);
    expect(await has('shared')).toBe(true);
    await call('delete', { key: 'tvfile:b.m3u' });
    expect(await has('shared')).toBe(false);
    await call('delete', { key: 'tvfile:a.m3u' });
    expect(await has('rotated')).toBe(false);
    await call('put', {
      key: 'tvfile:expired.m3u',
      value: 'expired',
      metadata: { subKey: 'expired' },
      expiration: Date.now() / 1000 - 10
    });
    expect(await has('expired')).toBe(false);
  });
  it('upgrades an initialized store in place without reimporting legacy KV or changing profile keys, roles, or node bodies', async () => {
    const stub = namespace.get(namespace.idFromName('existing-production'));
    const call = async (op: string, args: any = {}) =>
      (
        await stub.fetch('https://state.internal/', {
          method: 'POST',
          body: JSON.stringify({ op, args, epoch: 42 })
        })
      ).json() as Promise<any>;
    expect(await call('epoch')).toBe(42);
    expect((await call('get', { key: 'sub:kept' })).value).toBe(
      'retained node body'
    );
    expect((await call('get', { key: 'sys:profile-key:001' })).value).toBe(
      'kept-profile-key'
    );
    expect(
      JSON.parse((await call('get', { key: 'profile:001' })).value)
    ).toEqual({
      slots: ['AI1', 'AI2', 'AI3', 'backup', 'regular'],
      ageMode: 'top',
      authHeaderName: 'X-Wlab'
    });
    expect((await call('libraryPage', { limit: 1 })).keys).toEqual([
      { name: 'kept', metadata: { nodes: 1, subKey: 'kept-sub-key' } }
    ]);
    const crypto = require('node:crypto');
    const bodyHash = crypto
      .createHash('sha256')
      .update('retained node body')
      .digest('hex');
    const oldFileHash = crypto
      .createHash('sha256')
      .update('kept-file-key')
      .digest('hex');
    expect(await call('tvKey', { hash: oldFileHash })).toBe(true);
    expect((await call('get', { key: 'tvfile:old.m3u' })).value).toBe(
      '#EXTM3U\n'
    );
    await call('contentVersion', {
      key: 'sub:kept',
      bodyHash,
      contentHash: 'normalized-old-body'
    });
    expect((await call('head', { key: 'sub:kept' })).metadata).toEqual({
      nodes: 1,
      subKey: 'kept-sub-key',
      contentHash: 'normalized-old-body'
    });
    expect((await call('get', { key: 'sub:kept' })).value).toBe(
      'retained node body'
    );
  });
  it('indexes canonical, legacy, and source-only entries once and pages using an exclusive stable keyset', async () => {
    const call = await client();
    for (const [key, bytes] of [
      ['sub:a', 1],
      ['subscription:a', 9],
      ['subscription:b', 2],
      ['sys:sub-source:c', 0],
      ['sub:d', 4]
    ] as const)
      expect(
        (await call('put', { key, value: 'body', metadata: { bytes } })).status
      ).toBe(200);
    const first = (await call('libraryPage', { limit: 2 })).value;
    expect(first).toMatchObject({
      keys: [
        { name: 'a', metadata: { bytes: 1 } },
        { name: 'b', metadata: { bytes: 2 } }
      ],
      cursor: 'b',
      list_complete: false
    });
    const second = (
      await call('libraryPage', { limit: 2, cursor: first.cursor })
    ).value;
    expect(second.keys.map((item: any) => item.name)).toEqual(['c', 'd']);
    expect(second.list_complete).toBe(true);
    await call('delete', { key: 'sub:a' });
    expect(
      (await call('libraryPage', { limit: 1 })).value.keys[0]
    ).toMatchObject({ name: 'a', metadata: { bytes: 9 } });
    await call('delete', { key: 'subscription:a' });
    expect((await call('libraryPage', { limit: 1 })).value.keys[0].name).toBe(
      'b'
    );
  });
  it('returns metadata and raw content hashes without loading body chunks and changes derived hashes atomically', async () => {
    const call = await client();
    await call('put', {
      key: 'sub:pool',
      value: 'body',
      metadata: { subKey: 'retained' }
    });
    const before = (await call('head', { key: 'sub:pool' })).value;
    expect(before.metadata.subKey).toBe('retained');
    expect(before.contentHash).toMatch(/^[a-f0-9]{64}$/);
    await call('contentVersion', {
      key: 'sub:pool',
      bodyHash: 'wrong',
      contentHash: 'stale'
    });
    expect(
      (await call('head', { key: 'sub:pool' })).value.metadata.contentHash
    ).toBeUndefined();
    await call('contentVersion', {
      key: 'sub:pool',
      bodyHash: before.contentHash,
      contentHash: 'normalized'
    });
    expect((await call('head', { key: 'sub:pool' })).value.metadata).toEqual({
      subKey: 'retained',
      contentHash: 'normalized'
    });
    expect((await call('get', { key: 'sub:pool' })).value.value).toBe('body');
  });
  it('clears old failures in the same transaction as successful body storage, retaining newer failures', async () => {
    const call = await client();
    await call('put', {
      key: 'sys:sub-attempt:pool',
      value: JSON.stringify({
        checkedAt: '2026-12-11T00:00:00Z',
        state: 'LOCAL_REQUIRED'
      })
    });
    await call('put', {
      key: 'sub:pool',
      value: 'ok',
      metadata: { fetchedAt: '2026-12-12T00:00:00Z' }
    });
    expect(
      (await call('get', { key: 'sys:sub-attempt:pool' })).value.value
    ).toBeNull();
    await call('put', {
      key: 'sys:sub-attempt:pool',
      value: JSON.stringify({
        checkedAt: '2026-12-13T00:00:00Z',
        state: 'FAILED'
      })
    });
    await call('put', {
      key: 'sub:pool',
      value: 'old success',
      metadata: { fetchedAt: '2026-12-12T00:00:00Z' }
    });
    expect(
      JSON.parse(
        (await call('get', { key: 'sys:sub-attempt:pool' })).value.value
      ).state
    ).toBe('FAILED');
  });
  it('rolls back the SQL index together with record data if restore fails', async () => {
    const call = await client();
    const result = await call('restore', {
      entries: [
        { key: 'sub:partial', value: 'must rollback' },
        { key: 'sub:invalid' }
      ],
      remove: []
    }).catch(() => ({ status: 500 }));
    expect(result.status).not.toBe(200);
    expect((await call('libraryPage', { limit: 10 })).value.keys).toEqual([]);
  });
  it('serializes concurrent failure increments, applies TV and login locks, and resets consecutive failures on success', async () => {
    const call = await client();
    const tv = await Promise.all(
      Array.from({ length: 11 }, () =>
        call('counter', { action: 'add', key: 'tv:test', policy: 'tv' })
      )
    );
    expect(tv.filter((result) => result.value.blocked)).toHaveLength(1);
    expect(
      (
        await call('counter', {
          action: 'status',
          key: 'tv:test',
          policy: 'tv'
        })
      ).value
    ).toMatchObject({ blocked: true, retryAfter: 600 });
    for (let i = 0; i < 20; i++)
      await call('counter', {
        action: 'add',
        key: 'login:test',
        policy: 'login'
      });
    expect(
      (
        await call('counter', {
          action: 'status',
          key: 'login:test',
          policy: 'login'
        })
      ).value.retryAfter
    ).toBe(900);
    await call('counter', {
      action: 'clear',
      key: 'login:test',
      policy: 'login'
    });
    expect(
      (
        await call('counter', {
          action: 'status',
          key: 'login:test',
          policy: 'login'
        })
      ).value.blocked
    ).toBe(false);
    const anon = await Promise.all(
      Array.from({ length: 31 }, () =>
        call('counter', {
          action: 'add',
          key: 'anon:test',
          policy: 'anonymous'
        })
      )
    );
    expect(anon.filter((result) => result.value.blocked)).toHaveLength(1);
  });
  it('keeps namespace identity, DO bindings, workers.dev disabling, and release checks on Node 22', () => {
    const fs = require('node:fs');
    const config = JSON.parse(fs.readFileSync('wrangler.jsonc', 'utf8'));
    expect(config.workers_dev).toBe(false);
    expect(config.compatibility_date).toBe('2026-12-12');
    expect(config.durable_objects.bindings).toContainEqual({
      name: 'STATE_STORE',
      class_name: 'StateStore'
    });
    expect(config.migrations).toEqual([
      { tag: 'state-store-v1', new_sqlite_classes: ['StateStore'] }
    ]);
    const ci = fs.readFileSync(
      '.github/workflows/cloudflare-release.yml',
      'utf8'
    );
    expect(ci).toContain('node-version: \'22\'');
    expect(ci.indexOf('pnpm lint')).toBeLessThan(
      ci.indexOf('pnpm exec tsc --noEmit')
    );
    expect(ci.indexOf('pnpm exec tsc --noEmit')).toBeLessThan(
      ci.indexOf('pnpm test')
    );
    expect(ci.indexOf('pnpm test')).toBeLessThan(
      ci.indexOf('pnpm run build:worker')
    );
  });
});
