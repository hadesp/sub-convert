import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { createApp } from '../../src/app';
import { kvPage } from '../../src/page/kv';

const app = createApp({ repo: null });
const key = 'synthetic-admin-key';
const source = 'https://subscription.example/download?token=fake%2Btoken&flag=clash';
const yaml = readFileSync(new URL('../fixtures/kv-subscription.yaml', import.meta.url), 'utf8');
const infoYaml = yaml.replace('日本 01', '"📊 剩余流量: 149.85 GB / 150.10 GB"')
    + yaml.replace('proxies:\n', '').replace('日本 01', '"🕒 到期时间: 2027-01-07 01:49"');
const inferredUserinfo = 'upload=0; download=268435456; total=161168647782; expire=1799257740';

function environment() {
    const records = new Map<string, { value: string; metadata: any }>();
    const put = vi.fn(async (name, value, options) => { records.set(name, { value, metadata: options.metadata }); });
    const env = { ADMIN_KEY: key, SUB_KV: {
        put,
        delete: vi.fn(async name => { records.delete(name); }),
        list: vi.fn(async ({ prefix }) => ({ keys: [...records].filter(([name]) => name.startsWith(prefix))
            .map(([name, record]) => ({ name, metadata: record.metadata })), list_complete: true })),
        getWithMetadata: vi.fn(async name => records.get(name) ?? { value: null, metadata: null })
    } } as unknown as Env;
    return { env, records, put };
}

function fetchRequest(url = source, providedKey = key) {
    return new Request('https://worker.example/kv/fetch?' + new URLSearchParams({ name: 'sanyuan', url }), {
        headers: { Authorization: 'Bearer ' + providedKey }
    });
}

afterEach(() => vi.unstubAllGlobals());

describe('KV subscription routes', () => {
    it('serves the inline page with exactly three inputs and no external resources', async () => {
        const response = await app.fetch(new Request('https://worker.example/kv'), {} as Env);
        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toContain('text/html');
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        const body = await response.text();
        expect(body.match(/<input /g)).toHaveLength(3);
        expect(body).toContain('value="sanyuan"');
        expect(body).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
    });

    it('stores the exact subscription and serves it through the permanent authenticated URL', async () => {
        const { env, records, put } = environment();
        const fetch = vi.fn(async () => new Response(yaml));
        vi.stubGlobal('fetch', fetch);
        const response = await app.fetch(fetchRequest(), env);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ name: 'sanyuan', nodes: 1, bytes: new TextEncoder().encode(yaml).length });
        expect(String(fetch.mock.calls[0][0])).toBe(source);
        const record = records.get('sub:sanyuan')!;
        expect(record.value).toBe(yaml);
        expect(JSON.stringify(record.metadata)).not.toContain('token');
        expect(put).toHaveBeenCalledTimes(1);
        const saved = await app.fetch(new Request('https://worker.example/kv/sub/sanyuan?key=' + key), env);
        expect(saved.status).toBe(200);
        expect(saved.headers.get('Cache-Control')).toBe('no-store');
        expect(saved.headers.get('Content-Type')).toContain('text/yaml');
        expect(await saved.text()).toBe(yaml);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('requires authorization before fetching or reading stored subscriptions', async () => {
        const { env, put } = environment();
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        expect((await app.fetch(fetchRequest(source, 'wrong'), env)).status).toBe(401);
        expect((await app.fetch(new Request('https://worker.example/kv/sub/sanyuan'), env)).status).toBe(401);
        expect((await app.fetch(fetchRequest(), {} as Env)).status).toBe(503);
        expect((await app.fetch(new Request('https://worker.example/kv/sub/missing?key=' + key), env)).status).toBe(404);
        expect(fetch).not.toHaveBeenCalled();
        expect(put).not.toHaveBeenCalled();
    });

    it('preserves a previous snapshot on upstream errors and hides source credentials in errors', async () => {
        const { env, records, put } = environment();
        records.set('sub:sanyuan', { value: yaml, metadata: {} });
        vi.stubGlobal('fetch', vi.fn(async () => new Response('token=do-not-expose', { status: 403 })));
        const response = await app.fetch(fetchRequest(), env);
        expect(response.status).toBe(502);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        const body = await response.text();
        expect(body).toContain('403');
        expect(body).not.toMatch(/do-not-expose|subscription\.example|fake%2Btoken/);
        expect(records.get('sub:sanyuan')!.value).toBe(yaml);
        expect(put).not.toHaveBeenCalled();
    });

    it('rejects HTML, invalid nodes and private redirect destinations without writing KV', async () => {
        const { env, put } = environment();
        for (const body of ['<html>Access denied</html>', 'proxies: []', 'proxies: [{name: broken}]']) {
            vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
            expect((await app.fetch(fetchRequest(), env)).status).toBe(422);
        }
        const fetch = vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/private' } }));
        vi.stubGlobal('fetch', fetch);
        expect((await app.fetch(fetchRequest(), env)).status).toBe(400);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(put).not.toHaveBeenCalled();
    });

    it('counts plain and base64 share links while preserving the original bytes', async () => {
        const { env, records } = environment();
        const links = 'vless://00000000-0000-4000-8000-000000000001@node.example:443?security=tls#JP\n' +
            'trojan://synthetic@node.example:443#US';
        for (const body of [links, Buffer.from(links).toString('base64')]) {
            vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
            const response = await app.fetch(fetchRequest(), env);
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({ nodes: 2, bytes: Buffer.byteLength(body) });
            expect(records.get('sub:sanyuan')!.value).toBe(body);
        }
    });

    it('stores the case-insensitive upstream userinfo header in metadata and returns it on GET and HEAD', async () => {
        const { env, records } = environment();
        const upstreamUserinfo = 'upload=123; download=456; total=107374182400; expire=1900000000';
        vi.stubGlobal('fetch', vi.fn(async () => new Response(infoYaml, { headers: { 'SuBsCrIpTiOn-UsErInFo': upstreamUserinfo } })));
        expect((await app.fetch(fetchRequest(), env)).status).toBe(200);
        expect(records.get('sub:sanyuan')!.metadata.userinfo).toBe(upstreamUserinfo);
        for (const method of ['GET', 'HEAD']) {
            const response = await app.fetch(new Request('https://worker.example/kv/sub/sanyuan?key=' + key, { method }), env);
            expect(response.status).toBe(200);
            expect(response.headers.get('subscription-userinfo')).toBe(upstreamUserinfo);
            expect(response.headers.has('Access-Control-Expose-Headers')).toBe(false);
            // OpenClash stops at the first header line containing this substring.
            const matchingLines = [...response.headers].map(([name, value]) => name + ': ' + value)
                .filter(line => /subscription-userinfo/i.test(line));
            expect(matchingLines).toEqual(['subscription-userinfo: ' + upstreamUserinfo]);
            expect(response.headers.get('Cache-Control')).toBe('no-store');
            expect(await response.text()).toBe(method === 'HEAD' ? '' : infoYaml);
        }
    });

    it('infers quota and expiry from YAML information nodes when the upstream header is absent or empty', async () => {
        const { env, records } = environment();
        for (const headers of [{}, { 'subscription-userinfo': '   ' }]) {
            vi.stubGlobal('fetch', vi.fn(async () => new Response(infoYaml, { headers })));
            expect((await app.fetch(fetchRequest(), env)).status).toBe(200);
            const record = records.get('sub:sanyuan')!;
            expect(record.metadata.userinfo).toBe(inferredUserinfo);
            expect(record.value).toBe(infoYaml);
            expect(record.metadata.nodes).toBe(2);
        }
    });

    it('supports authenticated manual YAML uploads and persists inferred userinfo without any upstream request', async () => {
        const { env, records, put } = environment();
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const request = (providedKey: string, body = infoYaml) => new Request('https://worker.example/kv/fetch?name=sanyuan', {
            method: 'POST', headers: { Authorization: 'Bearer ' + providedKey, 'Content-Type': 'application/yaml' }, body
        });
        expect((await app.fetch(request('wrong'), env)).status).toBe(401);
        expect(put).not.toHaveBeenCalled();
        expect((await app.fetch(request(key), env)).status).toBe(200);
        expect(records.get('sub:sanyuan')!.metadata.userinfo).toBe(inferredUserinfo);
        expect(records.get('sub:sanyuan')!.value).toBe(infoYaml);
        expect((await app.fetch(request(key, '<html>invalid</html>'), env)).status).toBe(422);
        expect(records.get('sub:sanyuan')!.metadata.userinfo).toBe(inferredUserinfo);
        expect(put).toHaveBeenCalledTimes(1);
        expect(fetch).not.toHaveBeenCalled();
    });

    it('returns inferred userinfo for legacy snapshots on GET and HEAD without altering their bodies', async () => {
        const { env, records, put } = environment();
        records.set('subscription:sanyuan', { value: infoYaml, metadata: { contentType: 'text/yaml; charset=UTF-8' } });
        for (const method of ['GET', 'HEAD']) {
            const response = await app.fetch(new Request('https://worker.example/kv/sub/sanyuan?key=' + key, { method }), env);
            expect(response.headers.get('subscription-userinfo')).toBe(inferredUserinfo);
            expect(await response.text()).toBe(method === 'HEAD' ? '' : infoYaml);
        }
        expect(put).not.toHaveBeenCalled();
    });

    it('does not manufacture quota or expiry for subscriptions without information nodes', async () => {
        const { env, records } = environment();
        vi.stubGlobal('fetch', vi.fn(async () => new Response(yaml)));
        expect((await app.fetch(fetchRequest(), env)).status).toBe(200);
        expect(records.get('sub:sanyuan')!.metadata.userinfo).toBeUndefined();
        const response = await app.fetch(new Request('https://worker.example/kv/sub/sanyuan?key=' + key, { method: 'HEAD' }), env);
        expect(response.headers.has('subscription-userinfo')).toBe(false);
    });

    it('uses the final response header after redirects, including for URI-only subscriptions', async () => {
        const { env, records } = environment();
        const upstreamUserinfo = 'upload=0; download=100; total=1000; expire=1900000000';
        const fetch = vi.fn()
            .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://subscription.example/final', 'subscription-userinfo': 'total=1' } }))
            .mockResolvedValueOnce(new Response('vless://synthetic@node.example:443#JP', { headers: { 'subscription-userinfo': upstreamUserinfo } }));
        vi.stubGlobal('fetch', fetch);
        expect((await app.fetch(fetchRequest(), env)).status).toBe(200);
        expect(records.get('sub:sanyuan')!.metadata.userinfo).toBe(upstreamUserinfo);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('lists canonical and legacy snapshots once with quota, bytes and expiry, without subscription contents', async () => {
        const { env, records } = environment();
        const metadata = { bytes: 512, updatedAt: '2026-12-08T00:00:00.000Z', userinfo: 'upload=10; download=20; total=100; expire=1799257740' };
        records.set('sub:sanyuan', { value: yaml, metadata });
        records.set('subscription:sanyuan', { value: yaml, metadata: { ...metadata, bytes: 999 } });
        records.set('subscription:legacy', { value: infoYaml, metadata: { bytes: 1024 } });
        records.set('other:ignored', { value: yaml, metadata });
        expect((await app.fetch(new Request('https://worker.example/kv/list?key=wrong'), env)).status).toBe(401);
        const response = await app.fetch(new Request('https://worker.example/kv/list?key=' + key), env);
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        const result = await response.json() as any;
        expect(result.count).toBe(2);
        expect(result.subscriptions.find((s: any) => s.name === 'sanyuan')).toMatchObject({ bytes: 512, remainingBytes: 70, expire: 1799257740, expiresAt: '2027-01-06T17:49:00.000Z', updatedAt: metadata.updatedAt });
        expect(result.subscriptions.find((s: any) => s.name === 'legacy').userinfo).toBe(inferredUserinfo);
        expect(JSON.stringify(result)).not.toMatch(/node\.example|synthetic-admin-key|password/);
    });

    it('follows KV list pagination even when a page has no matching keys', async () => {
        const { env } = environment();
        const list = vi.mocked(env.SUB_KV!.list);
        list.mockResolvedValueOnce({ keys: [], list_complete: false, cursor: 'next' } as any)
            .mockResolvedValueOnce({ keys: [{ name: 'sub:last', metadata: { bytes: 1, userinfo: 'total=100' } }], list_complete: true } as any);
        const response = await app.fetch(new Request('https://worker.example/kv/list?key=' + key), env);
        expect((await response.json() as any).count).toBe(1);
        expect(list).toHaveBeenCalledWith({ prefix: 'sub:', cursor: 'next' });
    });

    it('requires authentication for deletion and removes both keys without affecting other subscriptions', async () => {
        const { env, records } = environment();
        for (const name of ['sub:sanyuan', 'subscription:sanyuan', 'sub:keep']) records.set(name, { value: infoYaml, metadata: {} });
        expect((await app.fetch(new Request('https://worker.example/kv/sub/sanyuan', { method: 'DELETE' }), env)).status).toBe(401);
        expect(records.size).toBe(3);
        const response = await app.fetch(new Request('https://worker.example/kv/sub/sanyuan?key=' + key, { method: 'DELETE' }), env);
        expect(await response.json()).toEqual({ name: 'sanyuan', deleted: true });
        expect([...records.keys()]).toEqual(['sub:keep']);
        expect((await app.fetch(new Request('https://worker.example/kv/sub/sanyuan?key=' + key), env)).status).toBe(404);
    });
});

function pageRuntime(storageFails = false) {
    const elements = new Map<string, any>();
    const values: Record<string, string> = { name: 'sanyuan', 'admin-key': '', source: '' };
    function element() {
        return { value: '', textContent: '', hidden: false, disabled: false, children: [] as any[],
            handlers: {} as Record<string, Function>,
            addEventListener(event: string, handler: Function) { this.handlers[event] = handler; },
            append(...items: any[]) { this.children.push(...items); },
            replaceChildren(...items: any[]) { this.children = items; }, remove: vi.fn() };
    }
    for (const id of ['fetch-form', 'fetch-button', 'result', 'link-panel', 'permanent-link', 'copy-button', 'copy-status', 'key-status',
        'refresh-list', 'list-status', 'subscription-list', ...Object.keys(values)]) {
        elements.set(id, { ...element(), value: values[id] ?? '', hidden: id === 'link-panel' });
    }
    const storage = new Map([['sub-convert-kv-admin-key', key]]);
    const localStorage = {
        getItem: (name: string) => { if (storageFails) throw Error('storage disabled'); return storage.get(name) ?? null; },
        setItem: vi.fn((name: string, value: string) => { if (storageFails) throw Error('storage disabled'); storage.set(name, value); }),
        removeItem: vi.fn((name: string) => { storage.delete(name); })
    };
    const clipboard = { writeText: vi.fn(async () => {}) };
    const fetch = vi.fn(async (url: string, _options?: any) => Response.json(url === '/kv/list' ? { subscriptions: [] } : { nodes: 2, bytes: 456 }));
    const confirm = vi.fn(() => true);
    const script = kvPage.match(/<script>([\s\S]*?)<\/script>/)![1];
    runInNewContext(script, { document: { getElementById: (id: string) => elements.get(id), createElement: element },
        localStorage, navigator: { clipboard }, fetch, confirm, URL, location: { origin: 'https://worker.example' } });
    return { elements, storage, localStorage, clipboard, fetch, confirm };
}

describe('inline KV page interactions', () => {
    it('refreshes the list and copies or deletes a snapshot through authenticated requests', async () => {
        const { elements, fetch, clipboard, confirm } = pageRuntime();
        fetch.mockImplementation(async (url: string) => Response.json(url === '/kv/list' ? { subscriptions: [
            { name: 'example', bytes: 123, remainingBytes: 1024 ** 3, expiresAt: '2027-01-01T00:00:00Z', updatedAt: '2026-12-08T00:00:00Z' }
        ] } : { deleted: true }));
        await elements.get('refresh-list').handlers.click();
        const card = elements.get('subscription-list').children[0];
        expect(card.children[0].textContent).toBe('example');
        expect(card.children[1].textContent).toContain('1.00 GB');
        const [copy, remove] = card.children[2].children;
        await copy.handlers.click();
        expect(clipboard.writeText).toHaveBeenCalledWith('https://worker.example/kv/sub/example?key=' + key);
        confirm.mockReturnValueOnce(false);
        await remove.handlers.click();
        expect(card.remove).not.toHaveBeenCalled();
        await remove.handlers.click();
        expect(fetch).toHaveBeenCalledWith('/kv/sub/example', expect.objectContaining({ method: 'DELETE', headers: { Authorization: 'Bearer ' + key } }));
        expect(card.remove).toHaveBeenCalledOnce();
        expect(elements.get('list-status').textContent).toContain('已删除');
    });
    it('restores the key, encodes the raw URL exactly once, renders counts and copies the permanent URL', async () => {
        const { elements, storage, fetch, clipboard } = pageRuntime();
        expect(elements.get('admin-key').value).toBe(key);
        const nextKey = 'new+key&value';
        elements.get('admin-key').value = nextKey;
        elements.get('admin-key').handlers.input();
        expect(storage.get('sub-convert-kv-admin-key')).toBe(nextKey);
        elements.get('source').value = source;
        await elements.get('fetch-form').handlers.submit({ preventDefault() {} });
        const call = fetch.mock.calls.find(([url]) => url.startsWith('/kv/fetch'))!;
        const requested = new URL(call[0], 'https://worker.example');
        expect(requested.pathname).toBe('/kv/fetch');
        expect(requested.searchParams.get('url')).toBe(source);
        expect(call[1].headers.Authorization).toBe('Bearer ' + nextKey);
        expect(elements.get('result').textContent).toContain('节点数：2');
        expect(elements.get('result').textContent).toContain('字节数：456');
        expect(elements.get('link-panel').hidden).toBe(false);
        const permanent = new URL(elements.get('permanent-link').href);
        expect(permanent.pathname).toBe('/kv/sub/sanyuan');
        expect(permanent.searchParams.get('key')).toBe(nextKey);
        await elements.get('copy-button').handlers.click();
        expect(clipboard.writeText).toHaveBeenCalledWith(permanent.href);
        expect(elements.get('fetch-button').disabled).toBe(false);
    });

    it('keeps working when localStorage is blocked and renders errors without HTML injection', async () => {
        const { elements, fetch } = pageRuntime(true);
        elements.get('admin-key').value = key;
        elements.get('source').value = source;
        fetch.mockImplementationOnce(async () => new Response(JSON.stringify({ message: '<b>上游错误</b>' }), { status: 502 }));
        await elements.get('fetch-form').handlers.submit({ preventDefault() {} });
        expect(elements.get('key-status').textContent).toContain('存储不可用');
        expect(elements.get('result').textContent).toBe('抓取失败：<b>上游错误</b>');
        expect(elements.get('result')).not.toHaveProperty('innerHTML');
        expect(elements.get('link-panel').hidden).toBe(true);
        expect(elements.get('fetch-button').disabled).toBe(false);
    });
});
