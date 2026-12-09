import { armor, Decrypter, generateIdentity, identityToRecipient } from 'age-encryption';
import { dump, load } from 'js-yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import worker from '../../src/adapters/cloudflare';
import { DEFAULT_CONFIG } from '../../src/config';
import { appendAudit, auditKey, readAudit } from '../../src/services/desk-audit';
import { compileLocalIni, customIniKey, customRulesKey } from '../../src/services/desk-templates';
import { statusMapKey } from '../../src/services/subscription-library';
import { sanitizeProviderNodes } from '../../src/services/provider-nodes';
import { kvPage } from '../../src/page/kv';

const instance = createApp({ repo: null });
const master = 'fixture-admin-private';
const profileKey = 'fixture-profile-key';
const headerKey = 'fixture-online-access';
const ua = 'clash.meta/nikki-local-fixture';
const root = 'https://blog.52052009.xyz';
const upstream = 'https://first.example/sub?token=hidden';
const groupNames = ['🚀 手动选择', '🐢 低倍率节点', '🇭🇰 香港节点', '🇯🇵 日本节点'];
const b = String.fromCharCode(96);
const ini = '[custom]\n' + groupNames.map((group, i) => 'custom_proxy_group=' + group + b
    + (i === 0 ? 'select' + b + '[]DIRECT' : 'url-test' + b + ['','0[.]|下载','香港','日本'][i] + b + 'https://probe.example/generate_204' + b + '600')).join('\n')
    + '\nruleset=🚀 手动选择,https://rules.example/set.list\nruleset=🚀 手动选择,[]FINAL';
const nodes = [
    { name: '订阅 1 机场牌 日本 下载专用 x0.01', server: 'one.example.net', port: 443, type: 'vless', uuid: 'private-node-id', sni: 'edge.example.net',
        'ws-opts': { path: '/connect', headers: { Host: 'ws.example.net' } }, 'reality-opts': { 'public-key': 'fixture', 'short-id': 'ee' } },
    { name: '机场牌 🇭🇰 香港 北美营销 x0.8', server: 'two.example.net', port: 443, type: 'ss', password: 'fixture-pass', cipher: 'aes-128-gcm' },
    { name: '公告 官方地址', server: '127.0.0.1', port: 1, type: 'ss' }
];
const raw = dump({ proxies: nodes });
const keyHeader = { 'X-Key': master };
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function fixture() {
    const records = new Map<string, { value: string; metadata?: unknown; expirationTtl?: number }>();
    const kv = {
        get: vi.fn(async (name: string, type?: string) => {
            const value = records.get(name)?.value;
            return value === undefined ? null : type === 'json' ? JSON.parse(value) : value;
        }),
        getWithMetadata: vi.fn(async (name: string) => records.get(name) ?? { value: null, metadata: null }),
        put: vi.fn(async (name: string, value: string, options?: { metadata?: unknown; expirationTtl?: number }) => {
            records.set(name, { value, ...options });
        }),
        delete: vi.fn(async (name: string) => { records.delete(name); }),
        list: vi.fn(async ({ prefix, limit }: { prefix: string; limit?: number }) => ({
            keys: Array.from(records).filter(([name]) => name.startsWith(prefix)).slice(0, limit)
                .map(([name, stored]) => ({ name, metadata: stored.metadata })), list_complete: true
        }))
    };
    const entries = new Map<string, Response>();
    vi.stubGlobal('caches', { default: { match: async (key: string) => entries.get(key)?.clone(),
        put: async (key: string, value: Response) => { entries.set(key, value.clone()); } } });
    const fetch = vi.fn(async (i: URL | string, _init?: RequestInit) => {
        const url = new URL(i);
        if (url.href === DEFAULT_CONFIG.REMOTE_CONFIG) return new Response(ini);
        if (url.origin === DEFAULT_CONFIG.BACKEND) return Response.json({
            proxies: [{ name: 'fake-seed', server: 'mock.example' }],
            'proxy-groups': groupNames.map((name, i) => ({ name, type: i === 0 ? 'select' : 'url-test', proxies: ['fake-seed'] })),
            rules: ['MATCH,🚀 手动选择']
        });
        return new Response(raw, { headers: { 'Subscription-Userinfo': 'download=1; total=100' } });
    });
    vi.stubGlobal('fetch', fetch);
    const env = { ADMIN_KEY: master, SUB_KV: kv as unknown as KVNamespace };
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil(promise: Promise<unknown>) { pending.push(promise); }, passThroughOnException() {} };
    const call = (path: string, method = 'GET', body?: unknown, headers?: HeadersInit) => instance.fetch(new Request(root + path, {
        method, headers: { ...headers, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        ...(body !== undefined && { body: JSON.stringify(body) })
    }), env, ctx);
    const admin = (path: string, method = 'GET', body?: unknown) => call('/desk' + path, method, body, keyHeader);
    return { kv, records, env, call, admin, pending, fetch, cache: entries };
}

const storedSlot = { id: 'stored', name: 'Stored', mode: 'once', storedName: 'disk', enabled: true };
const slot = (index: number) => ({ id: 'slot' + index, name: 'Source ' + index, enabled: true, mode: 'auto', url: upstream, interval: 120 });
const parseYaml = async (response: Response) => load(await response.text()) as Record<string, any>;
async function decrypt(response: Response, identity: string) {
    const content = await response.text();
    expect(response.status).toBe(200);
    expect(content.startsWith('-----BEGIN AGE ENCRYPTED FILE-----\n')).toBe(true);
    const decrypter = new Decrypter();
    decrypter.addIdentity(identity);
    return new TextDecoder().decode(await decrypter.decrypt(armor.decode(content)));
}

describe('profile sanitation and independent client gates', () => {
    it('preserves handshake data, assigns exact AI boundaries, and revokes derived tokens on key reset', async () => {
        const { admin, call, records, fetch, kv } = fixture();
        records.set(customIniKey, { value: JSON.stringify({ enabled: true, ini }) });
        expect((await admin('/profiles', 'POST', { id: 'test', name: 'Demo', profileKey, slots: Array.from({ length: 27 }, (_, i) => slot(i + 1)) })).status).toBe(201);
        const config = await parseYaml(await call('/sub/profile/test', 'GET', undefined, { 'X-Key': profileKey, 'User-Agent': 'private-user-agent' }));
        const providers = config['proxy-providers'];
        expect(Object.keys(providers)).toHaveLength(27);
        expect(providers['pool-a'].header['User-Agent']).toEqual(['clash.meta']);
        expect(providers['pool-aa']).toBeDefined();
        expect(providers['pool-a'].override).toBeUndefined();
        expect(JSON.stringify(config)).not.toMatch(/订阅\s*\d|first\.example|private-user-agent|fixture-profile-key/);
        const output = async (name: string) => {
            const p = providers[name];
            const response = await call(new URL(p.url).pathname, 'GET', undefined, { 'X-Key': p.header['X-Key'][0], 'X-Age-Public-Key': 'FORBIDDEN-RAW-HEADER' });
            expect(response.headers.get('Cache-Control')).toBe('no-store');
            return parseYaml(response);
        };
        const a = await output('pool-a');
        expect(a.proxies[0]).toEqual({ ...nodes[0], name: '🇯🇵 日本 · A01 | 下载专用 | x0.01' });
        expect(a.proxies[1].name).toBe('🇭🇰 香港 · A02 | x0.8');
        expect(a.proxies).toHaveLength(2);
        expect((await output('pool-aa')).proxies[1].name).toBe('🇭🇰 香港 · AA02 | x0.8');
        const e = sanitizeProviderNodes(dump({ proxies: [{ ...nodes[1], name: '机场牌 🇭🇰 香港 IPLC' }] }), 'E');
        expect(e).toContain('🇭🇰 香港 · E01 | IPLC');
        const low = config['proxy-groups'].find((group: any) => group.name === '🐢 低倍率节点');
        const excludes = new RegExp(low['exclude-filter']);
        expect(excludes.test(a.proxies[0].name)).toBe(false);
        expect(excludes.test(a.proxies[1].name)).toBe(true);
        expect(excludes.test('🇭🇰 香港 · AA01 | x0.8')).toBe(false);
        await output('pool-a');
        expect(fetch.mock.calls.filter(([url]) => String(url).includes('first.example'))).toHaveLength(2);
        expect(new Headers(fetch.mock.calls.at(-1)![1]?.headers).get('User-Agent')).toBe('clash.meta');
        expect(kv.list).not.toHaveBeenCalled();
        await admin('/profiles/test/reset-key', 'POST');
        const p = providers['pool-a'];
        expect((await call(new URL(p.url).pathname, 'GET', undefined, { 'X-Key': p.header['X-Key'][0] })).status).toBe(404);
    });

    it.each(['top', 'providers', 'both'] as const)('encrypts exactly the layers selected by %s', async mode => {
        const { records, call, admin } = fixture();
        const identity = await generateIdentity();
        const recipient = await identityToRecipient(identity);
        records.set(customIniKey, { value: JSON.stringify({ enabled: true, ini }) });
        records.set('sub:disk', { value: raw });
        const options = { id: 'age', name: 'Age', ageMode: mode, agePublicKey: recipient, profileKey, slots: [storedSlot],
            headerAuthEnabled: mode === 'top', authHeaderName: 'X-OpenClash', uaAuthEnabled: mode !== 'top', uaSecret: ua };
        expect((await admin('/profiles', 'POST', options)).status).toBe(201);
        expect((await call('/sub/profile/age?key=' + profileKey)).status).toBe(403);
        const requestHeaders = mode === 'top' ? { 'X-OpenClash': profileKey } : { 'User-Agent': ua };
        const response = await call('/sub/profile/age', 'GET', undefined, { ...requestHeaders, 'X-Age-Public-Key': identity });
        const config = mode === 'providers' ? await parseYaml(response) : load(await decrypt(response, identity)) as any;
        expect(JSON.stringify(config)).not.toContain(ua);
        const p = config['proxy-providers']['pool-a'];
        const child = await call(new URL(p.url).pathname, 'GET', undefined, { 'X-Key': p.header['X-Key'][0] });
        const content = mode === 'top' ? await child.text() : await decrypt(child, identity);
        expect(content).toContain('日本 · A01');
        expect([...records.values()].some(entry => entry.value.includes(identity))).toBe(false);
    });
});

describe('public settings, audit and quota protections', () => {
    it('leaves online conversion unchanged while disabled; when enabled gates both routes and encrypts YAML', async () => {
        const { call, admin, kv, pending } = fixture();
        const path = '/sub?' + new URLSearchParams({ target: 'clash', url: upstream });
        const identity = await generateIdentity();
        const recipient = await identityToRecipient(identity);
        const update = { enabled: false, headerAuthEnabled: true, ageEnabled: true, agePublicKey: recipient, authHeaderName: 'X-Fixture', profileKey: headerKey };
        expect((await admin('/convert-auth', 'PUT', update)).status).toBe(200);
        await admin('/custom-rules', 'PUT', { rules: ['DOMAIN,override.example,DIRECT'] });
        kv.put.mockClear();
        const plain = await parseYaml(await call(path));
        expect(Object.keys(plain['proxy-providers'])).toEqual(['订阅 1']);
        expect(plain['proxy-providers']['订阅 1'].url).toBe(upstream);
        expect(JSON.stringify(plain)).not.toContain('override.example');
        expect((await call('/version')).status).toBe(302);
        expect(kv.put).not.toHaveBeenCalled();
        await admin('/convert-auth', 'PUT', { ...update, enabled: true });
        expect((await call(path)).status).toBe(404);
        expect((await call('/version')).status).toBe(404);
        expect((await call('/version', 'GET', undefined, { 'X-Fixture': headerKey })).status).toBe(302);
        const secret = await call(path, 'GET', undefined, { 'X-Fixture': headerKey, 'X-Age-Public-Key': identity });
        expect(await decrypt(secret, identity)).toContain('订阅 1');
        await Promise.all(pending);
    });

    it('rejects 100 unsigned requests without KV mutations or scans and emits no credential data', async () => {
        const { call, kv, records, pending } = fixture();
        records.set('sys:convert_auth', { value: JSON.stringify({ enabled: true, headerAuthEnabled: true, authHeaderName: 'X-Signed', profileKey: headerKey }) });
        const paths = ['/sub?url=https://credential.example/?key=forbidden', '/sub/profile/nope?token=forbidden',
            '/sub/provider/nope/nope?key=forbidden', '/version?config=forbidden', '/desk/backup?key=forbidden'];
        const responses = await Promise.all(Array.from({ length: 100 }, (_, index) => call(paths[index % paths.length], 'GET', undefined,
            { 'X-Age-Public-Key': 'wrong-private-value', Authorization: 'Bearer invalid-value' })));
        expect(responses.every(response => [401, 403, 404].includes(response.status))).toBe(true);
        expect(kv.put).not.toHaveBeenCalled();
        expect(kv.list).not.toHaveBeenCalled();
        expect(pending).toHaveLength(0);
        expect(JSON.stringify(warn.mock.calls)).not.toMatch(/credential\.example|forbidden|wrong-private-value|invalid-value/);
    });

    it('prunes a seven-day audit, uses native TTL, and throttles repeat access', async () => {
        const { kv, records, admin } = fixture();
        const now = Date.now() + 2000;
        records.set(auditKey, { value: JSON.stringify([{ target:'/sub', client:'old', time: now - 604801000 }]) });
        await appendAudit(kv as unknown as KVNamespace, '/sub/profile/get', 'fixture', now);
        await appendAudit(kv as unknown as KVNamespace, '/sub/profile/get', 'fixture', now + 10);
        expect(kv.put).toHaveBeenCalledTimes(1);
        expect(records.get(auditKey)?.expirationTtl).toBe(604800);
        expect(await readAudit(kv as unknown as KVNamespace, now)).toEqual([{ target: '/sub/profile/get', client: 'fixture', time: now }]);
        expect((await admin('/audit-logs', 'DELETE')).status).toBe(200);
        expect(records.has(auditKey)).toBe(false);
    });
});

describe('local templates, library, backup', () => {
    it('places rules after optimization and compiles .list as a classical text provider', async () => {
        const { admin, call } = fixture();
        expect(compileLocalIni(ini)['rule-providers']['ini-rule-1']).toMatchObject({ type: 'http', behavior: 'classical', format: 'text' });
        expect((await admin('/custom-ini', 'PUT', { enabled: true, ini })).status).toBe(200);
        await admin('/custom-rules', 'PUT', { rules: ['DOMAIN,override.example,DIRECT'] });
        await admin('/profiles', 'POST', { id: 'template', name: 'Template', profileKey, slots: [slot(1)] });
        const cfg = await parseYaml(await call('/sub/profile/template', 'GET', undefined, { 'X-Key': profileKey }));
        expect(cfg.rules[0]).toBe('DOMAIN,override.example,DIRECT');
        expect(cfg.rules).toContain('RULE-SET,ini-rule-1,🚀 手动选择');
    });

    it('stores manual pools, performs only due remote cron work, and restores paired backups larger than 640 KiB', async () => {
        const { admin, records, env, kv, fetch } = fixture();
        const big = raw + '# ' + 'x'.repeat(680 * 1024);
        const manual = await admin('/sub/disk', 'PUT', { mode: 'manual', content: big, subKey: 'fixture-storage-secret' });
        expect(manual.status).toBe(200);
        expect((await (await admin('/sub/disk')).json() as any).content).toBe(big);
        await admin('/sub/remote', 'PUT', { mode: 'remote', url: 'https://due.example/sub', autoRefresh: true, intervalSeconds: 3600 });
        await admin('/sub/once', 'PUT', { mode: 'remote', url: 'https://not-due.example/sub', autoRefresh: false });
        (records.get('sub:remote')!.metadata as any).updatedAt = new Date(Date.now() - 7200_000).toISOString();
        await admin('/profiles', 'POST', { id: 'paired', name: 'Paired', profileKey, slots: [storedSlot] });
        fetch.mockClear();
        await worker.scheduled({} as ScheduledController, env);
        expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(['https://due.example/sub']);
        expect(records.get(statusMapKey)).toBeDefined();
        expect(new TextEncoder().encode(JSON.stringify(records.get('sub:disk')!.metadata)).length).toBeLessThan(1024);
        const backup = await admin('/backup');
        expect(backup.headers.get('Content-Disposition')).toContain('attachment');
        const data = await backup.json() as { entries: { key: string }[] };
        expect(data.entries.map(item => item.key)).toContain('sys:profile-key:paired');
        expect(JSON.stringify(data)).not.toContain('sys:admin_key');
        kv.delete.mockClear();
        const result = await admin('/restore', 'POST', { ...data, mode: 'merge' });
        expect(result.status).toBe(200);
        expect(kv.delete).not.toHaveBeenCalled();
        expect(records.get('sys:profile-key:paired')?.value).toBe(profileKey);
        expect(records.get('sub:disk')?.value).toBe(big);
        const bad = { ...data, entries: data.entries.filter(entry => entry.key !== 'sys:profile-key:paired') };
        expect((await admin('/restore', 'POST', bad)).status).toBe(400);
        expect(kvPage).toContain("createElementNS(url, 'svg')");
        expect(kvPage).toContain('高级：分组规则自测');
    });
});
