import { HTTPException } from 'hono/http-exception';

export const playlistContentType = 'application/vnd.apple.mpegurl; charset=utf-8';
const proxyEndpoint = 'https://blog.52052009.xyz/tv/proxy';
const allowedHosts = new Set(['ott.mobaibox.com', 'haimen-tv-hls.cm.jstv.com']);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const maxRedirects = 8;
const upstreamTimeoutMs = 12_000;
const maxPlaylistBytes = 8 * 1024 * 1024;
const httpUrl = /^https?:\/\//i;
const decoder = new TextDecoder();

function proxyLink(key: string) {
    const prefix = `${proxyEndpoint}?v=${encodeURIComponent(key)}&url=`;
    return (absoluteUrl: string) => prefix + encodeURIComponent(absoluteUrl);
}

export function rewriteChannelList(playlist: string, key: string): string {
    const link = proxyLink(key);
    return playlist.replace(/[^\r\n]+/g, line => {
        const target = line.trim();
        return httpUrl.test(target) ? link(target) : line;
    });
}

function rewriteHls(playlist: string, finalUrl: URL, key: string): string {
    const link = proxyLink(key);
    const base = finalUrl.href;
    const rewriteUri = (uri: string) => {
        if (!URL.canParse(uri, base)) return uri;
        const target = new URL(uri, base);
        return httpUrl.test(target.href) ? link(target.href) : uri;
    };
    return playlist.replace(/[^\r\n]+/g, line => {
        const entry = line.trim();
        if (entry.startsWith('#EXT-X-')) {
            return line.replace(/([:,]\s*URI=")([^"]+)(")/g, (_, prefix: string, uri: string, quote: string) =>
                prefix + rewriteUri(uri) + quote);
        }
        if (!entry || entry.startsWith('#')) return line;
        return rewriteUri(entry);
    });
}

function validateTarget(target: URL): URL {
    // Never send authenticated viewers' requests to a caller-controlled DNS name or IP.
    if (!httpUrl.test(target.href) || !allowedHosts.has(target.hostname)
        || target.username || target.password || target.port) {
        throw new HTTPException(403, { message: '直播上游地址不在允许范围内。' });
    }
    target.hash = '';
    return target;
}

async function fetchUpstream(target: URL, method: 'GET' | 'HEAD', range?: string) {
    const headers = new Headers({ 'User-Agent': 'okhttp/3.12.13' });
    if (range && /^bytes=(?:\d+-\d*|-\d+)$/.test(range)) headers.set('Range', range);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), upstreamTimeoutMs);
    try {
        let current = target;
        for (let redirects = 0; redirects <= maxRedirects; redirects++) {
            const response = await fetch(current, { method, headers, redirect: 'manual', signal: controller.signal });
            if (!redirectStatuses.has(response.status)) {
                return { response, finalUrl: new URL(response.url || current.href) };
            }
            const location = response.headers.get('Location');
            await response.body?.cancel();
            if (!location || !URL.canParse(location, current.href)) {
                throw new HTTPException(502, { message: '直播上游重定向地址无效。' });
            }
            current = validateTarget(new URL(location, current));
        }
        throw new HTTPException(502, { message: '直播上游重定向次数过多。' });
    } catch (error) {
        if (error instanceof HTTPException) throw error;
        if (controller.signal.aborted) throw new HTTPException(504, { message: '直播上游连接超时。' });
        throw new HTTPException(502, { message: '无法连接直播上游。' });
    } finally {
        clearTimeout(timer);
    }
}

async function sniffPlaylist(body: ReadableStream<Uint8Array>) {
    // Inspect just enough bytes for a UTF-8 BOM and the playlist marker.
    const [probe, stream] = body.tee();
    const reader = probe.getReader();
    const prefix = new Uint8Array(10);
    let offset = 0;
    try {
        while (offset < prefix.length) {
            const { done, value } = await reader.read();
            if (done) break;
            const bytes = value.subarray(0, prefix.length - offset);
            prefix.set(bytes, offset);
            offset += bytes.length;
        }
        return { isPlaylist: decoder.decode(prefix.subarray(0, offset)).startsWith('#EXTM3U'), stream };
    } catch (error) {
        void stream.cancel(error).catch(() => {});
        throw error;
    } finally {
        // The tee's other branch stays open for streaming or playlist processing.
        void reader.cancel().catch(() => {});
    }
}

async function readPlaylist(stream: ReadableStream<Uint8Array>): Promise<string> {
    const text = new TextDecoder();
    const reader = stream.getReader();
    let size = 0;
    let playlist = '';
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return playlist + text.decode();
            size += value.byteLength;
            if (size > maxPlaylistBytes) {
                await reader.cancel();
                throw new HTTPException(502, { message: '直播播放列表超过 8 MiB。' });
            }
            playlist += text.decode(value, { stream: true });
        }
    } finally {
        reader.releaseLock();
    }
}

export async function proxyHls(request: Request, source: string | undefined, key: string): Promise<Response> {
    if (!source || !httpUrl.test(source) || !URL.canParse(source)) {
        throw new HTTPException(400, { message: '需要有效的 HTTP 或 HTTPS 直播地址。' });
    }
    const target = validateTarget(new URL(source));
    const method = request.method === 'HEAD' ? 'HEAD' : 'GET';
    const { response, finalUrl } = await fetchUpstream(target, method, request.headers.get('Range') ?? undefined);
    const type = response.headers.get('Content-Type');
    const headers = new Headers({
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': 'default-src \'none\'; sandbox',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
    });
    if (type) headers.set('Content-Type', type);
    for (const name of ['Accept-Ranges', 'Content-Range']) {
        const value = response.headers.get(name);
        if (value) headers.set(name, value);
    }

    const body = response.body;
    const declaredPlaylist = /mpegurl/i.test(type ?? '') || /\.m3u8/i.test(finalUrl.href);
    if (method === 'HEAD' && declaredPlaylist && response.ok) headers.set('Content-Type', playlistContentType);
    if (!body || !response.ok || response.status === 206 || method === 'HEAD') {
        return new Response(body, { status: response.status, headers });
    }
    const { isPlaylist, stream } = declaredPlaylist ? { isPlaylist: true, stream: body } : await sniffPlaylist(body);
    if (isPlaylist) {
        const playlist = await readPlaylist(stream);
        headers.set('Content-Type', playlistContentType);
        headers.delete('Accept-Ranges');
        headers.delete('Content-Range');
        return new Response(rewriteHls(playlist, finalUrl, key), { status: response.status, headers });
    }
    return new Response(stream, { status: response.status, headers });
}
