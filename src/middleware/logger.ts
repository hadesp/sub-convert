import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from 'src/bindings';

export function logPath(request: Request): string {
  const pathname = new URL(request.url).pathname
    // eslint-disable-next-line no-control-regex -- Intentional ASCII control-byte sanitization.
    .replace(/[\x00-\x1F\x7F]/g, '')
    .slice(0, 160);
  if (/\?|%3f|AGE-SECRET-KEY/i.test(pathname)) return '/[redacted]';
  return pathname
    .replace(/^(\/sub\/(?:profile|provider)\/)[^/]+(?:\/[^/]+)?$/, '$1[id]')
    .replace(
      /^(\/(?:desk\/(?:api\/)?(?:sub|profiles)|kv\/sub|assets|tv\/(?:file|raw))\/)[^/]+/,
      '$1[id]'
    );
}

const recent = new Map<string, number>();
export function loggerMiddleware(): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    await next();
    if (c.res.status >= 400) {
      const path = logPath(c.req.raw);
      const key = c.req.method + path + c.res.status;
      const now = Date.now();
      if (now - (recent.get(key) ?? 0) < 60_000) return;
      if (recent.size >= 128) recent.delete(recent.keys().next().value!);
      recent.set(key, now);
      console.warn(c.req.method, path, c.res.status);
    }
  };
}
