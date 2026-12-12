import type { SubscriptionSource } from '../core/parser/subscription';
import type { AtomicNamespace } from '../storage/state-store';
import type { ProfileSlot, SubscriptionProfile } from './subscription-profiles';
import { HTTPException } from 'hono/http-exception';
import { publicCacheKey, templateDigest } from '../core/confuse/public-cache';
import { armorYaml } from '../shared/age';
import { matchesKey } from '../shared/kvAuth';
import { subscriptionHead } from '../storage/metadata';
import { keyMatches } from './desk-security';
import {
  readStoredSubscription,
  subscriptionName
} from './hosted-subscriptions';
import {
  normalizedNodeHash,
  sanitizeProviderNodes,
  slotLetters
} from './provider-nodes';
import {
  profilePrefix,
  readProfile,
  readProfileWithKey
} from './subscription-profiles';

const utf8 = new TextEncoder();
const ageModes = new Set(['providers', 'both']);
const sourceName = (slot: ProfileSlot) =>
  slot.mode === 'auto' ? slot.url : slot.storedName;

const hmacKey = (key: string) =>
  crypto.subtle.importKey(
    'raw',
    utf8.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

async function slotToken(
  signingKey: CryptoKey,
  id: string,
  slot: ProfileSlot
): Promise<string> {
  const mac = await crypto.subtle.sign(
    'HMAC',
    signingKey,
    utf8.encode(
      JSON.stringify([
        'desk-provider-v1',
        id,
        slot.id,
        slot.mode,
        sourceName(slot)
      ])
    )
  );
  return Array.from(new Uint8Array(mac), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

export async function profileSources(
  profile: SubscriptionProfile,
  key: string,
  origin: string
): Promise<SubscriptionSource[]> {
  const signingKey = await hmacKey(key);
  let enabledOrder = 0;
  return Promise.all(
    profile.slots.flatMap((slot, index) => {
      if (!slot.enabled) return [];
      const name = `pool-${slotLetters(++enabledOrder).toLowerCase()}`;
      const code = slotLetters(index + 1);
      return [
        (async () => ({
          name,
          slot: index + 1,
          profileCode: code,
          sanitizeNodes: profile.sanitizeNodes !== false,
          url: new URL(`/sub/provider/${profile.id}/${slot.id}`, origin).href,
          headers: {
            'X-Key': [await slotToken(signingKey, profile.id, slot)],
            'User-Agent': ['clash.meta']
          },
          interval: slot.interval ?? 86400
        }))()
      ];
    })
  );
}

const inflight = new Map<string, Promise<{ body: string; type: string }>>();
const tokenDigest = (profileKey: string, token: string) =>
  templateDigest(JSON.stringify([profileKey, token]));

export async function migrateProfileSlots(
  kv: KVNamespace,
  id: string,
  input: unknown
) {
  const [profile, key] = await readProfileWithKey(kv, id);
  if (!profile || !key)
    throw new HTTPException(404, { message: '档案或密钥不存在。' });
  if (!Array.isArray(input) || input.length !== profile.slots.length) {
    throw new HTTPException(400, { message: '请为每个槽位提供订阅库关联。' });
  }
  const signingKey = await hmacKey(key);
  const slots = await Promise.all(
    profile.slots.map(async (slot, index): Promise<ProfileSlot> => {
      const binding = input[index];
      if (binding?.id !== slot.id)
        throw new HTTPException(409, {
          message: '槽位已变更，请重新读取档案。'
        });
      const storedName = subscriptionName(binding.storedName);
      const { value, metadata } = await readStoredSubscription(kv, storedName);
      if (!value || !metadata?.nodes)
        throw new HTTPException(409, { message: '订阅库条目尚无有效节点。' });
      if (slot.mode === 'once' && slot.storedName === storedName) return slot;
      return {
        id: slot.id,
        name: slot.name,
        enabled: slot.enabled,
        mode: 'once',
        storedName,
        interval: slot.interval,
        previousTokenDigest:
          slot.mode === 'auto'
            ? await tokenDigest(
                key,
                await slotToken(signingKey, profile.id, slot)
              )
            : undefined
      };
    })
  );
  if (JSON.stringify(profile.slots) !== JSON.stringify(slots)) {
    if (JSON.stringify(await readProfile(kv, id)) !== JSON.stringify(profile)) {
      throw new HTTPException(409, {
        message: '档案已变更，请重新读取后重试。'
      });
    }
    await kv.put(profilePrefix + id, JSON.stringify({ ...profile, slots }));
  }
  return { id, slots: slots.length };
}

export async function profileProvider(
  kv: KVNamespace,
  profile: SubscriptionProfile,
  profileKey: string,
  slotId: string,
  req: Request
): Promise<Response | undefined> {
  let index = profile.slots.findIndex(
    (slot) => slot.id === slotId && slot.enabled
  );
  if (index < 0) {
    const enabled = profile.slots.filter((slot) => slot.enabled);
    const alias = enabled.find(
      (_, i) => slotId === `pool-${slotLetters(i + 1).toLowerCase()}`
    );
    if (alias) index = profile.slots.indexOf(alias);
  }
  const supplied = req.headers.get('X-Key') || '';
  if (index < 0) return;
  const slot = profile.slots[index];
  const expected = await slotToken(await hmacKey(profileKey), profile.id, slot);
  if (
    !matchesKey(supplied, expected) &&
    !(
      slot.mode === 'once' &&
      slot.previousTokenDigest &&
      supplied &&
      matchesKey(
        await tokenDigest(profileKey, supplied),
        slot.previousTokenDigest
      )
    ) &&
    !(
      profile.headerAuthEnabled !== false &&
      keyMatches(req.headers, profile.authHeaderName ?? 'X-Key', profileKey)
    )
  )
    return;

  const ageKey = ageModes.has(profile.ageMode ?? 'off')
    ? profile.agePublicKey
    : undefined;
  if (slot.mode !== 'once')
    throw new HTTPException(404, { message: '该槽位等待迁移到订阅库。' });
  const head = await subscriptionHead(kv, slot.storedName);
  let raw: string | undefined;
  let fingerprint = head.metadata?.contentHash;
  if (!fingerprint) {
    const stored = await readStoredSubscription(kv, slot.storedName);
    if (stored.value === null)
      throw new HTTPException(404, { message: '该槽位暂不可用。' });
    raw = stored.value;
    fingerprint =
      stored.metadata?.contentHash ?? (await normalizedNodeHash(raw));
    await (kv as Partial<AtomicNamespace>).setContentVersion?.(
      head.key,
      await templateDigest(raw),
      fingerprint
    );
  }
  const cacheKey = (version: string) =>
    publicCacheKey(
      new URL(req.url).origin,
      'sanitized-provider-v3',
      JSON.stringify([
        profile.id,
        slot.id,
        slot.mode,
        version,
        index,
        profile.sanitizeNodes !== false,
        ageKey ?? '',
        expected
      ])
    );
  const key = await cacheKey(fingerprint);
  const cache = (globalThis as unknown as { caches?: { default?: Cache } })
    .caches?.default;
  const cached = await cache?.match(key).catch(() => undefined);
  if (cached) return cached;
  let existing = inflight.get(key);
  if (!existing) {
    existing = (async () => {
      let actualVersion = fingerprint;
      if (raw === undefined) {
        const snapshot = await readStoredSubscription(kv, slot.storedName);
        raw = snapshot.value ?? undefined;
        if (raw !== undefined)
          actualVersion =
            snapshot.metadata?.contentHash ?? (await normalizedNodeHash(raw));
      }
      if (raw === undefined)
        throw new HTTPException(404, { message: '该槽位暂不可用。' });
      const actualKey =
        actualVersion === fingerprint ? key : await cacheKey(actualVersion);
      let body = sanitizeProviderNodes(
        raw,
        slotLetters(index + 1),
        profile.sanitizeNodes !== false
      );
      if (ageKey) body = await armorYaml(body, ageKey);
      const ttl = Math.min(slot.interval ?? 86400, 1800);
      const type = ageKey
        ? 'text/plain; charset=UTF-8'
        : 'text/yaml; charset=UTF-8';
      await cache
        ?.put(
          actualKey,
          new Response(body, {
            headers: {
              'Content-Type': type,
              'Cache-Control': `public, max-age=${ttl}`
            }
          })
        )
        .catch(() => {});
      return { body, type };
    })().finally(() => inflight.delete(key));
    inflight.set(key, existing);
  }
  const result = await existing;
  return new Response(result.body, {
    headers: { 'Content-Type': result.type }
  });
}
