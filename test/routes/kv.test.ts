import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { createApp } from '../../src/app';
import { kvPage } from '../../src/page/kv';

const app = createApp({ repo: null });
const key = 'synthetic-admin-key';
const source = 'https://subscription.example/download?token=fake%2Btoken&flag=clash';
const yaml = readFileSync(new URL('../fixtures/kv-subscription.yaml', import.meta.url), 'utf8');

function environment() {
    const records = new Map<string, { value: string; metadata: any }>();
    const put = vi.fn(async (name, value, options) => { records.set(name, { value, metadata: options.metadata }); });
    const env = { ADMIN_KEY: key, SUBSCRIPTION_KV: {
        put,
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
        const record = records.get('subscription:sanyuan')!;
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
        records.set('subscription:sanyuan', { value: yaml, metadata: {} });
        vi.stubGlobal('fetch', vi.fn(async () => new Response('token=do-not-expose', { status: 403 })));
        const response = await app.fetch(fetchRequest(), env);
        expect(response.status).toBe(502);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        const body = await response.text();
        expect(body).toContain('403');
        expect(body).not.toMatch(/do-not-expose|subscription\.example|fake%2Btoken/);
        expect(records.get('subscription:sanyuan')!.value).toBe(yaml);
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
            expect(records.get('subscription:sanyuan')!.value).toBe(body);
        }
    });
});

function pageRuntime(storageFails = false) {
    const elements = new Map<string, any>();
    const values: Record<string, string> = { name: 'sanyuan', 'admin-key': '', source: '' };
    for (const id of ['fetch-form', 'fetch-button', 'result', 'link-panel', 'permanent-link', 'copy-button', 'copy-status', 'key-status', ...Object.keys(values)]) {
        elements.set(id, { value: values[id] ?? '', textContent: '', hidden: id === 'link-panel', disabled: false,
            handlers: {} as Record<string, Function>, addEventListener(event: string, handler: Function) { this.handlers[event] = handler; } });
    }
    const storage = new Map([['sub-convert-kv-admin-key', key]]);
    const localStorage = {
        getItem: (name: string) => { if (storageFails) throw Error('storage disabled'); return storage.get(name) ?? null; },
        setItem: vi.fn((name: string, value: string) => { if (storageFails) throw Error('storage disabled'); storage.set(name, value); }),
        removeItem: vi.fn((name: string) => { storage.delete(name); })
    };
    const clipboard = { writeText: vi.fn(async () => {}) };
    const fetch = vi.fn(async () => new Response(JSON.stringify({ nodes: 2, bytes: 456 })));
    const script = kvPage.match(/<script>([\s\S]*?)<\/script>/)![1];
    runInNewContext(script, { document: { getElementById: (id: string) => elements.get(id) },
        localStorage, navigator: { clipboard }, fetch, URL, location: { origin: 'https://worker.example' } });
    return { elements, storage, localStorage, clipboard, fetch };
}

describe('inline KV page interactions', () => {
    it('restores the key, encodes the raw URL exactly once, renders counts and copies the permanent URL', async () => {
        const { elements, storage, fetch, clipboard } = pageRuntime();
        expect(elements.get('admin-key').value).toBe(key);
        const nextKey = 'new+key&value';
        elements.get('admin-key').value = nextKey;
        elements.get('admin-key').handlers.input();
        expect(storage.get('sub-convert-kv-admin-key')).toBe(nextKey);
        elements.get('source').value = source;
        await elements.get('fetch-form').handlers.submit({ preventDefault() {} });
        const requested = new URL(fetch.mock.calls[0][0], 'https://worker.example');
        expect(requested.pathname).toBe('/kv/fetch');
        expect(requested.searchParams.get('url')).toBe(source);
        expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer ' + nextKey);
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
