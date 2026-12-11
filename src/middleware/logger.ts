import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from 'src/bindings';

export function logPath(request: Request): string {
    const pathname = new URL(request.url).pathname.replace(/[\r\n\x00-\x1f\x7f]/g, '').slice(0, 160);
    if (/[?]|%3f|AGE-SECRET-KEY/i.test(pathname)) return '/[redacted]';
    return pathname
        .replace(/^(\/sub\/(?:profile|provider)\/)[^/]+(?:\/[^/]+)?$/, '$1[id]')
        .replace(/^(\/(?:desk\/(?:api\/)?(?:sub|profiles)|kv\/sub|assets|tv\/(?:file|raw))\/)[^/]+/, '$1[id]');
}

const recent = new Map<string, number>();
export function loggerMiddleware(): MiddlewareHandler<AppBindings> {
    return async (c, next) => {
        await next();
        if (c.res.status >= 400) {
            const path = logPath(c.req.raw), key = c.req.method + path + c.res.status, now = Date.now();
            if (now - (recent.get(key) ?? 0) < 60_000) return;
            if (recent.size >= 128) recent.delete(recent.keys().next().value!);
            recent.set(key, now); console.warn(c.req.method, path, c.res.status);
        }
    };
}
