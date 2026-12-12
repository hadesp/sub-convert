import type { ClashType, VpsMap } from '../../../types';
import type { Parser } from '../../parser';
import type { ProviderPools } from '../provider-pools';
import { HTTPException } from 'hono/http-exception';
import { AI_MANUAL_GROUP, HIGH_QUALITY_GROUP } from '../../../config';
import { mihomoRegex } from '../../../shared/mihomo-regex';
import {
  highMultiplierPattern,
  isHighMultiplier
} from '../../parser/subscription';
import {
  addNormalProviderGroups,
  normalizePolicyNames,
  orderPolicyGroups
} from '../group-layout';
import { splitProviderPools } from '../provider-pools';

// Group-level only: download nodes remain available in manual/low-rate pools.
const downloadKeywords = '下载|大流量|省流|特惠|福利';
const lowRateKeywords = `低倍率|低倍|${downloadKeywords}`;
const lowMultiplierPattern = String.raw`${lowRateKeywords}|(?<![A-Za-z\d.])(?:[xX×]\s*)?0?\.0*[1-9]\d*(?![\d.])`;
const aiLowRatePattern = String.raw`(?i:${lowRateKeywords}|(?<![A-Za-z\d.])(?:[xX×]\s*)?0?\.(?:0*[1-3]\d*|0+[1-9]\d*)(?![\d.]))`;
const highQualityPattern =
  '(家宽|家庭宽带|住宅|商宽|(?i:(?<![A-Za-z])(?:Residential|ISP|IEPL|IPLC|IPEL|IPEE)(?![A-Za-z]))|专线|内网专线)';
const dailyNodeExcludePattern = `baipiaoyes|轻量|小火箭|${lowMultiplierPattern}`;
const lowRateGroup = '🐢 低倍率节点';
const dailyNodeExcludeRegex = mihomoRegex(dailyNodeExcludePattern, 'i');

const aiRegionGroups = [
  ['🇯🇵 AI日本', '🇯🇵 日本节点', '日本|东京|大阪|🇯🇵|(?i:\\bJP\\b|Japan)'],
  [
    '🇹🇼 AI台湾',
    '🇹🇼 台湾节点',
    '台湾|台灣|臺灣|台北|臺北|🇹🇼|🇼🇸|(?i:\\bTW\\b|Taiwan)'
  ],
  ['🇸🇬 AI新加坡', '🇸🇬 新加坡节点', '新加坡|狮城|🇸🇬|(?i:\\bSG\\b|Singapore)'],
  [
    '🇺🇸 AI美国',
    '🇺🇸 美国节点',
    '美国|美國|洛杉矶|圣何塞|🇺🇸|(?i:\\bUS\\b|\\bUSA\\b|United States)'
  ],
  [
    '🇭🇰 AI香港',
    '🇭🇰 香港节点',
    '香港|🇭🇰|(?i:\\bHK\\b|\\bHKG\\b|Hong Kong|Hongkong|(?<![A-Za-z0-9])(?:HK|HKG)[-_ ]?\\d+(?![A-Za-z0-9]))'
  ]
] as const;
const aiOtherGroup = '🌐 AI其他手动';
const aiBusinessGroups = new Set([
  '🤖 ChatGPT',
  '🤖 Gemini',
  '🤖 Claude',
  '🤖 Copilot',
  '🤖 Grok',
  '🤖 国外AI服务',
  '🇬 谷歌服务',
  '📢 谷歌FCM'
]);
const aiRegionExcludePattern =
  '(?i:澳门|澳門|俄罗斯|俄羅斯|🇲🇴|🇷🇺|Macau|Macao|Russia|(?<![A-Za-z0-9])(?:MO|MAC|RU|RUS)(?:[-_ ]?\\d+(?:[-_ ]?[A-Za-z]{2,})?)?(?![A-Za-z0-9]))';

export {
  aiLowRatePattern,
  dailyNodeExcludePattern,
  highQualityPattern,
  lowMultiplierPattern
};

function aiFilter(filters: readonly string[], index: number): string {
  const hongKong = filters[4];
  return index === 4
    ? hongKong
    : `^(?!.*(?:${hongKong}))(?=.*(?:${filters[index]})).*$`;
}

export function diagnoseNode(
  name: string,
  templateFilters?: ReadonlyMap<string, string>
) {
  const legacySlot = Number(/^\[订阅 (\d+)(?: \[\d+\])?\]/.exec(name)?.[1]);
  const code =
    /\s·\s([A-Z]{1,2})\d+\b/i.exec(name)?.[1] ??
    /^\[([A-Z]{1,2})\]\s/i.exec(name)?.[1];
  const codedSlot = code
    ? [...code.toUpperCase()].reduce(
        (number, letter) => number * 26 + letter.charCodeAt(0) - 64,
        0
      )
    : 0;
  const slot =
    legacySlot || (codedSlot >= 1 && codedSlot <= 32 ? codedSlot : undefined);
  const filters = aiRegionGroups.map(
    ([, original, fallback]) =>
      templateFilters?.get(original) ||
      (original === '🇹🇼 台湾节点'
        ? templateFilters?.get('🇼🇸 台湾节点')
        : undefined) ||
        fallback
  );
  const matches = (pattern: string) => mihomoRegex(pattern).test(name);
  const matchesAny = (patterns: string | undefined) =>
    patterns?.split('`').some(matches) ?? false;
  const aiLowRate = matches(aiLowRatePattern);
  const daily = !dailyNodeExcludeRegex.test(name);
  const checks: [string, boolean][] = aiRegionGroups.map(([group], index) => [
    group,
    (!slot || slot <= 4) &&
    !aiLowRate &&
    !matches(aiRegionExcludePattern) &&
    matches(aiFilter(filters, index))
  ]);
  const low =
    slot && slot <= 3
      ? aiLowRate
      : slot !== 4 &&
          (matches(lowMultiplierPattern) ||
              matchesAny(templateFilters?.get(lowRateGroup)));
  checks.push(
    [
      aiOtherGroup,
      (!slot || slot <= 3) && !aiLowRate && !filters.some(matches)
    ],
    [lowRateGroup, low],
    ['⚖️ 低倍均衡', low],
    [
      HIGH_QUALITY_GROUP,
      (!slot || slot >= 5) &&
      daily &&
      matches(templateFilters?.get(HIGH_QUALITY_GROUP) ?? highQualityPattern)
    ],
    ['♻️ 自动选择', (!slot || slot >= 5) && daily && !isHighMultiplier(name)]
  );
  return {
    name,
    matched: checks.filter(([, match]) => match).map(([group]) => group),
    excluded: checks.filter(([, match]) => !match).map(([group]) => group)
  };
}

function isolateProviderPools(
  config: ClashType,
  pools: ProviderPools,
  state?: Parser
): void {
  const {
    aiBaseProviders,
    aiFallbackProviders,
    normalProviders,
    backupProviders
  } = pools;
  if (!normalProviders.length) return;
  const groups = config['proxy-groups'];
  const regionFilters = aiRegionGroups.map(
    ([, original, fallback]) =>
      state?.regionFilters.get(original) ||
      (original === '🇹🇼 台湾节点'
        ? state?.regionFilters.get('🇼🇸 台湾节点')
        : undefined) ||
        groups.find((group) => group.name === original)?.filter ||
        fallback
  );
  // Preserve the previous HK exclusion for other regions without excluding
  // Hong Kong from its own fallback group. All five share the same exclusions.
  const aiNames = [...aiRegionGroups.map(([name]) => name), aiOtherGroup];
  const generatedNames = new Set<string>([
    ...aiNames,
    '🛟 灾备节点',
    HIGH_QUALITY_GROUP
  ]);
  const extraAiProviders = aiBaseProviders.filter(
    (name) => !normalProviders.includes(name)
  );
  // The ordinary pool falls back to subscription 4 at exactly four sources.
  // Only the low-rate and premium groups need stricter membership.
  const qualityProviders = normalProviders.filter(
    (name) =>
      !aiBaseProviders.includes(name) && !backupProviders.includes(name)
  );
  const excludeBackup = extraAiProviders.length > 0 || !!state?.sourceSlots;
  const lowRateProviders = [
    ...normalProviders.filter(
      (name) => !excludeBackup || !backupProviders.includes(name)
    ),
    ...extraAiProviders
  ];

  const profileCodes = extraAiProviders.map(
    (name) =>
      state?.directProviders.find((source) => source.name === name)
        ?.profileCode
  );
  const extraPrefixes = extraAiProviders.map((name) => {
    const provider = config['proxy-providers'][name];
    const prefix = `[${name}] `;
    if (provider.type === 'inline') {
      provider.override = { ...provider.override, 'additional-prefix': prefix };
    }
    return (provider.override?.['additional-prefix'] ?? prefix)
      .trimEnd()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });

  // Inline sources expose the same restored objects as the top-level list.
  // Limit explicit node references as well as use so mixed inputs stay isolated.
  const normalNodes = new Set<string>();
  for (const name of normalProviders) {
    for (const node of config['proxy-providers'][name].payload ?? []) {
      if (typeof node?.name === 'string') normalNodes.add(node.name);
    }
  }
  const nodeNames = new Set(config.proxies.map((proxy) => proxy.name));
  for (const group of groups) {
    if (generatedNames.has(group.name) || aiBusinessGroups.has(group.name))
      continue;
    if (group.name === lowRateGroup) {
      group.use = lowRateProviders;
      const filter =
        state?.regionFilters.get(lowRateGroup) ||
        group.filter ||
        lowMultiplierPattern;
      group.filter = filter.includes(downloadKeywords)
        ? filter
        : `(?:${filter})|${downloadKeywords}`;
      if (extraPrefixes.length) {
        const prefix = profileCodes.every(Boolean)
          ? state?.directProviders[0]?.sanitizeNodes === false
            ? String.raw`(?i:^\[(?:${profileCodes.join('|')})\]\s)`
            : String.raw`(?i:\s·\s(?:${profileCodes.join('|')})\d+\b)`
          : `^(?:${extraPrefixes.join('|')})`;
        const excluded = `${prefix}(?!.*${aiLowRatePattern}).*$`;
        group['exclude-filter'] = [group['exclude-filter'], excluded]
          .filter(Boolean)
          .join('`');
      }
      delete group.proxies;
      delete group['include-all'];
      delete group['include-all-proxies'];
      delete group['include-all-providers'];
      group['empty-fallback'] = 'COMPATIBLE';
      continue;
    }
    if (group.use?.length) {
      group.use = [...normalProviders];
      delete group['include-all'];
      delete group['include-all-proxies'];
      delete group['include-all-providers'];
      if (group.proxies)
        group.proxies = group.proxies.filter(
          (name) => !nodeNames.has(name) || normalNodes.has(name)
        );
    }
  }
  const replacements: ClashType['proxy-groups'] = aiFallbackProviders.length
    ? aiRegionGroups.map(([name], index) => ({
        name,
        type: 'fallback',
        interval: 300,
        url: 'https://gemini.google.com/',
        'expected-status': index < 4 ? '200/302' : 200,
        'max-failed-times': 3,
        'empty-fallback': 'COMPATIBLE',
        use: [...aiFallbackProviders],
        filter: aiFilter(regionFilters, index),
        'exclude-filter': [aiRegionExcludePattern, aiLowRatePattern].join('`')
      }))
    : [];
  if (aiBaseProviders.length)
    replacements.push({
      name: aiOtherGroup,
      type: 'select',
      use: [...aiBaseProviders],
      'empty-fallback': 'COMPATIBLE',
      'exclude-filter': [...regionFilters, aiLowRatePattern].join('`')
    });
  if (backupProviders.length)
    replacements.push({
      name: '🛟 灾备节点',
      type: 'select',
      use: [...backupProviders],
      'empty-fallback': 'COMPATIBLE'
    });
  if (qualityProviders.length)
    replacements.push({
      name: HIGH_QUALITY_GROUP,
      type: 'select',
      use: qualityProviders,
      'empty-fallback': 'COMPATIBLE',
      filter:
        state?.regionFilters.get(HIGH_QUALITY_GROUP) || highQualityPattern,
      'exclude-filter': `(?i:${dailyNodeExcludePattern})`
    });
  config['proxy-groups'] = groups.filter(
    (group) => !generatedNames.has(group.name)
  );
  config['proxy-groups'].push(...replacements);
  const available = new Set(replacements.map((group) => group.name));
  const aiChoices = [...aiNames, HIGH_QUALITY_GROUP].filter((name) =>
    available.has(name)
  );
  for (const group of config['proxy-groups']) {
    if (group.proxies)
      group.proxies = group.proxies.filter(
        (name) => !generatedNames.has(name) || available.has(name)
      );
    if (!aiBusinessGroups.has(group.name)) continue;
    group.proxies = [...aiChoices, '🎯 全球直连'];
    delete group.use;
    delete group['include-all'];
    delete group['include-all-proxies'];
    delete group['include-all-providers'];
    delete group.filter;
    delete group['exclude-filter'];
  }
}

// In subscription YAML, null optional fields mean "unset". Mihomo's inline
// provider decoder rejects explicit nulls (for example VLESS flow: null).
// Keep all actual values, including false/0/empty strings and array positions.
function omitUnsetFields(value: any): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) omitUnsetFields(item);
    return;
  }
  for (const key of Object.keys(value)) {
    if (value[key] === null || value[key] === undefined) delete value[key];
    else omitUnsetFields(value[key]);
  }
}

export class ClashClient {
  constructor(
    private confuseConfig: ClashType,
    private state?: Parser
  ) {}

  public getOriginConfig(vpsMap: VpsMap): ClashType {
    const config = this.confuseConfig;
    const names = new Set<string>([
      'DIRECT',
      'REJECT',
      'REJECT-DROP',
      'PASS',
      'COMPATIBLE',
      'GLOBAL',
      '⚖️ 负载均衡',
      '🔯 故障转移',
      '⚖️ 低倍均衡',
      '🛟 灾备节点',
      HIGH_QUALITY_GROUP,
      ...aiRegionGroups.map(([name]) => name),
      aiOtherGroup,
      ...(config['proxy-groups'] ?? []).map((g) => g.name)
    ]);
    const references = new Map<string, string>();
    const restored = new Map<string, Record<string, any>>();
    const fail = (count = 1): never => {
      if (this.state) this.state.stats.restoreFailed += count;
      throw new HTTPException(502, {
        message: `Proxy restoration/count mismatch; counts=${JSON.stringify(this.state?.stats ?? { expected: vpsMap.size, final: restored.size })}`
      });
    };
    for (const proxy of config.proxies ?? []) {
      const oldName = proxy.name;
      const match = oldName?.match(
        /\^LINK_TO\^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i
      );
      const id = match?.[1];
      if (!id || !vpsMap.has(id) || restored.has(id)) fail();
      const parser = vpsMap.get(id!)!;
      // Keep backend Emoji/type decoration but remove only the marker.
      let name = oldName.replace(match![0], '').replace(/^#/, '');
      const base = name;
      let suffix = 2;
      while (names.has(name)) name = `${base} [${suffix++}]`;
      names.add(name);
      try {
        parser.restoreClash(proxy, name);
        omitUnsetFields(proxy);
        if (
          !proxy.type ||
          !proxy.server ||
          !Number.isInteger(Number(proxy.port)) ||
          Number(proxy.port) < 1 ||
          Number(proxy.port) > 65535
        )
          fail();
      } catch (error) {
        if (error instanceof HTTPException) throw error;
        fail();
      }
      references.set(oldName, name);
      restored.set(id!, proxy);
    }
    const missing = [...vpsMap.keys()].filter((id) => !restored.has(id));
    if (missing.length) fail(missing.length);
    const nodeNames = new Set(config.proxies.map((p) => p.name));
    for (const group of config['proxy-groups'] ?? []) {
      if (group.proxies)
        group.proxies = group.proxies.map(
          (name) => references.get(name) ?? name
        );
    }
    const providers = config['proxy-providers'] ?? {};
    const providerNames = new Set<string>([
      ...Object.keys(providers),
      ...names
    ]);
    const sourceProviders: string[] = [];
    for (const source of this.state?.providers ?? []) {
      let name = source.name;
      let suffix = 2;
      while (providerNames.has(name)) name = `${source.name} [${suffix++}]`;
      providerNames.add(name);
      const payload = source.ids.map((id) => restored.get(id) ?? fail());
      if (!payload.length)
        throw new HTTPException(422, {
          message: 'An input provider has no unfiltered nodes'
        });
      providers[name] = {
        type: 'inline',
        payload,
        'health-check': structuredClone(
          source.definition?.['health-check'] ?? { enable: false }
        ),
        ...(source.definition
          ? { 'x-original-provider': structuredClone(source.definition) }
          : { 'x-subscription-source': source.name })
      };
      sourceProviders.push(name);
    }
    const directNames: string[] = [];
    for (const source of this.state?.directProviders ?? []) {
      let name = source.name;
      for (let suffix = 2; providerNames.has(name); suffix++)
        name = `${source.name} [${suffix}]`;
      providerNames.add(name);
      const userAgent = this.state?.providerUserAgent;
      const header = {
        ...(userAgent ? { 'User-Agent': [userAgent] } : {}),
        ...source.headers
      };
      providers[name] = {
        type: 'http',
        url: source.url,
        interval: source.interval ?? 14400,
        ...(Object.keys(header).length ? { header } : {}),
        ...(this.state?.includePattern
          ? { filter: this.state.includePattern }
          : {}),
        ...(this.state?.excludePattern
          ? { 'exclude-filter': this.state.excludePattern }
          : {}),
        ...(source.sanitizeNodes
          ? {}
          : {
              override: {
                'additional-prefix': `[${source.profileCode ?? name}] `
              }
            }),
        'health-check': { enable: false }
      };
      directNames.push(name);
    }
    if (Object.keys(providers).length) config['proxy-providers'] = providers;
    // The same real objects are exposed under their sources for Mihomo's
    // provider panel; no extra top-level proxy or invented endpoint is added.
    const manual = config['proxy-groups']?.find(
      (g) => g.name === '🚀 手动选择'
    );
    if (manual) {
      // Providers already expose these same nodes. Avoid listing each one
      // twice in the manual selector while retaining its policy choices.
      manual.proxies = sourceProviders.length
        ? (manual.proxies ?? []).filter((name) => !nodeNames.has(name))
        : [...new Set([...(manual.proxies ?? []), ...nodeNames])];
      manual.use = [
        ...new Set([...(manual.use ?? []), ...sourceProviders, ...directNames])
      ];
    }
    const high = new Set(
      config.proxies.filter((p) => isHighMultiplier(p.name)).map((p) => p.name)
    );
    for (const group of config['proxy-groups'] ?? []) {
      const isAiManual =
        group.type === 'select' && group.name === AI_MANUAL_GROUP;
      if (group.name === '🔥 高倍率节点')
        group.proxies = config.proxies
          .filter((p) => high.has(p.name))
          .map((p) => p.name);
      if (group.name === '♻️ 自动选择')
        group.proxies = (group.proxies ?? []).filter((name) =>
          nodeNames.has(name)
        );
      if (
        isAiManual ||
        ((group.name.endsWith('节点') || group.name === '🌐 其他地区') &&
            group.type === 'url-test')
      ) {
        // SubConverter fills each empty chunk with DIRECT. Merge first,
        // then remove all non-node filler; populated chunks remain intact.
        group.proxies = (group.proxies ?? []).filter((name) =>
          nodeNames.has(name)
        );
        delete group.use;
        delete group['include-all'];
        delete group['include-all-proxies'];
        delete group['include-all-providers'];
        delete group['empty-fallback'];
      }
      if (
        isAiManual ||
        (group.type === 'url-test' && group.name !== '🐢 低倍率节点')
      ) {
        const excludesHigh = group.name !== '🔥 高倍率节点';
        const filters = [
          group['exclude-filter'],
          `(?i:${dailyNodeExcludePattern})`
        ];
        // Auto already excludes high multipliers in its provider filter.
        if (excludesHigh && group.name !== '♻️ 自动选择')
          filters.push(highMultiplierPattern);
        group['exclude-filter'] = filters.filter(Boolean).join('`');
        group.proxies = (group.proxies ?? []).filter(
          (name) =>
            !dailyNodeExcludeRegex.test(name) &&
            (!excludesHigh || !high.has(name))
        );
      }
      if (isAiManual) {
        group.proxies = ['REJECT', ...(group.proxies ?? [])];
        group['empty-fallback'] = 'REJECT';
      }
    }
    if (directNames.length) {
      for (const group of config['proxy-groups'] ?? []) {
        const isAiManual =
          group.type === 'select' && group.name === AI_MANUAL_GROUP;
        if (group.type !== 'url-test' && !isAiManual) continue;
        const filter =
          group.name === '🔥 高倍率节点'
            ? highMultiplierPattern
            : group.name === '♻️ 自动选择'
              ? `^(?!.*${highMultiplierPattern}).*$`
              : this.state?.regionFilters.get(group.name);
        if (!filter) continue;
        group.use = [...new Set([...(group.use ?? []), ...directNames])];
        group.filter = filter;
        if (!isAiManual) {
          group.proxies = (group.proxies ?? []).filter((name) =>
            nodeNames.has(name)
          );
          // Keep the group available when its providers have no matches.
          group['empty-fallback'] = 'COMPATIBLE';
        }
      }
    }
    normalizePolicyNames(config);
    const pools = splitProviderPools(
      Object.keys(providers),
      this.state?.sourceSlots
    );
    isolateProviderPools(config, pools, this.state);
    addNormalProviderGroups(config, pools);
    orderPolicyGroups(config);
    const removed = new Set<string>();
    // User authorized removing empty node-only groups and their references.
    for (const group of config['proxy-groups'] ?? []) {
      if (
        group.type === 'url-test' &&
        (group.name.endsWith('节点') ||
            group.name === '🌐 其他地区' ||
            group.name === '♻️ 自动选择') &&
            !group.proxies?.length &&
            !group.use?.length
      ) {
        removed.add(group.name);
      }
    }
    config['proxy-groups'] = (config['proxy-groups'] ?? []).filter(
      (g) => !removed.has(g.name)
    );
    for (const group of config['proxy-groups']) {
      if (group.proxies)
        group.proxies = group.proxies.filter((name) => !removed.has(name));
    }
    // A removed region referenced directly by a rule has no valid replacement.
    // Fail instead of silently sending it to another country or DIRECT.
    for (const rule of config.rules ?? []) {
      const parts = rule.split(',');
      const target =
        parts.at(-1) === 'no-resolve' ? parts.at(-2) : parts.at(-1);
      if (removed.has(target))
        throw new HTTPException(422, {
          message: 'Rule references an empty region group'
        });
    }
    const valid = new Set([
      'DIRECT',
      'REJECT',
      'REJECT-DROP',
      'PASS',
      'COMPATIBLE',
      ...nodeNames,
      ...config['proxy-groups'].map((g) => g.name)
    ]);
    for (const group of config['proxy-groups']) {
      if (!(group.proxies?.length || group.use?.length))
        throw new HTTPException(422, {
          message: 'Empty business policy group'
        });
      if (
        group.proxies?.some((name) => !valid.has(name)) ||
        group.use?.some((name: string) => !Object.hasOwn(providers, name))
      )
        throw new HTTPException(502, {
          message: 'Invalid group reference after restoration'
        });
    }
    for (const provider of Object.values(
      config['rule-providers'] ?? {}
    ) as Array<Record<string, any>>) {
      if (provider.type === 'http') provider.proxy ??= '♻️ 自动选择';
    }
    if (this.state) {
      this.state.stats.final = config.proxies.length;
      if (
        this.state.stats.parsed - this.state.stats.filtered !==
        this.state.stats.final
      )
        fail();
      config['x-sub-convert'] = {
        ...this.state.stats,
        providers: Object.keys(providers).length,
        removedEmptyGroups: [...removed]
      };
    }
    return config;
  }
}
