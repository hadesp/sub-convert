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

export async function subscriptionHead(kv: KVNamespace, name: string) {
  const current = await recordHead(kv, `sub:${name}`);
  return current
    ? { ...current, key: `sub:${name}` }
    : {
        ...(await recordHead(kv, `subscription:${name}`)),
        key: `subscription:${name}`
      };
}
