import { load } from 'js-yaml';
import snapshots from './ai-rule-fallbacks.json';
import {
  publicCacheKey,
  readPublicCache,
  writePublicCache
} from './confuse/public-cache';

interface Definition {
  source: string | null;
  mirror: string;
  minimum: number;
  required: string[];
  domains: string[];
  extras: string[];
}
const definitions = snapshots as Record<string, Definition>;
const upstream =
  'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/';
const repository =
  'https://raw.githubusercontent.com/hadesp/Custom_OpenClash_Rules/main/';
const freshFor = 300_000;
const retainFor = 7 * 24 * 60 * 60 * 1000;
const createdHeader = 'X-Public-Rule-Created-At';
const forbidden = new Set([
  'com',
  'net',
  'org',
  'google.com',
  'googleapis.com',
  'gstatic.com',
  'cloudflare.com',
  'githubusercontent.com'
]);

export function validateAiDomains(
  values: unknown,
  definition: Definition
): string[] {
  if (
    !Array.isArray(values) ||
    values.some((value) => typeof value !== 'string')
  )
    throw new Error('INVALID_DOMAIN_LIST');
  const domains = [
    ...new Set((values as string[]).map((value) => value.trim().toLowerCase()))
  ].sort();
  if (domains.length < definition.minimum || domains.length > 20_000)
    throw new Error('INVALID_DOMAIN_COUNT');
  for (const value of domains) {
    const host = value.startsWith('+.') ? value.slice(2) : value;
    if (
      forbidden.has(host) ||
      host.length > 253 ||
      (!host.includes('.') && value !== '+.bing') ||
      !host
        .split('.')
        .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    )
      throw new Error('UNSAFE_DOMAIN_SCOPE');
  }
  if (
    !definition.required.every((host) =>
      domains.some(
        (value) =>
          value === host ||
          (value.startsWith('+.') &&
              (value.slice(2) === host || host.endsWith(`.${value.slice(2)}`)))
      )
    )
  )
    throw new Error('MISSING_SERVICE_DOMAIN');
  return domains;
}

function parse(text: string, definition: Definition): string[] {
  const data = load(text) as { payload?: unknown } | null;
  return validateAiDomains(data?.payload, definition);
}
function render(domains: string[]): string {
  return `# Automatically validated public AI domain rules\npayload:\n${domains.map((value) => `  - ${value}\n`).join('')}`;
}
async function publicText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { Accept: 'text/plain, application/yaml' },
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok || !response.body)
    throw new Error('PUBLIC_RULE_DOWNLOAD_FAILED');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 5 * 1024 * 1024) {
      await reader.cancel();
      throw new Error('PUBLIC_RULE_TOO_LARGE');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}
function cache(): Cache | undefined {
  return (
    globalThis as unknown as { caches?: CacheStorage & { default?: Cache } }
  ).caches?.default;
}
async function localExtras(
  origin: string,
  definition: Definition
): Promise<string[]> {
  try {
    const key = await publicCacheKey(
      origin,
      'ai-rule-overrides',
      'public-overrides'
    );
    const cached = await readPublicCache(key);
    const text =
      cached ?? (await publicText(`${repository}rule/ai/overrides.json`));
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('INVALID_OVERRIDES');
    const extras = data[definition.mirror] ?? definition.extras;
    if (
      !Array.isArray(extras) ||
      extras.some((value) => typeof value !== 'string')
    )
      throw new Error('INVALID_OVERRIDES');
    validateAiDomains([...definition.domains, ...extras], definition);
    if (!cached) await writePublicCache(key, text);
    return extras;
  } catch (error) {
    // For override-only rules, let the caller use last-good, mirror, or bundled
    // data instead of treating bundled extras as a successful refresh.
    if (!definition.source) throw error;
    return definition.extras;
  }
}

async function readAiRule(
  filename: string,
  origin: string
): Promise<{ domains: string[]; source: string }> {
  const definition = definitions[filename];
  const key = await publicCacheKey(origin, 'ai-rule-last-good', filename);
  let previous: string[] | undefined;
  let created = 0;
  try {
    const stored = await cache()?.match(key);
    if (stored) {
      created = Number(stored.headers.get(createdHeader));
      if (
        Number.isFinite(created) &&
        created > 0 &&
        Date.now() >= created &&
        Date.now() - created < retainFor
      )
        previous = parse(await stored.text(), definition);
    }
  } catch {
    /* Cache availability never prevents a validated fallback. */
  }
  if (previous && Date.now() - created < freshFor)
    return { domains: previous, source: 'cache' };
  let values: string[];
  let source = definition.source ? 'upstream' : 'custom-overrides';
  try {
    const extras = await localExtras(origin, definition);
    const downloaded = definition.source
      ? parse(
          await publicText(`${upstream + definition.source}.yaml`),
          definition
        )
      : [];
    values = validateAiDomains([...downloaded, ...extras], definition);
    if (values.length < (previous ?? definition.domains).length * 0.7)
      throw new Error('EXCESSIVE_DOMAIN_LOSS');
  } catch {
    if (previous) return { domains: previous, source: 'last-good-cache' };
    source = 'repository-fallback';
    try {
      values = parse(
        await publicText(repository + definition.mirror),
        definition
      );
    } catch {
      values = validateAiDomains(definition.domains, definition);
      source = 'bundled-fallback';
    }
  }
  try {
    await cache()?.put(
      key,
      new Response(render(values), {
        headers: {
          'Cache-Control': `public, max-age=${retainFor / 1000}`,
          [createdHeader]: String(Date.now())
        }
      })
    );
  } catch {
    /* Public fallback snapshots also cover evicted cache entries. */
  }
  return { domains: values, source };
}

function ruleResponse(domains: string[], source: string): Response {
  return new Response(render(domains), {
    headers: {
      'Content-Type': 'application/yaml; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
      'X-Rule-Source': source,
      'X-Rule-Count': String(domains.length)
    }
  });
}

async function buildAiRuleResponse(
  filename: string,
  origin: string
): Promise<Response> {
  if (filename === 'Gemini_Full_Domain.yaml') {
    const primary = await readAiRule('google-gemini.yaml', origin);
    const extra = await readAiRule('Gemini_Extra_Domain.yaml', origin);
    return ruleResponse(
      [...new Set([...primary.domains, ...extra.domains])].sort(),
      'combined'
    );
  }
  if (!Object.hasOwn(definitions, filename))
    return new Response('Unknown public rule file', { status: 404 });
  const { domains, source } = await readAiRule(filename, origin);
  return ruleResponse(domains, source);
}

export async function aiRuleResponse(
  filename: string,
  origin: string
): Promise<Response> {
  if (
    filename !== 'Gemini_Full_Domain.yaml' &&
    !Object.hasOwn(definitions, filename)
  )
    return new Response('Unknown public rule file', { status: 404 });
  const key = await publicCacheKey(origin, 'ai-rule-response-v1', filename);
  const cached = await cache()
    ?.match(key)
    .catch(() => undefined);
  if (cached) {
    const headers = new Headers(cached.headers);
    headers.set(
      'Cache-Control',
      'public, max-age=86400, stale-while-revalidate=604800'
    );
    return new Response(cached.body, { headers });
  }
  const response = await buildAiRuleResponse(filename, origin);
  const copy = response.clone();
  const headers = new Headers(copy.headers);
  headers.set('Cache-Control', 'public, max-age=86400');
  await cache()
    ?.put(key, new Response(copy.body, { headers }))
    .catch(() => {});
  return response;
}
