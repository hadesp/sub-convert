import type { AtomicNamespace } from '../storage/state-store';
import type { SubscriptionMetadata } from './hosted-subscriptions';
import { HTTPException } from 'hono/http-exception';
import {
  parseUserinfo,
  remainingFromNodeNames,
  summarizeUserinfo
} from '../shared/subscriptionUserinfo';
import {
  convertAuthKey,
  isIndependentKey,
  parseConvertAuth
} from './desk-security';
import {
  compileLocalIni,
  customIniKey,
  customRulesKey,
  parsePatch
} from './desk-templates';
import { subscriptionDetails, subscriptionName } from './hosted-subscriptions';
import { providerNodes, usableProviderNodeCount } from './provider-nodes';
import { validateAlertConfig } from './subscription-alerts';
import { libraryPrefix, parseLibrarySource } from './subscription-library';
import {
  isProfileId,
  keyPrefix,
  parseProfile,
  profilePrefix
} from './subscription-profiles';
import { inspectionConfigKey, parseInspection } from './subscription-status';

const systemKeys = new Set([
  convertAuthKey,
  customIniKey,
  customRulesKey,
  'sys:alert_config',
  inspectionConfigKey
]);
const prefixes = [
  'sub:',
  'subscription:',
  profilePrefix,
  keyPrefix,
  libraryPrefix,
  'sys:sub-sync:'
];
const utf8 = new TextEncoder();
const limit = 8 * 1024 * 1024;
interface RecordEntry {
  key: string;
  value: string;
  metadata?: SubscriptionMetadata;
}

async function allKeys(kv: KVNamespace, prefix: string) {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page: KVNamespaceListResult<unknown> = await kv.list({
      prefix,
      cursor,
      limit: 100
    });
    keys.push(...page.keys.map((item) => item.name));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return keys;
}
const invalid = () =>
  new HTTPException(400, { message: '备份不完整或格式无效。' });
const sizeError = () => new HTTPException(413, { message: '备份超过 8 MiB。' });

export async function createBackup(kv: KVNamespace) {
  const atomic = kv as Partial<AtomicNamespace>;
  if (atomic.snapshot) {
    const entries = await atomic.snapshot(prefixes, [...systemKeys]);
    const present = new Set(entries.map((entry) => entry.key));
    if (
      entries.some(
        ({ key }) =>
          (key.startsWith(profilePrefix) &&
              !present.has(keyPrefix + key.slice(profilePrefix.length))) ||
              (key.startsWith(keyPrefix) &&
                  !present.has(profilePrefix + key.slice(keyPrefix.length)))
      )
    )
      throw invalid();
    return JSON.stringify({ format: 'site-blog-hub-v1', entries });
  }
  const groups = await Promise.all(
    prefixes.map((prefix) => allKeys(kv, prefix))
  );
  const keys = [...groups.flat(), ...systemKeys];
  const entries: RecordEntry[] = [];
  let bytes = 64;
  for (const key of keys) {
    const { value, metadata } =
      await kv.getWithMetadata<SubscriptionMetadata>(key);
    if (value === null) continue;
    const entry = { key, value, ...(metadata ? { metadata } : {}) };
    bytes += utf8.encode(JSON.stringify(entry)).length + 1;
    if (bytes > limit) throw sizeError();
    entries.push(entry);
    if (entries.length > 500) throw sizeError();
  }
  const present = new Set(entries.map((entry) => entry.key));
  if (
    entries.some(
      ({ key }) =>
        (key.startsWith(profilePrefix) &&
            !present.has(keyPrefix + key.slice(profilePrefix.length))) ||
            (key.startsWith(keyPrefix) &&
                !present.has(profilePrefix + key.slice(keyPrefix.length)))
    )
  )
    throw invalid();
  return JSON.stringify({ format: 'site-blog-hub-v1', entries });
}

function parseEntry(
  raw: unknown,
  master?: string,
  fallback?: string
): RecordEntry {
  if (!raw || typeof raw !== 'object') throw invalid();
  const { key, value, metadata } = raw as Record<string, unknown>;
  if (typeof key !== 'string' || typeof value !== 'string') throw invalid();
  const prefix = prefixes.find((prefix) => key.startsWith(prefix));
  if ((!prefix && !systemKeys.has(key)) || /AGE-SECRET-KEY-1/i.test(value))
    throw invalid();
  const id = prefix ? key.slice(prefix.length) : '';
  if (prefix === 'sys:sub-sync:') {
    subscriptionName(id);
    if (!/^[a-f0-9]{64}$/.test(value)) throw invalid();
    return { key, value };
  }
  if (prefix === 'sub:' || prefix === 'subscription:') {
    subscriptionName(id);
    const details = subscriptionDetails(value);
    if (metadata && typeof metadata === 'object') {
      const old = metadata as Partial<SubscriptionMetadata>;
      const nodes = providerNodes(value);
      const fields = {
        ...parseUserinfo(details.userinfo),
        ...parseUserinfo(
          typeof old.userinfo === 'string' ? old.userinfo : undefined
        )
      };
      const userinfo =
        Object.entries(fields)
          .map(([name, amount]) => `${name}=${amount}`)
          .join('; ') || undefined;
      const remaining = remainingFromNodeNames(
        nodes.map((node) => String(node.name))
      );
      const date = (time?: string) =>
        typeof time === 'string' && Number.isFinite(Date.parse(time))
          ? new Date(time).toISOString()
          : undefined;
      const updatedAt = date(old.updatedAt) ?? new Date().toISOString();
      const safe = {
        contentType: details.contentType,
        bytes: utf8.encode(value).length,
        nodes: usableProviderNodeCount(nodes),
        updatedAt,
        fetchedAt: date(old.fetchedAt) ?? updatedAt,
        userinfo,
        remaining,
        metrics: summarizeUserinfo(userinfo, remaining),
        fetchedBy:
          old.fetchedBy === 'local' || old.fetchedBy === 'worker'
            ? old.fetchedBy
            : ('manual' as const),
        ...(typeof old.subKey === 'string' &&
            isIndependentKey(old.subKey, master, fallback)
          ? { subKey: old.subKey }
          : {})
      };
      if (utf8.encode(JSON.stringify(safe)).length >= 1024) throw invalid();
      return { key, value, metadata: safe };
    }
    return {
      key,
      value,
      metadata: {
        ...details,
        bytes: utf8.encode(value).length,
        updatedAt: new Date().toISOString()
      }
    };
  }
  if (prefix === keyPrefix) {
    if (!isProfileId(id) || !isIndependentKey(value, master, fallback))
      throw invalid();
    return { key, value };
  }
  try {
    const json = JSON.parse(value);
    if (prefix === profilePrefix) {
      if (!isProfileId(id)) throw invalid();
      const profile = parseProfile(id, json, true);
      if (
        profile.uaSecret &&
        !isIndependentKey(profile.uaSecret, master, fallback)
      )
        throw invalid();
      return { key, value: JSON.stringify(profile) };
    }
    if (prefix === libraryPrefix) {
      subscriptionName(id);
      return { key, value: JSON.stringify(parseLibrarySource(json)) };
    }
    if (key === customRulesKey)
      return { key, value: JSON.stringify(parsePatch(json)) };
    if (key === customIniKey) {
      if (
        !json ||
        typeof json.enabled !== 'boolean' ||
        typeof json.ini !== 'string'
      )
        throw invalid();
      if (json.ini || json.enabled) compileLocalIni(json.ini);
    }
    if (key === convertAuthKey)
      return {
        key,
        value: JSON.stringify(
          parseConvertAuth(json, undefined, master, fallback)
        )
      };
    if (key === 'sys:alert_config')
      return { key, value: JSON.stringify(validateAlertConfig(json)) };
    if (key === inspectionConfigKey)
      return { key, value: JSON.stringify(parseInspection(json)) };
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    throw invalid();
  }
  return { key, value };
}

export async function restoreBackup(
  kv: KVNamespace,
  body: string,
  master?: string,
  fallback?: string
) {
  if (utf8.encode(body).length > limit) throw sizeError();
  let payload: { mode?: string; format: string; entries: unknown[] };
  try {
    payload = JSON.parse(body);
  } catch {
    throw invalid();
  }
  if (
    payload?.format !== 'site-blog-hub-v1' ||
    !['merge', 'replace'].includes(payload.mode ?? 'merge') ||
    !Array.isArray(payload.entries) ||
    payload.entries.length > 500
  )
    throw invalid();
  const entries = new Map<string, RecordEntry>();
  for (const raw of payload.entries) {
    const entry = parseEntry(raw, master, fallback);
    if (entries.has(entry.key)) throw invalid();
    entries.set(entry.key, entry);
  }
  for (const { key } of entries.values()) {
    if (
      (key.startsWith(profilePrefix) &&
          !entries.has(keyPrefix + key.slice(profilePrefix.length))) ||
          (key.startsWith(keyPrefix) &&
              !entries.has(profilePrefix + key.slice(keyPrefix.length)))
    )
      throw invalid();
  }
  const oldKeys =
    payload.mode === 'replace'
      ? (await Promise.all(prefixes.map((prefix) => allKeys(kv, prefix))))
          .flat()
          .concat([...systemKeys])
      : [];
  const derivedPrefixes = [
    'sys:sub-slot-status:',
    'sub-status:',
    'sys:sub-inspection-run:',
    'sys:sub-attempt:',
    'sys:public-base:'
  ];
  const derivedKeys = (
    await Promise.all(derivedPrefixes.map((prefix) => allKeys(kv, prefix)))
  ).flat();
  // Reject dangling pool references before any data becomes visible.
  for (const entry of entries.values())
    if (entry.key.startsWith(profilePrefix)) {
      const profile = JSON.parse(entry.value);
      for (const slot of profile.slots)
        if (slot.mode === 'once') {
          const key = `sub:${slot.storedName}`;
          const legacy = `subscription:${slot.storedName}`;
          if (
            !entries.has(key) &&
            !entries.has(legacy) &&
            (payload.mode === 'replace' ||
                ((await kv.get(key)) === null && (await kv.get(legacy)) === null))
          )
            throw invalid();
        }
    }
  const atomic = kv as Partial<AtomicNamespace>;
  if (atomic.atomicRestore) {
    await atomic.atomicRestore(
      [...entries.values()],
      [...new Set([...oldKeys, ...derivedKeys])].filter(
        (key) => !entries.has(key)
      )
    );
    return { restored: entries.size };
  }
  throw new HTTPException(503, {
    message: '当前存储不支持事务恢复，请先启用云端状态存储。'
  });
}
