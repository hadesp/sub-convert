import type { ClashType, SingboxType, V2RayType, VpsMap } from '../../types';
import type { SubscriptionSource } from '../parser/subscription';
import type { CachedPublicBase } from './public-cache';
import { base64Encode } from 'cloudflare-tools';
import { HTTPException } from 'hono/http-exception';
import {
  AI_MANUAL_GROUP,
  DEFAULT_CONFIG,
  HIGH_QUALITY_GROUP
} from '../../config';
import { compileLocalIni } from '../../services/desk-templates';
import { getMasterKey, headerKey, matchesKey } from '../../shared/kvAuth';
import { Parser } from '../parser';
import { downloadSubscription } from '../parser/subscription';
import { enforceMrsRules } from '../restore/mrs-output';
import { ClashClient } from './client/clash';
import { SingboxClient } from './client/singbox';
import { V2RayClient } from './client/v2ray';
import {
  publicCacheKey,
  readColdBase,
  readPublicBase,
  readPublicCache,
  templateDigest,
  writeColdBase,
  writePublicBase,
  writePublicCache
} from './public-cache';

type CacheStatus = 'HIT' | 'MISS' | 'STALE' | 'KV-FALLBACK' | 'BYPASS';

const privateParams = ['refresh', 'key', 'token', 'v'];
const publicFlags = new Set([
  'new_name',
  'emoji',
  'list',
  'sort',
  'udp',
  'scv',
  'append_type',
  'fdn',
  'expand',
  'classic',
  'insert'
]);

export function readGroupFilters(ini: string): Map<string, string> {
  const filters = new Map<string, string>();
  for (const line of ini.split(/\r?\n/)) {
    if (!line.startsWith('custom_proxy_group=')) continue;
    const [name, type, ...options] = line
      .slice('custom_proxy_group='.length)
      .split('`');
    const isFilteredSelect =
      type === 'select' &&
      (name === AI_MANUAL_GROUP || name === HIGH_QUALITY_GROUP);
    if (type !== 'url-test' && !isFilteredSelect) continue;
    const filter = isFilteredSelect
      ? options.find((option) => option && !option.startsWith('[]'))
      : options[0];
    if (filter && !filter.startsWith('[]')) filters.set(name, filter);
  }
  return filters;
}

function looksLikePublicTemplate(ini: string) {
  return (
    /^custom_proxy_group=[^`\r\n]+`[^`\r\n]+`.+/m.test(ini) &&
    /^ruleset=[^,\r\n]+,.+/m.test(ini)
  );
}

export function completePublicBase(ini: string, config: ClashType): boolean {
  if (
    config.proxies.length ||
    Object.keys(config['proxy-providers'] ?? {}).length ||
    !Array.isArray(config.rules) ||
    !config.rules.length ||
    !config.rules.every((rule) => typeof rule === 'string')
  )
    return false;
  const groups = new Map(
    config['proxy-groups'].map((group) => [group.name, group.type])
  );
  const lines = ini.split(/\r?\n/);
  const definitions = lines.filter((line) =>
    line.startsWith('custom_proxy_group=')
  );
  if (
    !definitions.length ||
    !definitions.every((line) => {
      const [name, type, ...options] = line
        .slice('custom_proxy_group='.length)
        .split('`');
      if (
        name === HIGH_QUALITY_GROUP &&
        (type !== 'select' ||
            options.length !== 1 ||
            !options[0] ||
            options[0].startsWith('[]'))
      )
        return false;
      return !!type && groups.get(name) === type;
    })
  )
    return false;
  // Verify the native rules survived conversion in the same order. Remote
  // lists may be expanded, so their rendered line counts can legitimately vary.
  let cursor = 0;
  let finalRule: string | undefined;
  for (const line of lines) {
    const match = /^ruleset=([^,]+),\[\](.+)$/.exec(line);
    if (!match) continue;
    const [, target, rule] = match;
    if (rule.trim() === 'FINAL') {
      finalRule = `MATCH,${target}`;
      continue;
    }
    const fields = rule.trim().split(',');
    fields.splice(
      fields.at(-1) === 'no-resolve' ? fields.length - 1 : fields.length,
      0,
      target
    );
    let expected = fields.join(',');
    if (fields[0] === 'GEOSITE') {
      const url = `https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/${fields[1].toLowerCase()}.mrs`;
      const provider = Object.keys(config['rule-providers'] ?? {}).find(
        (name) => config['rule-providers'][name].url === url
      );
      if (provider)
        expected = ['RULE-SET', provider, ...fields.slice(2)].join(',');
    }
    const index = config.rules.indexOf(expected, cursor);
    if (index < 0) return false;
    cursor = index + 1;
  }
  return !!finalRule && config.rules.at(-1) === finalRule;
}

export class Confuse {
  private urls: string[] = [];
  private baseCacheKey?: string;
  private templateCacheKey?: string;
  private cachedBase?: CachedPublicBase;
  private currentIni?: string;
  private effectiveDigest?: string;
  private cacheStatus: CacheStatus = 'BYPASS';
  private forcedRefresh = false;
  private fallbackConfig?: ClashType;

  private chunkCount: number = Number(DEFAULT_CONFIG.CHUNK_COUNT);
  private backend: string = DEFAULT_CONFIG.BACKEND;
  private remoteConfig: string;
  private parser: Parser | null = null;

  private clashClient: ClashClient = new ClashClient();
  private singboxClient: SingboxClient = new SingboxClient();
  private v2rayClient: V2RayClient = new V2RayClient();

  constructor(
    private readonly env: Env,
    private readonly defer?: (promise: Promise<void>) => void,
    private readonly policy?: { allowColdWrite?: boolean; localIni?: string }
  ) {
    this.chunkCount = Number(env.CHUNK_COUNT ?? DEFAULT_CONFIG.CHUNK_COUNT);
    this.backend = env.BACKEND ?? DEFAULT_CONFIG.BACKEND;
    this.remoteConfig = env.REMOTE_CONFIG || DEFAULT_CONFIG.REMOTE_CONFIG;
    this.parser = null;
  }

  public async setSubUrls(
    request: Request,
    sources?: readonly SubscriptionSource[]
  ): Promise<void> {
    const requestUrl = new URL(request.url);
    const { searchParams } = requestUrl;
    this.baseCacheKey = undefined;
    this.templateCacheKey = undefined;
    this.cachedBase = undefined;
    this.currentIni = undefined;
    this.effectiveDigest = undefined;
    this.fallbackConfig = undefined;
    this.cacheStatus = 'BYPASS';
    this.urls = [];
    const refreshKey =
      searchParams.get('refresh') === '1' ? headerKey(request.headers) : '';
    this.forcedRefresh =
      !!refreshKey && matchesKey(refreshKey, await getMasterKey(this.env));
    const vpsUrl = searchParams.get('url');
    if (!(sources?.length || vpsUrl?.trim())) {
      throw new HTTPException(400, { message: 'Missing subscription url' });
    }
    const protocol = searchParams.get('protocol');
    const exclude = searchParams.get('exclude');
    this.backend = searchParams.get('backend') ?? this.backend;

    // A share link's display name can contain spaces. Split horizontal
    // whitespace only when another URI follows, after the outer query decode.
    const vps =
      sources?.map((source) => source.url) ??
      vpsUrl!
        .split(/[|\r\n]+|[^\S\r\n]+(?=[a-z][a-z\d+.-]*:\/\/)/i)
        .map((input) => input.trim())
        .filter(Boolean);
    if (vps.length > 32)
      throw new HTTPException(400, {
        message: '一次最多转换 32 个订阅或节点来源。'
      });
    this.parser = new Parser(
      vps,
      [],
      protocol,
      exclude,
      searchParams.get('include'),
      ['clash', 'clashr'].includes(searchParams.get('target') ?? '')
    );
    this.parser.providerUserAgent = request.headers.get('User-Agent');

    await this.parser.parse(vps, sources);
    if (this.policy?.localIni) {
      const ini = this.policy.localIni;
      const key = await publicCacheKey(requestUrl.origin, 'local-ini-v2', ini);
      this.effectiveDigest = await templateDigest(ini);
      const previous = await readPublicBase(key);
      this.cacheStatus = previous ? 'HIT' : 'MISS';
      this.fallbackConfig = previous?.config ?? compileLocalIni(ini);
      if (!previous)
        await writePublicBase(key, { config: this.fallbackConfig, ini });
      this.applyGroupFilters(ini);
      return;
    }

    let backendTemplate: string | undefined;
    if (this.parser.directProviders.length) {
      const template = searchParams.get('config') || this.remoteConfig;
      if (template !== DEFAULT_CONFIG.REMOTE_CONFIG) {
        throw new HTTPException(422, {
          message: 'Direct providers require the configured Full INI template'
        });
      }
      // Only default-backend, direct-only requests render a completely public seed.
      // URL and node filters never leave this process as part of cache data or keys.
      if (!this.parser.urls.length && this.backend === DEFAULT_CONFIG.BACKEND) {
        const options = new URLSearchParams(searchParams);
        for (const key of [
          'url',
          'config',
          'include',
          'exclude',
          ...privateParams
        ])
          options.delete(key);
        if (
          [...options].every(([key, value]) =>
            key === 'target'
              ? value === 'clash' || value === 'clashr'
              : publicFlags.has(key) && /^(?:true|false)$/.test(value)
          )
        ) {
          options.sort();
          this.baseCacheKey = await publicCacheKey(
            requestUrl.origin,
            'base-pair',
            JSON.stringify([this.backend, template, options.toString()])
          );
          this.cachedBase = await readPublicBase(this.baseCacheKey);
          this.cacheStatus = this.forcedRefresh ? 'BYPASS' : 'MISS';
          if (
            !this.forcedRefresh &&
            this.cachedBase &&
            Date.now() < this.cachedBase.freshUntil
          ) {
            this.cacheStatus = 'HIT';
            this.effectiveDigest = await templateDigest(this.cachedBase.ini);
            this.applyGroupFilters(this.cachedBase.ini);
            this.fallbackConfig = this.cachedBase.config;
            return;
          }
        }
      }
      let ini: string;
      let invalid = false;
      try {
        this.templateCacheKey = await publicCacheKey(
          requestUrl.origin,
          'template',
          template
        );
        const cached = this.forcedRefresh
          ? undefined
          : await readPublicCache(this.templateCacheKey);
        ini =
          cached ??
          (await downloadSubscription(
            template,
            undefined,
            this.forcedRefresh ? 'no-store' : undefined
          ));
        if (!looksLikePublicTemplate(ini)) {
          invalid = true;
          throw new Error('Invalid public template');
        }
        if (!cached && !this.baseCacheKey)
          await writePublicCache(this.templateCacheKey, ini);
      } catch {
        this.fallbackConfig = await this.useFallback(invalid);
        if (this.fallbackConfig) return;
        throw new HTTPException(502, {
          message: 'Failed to load Full INI group filters'
        });
      }
      this.currentIni = ini;
      this.effectiveDigest = await templateDigest(ini);
      const versionedTemplate = new URL(template);
      versionedTemplate.searchParams.set('revision', this.effectiveDigest);
      backendTemplate = versionedTemplate.toString();
      this.applyGroupFilters(ini);
    } else if (
      ['clash', 'clashr', 'singbox'].includes(
        searchParams.get('target') ?? ''
      ) &&
      (searchParams.get('config') || this.remoteConfig) ===
      DEFAULT_CONFIG.REMOTE_CONFIG
    ) {
      // Keep inline conversion available during a raw-template outage. Only attach
      // a fingerprint when we have the actual INI and request its revision.
      const template = DEFAULT_CONFIG.REMOTE_CONFIG;
      const key = await publicCacheKey(
        requestUrl.origin,
        'inline-template',
        template
      );
      const validatedKey = await publicCacheKey(
        requestUrl.origin,
        'template',
        template
      );
      const cached = this.forcedRefresh
        ? undefined
        : ((await readPublicCache(validatedKey)) ??
            (await readPublicCache(key)));
      try {
        const ini =
          cached ??
          (await downloadSubscription(
            template,
            undefined,
            this.forcedRefresh ? 'no-store' : undefined
          ));
        if (looksLikePublicTemplate(ini)) {
          this.effectiveDigest = await templateDigest(ini);
          this.cacheStatus = this.forcedRefresh
            ? 'BYPASS'
            : cached
              ? 'HIT'
              : 'MISS';
          const versioned = new URL(template);
          versioned.searchParams.set('revision', this.effectiveDigest);
          backendTemplate = versioned.href;
          if (!cached) await writePublicCache(key, ini);
        }
      } catch {
        /* The existing backend path may still have a usable copy. */
      }
    }

    const makeUrl = (nodes: string[]) => {
      const confuseUrl = new URL(`${this.backend}/sub`);
      const { searchParams } = new URL(request.url);
      searchParams.set('url', nodes.join('|'));
      // Count and apply filters once on original names, not on UUID markers.
      searchParams.delete('include');
      searchParams.delete('exclude');
      for (const key of privateParams) searchParams.delete(key);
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
    const maxNodes =
      Number.isInteger(this.chunkCount) && this.chunkCount > 0
        ? this.chunkCount
        : 20;
    for (const node of this.parser.urls) {
      const candidate = [...batch, node];
      if (
        batch.length &&
        (candidate.length > maxNodes ||
            new TextEncoder().encode(makeUrl(candidate)).length > 6500)
      ) {
        this.urls.push(makeUrl(batch));
        batch = [];
      }
      batch.push(node);
      if (new TextEncoder().encode(makeUrl(batch)).length > 6500)
        throw new HTTPException(422, {
          message: 'One proxy exceeds backend request URL budget'
        });
    }
    if (batch.length) this.urls.push(makeUrl(batch));
    if (!this.urls.length && this.parser.directProviders.length) {
      // SubConverter needs one input to render the INI. This synthetic
      // node carries no subscription data and is removed from the result.
      const seed = base64Encode(
        JSON.stringify({
          v: '2',
          ps: 'sub-convert-template-seed',
          add: 'example.invalid',
          port: '443',
          id: '11111111-1111-4111-8111-111111111111',
          aid: '0',
          net: 'tcp',
          scy: 'auto',
          tls: ''
        })
      );
      const url = makeUrl([`vmess://${seed}`]);
      this.urls.push(url);
    }
  }

  public async getClashConfig(): Promise<ClashType> {
    if (this.fallbackConfig) return this.fallbackConfig;
    const previous = this.cachedBase;
    if (
      !this.forcedRefresh &&
      previous &&
      previous.ini === this.currentIni &&
      Date.now() < previous.freshUntil
    ) {
      this.cacheStatus = 'HIT';
      return previous.config;
    }
    let config: ClashType;
    try {
      config = await this.clashClient.getConfig(this.urls);
      enforceMrsRules(config);
    } catch (error) {
      const fallback = await this.useFallback();
      if (fallback) return fallback;
      throw error;
    }
    if (this.parser?.directProviders.length && !this.parser.vpsMap.size) {
      const seeds = new Set(config.proxies.map((proxy) => proxy.name));
      for (const group of config['proxy-groups']) {
        if (group.proxies)
          group.proxies = group.proxies.filter((name) => !seeds.has(name));
      }
      config.proxies = [];
      if (this.baseCacheKey && this.currentIni) {
        if (completePublicBase(this.currentIni, config)) {
          const base = { ini: this.currentIni, config };
          await Promise.all([
            writePublicBase(this.baseCacheKey, base),
            this.templateCacheKey &&
            writePublicCache(this.templateCacheKey, this.currentIni)
          ]);
          if (
            this.env.SUB_KV &&
            (this.policy?.allowColdWrite || this.forcedRefresh)
          ) {
            const persist = writeColdBase(
              this.env.SUB_KV,
              this.baseCacheKey,
              base,
              this.effectiveDigest!
            );
            if (this.defer) this.defer(persist);
            else await persist;
          }
        } else {
          const fallback = await this.useFallback(true);
          if (fallback) return fallback;
          throw new HTTPException(502, {
            message: 'Incomplete Full INI conversion'
          });
        }
      }
    }
    return config;
  }

  private async useFallback(
    preferCold = false
  ): Promise<ClashType | undefined> {
    if (!this.baseCacheKey) return;
    const previous = this.cachedBase;
    const edge =
      previous &&
      Date.now() < previous.expiresAt &&
      completePublicBase(previous.ini, previous.config)
        ? previous
        : undefined;
    const cold =
      preferCold || !edge
        ? await readColdBase(this.env.SUB_KV, this.baseCacheKey)
        : undefined;
    const base =
      cold && completePublicBase(cold.ini, cold.config) ? cold : edge;
    if (!base) return;
    this.cacheStatus = base === edge ? 'STALE' : 'KV-FALLBACK';
    this.effectiveDigest = await templateDigest(base.ini);
    this.applyGroupFilters(base.ini);
    return base.config;
  }

  private applyGroupFilters(ini: string): void {
    this.parser!.regionFilters = readGroupFilters(ini);
  }

  public async getSingboxConfig(): Promise<SingboxType> {
    return await this.singboxClient.getConfig(this.urls);
  }

  public async getV2RayConfig(): Promise<V2RayType> {
    return this.v2rayClient.getConfig(this.parser?.originVps ?? []);
  }

  get vpsStore(): VpsMap | undefined {
    return this.parser?.vpsMap;
  }

  get parserState(): Parser | null {
    return this.parser;
  }

  get warnings(): readonly string[] {
    return this.parser?.warnings ?? [];
  }

  get templateStatus() {
    return { hash: this.effectiveDigest?.slice(0, 8), cache: this.cacheStatus };
  }
}
