import type { ClashType } from '../../types';
import type { ProviderPools } from './provider-pools';

const regularChoices = [
    '♻️ 自动选择', '⚖️ 负载均衡', '🔯 故障转移', '🇭🇰 香港节点', '🇸🇬 新加坡节点',
    '🇹🇼 台湾节点', '🇯🇵 日本节点', '🇺🇸 美国节点', '🌐 其他地区', '🐢 低倍率节点',
    '🔥 高倍率节点', '⚖️ 低倍均衡'
];
const aiBusiness = [
    '🤖 ChatGPT', '🤖 Gemini', '🤖 Claude', '🤖 Copilot', '🤖 Grok', '🤖 国外AI服务',
    '🤖 国内AI服务', '🇬 谷歌服务', '📢 谷歌FCM'
];
const aiNodes = ['🇯🇵 AI日本', '🇹🇼 AI台湾', '🇸🇬 AI新加坡', '🇺🇸 AI美国', '🇭🇰 AI香港', '🌐 AI其他手动'];
const overseasBusiness = [
    '📹 YouTube', '🚀 GitHub', '💻 开发者服务', '📚 学术资源', '📨 Telegram', '🎧 Discord',
    '💬 即时通讯', '🌐 社交媒体', '🎶 TikTok', '🎥 Netflix', '🎥 DisneyPlus', '🎥 HBO',
    '🎥 PrimeVideo', '🎥 AppleTV+', '🎥 Emby', '🎻 Spotify', '📺 Bahamut', '🌎 国外媒体',
    '📰 新闻资讯', '🛒 国外电商', '🪙 加密货币', '📞 Talkatone', '⏬ PT站点'
];
const systemBusiness = [
    '🍎 苹果服务', 'Ⓜ️ 微软服务', '💾 OneDrive', '📹 Zoom', '💳 PayPal', '🎮 Steam',
    '🎮 游戏平台', '🚀 测速工具', '🌍 国外域名', '🐟 漏网之鱼', '🎯 全球直连',
    '🛑 广告过滤', '🍃 应用净化'
];
const directFirst = new Set([
    '💻 开发者服务', '📚 学术资源', '🍎 苹果服务', 'Ⓜ️ 微软服务', '💾 OneDrive',
    '🎮 Steam', '🎮 游戏平台', '💳 PayPal', '📹 Zoom', '🚀 测速工具',
    '🤖 国内AI服务', '🌍 国外域名', '🐟 漏网之鱼'
]);
const regularBusiness = new Set([
    '🤖 国内AI服务', ...overseasBusiness, ...systemBusiness.slice(0, -3)
]);
const aliases = new Map([
    ['🇼🇸 台湾节点', '🇹🇼 台湾节点'],
    ['🤖 AI日本', '🇯🇵 AI日本'], ['🤖 AI新加坡', '🇸🇬 AI新加坡'],
    ['🤖 AI美国', '🇺🇸 AI美国'], ['🤖 AI台湾', '🇹🇼 AI台湾'], ['🤖 AI香港', '🇭🇰 AI香港'],
    ['🤖 AI其他手动', '🌐 AI其他手动']
]);
const removedGroup = '💎 高质量节点';

export function addNormalProviderGroups(config: ClashType, pools: ProviderPools): void {
    const definitions = [
        ['⚖️ 负载均衡', '♻️ 自动选择', 'load-balance', 'sticky-sessions'],
        ['🔯 故障转移', '♻️ 自动选择', 'fallback', undefined],
        ['⚖️ 低倍均衡', '🐢 低倍率节点', 'load-balance', 'consistent-hashing']
    ] as const;
    const groups = config['proxy-groups'];
    for (const [name, sourceName, type, strategy] of definitions) {
        const source = groups.find(group => group.name === sourceName);
        if (!source?.use?.length) continue;
        const group = {
            name, type, use: [...(name === '🔯 故障转移' ? pools.normalFallbackProviders : source.use)],
            url: 'https://www.gstatic.com/generate_204',
            interval: 300, 'empty-fallback': 'COMPATIBLE',
            ...(strategy ? { strategy } : {}),
            ...(source.filter !== undefined ? { filter: source.filter } : {}),
            ...(source['exclude-filter'] !== undefined ? { 'exclude-filter': source['exclude-filter'] } : {})
        };
        const index = groups.findIndex(existing => existing.name === name);
        if (index < 0) groups.push(group);
        else groups[index] = group;
    }
}

export function normalizePolicyNames(config: ClashType): void {
    config['proxy-groups'] = config['proxy-groups'].filter(group => group.name !== removedGroup);
    for (const group of config['proxy-groups']) {
        group.name = aliases.get(group.name) ?? group.name;
        if (group.proxies) group.proxies = [...new Set(group.proxies
            .filter(name => name !== removedGroup).map(name => aliases.get(name) ?? name))];
    }
    config.rules = (config.rules ?? []).map((rule: string) => {
        const fields = rule.split(',');
        const index = fields.at(-1) === 'no-resolve' ? fields.length - 2 : fields.length - 1;
        const target = fields[index];
        fields[index] = target === removedGroup ? '🚀 手动选择' : aliases.get(target) ?? target;
        return fields.join(',');
    });
}

export function orderPolicyGroups(config: ClashType): void {
    const groups = config['proxy-groups'];
    const names = new Set(groups.map(group => group.name));
    const hasProviders = Object.keys(config['proxy-providers'] ?? {}).length > 0;
    const choices = regularChoices.filter(name => names.has(name));
    const directChoice = names.has('🎯 全球直连') ? ['🎯 全球直连'] : [];
    const manualChoice = names.has('🚀 手动选择') ? ['🚀 手动选择'] : [];
    const backupChoice = names.has('🛟 灾备节点') ? ['🛟 灾备节点'] : [];
    if (hasProviders) {
        for (const group of groups) {
            if (group.type !== 'select') continue;
            if (group.name === '🚀 手动选择') {
                group.proxies = [...choices, ...backupChoice, ...directChoice];
            } else if (regularBusiness.has(group.name)) {
                const old = group.proxies ?? [];
                const preferDirect = directFirst.has(group.name) || old[0] === '🎯 全球直连';
                group.proxies = preferDirect ? [...directChoice, ...manualChoice, ...choices]
                    : [...manualChoice, ...choices, ...directChoice];
            }
        }
    }
    const leading = ['🚀 手动选择', ...regularChoices.slice(0, 3), '🛟 灾备节点', ...aiBusiness, ...aiNodes,
        ...overseasBusiness, ...systemBusiness];
    const trailing = regularChoices.slice(3);
    const known = new Set([...leading, ...trailing]);
    const byName = new Map(groups.map(group => [group.name, group]));
    config['proxy-groups'] = [
        ...leading.flatMap(name => byName.has(name) ? [byName.get(name)!] : []),
        ...groups.filter(group => !known.has(group.name)),
        ...trailing.flatMap(name => byName.has(name) ? [byName.get(name)!] : [])
    ];
}
