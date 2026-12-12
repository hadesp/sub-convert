import type { AtomicNamespace } from './state-store';

export async function recordHead(
  kv: KVNamespace,
  key: string
): Promise<{ metadata: any; contentHash?: string } | null> {
  const atomic = kv as Partial<AtomicNamespace>;
  if (atomic.head) return atomic.head(key);
  const page = await kv.list({ prefix: key, limit: 1 });
  const entry = page.keys.find((item) => item.name === key);
  return entry ? { metadata: entry.metadata } : null;
}

export async function subscriptionHead(
  kv: KVNamespace,
  name: string
): Promise<{
  key: string;
  exists: boolean;
  metadata: any;
  contentHash?: string;
}> {
  const current = await recordHead(kv, `sub:${name}`);
  if (current)
    return {
      ...current,
      metadata: current.metadata,
      exists: true,
      key: `sub:${name}`
    };
  const legacy = await recordHead(kv, `subscription:${name}`);
  return {
    ...legacy,
    key: `subscription:${name}`,
    exists: !!legacy,
    metadata: legacy?.metadata
  };
}
