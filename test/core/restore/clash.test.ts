import type { ClashType, VpsMap } from '../../../src/types';
import type { Parser } from '../../../src/core/parser';
import { describe, expect, it } from 'vitest';
import { ClashClient } from '../../../src/core/restore/client/clash';
import { highMultiplierPattern } from '../../../src/core/parser/subscription';

const dailyExclude = '(?i:合适下载|baipiaoyes|轻量|小火箭)';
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
const lowNames = nodeNames.filter(name => name.endsWith('0.1x'));

function groups(members: string[]): ClashType['proxy-groups'] {
    return [
        { name: '🚀 手动选择', type: 'select', proxies: [...members] },
        { name: '♻️ 自动选择', type: 'url-test', proxies: [...members], interval: 600 },
        { name: '🇺🇸 美国节点', type: 'url-test', proxies: members.filter(name => name.includes('美国')), interval: 600 },
        { name: '🇯🇵 日本节点', type: 'url-test', proxies: members.filter(name => name.includes('日本')), interval: 600 },
        { name: '🌐 其他地区', type: 'url-test', proxies: members.filter(name => name.includes('荷兰')), interval: 600 },
        { name: '🐢 低倍率节点', type: 'url-test', proxies: members.filter(name => name.endsWith('0.1x')), interval: 600 },
        { name: '🔥 高倍率节点', type: 'url-test', proxies: [], interval: 600 }
    ];
}

function directConfig(): ClashType {
    const state = {
        providers: [],
        directProviders: [
            { name: '订阅 1', url: 'https://first-source.example.invalid/sub' },
            { name: '订阅 2', url: 'https://future-source.example.invalid/export' }
        ],
        regionFilters: new Map([
            ['🇺🇸 美国节点', '美国|US'], ['🇯🇵 日本节点', '日本|JP'],
            ['🌐 其他地区', '荷兰'], ['🐢 低倍率节点', '0\\.1x']
        ]),
        stats: { parsed: 0, filtered: 0, restoreFailed: 0, final: 0 },
        excludePattern: '(?i)(官网)',
        providerUserAgent: 'clash.meta/test'
    } as unknown as Parser;
    const config: ClashType = { proxies: [], 'proxy-groups': groups([]) };
    config['proxy-groups'].find(group => group.name === '🇺🇸 美国节点')!['exclude-filter'] = 'ExistingCaseSensitive`ExistingSecond';
    return new ClashClient(config, state).getOriginConfig(new Map());
}

describe('clash restoration daily node pools', () => {
    it('removes download keywords from static test groups and preserves low-rate, manual and IPv6 nodes', () => {
        const vpsMap: VpsMap = new Map();
        const markedNames = nodeNames.map((name, index) => {
            const id = '00000000-0000-4000-8000-' + String(index).padStart(12, '0');
            vpsMap.set(id, {
                restoreClash(proxy: Record<string, any>, restoredName: string) {
                    Object.assign(proxy, { name: restoredName, type: 'ss', server: '2001:db8::1', port: 443, cipher: 'aes-128-gcm', password: 'fictional' });
                }
            } as any);
            return name + '^LINK_TO^' + id;
        });
        const config: ClashType = {
            proxies: markedNames.map(name => ({ name })),
            'proxy-groups': groups(markedNames)
        };
        // Low-group membership is backend selection of the original marker names.
        config['proxy-groups'].find(group => group.name === '🐢 低倍率节点')!.proxies = markedNames.filter((_, index) => lowNames.includes(nodeNames[index]));
        const result = new ClashClient(config).getOriginConfig(vpsMap);
        const byName = (name: string) => result['proxy-groups'].find(group => group.name === name)!;
        expect(byName('♻️ 自动选择').proxies).toEqual([...nodeNames.slice(0, 3), nodeNames.at(-3)]);
        expect(byName('🇺🇸 美国节点').proxies).toEqual([...nodeNames.slice(0, 3), nodeNames.at(-1)]);
        expect(byName('🇯🇵 日本节点').proxies).toEqual([nodeNames.at(-3)]);
        expect(byName('🌐 其他地区')).toBeUndefined();
        expect(byName('♻️ 自动选择')['exclude-filter']).toBe(dailyExclude);
        expect(byName('🇺🇸 美国节点')['exclude-filter']).toBe(dailyExclude);
        expect(byName('🐢 低倍率节点').proxies).toEqual(lowNames);
        expect(byName('🐢 低倍率节点')['exclude-filter']).toBeUndefined();
        expect(byName('🚀 手动选择').proxies).toEqual(nodeNames);
        expect(byName('🔥 高倍率节点').proxies).toEqual([nodeNames.at(-1)]);
        expect(result.proxies.map(proxy => proxy.name)).toEqual(nodeNames);
        expect(result.proxies.every(proxy => proxy.server === '2001:db8::1')).toBe(true);
    });

    it('applies the same exclusions across HTTP providers and preserves existing group and provider filters', () => {
        const result = directConfig();
        const byName = (name: string) => result['proxy-groups'].find(group => group.name === name)!;
        const us = byName('🇺🇸 美国节点');
        const auto = byName('♻️ 自动选择');
        const low = byName('🐢 低倍率节点');
        expect(us['exclude-filter']).toBe('ExistingCaseSensitive`ExistingSecond`' + dailyExclude);
        expect(us.filter).toBe('美国|US');
        expect(auto.filter).toBe('^(?!.*' + highMultiplierPattern + ').*$');
        const sources = ['订阅 1', '订阅 2'];
        for (const group of result['proxy-groups'].filter(group => group.type === 'url-test')) {
            expect(group.use).toEqual(sources);
            expect(group.interval).toBe(600);
            expect(group['empty-fallback']).toBe('COMPATIBLE');
            if (group !== us && group !== low) expect(group['exclude-filter']).toBe(dailyExclude);
        }
        expect(byName('🚀 手动选择').use).toEqual(sources);
        expect(low.filter).toBe('0\\.1x');
        expect(low['exclude-filter']).toBeUndefined();
        expect(result['proxy-providers']['订阅 1']).toMatchObject({
            type: 'http', interval: 14400, 'exclude-filter': '(?i)(官网)',
            override: { 'additional-prefix': '[订阅 1] ' }, 'health-check': { enable: false }
        });
        expect(result['proxy-providers']['订阅 2']['exclude-filter']).toBe('(?i)(官网)');
    });
});
