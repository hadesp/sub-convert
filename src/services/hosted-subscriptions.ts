import type { AtomicNamespace } from '../storage/state-store';
import { base64Decode } from 'cloudflare-tools';
import { HTTPException } from 'hono/http-exception';
import { JSON_SCHEMA, load } from 'js-yaml';
import { Parser } from '../core/parser';
import {
  fetchSubscriptionResponse,
  SubscriptionDownloadError
} from '../core/parser/subscription';
import { randomSubscriptionKey, validatePassword } from '../shared/kvAuth';
import {
  parseUserinfo,
  remainingFromNodeNames,
  summarizeUserinfo,
  userinfoFromNodeNames
} from '../shared/subscriptionUserinfo';
import {
  normalizedNodeHash,
  providerNodes,
  usableProviderNodeCount
} from './provider-nodes';

const maximumBytes = 8 * 1024 * 1024;
const encoder = new TextEncoder();

export interface SubscriptionMetadata {
  contentHash?: string;
  nodes: number;
  bytes: number;
  updatedAt: string;
  contentType: string;
  userinfo?: string;
  subKey?: string;
  remaining?: number;
  metrics?: ReturnType<typeof summarizeUserinfo>;
  fetchedBy?: 'worker' | 'local' | 'manual';
  fetchedAt?: string;
}

export function subscriptionName(value: string | undefined): string {
  if (!value || !/^[\p{L}\p{N}_-]{1,64}$/u.test(value)) {
    throw new HTTPException(400, {
      message: '订阅名需为 1～64 个字母、数字、下划线或连字符。'
    });
  }
  return value;
}

export async function readSubscriptionBody(
  body: ReadableStream<Uint8Array> | null
): Promise<string> {
  if (!body) throw new HTTPException(422, { message: '订阅内容为空。' });
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maximumBytes) {
      await reader.cancel();
      throw new HTTPException(413, { message: '订阅内容超过 8 MiB。' });
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

interface SubscriptionDetails {
  nodes: number;
  contentType: string;
  userinfo?: string;
}
export function subscriptionDetails(body: string): SubscriptionDetails;
export function subscriptionDetails(
  body: string,
  verifyLinks: true
): SubscriptionDetails | Promise<SubscriptionDetails>;
export function subscriptionDetails(
  body: string,
  verifyLinks = false
): SubscriptionDetails | Promise<SubscriptionDetails> {
  let config: unknown;
  try {
    config = load(body, { schema: JSON_SCHEMA });
  } catch {
    /* Try share links below. */
  }
  if (config && typeof config === 'object' && 'proxies' in config) {
    const proxies = (config as { proxies: unknown }).proxies;
    if (
      Array.isArray(proxies) &&
      proxies.length &&
      proxies.every(
        (node) =>
          node &&
          typeof node === 'object' &&
          typeof node.name === 'string' &&
          node.name &&
          typeof node.type === 'string' &&
          node.type &&
          typeof node.server === 'string' &&
          node.server &&
          Number.isInteger(Number(node.port)) &&
          Number(node.port) > 0 &&
          Number(node.port) <= 65535
      )
    ) {
      return {
        nodes: proxies.length,
        contentType: 'text/yaml; charset=UTF-8',
        userinfo: userinfoFromNodeNames(proxies.map((node) => node.name))
      };
    }
    throw new HTTPException(422, {
      message: '订阅没有有效的 proxies 节点列表。'
    });
  }
  let text = body.trim();
  if (/^[\w+/=\s-]+$/.test(text)) {
    try {
      text = base64Decode(
        text.replaceAll('-', '+').replaceAll('_', '/').replace(/\s/g, '')
      );
    } catch {
      /* Reject below. */
    }
  }
  const links = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (
    links.length &&
    links.every((link) =>
      /^(?:ss|ssr|vmess|vless|trojan|anytls|hysteria2?|hy2|tuic):\/\/.+/i.test(
        link
      )
    )
  ) {
    const result = {
      nodes: links.length,
      contentType: 'text/plain; charset=UTF-8'
    };
    if (!verifyLinks) return result;
    const parser = new Parser(links);
    return parser
      .parse()
      .then(() => {
        const nodes = [...parser.vpsMap.values()].filter((proxy) => {
          const { server, port } = proxy.restoreClash({}, '');
          return (
            typeof server === 'string' &&
            server.trim() &&
            Number.isInteger(port) &&
            port > 0 &&
            port <= 65535
          );
        }).length;
        if (!nodes) throw new Error('No valid nodes');
        return { ...result, nodes };
      })
      .catch(() => {
        throw new HTTPException(422, { message: '订阅没有有效节点。' });
      });
  }
  throw new HTTPException(422, { message: '上游响应不是有效的节点订阅。' });
}

export async function readStoredSubscription(kv: KVNamespace, name: string) {
  const current = await kv.getWithMetadata<SubscriptionMetadata>(`sub:${name}`);
  return current.value !== null
    ? current
    : kv.getWithMetadata<SubscriptionMetadata>(`subscription:${name}`);
}

export async function saveHostedSubscription(
  kv: KVNamespace,
  name: string,
  body: string,
  upstreamUserinfo?: string,
  requestedSubKey?: unknown,
  fetchedBy: SubscriptionMetadata['fetchedBy'] = 'manual'
) {
  const bytes = encoder.encode(body).byteLength;
  if (bytes > maximumBytes)
    throw new HTTPException(413, { message: '订阅内容超过 8 MiB。' });
  if (
    /AGE-SECRET-KEY-1/i.test(body) ||
    (typeof requestedSubKey === 'string' &&
        /AGE-SECRET-KEY-1/i.test(requestedSubKey))
  ) {
    throw new HTTPException(400, { message: '请勿上传 Age 私钥。' });
  }
  const details = subscriptionDetails(body);
  const previous = await readStoredSubscription(kv, name);
  const subKey =
    requestedSubKey !== undefined && requestedSubKey !== ''
      ? validatePassword(requestedSubKey)
      : (previous.metadata?.subKey ??
          (previous.value === null ? randomSubscriptionKey() : undefined));
  const parsed = providerNodes(body);
  const nodes = usableProviderNodeCount(parsed);
  if (!nodes)
    throw new HTTPException(422, { message: '订阅没有可下发的有效节点。' });
  const names = parsed.map((node) => String(node.name));
  const fields = {
    ...parseUserinfo(details.userinfo ?? userinfoFromNodeNames(names)),
    ...parseUserinfo(upstreamUserinfo)
  };
  const userinfo =
    Object.entries(fields)
      .map(([key, value]) => `${key}=${value}`)
      .join('; ') || undefined;
  const remaining = remainingFromNodeNames(names);
  const updatedAt = new Date().toISOString();
  const metadata: SubscriptionMetadata = {
    contentHash: await normalizedNodeHash(body),
    contentType: details.contentType,
    nodes,
    userinfo,
    remaining,
    metrics: summarizeUserinfo(userinfo, remaining),
    ...(subKey ? { subKey } : {}),
    bytes,
    updatedAt,
    fetchedAt: updatedAt,
    fetchedBy
  };
  if (encoder.encode(JSON.stringify(metadata)).byteLength >= 1024)
    throw new HTTPException(400, { message: '订阅元数据过长。' });
  const atomic = kv as Partial<AtomicNamespace>;
  if (
    (requestedSubKey === undefined || requestedSubKey === '') &&
    atomic.putPreservingCredential
  ) {
    return (await atomic.putPreservingCredential(`sub:${name}`, body, {
      metadata
    })) as SubscriptionMetadata;
  }
  await kv.put(`sub:${name}`, body, { metadata });
  const previousAttempt = await kv.get(`sys:sub-attempt:${name}`);
  if (previousAttempt) {
    const attempt = JSON.parse(previousAttempt);
    if (Date.parse(attempt.checkedAt) <= Date.parse(metadata.fetchedAt!))
      await kv.delete(`sys:sub-attempt:${name}`);
  }
  return metadata;
}

export class UpstreamSubscriptionError extends HTTPException {
  constructor(public readonly httpStatus: number) {
    super(502, { message: `上游订阅返回 HTTP ${httpStatus}。` });
  }
}

export async function fetchSubscription(
  source: string,
  timeout = 20_000,
  redirectLimit = 4
) {
  const signal = AbortSignal.timeout(timeout);
  try {
    const fetchWithAgent = (agent: string) =>
      fetchSubscriptionResponse(
        source,
        {
          headers: {
            'User-Agent': agent,
            Accept: 'application/yaml, text/yaml, text/plain, */*',
            'Cache-Control': 'no-store'
          },
          signal,
          cache: 'no-store',
          cf: { cacheTtlByStatus: { '200-599': -1 } }
        },
        redirectLimit
      );
    let response = await fetchWithAgent('clash-verge/v2.4.5');
    if ([400, 403, 406].includes(response.status)) {
      await response.body?.cancel();
      response = await fetchWithAgent('Clash.Meta');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new UpstreamSubscriptionError(response.status);
    }
    return {
      httpStatus: response.status,
      body: await readSubscriptionBody(response.body),
      userinfo:
        response.headers.get('subscription-userinfo')?.trim() || undefined
    };
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    if (error instanceof SubscriptionDownloadError)
      throw new HTTPException(502, {
        message: '上游订阅重定向无效或次数过多。'
      });
    throw new HTTPException(502, {
      message:
        signal.aborted ||
        (error instanceof Error && error.name === 'TimeoutError')
          ? '抓取上游订阅超时。'
          : '无法连接上游订阅。'
    });
  }
}
