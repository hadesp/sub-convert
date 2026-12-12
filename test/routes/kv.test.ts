import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';

const app = createApp({ repo: null });
const key = 'synthetic-admin-key';
const source =
  'https://subscription.example/download?token=fake%2Btoken&flag=clash';
const yaml = readFileSync(
  new URL('../fixtures/kv-subscription.yaml', import.meta.url),
  'utf8'
);
const infoYaml =
  yaml.replace('日本 01', '"📊 剩余流量: 149.85 GB / 150.10 GB"') +
  yaml
    .replace(/^proxies:\r?\n/, '')
    .replace('日本 01', '"🕒 到期时间: 2027-01-07 01:49"') +
    yaml.replace(/^proxies:\r?\n/, '');
const inferredUserinfo =
  'upload=0; download=268435456; total=161168647782; expire=1799257740';

function environment() {
  const records = new Map<string, { value: string; metadata: any }>();
  const put = vi.fn(async (name, value, options?: any) => {
    records.set(name, { value, metadata: options?.metadata });
  });
  const env = {
    ADMIN_KEY: key,
    SUB_KV: {
      put,
      libraryPage: vi.fn(async (limit: number, cursor = '') => {
        const names = [
          ...new Set(
            [...records.keys()]
              .filter((k) => /^(?:sub:|subscription:)/.test(k))
              .map((k) => k.replace(/^(?:sub:|subscription:)/, ''))
          )
        ]
          .filter((k) => k > cursor)
          .sort();
        const keys = names
          .slice(0, limit)
          .map((name) => ({
            name,
            metadata: (
              records.get(`sub:${name}`) ?? records.get(`subscription:${name}`)
            )?.metadata
          }));
        return {
          keys,
          list_complete: names.length <= limit,
          cursor: names.length > limit ? keys.at(-1)!.name : ''
        };
      }),
      get: vi.fn(async (name) => records.get(name)?.value ?? null),
      delete: vi.fn(async (name) => {
        records.delete(name);
      }),
      list: vi.fn(async ({ prefix }) => ({
        keys: [...records]
          .filter(([name]) => name.startsWith(prefix))
          .map(([name, record]) => ({ name, metadata: record.metadata })),
        list_complete: true
      })),
      getWithMetadata: vi.fn(
        async (name) => records.get(name) ?? { value: null, metadata: null }
      )
    }
  } as unknown as Env;
  return { env, records, put };
}

function fetchRequest(url = source, providedKey = key) {
  return new Request(
    `https://worker.example/desk/fetch?${new URLSearchParams({ name: 'sanyuan', url })}`,
    {
      headers: { Authorization: `Bearer ${providedKey}` }
    }
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('kV subscription routes', () => {
  it('serves only the login page before authentication and has no external resources', async () => {
    const response = await app.fetch(
      new Request('https://worker.example/desk'),
      {} as Env
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Referrer-Policy')).toBe('same-origin');
    const body = await response.text();
    expect(body.match(/<input /g)).toHaveLength(1);
    expect(body).toContain('id="master-password"');
    expect(body).not.toMatch(
      /id="fetch-form"|id="subscription-list"|id="password-form"/
    );
    expect(body).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
  });

  it('stores the exact subscription and serves it through the permanent authenticated URL', async () => {
    const { env, records, put } = environment();
    const fetch = vi.fn(async () => new Response(yaml));
    vi.stubGlobal('fetch', fetch);
    const response = await app.fetch(fetchRequest(), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      name: 'sanyuan',
      nodes: 1,
      bytes: new TextEncoder().encode(yaml).length
    });
    expect(String(fetch.mock.calls[0][0])).toBe(source);
    const record = records.get('sub:sanyuan')!;
    expect(record.value).toBe(yaml);
    expect(JSON.stringify(record.metadata)).not.toContain('token');
    expect(put).toHaveBeenCalledTimes(1);
    const saved = await app.fetch(
      new Request(`https://worker.example/kv/sub/sanyuan?key=${key}`),
      env
    );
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
    expect((await app.fetch(fetchRequest(source, 'wrong'), env)).status).toBe(
      401
    );
    expect(
      (
        await app.fetch(
          new Request('https://worker.example/kv/sub/sanyuan'),
          env
        )
      ).status
    ).toBe(401);
    expect((await app.fetch(fetchRequest(), {} as Env)).status).toBe(503);
    expect(
      (
        await app.fetch(
          new Request(`https://worker.example/kv/sub/missing?key=${key}`),
          env
        )
      ).status
    ).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it('preserves a previous snapshot on upstream errors and hides source credentials in errors', async () => {
    const { env, records, put } = environment();
    records.set('sub:sanyuan', { value: yaml, metadata: {} });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('token=do-not-expose', { status: 403 }))
    );
    const response = await app.fetch(fetchRequest(), env);
    expect(response.status).toBe(502);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.text();
    expect(body).toContain('403');
    expect(body).not.toMatch(
      /do-not-expose|subscription\.example|fake%2Btoken/
    );
    expect(records.get('sub:sanyuan')!.value).toBe(yaml);
    expect(put).not.toHaveBeenCalled();
  });

  it('rejects HTML, invalid nodes and private redirect destinations without writing KV', async () => {
    const { env, put } = environment();
    for (const body of [
      '<html>Access denied</html>',
      'proxies: []',
      'proxies: [{name: broken}]'
    ]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(body))
      );
      expect((await app.fetch(fetchRequest(), env)).status).toBe(422);
    }
    const fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'http://127.0.0.1/private' }
        })
    );
    vi.stubGlobal('fetch', fetch);
    expect((await app.fetch(fetchRequest(), env)).status).toBe(400);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(put).not.toHaveBeenCalled();
  });

  it('counts plain and base64 share links while preserving the original bytes', async () => {
    const { env, records } = environment();
    const links =
      'vless://00000000-0000-4000-8000-000000000001@node.example:443?security=tls#JP\n' +
      'trojan://synthetic@node.example:443#US';
    for (const body of [links, Buffer.from(links).toString('base64')]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(body))
      );
      const response = await app.fetch(fetchRequest(), env);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        nodes: 2,
        bytes: Buffer.byteLength(body)
      });
      expect(records.get('sub:sanyuan')!.value).toBe(body);
    }
  });

  it('stores the case-insensitive upstream userinfo header in metadata and returns it on GET and HEAD', async () => {
    const { env, records } = environment();
    const upstreamUserinfo =
      'upload=123; download=456; total=107374182400; expire=1900000000';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(infoYaml, {
            headers: { 'SuBsCrIpTiOn-UsErInFo': upstreamUserinfo }
          })
      )
    );
    expect((await app.fetch(fetchRequest(), env)).status).toBe(200);
    expect(records.get('sub:sanyuan')!.metadata.userinfo).toBe(
      upstreamUserinfo
    );
    for (const method of ['GET', 'HEAD']) {
      const response = await app.fetch(
        new Request(`https://worker.example/kv/sub/sanyuan?key=${key}`, {
          method
        }),
        env
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('subscription-userinfo')).toBe(
        upstreamUserinfo
      );
      expect(response.headers.has('Access-Control-Expose-Headers')).toBe(false);
      // OpenClash stops at the first header line containing this substring.
      const matchingLines = [...response.headers]
        .map(([name, value]) => `${name}: ${value}`)
        .filter((line) => /subscription-userinfo/i.test(line));
      expect(matchingLines).toEqual([
        `subscription-userinfo: ${upstreamUserinfo}`
      ]);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.text()).toBe(method === 'HEAD' ? '' : infoYaml);
    }
  });

  it('infers quota and expiry from YAML information nodes when the upstream header is absent or empty', async () => {
    const { env, records } = environment();
    for (const headers of [{}, { 'subscription-userinfo': '   ' }]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(infoYaml, { headers }))
      );
      expect((await app.fetch(fetchRequest(), env)).status).toBe(200);
      const record = records.get('sub:sanyuan')!;
      expect(record.metadata.userinfo).toBe(inferredUserinfo);
      expect(record.value).toBe(infoYaml);
      expect(record.metadata.nodes).toBe(1);
    }
  });

  it('supports authenticated manual YAML uploads and persists inferred userinfo without any upstream request', async () => {
    const { env, records, put } = environment();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const request = (providedKey: string, body = infoYaml) =>
      new Request('https://worker.example/desk/fetch?name=sanyuan', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${providedKey}`,
          'Content-Type': 'application/yaml'
        },
        body
      });
    expect((await app.fetch(request('wrong'), env)).status).toBe(401);
    expect(put).not.toHaveBeenCalled();
    expect((await app.fetch(request(key), env)).status).toBe(200);
    expect(records.get('sub:sanyuan')!.metadata.userinfo).toBe(
      inferredUserinfo
    );
    expect(records.get('sub:sanyuan')!.value).toBe(infoYaml);
    expect(
      (await app.fetch(request(key, '<html>invalid</html>'), env)).status
    ).toBe(422);
    expect(records.get('sub:sanyuan')!.metadata.userinfo).toBe(
      inferredUserinfo
    );
    expect(put).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns inferred userinfo for legacy snapshots on GET and HEAD without altering their bodies', async () => {
    const { env, records, put } = environment();
    records.set('subscription:sanyuan', {
      value: infoYaml,
      metadata: { contentType: 'text/yaml; charset=UTF-8' }
    });
    for (const method of ['GET', 'HEAD']) {
      const response = await app.fetch(
        new Request(`https://worker.example/kv/sub/sanyuan?key=${key}`, {
          method
        }),
        env
      );
      expect(response.headers.get('subscription-userinfo')).toBe(
        inferredUserinfo
      );
      expect(await response.text()).toBe(method === 'HEAD' ? '' : infoYaml);
    }
    expect(put).not.toHaveBeenCalled();
  });

  it('does not manufacture quota or expiry for subscriptions without information nodes', async () => {
    const { env, records } = environment();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(yaml))
    );
    expect((await app.fetch(fetchRequest(), env)).status).toBe(200);
    expect(records.get('sub:sanyuan')!.metadata.userinfo).toBeUndefined();
    const response = await app.fetch(
      new Request(`https://worker.example/kv/sub/sanyuan?key=${key}`, {
        method: 'HEAD'
      }),
      env
    );
    expect(response.headers.has('subscription-userinfo')).toBe(false);
  });

  it('uses the final response header after redirects, including for URI-only subscriptions', async () => {
    const { env, records } = environment();
    const upstreamUserinfo =
      'upload=0; download=100; total=1000; expire=1900000000';
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            Location: 'https://subscription.example/final',
            'subscription-userinfo': 'total=1'
          }
        })
      )
      .mockResolvedValueOnce(
        new Response('vless://synthetic@node.example:443#JP', {
          headers: { 'subscription-userinfo': upstreamUserinfo }
        })
      );
    vi.stubGlobal('fetch', fetch);
    expect((await app.fetch(fetchRequest(), env)).status).toBe(200);
    expect(records.get('sub:sanyuan')!.metadata.userinfo).toBe(
      upstreamUserinfo
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('lists canonical and legacy snapshots once with quota, bytes and expiry, without subscription contents', async () => {
    const { env, records } = environment();
    const metadata = {
      bytes: 512,
      updatedAt: '2026-12-08T00:00:00.000Z',
      userinfo: 'upload=10; download=20; total=100; expire=1799257740'
    };
    records.set('sub:sanyuan', { value: yaml, metadata });
    records.set('subscription:sanyuan', {
      value: yaml,
      metadata: { ...metadata, bytes: 999 }
    });
    records.set('subscription:legacy', {
      value: infoYaml,
      metadata: { bytes: 1024 }
    });
    records.set('other:ignored', { value: yaml, metadata });
    expect(
      (
        await app.fetch(
          new Request('https://worker.example/desk/list?key=wrong'),
          env
        )
      ).status
    ).toBe(401);
    const response = await app.fetch(
      new Request(`https://worker.example/desk/list?key=${key}`),
      env
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const result = (await response.json()) as any;
    expect(result.count).toBe(2);
    expect(
      result.subscriptions.find((s: any) => s.name === 'sanyuan')
    ).toMatchObject({
      bytes: 512,
      remainingBytes: 70,
      expire: 1799257740,
      expiresAt: '2027-01-06T17:49:00.000Z',
      updatedAt: metadata.updatedAt
    });
    expect(
      result.subscriptions.find((s: any) => s.name === 'legacy').bytes
    ).toBe(1024);
    expect(JSON.stringify(result)).not.toMatch(
      /node\.example|"value"|"password"/
    );
  });

  it('returns empty pages and the supplied DO cursor without draining subsequent pages', async () => {
    const { env } = environment();
    const list = vi.mocked((env.SUB_KV! as any).libraryPage);
    list
      .mockResolvedValueOnce({
        keys: [],
        list_complete: false,
        cursor: 'next'
      } as any)
      .mockResolvedValueOnce({
        keys: [
          { name: 'sub:last', metadata: { bytes: 1, userinfo: 'total=100' } }
        ],
        list_complete: true
      } as any);
    const response = await app.fetch(
      new Request(`https://worker.example/desk/list?key=${key}`),
      env
    );
    expect(await response.json()).toMatchObject({
      count: 0,
      cursor: 'next',
      list_complete: false
    });
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith(50, undefined);
  });

  it('requires authentication for deletion and removes both keys without affecting other subscriptions', async () => {
    const { env, records } = environment();
    for (const name of ['sub:sanyuan', 'subscription:sanyuan', 'sub:keep'])
      records.set(name, { value: infoYaml, metadata: {} });
    expect(
      (
        await app.fetch(
          new Request('https://worker.example/desk/sub/sanyuan', {
            method: 'DELETE'
          }),
          env
        )
      ).status
    ).toBe(401);
    expect(records.size).toBe(3);
    const response = await app.fetch(
      new Request(`https://worker.example/desk/sub/sanyuan?key=${key}`, {
        method: 'DELETE'
      }),
      env
    );
    expect(await response.json()).toEqual({ name: 'sanyuan', deleted: true });
    expect([...records.keys()]).toEqual(['sub:keep']);
    expect(
      (
        await app.fetch(
          new Request(`https://worker.example/kv/sub/sanyuan?key=${key}`),
          env
        )
      ).status
    ).toBe(404);
  });
});
