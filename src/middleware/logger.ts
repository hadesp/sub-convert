import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from 'src/bindings';

export function logPath(request: Request): string {
    const pathname = new URL(request.url).pathname.replace(/[\r\n\x00-\x1f\x7f]/g, '').slice(0, 160);
    if (/[?]|%3f|AGE-SECRET-KEY/i.test(pathname)) return '/[redacted]';
    return pathname
        .replace(/^(\/sub\/(?:profile|provider)\/)[^/]+(?:\/[^/]+)?$/, '$1[id]')
        .replace(/^(\/(?:desk\/(?:api\/)?(?:sub|profiles)|kv\/sub|assets|tv\/(?:file|raw))\/)[^/]+/, '$1[id]');
}

export function loggerMiddleware(): MiddlewareHandler<AppBindings> {
    return async (c, next) => {
        await next();
        if (c.res.status >= 400) console.warn(c.req.method, logPath(c.req.raw), c.res.status);
    };
}
