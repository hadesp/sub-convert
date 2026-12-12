import type { ClashType } from '../../../src/types';
import { load } from 'js-yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import { DEFAULT_CONFIG } from '../../../src/config';
import { highMultiplierPattern } from '../../../src/core/parser/subscription';
import { mihomoRegex } from '../../../src/shared/mihomo-regex';

const countries = [
  ['🇯🇵 日本节点', '日本|🇯🇵|\\bJP\\b'],
  ['🇼🇸 台湾节点', '台湾|台北|🇹🇼|🇼🇸|\\bTW\\b'],
  ['🇸🇬 新加坡节点', '新加坡|🇸🇬|\\bSG\\b'],
  ['🇺🇸 美国节点', '美国|🇺🇸|\\bUS\\b'],
  [
    '🇭🇰 香港节点',
    '香港|🇭🇰|(?i:Hong Kong|Hongkong|\\bHK\\b|\\bHKG\\b|(?<![A-Za-z0-9])(?:HK|HKG)[-_ ]?\\d+(?![A-Za-z0-9]))'
  ]
];
const low = String.raw`低倍率|低倍|(?<![A-Za-z\d.])(?:[xX×]\s*)?0?\.0*[1-9]\d*(?![\d.])`;
const regionFilters = new Map([
  ...countries,
  ['🌐 其他地区', '德国|法国|英国|加拿大'],
  ['🐢 低倍率节点', low],
  ['🔥 高倍率节点', highMultiplierPattern],
  [
    '💎 高质量节点',
    '(家宽|家庭宽带|住宅|商宽|(?i:(?<![A-Za-z])(?:Residential|ISP|IEPL|IPLC|IPEL|IPEE)(?![A-Za-z]))|专线|内网专线)'
  ]
]);
const targets = [
  '🤖 ChatGPT',
  '🤖 Gemini',
  '🤖 Claude',
  '🤖 Copilot',
  '🤖 Grok',
  '🤖 国外AI服务',
  '🇬 谷歌服务',
  '📢 谷歌FCM'
];
const aiGroups = [
  '🇯🇵 AI日本',
  '🇹🇼 AI台湾',
  '🇸🇬 AI新加坡',
  '🇺🇸 AI美国',
  '🇭🇰 AI香港',
  '🌐 AI其他手动'
];
const highQuality = '💎 高质量节点';
const choices = (count: number) => [
  ...aiGroups,
  ...(count >= 5 ? [highQuality] : []),
  '🎯 全球直连'
];
const regular = [
  '🚀 手动选择',
  '♻️ 自动选择',
  ...[...regionFilters.keys()]
    .filter((name) => name !== '💎 高质量节点')
    .map((name) => name.replace('🇼🇸', '🇹🇼'))
];
const normalChoices = [
  '♻️ 自动选择',
  '⚖️ 负载均衡',
  '🔯 故障转移',
  '🇭🇰 香港节点',
  '🇸🇬 新加坡节点',
  '🇹🇼 台湾节点',
  '🇯🇵 日本节点',
  '🇺🇸 美国节点',
  '🌐 其他地区',
  highQuality,
  '🐢 低倍率节点',
  '🔥 高倍率节点',
  '⚖️ 低倍均衡'
];
const lowProviderNumbers = (count: number) =>
  count <= 3
    ? Array.from({ length: count }, (_, index) => index + 1)
    : [...Array.from({ length: count - 4 }, (_, index) => index + 5), 1, 2, 3];
const providerNames = (values: number[]) =>
  values.map((value) => `订阅 ${value}`);
const overseas = [
  '📹 YouTube',
  '🚀 GitHub',
  '💻 开发者服务',
  '📚 学术资源',
  '📨 Telegram',
  '🎧 Discord',
  '💬 即时通讯',
  '🌐 社交媒体',
  '🎶 TikTok',
  '🎥 Netflix',
  '🎥 DisneyPlus',
  '🎥 HBO',
  '🎥 PrimeVideo',
  '🎥 AppleTV+',
  '🎥 Emby',
  '🎻 Spotify',
  '📺 Bahamut',
  '🌎 国外媒体',
  '📰 新闻资讯',
  '🛒 国外电商',
  '🪙 加密货币',
  '📞 Talkatone',
  '⏬ PT站点'
];
const system = [
  '🍎 苹果服务',
  'Ⓜ️ 微软服务',
  '💾 OneDrive',
  '📹 Zoom',
  '💳 PayPal',
  '🎮 Steam',
  '🎮 游戏平台',
  '🚀 测速工具',
  '🌍 国外域名',
  '🐟 漏网之鱼',
  '🎯 全球直连',
  '🛑 广告过滤',
  '🍃 应用净化'
];
const directFirst = new Set([
  '💻 开发者服务',
  '📚 学术资源',
  ...system.slice(0, -3),
  '🤖 国内AI服务'
]);
const business = ['🤖 国内AI服务', ...overseas, ...system.slice(0, -3)];
const topOrder = [
  '🚀 手动选择',
  '♻️ 自动选择',
  '⚖️ 负载均衡',
  '🔯 故障转移',
  '🛟 灾备节点',
  ...targets.slice(0, 6),
  '🤖 国内AI服务',
  ...targets.slice(6),
  ...aiGroups,
  ...overseas,
  ...system,
  'Custom source selector',
  'Custom second selector',
  ...normalChoices.slice(3)
];
const app = createApp({ repo: null });

function backendConfig(): ClashType {
  return {
    proxies: [],
    'proxy-groups': [
      { name: '🎯 全球直连', type: 'select', proxies: ['DIRECT'] },
      { name: '🚀 手动选择', type: 'select', proxies: ['♻️ 自动选择'] },
      {
        name: '♻️ 自动选择',
        type: 'url-test',
        proxies: ['DIRECT'],
        interval: 600,
        'exclude-filter': 'ExistingAutoExclude'
      },
      ...[...regionFilters].map(([name]) => ({
        name,
        type: name === highQuality ? 'select' : 'url-test',
        proxies: ['DIRECT'],
        interval: 600,
        ...(name === '🇺🇸 美国节点'
          ? { 'exclude-filter': 'ExistingUsExclude' }
          : {})
      })),
      {
        name: 'Custom source selector',
        type: 'select',
        proxies: ['🎯 全球直连'],
        use: ['订阅 1'],
        filter: 'ExistingCustomFilter'
      },
      {
        name: 'Custom second selector',
        type: 'select',
        proxies: ['Custom source selector']
      },
      ...business.map((name) => ({
        name,
        type: 'select',
        proxies: [
          '🇼🇸 台湾节点',
          '💎 高质量节点',
          '🇯🇵 日本节点',
          ...(name === '📨 Telegram' ? [] : ['🎯 全球直连'])
        ]
      })),
      { name: '🛑 广告过滤', type: 'select', proxies: ['REJECT', 'DIRECT'] },
      { name: '🍃 应用净化', type: 'select', proxies: ['REJECT', 'DIRECT'] },
      ...targets.map((name) => ({
        name,
        type: 'select',
        proxies: ['♻️ 自动选择', '🎯 全球直连'],
        use: ['订阅 1'],
        'include-all': true,
        'include-all-proxies': true,
        'include-all-providers': true,
        filter: 'LegacyAiFilter',
        'exclude-filter': 'LegacyAiExclude'
      }))
    ],
    rules: [
      'GEOSITE,private,🎯 全球直连',
      'DOMAIN,fixture.example,🇼🇸 台湾节点',
      'IP-CIDR,192.0.2.0/24,🇼🇸 台湾节点,no-resolve',
      'MATCH,🚀 手动选择'
    ]
  };
}

const ini = [
  'ruleset=🎯 全球直连,[]GEOSITE,private',
  'ruleset=🚀 手动选择,[]FINAL',
  'custom_proxy_group=🎯 全球直连`select`[]DIRECT',
  'custom_proxy_group=🚀 手动选择`select`[]♻️ 自动选择`.*',
  'custom_proxy_group=♻️ 自动选择`url-test`.*`https://www.gstatic.com/generate_204`600,,50',
  ...[...regionFilters].map(([name, filter]) =>
    name === highQuality
      ? `custom_proxy_group=${name}\`select\`${filter}`
      : `custom_proxy_group=${name}\`url-test\`${filter}\`https://www.gstatic.com/generate_204\`600,,50`
  ),
  'custom_proxy_group=Custom source selector`select`[]🎯 全球直连',
  'custom_proxy_group=Custom second selector`select`[]Custom source selector',
  ...business.map(
    (name) => `custom_proxy_group=${name}\`select\`[]♻️ 自动选择`
  ),
  ...targets.map(
    (name) =>
      `custom_proxy_group=${name}\`select\`[]♻️ 自动选择\`[]🎯 全球直连`
  )
].join('\n');

async function convert(
  count: number,
  modernTaiwanName = false
): Promise<ClashType> {
  const sources = Array.from(
    { length: count },
    (_, i) => `https://source${i + 1}.example/sub?token=fictional-${i + 1}`
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.href === DEFAULT_CONFIG.REMOTE_CONFIG)
        return new Response(
          modernTaiwanName ? ini.replaceAll('🇼🇸 台湾节点', '🇹🇼 台湾节点') : ini
        );
      expect(url.origin).toBe(DEFAULT_CONFIG.BACKEND);
      expect(url.href).not.toMatch(/source\d+\.example|fictional-/);
      const config = backendConfig();
      return Response.json(
        modernTaiwanName
          ? JSON.parse(
              JSON.stringify(config).replaceAll('🇼🇸 台湾节点', '🇹🇼 台湾节点')
            )
          : config
      );
    })
  );
  const request = new URL('https://worker.example/sub');
  request.searchParams.set('target', 'clash');
  request.searchParams.set('url', sources.join('|'));
  request.searchParams.set('exclude', '(?i)(官网|公告)');
  const response = await app.fetch(
    new Request(request, {
      headers: {
        'User-Agent': 'clash.meta/pool-test',
        'X-Key': 'converter-fixture'
      }
    }),
    { ADMIN_KEY: 'converter-fixture' } as Env
  );
  const body = await response.text();
  expect(response.status, body).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const result = load(body) as ClashType;
  expect(
    Object.values(result['proxy-providers']).map(
      (provider: any) => provider.url
    )
  ).toEqual(sources);
  return result;
}

function byName(config: ClashType, name: string) {
  const group = config['proxy-groups'].find((group) => group.name === name);
  expect(group, name).toBeDefined();
  return group!;
}

function accepts(
  group: ClashType['proxy-groups'][number],
  name: string,
  slot = 1
): boolean {
  const filter = group.filter as string | undefined;
  const exclude = group['exclude-filter'] as string | undefined;
  const matches = (pattern: string) =>
    mihomoRegex(pattern).test(`[订阅 ${slot}] ${name}`);
  return (!filter || matches(filter)) && !exclude?.split('`').some(matches);
}

afterEach(() => vi.unstubAllGlobals());

describe('fixed subscription provider isolation', () => {
  it.each([8, 4, 2])(
    'isolates or falls back provider pools for %i subscriptions through /sub',
    async (count) => {
      const result = await convert(count);
      const providers = Object.keys(result['proxy-providers']);
      const ai = providers.slice(0, Math.min(count, 3));
      const aiFallback = count >= 4 ? providers.slice(0, 4) : providers;
      const normal =
        count >= 5
          ? providers.slice(4)
          : count === 4
            ? [providers[3]]
            : providers;
      for (const name of regular)
        expect(byName(result, name).use, name).toEqual(
          name === '🐢 低倍率节点'
            ? providerNames(lowProviderNumbers(count))
            : normal
        );
      expect(byName(result, 'Custom source selector')).toMatchObject({
        use: normal,
        filter: 'ExistingCustomFilter'
      });
      for (const name of aiGroups.slice(0, 5))
        expect(byName(result, name).use, name).toEqual(aiFallback);
      expect(byName(result, '🌐 AI其他手动').use).toEqual(ai);
      for (const group of result['proxy-groups']) {
        if (aiGroups.slice(0, 5).includes(group.name)) {
          expect(group['max-failed-times'], group.name).toBe(3);
        } else {
          expect(group).not.toHaveProperty('max-failed-times');
        }
      }
      if (count > 3)
        expect(normal.filter((name) => ai.includes(name))).toEqual([]);
      for (const provider of Object.values(
        result['proxy-providers']
      ) as any[]) {
        expect(provider.type).toBe('http');
        expect(provider.interval).toBe(14400);
        expect(provider.header).toEqual({
          'User-Agent': ['clash.meta/pool-test']
        });
        expect(provider['exclude-filter']).toBe('(?i)(官网|公告)');
      }
      for (const name of targets) {
        const group = byName(result, name);
        expect(group.proxies, name).toEqual(choices(count));
        expect(group.use).toBeUndefined();
        expect(group['include-all']).toBeUndefined();
        expect(group['include-all-proxies']).toBeUndefined();
        expect(group['include-all-providers']).toBeUndefined();
        expect(group.filter).toBeUndefined();
        expect(group['exclude-filter']).toBeUndefined();
      }
      for (const name of regular.slice(1))
        expect(byName(result, name).interval).toBe(600);
      const auto = byName(result, '♻️ 自动选择');
      expect(auto.filter).toBe(`^(?!.*${highMultiplierPattern}).*$`);
      expect(auto['exclude-filter']).toContain('ExistingAutoExclude');
      for (const name of [
        '日本 低倍率',
        '美国 0.1倍',
        '新加坡 x0.2',
        '日本 0.01x',
        '香港 合适下载'
      ]) {
        expect(accepts(auto, name), name).toBe(false);
      }
      expect(accepts(auto, '日本 日常 1x')).toBe(true);
      expect(accepts(auto, '日本 日常 x2')).toBe(false);
      const lowGroup = byName(result, '🐢 低倍率节点');
      expect(lowGroup.filter).toContain(low);
      expect(Boolean(lowGroup['exclude-filter'])).toBe(count > 3);
      for (const name of [
        '日本 低倍率',
        '美国 0.1倍',
        '新加坡 x0.2',
        '日本 0.01x'
      ]) {
        expect(accepts(lowGroup, name), name).toBe(true);
      }
      expect(byName(result, '🇺🇸 美国节点')['exclude-filter']).toContain(
        'ExistingUsExclude'
      );
    }
  );

  it('uses five Gemini fallback groups and excludes Hong Kong from the manual remainder', async () => {
    const result = await convert(7);
    for (let i = 0; i < countries.length; i++) {
      const group = byName(result, aiGroups[i]);
      expect(group).toMatchObject({
        type: 'fallback',
        interval: 300,
        url: 'https://gemini.google.com/',
        'expected-status': i < 4 ? '200/302' : 200,
        'max-failed-times': 3,
        'empty-fallback': 'COMPATIBLE'
      });
      expect(group.filter).toBe(
        i === 4
          ? countries[4][1]
          : `^(?!.*(?:${countries[4][1]}))(?=.*(?:${countries[i][1]})).*$`
      );
      expect(accepts(group, `${countries[i][0]} 专线 1x`)).toBe(true);
      for (const bad of [
        ...(i === 4 ? [] : ['香港 HK', 'HK01', 'HKG01']),
        'MO-03',
        'RU2',
        '澳门 MO',
        '俄罗斯 RU'
      ]) {
        expect(accepts(group, `${countries[i][0]} ${bad}`), bad).toBe(false);
      }
    }
    const remainder = byName(result, '🌐 AI其他手动');
    expect(remainder).toMatchObject({
      type: 'select',
      'empty-fallback': 'COMPATIBLE'
    });
    expect(remainder.filter).toBeUndefined();
    for (const name of [
      '澳门 MO',
      '俄罗斯 RU',
      '官网 公告',
      '剩余流量',
      '到期时间'
    ]) {
      expect(accepts(remainder, name), name).toBe(true);
    }
    for (const name of [
      '日本 JP',
      '新加坡 SG',
      '美国 US',
      '台湾 TW',
      '香港 HK IEPL',
      'Hong Kong',
      'Hongkong',
      '🇭🇰',
      'HK01',
      'HKG01',
      '香港 免费 0.1倍'
    ]) {
      expect(accepts(remainder, name), name).toBe(false);
    }
    expect(
      result['proxy-groups'].filter((group) => aiGroups.includes(group.name))
    ).toHaveLength(6);
    const hk = byName(result, '🇭🇰 AI香港');
    for (const name of [
      '香港 HK IEPL',
      'HK01',
      'HKG01',
      'Hong Kong',
      'Hongkong',
      '🇭🇰'
    ]) {
      expect(accepts(hk, name), name).toBe(true);
    }
    for (const name of [
      '日本 JP',
      '台湾 TW',
      '新加坡 SG',
      '美国 US',
      '德国 DE'
    ]) {
      expect(accepts(hk, name), name).toBe(false);
    }
    for (const name of aiGroups.slice(0, 5)) {
      expect(byName(result, name)['exclude-filter']).toBe(hk['exclude-filter']);
    }
  });

  it.each([7, 2])(
    'leaves information keywords to the client for %i sources',
    async (count) => {
      const result = await convert(count);
      const keywords = [
        '公告',
        '通知',
        '剩余',
        '重置',
        '到期',
        '过期',
        '有效期',
        '官网',
        '网址',
        '套餐',
        '客服',
        '电报',
        'Telegram',
        '客户端'
      ];
      for (const name of aiGroups) {
        const group = byName(result, name);
        for (const keyword of keywords) {
          expect(group['exclude-filter'], name).not.toContain(keyword);
          const region =
            name === '🌐 AI其他手动'
              ? '德国'
              : countries[aiGroups.indexOf(name)][0];
          expect(
            accepts(group, `${region} ${keyword} 倍率:1`),
            `${name} ${keyword}`
          ).toBe(true);
        }
      }
      const us = byName(result, '🇺🇸 AI美国');
      expect(accepts(us, '美国-US-1-流量倍率:1')).toBe(true);
      expect(accepts(us, '美国-US-1-流量倍率:0.1')).toBe(false);
      expect(accepts(us, '美国普通流量 0.8x')).toBe(true);
      const other = byName(result, '🌐 AI其他手动');
      expect(other['exclude-filter'].split('`').slice(0, 5)).toEqual(
        countries.map(([, filter]) => filter)
      );
      expect(other.filter).toBeUndefined();
    }
  );

  it.each([7, 2])(
    'moves low-rate AI nodes while preserving ordinary rate limits for %i sources',
    async (count) => {
      const result = await convert(count);
      const lowRates = [
        '下载专用 | x0.01',
        '0.09x',
        '大流量',
        '省流',
        '低倍率',
        '低倍',
        '特惠',
        '福利'
      ];
      for (let i = 0; i < countries.length; i++) {
        const group = byName(result, aiGroups[i]);
        for (const label of lowRates) {
          expect(
            accepts(group, `${countries[i][0]} ${label}`),
            `${group.name} ${label}`
          ).toBe(false);
        }
        expect(accepts(group, `${countries[i][0]} HK01 0.1倍`)).toBe(false);
      }
      const other = byName(result, '🌐 AI其他手动');
      for (const label of lowRates)
        expect(accepts(other, `德国 ${label}`)).toBe(false);
      const auto = byName(result, '♻️ 自动选择');
      const lowGroup = byName(result, '🐢 低倍率节点');
      const balanced = byName(result, '⚖️ 低倍均衡');
      for (const label of lowRates) {
        expect(accepts(auto, `美国 ${label}`), label).toBe(false);
        expect(accepts(lowGroup, `美国 ${label}`), label).toBe(true);
        expect(accepts(balanced, `美国 ${label}`, 2), label).toBe(true);
      }
      const hk = byName(result, '🇭🇰 AI香港');
      for (const label of [
        '香港A06 | x0.8',
        '香港 0.4x',
        '香港 0.00',
        '香港 1.0x',
        '香港 2026.01'
      ]) {
        expect(accepts(hk, label), label).toBe(true);
        expect(accepts(lowGroup, label), label).toBe(
          count <= 3 && /x0\.8|0\.4x/.test(label)
        );
      }
      for (const label of ['香港 0.5x', '香港 x0.8']) {
        expect(accepts(lowGroup, label, count > 3 ? 5 : 1)).toBe(true);
      }
      expect(accepts(auto, '美国 合适下载')).toBe(false);
      expect(accepts(auto, '美国 x2')).toBe(false);
      expect(accepts(byName(result, '🌐 AI其他手动'), '香港 下载 0.1倍')).toBe(
        false
      );
      expect(accepts(hk, '香港 下载 0.1倍')).toBe(false);
    }
  );

  it.each([7, 2])(
    'normalizes names, options and all six panel sections for %i sources',
    async (count) => {
      const result = await convert(count);
      const names = result['proxy-groups'].map((group) => group.name);
      expect(names).toEqual(
        topOrder.filter((name) => count >= 5 || name !== highQuality)
      );
      expect(new Set(names).size).toBe(names.length);
      expect(names.includes(highQuality)).toBe(count >= 5);
      const regularOptions = normalChoices.filter(
        (name) => count >= 5 || name !== highQuality
      );
      expect(JSON.stringify(result)).not.toContain('🇼🇸 台湾节点');
      expect(result.rules).toContain('DOMAIN,fixture.example,🇹🇼 台湾节点');
      expect(result.rules).toContain(
        'IP-CIDR,192.0.2.0/24,🇹🇼 台湾节点,no-resolve'
      );
      expect(byName(result, '🇹🇼 台湾节点').filter).toContain('🇼🇸');
      expect(accepts(byName(result, '🇹🇼 台湾节点'), '🇼🇸 01')).toBe(true);
      expect(accepts(byName(result, '🇹🇼 AI台湾'), '🇼🇸 01')).toBe(true);
      expect(accepts(byName(result, '🌐 AI其他手动'), '🇼🇸 01')).toBe(false);
      expect(byName(result, '🚀 手动选择').proxies).toEqual([
        ...regularOptions,
        '🛟 灾备节点',
        '🎯 全球直连'
      ]);
      for (const name of business) {
        let expected = directFirst.has(name)
          ? ['🎯 全球直连', '🚀 手动选择', ...regularOptions]
          : ['🚀 手动选择', ...regularOptions, '🎯 全球直连'];
        const lowFirst = [
          '📹 YouTube',
          '🎶 TikTok',
          '🎥 Netflix',
          '🎥 DisneyPlus',
          '🎥 HBO',
          '🎥 PrimeVideo',
          '🎥 AppleTV+',
          '🎥 Emby'
        ];
        const forceDirect = [
          '🐟 漏网之鱼',
          '⏬ PT站点',
          '💻 开发者服务',
          '🚀 GitHub',
          '📚 学术资源'
        ];
        const first = lowFirst.includes(name)
          ? '🐢 低倍率节点'
          : forceDirect.includes(name)
            ? '🎯 全球直连'
            : undefined;
        if (first)
          expected = [first, ...expected.filter((option) => option !== first)];
        expect(byName(result, name).proxies, name).toEqual(expected);
      }
      for (const name of ['🛑 广告过滤', '🍃 应用净化']) {
        expect(byName(result, name).proxies).toEqual(['REJECT', 'DIRECT']);
      }
      expect(byName(result, 'Custom second selector').proxies).toEqual([
        'Custom source selector'
      ]);
    }
  );

  it('builds a normal-only manual quality group using the template filter', async () => {
    const result = await convert(6);
    const quality = byName(result, highQuality);
    expect(quality).toMatchObject({
      type: 'select',
      use: ['订阅 5', '订阅 6'],
      'empty-fallback': 'COMPATIBLE',
      filter: regionFilters.get(highQuality)
    });
    expect(quality).not.toHaveProperty('proxies');
    for (const node of [
      '🇭🇰 香港 IPLC 01',
      '🇺🇸 美国 residential 家宽',
      '🇯🇵 日本 IPEE'
    ]) {
      expect(accepts(quality, node, 5)).toBe(true);
    }
    expect(accepts(quality, '🇭🇰 香港高速03|BGP|CMCU', 6)).toBe(false);
    expect(accepts(quality, '🇯🇵 日本 IEPL 下载', 5)).toBe(false);
    expect(quality.use).not.toContain('订阅 2');
    expect(quality.use).not.toContain('订阅 4');
  });

  it('reuses the Taiwan filter when the input template already uses the Taiwan flag', async () => {
    const result = await convert(7, true);
    expect(byName(result, '🇹🇼 AI台湾').filter).toContain(countries[1][1]);
    expect(accepts(byName(result, '🇹🇼 AI台湾'), '🇼🇸 01')).toBe(true);
    expect(result['proxy-groups'].map((group) => group.name)).toEqual(topOrder);
  });

  it.each([8, 4, 2])(
    'adds regular balancing and fallback groups for %i subscriptions',
    async (count) => {
      const result = await convert(count);
      const providers = Object.keys(result['proxy-providers']);
      const normal =
        count >= 5
          ? providers.slice(4)
          : count === 4
            ? [providers[3]]
            : providers;
      const normalFallback = count >= 5 ? [...normal, providers[3]] : normal;
      const auto = byName(result, '♻️ 自动选择');
      const lowGroup = byName(result, '🐢 低倍率节点');
      const cases = [
        ['⚖️ 负载均衡', auto, 'load-balance', 'sticky-sessions'],
        ['🔯 故障转移', auto, 'fallback', undefined],
        ['⚖️ 低倍均衡', lowGroup, 'load-balance', 'consistent-hashing']
      ] as const;
      for (const [name, source, type, strategy] of cases) {
        const group = byName(result, name);
        expect(group).toMatchObject({
          type,
          use:
            name === '🔯 故障转移'
              ? normalFallback
              : name === '⚖️ 低倍均衡'
                ? lowGroup.use
                : normal,
          interval: 300,
          url: 'https://www.gstatic.com/generate_204',
          'empty-fallback': 'COMPATIBLE'
        });
        expect(group.strategy).toBe(strategy);
        expect(group.filter).toBe(source.filter);
        expect(group['exclude-filter']).toBe(source['exclude-filter']);
        expect(group.proxies).toBeUndefined();
        expect(group['include-all']).toBeUndefined();
        expect(group['include-all-providers']).toBeUndefined();
        if (count > 3 && name !== '⚖️ 低倍均衡')
          expect(
            group.use.some((name: string) =>
              providers.slice(0, 3).includes(name)
            )
          ).toBe(false);
      }
      for (const label of ['0.1倍', 'x0.2', '0.01x', '低倍率']) {
        expect(accepts(byName(result, '⚖️ 负载均衡'), `美国 ${label}`)).toBe(
          false
        );
        expect(accepts(byName(result, '🔯 故障转移'), `美国 ${label}`)).toBe(
          false
        );
        expect(accepts(byName(result, '⚖️ 低倍均衡'), `美国 ${label}`)).toBe(
          true
        );
      }
      expect(accepts(byName(result, '⚖️ 低倍均衡'), '美国 1x')).toBe(false);
      expect(accepts(byName(result, '⚖️ 负载均衡'), '美国 1x')).toBe(true);
      expect(accepts(byName(result, '⚖️ 负载均衡'), '美国 x2')).toBe(false);
      expect(accepts(byName(result, '🔯 故障转移'), '美国 合适下载')).toBe(
        false
      );
      expect(auto.interval).toBe(600);
      expect(lowGroup.interval).toBe(600);
    }
  );

  it.each([
    {
      count: 8,
      ai: [1, 2, 3],
      aiFallback: [1, 2, 3, 4],
      normal: [5, 6, 7, 8],
      fallback: [5, 6, 7, 8, 4],
      backup: [4]
    },
    {
      count: 5,
      ai: [1, 2, 3],
      aiFallback: [1, 2, 3, 4],
      normal: [5],
      fallback: [5, 4],
      backup: [4]
    },
    {
      count: 4,
      ai: [1, 2, 3],
      aiFallback: [1, 2, 3, 4],
      normal: [4],
      fallback: [4],
      backup: [4]
    },
    {
      count: 3,
      ai: [1, 2, 3],
      aiFallback: [1, 2, 3],
      normal: [1, 2, 3],
      fallback: [1, 2, 3],
      backup: [1, 2, 3]
    },
    {
      count: 2,
      ai: [1, 2],
      aiFallback: [1, 2],
      normal: [1, 2],
      fallback: [1, 2],
      backup: [1, 2]
    },
    {
      count: 1,
      ai: [1],
      aiFallback: [1],
      normal: [1],
      fallback: [1],
      backup: [1]
    }
  ])(
    'reserves a final disaster recovery provider for $count subscriptions',
    async (scenario) => {
      const result = await convert(scenario.count);
      const names = (numbers: number[]) =>
        numbers.map((number) => `订阅 ${number}`);
      const expected = new Map<string, string[]>([
        ...aiGroups
          .slice(0, 5)
          .map(
            (name) => [name, names(scenario.aiFallback)] as [string, string[]]
          ),
        ['🌐 AI其他手动', names(scenario.ai)],
        ['🔯 故障转移', names(scenario.fallback)],
        ['🐢 低倍率节点', providerNames(lowProviderNumbers(scenario.count))],
        ['⚖️ 低倍均衡', providerNames(lowProviderNumbers(scenario.count))],
        ['🛟 灾备节点', names(scenario.backup)]
      ]);
      for (const group of result['proxy-groups']) {
        if (!group.use) continue;
        expect(group.use.length, group.name).toBeGreaterThan(0);
        expect(group.use, group.name).toEqual(
          expected.get(group.name) ?? names(scenario.normal)
        );
        if (scenario.count >= 5 && !expected.has(group.name)) {
          expect(group.use, group.name).not.toContain('订阅 4');
        }
      }
      const backup = byName(result, '🛟 灾备节点');
      expect(backup).toEqual({
        name: '🛟 灾备节点',
        type: 'select',
        use: names(scenario.backup),
        'empty-fallback': 'COMPATIBLE'
      });
      expect(accepts(backup, '香港 流量 下载 0.01倍')).toBe(true);
      expect(
        result['proxy-groups'].slice(0, 5).map((group) => group.name)
      ).toEqual([
        '🚀 手动选择',
        '♻️ 自动选择',
        '⚖️ 负载均衡',
        '🔯 故障转移',
        '🛟 灾备节点'
      ]);
      for (const name of business)
        expect(byName(result, name).proxies).not.toContain('🛟 灾备节点');
      for (const name of targets)
        expect(byName(result, name).proxies).toEqual(choices(scenario.count));
    }
  );
});
