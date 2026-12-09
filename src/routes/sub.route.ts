import type { AppBindings } from '../bindings';
import { Hono } from 'hono';
import { UrlController } from '../controllers/url.controller';
import { UrlService } from '../services/url.service';
import { HTTPException } from 'hono/http-exception';
import { isProfileId, profileOption, profileSources, readProfile, readProfileKey } from '../services/subscription-profiles';
import { getMasterKey, headerKey, matchesKey, privateKvHeaders } from '../shared/kvAuth';

export const subRoute = new Hono<AppBindings>();

subRoute.get('/sub', c => {
    const service = new UrlService(c.get('repo'));
    const controller = new UrlController(service);
    return controller.toSub(c);
});

subRoute.get('/sub/profile/:id', async c => {
    privateKvHeaders(c);
    const id = c.req.param('id');
    const kv = c.env.SUB_KV;
    const deny = () => new HTTPException(403, { message: '订阅档案访问密钥无效。' });
    if (!isProfileId(id) || !kv) throw deny();
    const header = headerKey(c.req.raw.headers);
    const query = c.req.query('key') ?? c.req.query('token');
    if (!header && !query) throw deny();
    const [profile, expected] = await Promise.all([readProfile(kv, id), readProfileKey(kv, id)]);
    if (!profile?.enabled || !matchesKey(header || (profile.headerAuthOnly === false ? query ?? '' : ''), expected ?? undefined)) throw deny();

    const origin = new URL(c.req.url).origin;
    const master = profile.slots.some(entry => entry.enabled && entry.mode === 'once') ? await getMasterKey(c.env) : undefined;
    const sources = await profileSources(kv, profile, origin, master, c.env.ADMIN_KEY);
    if (!sources.length) throw new HTTPException(422, { message: '此档案没有启用的订阅。' });
    const url = new URL('/sub', origin);
    url.search = new URLSearchParams(profile.options).toString();
    for (const [key, value] of Object.entries(c.req.query())) {
        const option = profileOption(key, value);
        if (option !== undefined || (key === 'refresh' && value === '1')) url.searchParams.set(key, option ?? value);
    }
    const controller = new UrlController(new UrlService(c.get('repo')));
    return controller.toSub(c, new Request(url, c.req.raw), sources);
});

subRoute.get('/version', c => {
    const service = new UrlService(c.get('repo'));
    const controller = new UrlController(service);
    return controller.getVersion(c);
});
