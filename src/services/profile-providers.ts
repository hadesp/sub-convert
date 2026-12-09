import { HTTPException } from 'hono/http-exception';
import type { SubscriptionSource } from '../core/parser/subscription';
import { publicCacheKey, templateDigest } from '../core/confuse/public-cache';
import { matchesKey } from '../shared/kvAuth';
import { armorYaml } from '../shared/age';
import { fetchSubscription, readStoredSubscription } from './hosted-subscriptions';
import type { ProfileSlot, SubscriptionProfile } from './subscription-profiles';
import { sanitizeProviderNodes, slotLetters } from './provider-nodes';

const utf8 = new TextEncoder();
const ageModes = new Set(['providers', 'both']);
const sourceName = (slot: ProfileSlot) => slot.mode === 'auto' ? slot.url : slot.storedName;

const hmacKey = (key: string) => crypto.subtle.importKey('raw', utf8.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

async function slotToken(signingKey: CryptoKey, id: string, slot: ProfileSlot): Promise<string> {
    const mac = await crypto.subtle.sign('HMAC', signingKey, utf8.encode(JSON.stringify(['desk-provider-v1', id, slot.id, slot.mode, sourceName(slot)])));
    return Array.from(new Uint8Array(mac), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function profileSources(profile: SubscriptionProfile, key: string, origin: string): Promise<SubscriptionSource[]> {
    const signingKey = await hmacKey(key);
    let enabledOrder = 0;
    return Promise.all(profile.slots.flatMap((slot, index) => {
        if (!slot.enabled) return [];
        const name = 'pool-' + slotLetters(++enabledOrder).toLowerCase();
        const code = slotLetters(index + 1);
        return [(async () => ({
            name, slot: index + 1, profileCode: code, sanitizeNodes: profile.sanitizeNodes !== false,
            url: new URL('/sub/provider/' + profile.id + '/' + slot.id, origin).href,
            headers: { 'X-Key': [await slotToken(signingKey, profile.id, slot)], 'User-Agent': ['clash.meta'] },
            interval: slot.mode === 'auto' ? slot.interval : 86400
        }))()];
    }));
}

const inflight = new Map<string, Promise<{ body: string; type: string }>>();
export async function profileProvider(kv: KVNamespace, profile: SubscriptionProfile, profileKey: string, slotId: string, req: Request): Promise<Response | undefined> {
    const index = profile.slots.findIndex(slot => slot.id === slotId && slot.enabled);
    const supplied = req.headers.get('X-Key') || '';
    if (index < 0 || !supplied) return;
    const slot = profile.slots[index];
    const expected = await slotToken(await hmacKey(profileKey), profile.id, slot);
    if (!matchesKey(supplied, expected)) return;

    const ageKey = ageModes.has(profile.ageMode ?? 'off') ? profile.agePublicKey : undefined;
    const stored = slot.mode === 'once' ? await readStoredSubscription(kv, slot.storedName) : undefined;
    if (stored?.value === null) throw new HTTPException(404, { message: '该槽位暂不可用。' });
    const fingerprint = stored ? stored.metadata?.updatedAt ?? await templateDigest(stored.value!) : sourceName(slot);
    const key = await publicCacheKey(new URL(req.url).origin, 'sanitized-provider-v1', JSON.stringify([
        profile.id, slot.id, slot.mode, fingerprint, index, profile.sanitizeNodes !== false, ageKey ?? '', expected
    ]));
    const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    const cached = await cache?.match(key).catch(() => undefined);
    if (cached) return cached;
    let existing = inflight.get(key);
    if (!existing) {
        existing = (async () => {
            const raw = stored?.value ?? (await fetchSubscription(sourceName(slot), 10_000)).body;
            let body = sanitizeProviderNodes(raw, slotLetters(index + 1), profile.sanitizeNodes !== false);
            if (ageKey) body = await armorYaml(body, ageKey);
            const ttl = Math.min(slot.mode === 'auto' ? slot.interval : 86400, 1800);
            const type = ageKey ? 'text/plain; charset=UTF-8' : 'text/yaml; charset=UTF-8';
            await cache?.put(key, new Response(body, { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=' + ttl } })).catch(() => {});
            return { body, type };
        })().finally(() => inflight.delete(key));
        inflight.set(key, existing);
    }
    const result = await existing;
    return new Response(result.body, { headers: { 'Content-Type': result.type } });
}
