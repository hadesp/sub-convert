import { describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { kvLoginPage, kvPage } from '../../src/page/kv';

function runtime(html = kvPage) {
    const elements = new Map<string, any>();
    function element() {
        return { value: '', textContent: '', hidden: false, disabled: false, children: [] as any[], handlers: {} as Record<string, Function>,
            addEventListener(event: string, handler: Function) { this.handlers[event] = handler; },
            append(...items: any[]) { this.children.push(...items); }, replaceChildren(...items: any[]) { this.children = items; }, remove: vi.fn() };
    }
    for (const match of html.matchAll(/\bid="([^"]+)"/g)) elements.set(match[1], element());
    if (elements.has('name')) elements.get('name').value = 'sanyuan';
    const clipboard = { writeText: vi.fn(async () => {}) };
    const fetch = vi.fn(async (url: string, _options?: any) => Response.json(url === '/portal-9x/list'
        ? { subscriptions: [] } : { nodes: 2, bytes: 456, accessKey: 'independent-sub-key' }));
    const location = { origin: 'https://worker.example', reload: vi.fn() };
    const localStorage = { removeItem: vi.fn() };
    const confirm = vi.fn(() => true);
    runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)![1], { document: { getElementById: (id: string) => elements.get(id), createElement: element },
        fetch, navigator: { clipboard }, location, localStorage, confirm, URL });
    return { elements, clipboard, fetch, location, localStorage, confirm };
}

describe('cookie-only KV pages', () => {
    it('submits the login password once and never persists it to localStorage', async () => {
        const { elements, fetch, location, localStorage } = runtime(kvLoginPage);
        elements.get('master-password').value = 'login-test-password';
        await elements.get('login-form').handlers.submit({ preventDefault() {} });
        const [url, options] = fetch.mock.calls[0];
        expect(url).toBe('/portal-9x/login');
        expect(options.credentials).toBe('same-origin');
        expect(JSON.parse(options.body)).toEqual({ password: 'login-test-password' });
        expect(elements.get('master-password').value).toBe('');
        expect(location.reload).toHaveBeenCalledOnce();
        expect(localStorage.removeItem).not.toHaveBeenCalled();
        expect(kvLoginPage).not.toContain('id="subscription-list"');
    });

    it('preserves a pasted URL exactly, creates a password-specific link and copies it', async () => {
        const { elements, fetch, clipboard } = runtime();
        const source = 'https://subscription.example/download?token=fake%2Btoken&flag=clash';
        elements.get('source').value = source;
        elements.get('sub-key').value = 'custom-sub-key';
        await elements.get('fetch-form').handlers.submit({ preventDefault() {} });
        const [, options] = fetch.mock.calls.find(([url]) => url === '/portal-9x/fetch')!;
        expect(JSON.parse(options.body)).toEqual({ name: 'sanyuan', url: source, subKey: 'custom-sub-key' });
        expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
        expect(options.credentials).toBe('same-origin');
        expect(elements.get('result').textContent).toContain('节点数：2');
        expect(elements.get('permanent-link').href).toBe('https://blog.52052009.xyz/assets/sanyuan.js?v=independent-sub-key');
        await elements.get('copy-button').handlers.click();
        expect(clipboard.writeText).toHaveBeenCalledWith(elements.get('permanent-link').href);
    });

    it('shows subscription passwords, changes one and uses the new key for copy and authenticated deletion', async () => {
        const { elements, fetch, clipboard } = runtime();
        fetch.mockImplementation(async (url: string) => Response.json(url === '/portal-9x/list'
            ? { subscriptions: [{ name: 'fastmao', bytes: 123, remainingBytes: 1024 ** 3, subKey: 'first-key', accessKey: 'first-key' }] }
            : { subKey: 'new-key', accessKey: 'new-key', deleted: true }));
        await elements.get('refresh-list').handlers.click();
        const card = elements.get('subscription-list').children[0];
        expect(card.children[1].textContent).toContain('1.00 GB');
        expect(card.children[3].value).toBe('first-key');
        card.children[4].value = 'new-key';
        const [copy, change, remove] = card.children[5].children;
        await change.handlers.click();
        expect(card.children[3].value).toBe('new-key');
        await copy.handlers.click();
        expect(clipboard.writeText).toHaveBeenCalledWith('https://blog.52052009.xyz/assets/fastmao.js?v=new-key');
        await remove.handlers.click();
        expect(fetch).toHaveBeenCalledWith('/portal-9x/sub/fastmao', expect.objectContaining({ method: 'DELETE', credentials: 'same-origin' }));
        expect(card.remove).toHaveBeenCalledOnce();
    });

    it('validates master confirmation, submits password changes and provides logout', async () => {
        const { elements, fetch, location } = runtime();
        elements.get('current-password').value = 'old-master'; elements.get('new-password').value = 'new-master'; elements.get('confirm-password').value = 'mismatch';
        await elements.get('password-form').handlers.submit({ preventDefault() {} });
        expect(elements.get('password-status').textContent).toContain('不一致');
        expect(fetch.mock.calls.some(([url]) => url === '/portal-9x/password')).toBe(false);
        elements.get('confirm-password').value = 'new-master';
        await elements.get('password-form').handlers.submit({ preventDefault() {} });
        const [, options] = fetch.mock.calls.find(([url]) => url === '/portal-9x/password')!;
        expect(JSON.parse(options.body)).toEqual({ oldPassword: 'old-master', newPassword: 'new-master', confirmPassword: 'new-master' });
        expect(elements.get('current-password').value).toBe('');
        await elements.get('logout-button').handlers.click();
        expect(location.reload).toHaveBeenCalledOnce();
    });
});
