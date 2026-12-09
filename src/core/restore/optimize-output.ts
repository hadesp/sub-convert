import type { ClashType } from '../../types';

const lowFirst = new Set(['📹 YouTube', '🎶 TikTok', '🎥 Netflix', '🎥 DisneyPlus',
    '🎥 HBO', '🎥 PrimeVideo', '🎥 AppleTV+', '🎥 Emby']);
const directFirst = new Set(['🐟 漏网之鱼', '⏬ PT站点', '💻 开发者服务', '🚀 GitHub', '📚 学术资源']);
const adsRule = 'GEOSITE,category-ads-all,🛑 广告过滤';
const programUrl = 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/BanProgramAD.yaml';
const geositeMrs = 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/';

function normalizeMrsProviders(config: ClashType) {
    const providers = config['rule-providers'] ?? {};
    const namesByUrl = new Map<string, string>();
    const aliases = new Map<string, string>();
    for (const [name, provider] of Object.entries<Record<string, any>>(providers)) {
        const url = typeof provider.url === 'string' ? URL.parse(provider.url) : null;
        if (provider.type !== 'http' || !url?.pathname.toLowerCase().endsWith('.mrs')) continue;
        const canonical = namesByUrl.get(url.href);
        if (canonical !== undefined) {
            aliases.set(name, canonical);
            delete providers[name];
            continue;
        }
        namesByUrl.set(url.href, name);
        provider.behavior = 'domain';
        provider.format = 'mrs';
        provider.path = typeof provider.path === 'string' && provider.path
            ? provider.path.replace(/\.(?:ya?ml|mrs|txt|list)$/i, '') + '.mrs'
            : './providers/' + encodeURIComponent(name) + '_domain.mrs';
    }
    if (aliases.size) {
        config.rules = (config.rules ?? []).map((rule: string) => rule.replace(
            /(^|\()RULE-SET,([^,()]+)(?=[,)]|$)/g,
            (match, prefix, name) => aliases.has(name) ? prefix + 'RULE-SET,' + aliases.get(name) : match
        ));
    }
    return namesByUrl;
}

/** Final output policy, outside the cached public template and node-pool generation. */
export function optimizeClashOutput(config: ClashType): void {
    delete config['x-sub-convert'];
    const mrs = normalizeMrsProviders(config);
    const names = new Set(config['proxy-groups'].map(group => group.name));
    for (const group of config['proxy-groups']) {
        const first = lowFirst.has(group.name) ? '🐢 低倍率节点' : directFirst.has(group.name) ? '🎯 全球直连' : undefined;
        if (first && names.has(first) && group.type === 'select' && group.proxies) {
            group.proxies = [first, ...group.proxies.filter(name => name !== first)];
        }
    }
    if (!names.has('🎯 全球直连')) return;
    let rules = (config.rules ?? []).filter((rule: string) => !/^DOMAIN-SUFFIX,(?:edu\.cn|cn),/.test(rule))
        .map((rule: string) => rule === 'GEOIP,cn,🎯 全球直连,no-resolve' ? 'GEOIP,cn,🎯 全球直连' : rule);
    const privateMrs = 'RULE-SET,' + mrs.get(geositeMrs + 'private.mrs') + ',🎯 全球直连';
    const privateIndex = rules.findIndex((rule: string) => rule === 'GEOSITE,private,🎯 全球直连' || rule === privateMrs);
    let position = privateIndex + 1;
    if (/^GEOIP,private,/.test(rules[position] ?? '')) position++;
    rules.splice(position, 0, 'DOMAIN-SUFFIX,edu.cn,🎯 全球直连', 'DOMAIN-SUFFIX,cn,🎯 全球直连');

    const providers = config['rule-providers'] ?? {};
    const adsMrs = 'RULE-SET,' + mrs.get(geositeMrs + 'category-ads-all.mrs') + ',🛑 广告过滤';
    const hasAdsMrs = rules.includes(adsMrs);
    const adsReplacement = hasAdsMrs ? adsMrs : rules.includes(privateMrs) ? undefined : adsRule;
    const removed = new Set<string>();
    const normalized: string[] = [];
    let adsAdded = false;
    const addAds = () => {
        if (!adsAdded && adsReplacement && names.has('🛑 广告过滤')) {
            normalized.push(adsReplacement);
            adsAdded = true;
        }
    };
    // Standard non-expanded BanAD is replaced by the geosite database. Keep the
    // separate application provider so its independent panel switch still works.
    for (const rule of rules) {
        const fields = rule.split(',');
        const provider = fields[0] === 'RULE-SET' ? providers[fields[1]] : undefined;
        if (adsReplacement && fields[2] === '🛑 广告过滤' && provider?.url
            && /^https:\/\/raw\.githubusercontent\.com\/ACL4SSR\/ACL4SSR\/master\/Clash\/Providers\/BanAD\.yaml$/.test(provider.url)) {
            addAds(); removed.add(fields[1]);
        } else if ((adsReplacement && rule === adsRule) || (hasAdsMrs && rule === adsMrs)) addAds();
        else normalized.push(rule);
    }
    // Only collapse large contiguous bulk domain runs. Keep exact-domain/IP
    // exceptions and small custom runs/whitelists in their original positions.
    rules = [];
    for (let i = 0; i < normalized.length;) {
        const match = /^(?:DOMAIN-SUFFIX|DOMAIN-KEYWORD),[^,]+,(🛑 广告过滤|🍃 应用净化)$/.exec(normalized[i]);
        if (!match) { rules.push(normalized[i++]); continue; }
        const target = match[1];
        let end = i + 1;
        while (end < normalized.length && /^(?:DOMAIN-SUFFIX|DOMAIN-KEYWORD),[^,]+,/.test(normalized[end])
            && normalized[end].split(',').at(-1) === target) end++;
        if (end - i < 32 || target === '🛑 广告过滤' && !adsReplacement) {
            rules.push(...normalized.slice(i, end)); i = end; continue;
        }
        if (target === '🛑 广告过滤') {
            if (adsReplacement && !rules.includes(adsReplacement)) rules.push(adsReplacement);
        } else {
            let name = Object.keys(providers).find(name => providers[name].url === programUrl);
            if (!name) {
                name = 'BanProgramAD';
                for (let suffix = 2; Object.hasOwn(providers, name); suffix++) name = 'BanProgramAD_' + suffix;
                providers[name] = { type: 'http', behavior: 'classical', url: programUrl,
                    path: './ruleset/' + name + '.yaml', interval: 28800, proxy: '♻️ 自动选择' };
            }
            const reference = 'RULE-SET,' + name + ',🍃 应用净化';
            if (!rules.includes(reference)) rules.push(reference);
        }
        i = end;
    }
    for (const name of removed) {
        if (!rules.some((rule: string) => rule.startsWith('RULE-SET,' + name + ','))) delete providers[name];
    }
    if (Object.keys(providers).length) config['rule-providers'] = providers;
    config.rules = rules;
}
