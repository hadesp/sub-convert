import type { Hono } from 'hono';
import type { AppBindings } from '../bindings';
import { kvRoute } from './kv.route';
import { pageRoute } from './page.route';
import { subRoute } from './sub.route';
import { tvRoute } from './tv.route';

export function registerRoutes(app: Hono<AppBindings>): void {
    app.route('/', pageRoute);
    app.route('/', subRoute);
    app.route('/', kvRoute);
    app.route('/tv', tvRoute);
}

