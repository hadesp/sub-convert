import type { AppEnv } from '../../src/bindings';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';

const app = createApp({ repo: null });
const origin = 'https://blog.52052009.xyz';
const fallbackMaster = 'test-fallback-master';
const master = 'test-current-master';

afterEach(() => vi.unstubAllGlobals());

interface Entry {
    value: string | ArrayBuffer;
    metadata?: { contentType: string; size: number; updatedAt: string; subKey: string };
}

function setup() {
    const records = new Map<string, Entry>([
        ['sys:admin_key', { value: master }],
        ['sub:existing', { value: 'existing subscription' }]
    ]);
    const kv = {
        get: vi.fn(async (key: string) => records.get(key)?.value ?? null),
        put: vi.fn(async (key: string, value: ArrayBuffer, options: { metadata: Entry['metadata'] }) => {
            records.set(key, { value, metadata: options.metadata });
        }),
        getWithMetadata: vi.fn(async (key: string, type?: 'stream') => {
            const record = records.get(key);
            if (!record) return { value: null, metadata: null };
            const value = type === 'stream' ? new Blob([record.value]).stream() : record.value;
            return { value, metadata: record.metadata ?? null };
        }),
        list: vi.fn(async ({ prefix, cursor, limit = 1 }: { prefix: string; cursor?: string; limit?: number }) => {
            const matching = [...records.keys()].filter(key => key.startsWith(prefix)).sort();
            const start = Number(cursor || 0);
            const end = start + limit;
            return {
                keys: matching.slice(start, end).map(name => ({ name, metadata: records.get(name)?.metadata })),
                list_complete: end >= matching.length,
                cursor: String(end)
            };
        }),
        delete: vi.fn(async (key: string) => { records.delete(key); })
    };

    const env: AppEnv = { ADMIN_KEY: fallbackMaster, SUB_KV: kv as unknown as KVNamespace };
    const request = (path: string, options?: RequestInit) => app.fetch(new Request(origin + path, options), env);
    const login = (password = master, path = '/tv/login') => request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
    });
    const upload = (localName: string, content: string, headers: HeadersInit, filename?: string, subKey?: string) => {
        const body = new FormData();
        body.set('file', new Blob([content]), localName);
        if (filename !== undefined) body.set('filename', filename);
        if (subKey !== undefined) body.set('subKey', subKey);
        return request('/tv/upload', { method: 'POST', headers, body });
    };
    return { request, login, upload, records, kv };
}

function sessionCookie(response: Response): string {
    return response.headers.get('Set-Cookie')!.split(';')[0];
}

describe('tv file hosting', () => {
    it('gates the page and APIs with a session scoped to /tv and signed with the current master', async () => {
        const { request, login, records } = setup();
        const publicPage = await request(`/tv?key=${master}`);
        expect(publicPage.status).toBe(200);
        expect(publicPage.headers.get('Cache-Control')).toBe('no-store');
        expect(publicPage.headers.get('Referrer-Policy')).toBe('same-origin');
        const publicHtml = await publicPage.text();
        expect(publicHtml).toContain('action="/tv/login"');
        expect(publicHtml).not.toContain('tv-upload-form');

        expect((await request('/tv/list')).status).toBe(401);
        expect((await request('/tv/upload', { method: 'POST' })).status).toBe(401);
        expect((await request('/tv/file/example.txt', { method: 'DELETE' })).status).toBe(401);
        expect((await login(fallbackMaster)).status).toBe(401);
        const failedForm = await request('/tv/login', {
            method: 'POST', body: new URLSearchParams({ password: 'wrong' })
        });
        expect(failedForm.status).toBe(401);
        expect(failedForm.headers.get('Referrer-Policy')).toBe('same-origin');
        expect((await request('/tv/login', {
            method: 'POST', headers: { Origin: 'https://elsewhere.example' }, body: new URLSearchParams({ password: master })
        })).status).toBe(403);

        const loggedIn = await request('/tv/login', { method: 'POST', body: new URLSearchParams({ password: master }) });
        expect(loggedIn.status).toBe(303);
        expect(loggedIn.headers.get('Location')).toBe('/tv');
        expect(loggedIn.headers.get('Set-Cookie')).toMatch(/^tv_session=v1\./);
        for (const attribute of ['Path=/tv', 'HttpOnly', 'Secure', 'SameSite=Strict']) {
            expect(loggedIn.headers.get('Set-Cookie')).toContain(attribute);
        }
        const cookie = sessionCookie(loggedIn);
        const adminPage = await request('/tv', { headers: { Cookie: cookie } });
        expect(adminPage.headers.get('Referrer-Policy')).toBe('same-origin');
        const adminHtml = await adminPage.text();
        expect(adminHtml).toContain('tv-upload-form');
        expect(adminHtml).toContain('credentials: \'same-origin\'');
        expect(adminHtml).not.toContain(master);
        expect((await request('/tv/list', { headers: { Cookie: cookie } })).status).toBe(200);
        expect((await request('/tv/file/example.txt', {
            method: 'DELETE', headers: { Cookie: cookie, Origin: 'https://elsewhere.example' }
        })).status).toBe(403);

        const deskCookie = sessionCookie(await login(master, '/desk/login'));
        const deskPage = await request('/desk', { headers: { Cookie: deskCookie } });
        expect(deskPage.headers.get('Referrer-Policy')).toBe('same-origin');
        expect(await deskPage.text()).toContain('<meta name="referrer" content="same-origin">');
        expect((await request('/tv/list', { headers: { Cookie: deskCookie.replace('site_session=', 'tv_session=') } })).status).toBe(401);
        expect((await request('/desk/list', { headers: { Cookie: cookie.replace('tv_session=', 'site_session=') } })).status).toBe(401);
        const logout = await request('/tv/logout', { method: 'POST', headers: { Cookie: cookie } });
        expect(logout.headers.get('Set-Cookie')).toMatch(/^tv_session=; Max-Age=0;.*Path=\/tv$/);

        records.set('sys:admin_key', { value: 'rotated-master' });
        expect((await request('/tv/list', { headers: { Cookie: cookie } })).status).toBe(401);
    });

    it.each<{ name: string; headers: Record<string, string>; status: number }>([
        { name: 'matching origin', headers: { Origin: origin }, status: 200 },
        { name: 'matching referer without origin', headers: { Referer: `${origin}/tv` }, status: 200 },
        { name: 'same-origin fetch without referer', headers: { 'Sec-Fetch-Site': 'same-origin' }, status: 200 },
        { name: 'user-initiated fetch', headers: { 'Sec-Fetch-Site': 'none' }, status: 200 },
        { name: 'client without origin metadata', headers: {}, status: 200 },
        {
            name: 'foreign origin despite same-origin fetch metadata',
            headers: { Origin: 'https://elsewhere.example', Referer: `${origin}/tv`, 'Sec-Fetch-Site': 'same-origin' },
            status: 403
        },
        { name: 'opaque origin', headers: { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' }, status: 403 },
        { name: 'foreign referer without origin', headers: { Referer: 'https://elsewhere.example' }, status: 403 },
        { name: 'malformed referer', headers: { Referer: '/tv', 'Sec-Fetch-Site': 'same-origin' }, status: 403 },
        { name: 'different origin on the same site', headers: { 'Sec-Fetch-Site': 'same-site' }, status: 403 },
        { name: 'cross-site fetch', headers: { 'Sec-Fetch-Site': 'cross-site' }, status: 403 }
    ])('checks $name on both management APIs', async ({ headers, status }) => {
        const { request, login } = setup();
        for (const path of ['/tv', '/desk']) {
            const cookie = sessionCookie(await login(master, `${path}/login`));
            const response = await request(`${path}/list`, { headers: { Cookie: cookie, ...headers } });
            expect(response.status).toBe(status);
        }
    });

    it('uploads exact bytes, lists only TV files across KV pages, and deletes by file name', async () => {
        const { request, login, upload, records, kv } = setup();
        const cookie = sessionCookie(await login());
        const content = '#EXTM3U\n#EXTINF:-1,频道\nhttps://example.com/live\n';
        const subKey = '节目 +&%';
        const created = await upload('original.m3u', content, { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' }, 'jsyd.m3u', subKey);
        expect(created.status).toBe(201);
        const detail = await created.json();
        expect(detail).toMatchObject({ filename: 'jsyd.m3u', size: new TextEncoder().encode(content).byteLength });
        expect(detail.url).toBe(`${origin}/tv/raw/jsyd.m3u?v=%E8%8A%82%E7%9B%AE+%2B%26%25`);
        expect(records.get('tvfile:jsyd.m3u')?.metadata).toEqual({
            size: detail.size, subKey, contentType: 'application/vnd.apple.mpegurl; charset=utf-8', updatedAt: detail.updatedAt
        });

        expect((await upload('another.json', '{}', { 'X-Key': master })).status).toBe(201);
        const listed = await request('/tv/list', { headers: { Authorization: `Bearer ${master}` } });
        expect((await listed.json()).files.map((item: { filename: string }) => item.filename).sort()).toEqual(['another.json', 'jsyd.m3u']);

        const read = await request(new URL(detail.url).pathname + new URL(detail.url).search, { headers: { Origin: 'https://lunatv.example' } });
        expect(read.status).toBe(200);
        expect(read.headers.get('Content-Type')).toBe('application/vnd.apple.mpegurl; charset=utf-8');
        expect(read.headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(read.headers.get('Cache-Control')).toBe('no-store');
        expect(await read.text()).toBe(content);

        const head = await request(`/tv/raw/jsyd.m3u?key=${master}`, { method: 'HEAD' });
        expect(head.status).toBe(200);
        expect(head.headers.get('Content-Type')).toBe(read.headers.get('Content-Type'));
        expect(head.headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(await head.text()).toBe('');
        expect((await request('/tv/raw/jsyd.m3u', { headers: { Cookie: cookie } })).status).toBe(401);
        expect((await request(`/tv/raw/jsyd.m3u?v=${fallbackMaster}`)).status).toBe(401);

        expect((await request('/tv/file/jsyd.m3u', { method: 'DELETE', headers: { Cookie: cookie } })).status).toBe(200);
        expect(kv.delete).toHaveBeenCalledWith('tvfile:jsyd.m3u');
        expect(records.has('sub:existing')).toBe(true);
        expect((await request(`/tv/raw/jsyd.m3u?v=${master}`)).status).toBe(404);
        expect((await (await request(`/tv/list?key=${master}`)).json()).files).toHaveLength(1);
    });

    it.each([
        ['live.m3u8', 'application/vnd.apple.mpegurl; charset=utf-8'],
        ['settings.JSON', 'application/json; charset=utf-8'],
        ['readme.txt', 'text/plain; charset=utf-8']
    ])('serves %s with the correct MIME type and a stable generated key', async (filename, contentType) => {
        const { request, upload } = setup();
        const first = await upload(filename, 'first', { 'X-Key': master });
        const file = await first.json();
        const url = new URL(file.url);
        expect(url.searchParams.get('v')).toMatch(/^[\w-]{32}$/);
        expect(url.searchParams.get('v')).not.toBe(master);
        const updated = await upload(filename, 'updated', { 'X-Key': master });
        expect((await updated.json()).url).toBe(file.url);
        const response = await request(url.pathname + url.search);
        expect(response.headers.get('Content-Type')).toBe(contentType);
        expect(await response.text()).toBe('updated');
    });

    it('rejects invalid names, unsupported extensions and oversized bodies before a KV write', async () => {
        const { request, upload, kv } = setup();
        for (const filename of ['../bad.m3u', 'a/b.json', '中文.m3u8', 'bad name.txt', 'bad.js', 'bad.txt\n']) {
            expect((await upload('original.m3u', 'data', { 'X-Key': master }, filename)).status).toBe(400);
        }
        const large = await request('/tv/upload', {
            method: 'POST', body: 'x', headers: { 'X-Key': master, 'Content-Length': '9000000' }
        });
        expect(large.status).toBe(413);
        expect(kv.put).not.toHaveBeenCalled();
    });
});

const ottEntry = 'http://ott.mobaibox.com/start';
const webPlayer = 'https://tv.52052009.xyz';
const proxyPath = (url: string, key = master, parameter = 'v') =>
    `/tv/proxy?${new URLSearchParams({ [parameter]: key, url })}`;

function unpackProxyLink(link: string) {
    const parsed = new URL(link);
    expect(parsed.origin).toBe(origin);
    expect(parsed.pathname).toBe('/tv/proxy');
    return parsed.searchParams.get('url');
}

describe('tv hls proxy', () => {
    it('authenticates a file key from a later KV page and rewrites links relative to the redirected playlist', async () => {
        const { request, upload } = setup();
        await upload('a.txt', 'test', { 'X-Key': master }, undefined, 'first-key');
        const key = 'playlist + key';
        await upload('z.m3u', '#EXTM3U', { 'X-Key': master }, undefined, key);
        const playlist = `${[
            '#EXTM3U',
            'child/stream.m3u8?token=1&quality=hd',
            '#EXT-X-KEY:METHOD=AES-128,URI="../keys/key.bin"',
            '#EXT-X-MAP:URI="/video/init.mp4",BYTERANGE="240@0"',
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="audio.m3u8"',
            '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://stream-key"',
            'https://haimen-tv-hls.cm.jstv.com/chunk.ts'
        ].join('\r\n')}\r\n`;
        const fetch = vi.fn<typeof globalThis.fetch>()
            .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: '/latest/streams/main.m3u8' } }))
            .mockResolvedValueOnce(new Response(playlist));
        vi.stubGlobal('fetch', fetch);

        const response = await request(proxyPath(ottEntry, key, 'key'), {
            headers: { Origin: webPlayer, Authorization: 'not forwarded', Cookie: 'not=forwarded' }
        });
        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toBe('application/vnd.apple.mpegurl; charset=utf-8');
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        const lines = (await response.text()).split('\r\n');
        expect(lines[0]).toBe('#EXTM3U');
        expect(unpackProxyLink(lines[1])).toBe('http://ott.mobaibox.com/latest/streams/child/stream.m3u8?token=1&quality=hd');
        expect(new URL(lines[1]).searchParams.get('v')).toBe(key);
        expect(lines.slice(2, 5).map(line => unpackProxyLink(line.match(/URI="([^"]+)"/)![1]))).toEqual([
            'http://ott.mobaibox.com/latest/keys/key.bin',
            'http://ott.mobaibox.com/video/init.mp4',
            'http://ott.mobaibox.com/latest/streams/audio.m3u8'
        ]);
        expect(lines[5]).toContain('URI="skd://stream-key"');
        expect(unpackProxyLink(lines[6])).toBe('https://haimen-tv-hls.cm.jstv.com/chunk.ts');
        expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
            ottEntry, 'http://ott.mobaibox.com/latest/streams/main.m3u8'
        ]);
        for (const [, options] of fetch.mock.calls) {
            expect(options?.redirect).toBe('manual');
            expect(Object.fromEntries(new Headers(options?.headers))).toEqual({ 'user-agent': 'okhttp/3.12.13' });
        }
    });

    it('detects a playlist with split signature bytes and uses the reported response URL', async () => {
        const { request } = setup();
        const body = new ReadableStream({
            start(controller) {
                const bytes = new TextEncoder().encode('\uFEFF#EXTM3U\nrelative.ts\n');
                controller.enqueue(bytes.subarray(0, 2));
                controller.enqueue(bytes.subarray(2, 5));
                controller.enqueue(bytes.subarray(5));
                controller.close();
            }
        });
        const upstream = new Response(body, { headers: { 'Content-Type': 'application/octet-stream' } });
        Object.defineProperty(upstream, 'url', { value: 'http://ott.mobaibox.com/final/playlist' });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(upstream));

        const response = await request(proxyPath(ottEntry));
        expect(response.headers.get('Content-Type')).toBe('application/vnd.apple.mpegurl; charset=utf-8');
        expect(unpackProxyLink((await response.text()).split('\n')[1])).toBe('http://ott.mobaibox.com/final/relative.ts');
    });

    it('detects a playlist by mpegurl content type before inspecting its body', async () => {
        const { request } = setup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
            '#EXTM3U\nrelative.ts\n', { headers: { 'Content-Type': 'audio/x-mpegurl' } }
        )));
        const response = await request(proxyPath(ottEntry));
        expect(response.headers.get('Content-Type')).toBe('application/vnd.apple.mpegurl; charset=utf-8');
        expect(unpackProxyLink((await response.text()).split('\n')[1])).toBe('http://ott.mobaibox.com/relative.ts');
    });

    it('starts streaming a segment before the upstream finishes and drops unrelated response headers', async () => {
        const { request } = setup();
        const first = new Uint8Array(188).fill(0x47);
        let finish = () => {};
        const ready = new Promise<void>(resolve => {
            finish = resolve;
        });
        const stream = new ReadableStream<Uint8Array>({
            start(controller) { controller.enqueue(first); },
            async pull(controller) {
                await ready;
                controller.enqueue(new Uint8Array([1, 2, 3]));
                controller.close();
            }
        });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, {
            headers: { 'Content-Type': 'video/mp2t', 'Set-Cookie': 'external=1' }
        })));

        try {
            const response = await request(proxyPath('http://ott.mobaibox.com/video.ts'));
            expect(response.status).toBe(200);
            expect(response.headers.get('Content-Type')).toBe('video/mp2t');
            expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
            expect(response.headers.get('Set-Cookie')).toBeNull();
            const reader = response.body!.getReader();
            expect((await reader.read()).value).toEqual(first);
            finish();
            expect((await reader.read()).value).toEqual(new Uint8Array([1, 2, 3]));
            expect((await reader.read()).done).toBe(true);
        } finally {
            finish();
        }
    });

    it('supports Range preflight and passes through partial media responses', async () => {
        const { request, kv } = setup();
        const preflight = await request('/tv/proxy', {
            method: 'OPTIONS',
            headers: { Origin: webPlayer, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'Range' }
        });
        expect(preflight.status).toBe(204);
        expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Range');
        expect(kv.get).not.toHaveBeenCalled();

        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(new Uint8Array([2, 3]), {
            status: 206, headers: { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes 2-3/8' }
        }));
        vi.stubGlobal('fetch', fetch);
        const response = await request(proxyPath('http://ott.mobaibox.com/chunk.mp4'), {
            headers: { Origin: webPlayer, Range: 'bytes=2-3' }
        });
        expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Range')).toBe('bytes=2-3');
        expect(response.status).toBe(206);
        expect(response.headers.get('Content-Range')).toBe('bytes 2-3/8');
        expect(response.headers.get('Access-Control-Expose-Headers')).toContain('Content-Range');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([2, 3]));
    });

    it('rejects invalid keys and destinations without contacting them', async () => {
        const { request } = setup();
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        expect((await request('/tv/proxy')).status).toBe(401);
        expect((await request(proxyPath(ottEntry, 'wrong-key'))).status).toBe(401);
        expect((await request(proxyPath(ottEntry, fallbackMaster))).status).toBe(401);
        expect((await request(proxyPath('ftp://ott.mobaibox.com/manifest'))).status).toBe(400);

        for (const target of [
            'http://127.0.0.1/',
            'https://ott.mobaibox.com.example/',
            'https://ott.mobaibox.com:8080/live',
            'https://user@ott.mobaibox.com/live',
            `${origin}/tv`
        ]) {
            expect((await request(proxyPath(target))).status).toBe(403);
        }
        expect(fetch).not.toHaveBeenCalled();
    });

    it('blocks an untrusted redirect before following it', async () => {
        const { request } = setup();
        const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } }));
        vi.stubGlobal('fetch', fetch);
        expect((await request(proxyPath(ottEntry))).status).toBe(403);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('returns a CORS-enabled timeout when an upstream does not send response headers', async () => {
        const { request } = setup();
        vi.useFakeTimers();
        try {
            let begin = () => {};
            const started = new Promise<void>(resolve => {
                begin = resolve;
            });
            vi.stubGlobal('fetch', vi.fn((_url, init: RequestInit) => new Promise((_resolve, reject) => {
                init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
                begin();
            })));
            const pending = request(proxyPath(ottEntry), { headers: { Origin: webPlayer } });
            await started;
            await vi.advanceTimersByTimeAsync(12_000);
            const response = await pending;
            expect(response.status).toBe(504);
            expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps raw channel lists unchanged unless requested to rewrite', async () => {
        const { request, upload } = setup();
        const key = 'viewer+';
        const channel = 'http://ott.mobaibox.com/live?id=1&source=t';
        const original = ['#EXTM3U', '#EXTINF:-1,测试', channel, '', '# other', 'relative.m3u8', ''].join('\r\n');
        await upload('watch.m3u', original, { 'X-Key': master }, undefined, key);
        await upload('watch.txt', original, { 'X-Key': master }, undefined, key);

        const raw = `/tv/raw/watch.m3u?key=${encodeURIComponent(key)}`;
        expect(await (await request(raw)).text()).toBe(original);
        const rewritten = await request(`${raw}&proxy=1`);
        expect(rewritten.status).toBe(200);
        const lines = (await rewritten.text()).split('\r\n');
        expect(unpackProxyLink(lines[2])).toBe(channel);
        expect(new URL(lines[2]).searchParams.get('v')).toBe(key);
        expect(lines.filter((_, index) => index !== 2)).toEqual(original.split('\r\n').filter((_, index) => index !== 2));
        expect(await (await request(`${raw.replace('watch.m3u', 'watch.txt')}&proxy=1`)).text()).toBe(original);
        expect((await request('/tv/raw/watch.m3u?proxy=1&v=bad')).status).toBe(401);
    });
});
