import type { Context } from 'hono';
import type { AppBindings } from '../bindings';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { emptySite404 } from '../shared/notFound';
import { JSON_SCHEMA, load } from 'js-yaml';
import { base64Decode } from 'cloudflare-tools';
import { authorizeAdmin, clearAdminSession, getMasterKey, matchesKey, privateKvHeaders, providedKey,
    randomSubscriptionKey, sameOrigin, setAdminSession, validatePassword } from '../shared/kvAuth';
import { summarizeUserinfo, userinfoFromNodeNames } from '../shared/subscriptionUserinfo';

export const kvRoute = new Hono<AppBindings>();
const maximumBytes = 8 * 1024 * 1024;
const encoder = new TextEncoder();

interface SubscriptionMetadata {
    nodes: number;
    bytes: number;
    updatedAt: string;
    contentType: string;
    userinfo?: string;
    subKey?: string;
}

async function jsonInput(c: Context<AppBindings>): Promise<Record<string, unknown>> {
    const text = await readSubscriptionBody(c.req.raw.body);
    if (encoder.encode(text).byteLength > 16_384) throw new HTTPException(413, { message: '请求内容过大。' });
    try {
        const value = JSON.parse(text);
        if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { /* Reject malformed JSON without echoing secrets. */ }
    throw new HTTPException(400, { message: '请求需为 JSON 对象。' });
}

kvRoute.post('/portal-9x/login', async c => {
    privateKvHeaders(c); sameOrigin(c);
    const master = await getMasterKey(c.env);
    if (!c.env.SUB_KV || !master) throw new HTTPException(503, { message: 'KV 管理服务尚未配置。' });
    const data = await jsonInput(c);
    if (typeof data.password !== 'string' || !matchesKey(data.password, master)) throw new HTTPException(401, { message: '主密码错误。' });
    await setAdminSession(c, master);
    return c.json({ ok: true });
});

kvRoute.post('/portal-9x/logout', c => {
    privateKvHeaders(c); sameOrigin(c); clearAdminSession(c);
    return c.json({ ok: true });
});

kvRoute.post('/portal-9x/password', async c => {
    const { kv, masterKey } = await authorizeAdmin(c);
    const data = await jsonInput(c);
    if (typeof data.oldPassword !== 'string' || !matchesKey(data.oldPassword, masterKey)) throw new HTTPException(401, { message: '当前主密码错误。' });
    const password = validatePassword(data.newPassword, 8);
    if (data.confirmPassword !== undefined && data.confirmPassword !== password) throw new HTTPException(400, { message: '两次新密码不一致。' });
    await kv.put('sys:admin_key', password);
    await setAdminSession(c, password);
    return c.json({ ok: true });
});

function subscriptionName(value: string | undefined): string {
    if (!value || !/^[\p{L}\p{N}_-]{1,64}$/u.test(value)) {
        throw new HTTPException(400, { message: '订阅名需为 1～64 个字母、数字、下划线或连字符。' });
    }
    return value;
}

function sourceUrl(value: string): URL {
    let url: URL;
    try { url = new URL(value); } catch { throw new HTTPException(400, { message: '临时订阅链接无效。' }); }
    const hostname = url.hostname.toLowerCase();
    let publicHost = /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]*$/i.test(hostname)
        && !/\.(?:localhost|local|lan|internal|test|invalid)$/i.test(hostname);
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)) {
        const [a, b] = hostname.split('.').map(Number);
        publicHost = a > 0 && a !== 10 && a !== 127 && a < 224
            && !(a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254
                || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0)
                || a === 198 && (b === 18 || b === 19));
    }
    if (hostname.startsWith('[')) {
        publicHost = /^\[[23][\da-f]{3}:/i.test(hostname) && !/^\[2001:db8:/i.test(hostname);
    }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !publicHost) {
        throw new HTTPException(400, { message: '临时订阅链接需指向公网 HTTP 或 HTTPS 地址。' });
    }
    return url;
}

async function readSubscriptionBody(body: ReadableStream<Uint8Array> | null): Promise<string> {
    if (!body) throw new HTTPException(422, { message: '订阅内容为空。' });
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maximumBytes) {
            await reader.cancel();
            throw new HTTPException(413, { message: '订阅内容超过 8 MiB。' });
        }
        text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
}

async function fetchSubscription(source: string): Promise<{ body: string; userinfo?: string }> {
    let url = sourceUrl(source);
    const signal = AbortSignal.timeout(20_000);
    let response: Response;
    try {
        for (let redirects = 0; ; redirects++) {
            response = await fetch(url, {
                headers: { 'User-Agent': 'clash.meta', Accept: 'application/yaml, text/yaml, text/plain, */*', 'Cache-Control': 'no-store' },
                redirect: 'manual', signal, cf: { cacheTtlByStatus: { '200-599': -1 } }
            });
            const location = response.headers.get('location');
            if (response.status < 300 || response.status >= 400 || !location) break;
            await response.body?.cancel();
            if (redirects >= 3) throw new HTTPException(502, { message: '上游订阅重定向次数过多。' });
            url = sourceUrl(new URL(location, url).href);
        }
        if (!response.ok) {
            await response.body?.cancel();
            throw new HTTPException(502, { message: '上游订阅返回 HTTP ' + response.status + '。' });
        }
        return {
            body: await readSubscriptionBody(response.body),
            userinfo: response.headers.get('subscription-userinfo')?.trim() || undefined
        };
    } catch (error) {
        if (error instanceof HTTPException) throw error;
        throw new HTTPException(502, { message: signal.aborted ? '抓取上游订阅超时。' : '无法连接上游订阅。' });
    }
}

function subscriptionDetails(body: string): { nodes: number; contentType: string; userinfo?: string } {
    let config: unknown;
    try { config = load(body, { schema: JSON_SCHEMA }); } catch { /* Try share links below. */ }
    if (config && typeof config === 'object' && 'proxies' in config) {
        const proxies = (config as { proxies: unknown }).proxies;
        if (Array.isArray(proxies) && proxies.length && proxies.every(node => node && typeof node === 'object'
            && typeof node.name === 'string' && node.name && typeof node.type === 'string' && node.type
            && typeof node.server === 'string' && node.server && Number.isInteger(Number(node.port))
            && Number(node.port) > 0 && Number(node.port) <= 65535)) {
            return { nodes: proxies.length, contentType: 'text/yaml; charset=UTF-8', userinfo: userinfoFromNodeNames(proxies.map(node => node.name)) };
        }
        throw new HTTPException(422, { message: '订阅没有有效的 proxies 节点列表。' });
    }
    let text = body.trim();
    if (/^[a-z\d+/_=\s-]+$/i.test(text)) {
        try { text = base64Decode(text.replaceAll('-', '+').replaceAll('_', '/').replace(/\s/g, '')); } catch { /* Reject below. */ }
    }
    const links = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (links.length && links.every(link => /^(?:ss|ssr|vmess|vless|trojan|anytls|hysteria2?|hy2|tuic):\/\/.+/i.test(link))) {
        return { nodes: links.length, contentType: 'text/plain; charset=UTF-8' };
    }
    throw new HTTPException(422, { message: '上游响应不是有效的节点订阅。' });
}

async function saveSubscription(c: Context<AppBindings>, kv: KVNamespace, name: string, body: string, upstreamUserinfo?: string, requestedSubKey?: unknown) {
    const details = subscriptionDetails(body);
    const previous = await readStoredSubscription(kv, name);
    const subKey = requestedSubKey !== undefined && requestedSubKey !== '' ? validatePassword(requestedSubKey)
        : previous.metadata?.subKey ?? (previous.value === null ? randomSubscriptionKey() : undefined);
    const metadata: SubscriptionMetadata = {
        ...details, userinfo: upstreamUserinfo || details.userinfo, ...(subKey ? { subKey } : {}),
        bytes: encoder.encode(body).byteLength, updatedAt: new Date().toISOString()
    };
    await kv.put('sub:' + name, body, { metadata });
    return c.json({ name, nodes: metadata.nodes, bytes: metadata.bytes, updatedAt: metadata.updatedAt,
        subKey: subKey ?? null, accessKey: subKey ?? c.env.ADMIN_KEY ?? await getMasterKey(c.env) });
}

kvRoute.get('/portal-9x/fetch', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.query('name'));
    const source = c.req.query('url');
    if (!source || source.length > 16_384) throw new HTTPException(400, { message: '请提供有效的临时订阅链接。' });
    const { body, userinfo } = await fetchSubscription(source);
    return saveSubscription(c, kv, name, body, userinfo, c.req.query('subKey'));
});

// Manual upload: POST /kv/fetch?name=... with the unmodified YAML as the request body.
kvRoute.post('/portal-9x/fetch', async c => {
    const { kv } = await authorizeAdmin(c);
    if (c.req.header('Content-Type')?.includes('application/json')) {
        const data = await jsonInput(c);
        const name = subscriptionName(typeof data.name === 'string' ? data.name : undefined);
        if (typeof data.url !== 'string' || !data.url || data.url.length > 16_384) throw new HTTPException(400, { message: '请提供有效的临时订阅链接。' });
        const { body, userinfo } = await fetchSubscription(data.url);
        return saveSubscription(c, kv, name, body, userinfo, data.subKey);
    }
    const name = subscriptionName(c.req.query('name'));
    return saveSubscription(c, kv, name, await readSubscriptionBody(c.req.raw.body), undefined, c.req.query('subKey'));
});

async function readStoredSubscription(kv: KVNamespace, name: string) {
    const current = await kv.getWithMetadata<SubscriptionMetadata>('sub:' + name);
    return current.value !== null ? current : kv.getWithMetadata<SubscriptionMetadata>('subscription:' + name);
}

kvRoute.get('/portal-9x/list', async c => {
    const { kv, masterKey } = await authorizeAdmin(c);
    const subscriptions = new Map<string, Record<string, unknown>>();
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
                subscriptions.set(name, { name, bytes, updatedAt: metadata?.updatedAt ?? null,
                    subKey: metadata?.subKey ?? null, accessKey: metadata?.subKey ?? c.env.ADMIN_KEY ?? masterKey,
                    userinfo: userinfo ?? null, ...summarizeUserinfo(userinfo) });
            }
            cursor = page.list_complete ? undefined : page.cursor;
        } while (cursor);
    }
    const items = [...subscriptions.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return c.json({ subscriptions: items, count: items.length });
});

kvRoute.delete('/portal-9x/sub/:name', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.param('name'));
    // Deleting both prefixes also prevents an older snapshot reappearing.
    await kv.delete('sub:' + name);
    await kv.delete('subscription:' + name);
    return c.json({ name, deleted: true });
});

kvRoute.post('/portal-9x/sub/:name/password', async c => {
    const { kv } = await authorizeAdmin(c);
    const name = subscriptionName(c.req.param('name'));
    const data = await jsonInput(c);
    const subKey = validatePassword(data.newPassword);
    const stored = await readStoredSubscription(kv, name);
    if (stored.value === null) throw new HTTPException(404, { message: '尚未固化这个订阅。' });
    const metadata = stored.metadata ?? { ...subscriptionDetails(stored.value), bytes: encoder.encode(stored.value).byteLength, updatedAt: new Date().toISOString() };
    await kv.put('sub:' + name, stored.value, { metadata: { ...metadata, subKey } });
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
