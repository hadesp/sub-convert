import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

export function errorHandler(err: Error, c: Context): Response {
    c.header('Cache-Control', 'no-store');
    if (err instanceof HTTPException) {
        return c.json({ message: err.message }, err.status);
    }

    const url = new URL(c.req.url);
    const privateValues = [...url.searchParams]
        .filter(([key, value]) => value && /^(?:url|key|v|token|password|secret|backend|config)$/i.test(key))
        .flatMap(([, value]) => [value, encodeURIComponent(value)]);
    const redact = (value: string, limit: number) => {
        let safe = value.replace(/\b(?:https?:\/\/|https?%3a%2f%2f)[^\s<>"']+/gi, '[url]')
            .replace(/(?:\?|%3f)[^\s<>"']*/gi, '[query]');
        for (const secret of privateValues) safe = safe.replaceAll(secret, '[redacted]');
        return safe.slice(0, limit);
    };
    console.error('[error] unhandled request exception', {
        method: c.req.method,
        path: url.pathname,
        name: redact(err.name, 80),
        message: redact(err.message, 512),
        stack: redact(err.stack ?? '', 2048)
    });
    return c.json({ message: 'Internal Server Error' }, 500);
}
