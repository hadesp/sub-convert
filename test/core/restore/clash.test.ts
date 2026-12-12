import type { ClashType, VpsMap } from '../../../src/types';
import { describe, expect, it, vi } from 'vitest';
import { AI_MANUAL_GROUP } from '../../../src/config';
import { Confuse } from '../../../src/core/confuse';
import { highMultiplierPattern } from '../../../src/core/parser/subscription';
import { ClashClient } from '../../../src/core/restore/client/clash';
import { mihomoRegex } from '../../../src/shared/mihomo-regex';

const lowFilter = String.raw`低倍率|低倍|(?<![A-Za-z\d.])(?:[xX×]\s*)?0?\.0*[1-9]\d*(?![\d.])`;
const dailyExclude = `(?i:baipiaoyes|轻量|小火箭|${lowFilter.replace('低倍率|低倍|', '低倍率|低倍|下载|大流量|省流|特惠|福利|')})`;
const aiManualFilter = '^(?!.*(?:香港|台湾)).+$';
const lowMultiplierNames = [
  '[订阅 1] 美国 [0.01]',
  '[订阅 2] 日本 0.01倍',
  '[订阅 2] 美国 x0.1',
  '[订阅 3] 美国 0.10x',
  '[订阅 2] 日本 倍率:0.1',
  '[订阅 1] 荷兰 0.010倍',
  '[订阅 2] 美国 x0.2',
  '[订阅 2] 美国 0.11x',
  '[订阅 3] 日本 .25倍',
  '[订阅 1] 日本 0.999x',
  '[订阅 1] 日本 低倍率专线'
];
const keptDecimalNames = [
  '[订阅 2] 美国 1.00x',
  '[订阅 3] 日本 10.0.1.2',
  '[订阅 3] 美国 v0.1',
  '[订阅 1] 日本 0.00x'
];
const nodeNames = [
  '[订阅 1] 美国 日常 1x',
  '[订阅 2] 美国 IPv6 1x',
  '[订阅 3] 美国 DDNSv6 1x',
  '[订阅 1] 美国 合适下载 0.1x',
  '[订阅 2] 美国 baipiaoyes 0.1x',
  '[订阅 2] 日本 BAIPIAOYES 0.1x',
  '[订阅 1] 日本 轻量 0.1x',
  '[订阅 2] 荷兰 小火箭 0.1x',
  '[订阅 2] 日本 日常 1x',
  '[订阅 2] 美国 小火箭 2x',
  '[订阅 6] 美国 高倍率 2x'
];
const japanHigh = '[订阅 2] 日本 1.01x';
const allNodeNames = [
  ...nodeNames,
  ...lowMultiplierNames,
  ...keptDecimalNames,
  japanHigh
];
const lowNames = [
  ...nodeNames.filter((name) => name.endsWith('0.1x')),
  ...lowMultiplierNames
];

function groups(members: string[]): ClashType['proxy-groups'] {
  return [
    { name: '🎯 全球直连', type: 'select', proxies: ['DIRECT'] },
    { name: '🚀 手动选择', type: 'select', proxies: [...members] },
    {
      name: '♻️ 自动选择',
      type: 'url-test',
      proxies: [...members],
      interval: 600
    },
    {
      name: '🇺🇸 美国节点',
      type: 'url-test',
      proxies: members.filter((name) => name.includes('美国')),
      interval: 600
    },
    {
      name: '🇯🇵 日本节点',
      type: 'url-test',
      proxies: members.filter((name) => name.includes('日本')),
      interval: 600
    },
    {
      name: '🌐 其他地区',
      type: 'url-test',
      proxies: members.filter((name) => name.includes('荷兰')),
      interval: 600
    },
    {
      name: AI_MANUAL_GROUP,
      type: 'select',
      proxies: [
        'DIRECT',
        'REJECT',
        ...members.filter((name) => name.includes('美国'))
      ]
    },
    {
      name: '🤖 ChatGPT',
      type: 'select',
      proxies: ['🇺🇸 美国节点', AI_MANUAL_GROUP, 'DIRECT']
    },
    {
      name: '🐢 低倍率节点',
      type: 'url-test',
      proxies: members.filter((name) => name.endsWith('0.1x')),
      interval: 600
    },
    { name: '🔥 高倍率节点', type: 'url-test', proxies: [], interval: 600 }
  ];
}

async function directConfig(): Promise<ClashType> {
  const template = [
    ['🎯 全球直连', 'select', '[]DIRECT'],
    ['🇺🇸 美国节点', 'url-test', '美国|US'],
    ['🇯🇵 日本节点', 'url-test', '日本|JP'],
    ['🌐 其他地区', 'url-test', '荷兰'],
    ['🐢 低倍率节点', 'url-test', lowFilter],
    [AI_MANUAL_GROUP, 'select', '[]REJECT', aiManualFilter],
    ['🚀 手动选择', 'select', '.*']
  ]
    .map((options) => `custom_proxy_group=${options.join('`')}`)
    .concat('ruleset=🚀 手动选择,[]FINAL')
    .join('\n');
  const confuse = new Confuse({} as Env);
  const requestUrl = new URL('https://worker.example.invalid/sub');
  requestUrl.searchParams.set('target', 'clash');
  requestUrl.searchParams.set(
    'url',
    'https://first-source.example.invalid/sub|https://future-source.example.invalid/export'
  );
  requestUrl.searchParams.set('exclude', '(?i)(官网)');
  vi.stubGlobal('fetch', async () => new Response(template));
  try {
    await confuse.setSubUrls(
      new Request(requestUrl, { headers: { 'User-Agent': 'clash.meta/test' } })
    );
  } finally {
    vi.unstubAllGlobals();
  }
  const state = confuse.parserState!;
  expect(state.regionFilters.get(AI_MANUAL_GROUP)).toBe(aiManualFilter);
  expect(state.regionFilters.has('🚀 手动选择')).toBe(false);
  const config: ClashType = { proxies: [], 'proxy-groups': groups([]) };
  config['proxy-groups'].find((group) => group.name === '🇺🇸 美国节点')![
    'exclude-filter'
  ] = 'ExistingCaseSensitive`ExistingSecond';
  return new ClashClient(config, state).getOriginConfig(new Map());
}

describe('clash restoration daily node pools', () => {
  it('keeps high multipliers in the high-rate pool and filters static daily groups', () => {
    const vpsMap: VpsMap = new Map();
    const markedNames = allNodeNames.map((name, index) => {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      vpsMap.set(id, {
        restoreClash(proxy: Record<string, any>, restoredName: string) {
          Object.assign(proxy, {
            name: restoredName,
            type: 'ss',
            server: '2001:db8::1',
            port: 443,
            cipher: 'aes-128-gcm',
            password: 'fictional'
          });
        }
      } as any);
      return `${name}^LINK_TO^${id}`;
    });
    const config: ClashType = {
      proxies: markedNames.map((name) => ({ name })),
      'proxy-groups': groups(markedNames)
    };
    // Low-group membership is backend selection of the original marker names.
    config['proxy-groups'].find(
      (group) => group.name === '🐢 低倍率节点'
    )!.proxies = markedNames.filter((_, index) =>
      lowNames.includes(allNodeNames[index])
    );
    const result = new ClashClient(config).getOriginConfig(vpsMap);
    const byName = (name: string) =>
      result['proxy-groups'].find((group) => group.name === name)!;
    expect(byName('♻️ 自动选择').proxies).toEqual([
      ...nodeNames.slice(0, 3),
      nodeNames.at(-3),
      ...keptDecimalNames
    ]);
    expect(byName('🇺🇸 美国节点').proxies).toEqual([
      ...nodeNames.slice(0, 3),
      keptDecimalNames[0],
      keptDecimalNames[2]
    ]);
    expect(byName('🇯🇵 日本节点').proxies).toEqual([
      nodeNames.at(-3),
      keptDecimalNames[1],
      keptDecimalNames[3]
    ]);
    expect(byName(AI_MANUAL_GROUP).proxies).toEqual([
      'REJECT',
      ...byName('🇺🇸 美国节点').proxies!
    ]);
    expect(byName('🤖 ChatGPT').proxies).toEqual([
      '🇺🇸 美国节点',
      AI_MANUAL_GROUP,
      'DIRECT'
    ]);
    expect(byName('🌐 其他地区')).toBeUndefined();
    expect(byName('♻️ 自动选择')['exclude-filter']).toBe(dailyExclude);
    expect(byName('🇺🇸 美国节点')['exclude-filter']).toBe(
      `${dailyExclude}\`${highMultiplierPattern}`
    );
    expect(byName('🐢 低倍率节点').proxies).toEqual(lowNames);
    expect(byName('🐢 低倍率节点')['exclude-filter']).toBeUndefined();
    expect(byName('🚀 手动选择').proxies).toEqual(allNodeNames);
    expect(byName('🔥 高倍率节点').proxies).toEqual([
      nodeNames.at(-1),
      japanHigh
    ]);
    expect(result.proxies.map((proxy) => proxy.name)).toEqual(allNodeNames);
    expect(
      result.proxies.every((proxy) => proxy.server === '2001:db8::1')
    ).toBe(true);
  });

  it('applies the same exclusions across HTTP providers and preserves existing group and provider filters', async () => {
    const result = await directConfig();
    const byName = (name: string) =>
      result['proxy-groups'].find((group) => group.name === name)!;
    const us = byName('🇺🇸 美国节点');
    const auto = byName('♻️ 自动选择');
    const low = byName('🐢 低倍率节点');
    const regionalExclude = `${dailyExclude}\`${highMultiplierPattern}`;
    expect(us['exclude-filter']).toBe(
      `ExistingCaseSensitive\`ExistingSecond\`${regionalExclude}`
    );
    expect(us.filter).toBe('美国|US');
    expect(auto.filter).toBe(`^(?!.*${highMultiplierPattern}).*$`);
    const sources = ['订阅 1', '订阅 2'];
    for (const group of result['proxy-groups'].filter(
      (group) => group.type === 'url-test'
    )) {
      expect(group.use).toEqual(sources);
      expect(group.interval).toBe(600);
      expect(group['empty-fallback']).toBe('COMPATIBLE');
      if (group === auto || group.name === '🔥 高倍率节点')
        expect(group['exclude-filter']).toBe(dailyExclude);
      else if (group !== us && group !== low)
        expect(group['exclude-filter']).toBe(regionalExclude);
    }
    expect(byName('🚀 手动选择').use).toEqual(sources);
    expect(byName('🚀 手动选择').filter).toBeUndefined();
    expect(byName('🚀 手动选择')['exclude-filter']).toBeUndefined();
    expect(byName(AI_MANUAL_GROUP)).toMatchObject({
      type: 'select',
      use: sources,
      proxies: ['REJECT'],
      filter: aiManualFilter,
      'empty-fallback': 'REJECT',
      'exclude-filter': regionalExclude
    });
    expect(byName('🤖 ChatGPT').use).toBeUndefined();
    expect(low.filter).toBe(`(?:${lowFilter})|下载|大流量|省流|特惠|福利`);
    expect(low['exclude-filter']).toBeUndefined();
    expect(result['proxy-providers']['订阅 1']).toMatchObject({
      type: 'http',
      interval: 14400,
      'exclude-filter': '(?i)(官网)',
      override: { 'additional-prefix': '[订阅 1] ' },
      'health-check': { enable: false }
    });
    expect(result['proxy-providers']['订阅 2']['exclude-filter']).toBe(
      '(?i)(官网)'
    );
    const providerExclude = mihomoRegex(auto['exclude-filter']);
    const lowPoolMatch = mihomoRegex(low.filter);
    expect(lowNames.every((name) => providerExclude.test(name))).toBe(true);
    expect(lowNames.every((name) => lowPoolMatch.test(name))).toBe(true);
    expect(
      [...nodeNames.slice(0, 3), ...keptDecimalNames, japanHigh].some((name) =>
        providerExclude.test(name)
      )
    ).toBe(false);
    expect(
      [...keptDecimalNames, japanHigh].some((name) => lowPoolMatch.test(name))
    ).toBe(false);
    expect(mihomoRegex(auto.filter).test(japanHigh)).toBe(false);
    for (const group of [byName('🇯🇵 日本节点'), byName(AI_MANUAL_GROUP)]) {
      const filters = group['exclude-filter']
        .split('`')
        .map((pattern: string) => mihomoRegex(pattern));
      expect(filters.some((pattern: RegExp) => pattern.test(japanHigh))).toBe(
        true
      );
      expect(
        filters.some((pattern: RegExp) => pattern.test(keptDecimalNames[1]))
      ).toBe(false);
    }
  });
});
