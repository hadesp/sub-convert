import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import {
  publicCacheKey,
  readColdBase,
  templateDigest,
  writeColdBase
} from '../../../src/core/confuse/public-cache';
import {
  enforceMrsRules,
  optimizeClashOutput
} from '../../../src/core/restore/mrs-output';
import {
  compileLocalIni,
  parsePatch
} from '../../../src/services/desk-templates';

const ini = (rule: string) =>
  `custom_proxy_group=Default\`select\`[]DIRECT\nruleset=Default,${rule}\nruleset=Default,[]FINAL`;
describe('mRS and rule integrity regressions', () => {
  it('preserves IP MRS behavior and parses YAML intervals without corrupting URLs', () => {
    const ip = compileLocalIni(
      ini('clash-ipcidr:https://rules.example/ip.mrs,1800')
    );
    expect(ip['rule-providers']['ini-rule-1']).toMatchObject({
      behavior: 'ipcidr',
      format: 'mrs',
      interval: 1800,
      url: 'https://rules.example/ip.mrs'
    });
    enforceMrsRules(ip);
    expect(ip['rule-providers']['ini-rule-1'].behavior).toBe('ipcidr');
    const yaml = compileLocalIni(
      ini('clash-domain:https://rules.example/allow.yaml,28800')
    );
    expect(yaml['rule-providers']['ini-rule-1']).toMatchObject({
      behavior: 'domain',
      format: 'yaml',
      interval: 28800,
      url: 'https://rules.example/allow.yaml'
    });
  });
  it('converts nested GeoSite references and never deletes arbitrary custom ads', () => {
    const rules = Array.from(
      { length: 32 },
      (_, i) => `DOMAIN-SUFFIX,ad${i}.example,🛑 广告过滤`
    );
    const c: any = {
      proxies: [],
      'proxy-groups': [
        { name: '🛑 广告过滤', type: 'select', proxies: ['REJECT'] }
      ],
      rules: [
        ...rules,
        'AND,((GEOSITE,google),(NETWORK,tcp)),DIRECT',
        'MATCH,DIRECT'
      ]
    };
    optimizeClashOutput(c);
    for (const rule of rules) expect(c.rules).toContain(rule);
    expect(c.rules.join('\n')).not.toMatch(/GEOSITE,/);
    expect(c.rules[32]).toBe(
      'AND,((RULE-SET,mrs-google),(NETWORK,tcp)),DIRECT'
    );
  });
  it('rejects unknown rule types and dangling policy names during save', () => {
    expect(() => parsePatch(['NOT-A-RULE,anything,DIRECT'])).toThrow();
    expect(() =>
      compileLocalIni(
        'custom_proxy_group=Default`select`[]DIRECT\nruleset=Missing,[]DOMAIN,example.com\nruleset=Default,[]FINAL'
      )
    ).toThrow();
  });
  it('refreshes a cold snapshot when rendered rules change and bounds retention', async () => {
    const records = new Map<string, string>();
    const kv: any = {
      get: async (k: string) =>
        records.has(k) ? JSON.parse(records.get(k)!) : null,
      put: vi.fn(async (k: string, v: string) => {
        records.set(k, v);
      })
    };
    const key = await publicCacheKey('https://worker.example', 'test', 'same');
    const hash = await templateDigest('same');
    const base = (domain: string): any => ({
      ini: 'same',
      config: {
        proxies: [],
        'proxy-groups': [],
        rules: [`DOMAIN,${domain},DIRECT`]
      }
    });
    await writeColdBase(kv, key, base('old.example'), hash);
    await writeColdBase(kv, key, base('new.example'), hash);
    expect((await readColdBase(kv, key))?.config.rules).toEqual([
      'DOMAIN,new.example,DIRECT'
    ]);
    expect(kv.put.mock.calls[0][2]).toEqual({ expirationTtl: 604800 });
  });
  it('limits expensive requests before reading storage', async () => {
    const get = vi.fn();
    const limit = vi.fn(async () => ({ success: false }));
    const app = createApp({ repo: null });
    const response = await app.fetch(
      new Request('https://worker.example/sub/provider/test/one'),
      { SUB_KV: { get }, REQUEST_RATE: { limit } } as any
    );
    expect(response.status).toBe(429);
    expect(get).not.toHaveBeenCalled();
    expect(response.headers.get('Retry-After')).toBe('60');
  });
  it.each(['/desk/login', '/tv/login'])(
    'applies the shared login limiter to %s after failed credentials only',
    async (path) => {
      const get = vi.fn();
      const limit = vi.fn(async () => ({ success: false }));
      const response = await createApp({ repo: null }).fetch(
        new Request(`https://worker.example${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"password":"wrong"}'
        }),
        {
          ADMIN_KEY: 'synthetic-master',
          SUB_KV: { get },
          LOGIN_RATE: { limit }
        } as any
      );
      expect(response.status).toBe(429);
      expect(get).toHaveBeenCalled();
      expect(limit).toHaveBeenCalledWith({ key: 'unknown:login' });
    }
  );
});
