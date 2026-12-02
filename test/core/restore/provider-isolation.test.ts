import type { ClashType } from '../../../src/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { load } from 'js-yaml';
import { createApp } from '../../../src/app';
import { DEFAULT_CONFIG } from '../../../src/config';
import { highMultiplierPattern } from '../../../src/core/parser/subscription';

const countries = [
    ['🇯🇵 日本节点', '日本|🇯🇵|\\bJP\\b'],
    ['🇸🇬 新加坡节点', '新加坡|🇸🇬|\\bSG\\b'],
    ['🇺🇸 美国节点', '美国|🇺🇸|\\bUS\\b'],
    ['🇼🇸 台湾节点', '台湾|台北|🇹🇼|\\bTW\\b'],
    ['🇭🇰 香港节点', '香港|🇭🇰|\\bHK\\b']
];
const low = String.raw`低倍率|低倍|(?<![A-Za-z\d.])(?:[xX×]\s*)?0?\.0*[1-9]\d*(?![\d.])`;
const regionFilters = new Map([
    ...countries,
    ['🌐 其他地区', '德国|法国|英国|加拿大'],
    ['🐢 低倍率节点', low],
    ['🔥 高倍率节点', highMultiplierPattern],
    ['💎 高质量节点', 'IEPL|IPLC|IPEL|IPEE|家宽']
]);
const targets = ['🤖 ChatGPT', '🤖 Gemini', '🤖 Claude', '🤖 Copilot', '🤖 Grok', '🤖 国外AI服务', '🇬 谷歌服务', '📢 谷歌FCM'];
const aiGroups = ['🤖 AI日本', '🤖 AI新加坡', '🤖 AI美国', '🤖 AI台湾', '🤖 AI其他手动'];
const choices = [...aiGroups, '🎯 全球直连'];
const regular = ['🚀 手动选择', '♻️ 自动选择', ...regionFilters.keys()];
const app = createApp({ repo: null });

function backendConfig(): ClashType {
    return {
        proxies: [],
        'proxy-groups': [
            { name: '🎯 全球直连', type: 'select', proxies: ['DIRECT'] },
            { name: '🚀 手动选择', type: 'select', proxies: ['♻️ 自动选择'] },
            { name: '♻️ 自动选择', type: 'url-test', proxies: ['DIRECT'], interval: 600, 'exclude-filter': 'ExistingAutoExclude' },
            ...[...regionFilters].map(([name]) => ({
                name, type: 'url-test', proxies: ['DIRECT'], interval: 600,
                ...(name === '🇺🇸 美国节点' ? { 'exclude-filter': 'ExistingUsExclude' } : {})
            })),
            { name: 'Custom source selector', type: 'select', proxies: ['🎯 全球直连'], use: ['订阅 1'], filter: 'ExistingCustomFilter' },
            ...targets.map(name => ({
                name, type: 'select', proxies: ['♻️ 自动选择', '🎯 全球直连'], use: ['订阅 1'],
                'include-all': true, 'include-all-proxies': true, 'include-all-providers': true,
                filter: 'LegacyAiFilter', 'exclude-filter': 'LegacyAiExclude'
            }))
        ],
        rules: ['GEOSITE,private,🎯 全球直连', 'MATCH,🚀 手动选择']
    };
}

const ini = [
    'ruleset=🎯 全球直连,[]GEOSITE,private',
    'ruleset=🚀 手动选择,[]FINAL',
    'custom_proxy_group=🎯 全球直连`select`[]DIRECT',
    'custom_proxy_group=🚀 手动选择`select`[]♻️ 自动选择`.*',
    'custom_proxy_group=♻️ 自动选择`url-test`.*`https://www.gstatic.com/generate_204`600,,50',
    ...[...regionFilters].map(([name, filter]) => 'custom_proxy_group=' + name + '`url-test`' + filter + '`https://www.gstatic.com/generate_204`600,,50'),
    'custom_proxy_group=Custom source selector`select`[]🎯 全球直连',
    ...targets.map(name => 'custom_proxy_group=' + name + '`select`[]♻️ 自动选择`[]🎯 全球直连')
].join('\n');

async function convert(count: number): Promise<ClashType> {
    const sources = Array.from({ length: count }, (_, i) => 'https://source' + (i + 1) + '.example/sub?token=fictional-' + (i + 1));
    vi.stubGlobal('fetch', vi.fn(async input => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.href === DEFAULT_CONFIG.REMOTE_CONFIG) return new Response(ini);
        expect(url.origin).toBe(DEFAULT_CONFIG.BACKEND);
        expect(url.href).not.toMatch(/source\d+\.example|fictional-/);
        return Response.json(backendConfig());
    }));
    const request = new URL('https://worker.example/sub');
    request.searchParams.set('target', 'clash');
    request.searchParams.set('url', sources.join('|'));
    request.searchParams.set('exclude', '(?i)(官网|公告)');
    const response = await app.fetch(new Request(request, { headers: { 'User-Agent': 'clash.meta/pool-test' } }), {} as Env);
    const body = await response.text();
    expect(response.status, body).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const result = load(body) as ClashType;
    expect(Object.values(result['proxy-providers']).map((provider: any) => provider.url)).toEqual(sources);
    return result;
}

function byName(config: ClashType, name: string) {
    const group = config['proxy-groups'].find(group => group.name === name);
    expect(group, name).toBeDefined();
    return group!;
}

function accepts(group: ClashType['proxy-groups'][number], name: string): boolean {
    const filter = group.filter as string | undefined;
    const exclude = group['exclude-filter'] as string | undefined;
    const matches = (pattern: string) => new RegExp(pattern).test('[订阅 1] ' + name);
    return (!filter || matches(filter)) && !(exclude?.split('`').some(matches));
}

afterEach(() => vi.unstubAllGlobals());

describe('fixed subscription provider isolation', () => {
    it.each([7, 2])('isolates or falls back provider pools for %i subscriptions through /sub', async count => {
        const result = await convert(count);
        const providers = Object.keys(result['proxy-providers']);
        const ai = providers.slice(0, Math.min(count, 3));
        const normal = count > 3 ? providers.slice(3) : providers;
        for (const name of regular) expect(byName(result, name).use, name).toEqual(normal);
        expect(byName(result, 'Custom source selector')).toMatchObject({ use: normal, filter: 'ExistingCustomFilter' });
        for (const name of aiGroups) expect(byName(result, name).use, name).toEqual(ai);
        if (count > 3) expect(normal.filter(name => ai.includes(name))).toEqual([]);
        for (const provider of Object.values(result['proxy-providers']) as any[]) {
            expect(provider.type).toBe('http');
            expect(provider.interval).toBe(14400);
            expect(provider.header).toEqual({ 'User-Agent': ['clash.meta/pool-test'] });
            expect(provider['exclude-filter']).toBe('(?i)(官网|公告)');
        }
        for (const name of targets) {
            const group = byName(result, name);
            expect(group.proxies, name).toEqual(choices);
            expect(group.use).toBeUndefined();
            expect(group['include-all']).toBeUndefined();
            expect(group['include-all-proxies']).toBeUndefined();
            expect(group['include-all-providers']).toBeUndefined();
            expect(group.filter).toBeUndefined();
            expect(group['exclude-filter']).toBeUndefined();
        }
        for (const name of regular.slice(1)) expect(byName(result, name).interval).toBe(600);
        const auto = byName(result, '♻️ 自动选择');
        expect(auto.filter).toBe('^(?!.*' + highMultiplierPattern + ').*$');
        expect(auto['exclude-filter']).toContain('ExistingAutoExclude');
        for (const name of ['日本 低倍率', '美国 0.1倍', '新加坡 x0.2', '日本 0.01x', '香港 合适下载']) {
            expect(accepts(auto, name), name).toBe(false);
        }
        expect(accepts(auto, '日本 日常 1x')).toBe(true);
        expect(accepts(auto, '日本 日常 x2')).toBe(false);
        const lowGroup = byName(result, '🐢 低倍率节点');
        expect(lowGroup.filter).toBe(low);
        expect(lowGroup['exclude-filter']).toBeUndefined();
        for (const name of ['日本 低倍率', '美国 0.1倍', '新加坡 x0.2', '日本 0.01x']) {
            expect(accepts(lowGroup, name), name).toBe(true);
        }
        expect(byName(result, '🇺🇸 美国节点')['exclude-filter']).toContain('ExistingUsExclude');
    });

    it('uses regional fallback groups and keeps Hong Kong in the manual remainder', async () => {
        const result = await convert(7);
        for (let i = 0; i < 4; i++) {
            const group = byName(result, aiGroups[i]);
            expect(group).toMatchObject({
                type: 'fallback', interval: 300, url: 'https://chatgpt.com/favicon.ico',
                'expected-status': 200, 'empty-fallback': 'COMPATIBLE'
            });
            expect(group.filter).toBe(countries[i][1]);
            expect(accepts(group, countries[i][0] + ' 专线 1x')).toBe(true);
            for (const bad of ['香港 HK', 'HK01', 'HKG01', 'MO-03', 'RU2', '澳门 MO', '俄罗斯 RU', '低倍率', '0.1倍', '0.01x', '合适下载', '白嫖', '免费', '测试', '实验']) {
                expect(accepts(group, countries[i][0] + ' ' + bad), bad).toBe(false);
            }
        }
        const remainder = byName(result, '🤖 AI其他手动');
        expect(remainder).toMatchObject({ type: 'select', 'empty-fallback': 'COMPATIBLE' });
        for (const name of ['香港 HK IEPL', 'HK01', 'HKG01', '香港 免费 0.1倍', '澳门 MO', '德国 低倍率', '俄罗斯 RU']) {
            expect(accepts(remainder, name), name).toBe(true);
        }
        for (const name of ['日本 JP', '新加坡 SG', '美国 US', '台湾 TW', '官网 公告', '剩余流量', '到期时间']) {
            expect(accepts(remainder, name), name).toBe(false);
        }
        expect(result['proxy-groups'].filter(group => group.name.startsWith('🤖 AI'))).toHaveLength(5);
    });
});
