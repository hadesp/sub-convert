import type { Context } from 'hono';
import type { AppBindings } from '../bindings';
import { templateDigest } from '../core/confuse/public-cache';

export const auditKey = 'sys:audit_logs';
const auditSeconds = 7 * 86400;
const windowMs = 30 * 60 * 1000;
interface Audit {
  target: string;
  client: string;
  time: number;
}
let lastWrite = 0;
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
  // Prevent overlapping same-key writes within an isolate. KV remains the cross-isolate throttle.
  if (lastWrite && now >= lastWrite && now - lastWrite < 1000) return;
  lastWrite = now;
  await kv.put(
    auditKey,
    JSON.stringify([{ target, client, time: now }, ...entries].slice(0, 50)),
    { expirationTtl: auditSeconds }
  );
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
