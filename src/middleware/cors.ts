import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '../bindings';
import { cors } from 'hono/cors';

export function corsMiddleware(): MiddlewareHandler<AppBindings> {
  const general = cors({
    origin: '*',
    allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    maxAge: 86400
  });
  const proxy = cors({
    origin: '*',
    allowMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowHeaders: ['Range'],
    exposeHeaders: ['Accept-Ranges', 'Content-Range'],
    maxAge: 86400
  });
  return async (c, next) => {
    const path = c.req.path;
    const publicResource =
      path === '/sub' ||
      path.startsWith('/sub/') ||
      path.startsWith('/rules/ai/') ||
      path.startsWith('/tv/raw/') ||
      path === '/tv/proxy';
    if (!publicResource) {
      await next();
      c.res.headers.delete('Access-Control-Allow-Origin');
      return;
    }
    return (path === '/tv/proxy' ? proxy : general)(c, next);
  };
}
