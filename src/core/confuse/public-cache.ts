import type { ClashType } from '../../types';

const CACHE_SECONDS = 300;
const BASE_RETENTION_SECONDS = 24 * 60 * 60;
const CREATED_AT_HEADER = 'X-Sub-Convert-Cached-At';
const COLD_SECONDS = 7 * 86400;
export const COMPILER_VERSION = 'mrs-only-20261211-v1';

export async function templateDigest(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input)
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

export async function publicCacheKey(
  origin: string,
  kind: string,
  input: string
): Promise<string> {
  return new URL(
    `/.sub-convert-cache/v3/${kind}/${await templateDigest(input)}`,
    origin
  ).href;
}

function edgeCache(): Cache | undefined {
  return (
    globalThis as unknown as { caches?: CacheStorage & { default?: Cache } }
  ).caches?.default;
}

async function readEntry(key: string, maxAgeSeconds: number) {
  try {
    const response = await edgeCache()?.match(key);
    if (!response) return undefined;
    const createdAt = Number(response.headers.get(CREATED_AT_HEADER));
    const age = Date.now() - createdAt;
    // Enforce freshness in code as well as HTTP metadata. Missing or stale
    // metadata is a miss, including entries written by older deployments.
    // Do not delete on a miss: another request may already have replaced it.
    if (
      !Number.isFinite(createdAt) ||
      createdAt <= 0 ||
      age < 0 ||
      age >= maxAgeSeconds * 1000
    )
      return;
    return { body: await response.text(), createdAt };
  } catch {
    return undefined;
  }
}

export async function readPublicCache(
  key: string
): Promise<string | undefined> {
  return (await readEntry(key, CACHE_SECONDS))?.body;
}

async function writeEntry(
  key: string,
  body: string,
  retentionSeconds: number
): Promise<void> {
  try {
    await edgeCache()?.put(
      key,
      new Response(body, {
        headers: {
          'Cache-Control': `public, max-age=${retentionSeconds}`,
          [CREATED_AT_HEADER]: String(Date.now())
        }
      })
    );
  } catch {
    // Cache availability must not affect conversion.
  }
}

export function writePublicCache(key: string, body: string): Promise<void> {
  return writeEntry(key, body, CACHE_SECONDS);
}

export interface PublicBase {
  ini: string;
  config: ClashType;
}

export interface CachedPublicBase extends PublicBase {
  freshUntil: number;
  expiresAt: number;
}

function asPublicBase(value: unknown): PublicBase | undefined {
  const base = value as Partial<PublicBase> | null;
  if (
    !base ||
    typeof base.ini !== 'string' ||
    !base.config ||
    !Array.isArray(base.config['proxy-groups']) ||
    !Array.isArray(base.config.rules) ||
    !Array.isArray(base.config.proxies) ||
    base.config.proxies.length ||
    Object.keys(base.config['proxy-providers'] ?? {}).length
  )
    return;
  return { ini: base.ini, config: base.config };
}

// One cache write links the INI used for node filters to its rendered base.
// The request's actual providers are attached later, outside this cache.
export async function readPublicBase(
  key: string
): Promise<CachedPublicBase | undefined> {
  const entry = await readEntry(key, BASE_RETENTION_SECONDS);
  if (!entry) return;
  try {
    const base = asPublicBase(JSON.parse(entry.body));
    if (
      base &&
      !base.config.rules.some((rule) => /(?:^|\()GEOSITE,/i.test(rule))
    )
      return {
        ...base,
        freshUntil: entry.createdAt + CACHE_SECONDS * 1000,
        expiresAt: entry.createdAt + BASE_RETENTION_SECONDS * 1000
      };
    return undefined;
  } catch {
    return undefined;
  }
}

export function writePublicBase(key: string, base: PublicBase): Promise<void> {
  return writeEntry(key, JSON.stringify(base), BASE_RETENTION_SECONDS);
}

function coldKey(key: string): string {
  return `sys:public-base:v4:${new URL(key).pathname.split('/').at(-1)}`;
}

export async function readColdBase(
  kv: KVNamespace | undefined,
  key: string
): Promise<(PublicBase & { hash: string }) | undefined> {
  try {
    const value = await kv?.get<{
      savedAt: number;
      hash: string;
      contentHash: string;
      compiler: string;
    }>(coldKey(key), 'json');
    if (
      value &&
      value.compiler === COMPILER_VERSION &&
      Number.isSafeInteger(value.savedAt) &&
      Date.now() >= value.savedAt &&
      Date.now() - value.savedAt < COLD_SECONDS * 1000 &&
      /^[a-f0-9]{64}$/.test(value.hash)
    ) {
      const base = asPublicBase(value);
      if (
        base &&
        !base.config.rules.some((rule) => /(?:^|\()GEOSITE,/i.test(rule)) &&
        (await templateDigest(base.ini)) === value.hash &&
        (await templateDigest(JSON.stringify(base))) === value.contentHash
      )
        return { ...base, hash: value.hash };
    }
  } catch {
    /* A KV outage must not hide a usable Edge Cache entry. */
  }
  return undefined;
}

export async function writeColdBase(
  kv: KVNamespace,
  key: string,
  base: PublicBase,
  hash: string
): Promise<void> {
  try {
    // Serialize before yielding: restoration later attaches private providers to config.
    if (base.config.rules.some((rule) => /(?:^|\()GEOSITE,/i.test(rule)))
      return;
    const captured = structuredClone(base);
    const contentHash = await templateDigest(JSON.stringify(captured));
    const previous = await kv.get<{ contentHash: string; savedAt: number }>(
      coldKey(key),
      'json'
    );
    if (
      previous?.contentHash === contentHash &&
      Date.now() - previous.savedAt < 86400_000
    )
      return;
    const snapshot = JSON.stringify({
      ...captured,
      savedAt: Date.now(),
      hash,
      contentHash,
      compiler: COMPILER_VERSION
    });
    await kv.put(coldKey(key), snapshot, { expirationTtl: COLD_SECONDS });
  } catch {
    /* Edge Cache already has the validated base. */
  }
}

// The cache is addressed by a synthetic digest and is read only after each request is authorized.
export async function cachedPrivateOutput(
  origin: string,
  signature: string,
  produce: () => Promise<Response>
) {
  const cache = edgeCache();
  if (!cache) return produce();
  const key = await publicCacheKey(origin, 'private-output-mrs-v2', signature);
  const cached = await cache.match(key).catch(() => undefined);
  if (cached) {
    const headers = new Headers(cached.headers);
    headers.set('Cache-Control', 'no-store');
    return new Response(cached.body, { status: cached.status, headers });
  }
  const result = await produce();
  if (result.status === 200) {
    const copy = result.clone();
    const headers = new Headers(copy.headers);
    headers.set('Cache-Control', 'public, max-age=300');
    await cache
      .put(key, new Response(copy.body, { status: 200, headers }))
      .catch(() => {});
  }
  return result;
}
