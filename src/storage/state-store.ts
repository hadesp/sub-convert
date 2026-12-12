import { HTTPException } from 'hono/http-exception';
import { COMPILER_VERSION, templateDigest } from '../core/confuse/public-cache';

interface RecordInfo {
  chunks: number;
  metadata: any;
  expiration?: number;
  encoding?: 'base64';
  contentHash?: string;
}
interface Entry {
  key: string;
  value: string;
  metadata?: any;
  expiration?: number;
  encoding?: 'base64';
}
export interface AtomicNamespace extends KVNamespace {
  poolState: (
    name: string
  ) => Promise<{
    exists: boolean;
    metadata: any;
    source: string | null;
    attempt: string | null;
  }>;
  appendAudit: (target: string, client: string, now: number) => Promise<void>;
  hasHostedFileKey: (key: string) => Promise<boolean>;
  head: (
    key: string
  ) => Promise<{ metadata: any; contentHash?: string } | null>;
  libraryPage: (
    limit: number,
    cursor?: string
  ) => Promise<{
    keys: { name: string; metadata: any }[];
    cursor: string;
    list_complete: boolean;
  }>;
  counter: (action: string, key: string, policy?: string) => Promise<any>;
  setContentVersion: (
    key: string,
    bodyHash: string,
    contentHash: string
  ) => Promise<void>;
  readMany: (
    keys: string[]
  ) => Promise<{ value: string | null; metadata: any; encoding?: string }[]>;
  snapshot: (prefixes: string[], keys: string[]) => Promise<Entry[]>;
  atomicRestore: (entries: Entry[], remove: string[]) => Promise<void>;
  putPreservingCredential: (
    key: string,
    value: string,
    options: any
  ) => Promise<any>;
  updateCredential: (key: string, credential: string) => Promise<void>;
  acquireLease: (name: string, token: string) => Promise<boolean>;
  releaseLease: (name: string, token: string) => Promise<void>;
}
const chunkSize = 16_384;
const infoKey = (key: string) => `record:${key}`;
const chunkKey = (key: string, index: number) => `value:${key}:${index}`;
function encodeBytes(buffer: ArrayBuffer | ArrayBufferView) {
  const bytes =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let text = '';
  for (let i = 0; i < bytes.length; i += 16384)
    text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}
function outputValue(value: string | null, encoding?: string, type?: any) {
  if (value === null) return null;
  const mode = typeof type === 'string' ? type : type?.type;
  if (encoding !== 'base64' && mode !== 'stream' && mode !== 'arrayBuffer')
    return mode === 'json' ? JSON.parse(value) : value;
  const bytes =
    encoding === 'base64'
      ? Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
      : new TextEncoder().encode(value);
  if (mode === 'stream') return new Response(bytes).body;
  if (mode === 'arrayBuffer') return bytes.buffer;
  const text = encoding === 'base64' ? new TextDecoder().decode(bytes) : value;
  return mode === 'json' ? JSON.parse(text) : text;
}

/** One SQLite-backed object provides transactions and a coherent restore epoch. */
export class StateStore {
  private ready: Promise<void>;
  constructor(
    private ctx: DurableObjectState,
    env: { SUB_KV?: KVNamespace }
  ) {
    this.ready = ctx.blockConcurrencyWhile(async () => {
      const sql = ctx.storage.sql;
      if (sql) {
        sql.exec(
          'CREATE TABLE IF NOT EXISTS record_index (key TEXT PRIMARY KEY, metadata TEXT, expiration REAL)'
        );
        sql.exec(
          'CREATE TABLE IF NOT EXISTS library_ids (id TEXT PRIMARY KEY)'
        );
        sql.exec(
          'CREATE TABLE IF NOT EXISTS request_counters (id TEXT PRIMARY KEY, minute_start INTEGER, count INTEGER, total INTEGER, locked_until INTEGER)'
        );
        sql.exec(
          'CREATE TABLE IF NOT EXISTS tv_access (key TEXT PRIMARY KEY, token_hash TEXT NOT NULL, expiration REAL)'
        );
        sql.exec(
          'CREATE INDEX IF NOT EXISTS tv_access_token ON tv_access(token_hash)'
        );
        if (!(await ctx.storage.get('record-index-v1'))) {
          let after: string | undefined;
          do {
            const page = await ctx.storage.list<RecordInfo>({
              prefix: 'record:',
              limit: 100,
              ...(after ? { startAfter: after } : {})
            });
            for (const [key, info] of page)
              this.indexRecord(key.slice(7), info);
            after = page.size === 100 ? [...page.keys()].at(-1) : undefined;
          } while (after);
          await ctx.storage.put('record-index-v1', true);
        }
        if (!(await ctx.storage.get('tv-access-v1'))) {
          let after = 'tvfile:';
          do {
            const rows = [
              ...sql.exec<{
                key: string;
                metadata: string;
                expiration: number | null;
              }>(
                'SELECT key, metadata, expiration FROM record_index WHERE key > ? AND key < ? ORDER BY key LIMIT 100',
                after,
                'tvfile:\uFFFF'
              )
            ];
            for (const row of rows)
              await this.indexTvKey(row.key, {
                chunks: 0,
                metadata: JSON.parse(row.metadata),
                ...(row.expiration ? { expiration: row.expiration } : {})
              });
            after = rows.length === 100 ? rows.at(-1)!.key : '';
          } while (after);
          await ctx.storage.put('tv-access-v1', true);
        }
      }
      if (await ctx.storage.get('initialized')) return;
      let cursor: string | undefined;
      do {
        const page = await env.SUB_KV?.list({ limit: 100, cursor });
        if (!page) break;
        // Old public snapshots may contain GeoSite and never enter the new store.
        const keys = page.keys;
        for (let index = 0; index < keys.length; index += 6) {
          const entries = await Promise.all(
            keys.slice(index, index + 6).map(async (key) => {
              if (key.name.startsWith('tvfile:')) {
                const file = await env.SUB_KV!.getWithMetadata(
                  key.name,
                  'arrayBuffer'
                );
                return file.value === null
                  ? null
                  : {
                      key: key.name,
                      value: encodeBytes(file.value),
                      metadata: file.metadata,
                      expiration: key.expiration,
                      encoding: 'base64' as const
                    };
              }
              const value = await env.SUB_KV!.getWithMetadata(key.name);
              if (key.name.startsWith('sys:public-base:')) {
                // Retain only a verified MRS last-good seed. GeoSite snapshots stay isolated in the legacy backup.
                try {
                  const old = JSON.parse(value.value ?? 'null');
                  if (
                    !old?.ini ||
                    !Array.isArray(old.config?.rules) ||
                    !Array.isArray(old.config?.proxies) ||
                    old.config.proxies.length ||
                    Object.keys(old.config['proxy-providers'] ?? {}).length ||
                    old.config.rules.some((rule: string) =>
                      /(?:^|\()GEOSITE,/i.test(rule)
                    )
                  )
                    return null;
                  const base = { ini: old.ini, config: old.config };
                  const migrated = {
                    ...base,
                    savedAt: Date.now(),
                    hash: await templateDigest(base.ini),
                    contentHash: await templateDigest(JSON.stringify(base)),
                    compiler: COMPILER_VERSION
                  };
                  return {
                    key: key.name.replace(
                      /^sys:public-base:v\d+:/,
                      'sys:public-base:v4:'
                    ),
                    value: JSON.stringify(migrated),
                    metadata: null,
                    expiration: Math.floor(Date.now() / 1000) + 604800
                  };
                } catch {
                  return null;
                }
              }
              return value.value === null
                ? null
                : {
                    key: key.name,
                    value: value.value,
                    metadata: value.metadata,
                    expiration: key.expiration
                  };
            })
          );
          await ctx.storage.transaction(async (tx) => {
            for (const entry of entries) if (entry) await this.write(tx, entry);
          });
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      await ctx.storage.put({ initialized: true, epoch: 1 });
      await ctx.storage.setAlarm(Date.now() + 86_400_000);
    });
  }

  private indexRecord(key: string, info?: RecordInfo, isNew = true) {
    const sql = this.ctx.storage.sql;
    if (!sql) return;
    if (info)
      sql.exec(
        'INSERT INTO record_index VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET metadata=excluded.metadata, expiration=excluded.expiration WHERE record_index.metadata IS NOT excluded.metadata OR record_index.expiration IS NOT excluded.expiration',
        key,
        JSON.stringify(info.metadata ?? null),
        info.expiration ?? null
      );
    else sql.exec('DELETE FROM record_index WHERE key = ?', key);
    const id = /^(?:sub:|subscription:|sys:sub-source:)(.+)$/.exec(key)?.[1];
    if (!id) return;
    if (info && isNew)
      sql.exec('INSERT OR IGNORE INTO library_ids VALUES (?)', id);
    else if (!info)
      sql.exec(
        'DELETE FROM library_ids WHERE id = ? AND NOT EXISTS (SELECT 1 FROM record_index WHERE key IN (?, ?, ?))',
        id,
        `sub:${id}`,
        `subscription:${id}`,
        `sys:sub-source:${id}`
      );
  }

  private async indexTvKey(
    key: string,
    info?: RecordInfo,
    previous?: RecordInfo
  ) {
    if (!this.ctx.storage.sql || !key.startsWith('tvfile:')) return;
    if (
      previous?.metadata?.subKey === info?.metadata?.subKey &&
      previous?.expiration === info?.expiration
    )
      return;
    if (!info?.metadata?.subKey) {
      this.ctx.storage.sql.exec('DELETE FROM tv_access WHERE key = ?', key);
      return;
    }
    const tokenHash = await templateDigest(info.metadata.subKey);
    this.ctx.storage.sql.exec(
      'INSERT INTO tv_access VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET token_hash=excluded.token_hash, expiration=excluded.expiration WHERE tv_access.token_hash IS NOT excluded.token_hash OR tv_access.expiration IS NOT excluded.expiration',
      key,
      tokenHash,
      info.expiration ?? null
    );
  }

  private async read(
    tx: DurableObjectTransaction | DurableObjectStorage,
    key: string
  ) {
    const info = await tx.get<RecordInfo>(infoKey(key));
    if (!info || (info.expiration && info.expiration <= Date.now() / 1000))
      return { value: null, metadata: null };
    let value = '';
    for (let start = 0; start < info.chunks; start += 64) {
      const keys = Array.from(
        { length: Math.min(64, info.chunks - start) },
        (_, i) => chunkKey(key, start + i)
      );
      const chunks = await tx.get<string>(keys);
      for (const part of keys) {
        if (!chunks.has(part)) throw new Error('Incomplete durable record');
        value += chunks.get(part);
      }
    }
    return { value, metadata: info.metadata ?? null, encoding: info.encoding };
  }

  private async remove(
    tx: DurableObjectTransaction | DurableObjectStorage,
    key: string
  ) {
    const info = await tx.get<RecordInfo>(infoKey(key));
    if (!info) return;
    const keys = [
      infoKey(key),
      ...Array.from({ length: info.chunks }, (_, i) => chunkKey(key, i))
    ];
    for (let i = 0; i < keys.length; i += 64)
      await tx.delete(keys.slice(i, i + 64));
    this.indexRecord(key);
    await this.indexTvKey(key, undefined, info);
  }

  private async write(
    tx: DurableObjectTransaction | DurableObjectStorage,
    entry: Entry
  ) {
    const chunks = Math.ceil(entry.value.length / chunkSize);
    const contentHash = await templateDigest(entry.value);
    const previous = await tx.get<RecordInfo>(infoKey(entry.key));
    const info = {
      chunks,
      metadata: entry.metadata ?? null,
      contentHash,
      ...(entry.expiration ? { expiration: entry.expiration } : {}),
      ...(entry.encoding ? { encoding: entry.encoding } : {})
    };
    if (previous && JSON.stringify(previous) === JSON.stringify(info)) return;
    const sameIndex =
      previous &&
      JSON.stringify(previous.metadata) === JSON.stringify(info.metadata) &&
      previous.expiration === info.expiration;
    if (!sameIndex) this.indexRecord(entry.key, info, !previous);
    await this.indexTvKey(entry.key, info, previous);
    if (
      previous?.contentHash === contentHash &&
      previous.chunks === chunks &&
      previous.encoding === entry.encoding
    ) {
      // Refreshing quotas/credentials must not rewrite an unchanged node body.
      if (JSON.stringify(previous) !== JSON.stringify(info))
        await tx.put(infoKey(entry.key), info);
      return;
    }
    if (previous && previous.chunks > chunks) {
      const obsolete = Array.from(
        { length: previous.chunks - chunks },
        (_, i) => chunkKey(entry.key, chunks + i)
      );
      for (let i = 0; i < obsolete.length; i += 64)
        await tx.delete(obsolete.slice(i, i + 64));
    }
    for (let start = 0; start < chunks; start += 64) {
      const batch: Record<string, string> = {};
      for (let i = start; i < Math.min(chunks, start + 64); i++)
        batch[chunkKey(entry.key, i)] = entry.value.slice(
          i * chunkSize,
          (i + 1) * chunkSize
        );
      await tx.put(batch);
    }
    await tx.put(infoKey(entry.key), info);
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const { op, args = {}, epoch } = (await request.json()) as any;
    if (op === 'epoch')
      return Response.json(await this.ctx.storage.get('epoch'));
    try {
      const result = await this.ctx.storage.transaction(async (tx) => {
        const currentEpoch = await tx.get<number>('epoch');
        if (epoch !== currentEpoch)
          throw new HTTPException(409, {
            message: '数据版本已更新，请重试本次操作。'
          });
        if (op === 'get') return this.read(tx, args.key);
        if (op === 'poolState') {
          let info = await tx.get<RecordInfo>(infoKey(`sub:${args.name}`));
          if (
            !info ||
            (info.expiration && info.expiration <= Date.now() / 1000)
          )
            info = await tx.get<RecordInfo>(
              infoKey(`subscription:${args.name}`)
            );
          if (info?.expiration && info.expiration <= Date.now() / 1000)
            info = undefined;
          const source = (await this.read(tx, `sys:sub-source:${args.name}`))
            .value;
          const remote = source && JSON.parse(source).mode === 'remote';
          return {
            exists: !!info,
            metadata: info?.metadata ?? null,
            source,
            attempt: remote
              ? (await this.read(tx, `sys:sub-attempt:${args.name}`)).value
              : null
          };
        }
        if (op === 'tvKey')
          return (
            [
              ...this.ctx.storage.sql.exec(
                'SELECT key FROM tv_access WHERE token_hash = ? AND (expiration IS NULL OR expiration > ?) LIMIT 1',
                args.hash,
                Date.now() / 1000
              )
            ].length > 0
          );
        if (op === 'appendAudit') {
          const seconds = 7 * 86400;
          const now = args.now;
          const current = await this.read(tx, 'sys:audit_logs');
          const entries = (
            current.value ? JSON.parse(current.value) : []
          ).filter(
            (entry: any) =>
              entry.time >= now - seconds * 1000 && entry.time <= now
          );
          if (
            !entries.some(
              (entry: any) =>
                entry.target === args.target &&
                entry.client === args.client &&
                now - entry.time < 1800_000
            )
          ) {
            await this.write(tx, {
              key: 'sys:audit_logs',
              value: JSON.stringify(
                [
                  { target: args.target, client: args.client, time: now },
                  ...entries
                ].slice(0, 50)
              ),
              expiration: Math.floor(now / 1000) + seconds
            });
          }
          return null;
        }
        if (op === 'head') {
          const info = await tx.get<RecordInfo>(infoKey(args.key));
          return !info ||
              (info.expiration && info.expiration <= Date.now() / 1000)
            ? null
            : { metadata: info.metadata, contentHash: info.contentHash };
        }
        if (op === 'libraryPage') {
          const limit = Math.max(1, Math.min(100, Number(args.limit) || 50));
          const cursor = args.cursor || '';
          const rows = [
            ...this.ctx.storage.sql.exec<{
              id: string;
              metadata: string | null;
            }>(
              `SELECT l.id, COALESCE(s.metadata, o.metadata) AS metadata FROM library_ids l
                        LEFT JOIN record_index s ON s.key = 'sub:' || l.id
                        LEFT JOIN record_index o ON o.key = 'subscription:' || l.id
                        WHERE l.id > ? ORDER BY l.id ASC LIMIT ?`,
              cursor,
              limit + 1
            )
          ];
          const page = rows.slice(0, limit);
          return {
            keys: page.map((row) => ({
              name: row.id,
              metadata: row.metadata ? JSON.parse(row.metadata) : null
            })),
            list_complete: rows.length <= limit,
            cursor: rows.length > limit ? page.at(-1)!.id : ''
          };
        }
        if (op === 'counter')
          return this.counter(args.action, args.key, args.policy);
        if (op === 'contentVersion') {
          const info = await tx.get<RecordInfo>(infoKey(args.key));
          const actualHash =
            info?.contentHash ??
            (info
              ? await templateDigest(
                  (await this.read(tx, args.key)).value ?? ''
                )
              : undefined);
          if (info && actualHash === args.bodyHash) {
            if (
              info.contentHash === actualHash &&
              info.metadata?.contentHash === args.contentHash
            )
              return null;
            const next = {
              ...info,
              contentHash: actualHash,
              metadata: { ...info.metadata, contentHash: args.contentHash }
            };
            await tx.put(infoKey(args.key), next);
            this.indexRecord(args.key, next, false);
          }
          return null;
        }
        if (op === 'getMany') {
          if (
            !Array.isArray(args.keys) ||
            args.keys.length > 16 ||
            args.keys.some(
              (key: unknown) =>
                typeof key !== 'string' || !/^(?:sys:|profile:)/.test(key)
            )
          ) {
            throw new HTTPException(400, {
              message: '批量读取仅支持最多 16 项控制配置。'
            });
          }
          const records: {
            value: string | null;
            metadata: any;
            encoding?: string;
          }[] = [];
          for (const key of args.keys) records.push(await this.read(tx, key));
          return records;
        }
        if (op === 'list') {
          if (this.ctx.storage.sql) {
            const limit = Math.max(1, Math.min(1000, args.limit ?? 1000));
            const prefix = args.prefix ?? '';
            const rows = [
              ...this.ctx.storage.sql.exec<{
                key: string;
                metadata: string;
                expiration: number | null;
              }>(
                'SELECT key, metadata, expiration FROM record_index WHERE key >= ? AND key < ? AND key > ? AND (expiration IS NULL OR expiration > ?) ORDER BY key LIMIT ?',
                prefix,
                `${prefix}\uFFFF`,
                args.cursor ?? '',
                Date.now() / 1000,
                limit + 1
              )
            ];
            const page = rows.slice(0, limit);
            return {
              keys: page.map((row) => ({
                name: row.key,
                metadata: JSON.parse(row.metadata),
                ...(row.expiration ? { expiration: row.expiration } : {})
              })),
              list_complete: rows.length <= limit,
              cursor: rows.length > limit ? page.at(-1)!.key : ''
            };
          }
          const entries = await tx.list<RecordInfo>({
            prefix: infoKey(args.prefix ?? '')
          });
          const all = [...entries].filter(
            ([, info]) =>
              !info.expiration || info.expiration > Date.now() / 1000
          );
          const after = args.cursor
            ? all.filter(([key]) => key.slice(7) > args.cursor)
            : all;
          const page = after.slice(0, Math.min(args.limit ?? 1000, 1000));
          return {
            keys: page.map(([key, info]) => ({
              name: key.slice(7),
              metadata: info.metadata,
              ...(info.expiration ? { expiration: info.expiration } : {})
            })),
            list_complete: after.length <= page.length,
            cursor: after.length > page.length ? page.at(-1)![0].slice(7) : ''
          };
        }
        if (op === 'snapshot') {
          const entries: Entry[] = [];
          let bytes = 64;
          for (const [record] of await tx.list<RecordInfo>({
            prefix: 'record:'
          })) {
            const key = record.slice(7);
            if (
              !args.keys.includes(key) &&
              !args.prefixes.some((prefix: string) => key.startsWith(prefix))
            )
              continue;
            const current = await this.read(tx, key);
            if (current.value === null) continue;
            const entry = {
              key,
              value: current.value,
              ...(current.metadata ? { metadata: current.metadata } : {})
            };
            bytes +=
              new TextEncoder().encode(JSON.stringify(entry)).byteLength + 1;
            if (bytes > 8 * 1024 * 1024 || entries.length >= 500)
              throw new HTTPException(413, {
                message: '备份超过支持的大小或条目数。'
              });
            entries.push(entry);
          }
          return entries;
        }
        if (op === 'put') {
          let metadata = args.metadata;
          if (args.preserveCredential) {
            const current = await tx.get<RecordInfo>(infoKey(args.key));
            if (current?.metadata?.subKey)
              metadata = { ...metadata, subKey: current.metadata.subKey };
          }
          await this.write(tx, { ...args, metadata });
          if (args.key.startsWith('sub:') && metadata?.fetchedAt) {
            const attemptKey = `sys:sub-attempt:${args.key.slice(4)}`;
            const attempt = await this.read(tx, attemptKey);
            if (
              attempt.value &&
              Date.parse(JSON.parse(attempt.value).checkedAt) <=
              Date.parse(metadata.fetchedAt)
            )
              await this.remove(tx, attemptKey);
          }
          return metadata ?? null;
        }
        if (op === 'credential') {
          const info = await tx.get<RecordInfo>(infoKey(args.key));
          if (!info)
            throw new HTTPException(404, { message: '节点池不存在。' });
          if (info.metadata?.subKey === args.credential) return null;
          await tx.put(infoKey(args.key), {
            ...info,
            metadata: { ...info.metadata, subKey: args.credential }
          });
          const next = {
            ...info,
            metadata: { ...info.metadata, subKey: args.credential }
          };
          this.indexRecord(args.key, next, false);
          await this.indexTvKey(args.key, next, info);
          return null;
        }
        if (op === 'delete') {
          await this.remove(tx, args.key);
          return null;
        }
        if (op === 'lease') {
          const key = `lease:${args.name}`;
          const current = await tx.get<{ token: string; until: number }>(key);
          if (current && current.until > Date.now()) return false;
          await tx.put(key, { token: args.token, until: Date.now() + 120_000 });
          return true;
        }
        if (op === 'release') {
          const key = `lease:${args.name}`;
          const current = await tx.get<{ token: string }>(key);
          if (current?.token === args.token) await tx.delete(key);
          return null;
        }
        if (op === 'restore') {
          for (const entry of args.entries) await this.write(tx, entry);
          for (const key of args.remove) await this.remove(tx, key);
          for (const key of (await tx.list({ prefix: 'lease:' })).keys())
            await tx.delete(key);
          await tx.put('epoch', currentEpoch! + 1);
          return currentEpoch! + 1;
        }
        throw new HTTPException(400, {
          message: 'Unsupported storage operation'
        });
      });
      return Response.json(result);
    } catch (error) {
      if (error instanceof HTTPException)
        return Response.json(
          { message: error.message },
          { status: error.status }
        );
      throw error;
    }
  }

  private counter(action: string, key: string, policy = 'login') {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    const row: any = [
      ...sql.exec('SELECT * FROM request_counters WHERE id = ?', key)
    ][0];
    if (action === 'clear') {
      if (row)
        sql.exec(
          'UPDATE request_counters SET total = 0, locked_until = 0 WHERE id = ?',
          key
        );
      return { blocked: false, retryAfter: 0 };
    }
    const locked = row?.locked_until > now;
    if (action === 'status' || locked)
      return {
        blocked: locked,
        retryAfter: locked ? Math.ceil((row.locked_until - now) / 1000) : 0
      };
    const old =
      row && (!row.locked_until || row.locked_until > now) ? row : undefined;
    const start =
      old && now - old.minute_start < 60_000 ? old.minute_start : now;
    const count = (old && start === old.minute_start ? old.count : 0) + 1;
    const total = (old?.total ?? 0) + 1;
    const limit = policy === 'tv' ? 10 : policy === 'anonymous' ? 30 : 5;
    const until =
      policy === 'tv' && count > limit
        ? now + 600_000
        : policy === 'login' && total >= 20
          ? now + 900_000
          : 0;
    sql.exec(
      'INSERT INTO request_counters VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET minute_start=excluded.minute_start, count=excluded.count, total=excluded.total, locked_until=excluded.locked_until',
      key,
      start,
      count,
      total,
      until
    );
    return {
      blocked: count > limit || until > now,
      retryAfter: until
        ? Math.ceil((until - now) / 1000)
        : Math.max(1, Math.ceil((start + 60_000 - now) / 1000))
    };
  }

  async alarm() {
    await this.ready;
    await this.ctx.storage.transaction(async (tx) => {
      this.ctx.storage.sql?.exec(
        'DELETE FROM request_counters WHERE minute_start < ? AND locked_until < ?',
        Date.now() - 86400_000,
        Date.now()
      );
      for (const [key, info] of await tx.list<RecordInfo>({
        prefix: 'record:'
      })) {
        if (info.expiration && info.expiration <= Date.now() / 1000)
          await this.remove(tx, key.slice(7));
      }
    });
    await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
  }
}

export function durableNamespace(
  namespace: DurableObjectNamespace
): AtomicNamespace {
  const stub = namespace.get(namespace.idFromName('site-blog-hub-state-v1'));
  let epoch: Promise<number> | undefined;
  const call = async (op: string, args: any = {}) => {
    epoch ??= stub
      .fetch('https://state.internal/', {
        method: 'POST',
        body: JSON.stringify({ op: 'epoch' })
      })
      .then((r) => r.json() as Promise<number>);
    const response = await stub.fetch('https://state.internal/', {
      method: 'POST',
      body: JSON.stringify({ op, args, epoch: await epoch })
    });
    const result: any = await response.json();
    if (!response.ok)
      throw new HTTPException(response.status as 409, {
        message: result.message ?? '存储操作失败。'
      });
    if (op === 'restore') epoch = Promise.resolve(result);
    return result;
  };
  return {
    async get(key: string, type?: any) {
      const { value, encoding } = await call('get', { key });
      return outputValue(value, encoding, type);
    },
    async getWithMetadata(key: string, type?: any) {
      const result = await call('get', { key });
      return {
        value: outputValue(result.value, result.encoding, type),
        metadata: result.metadata
      };
    },
    list(options: any) {
      return call('list', options);
    },
    readMany(keys: string[]) {
      return call('getMany', { keys });
    },
    head(key: string) {
      return call('head', { key });
    },
    poolState(name: string) {
      return call('poolState', { name });
    },
    async appendAudit(target: string, client: string, now: number) {
      await call('appendAudit', { target, client, now });
    },
    async hasHostedFileKey(key: string) {
      return call('tvKey', { hash: await templateDigest(key) });
    },
    libraryPage(limit: number, cursor?: string) {
      return call('libraryPage', { limit, cursor });
    },
    counter(action: string, key: string, policy?: string) {
      return call('counter', { action, key, policy });
    },
    async setContentVersion(
      key: string,
      bodyHash: string,
      contentHash: string
    ) {
      await call('contentVersion', { key, bodyHash, contentHash });
    },
    async put(key: string, value: any, options: any = {}) {
      const binary = typeof value !== 'string';
      const content = binary
        ? encodeBytes(
            value instanceof ReadableStream
              ? await new Response(value).arrayBuffer()
              : value
          )
        : value;
      await call('put', {
        key,
        value: content,
        ...(binary ? { encoding: 'base64' } : {}),
        metadata: options.metadata,
        expiration:
          options.expiration ??
          (options.expirationTtl
            ? Math.floor(Date.now() / 1000) + options.expirationTtl
            : undefined)
      });
    },
    async delete(key: string) {
      await call('delete', { key });
    },
    async atomicRestore(entries: Entry[], remove: string[]) {
      await call('restore', { entries, remove });
    },
    snapshot(prefixes: string[], keys: string[]) {
      return call('snapshot', { prefixes, keys });
    },
    putPreservingCredential(key: string, value: string, options: any) {
      return call('put', {
        key,
        value,
        metadata: options.metadata,
        preserveCredential: true
      });
    },
    async updateCredential(key: string, credential: string) {
      await call('credential', { key, credential });
    },
    acquireLease(name: string, token: string) {
      return call('lease', { name, token });
    },
    async releaseLease(name: string, token: string) {
      await call('release', { name, token });
    }
  } as unknown as AtomicNamespace;
}

/** Small control records share a transactional RPC; large node bodies keep their own budget. */
export async function readControlValues(
  kv: KVNamespace,
  keys: string[]
): Promise<(string | null)[]> {
  const atomic = kv as Partial<AtomicNamespace>;
  if (!atomic.readMany) return Promise.all(keys.map((key) => kv.get(key)));
  const values: (string | null)[] = [];
  for (let start = 0; start < keys.length; start += 16) {
    values.push(
      ...(await atomic.readMany(keys.slice(start, start + 16))).map(
        (record) => record.value
      )
    );
  }
  return values;
}
