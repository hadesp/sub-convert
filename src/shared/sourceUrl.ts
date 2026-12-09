import { HTTPException } from 'hono/http-exception';

export function sourceUrl(value: string | URL): URL {
    const url = URL.parse(String(value));
    const reject = () => new HTTPException(400, { message: '订阅链接需指向公网 HTTP 或 HTTPS 地址。' });
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw reject();
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    if (hostname.startsWith('[')) {
        if (!/^\[[23][\da-f]{3}:/.test(hostname) || /^\[(?:2001:(?:db8|[\da-f]{1,2}|1[\da-f]{2}):|2002:|3fff:)/.test(hostname)) throw reject();
    } else if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
        const [a, b, c] = hostname.split('.').map(Number);
        if (a === 0 || a === 10 || a === 127 || a >= 224
            || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
            || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && c === 0)))
            || (a === 198 && (b === 18 || b === 19))) throw reject();
    } else if (!/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]*$/.test(hostname)
        || /\.(?:localhost|local|lan|internal|test|invalid)$/.test(hostname)) throw reject();
    return url;
}
