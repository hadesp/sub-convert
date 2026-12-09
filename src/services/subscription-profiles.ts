import { HTTPException } from 'hono/http-exception';
import type { SubscriptionSource } from '../core/parser/subscription';
import { matchesKey, randomSubscriptionKey, validatePassword } from '../shared/kvAuth';
import { sourceUrl } from '../shared/sourceUrl';
import { subscriptionName, type SubscriptionMetadata } from './hosted-subscriptions';

const prefix = 'profile:';
const keyPrefix = 'sys:profile-key:';
export const statusPrefix = 'sub-status:';

interface Slot {
    id: string;
    name: string;
    enabled: boolean;
}
export type ProfileSlot = Slot & ({ mode: 'auto'; url: string; interval: number } | { mode: 'once'; storedName: string });
export interface SubscriptionProfile {
    id: string;
    name: string;
    enabled: boolean;
    headerAuthOnly: boolean;
    slots: ProfileSlot[];
    options: Record<string, string>;
}

const bad = (message: string) => new HTTPException(400, { message });
export const isProfileId = (id: string) => /^[a-zA-Z0-9_-]{1,32}$/.test(id);
const booleans = new Set(['emoji', 'udp', 'sort', 'scv']);
const filters = new Set(['include', 'exclude']);

export function profileOption(key: string, value: unknown): string | undefined {
    if (key === 'target') {
        if (value === 'clash' || value === 'clashr') return value;
        throw bad('订阅档案支持 Clash 和 ClashR。');
    }
    if (booleans.has(key)) {
        if (typeof value === 'boolean' || value === 'true' || value === 'false') return String(value);
        throw bad('转换开关必须为 true 或 false。');
    }
    if (filters.has(key)) {
        if (typeof value === 'string' && value.length <= 2048) return value;
        throw bad('过滤参数最长 2048 个字符。');
    }
    return undefined;
}

function displayName(value: unknown): string {
    if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\x00-\x1f\x7f]/.test(value)) {
        throw bad('档案及槽位名称需为 1～80 个字符。');
    }
    return value.trim();
}

function parseProfile(id: string, input: Record<string, unknown>): SubscriptionProfile {
    const { name, slots, options, enabled = true, headerAuthOnly = true } = input;
    if (!Array.isArray(slots) || slots.length > 32 || typeof enabled !== 'boolean' || typeof headerAuthOnly !== 'boolean') {
        throw bad('档案开关无效，或槽位超过 32 个。');
    }
    const ids = new Set<string>();
    const validated: ProfileSlot[] = slots.map((value: unknown) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad('槽位格式无效。');
        const entry = value as Record<string, unknown>;
        const id = entry.id ?? crypto.randomUUID().replaceAll('-', '');
        const enabled = entry.enabled ?? true;
        if (typeof id !== 'string' || !isProfileId(id) || ids.has(id) || typeof enabled !== 'boolean') throw bad('槽位编号或开关无效。');
        ids.add(id);
        const slot = { id, enabled, name: displayName(entry.name) };
        if (entry.mode === 'once') {
            return { ...slot, mode: 'once', storedName: subscriptionName(typeof entry.storedName === 'string' ? entry.storedName.trim() : undefined) };
        }
        if (entry.mode !== 'auto' || typeof entry.url !== 'string' || entry.url.length > 16_384) throw bad('定期刷新槽位需要有效的公网链接。');
        const interval = entry.interval ?? 14400;
        if (typeof interval !== 'number' || !Number.isSafeInteger(interval) || interval < 1) throw bad('刷新间隔必须为正整数秒。');
        return { ...slot, mode: 'auto', url: sourceUrl(entry.url.trim()).href, interval };
    });
    const defaults: Record<string, string> = { target: 'clash' };
    if (options !== undefined) {
        if (!options || typeof options !== 'object' || Array.isArray(options)) throw bad('转换参数必须为 JSON 对象。');
        for (const [key, value] of Object.entries(options)) {
            const option = profileOption(key, value);
            if (option !== undefined) defaults[key] = option;
        }
    }
    return { id, name: displayName(name), slots: validated, options: defaults, enabled, headerAuthOnly };
}

export function readProfile(kv: KVNamespace, id: string) {
    return isProfileId(id) ? kv.get<SubscriptionProfile>(prefix + id, 'json') : Promise.resolve(null);
}

export function readProfileKey(kv: KVNamespace, id: string) {
    return isProfileId(id) ? kv.get(keyPrefix + id) : Promise.resolve(null);
}

export async function listProfiles(kv: KVNamespace): Promise<SubscriptionProfile[]> {
    const profiles: SubscriptionProfile[] = [];
    let cursor: string | undefined;
    do {
        const page: KVNamespaceListResult<unknown> = await kv.list({ prefix, cursor, limit: 50 });
        const loaded = await Promise.all(page.keys.map(key => readProfile(kv, key.name.slice(prefix.length))));
        profiles.push(...loaded.filter(profile => profile !== null));
        cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return profiles.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function independentKey(key: string | null | undefined, masterKey?: string, fallback?: string): key is string {
    return !!key && /^[\x21-\x7e]{1,128}$/.test(key) && !matchesKey(key, masterKey) && !matchesKey(key, fallback);
}

export async function saveProfile(kv: KVNamespace, input: Record<string, unknown>, id?: string, masterKey?: string, fallback?: string) {
    const profileId = id ?? input.id;
    if (typeof profileId !== 'string' || !isProfileId(profileId)) throw bad('档案 ID 需为 1～32 个字母、数字、下划线或连字符。');
    const previous = await readProfile(kv, profileId);
    if (!id && previous) throw new HTTPException(409, { message: '此档案 ID 已存在。' });
    if (id && !previous) throw new HTTPException(404, { message: '订阅档案不存在。' });
    const profile = parseProfile(profileId, input);
    const custom = input.profileKey === undefined ? undefined : validatePassword(input.profileKey, 8);
    if (custom !== undefined && !independentKey(custom, masterKey, fallback)) throw bad('档案密钥需为独立的可见 ASCII 字符，且不能使用管理密码。');
    const previousKey = id ? await readProfileKey(kv, profileId) : null;
    const profileKey = custom ?? previousKey ?? randomSubscriptionKey();
    // A settings-only edit never writes the key, so it cannot undo an overlapping rotation.
    if (profileKey !== previousKey) await kv.put(keyPrefix + profileId, profileKey);
    await kv.put(prefix + profileId, JSON.stringify(profile));
    return { ...profile, profileKey };
}

export async function resetProfileKey(kv: KVNamespace, id: string): Promise<string> {
    if (!await readProfile(kv, id)) throw new HTTPException(404, { message: '订阅档案不存在。' });
    const key = randomSubscriptionKey();
    await kv.put(keyPrefix + id, key);
    return key;
}

export async function deleteProfile(kv: KVNamespace, id: string): Promise<void> {
    if (!isProfileId(id)) return;
    await kv.delete(prefix + id);
    await Promise.all([kv.delete(keyPrefix + id), kv.delete(statusPrefix + id)]);
}

async function storedProviderKey(kv: KVNamespace, name: string) {
    for (const prefix of ['sub:', 'subscription:']) {
        const key = prefix + name;
        // The exact key sorts before anything with this prefix. Use KV metadata without transferring the subscription body.
        const page = await kv.list<SubscriptionMetadata>({ prefix: key, limit: 1 });
        if (page.keys[0]?.name === key) return page.keys[0].metadata?.subKey;
    }
    return undefined;
}

export async function profileSources(kv: KVNamespace, profile: SubscriptionProfile, origin: string, masterKey?: string, fallback?: string): Promise<SubscriptionSource[]> {
    return Promise.all(profile.slots.flatMap((entry, index) => {
        if (!entry.enabled) return [];
        const slot = index + 1;
        return [(async () => {
            if (entry.mode === 'auto') return { url: entry.url, interval: entry.interval, slot };
            const key = await storedProviderKey(kv, entry.storedName);
            if (!independentKey(key, masterKey, fallback)) throw new HTTPException(422, { message: '第 ' + slot + ' 槽位需要已固化订阅及独立访问密钥。' });
            return {
                url: new URL('/kv/sub/' + encodeURIComponent(entry.storedName), origin).href,
                interval: 86400, slot, headers: { 'X-Key': [key] }
            };
        })()];
    }));
}
