import type { ClashType } from '../../types';

const regularChoices = [
    '🚀 手动选择', '♻️ 自动选择', '🇭🇰 香港节点', '🇺🇸 美国节点', '🇯🇵 日本节点',
    '🇸🇬 新加坡节点', '🇹🇼 台湾节点', '🌐 其他地区', '🐢 低倍率节点', '🔥 高倍率节点'
];
const aiBusiness = [
    '🤖 ChatGPT', '🤖 Gemini', '🤖 Claude', '🤖 Copilot', '🤖 Grok', '🤖 国外AI服务',
    '🤖 国内AI服务', '🇬 谷歌服务', '📢 谷歌FCM'
];
const aiNodes = ['🇯🇵 AI日本', '🇸🇬 AI新加坡', '🇺🇸 AI美国', '🇹🇼 AI台湾', '🌐 AI其他手动'];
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
    ['🤖 AI美国', '🇺🇸 AI美国'], ['🤖 AI台湾', '🇹🇼 AI台湾'],
    ['🤖 AI其他手动', '🌐 AI其他手动']
]);
const removedGroup = '💎 高质量节点';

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
    if (hasProviders) {
        for (const group of groups) {
            if (group.type !== 'select') continue;
            if (group.name === '🚀 手动选择') {
                group.proxies = choices.filter(name => name !== group.name);
            } else if (regularBusiness.has(group.name)) {
                const old = group.proxies ?? [];
                const preferDirect = directFirst.has(group.name) || old[0] === '🎯 全球直连';
                group.proxies = preferDirect ? ['🎯 全球直连', ...choices]
                    : [...choices, ...(old.includes('🎯 全球直连') ? ['🎯 全球直连'] : [])];
            }
        }
    }
    const leading = ['🚀 手动选择', '♻️ 自动选择', ...aiBusiness, ...aiNodes,
        ...overseasBusiness, ...systemBusiness];
    const trailing = regularChoices.slice(2);
    const known = new Set([...leading, ...trailing]);
    const byName = new Map(groups.map(group => [group.name, group]));
    config['proxy-groups'] = [
        ...leading.flatMap(name => byName.has(name) ? [byName.get(name)!] : []),
        ...groups.filter(group => !known.has(group.name)),
        ...trailing.flatMap(name => byName.has(name) ? [byName.get(name)!] : [])
    ];
}
