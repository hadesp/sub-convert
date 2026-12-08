import type { Hono } from 'hono';
import type { AppBindings } from '../bindings';
import { pageRoute } from './page.route';
import { shortUrlRoute } from './shortUrl.route';
import { subRoute } from './sub.route';
import { kvRoute } from './kv.route';

export function registerRoutes(app: Hono<AppBindings>): void {
    app.route('/', pageRoute);
    app.route('/', subRoute);
    app.route('/', kvRoute);
    app.route('/', shortUrlRoute);
}

