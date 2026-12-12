import { HTTPException } from 'hono/http-exception';
import { randomSubscriptionKey, validatePassword } from '../shared/kvAuth';
import { sourceUrl } from '../shared/sourceUrl';
import { readControlValues } from '../storage/state-store';
import {
  authHeaderName,
  isIndependentKey,
  optionalRecipient
} from './desk-security';
import { subscriptionName } from './hosted-subscriptions';

export const profilePrefix = 'profile:';
export const keyPrefix = 'sys:profile-key:';
export const statusPrefix = 'sub-status:';
export const slotStatusKey = (profileId: string, slotId: string) =>
  `sys:sub-slot-status:${profileId}:${slotId}`;

interface Slot {
  id: string;
  name: string;
  enabled: boolean;
}
export type ProfileSlot = Slot &
    (
        | { mode: 'auto'; url: string; interval: number }
        | {
        mode: 'once';
        storedName: string;
        interval?: number;
        previousTokenDigest?: string;
      }
  );
export interface SubscriptionProfile {
  id: string;
  name: string;
  enabled: boolean;
  headerAuthOnly: boolean;
  headerAuthEnabled?: boolean;
  authHeaderName?: string;
  allowQueryAuth?: boolean;
  uaAuthEnabled?: boolean;
  uaSecret?: string;
  sanitizeNodes?: boolean;
  ageMode?: 'off' | 'top' | 'providers' | 'both';
  agePublicKey?: string;
  slots: ProfileSlot[];
  options: Record<string, string>;
}

const bad = (message: string) => new HTTPException(400, { message });
export const isProfileId = (id: string) => /^[\w-]{1,32}$/.test(id);
const booleans = new Set(['emoji', 'udp', 'sort', 'scv']);
const filters = new Set(['include', 'exclude']);

export function profileOption(key: string, value: unknown): string | undefined {
  if (key === 'target') {
    if (value === 'clash' || value === 'clashr') return value;
    throw bad('订阅档案支持 Clash 和 ClashR。');
  }
  if (booleans.has(key)) {
    if (typeof value === 'boolean' || value === 'true' || value === 'false')
      return String(value);
    throw bad('转换开关必须为 true 或 false。');
  }
  if (filters.has(key)) {
    if (typeof value === 'string' && value.length <= 2048) return value;
    throw bad('过滤参数最长 2048 个字符。');
  }
  return undefined;
}

function displayName(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 80 ||
    // eslint-disable-next-line no-control-regex -- Display names must reject ASCII control bytes.
    /[\x00-\x1F\x7F]/.test(value)
  ) {
    throw bad('档案及槽位名称需为 1～80 个字符。');
  }
  return value.trim();
}

export function parseProfile(
  id: string,
  input: Record<string, unknown>,
  restore = false
): SubscriptionProfile {
  if (/AGE-SECRET-KEY-1/i.test(JSON.stringify(input)))
    throw bad('档案只能保存 Age 公钥。');
  const { name, slots, options, enabled = true, headerAuthOnly = true } = input;
  if (
    !Array.isArray(slots) ||
    slots.length > 32 ||
    typeof enabled !== 'boolean' ||
    typeof headerAuthOnly !== 'boolean'
  ) {
    throw bad('档案开关无效，或槽位超过 32 个。');
  }
  const ids = new Set<string>();
  const validated: ProfileSlot[] = slots.map((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw bad('槽位格式无效。');
    const entry = value as Record<string, unknown>;
    const id = entry.id ?? crypto.randomUUID().replaceAll('-', '');
    const enabled = entry.enabled ?? true;
    if (
      typeof id !== 'string' ||
      !isProfileId(id) ||
      ids.has(id) ||
      typeof enabled !== 'boolean'
    )
      throw bad('槽位编号或开关无效。');
    ids.add(id);
    const slot = { id, enabled, name: displayName(entry.name) };
    if (entry.mode === 'once') {
      const storedName = subscriptionName(
        typeof entry.storedName === 'string'
          ? entry.storedName.trim()
          : undefined
      );
      const interval =
        restore &&
        typeof entry.interval === 'number' &&
        Number.isSafeInteger(entry.interval) &&
        entry.interval > 0
          ? entry.interval
          : undefined;
      const previousTokenDigest =
        restore &&
        typeof entry.previousTokenDigest === 'string' &&
        /^[a-f0-9]{64}$/.test(entry.previousTokenDigest)
          ? entry.previousTokenDigest
          : undefined;
      return {
        ...slot,
        mode: 'once',
        storedName,
        interval,
        previousTokenDigest
      };
    }
    if (
      restore &&
      entry.mode === 'auto' &&
      typeof entry.url === 'string' &&
      entry.url.length <= 16_384 &&
      typeof entry.interval === 'number' &&
      Number.isSafeInteger(entry.interval) &&
      entry.interval > 0
    ) {
      return {
        ...slot,
        mode: 'auto',
        url: sourceUrl(entry.url.trim()).href,
        interval: entry.interval
      };
    }
    throw bad('请先将旧槽位迁移到订阅库，再保存档案。');
  });
  const defaults: Record<string, string> = { target: 'clash' };
  if (options !== undefined) {
    if (!options || typeof options !== 'object' || Array.isArray(options))
      throw bad('转换参数必须为 JSON 对象。');
    for (const [key, value] of Object.entries(options)) {
      const option = profileOption(key, value);
      if (option !== undefined) defaults[key] = option;
    }
  }
  const {
    headerAuthEnabled = true,
    allowQueryAuth = !headerAuthOnly,
    uaAuthEnabled = false,
    sanitizeNodes = true,
    ageMode = 'off'
  } = input;
  if (
    ![headerAuthEnabled, allowQueryAuth, uaAuthEnabled, sanitizeNodes].every(
      (value) => typeof value === 'boolean'
    ) ||
    (ageMode !== 'off' &&
        ageMode !== 'top' &&
        ageMode !== 'providers' &&
        ageMode !== 'both')
  )
    throw bad('档案设置格式无效。');
  if (!headerAuthEnabled && !allowQueryAuth && !uaAuthEnabled)
    throw bad('至少启用一种访问门禁。');
  const uaSecret =
    input.uaSecret ||
    (uaAuthEnabled ? `clash.meta/nikki-${randomSubscriptionKey()}` : '');
  if (
    uaSecret &&
    (typeof uaSecret !== 'string' ||
        !/^[\x21-\x7E]{8,128}$/.test(uaSecret) ||
        /AGE-SECRET-KEY-1/i.test(uaSecret))
  )
    throw bad('User-Agent 暗号格式无效。');
  return {
    id,
    name: displayName(name),
    slots: validated,
    options: defaults,
    enabled,
    headerAuthOnly: !allowQueryAuth,
    headerAuthEnabled: headerAuthEnabled as boolean,
    authHeaderName: authHeaderName(input.authHeaderName ?? 'X-Key'),
    allowQueryAuth: allowQueryAuth as boolean,
    uaAuthEnabled: uaAuthEnabled as boolean,
    uaSecret: String(uaSecret),
    sanitizeNodes: sanitizeNodes as boolean,
    ageMode,
    agePublicKey: optionalRecipient(input.agePublicKey, ageMode !== 'off')
  };
}

export function readProfile(kv: KVNamespace, id: string) {
  return isProfileId(id)
    ? kv.get<SubscriptionProfile>(profilePrefix + id, 'json')
    : Promise.resolve(null);
}

export function readProfileKey(kv: KVNamespace, id: string) {
  return isProfileId(id) ? kv.get(keyPrefix + id) : Promise.resolve(null);
}

export async function readProfileWithKey(
  kv: KVNamespace,
  id: string
): Promise<[SubscriptionProfile | null, string | null]> {
  if (!isProfileId(id)) return [null, null];
  const [value, key] = await readControlValues(kv, [
    profilePrefix + id,
    keyPrefix + id
  ]);
  return [value === null ? null : JSON.parse(value), key];
}

export async function listProfiles(
  kv: KVNamespace
): Promise<SubscriptionProfile[]> {
  const profiles: SubscriptionProfile[] = [];
  let cursor: string | undefined;
  do {
    const page: KVNamespaceListResult<unknown> = await kv.list({
      prefix: profilePrefix,
      cursor,
      limit: 50
    });
    const loaded = (
      await readControlValues(
        kv,
        page.keys.map((key) => key.name)
      )
    ).map((value) =>
      value === null ? null : (JSON.parse(value) as SubscriptionProfile)
    );
    profiles.push(...loaded.filter((profile) => profile !== null));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return profiles.sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  );
}

export function independentKey(
  key: string | null | undefined,
  masterKey?: string,
  fallback?: string
): key is string {
  return isIndependentKey(key, masterKey, fallback);
}

export async function saveProfile(
  kv: KVNamespace,
  input: Record<string, unknown>,
  id?: string,
  masterKey?: string,
  fallback?: string
) {
  const profileId = id ?? input.id;
  if (typeof profileId !== 'string' || !isProfileId(profileId))
    throw bad('档案 ID 需为 1～32 个字母、数字、下划线或连字符。');
  const previous = await readProfile(kv, profileId);
  if (!id && previous)
    throw new HTTPException(409, { message: '此档案 ID 已存在。' });
  if (id && !previous)
    throw new HTTPException(404, { message: '订阅档案不存在。' });
  const profile = parseProfile(profileId, input);
  for (const slot of profile.slots) {
    const old = previous?.slots.find((entry) => entry.id === slot.id);
    if (
      slot.mode === 'once' &&
      old?.mode === 'once' &&
      old.storedName === slot.storedName
    ) {
      slot.previousTokenDigest = old.previousTokenDigest;
      slot.interval = old.interval;
    }
  }
  if (
    profile.uaSecret &&
    !isIndependentKey(profile.uaSecret, masterKey, fallback)
  )
    throw bad('请使用独立的 User-Agent 暗号。');
  const custom =
    input.profileKey === undefined
      ? undefined
      : validatePassword(input.profileKey, 8);
  if (custom !== undefined && !independentKey(custom, masterKey, fallback))
    throw bad('档案密钥需为独立的可见 ASCII 字符，且不能使用管理密码。');
  const previousKey = id ? await readProfileKey(kv, profileId) : null;
  const profileKey = custom ?? previousKey ?? randomSubscriptionKey();
  // A settings-only edit never writes the key, so it cannot undo an overlapping rotation.
  if (profileKey !== previousKey)
    await kv.put(keyPrefix + profileId, profileKey);
  await kv.put(profilePrefix + profileId, JSON.stringify(profile));
  return { ...profile, profileKey };
}

export async function resetProfileKey(
  kv: KVNamespace,
  id: string
): Promise<string> {
  if (!(await readProfile(kv, id)))
    throw new HTTPException(404, { message: '订阅档案不存在。' });
  const key = randomSubscriptionKey();
  await kv.put(keyPrefix + id, key);
  return key;
}

export async function deleteProfile(
  kv: KVNamespace,
  id: string
): Promise<void> {
  if (!isProfileId(id)) return;
  const profile = await readProfile(kv, id);
  await kv.delete(profilePrefix + id);
  const keys = [
    keyPrefix + id,
    statusPrefix + id,
    ...(profile?.slots.map((slot) => slotStatusKey(id, slot.id)) ?? [])
  ];
  await Promise.all(keys.map((key) => kv.delete(key)));
}
