import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '../bindings';
import { cors } from 'hono/cors';

export function corsMiddleware(): MiddlewareHandler<AppBindings> {
    const general = cors({
        origin: '*',
        allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowHeaders: ['Content-Type', 'Authorization', 'X-Key'],
        maxAge: 86400
    });
    const proxy = cors({
        origin: '*',
        allowMethods: ['GET', 'HEAD', 'OPTIONS'],
        allowHeaders: ['Range'],
        exposeHeaders: ['Accept-Ranges', 'Content-Range'],
        maxAge: 86400
    });
    return (c, next) => (c.req.path === '/tv/proxy' ? proxy : general)(c, next);
}
