import { base64Encode } from 'cloudflare-tools';
import type { ClashType, SingboxType, V2RayType, VpsMap } from '../../types';
import { HTTPException } from 'hono/http-exception';
import { AI_MANUAL_GROUP, DEFAULT_CONFIG } from '../../config';
import { Parser } from '../parser';
import { downloadSubscription } from '../parser/subscription';
import { ClashClient } from './client/clash';
import { SingboxClient } from './client/singbox';
import { V2RayClient } from './client/v2ray';
import { publicCacheKey, readPublicCache, writePublicCache, readPublicBase, writePublicBase, type CachedPublicBase } from './public-cache';

const publicFlags = new Set(['new_name', 'emoji', 'list', 'sort', 'udp',
    'scv', 'append_type', 'fdn', 'expand', 'classic', 'insert']);

function completePublicBase(ini: string, config: ClashType): boolean {
    if (config.proxies.length || Object.keys(config['proxy-providers'] ?? {}).length
        || !Array.isArray(config.rules) || !config.rules.length || !config.rules.every(rule => typeof rule === 'string')) return false;
    const groups = new Map(config['proxy-groups'].map(group => [group.name, group.type]));
    const lines = ini.split(/\r?\n/);
    const definitions = lines.filter(line => line.startsWith('custom_proxy_group='));
    if (!definitions.length || !definitions.every(line => {
        const [name, type] = line.slice('custom_proxy_group='.length).split('`');
        return !!type && groups.get(name) === type;
    })) return false;
    // Verify the native rules survived conversion in the same order. Remote
    // lists may be expanded, so their rendered line counts can legitimately vary.
    let cursor = 0;
    let finalRule: string | undefined;
    for (const line of lines) {
        const match = /^ruleset=([^,]+),\[\](.+)$/.exec(line);
        if (!match) continue;
        const [, target, rule] = match;
        if (rule.trim() === 'FINAL') {
            finalRule = 'MATCH,' + target;
            continue;
        }
        const fields = rule.trim().split(',');
        fields.splice(fields.at(-1) === 'no-resolve' ? fields.length - 1 : fields.length, 0, target);
        const index = config.rules.indexOf(fields.join(','), cursor);
        if (index < 0) return false;
        cursor = index + 1;
    }
    return !!finalRule && config.rules.at(-1) === finalRule;
}

export class Confuse {
    private urls: string[] = [];
    private baseCacheKey?: string;
    private cachedBase?: CachedPublicBase;
    private currentIni?: string;
    private templateUnavailable = false;
    private vps: string[] = [];

    private chunkCount: number = Number(DEFAULT_CONFIG.CHUNK_COUNT);
    private backend: string = DEFAULT_CONFIG.BACKEND;
    private remoteConfig: string;
    private parser: Parser | null = null;

    private clashClient: ClashClient = new ClashClient();
    private singboxClient: SingboxClient = new SingboxClient();
    private v2rayClient: V2RayClient = new V2RayClient(this.vps);

    constructor(env: Env) {
        this.chunkCount = Number(env.CHUNK_COUNT ?? DEFAULT_CONFIG.CHUNK_COUNT);
        this.backend = env.BACKEND ?? DEFAULT_CONFIG.BACKEND;
        this.remoteConfig = env.REMOTE_CONFIG || DEFAULT_CONFIG.REMOTE_CONFIG;
        this.parser = null;
    }

    public async setSubUrls(request: Request): Promise<void> {
        const requestUrl = new URL(request.url);
        const { searchParams } = requestUrl;
        this.baseCacheKey = undefined;
        this.cachedBase = undefined;
        this.currentIni = undefined;
        this.templateUnavailable = false;
        const vpsUrl = searchParams.get('url');
        if (!vpsUrl?.trim()) {
            throw new HTTPException(400, { message: 'Missing subscription url' });
        }
        const protocol = searchParams.get('protocol');
        const exclude = searchParams.get('exclude');
        this.backend = searchParams.get('backend') ?? this.backend;

        // A share link's display name can contain spaces. Split horizontal
        // whitespace only when another URI follows, after the outer query decode.
        const vps = vpsUrl.split(/[|\r\n]+|[^\S\r\n]+(?=[a-z][a-z\d+.-]*:\/\/)/i)
            .map(input => input.trim()).filter(Boolean);
        this.parser = new Parser(vps, [], protocol, exclude, searchParams.get('include'), ['clash', 'clashr'].includes(searchParams.get('target') ?? ''));
        this.parser.providerUserAgent = request.headers.get('User-Agent');
        this.vps = vps;

        await this.parser.parse(vps);

        let backendTemplate: string | undefined;
        if (this.parser.directProviders.length) {
            const template = searchParams.get('config') || this.remoteConfig;
            if (template !== DEFAULT_CONFIG.REMOTE_CONFIG) {
                throw new HTTPException(422, { message: 'Direct providers require the configured Full INI template' });
            }
            // Only default-backend, direct-only requests render a completely public seed.
            // URL and node filters never leave this process as part of cache data or keys.
            if (!this.parser.urls.length && this.backend === DEFAULT_CONFIG.BACKEND) {
                const options = new URLSearchParams(searchParams);
                for (const key of ['url', 'config', 'include', 'exclude']) options.delete(key);
                if ([...options].every(([key, value]) => key === 'target'
                    ? value === 'clash' || value === 'clashr'
                    : publicFlags.has(key) && /^(true|false)$/.test(value))) {
                    options.sort();
                    this.baseCacheKey = await publicCacheKey(requestUrl.origin, 'base-pair',
                        JSON.stringify([this.backend, template, options.toString()]));
                    this.cachedBase = await readPublicBase(this.baseCacheKey);
                }
            }
            let ini: string;
            try {
                const key = await publicCacheKey(requestUrl.origin, 'template', template);
                const cached = await readPublicCache(key);
                ini = cached ?? await downloadSubscription(template);
                if (!/^custom_proxy_group=[^`\r\n]+`[^`\r\n]+`.+/m.test(ini) || !/^ruleset=[^,\r\n]+,.+/m.test(ini)) {
                    throw new Error('Invalid public template');
                }
                if (!cached) await writePublicCache(key, ini);
            }
            catch {
                if (!this.cachedBase || Date.now() >= this.cachedBase.expiresAt) {
                    throw new HTTPException(502, { message: 'Failed to load Full INI group filters' });
                }
                ini = this.cachedBase.ini;
                this.templateUnavailable = true;
            }
            this.currentIni = ini;
            const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ini));
            const version = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
            const versionedTemplate = new URL(template);
            versionedTemplate.searchParams.set('revision', version);
            backendTemplate = versionedTemplate.toString();
            this.applyGroupFilters(ini);
        }

        const makeUrl = (nodes: string[]) => {
            const confuseUrl = new URL(`${this.backend}/sub`);
            const { searchParams } = new URL(request.url);
            searchParams.set('url', nodes.join('|'));
            // Count and apply filters once on original names, not on UUID markers.
            searchParams.delete('include');
            searchParams.delete('exclude');
            if (backendTemplate) {
                searchParams.set('config', backendTemplate);
            } else if (!searchParams.get('config')) {
                searchParams.set('config', this.remoteConfig);
            }
            confuseUrl.search = searchParams.toString();
            return confuseUrl.toString();
        };
        // SubConverter frontends may reject request URLs above 8 KiB. Bound
        // actual encoded bytes as well as node count, without dropping nodes.
        this.urls = [];
        let batch: string[] = [];
        const maxNodes = Number.isInteger(this.chunkCount) && this.chunkCount > 0 ? this.chunkCount : 20;
        for (const node of this.parser.urls) {
            const candidate = [...batch, node];
            if (batch.length && (candidate.length > maxNodes || new TextEncoder().encode(makeUrl(candidate)).length > 6500)) {
                this.urls.push(makeUrl(batch));
                batch = [];
            }
            batch.push(node);
            if (new TextEncoder().encode(makeUrl(batch)).length > 6500) throw new HTTPException(422, { message: 'One proxy exceeds backend request URL budget' });
        }
        if (batch.length) this.urls.push(makeUrl(batch));
        if (!this.urls.length && this.parser.directProviders.length) {
            // SubConverter needs one input to render the INI. This synthetic
            // node carries no subscription data and is removed from the result.
            const seed = base64Encode(JSON.stringify({
                v: '2', ps: 'sub-convert-template-seed', add: 'example.invalid',
                port: '443', id: '11111111-1111-4111-8111-111111111111', aid: '0', net: 'tcp',
                scy: 'auto', tls: ''
            }));
            const url = makeUrl(['vmess://' + seed]);
            this.urls.push(url);
        }
    }

    public async getClashConfig(): Promise<ClashType> {
        const previous = this.cachedBase;
        if (this.templateUnavailable) {
            if (previous && Date.now() < previous.expiresAt) return previous.config;
            throw new HTTPException(502, { message: 'Failed to load Full INI group filters' });
        }
        if (previous && previous.ini === this.currentIni && Date.now() < previous.freshUntil) return previous.config;
        let config: ClashType;
        try {
            config = await this.clashClient.getConfig(this.urls);
        } catch (error) {
            if (!previous || Date.now() >= previous.expiresAt) throw error;
            this.applyGroupFilters(previous.ini);
            return previous.config;
        }
        if (this.parser?.directProviders.length && !this.parser.vpsMap.size) {
            const seeds = new Set(config.proxies.map(proxy => proxy.name));
            for (const group of config['proxy-groups']) {
                if (group.proxies) group.proxies = group.proxies.filter(name => !seeds.has(name));
            }
            config.proxies = [];
            if (this.baseCacheKey && this.currentIni) {
                if (completePublicBase(this.currentIni, config)) {
                    await writePublicBase(this.baseCacheKey, { ini: this.currentIni, config });
                } else if (previous && Date.now() < previous.expiresAt) {
                    this.applyGroupFilters(previous.ini);
                    return previous.config;
                }
            }
        }
        return config;
    }

    private applyGroupFilters(ini: string): void {
        const filters = this.parser!.regionFilters;
        filters.clear();
        for (const line of ini.split(/\r?\n/)) {
            if (!line.startsWith('custom_proxy_group=')) continue;
            const [name, type, ...options] = line.slice('custom_proxy_group='.length).split('`');
            const isAiManual = type === 'select' && name === AI_MANUAL_GROUP;
            if (type !== 'url-test' && !isAiManual) continue;
            const filter = isAiManual ? options.find(option => option && !option.startsWith('[]')) : options[0];
            if (filter && !filter.startsWith('[]')) filters.set(name, filter);
        }
    }

    public async getSingboxConfig(): Promise<SingboxType> {
        return await this.singboxClient.getConfig(this.urls);
    }

    public async getV2RayConfig(): Promise<V2RayType> {
        return await this.v2rayClient.getConfig(this.urls, this.vps);
    }

    get vpsStore(): VpsMap | undefined {
        return this.parser?.vpsMap;
    }

    get parserState(): Parser | null { return this.parser; }
}

