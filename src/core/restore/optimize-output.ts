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

function configureFullFakeIpFilter(config: ClashType, mrs: Map<string, string>): void {
    const privateProvider = mrs.get(geositeMrs + 'private.mrs');
    const gamesProvider = mrs.get(geositeMrs + 'category-games@cn.mrs');
    if (!privateProvider || !gamesProvider) return;

    const dns = config.dns ?? {};
    const mode = dns['fake-ip-filter-mode'] ?? 'blacklist';
    if (mode !== 'blacklist') return;

    const providers = config['rule-providers'];
    const appleProviders = ['apple-cn', 'apple-pki'].map(category => {
        const url = geositeMrs + category + '.mrs';
        const existing = mrs.get(url);
        if (existing) return existing;
        let name = category;
        for (let suffix = 2; Object.hasOwn(providers, name); suffix++) name = category + '_' + suffix;
        providers[name] = {
            type: 'http', behavior: 'domain', format: 'mrs', url,
            path: './rule_provider/' + name + '.mrs', interval: 86400, proxy: providers[privateProvider].proxy
        };
        return name;
    });
    const filters = [privateProvider, ...appleProviders, gamesProvider].map(name => 'rule-set:' + name);
    const existingFilters = (dns['fake-ip-filter'] ?? []).filter((value: string) => !/^geosite:/i.test(value.trim()));
    config.dns = {
        ...dns,
        'fake-ip-filter-mode': mode,
        'fake-ip-filter': [...new Set([...filters, '+.captive.apple.com', '+.push.apple.com',
            '*.lan', '*.local', '+.pool.ntp.org', '+.msftconnecttest.com', '+.msftncsi.com', '+.stun.*.*', '+.edu.cn',
            ...existingFilters])]
    };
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
    const privateProvider = mrs.get(geositeMrs + 'private.mrs');
    const privateMrs = privateProvider && 'RULE-SET,' + privateProvider + ',🎯 全球直连';
    const privateIndex = rules.findIndex((rule: string) => rule === 'GEOSITE,private,🎯 全球直连' || rule === privateMrs);
    let position = privateIndex + 1;
    if (/^GEOIP,private,/.test(rules[position] ?? '')) position++;
    rules.splice(position, 0, 'DOMAIN-SUFFIX,edu.cn,🎯 全球直连', 'DOMAIN-SUFFIX,cn,🎯 全球直连');

    const providers = config['rule-providers'] ?? {};
    const adsUrl = geositeMrs + 'category-ads-all.mrs';
    let adsProvider = mrs.get(adsUrl);
    const explicitAdsMrs = adsProvider && 'RULE-SET,' + adsProvider + ',🛑 广告过滤';
    const useAdsMrs = adsProvider !== undefined || (privateMrs !== undefined && rules.includes(privateMrs));
    const adsReplacement = () => {
        if (!useAdsMrs) return adsRule;
        if (adsProvider === undefined) {
            adsProvider = 'category-ads-all';
            for (let suffix = 2; Object.hasOwn(providers, adsProvider); suffix++) adsProvider = 'category-ads-all_' + suffix;
            providers[adsProvider] = { type: 'http', behavior: 'domain', format: 'mrs', url: adsUrl,
                path: './providers/' + adsProvider + '_domain.mrs', interval: 86400, proxy: '♻️ 自动选择' };
        }
        return 'RULE-SET,' + adsProvider + ',🛑 广告过滤';
    };
    const removed = new Set<string>();
    const normalized: string[] = [];
    let adsAdded = false;
    const addAds = () => {
        if (!adsAdded && names.has('🛑 广告过滤')) {
            normalized.push(adsReplacement());
            adsAdded = true;
        }
    };
    // Keep the standard ad category and the independent application provider
    // when switching the Full template from GeoSite to MRS.
    for (const rule of rules) {
        const fields = rule.split(',');
        const provider = fields[0] === 'RULE-SET' ? providers[fields[1]] : undefined;
        if (fields[2] === '🛑 广告过滤' && provider?.url
            && /^https:\/\/raw\.githubusercontent\.com\/ACL4SSR\/ACL4SSR\/master\/Clash\/Providers\/BanAD\.yaml$/.test(provider.url)) {
            addAds(); removed.add(fields[1]);
        } else if (rule === adsRule || rule === explicitAdsMrs) addAds();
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
        if (end - i < 32) { rules.push(...normalized.slice(i, end)); i = end; continue; }
        if (target === '🛑 广告过滤') {
            const replacement = adsReplacement();
            if (!rules.includes(replacement)) rules.push(replacement);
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
    configureFullFakeIpFilter(config, mrs);
}
