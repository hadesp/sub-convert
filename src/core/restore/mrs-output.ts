import type { ClashType } from '../../types';
import { HTTPException } from 'hono/http-exception';

const lowFirst = new Set([
  '📹 YouTube',
  '🎶 TikTok',
  '🎥 Netflix',
  '🎥 DisneyPlus',
  '🎥 HBO',
  '🎥 PrimeVideo',
  '🎥 AppleTV+',
  '🎥 Emby'
]);
const directFirst = new Set([
  '🐟 漏网之鱼',
  '⏬ PT站点',
  '💻 开发者服务',
  '🚀 GitHub',
  '📚 学术资源'
]);
const root =
  'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/';
export function enforceMrsRules(config: ClashType): void {
  const providers: Record<string, any> = config['rule-providers'] ?? {};
  const signatures = new Map<string, string>();
  const aliases = new Map<string, string>();
  for (const [name, provider] of Object.entries(providers)) {
    const url =
      typeof provider.url === 'string' ? URL.parse(provider.url) : null;
    if (
      provider.type !== 'http' ||
      !url?.pathname.toLowerCase().endsWith('.mrs')
    )
      continue;
    provider.behavior =
      provider.behavior === 'ipcidr' || /\/geoip\//.test(url.pathname)
        ? 'ipcidr'
        : 'domain';
    provider.format = 'mrs';
    provider.path =
      typeof provider.path === 'string' && provider.path
        ? `${provider.path.replace(/\.(?:ya?ml|mrs|txt|list)$/i, '')}.mrs`
        : `./providers/${encodeURIComponent(name)}_${provider.behavior}.mrs`;
    const signature = JSON.stringify([
      url.href,
      provider.behavior,
      provider.header ?? null
    ]);
    const canonical = signatures.get(signature);
    if (canonical) {
      aliases.set(name, canonical);
      delete providers[name];
    } else signatures.set(signature, name);
  }
  config.rules = (config.rules ?? []).map((rule) =>
    rule
      .replace(
        /(^|\()GEOSITE,([^,()]+)(?=,|\))/g,
        (_match, prefix, category: string) => {
          if (!/^[\w@!.-]+$/.test(category) || category.includes('..'))
            throw new HTTPException(422, {
              message: '无法安全转换 GeoSite 分类为 MRS。'
            });
          const url = `${root + category.toLowerCase()}.mrs`;
          let name = Object.keys(providers).find(
            (name) =>
              providers[name].url === url &&
              providers[name].behavior === 'domain'
          );
          if (!name) {
            name = `mrs-${category}`;
            for (let suffix = 2; Object.hasOwn(providers, name); suffix++)
              name = `mrs-${category}-${suffix}`;
            providers[name] = {
              type: 'http',
              behavior: 'domain',
              format: 'mrs',
              url,
              path: `./ruleset/${encodeURIComponent(name)}.mrs`,
              interval: 86400
            };
          }
          return `${prefix}RULE-SET,${name}`;
        }
      )
      .replace(/(^|\()RULE-SET,([^,()]+)(?=,|\))/g, (match, prefix, name) =>
        aliases.has(name) ? `${prefix}RULE-SET,${aliases.get(name)}` : match
      )
  );
  if (config.rules.some((rule) => /(?:^|\()GEOSITE,/i.test(rule)))
    throw new HTTPException(422, {
      message: '配置包含不允许的 GeoSite 规则。'
    });
  if (Object.keys(providers).length) config['rule-providers'] = providers;
}
/** Rule compaction never substitutes an unrelated list for custom domains. */
export function optimizeClashOutput(config: ClashType): void {
  delete config['x-sub-convert'];
  enforceMrsRules(config);
  const names = new Set(config['proxy-groups'].map((group) => group.name));
  for (const group of config['proxy-groups']) {
    const first = lowFirst.has(group.name)
      ? '🐢 低倍率节点'
      : directFirst.has(group.name)
        ? '🎯 全球直连'
        : undefined;
    if (first && names.has(first) && group.type === 'select' && group.proxies)
      group.proxies = [
        first,
        ...group.proxies.filter((name) => name !== first)
      ];
  }
  if (!names.has('🎯 全球直连')) return;
  const rules = (config.rules ?? []).filter(
    (rule) => !/^DOMAIN-SUFFIX,(?:edu\.cn|cn),🎯 全球直连$/.test(rule)
  );
  const cn = rules.findIndex((rule) =>
    /^GEOIP,cn,🎯 全球直连(?:,|$)/i.test(rule)
  );
  const final = rules.findIndex((rule) => rule.startsWith('MATCH,'));
  rules.splice(
    cn >= 0 ? cn : final >= 0 ? final : rules.length,
    0,
    'DOMAIN-SUFFIX,edu.cn,🎯 全球直连',
    'DOMAIN-SUFFIX,cn,🎯 全球直连'
  );
  config.rules = rules;
}
