import type { Context } from 'hono';
import type { AppBindings } from '../bindings';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { JSON_SCHEMA, load } from 'js-yaml';
import { base64Decode } from 'cloudflare-tools';
import { safeEqualString } from '../shared/adminKey';

export const kvRoute = new Hono<AppBindings>();
const maximumBytes = 8 * 1024 * 1024;
const encoder = new TextEncoder();

interface SubscriptionMetadata {
    nodes: number;
    bytes: number;
    updatedAt: string;
    contentType: string;
}

function authorize(c: Context<AppBindings>): KVNamespace {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    if (!c.env.ADMIN_KEY || !c.env.SUBSCRIPTION_KV) {
        throw new HTTPException(503, { message: 'KV 管理服务尚未配置。' });
    }
    const key = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? c.req.query('key') ?? '';
    if (!safeEqualString(key, c.env.ADMIN_KEY)) throw new HTTPException(401, { message: 'ADMIN_KEY 无效。' });
    return c.env.SUBSCRIPTION_KV;
}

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

async function fetchSubscription(source: string): Promise<string> {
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
        if (!response.body) throw new HTTPException(422, { message: '上游订阅内容为空。' });
        const reader = response.body.getReader();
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
    } catch (error) {
        if (error instanceof HTTPException) throw error;
        throw new HTTPException(502, { message: signal.aborted ? '抓取上游订阅超时。' : '无法连接上游订阅。' });
    }
}

function subscriptionDetails(body: string): { nodes: number; contentType: string } {
    let config: unknown;
    try { config = load(body, { schema: JSON_SCHEMA }); } catch { /* Try share links below. */ }
    if (config && typeof config === 'object' && 'proxies' in config) {
        const proxies = (config as { proxies: unknown }).proxies;
        if (Array.isArray(proxies) && proxies.length && proxies.every(node => node && typeof node === 'object'
            && typeof node.name === 'string' && node.name && typeof node.type === 'string' && node.type
            && typeof node.server === 'string' && node.server && Number.isInteger(Number(node.port))
            && Number(node.port) > 0 && Number(node.port) <= 65535)) {
            return { nodes: proxies.length, contentType: 'text/yaml; charset=UTF-8' };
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

kvRoute.get('/kv/fetch', async c => {
    const kv = authorize(c);
    const name = subscriptionName(c.req.query('name'));
    const source = c.req.query('url');
    if (!source || source.length > 16_384) throw new HTTPException(400, { message: '请提供有效的临时订阅链接。' });
    const body = await fetchSubscription(source);
    const details = subscriptionDetails(body);
    const metadata: SubscriptionMetadata = {
        ...details, bytes: encoder.encode(body).byteLength, updatedAt: new Date().toISOString()
    };
    await kv.put('subscription:' + name, body, { metadata });
    return c.json({ name, nodes: metadata.nodes, bytes: metadata.bytes, updatedAt: metadata.updatedAt });
});

kvRoute.get('/kv/sub/:name', async c => {
    const kv = authorize(c);
    const name = subscriptionName(c.req.param('name'));
    const stored = await kv.getWithMetadata<SubscriptionMetadata>('subscription:' + name);
    if (stored.value === null) throw new HTTPException(404, { message: '尚未固化这个订阅。' });
    c.header('Content-Type', stored.metadata?.contentType ?? 'text/plain; charset=UTF-8');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(stored.value);
});
