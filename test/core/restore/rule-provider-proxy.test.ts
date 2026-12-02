import { afterEach, describe, expect, it, vi } from 'vitest';
import { load } from 'js-yaml';
import { createApp } from '../../../src/app';
import { DEFAULT_CONFIG } from '../../../src/config';
import type { ClashType } from '../../../src/types';

const app = createApp({ repo: null });
const template = [
    'custom_proxy_group=🎯 全球直连`select`[]DIRECT',
    'custom_proxy_group=🚀 手动选择`select`[]♻️ 自动选择`.*',
    'custom_proxy_group=♻️ 自动选择`url-test`.*`https://www.gstatic.com/generate_204`600,,50',
    'ruleset=🎯 全球直连,[]FINAL'
].join('\n');

function ruleProviders() {
    return {
        github: { type: 'http', behavior: 'domain', url: 'https://raw.githubusercontent.com/example/rules/main/domains.yaml', interval: 28800 },
        cdn: { type: 'http', behavior: 'domain', url: 'https://cdn.jsdelivr.net/gh/example/rules@main/domains.yaml' },
        worker: { type: 'http', behavior: 'domain', url: 'https://rules.example.workers.dev/domains.yaml' },
        unset: { type: 'http', behavior: 'domain', url: 'https://rules.example/unset.yaml', proxy: null },
        direct: { type: 'http', behavior: 'domain', url: 'https://rules.example/direct.yaml', proxy: 'DIRECT' },
        configured: { type: 'http', behavior: 'domain', url: 'https://rules.example/configured.yaml', proxy: '🎯 全球直连' },
        file: { type: 'file', behavior: 'domain', path: './rules/local.yaml' },
        inline: { type: 'inline', behavior: 'domain', payload: ['+.example.org'] }
    };
}

afterEach(() => vi.unstubAllGlobals());

describe('HTTP rule provider download proxy defaults', () => {
    it.each([7, 2])('applies defaults through /sub while preserving %i direct subscription providers', async count => {
        const before = ruleProviders();
        vi.stubGlobal('fetch', vi.fn(async input => {
            const url = new URL(input instanceof Request ? input.url : String(input));
            if (url.href === DEFAULT_CONFIG.REMOTE_CONFIG) return new Response(template);
            expect(url.origin).toBe(DEFAULT_CONFIG.BACKEND);
            expect(url.href).not.toContain('subscription.example');
            return Response.json({
                proxies: [],
                'proxy-groups': [
                    { name: '🎯 全球直连', type: 'select', proxies: ['DIRECT'] },
                    { name: '🚀 手动选择', type: 'select', proxies: ['♻️ 自动选择'] },
                    { name: '♻️ 自动选择', type: 'url-test', proxies: ['DIRECT'], interval: 600 }
                ],
                'rule-providers': before,
                rules: ['MATCH,🎯 全球直连']
            });
        }));
        const sources = Array.from({ length: count }, (_, i) => 'https://subscription.example/' + (i + 1));
        const url = new URL('https://worker.example/sub');
        url.search = new URLSearchParams({ target: 'clash', url: sources.join('|') }).toString();
        const response = await app.fetch(new Request(url, { headers: { 'User-Agent': 'clash.meta/regression' } }), {} as Env);
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        const config = load(await response.text()) as ClashType;
        const rules = config['rule-providers'];
        for (const [name, provider] of Object.entries(before)) {
            const expected = provider.type === 'http'
                ? { ...provider, proxy: ('proxy' in provider ? provider.proxy : undefined) ?? '♻️ 自动选择' }
                : provider;
            expect(rules[name], name).toEqual(expected);
        }
        expect(Object.values(rules).filter((provider: any) => provider.type === 'http')
            .every((provider: any) => typeof provider.proxy === 'string')).toBe(true);
        const airports = config['proxy-providers'];
        expect(Object.keys(airports)).toHaveLength(count);
        for (let i = 0; i < count; i++) {
            expect(airports['订阅 ' + (i + 1)]).toEqual({
                type: 'http', url: sources[i], interval: 14400,
                header: { 'User-Agent': ['clash.meta/regression'] },
                override: { 'additional-prefix': '[订阅 ' + (i + 1) + '] ' },
                'health-check': { enable: false }
            });
        }
    });
});
