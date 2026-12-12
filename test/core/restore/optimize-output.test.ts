import type { ClashType } from '../../../src/types';
import { describe, expect, it } from 'vitest';
import { optimizeClashOutput } from '../../../src/core/restore/optimize-output';

function config(rules: string[]): ClashType {
  return {
    proxies: [],
    'proxy-groups': [
      '🎯 全球直连',
      '🛑 广告过滤',
      '🍃 应用净化',
      '♻️ 自动选择',
      '🐢 低倍率节点'
    ].map((name) => ({ name, type: 'select', proxies: ['DIRECT'] })),
    rules,
    'x-sub-convert': { subscriptions: 8 }
  };
}

describe('final Clash output optimization', () => {
  it('converts GeoSite and preserves explicit services before domestic suffix fallback', () => {
    const c = config([
      'GEOSITE,private,🎯 全球直连',
      'GEOIP,private,🎯 全球直连,no-resolve',
      'DOMAIN,cn.bing.com,Ⓜ️ 微软服务',
      'DOMAIN,custom.example,🎯 全球直连',
      'GEOIP,cn,🎯 全球直连,no-resolve',
      'MATCH,🐟 漏网之鱼'
    ]);
    const expected = [...c.rules];
    expected[0] = 'RULE-SET,mrs-private,🎯 全球直连';
    expected.splice(
      4,
      0,
      'DOMAIN-SUFFIX,edu.cn,🎯 全球直连',
      'DOMAIN-SUFFIX,cn,🎯 全球直连'
    );
    optimizeClashOutput(c);
    expect(c.rules).toEqual(expected);
    expect(c).not.toHaveProperty('x-sub-convert');
    optimizeClashOutput(c);
    expect(c.rules).toEqual(expected);
  });

  it('preserves the exact BanAD list rather than substituting a different dataset', () => {
    const c = config([
      'DOMAIN,allow.example,🎯 全球直连',
      'RULE-SET,BanAD,🛑 广告过滤',
      'RULE-SET,BanProgramAD,🍃 应用净化',
      'RULE-SET,CustomAds,🛑 广告过滤',
      'MATCH,🎯 全球直连'
    ]);
    c['rule-providers'] = {
      BanAD: {
        type: 'http',
        url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/BanAD.yaml'
      },
      BanProgramAD: {
        type: 'http',
        url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/BanProgramAD.yaml',
        proxy: '♻️ 自动选择'
      },
      CustomAds: {
        type: 'http',
        url: 'https://rules.example/custom.yaml',
        proxy: '♻️ 自动选择'
      }
    };
    optimizeClashOutput(c);
    expect(c.rules).toContain('RULE-SET,BanAD,🛑 广告过滤');
    expect(c.rules).toContain('RULE-SET,BanProgramAD,🍃 应用净化');
    expect(c.rules).toContain('RULE-SET,CustomAds,🛑 广告过滤');
    expect(c['rule-providers']).toHaveProperty('BanAD');
    expect(Object.keys(c['rule-providers'])).toHaveLength(3);
  });

  it('keeps every custom domain even when thousands of advertisement rules are consecutive', () => {
    const c = config([
      'GEOSITE,private,🎯 全球直连',
      'DOMAIN,allow.example,🎯 全球直连',
      ...Array.from(
        { length: 2400 },
        (_, i) => `DOMAIN-SUFFIX,ad${i}.example,🛑 广告过滤`
      ),
      'IP-CIDR,192.0.2.0/24,🛑 广告过滤,no-resolve',
      ...Array.from(
        { length: 2400 },
        (_, i) => `DOMAIN-SUFFIX,app${i}.example,🍃 应用净化`
      ),
      'DOMAIN,specific.example,🍃 应用净化',
      'DOMAIN-SUFFIX,custom.example,🛑 广告过滤',
      'MATCH,🎯 全球直连'
    ]);
    optimizeClashOutput(c);
    expect(c.rules).toContain('DOMAIN-SUFFIX,ad0.example,🛑 广告过滤');
    expect(c.rules).toContain('DOMAIN-SUFFIX,ad2399.example,🛑 广告过滤');
    expect(c.rules).toContain('DOMAIN-SUFFIX,app2399.example,🍃 应用净化');
    expect(c.rules).toContain('DOMAIN,allow.example,🎯 全球直连');
    expect(c.rules).toContain('DOMAIN,specific.example,🍃 应用净化');
    expect(c.rules).toContain('DOMAIN-SUFFIX,custom.example,🛑 广告过滤');
    expect(c.rules).toContain('IP-CIDR,192.0.2.0/24,🛑 广告过滤,no-resolve');
    expect(c.rules.some((rule) => rule.startsWith('GEOSITE,'))).toBe(false);
    const before = structuredClone(c);
    optimizeClashOutput(c);
    expect(c).toEqual(before);
  });

  it('moves only the requested first option, without duplicates or changes to provider pools', () => {
    const c = config([]);
    const names = [
      '📹 YouTube',
      '🎶 TikTok',
      '🎥 Netflix',
      '🎥 DisneyPlus',
      '🎥 HBO',
      '🎥 PrimeVideo',
      '🎥 AppleTV+',
      '🎥 Emby',
      '🐟 漏网之鱼',
      '⏬ PT站点',
      '💻 开发者服务',
      '🚀 GitHub',
      '📚 学术资源'
    ];
    for (const name of names)
      c['proxy-groups'].push({
        name,
        type: 'select',
        proxies: ['🚀 手动选择', '🎯 全球直连', '🐢 低倍率节点', '♻️ 自动选择'],
        use: ['订阅 5']
      });
    optimizeClashOutput(c);
    for (const group of c['proxy-groups'].filter((g) =>
      names.includes(g.name)
    )) {
      const first =
        names.indexOf(group.name) < 8 ? '🐢 低倍率节点' : '🎯 全球直连';
      expect(group.proxies).toEqual([
        first,
        ...[
          '🚀 手动选择',
          '🎯 全球直连',
          '🐢 低倍率节点',
          '♻️ 自动选择'
        ].filter((n) => n !== first)
      ]);
      expect(group.use).toEqual(['订阅 5']);
    }
  });
});
