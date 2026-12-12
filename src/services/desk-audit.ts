import type { Context } from 'hono';
import type { AppBindings } from '../bindings';
import type { AtomicNamespace } from '../storage/state-store';
import { templateDigest } from '../core/confuse/public-cache';

export const auditKey = 'sys:audit_logs';
const auditSeconds = 7 * 86400;
const windowMs = 30 * 60 * 1000;
interface Audit {
  target: string;
  client: string;
  time: number;
}
const pending = new WeakMap<object, Promise<void>>();
export async function readAudit(kv: KVNamespace, now = Date.now()) {
  const entries = await kv.get<Audit[]>(auditKey, 'json');
  return (entries ?? [])
    .filter(
      (item) => item.time >= now - auditSeconds * 1000 && item.time <= now
    )
    .slice(0, 50);
}

export async function appendAudit(
  kv: KVNamespace,
  target: string,
  client: string,
  now = Date.now()
) {
  const atomic = kv as Partial<AtomicNamespace>;
  if (atomic.appendAudit) return atomic.appendAudit(target, client, now);
  const previous = pending.get(kv) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      const entries = await readAudit(kv, now);
      if (
        entries.some(
          (item) =>
            item.client === client &&
            item.target === target &&
            now - item.time < windowMs
        )
      )
        return;
      await kv.put(
        auditKey,
        JSON.stringify(
          [{ target, client, time: now }, ...entries].slice(0, 50)
        ),
        { expirationTtl: auditSeconds }
      );
    });
  pending.set(kv, next);
  try {
    await next;
  } finally {
    if (pending.get(kv) === next) pending.delete(kv);
  }
}

export function auditSuccess(c: Context<AppBindings>, target: string) {
  if (!c.env.SUB_KV) return;
  try {
    const execution = c.executionCtx;
    const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
    // The audit stores a short pseudonym, never the raw address or request credentials.
    execution.waitUntil(
      (async () => {
        const user = await templateDigest(`desk-audit-v1\0${ip}`);
        await appendAudit(c.env.SUB_KV!, target, user.slice(0, 16));
      })().catch(() => {})
    );
  } catch {
    /* No execution context in the Node adapter. */
  }
}
