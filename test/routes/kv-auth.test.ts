import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { getMasterKey } from '../../src/shared/kvAuth';

const app = createApp({ repo: null });
const original = 'original-master-password';
const changed = 'changed-master-password';
const yaml = readFileSync(
  new URL('../fixtures/kv-subscription.yaml', import.meta.url),
  'utf8'
);
function setup() {
  const records = new Map<string, { value: string; metadata?: any }>();
  const kv = {
    get: vi.fn(async (name: string) => records.get(name)?.value ?? null),
    getWithMetadata: vi.fn(
      async (name: string) =>
        records.get(name) ?? { value: null, metadata: null }
    ),
    put: vi.fn(async (name: string, value: string, options?: any) => {
      records.set(name, { value, metadata: options?.metadata });
    }),
    delete: vi.fn(async (name: string) => {
      records.delete(name);
    }),
    list: vi.fn(async ({ prefix }: { prefix: string }) => ({
      keys: [...records]
        .filter(([name]) => name.startsWith(prefix))
        .map(([name, record]) => ({ name, metadata: record.metadata })),
      list_complete: true
    }))
  };
  const env = { ADMIN_KEY: original, SUB_KV: kv } as unknown as Env;
  const request = (
    path: string,
    method = 'GET',
    body?: any,
    headers: Record<string, string> = {}
  ) =>
    app.fetch(
      new Request(`https://worker.example${path}`, {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers
        },
        body: body ? JSON.stringify(body) : undefined
      }),
      env
    );
  const login = async (password = original) => {
    const response = await request('/desk/login', 'POST', { password });
    expect(response.status).toBe(200);
    return response.headers.get('Set-Cookie')!.split(';')[0];
  };
  return { records, kv, env, request, login };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('kV master authentication and sessions', () => {
  it.each([
    '/kv',
    '/kv/login',
    '/portal-9x',
    '/portal-9x/login',
    '/shortUrl',
    '/unknown',
    '/unknown/nested',
    '/assets/missing.css'
  ])('returns a generic empty-site 404 for %s', async (path) => {
    const { request } = setup();
    const response = await request(path);
    expect(response.status).toBe(404);
    const html = await response.text();
    expect(html).toContain('404 Not Found');
    expect(html).not.toMatch(/Clash|订阅|KV|portal-9x|hadesp/i);
  });
  it('prefers the dynamic master, falls back to env and never admits the old env key as administrator', async () => {
    const { env, records, request, login } = setup();
    expect(await getMasterKey(env)).toBe(original);
    records.set('sys:admin_key', { value: changed });
    expect(await getMasterKey(env)).toBe(changed);
    expect(
      (await request('/desk/login', 'POST', { password: original })).status
    ).toBe(401);
    expect((await request(`/desk/list?key=${original}`)).status).toBe(401);
    expect(
      (await request('/desk/list', 'GET', undefined, { 'X-Key': changed }))
        .status
    ).toBe(200);
    expect(await login(changed)).toMatch(/^site_session=v1\./);
  });

  it('gates the entire backend on a valid signed cookie and issues all required cookie attributes', async () => {
    const { request, login } = setup();
    const publicPage = await request(`/desk?key=${original}`);
    expect(await publicPage.text()).not.toContain('id="fetch-form"');
    const response = await request('/desk/login', 'POST', {
      password: original
    });
    const setCookie = response.headers.get('Set-Cookie')!;
    for (const attribute of [
      'HttpOnly',
      'Secure',
      'SameSite=Strict',
      'Path=/desk',
      'Max-Age=604800'
    ])
      expect(setCookie).toContain(attribute);
    expect(setCookie).not.toContain(original);
    const cookie = await login();
    const page = await request('/desk', 'GET', undefined, { Cookie: cookie });
    const html = await page.text();
    expect(html).toContain('id="fetch-form"');
    expect(html).toContain('id="password-form"');
    expect(html).not.toContain(original);
    expect(
      (await request('/desk/list', 'GET', undefined, { Cookie: cookie }))
        .status
    ).toBe(200);
    const forged = `${cookie.slice(0, -2)}XX`;
    expect(
      (await request('/desk/list', 'GET', undefined, { Cookie: forged }))
        .status
    ).toBe(401);
    expect(
      await (
        await request('/desk', 'GET', undefined, { Cookie: forged })
      ).text()
    ).not.toContain('id="fetch-form"');
  });

  it('changes the master only after verifying the old password, refreshes login and invalidates old cookies/keys', async () => {
    const { request, login, records } = setup();
    const cookie = await login();
    const bad = await request(
      '/desk/password',
      'POST',
      { oldPassword: 'wrong', newPassword: changed },
      { Cookie: cookie }
    );
    expect(bad.status).toBe(401);
    expect(records.has('sys:admin_key')).toBe(false);
    const change = await request(
      '/desk/password',
      'POST',
      { oldPassword: original, newPassword: changed, confirmPassword: changed },
      { Cookie: cookie }
    );
    expect(change.status).toBe(200);
    expect(records.get('sys:admin_key')?.value).toBe(changed);
    const refreshed = change.headers.get('Set-Cookie')!.split(';')[0];
    expect(
      (await request('/desk/list', 'GET', undefined, { Cookie: refreshed }))
        .status
    ).toBe(200);
    expect(
      (await request('/desk/list', 'GET', undefined, { Cookie: cookie }))
        .status
    ).toBe(401);
    expect((await request(`/desk/list?key=${original}`)).status).toBe(401);
    expect(
      (await request('/desk/login', 'POST', { password: original })).status
    ).toBe(401);
    expect((await request(`/desk/list?key=${changed}`)).status).toBe(200);
  });

  it('expires sessions after seven days, clears logout and rejects cross-site cookie mutations', async () => {
    const { request, login, records } = setup();
    const cookie = await login();
    const csrf = await request(
      '/desk/password',
      'POST',
      { oldPassword: original, newPassword: changed },
      { Cookie: cookie, Origin: 'https://other.example' }
    );
    expect(csrf.status).toBe(403);
    expect(records.has('sys:admin_key')).toBe(false);
    const logout = await request('/desk/logout', 'POST', undefined, {
      Cookie: cookie
    });
    expect(logout.headers.get('Set-Cookie')).toContain('Max-Age=0');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 7 * 86400_000 + 1000);
    expect(
      (await request('/desk/list', 'GET', undefined, { Cookie: cookie }))
        .status
    ).toBe(401);
  });

  it('rejects unauthenticated management, malformed passwords and failed confirmations without writes', async () => {
    const { request, kv } = setup();
    expect(
      (
        await request('/desk/password', 'POST', {
          oldPassword: original,
          newPassword: changed
        })
      ).status
    ).toBe(401);
    expect(
      (await request('/desk/login', 'POST', { password: 'wrong' })).status
    ).toBe(401);
    for (const data of [
      { newPassword: '' },
      { newPassword: changed, confirmPassword: 'mismatch' }
    ]) {
      expect(
        (
          await request(`/desk/password?key=${original}`, 'POST', {
            oldPassword: original,
            ...data
          })
        ).status
      ).toBe(400);
    }
    expect(kv.put).not.toHaveBeenCalled();
  });
});

describe('independent subscription passwords and legacy compatibility', () => {
  it('serves assets as authenticated subscriptions via v or key and keeps quota headers unambiguous', async () => {
    const { records, request } = setup();
    const userinfo = 'upload=0; download=100; total=1000; expire=1900000000';
    records.set('sub:sanyuan', {
      value: yaml,
      metadata: { subKey: 'asset-key', userinfo }
    });
    for (const parameter of ['v', 'key'])
      for (const method of ['GET', 'HEAD']) {
        const response = await request(
          `/assets/sanyuan.js?${parameter}=asset-key`,
          method
        );
        expect(response.status).toBe(200);
        expect(response.headers.get('subscription-userinfo')).toBe(userinfo);
        expect(response.headers.has('Access-Control-Expose-Headers')).toBe(
          false
        );
        expect(await response.text()).toBe(method === 'HEAD' ? '' : yaml);
      }
    expect((await request('/assets/sanyuan.js?v=wrong')).status).toBe(401);
    expect((await request(`/assets/sanyuan.js?key=${original}`)).status).toBe(
      200
    );
    expect((await request('/kv/sub/sanyuan?key=asset-key')).status).toBe(200);
  });
  it('keeps both existing sanyuan and fastmao links working after a master change, including HEAD/userinfo', async () => {
    const { records, request } = setup();
    records.set('sys:admin_key', { value: changed });
    const info = 'upload=0; download=100; total=1000; expire=1900000000';
    for (const [prefix, name] of [
      ['sub:', 'fastmao'],
      ['subscription:', 'sanyuan']
    ]) {
      records.set(prefix + name, { value: yaml, metadata: { userinfo: info } });
      for (const key of [original, changed])
        for (const method of ['GET', 'HEAD']) {
          const response = await request(`/kv/sub/${name}?key=${key}`, method);
          expect(response.status).toBe(200);
          expect(response.headers.get('subscription-userinfo')).toBe(info);
          expect(response.headers.has('Access-Control-Expose-Headers')).toBe(
            false
          );
          const lines = [...response.headers].filter(([k, v]) =>
            /subscription-userinfo/i.test(`${k}: ${v}`)
          );
          expect(lines).toHaveLength(1);
          expect(await response.text()).toBe(method === 'HEAD' ? '' : yaml);
        }
      expect((await request(`/kv/sub/${name}?key=wrong`)).status).toBe(401);
    }
  });

  it('auto-generates keys for new subscriptions, preserves them on refresh, and accepts explicit independent passwords', async () => {
    const { request, login, records } = setup();
    const cookie = await login();
    const source =
      'https://subscription.example/download?token=synthetic%2Bvalue&flag=clash';
    const fetch = vi.fn(async () => new Response(yaml));
    vi.stubGlobal('fetch', fetch);
    const create = (subKey?: string) =>
      request(
        '/desk/fetch',
        'POST',
        { name: 'newsub', url: source, subKey },
        { Cookie: cookie }
      );
    const response = await create();
    expect(response.status).toBe(200);
    const data = (await response.json()) as any;
    expect(data.subKey).toMatch(/^[\w-]{32}$/);
    expect(records.get('sub:newsub')!.metadata.subKey).toBe(data.subKey);
    expect(String(fetch.mock.calls[0][0])).toBe(source);
    expect((await request(`/kv/sub/newsub?key=${data.subKey}`)).status).toBe(
      200
    );
    expect((await request(`/desk/list?key=${data.subKey}`)).status).toBe(401);
    expect((await create('')).status).toBe(200);
    expect(records.get('sub:newsub')!.metadata.subKey).toBe(data.subKey);
    expect((await create('custom-sub-password')).status).toBe(200);
    expect((await request(`/kv/sub/newsub?key=${data.subKey}`)).status).toBe(
      401
    );
    expect(
      (await request('/kv/sub/newsub?key=custom-sub-password')).status
    ).toBe(200);
    records.set('sys:admin_key', { value: changed });
    expect((await request(`/kv/sub/newsub?key=${original}`)).status).toBe(401);
    expect((await request(`/kv/sub/newsub?key=${changed}`)).status).toBe(200);
  });

  it('changes one subscription password without modifying its body, quota, other subscriptions or the master', async () => {
    const { records, request, login } = setup();
    const metadata = {
      nodes: 1,
      bytes: 129,
      updatedAt: '2026-12-08T00:00:00Z',
      userinfo: 'total=1000',
      subKey: 'old-sub-key'
    };
    records.set('subscription:fastmao', { value: yaml, metadata });
    records.set('sub:sanyuan', {
      value: yaml,
      metadata: { ...metadata, subKey: 'sanyuan-key' }
    });
    const cookie = await login();
    expect(
      (
        await request('/desk/sub/fastmao/password', 'POST', {
          newPassword: 'updated-sub-key'
        })
      ).status
    ).toBe(401);
    const response = await request(
      '/desk/sub/fastmao/password',
      'POST',
      { newPassword: 'updated-sub-key' },
      { Cookie: cookie }
    );
    expect(response.status).toBe(200);
    expect(records.get('sub:fastmao')).toEqual({
      value: yaml,
      metadata: { ...metadata, subKey: 'updated-sub-key' }
    });
    expect(records.get('sub:sanyuan')!.metadata.subKey).toBe('sanyuan-key');
    expect(records.has('sys:admin_key')).toBe(false);
    expect((await request('/kv/sub/fastmao?key=old-sub-key')).status).toBe(401);
    expect((await request('/kv/sub/fastmao?key=updated-sub-key')).status).toBe(
      200
    );
    const list = await request('/desk/list', 'GET', undefined, {
      Cookie: cookie
    });
    expect(
      ((await list.json()) as any).subscriptions.find(
        (s: any) => s.name === 'fastmao'
      ).accessKey
    ).toBe('updated-sub-key');
  });

  it('refreshes an old subscription with a blank password without breaking its original access key', async () => {
    const { records, request } = setup();
    records.set('sys:admin_key', { value: changed });
    records.set('subscription:sanyuan', {
      value: yaml,
      metadata: { userinfo: 'total=100' }
    });
    const response = await app.fetch(
      new Request('https://worker.example/desk/fetch?name=sanyuan', {
        method: 'POST',
        headers: { 'X-Key': changed },
        body: yaml
      }),
      {
        ADMIN_KEY: original,
        SUB_KV: {
          get: async (name: string) => records.get(name)?.value ?? null,
          getWithMetadata: async (name: string) =>
            records.get(name) ?? { value: null, metadata: null },
          put: async (name: string, value: string, options: any) => {
            records.set(name, { value, metadata: options.metadata });
          }
        }
      } as any
    );
    expect(response.status).toBe(200);
    expect(records.get('sub:sanyuan')!.metadata.subKey).toBeUndefined();
    expect((await request(`/kv/sub/sanyuan?key=${original}`)).status).toBe(200);
  });
});
