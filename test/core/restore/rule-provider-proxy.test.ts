import type { ClashType } from '../../../src/types';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import { DEFAULT_CONFIG } from '../../../src/config';
import { compileLocalIni } from '../../../src/services/desk-templates';

const app = createApp({ repo: null });
const template = [
  'custom_proxy_group=🎯 全球直连`select`[]DIRECT',
  'custom_proxy_group=🚀 手动选择`select`[]♻️ 自动选择`.*',
  'custom_proxy_group=♻️ 自动选择`url-test`.*`https://www.gstatic.com/generate_204`600,,50',
  'ruleset=🎯 全球直连,[]FINAL'
].join('\n');

function ruleProviders() {
  return {
    github: {
      type: 'http',
      behavior: 'domain',
      url: 'https://raw.githubusercontent.com/example/rules/main/domains.yaml',
      interval: 28800
    },
    cdn: {
      type: 'http',
      behavior: 'domain',
      url: 'https://cdn.jsdelivr.net/gh/example/rules@main/domains.yaml'
    },
    worker: {
      type: 'http',
      behavior: 'domain',
      url: 'https://rules.example.workers.dev/domains.yaml'
    },
    unset: {
      type: 'http',
      behavior: 'domain',
      url: 'https://rules.example/unset.yaml',
      proxy: null
    },
    direct: {
      type: 'http',
      behavior: 'domain',
      url: 'https://rules.example/direct.yaml',
      proxy: 'DIRECT'
    },
    configured: {
      type: 'http',
      behavior: 'domain',
      url: 'https://rules.example/configured.yaml',
      proxy: '🎯 全球直连'
    },
    file: { type: 'file', behavior: 'domain', path: './rules/local.yaml' },
    inline: { type: 'inline', behavior: 'domain', payload: ['+.example.org'] }
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('hTTP rule provider download proxy defaults', () => {
  it('parses .mrs intervals and reuses a provider when compiling a hosted INI', () => {
    const fixture = readFileSync(
      new URL('../../fixtures/mrs-providers.ini', import.meta.url),
      'utf8'
    );
    const config = compileLocalIni(
      fixture.replace('private.mrs,86400', 'private.mrs,1800')
    );
    expect(config['rule-providers']['ini-rule-1']).toEqual({
      type: 'http',
      behavior: 'domain',
      format: 'mrs',
      path: './ruleset/ini-rule-1.mrs',
      url: 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/private.mrs',
      interval: 1800
    });
    expect(
      config.rules.filter((rule: string) =>
        rule.startsWith('RULE-SET,ini-rule-1,')
      )
    ).toEqual([
      'RULE-SET,ini-rule-1,🎯 全球直连',
      'RULE-SET,ini-rule-1,♻️ 自动选择'
    ]);
  });

  it('normalizes and reuses .mrs providers through /sub with classic=true', async () => {
    const source =
      'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/';
    const ai = {
      type: 'http',
      behavior: 'domain',
      path: './providers/ai_domain.yaml',
      url: 'https://blog.52052009.xyz/rules/ai/ChatGPT_Domain.yaml',
      interval: 86400
    };
    const fixture = readFileSync(
      new URL('../../fixtures/mrs-providers.ini', import.meta.url),
      'utf8'
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input)
        );
        if (url.href === DEFAULT_CONFIG.REMOTE_CONFIG)
          return new Response(fixture);
        expect(url.searchParams.get('expand')).toBe('false');
        expect(url.searchParams.get('classic')).toBe('true');
        return Response.json({
          proxies: [],
          'proxy-groups': [
            { name: '🎯 全球直连', type: 'select', proxies: ['DIRECT'] },
            { name: '🛑 广告过滤', type: 'select', proxies: ['REJECT'] },
            {
              name: '♻️ 自动选择',
              type: 'url-test',
              proxies: ['DIRECT'],
              interval: 600
            }
          ],
          'rule-providers': {
            private: {
              type: 'http',
              behavior: 'classical',
              path: './providers/123_domain.yaml',
              url: `${source}private.mrs`,
              interval: 86400
            },
            private_2: {
              type: 'http',
              behavior: 'domain',
              url: `${source}private.mrs`,
              interval: 86400
            },
            BanAD: {
              type: 'http',
              behavior: 'classical',
              url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/BanAD.yaml'
            },
            ai
          },
          rules: [
            'RULE-SET,private,🎯 全球直连',
            'GEOIP,private,🎯 全球直连,no-resolve',
            'RULE-SET,BanAD,🛑 广告过滤',
            'RULE-SET,private_2,♻️ 自动选择',
            'RULE-SET,ai,♻️ 自动选择',
            'MATCH,🎯 全球直连'
          ]
        });
      })
    );
    const url = new URL('https://worker.example/sub');
    url.search = new URLSearchParams({
      target: 'clash',
      url: 'https://subscription.example/fixture',
      expand: 'false',
      classic: 'true'
    }).toString();
    const response = await app.fetch(
      new Request(url, { headers: { 'X-Key': 'converter-fixture' } }),
      { ADMIN_KEY: 'converter-fixture' } as Env
    );
    expect(response.status).toBe(200);
    const config = load(await response.text()) as ClashType;
    const proxy = '♻️ 自动选择';
    expect(config['rule-providers']).toEqual({
      private: {
        type: 'http',
        behavior: 'domain',
        format: 'mrs',
        path: './providers/123_domain.mrs',
        url: `${source}private.mrs`,
        interval: 86400,
        proxy
      },
      BanAD: {
        type: 'http',
        behavior: 'classical',
        url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/BanAD.yaml',
        proxy
      },
      ai: { ...ai, proxy }
    });
    expect(config.rules).toEqual([
      'RULE-SET,private,🎯 全球直连',
      'GEOIP,private,🎯 全球直连,no-resolve',
      'RULE-SET,BanAD,🛑 广告过滤',
      'RULE-SET,private,♻️ 自动选择',
      'RULE-SET,ai,♻️ 自动选择',
      'DOMAIN-SUFFIX,edu.cn,🎯 全球直连',
      'DOMAIN-SUFFIX,cn,🎯 全球直连',
      'MATCH,🎯 全球直连'
    ]);
  });

  it.each([7, 2])(
    'applies defaults through /sub while preserving %i direct subscription providers',
    async (count) => {
      const before = ruleProviders();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input) => {
          const url = new URL(
            input instanceof Request ? input.url : String(input)
          );
          if (url.href === DEFAULT_CONFIG.REMOTE_CONFIG)
            return new Response(template);
          expect(url.origin).toBe(DEFAULT_CONFIG.BACKEND);
          expect(url.href).not.toContain('subscription.example');
          return Response.json({
            proxies: [],
            'proxy-groups': [
              { name: '🎯 全球直连', type: 'select', proxies: ['DIRECT'] },
              { name: '🚀 手动选择', type: 'select', proxies: ['♻️ 自动选择'] },
              {
                name: '♻️ 自动选择',
                type: 'url-test',
                proxies: ['DIRECT'],
                interval: 600
              }
            ],
            'rule-providers': before,
            rules: ['MATCH,🎯 全球直连']
          });
        })
      );
      const sources = Array.from(
        { length: count },
        (_, i) => `https://subscription.example/${i + 1}`
      );
      const url = new URL('https://worker.example/sub');
      url.search = new URLSearchParams({
        target: 'clash',
        url: sources.join('|')
      }).toString();
      const response = await app.fetch(
        new Request(url, {
          headers: {
            'User-Agent': 'clash.meta/regression',
            'X-Key': 'converter-fixture'
          }
        }),
        { ADMIN_KEY: 'converter-fixture' } as Env
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      const config = load(await response.text()) as ClashType;
      const rules = config['rule-providers'];
      for (const [name, provider] of Object.entries(before)) {
        const expected =
          provider.type === 'http'
            ? {
                ...provider,
                proxy:
                  ('proxy' in provider ? provider.proxy : undefined) ??
                  '♻️ 自动选择'
              }
            : provider;
        expect(rules[name], name).toEqual(expected);
      }
      expect(
        Object.values(rules)
          .filter((provider: any) => provider.type === 'http')
          .every((provider: any) => typeof provider.proxy === 'string')
      ).toBe(true);
      const airports = config['proxy-providers'];
      expect(Object.keys(airports)).toHaveLength(count);
      for (let i = 0; i < count; i++) {
        expect(airports[`订阅 ${i + 1}`]).toEqual({
          type: 'http',
          url: sources[i],
          interval: 14400,
          header: { 'User-Agent': ['clash.meta/regression'] },
          override: { 'additional-prefix': `[订阅 ${i + 1}] ` },
          'health-check': { enable: false }
        });
      }
    }
  );
});
