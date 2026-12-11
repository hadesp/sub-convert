import type { Context } from 'hono';
import type { AppBindings } from '../bindings';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { emptySite404 } from '../shared/notFound';
import { authorizeAdmin, clearAdminSession, getMasterKey, matchesKey, privateKvHeaders, providedKey,
    sameOrigin, setAdminSession, validatePassword } from '../shared/kvAuth';
import { fetchSubscription, readStoredSubscription, readSubscriptionBody, saveHostedSubscription, subscriptionDetails, subscriptionName, type SubscriptionMetadata } from '../services/hosted-subscriptions';
import { createSyncKey, deleteLibrarySettings, libraryMetrics, libraryPrefix, librarySource, readFetchAttempt, refreshLibraryItem, saveLibraryItem, verifySyncKey } from '../services/subscription-library';
import { readAlertConfig } from '../services/subscription-alerts';
import { healthForPool } from '../services/subscription-status';
import { listProfiles } from '../services/subscription-profiles';
import { deskApiRoute } from './desk-api.route';
import { deskConfigRoute } from './desk-config.route';
import type { AtomicNamespace } from '../storage/state-store';

export const kvRoute = new Hono<AppBindings>();
kvRoute.route('/desk', deskApiRoute);
kvRoute.route('/desk/api', deskApiRoute);
kvRoute.route('/desk', deskConfigRoute);
const encoder = new TextEncoder();

async function jsonInput(c: Context<AppBindings>, maximumBytes = 16_384): Promise<Record<string, unknown>> {
    const text = await readSubscriptionBody(c.req.raw.body);
    if (encoder.encode(text).byteLength > maximumBytes) throw new HTTPException(413, { message: '请求内容过大。' });
    try {
        const value = JSON.parse(text);
        if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { /* Reject malformed JSON without echoing secrets. */ }
    throw new HTTPException(400, { message: '请求需为 JSON 对象。' });
}

kvRoute.post('/desk/login', async c => {
    privateKvHeaders(c); sameOrigin(c);
    const master = await getMasterKey(c.env);
    if (!c.env.SUB_KV || !master) throw new HTTPException(503, { message: '入口暂不可用。' });
    const data = await jsonInput(c);
    if (typeof data.password !== 'string' || !matchesKey(data.password, master)) throw new HTTPException(401, { message: '口令无效。' });
    await setAdminSession(c, master);
    return c.json({ ok: true });
});

kvRoute.post('/desk/logout', c => {
    privateKvHeaders(c); sameOrigin(c); clearAdminSession(c);
    return c.json({ ok: true });
});

kvRoute.post('/desk/password', async c => {
    const { kv, masterKey } = await authorizeAdmin(c);
    const data = await jsonInput(c);
    if (typeof data.oldPassword !== 'string' || !matchesKey(data.oldPassword, masterKey)) throw new HTTPException(401, { message: '当前主密码错误。' });
    const password = validatePassword(data.newPassword, 8);
    if (data.confirmPassword !== undefined && data.confirmPassword !== password) throw new HTTPException(400, { message: '两次新密码不一致。' });
    await kv.put('sys:admin_key', password);
    await setAdminSession(c, password);
    return c.json({ ok: true });
});

async function saveSubscription(c: Context<AppBindings>, kv: KVNamespace, name: string, body: string, userinfo?: string, requestedSubKey?: unknown) {
    const { nodes, bytes, updatedAt, subKey } = await saveHostedSubscription(kv, name, body, userinfo, requestedSubKey, 'worker');
    return c.json({ name, nodes, bytes, updatedAt, subKey: subKey ?? null,
        accessKey: subKey ?? c.env.ADMIN_KEY ?? await getMasterKey(c.env) });
}

kvRoute.get('/desk/fetch', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.query('name'));
    const source = c.req.query('url');
    if (!source || source.length > 16_384) throw new HTTPException(400, { message: '请提供有效的临时订阅链接。' });
    const { body, userinfo } = await fetchSubscription(source);
    return saveSubscription(c, kv, name, body, userinfo, c.req.query('subKey'));
});

// Manual upload: POST /kv/fetch?name=... with the unmodified YAML as the request body.
kvRoute.post('/desk/fetch', async c => {
    const { kv } = await authorizeAdmin(c);
    if (c.req.header('Content-Type')?.includes('application/json')) {
        const data = await jsonInput(c);
        const name = subscriptionName(typeof data.name === 'string' ? data.name : undefined);
        if (typeof data.url !== 'string' || !data.url || data.url.length > 16_384) throw new HTTPException(400, { message: '请提供有效的临时订阅链接。' });
        const { body, userinfo } = await fetchSubscription(data.url);
        return saveSubscription(c, kv, name, body, userinfo, data.subKey);
    }
    const name = subscriptionName(c.req.query('name'));
    const metadata = await saveHostedSubscription(kv, name, await readSubscriptionBody(c.req.raw.body),
        c.req.header('Subscription-Userinfo'), c.req.query('subKey'), 'local');
    return c.json({ name, ...libraryMetrics(metadata), updatedAt: metadata.updatedAt, subKey: metadata.subKey ?? null,
        accessKey: metadata.subKey ?? c.env.ADMIN_KEY ?? await getMasterKey(c.env) });
});

kvRoute.get('/desk/list', async c => {
    const { kv, masterKey } = await authorizeAdmin(c);
    const thresholds = await readAlertConfig(kv);
    const subscriptions = new Map<string, SubscriptionMetadata | null>();
    // Existing deployed snapshots used subscription:. New writes use sub:.
    for (const prefix of ['sub:', 'subscription:']) {
        let cursor: string | undefined;
        do {
            const page = await kv.list<SubscriptionMetadata>({ prefix, ...(cursor ? { cursor } : {}) });
            for (const key of page.keys) {
                const name = key.name.slice(prefix.length);
                if (!/^[\p{L}\p{N}_-]{1,64}$/u.test(name) || subscriptions.has(name)) continue;
                let metadata = key.metadata;
                let bytes = metadata?.bytes;
                let userinfo = metadata?.userinfo;
                if (bytes === undefined || !userinfo) {
                    const stored = await kv.getWithMetadata<SubscriptionMetadata>(key.name);
                    if (stored.value === null) continue;
                    metadata = stored.metadata ?? metadata;
                    bytes = metadata?.bytes ?? encoder.encode(stored.value).byteLength;
                    userinfo = metadata?.userinfo;
                    if (!userinfo) {
                        try { userinfo = subscriptionDetails(stored.value).userinfo; } catch { /* Legacy content may have no quota. */ }
                    }
                }
                subscriptions.set(name, metadata ? { ...metadata, bytes: bytes ?? metadata.bytes, userinfo } : null);
            }
            cursor = page.list_complete ? undefined : page.cursor;
        } while (cursor);
    }
    let cursor: string | undefined;
    do {
        const page = await kv.list({ prefix: libraryPrefix, ...(cursor ? { cursor } : {}) });
        for (const entry of page.keys) {
            const name = entry.name.slice(libraryPrefix.length);
            if (!subscriptions.has(name)) subscriptions.set(name, null);
        }
        cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    const items = await Promise.all([...subscriptions].sort(([a], [b]) => a.localeCompare(b)).map(async ([name, metadata]) => {
        const source = await librarySource(kv, name);
        const attempt = await readFetchAttempt(kv, name, source);
        const health = healthForPool(metadata, attempt, thresholds, Date.now(), source.mode === 'remote' && source.localOnly === true,
            source.mode === 'remote');
        const settings = source.mode === 'remote'
            ? { mode: source.mode, autoRefresh: source.autoRefresh, intervalSeconds: source.intervalSeconds, sourceLabel: new URL(source.url).origin + '/…' }
            : source;
        return { name, ...settings, ...libraryMetrics(metadata, attempt), localOnly: health.localOnly, health,
            bytes: metadata?.bytes ?? null, updatedAt: metadata?.updatedAt ?? null, subKey: metadata?.subKey ?? null,
            userinfo: metadata?.userinfo ?? null, accessKey: metadata ? metadata.subKey ?? c.env.ADMIN_KEY ?? masterKey : null };
    }));
    return c.json({ subscriptions: items, count: items.length });
});

kvRoute.get('/desk/sub/:name', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.param('name'));
    const [snapshot, source] = await Promise.all([readStoredSubscription(kv, name), librarySource(kv, name)]);
    if (snapshot.value === null && source.mode === 'manual') throw new HTTPException(404, { message: '该条目不存在。' });
    const attempt = await readFetchAttempt(kv, name, source);
    return c.json({ name, ...source, localOnly: source.mode === 'remote' && (source.localOnly || attempt?.state === 'LOCAL_REQUIRED'),
        ...(source.mode === 'manual' ? { content: snapshot.value, userinfo: snapshot.metadata?.userinfo } : {}),
        nodes: snapshot.metadata?.nodes ?? null });
});

kvRoute.put('/desk/sub/:name', async c => {
    const { kv, masterKey } = await authorizeAdmin(c);
    const result = await saveLibraryItem(kv, subscriptionName(c.req.param('name')), await jsonInput(c, 8 * 1024 * 1024));
    return c.json({ ...result, accessKey: result.subKey ?? c.env.ADMIN_KEY ?? masterKey });
});

kvRoute.post('/desk/sub/:name/refresh', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.param('name'));
    return c.json(await refreshLibraryItem(kv, name, await librarySource(kv, name)));
});

kvRoute.post('/desk/sub/:name/sync-key', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.param('name'));
    const [source, snapshot] = await Promise.all([librarySource(kv, name), readStoredSubscription(kv, name)]);
    if (source.mode === 'manual' && snapshot.value === null) throw new HTTPException(404, { message: '该节点池不存在。' });
    return c.json({ token: await createSyncKey(kv, name) });
});

kvRoute.post('/desk/sub/:name/sync', async c => {
    privateKvHeaders(c);
    const name = subscriptionName(c.req.param('name'));
    const token = c.req.header('X-Pool-Sync-Key');
    const kv = c.env.SUB_KV;
    if (!kv) throw new HTTPException(503, { message: '订阅库尚未配置。' });
    if (token === undefined) await authorizeAdmin(c);
    else if (!await verifySyncKey(kv, name, token)) throw new HTTPException(401, { message: '节点池同步密钥无效。' });
    const [source, previous] = await Promise.all([librarySource(kv, name), readStoredSubscription(kv, name)]);
    if (source.mode === 'manual' && previous.value === null) throw new HTTPException(404, { message: '该节点池不存在。' });
    const body = await readSubscriptionBody(c.req.raw.body);
    const metadata = await saveHostedSubscription(kv, name, body, c.req.header('Subscription-Userinfo'), undefined, 'local');
    return c.json({ name, ...libraryMetrics(metadata) });
});

kvRoute.delete('/desk/sub/:name', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.param('name'));
    if ((await listProfiles(kv)).some(profile => profile.slots.some(slot => slot.mode === 'once' && slot.storedName === name))) {
        throw new HTTPException(409, { message: '该节点池仍被档案引用。请先解除关联。' });
    }
    // Deleting both prefixes also prevents an older snapshot reappearing.
    await kv.delete('sub:' + name);
    await kv.delete('subscription:' + name);
    await deleteLibrarySettings(kv, name);
    return c.json({ name, deleted: true });
});

kvRoute.post('/desk/sub/:name/password', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.param('name'));
    const data = await jsonInput(c);
    const subKey = validatePassword(data.newPassword);
    if (/AGE-SECRET-KEY-1/i.test(subKey)) throw new HTTPException(400, { message: '请勿上传 Age 私钥。' });
    const stored = await readStoredSubscription(kv, name);
    if (stored.value === null) throw new HTTPException(404, { message: '尚未固化这个订阅。' });
    const metadata = stored.metadata ?? { ...subscriptionDetails(stored.value), bytes: encoder.encode(stored.value).byteLength, updatedAt: new Date().toISOString() };
    const atomic = kv as Partial<AtomicNamespace>;
    if (atomic.updateCredential) await atomic.updateCredential('sub:' + name, subKey);
    else await kv.put('sub:' + name, stored.value, { metadata: { ...metadata, subKey } });
    return c.json({ name, subKey, accessKey: subKey });
});

async function serveSubscription(c: Context<AppBindings>, rawName: string) {
    privateKvHeaders(c);
    const kv = c.env.SUB_KV;
    const masterKey = await getMasterKey(c.env);
    if (!kv || !masterKey) throw new HTTPException(503, { message: 'KV 管理服务尚未配置。' });
    const name = subscriptionName(rawName);
    const stored = await readStoredSubscription(kv, name);
    const key = providedKey(c);
    const allowed = matchesKey(key, masterKey) || (stored.metadata?.subKey
        ? matchesKey(key, stored.metadata.subKey) : matchesKey(key, c.env.ADMIN_KEY));
    if (!allowed) throw new HTTPException(401, { message: '订阅密码无效。' });
    if (stored.value === null) throw new HTTPException(404, { message: '尚未固化这个订阅。' });
    let userinfo = stored.metadata?.userinfo?.trim();
    // Backwards compatibility for snapshots saved before userinfo was persisted.
    if (!userinfo) {
        try { userinfo = subscriptionDetails(stored.value).userinfo; } catch { /* Preserve legacy content as-is. */ }
    }
    if (userinfo) {
        c.header('subscription-userinfo', userinfo);
    }
    c.header('Content-Type', stored.metadata?.contentType ?? 'text/plain; charset=UTF-8');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(stored.value);
}

kvRoute.get('/kv/sub/:name', c => serveSubscription(c, c.req.param('name')));
kvRoute.get('/assets/:file', c => {
    const file = c.req.param('file');
    return file.endsWith('.js') ? serveSubscription(c, file.slice(0, -3)) : emptySite404(c);
});
