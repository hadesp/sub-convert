import type { IUrlRepository } from '../db/types';
import type { ShortUrl } from '../types';
import { armorYaml } from '../shared/age';
import { dump } from 'js-yaml';
import { DEFAULT_CONFIG } from '../config';
import { Confuse } from '../core/confuse';
import { Restore } from '../core/restore';
import { optimizeClashOutput } from '../core/restore/optimize-output';
import type { SubscriptionSource } from '../core/parser/subscription';
import { validateClashRules } from '../shared/rule-validation';
import { normalizePolicyNames } from '../core/restore/group-layout';

export interface SubOutputPolicy { allowColdWrite?: boolean; localIni?: string; rules?: string[]; recipient?: string }

export interface SubPayload {
    body: string;
    contentType: string;
    warnings: readonly string[];
    template: Confuse['templateStatus'];
}

export class UrlService {
    constructor(private readonly repo: IUrlRepository | null) {}

    async toSub(request: Request, env: Env, convertType: string, sources?: readonly SubscriptionSource[], defer?: (promise: Promise<void>) => void, policy?: SubOutputPolicy): Promise<SubPayload> {
        if (['clash', 'clashr'].includes(convertType)) {
            const url = new URL(request.url);
            if (!url.searchParams.has('expand')) {
                url.searchParams.set('expand', 'false');
                request = new Request(url, request);
            }
        }
        const confuse = new Confuse(env, defer, policy);
        await confuse.setSubUrls(request, sources);

        const restore = new Restore(confuse);

        if (['clash', 'clashr'].includes(convertType)) {
            const originConfig = await restore.getClashConfig();
            if (policy?.rules?.length) originConfig.rules = [...policy.rules, ...(originConfig.rules ?? [])];
            normalizePolicyNames(originConfig);
            optimizeClashOutput(originConfig);
            validateClashRules(originConfig);
            const yaml = dump(originConfig, { indent: 2, lineWidth: 200 });
            return {
                body: policy?.recipient ? await armorYaml(yaml, policy.recipient) : yaml,
                contentType: policy?.recipient ? 'text/plain; charset=UTF-8' : 'text/yaml; charset=UTF-8',
                warnings: confuse.warnings, template: confuse.templateStatus
            };
        }

        if (convertType === 'singbox') {
            const originConfig = await restore.getSingboxConfig();
            return {
                body: JSON.stringify(originConfig),
                contentType: 'text/plain; charset=UTF-8',
                warnings: confuse.warnings, template: confuse.templateStatus
            };
        }

        if (convertType === 'v2ray') {
            const originConfig = await restore.getV2RayConfig();
            return {
                body: originConfig,
                contentType: 'text/plain; charset=UTF-8',
                warnings: confuse.warnings, template: confuse.templateStatus
            };
        }

        throw new Error('Unsupported client type, support list: clash, singbox, v2ray');
    }

    getVersionRedirect(request: Request, env: Env): string {
        const { searchParams } = new URL(request.url);
        const backend = searchParams.get('backend') ?? env.BACKEND ?? DEFAULT_CONFIG.BACKEND;
        return `${backend}/version`;
    }

    async add(long_url: string, baseUrl: string, customCode?: string): Promise<ShortUrl> {
        this.ensureRepo();
        return this.repo!.add(long_url, baseUrl, customCode);
    }

    async deleteByCode(code: string): Promise<void> {
        this.ensureRepo();
        return this.repo!.deleteByCode(code);
    }

    async getByCode(code: string): Promise<ShortUrl | null> {
        this.ensureRepo();
        return this.repo!.getByCode(code);
    }

    async getList(page = 1, pageSize = 20): Promise<{ total: number; items: ShortUrl[] }> {
        this.ensureRepo();
        return this.repo!.getList(page, pageSize);
    }

    private ensureRepo(): void {
        if (!this.repo) {
            throw new Error('Short URL service is not enabled (no repository configured)');
        }
    }
}
