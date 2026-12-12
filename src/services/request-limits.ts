import type { Context } from 'hono';
import type { AppBindings } from '../bindings';
import type { AtomicNamespace } from '../storage/state-store';
import { HTTPException } from 'hono/http-exception';
import { templateDigest } from '../core/confuse/public-cache';

const local = new WeakMap<object, Map<string, any>>();
async function counter(
  c: Context<AppBindings>,
  action: string,
  policy: string
) {
  const key = `${policy}:${await templateDigest(c.req.header('CF-Connecting-IP') ?? 'unknown')}`;
  const kv = c.env.SUB_KV as Partial<AtomicNamespace> | undefined;
  if (kv?.counter) return kv.counter(action, key, policy);
  // Node/test adapter fallback; production counters are transactional SQLite rows.
  const owner = kv ?? c.env;
  let state = local.get(owner);
  if (!state) {
    state = new Map();
    local.set(owner, state);
  }
  const now = Date.now();
  const old = state.get(key);
  if (action === 'clear') {
    if (old) state.set(key, { ...old, total: 0, until: 0 });
    return { blocked: false };
  }
  if (old?.until > now)
    return { blocked: true, retryAfter: Math.ceil((old.until - now) / 1000) };
  if (action === 'status') return { blocked: false };
  const active = old && (!old.until || old.until > now) ? old : undefined;
  const start = active && now - active.start < 60_000 ? active.start : now;
  const count = (active?.start === start ? active.count : 0) + 1;
  const total = (active?.total ?? 0) + 1;
  const limit = policy === 'tv' ? 10 : policy === 'anonymous' ? 30 : 5;
  const until =
    policy === 'tv' && count > limit
      ? now + 600_000
      : policy === 'login' && total >= 20
        ? now + 900_000
        : 0;
  state.set(key, { start, count, total, until });
  return {
    blocked: count > limit || until > now,
    retryAfter: until
      ? Math.ceil((until - now) / 1000)
      : Math.max(1, Math.ceil((start + 60_000 - now) / 1000))
  };
}
function reject(c: Context<AppBindings>, seconds = 60): never {
  c.header('Retry-After', String(seconds));
  throw new HTTPException(429, { message: '请求过于频繁，请稍后重试。' });
}
export async function checkFailureLock(
  c: Context<AppBindings>,
  policy: 'tv' | 'login'
) {
  const result = await counter(c, 'status', policy);
  if (result.blocked) reject(c, result.retryAfter);
}
export async function recordFailure(
  c: Context<AppBindings>,
  policy: 'tv' | 'login'
) {
  const result = await counter(c, 'add', policy);
  const binding = policy === 'login' ? c.env.LOGIN_RATE : c.env.TV_FAILURE_RATE;
  const native = await binding
    ?.limit({
      key: `${c.req.header('CF-Connecting-IP') ?? 'unknown'}:${policy}`
    })
    .catch(() => undefined);
  if (result.blocked || native?.success === false) reject(c, result.retryAfter);
}
export async function clearFailures(
  c: Context<AppBindings>,
  policy: 'tv' | 'login'
) {
  await counter(c, 'clear', policy);
}
export async function limitAnonymousConversion(c: Context<AppBindings>) {
  const native = await c.env.ANON_CONVERT_RATE?.limit({
    key: c.req.header('CF-Connecting-IP') ?? 'unknown'
  }).catch(() => undefined);
  if (native?.success === false) reject(c);
  const result = await counter(c, 'add', 'anonymous');
  if (result.blocked) reject(c, result.retryAfter);
}
