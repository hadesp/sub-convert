import type { AppBindings } from '../bindings';
import { Hono } from 'hono';
import { kvLoginPage, kvPage } from '../page/kv';
import { hasAdminSession } from '../shared/kvAuth';

export const pageRoute = new Hono<AppBindings>();

pageRoute.get('/portal-9x', async c => c.html(await hasAdminSession(c) ? kvPage : kvLoginPage, 200, {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
}));
