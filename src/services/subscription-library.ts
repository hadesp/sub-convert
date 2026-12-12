import type { AtomicNamespace } from '../storage/state-store';
import type { SubscriptionMetadata } from './hosted-subscriptions';
import { HTTPException } from 'hono/http-exception';
import { templateDigest } from '../core/confuse/public-cache';
import {
  matchesKey,
  randomSubscriptionKey,
  validatePassword
} from '../shared/kvAuth';
import { sourceUrl } from '../shared/sourceUrl';
import { summarizeUserinfo } from '../shared/subscriptionUserinfo';
import { subscriptionHead } from '../storage/metadata';
import {
  fetchSubscription,
  readStoredSubscription,
  saveHostedSubscription,
  subscriptionName,
  UpstreamSubscriptionError
} from './hosted-subscriptions';

export const libraryPrefix = 'sys:sub-source:';
export const statusMapKey = 'sys:sub_status_map';
const attemptPrefix = 'sys:sub-attempt:';
const syncKeyPrefix = 'sys:sub-sync:';
export type LibrarySource =
    | { mode: 'manual' }
    | {
      mode: 'remote';
      url: string;
      autoRefresh: boolean;
      intervalSeconds: number;
      localOnly?: boolean;
    };
export interface FetchAttempt {
  checkedAt: string;
  source: string;
  state: 'FAILED' | 'LOCAL_REQUIRED';
  httpStatus: number | null;
  reason: string;
}
export interface StatusMap {
  profiles?: Record<string, unknown>;
  cursor?: string;
}
export const readStatusMap = async (kv: KVNamespace) =>
  (await kv.get<StatusMap>(statusMapKey, 'json')) ?? {};

export class PoolRefreshError extends HTTPException {
  constructor(
    public readonly attempt: FetchAttempt,
    cause: unknown
  ) {
    super(cause instanceof HTTPException ? cause.status : 502, {
      message: attempt.reason,
      cause
    });
  }
}

export function parseLibrarySource(
  input: Record<string, unknown>
): LibrarySource {
  if (input.mode === 'manual') return { mode: 'manual' };
  const {
    url,
    mode,
    intervalSeconds = 21600,
    autoRefresh = false,
    localOnly = false
  } = input;
  if (
    mode !== 'remote' ||
    typeof url !== 'string' ||
    url.length > 16_384 ||
    /AGE-SECRET-KEY-1/i.test(url) ||
    !Number.isSafeInteger(intervalSeconds) ||
    Number(intervalSeconds) < 3600 ||
    typeof autoRefresh !== 'boolean' ||
    typeof localOnly !== 'boolean'
  ) {
    throw new HTTPException(400, {
      message: '请填写公网远程地址，持续抓取间隔至少 3600 秒。'
    });
  }
  return {
    mode,
    url: sourceUrl(url.trim()).href,
    intervalSeconds: Number(intervalSeconds),
    autoRefresh,
    ...(localOnly ? { localOnly } : {})
  };
}

export async function librarySource(
  kv: KVNamespace,
  name: string
): Promise<LibrarySource> {
  return (
    (await kv.get<LibrarySource>(libraryPrefix + name, 'json')) ?? {
      mode: 'manual'
    }
  );
}

export async function readFetchAttempt(
  kv: KVNamespace,
  name: string,
  source: LibrarySource,
  knownMetadata?: SubscriptionMetadata | null
) {
  if (source.mode !== 'remote') return null;
  const value = await kv.get<FetchAttempt>(attemptPrefix + name, 'json');
  if (!value || value.source !== (await templateDigest(source.url)))
    return null;
  const metadata =
    knownMetadata === undefined
      ? (await subscriptionHead(kv, name)).metadata
      : knownMetadata;
  return latestFailure(metadata, value);
}

export async function readLibraryState(kv: KVNamespace, name: string) {
  const atomic = kv as Partial<AtomicNamespace>;
  let exists: boolean;
  let metadata: SubscriptionMetadata | null;
  let source: LibrarySource;
  let attempt: FetchAttempt | null;
  if (atomic.poolState) {
    const state = await atomic.poolState(name);
    exists = state.exists;
    metadata = state.metadata;
    source = state.source ? JSON.parse(state.source) : { mode: 'manual' };
    attempt = state.attempt ? JSON.parse(state.attempt) : null;
  } else {
    const [head, sourceValue] = await Promise.all([
      subscriptionHead(kv, name),
      librarySource(kv, name)
    ]);
    exists = head.exists;
    metadata = head.metadata ?? null;
    source = sourceValue;
    attempt =
      source.mode === 'remote'
        ? await kv.get<FetchAttempt>(attemptPrefix + name, 'json')
        : null;
  }
  if (
    source.mode !== 'remote' ||
    !attempt ||
    attempt.source !== (await templateDigest(source.url))
  )
    attempt = null;
  return {
    exists,
    metadata,
    source,
    attempt: latestFailure(metadata, attempt)
  };
}

export function latestFailure(
  metadata: SubscriptionMetadata | null | undefined,
  attempt: FetchAttempt | null | undefined
) {
  const success =
    Date.parse(metadata?.fetchedAt ?? metadata?.updatedAt ?? '') || 0;
  return attempt && Date.parse(attempt.checkedAt) > success ? attempt : null;
}

export function libraryMetrics(
  metadata?: SubscriptionMetadata | null,
  attempt?: FetchAttempt | null,
  now = Date.now()
) {
  const fetchedAt = metadata?.fetchedAt ?? metadata?.updatedAt ?? null;
  const failed = latestFailure(metadata, attempt);
  return {
    ...summarizeUserinfo(metadata?.userinfo, metadata?.remaining, now),
    nodes: metadata?.nodes ?? null,
    fetchedBy: metadata?.fetchedBy ?? null,
    fetchedAt,
    lastAttemptAt: failed?.checkedAt ?? fetchedAt,
    fetchState: failed?.state ?? (fetchedAt ? 'SUCCESS' : 'PENDING'),
    httpStatus: failed
      ? failed.httpStatus
      : metadata?.fetchedBy === 'worker'
        ? 200
        : null,
    fetchReason: failed?.reason ?? null
  };
}

export async function refreshLibraryItem(
  kv: KVNamespace,
  name: string,
  source: LibrarySource,
  redirectLimit = 1,
  subKey?: unknown
) {
  if (source.mode !== 'remote')
    throw new HTTPException(400, {
      message: '手动节点池可粘贴或上报新的节点内容。'
    });
  if (source.localOnly) {
    throw new HTTPException(409, {
      message: '该节点池仅本地同步，请粘贴或从本地上报。'
    });
  }
  const atomic = kv as Partial<AtomicNamespace>;
  const token = crypto.randomUUID();
  if (
    atomic.acquireLease &&
    !(await atomic.acquireLease(`pool:${name}`, token))
  )
    throw new HTTPException(409, { message: '该节点池正在抓取，请稍后重试。' });
  try {
    const { body, userinfo } = await fetchSubscription(
      source.url,
      10_000,
      redirectLimit
    );
    return await saveHostedSubscription(
      kv,
      name,
      body,
      userinfo,
      subKey,
      'worker'
    );
  } catch (error) {
    const httpStatus =
      error instanceof UpstreamSubscriptionError ? error.httpStatus : null;
    const checkedAt = new Date().toISOString();
    const local = httpStatus === 403;
    const reason = local
      ? '上游返回 403，自动抓取暂缓 24 小时；可手动重试或本地同步。'
      : error instanceof HTTPException
        ? error.message
        : '抓取失败。';
    const attempt: FetchAttempt = {
      checkedAt,
      source: await templateDigest(source.url),
      state: local ? 'LOCAL_REQUIRED' : 'FAILED',
      httpStatus,
      reason
    };
    await kv.put(attemptPrefix + name, JSON.stringify(attempt));
    throw new PoolRefreshError(attempt, error);
  } finally {
    await atomic.releaseLease?.(`pool:${name}`, token).catch(() => {});
  }
}

export async function createSyncKey(kv: KVNamespace, name: string) {
  const token = randomSubscriptionKey();
  await kv.put(syncKeyPrefix + name, await templateDigest(token));
  return token;
}

export async function verifySyncKey(
  kv: KVNamespace,
  name: string,
  token: string
) {
  return (
    /^[\w-]{32}$/.test(token) &&
    matchesKey(
      await templateDigest(token),
      (await kv.get(syncKeyPrefix + name)) ?? undefined
    )
  );
}

export async function deleteLibrarySettings(kv: KVNamespace, name: string) {
  await Promise.all(
    [libraryPrefix, attemptPrefix, syncKeyPrefix].map((prefix) =>
      kv.delete(prefix + name)
    )
  );
}

export async function saveLibraryItem(
  kv: KVNamespace,
  name: string,
  input: Record<string, unknown>
) {
  subscriptionName(name);
  const source = parseLibrarySource(input);
  const oldSource = await librarySource(kv, name);
  const previous = await readStoredSubscription(kv, name);
  const willFetch =
    source.mode === 'remote' &&
    !source.localOnly &&
    typeof input.content !== 'string' &&
    (previous.value === null ||
        oldSource.mode !== 'remote' ||
        oldSource.url !== source.url ||
        input.fetchNow === true);
  let metadata = previous.metadata;
  if (source.mode === 'manual') {
    if (typeof input.content !== 'string' || !input.content.trim())
      throw new HTTPException(400, { message: '请填写节点内容。' });
    metadata = await saveHostedSubscription(
      kv,
      name,
      input.content,
      typeof input.userinfo === 'string' ? input.userinfo : undefined,
      input.subKey
    );
  } else if (typeof input.content === 'string' && input.content.trim()) {
    metadata = await saveHostedSubscription(
      kv,
      name,
      input.content,
      typeof input.userinfo === 'string' ? input.userinfo : undefined,
      input.subKey,
      'local'
    );
  } else if (input.subKey && !willFetch) {
    if (previous.value === null || !previous.metadata)
      throw new HTTPException(400, {
        message: '请先固化节点，再设置订阅专属密码。'
      });
    const subKey = validatePassword(input.subKey);
    if (/AGE-SECRET-KEY-1/i.test(subKey))
      throw new HTTPException(400, { message: '请勿上传 Age 私钥。' });
    metadata = { ...previous.metadata, subKey };
    const atomic = kv as Partial<AtomicNamespace>;
    if (atomic.updateCredential)
      await atomic.updateCredential(`sub:${name}`, subKey);
    else await kv.put(`sub:${name}`, previous.value, { metadata });
  }
  if (JSON.stringify(oldSource) !== JSON.stringify(source))
    await kv.put(libraryPrefix + name, JSON.stringify(source));
  if (willFetch) {
    try {
      metadata = await refreshLibraryItem(kv, name, source, 1, input.subKey);
    } catch (error) {
      if (
        !(error instanceof PoolRefreshError) ||
        error.attempt.state !== 'LOCAL_REQUIRED'
      )
        throw error;
    }
  }
  return {
    name,
    ...source,
    nodes: metadata?.nodes ?? null,
    updatedAt: metadata?.updatedAt ?? null,
    subKey: metadata?.subKey ?? null
  };
}
