import { HTTPException } from 'hono/http-exception';
import { mihomoRegex } from '../../shared/mihomo-regex';
import { sourceUrl } from '../../shared/sourceUrl';

export interface SourceProvider {
  name: string;
  definition?: Record<string, any>;
  ids: string[];
}

export interface SubscriptionSource {
  url: string;
  slot: number;
  name?: string;
  profileCode?: string;
  sanitizeNodes?: boolean;
  interval?: number;
  headers?: Record<string, string[]>;
}

export class SubscriptionDownloadError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

// SubConverter expressions are evaluated on original names, before marker/type
// decoration. Reject syntax we cannot preserve rather than silently filter nodes.
export function parseSubscriptionFilter(
  value: string | null
): { pattern: string; regex: RegExp } | null {
  if (!value) return null;
  // OpenClash may wrap an already case-insensitive filter: (?i)((?i)(a|b)).
  // Strip only repeated leading mode markers, keeping the capture groups.
  const pattern = value.replace(
    /^(\(\?[ims]+\))((?:\(*\1)+)/,
    (_match, marker: string, wrapped: string) =>
      marker + wrapped.replaceAll(marker, '')
  );
  const inline = /^\(\?([ims]+)\)/.exec(pattern);
  try {
    return {
      pattern,
      regex: mihomoRegex(pattern.slice(inline?.[0].length ?? 0), inline?.[1])
    };
  } catch {
    throw new HTTPException(400, {
      message: 'Unsupported include/exclude regex syntax'
    });
  }
}

export function subscriptionRegex(value: string | null): RegExp | null {
  return parseSubscriptionFilter(value)?.regex ?? null;
}

type SubscriptionRequestInit = RequestInit & { cache?: 'no-store' };

export async function fetchSubscriptionResponse(
  url: string | URL,
  init: SubscriptionRequestInit = {},
  redirectLimit = 4
): Promise<Response> {
  let target = sourceUrl(url);
  let headers = init.headers;
  for (let redirects = 0; ; redirects++) {
    const response = await fetch(target, {
      ...init,
      headers,
      redirect: 'manual'
    });
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location)
      return response;
    await response.body?.cancel();
    if (redirects >= redirectLimit)
      throw new SubscriptionDownloadError('UPSTREAM_REDIRECT_LIMIT');
    const destination = URL.parse(location, target.href);
    if (!destination)
      throw new SubscriptionDownloadError('UPSTREAM_INVALID_REDIRECT');
    const validated = sourceUrl(destination);
    if (validated.origin !== target.origin && headers) {
      const original = new Headers(headers);
      headers = Object.fromEntries(
        ['Accept', 'User-Agent', 'Cache-Control'].flatMap((name) => {
          const value = original.get(name);
          return value ? [[name, value]] : [];
        })
      );
    }
    target = validated;
  }
}

export async function downloadSubscription(
  url: string,
  headers?: HeadersInit,
  cache?: 'no-store'
): Promise<string> {
  const parsed = sourceUrl(url);
  let response: Response;
  const requestHeaders = new Headers(headers);
  const allowHeaderFallback = !requestHeaders.has('User-Agent');
  if (!requestHeaders.has('User-Agent'))
    requestHeaders.set('User-Agent', 'clash.meta');
  if (!requestHeaders.has('Accept'))
    requestHeaders.set(
      'Accept',
      'application/yaml, text/yaml, text/plain, */*'
    );
  try {
    response = await fetchSubscriptionResponse(parsed, {
      headers: requestHeaders,
      signal: AbortSignal.timeout(20_000),
      cache
    });
    // Some subscription endpoints reject client-specific User-Agents. One
    // same-origin retry uses ordinary HTTP negotiation, without a relay.
    if (response.status === 403 && allowHeaderFallback) {
      await response.body?.cancel();
      const fallbackHeaders = new Headers(requestHeaders);
      fallbackHeaders.set('User-Agent', 'Mozilla/5.0');
      fallbackHeaders.set('Accept', '*/*');
      response = await fetchSubscriptionResponse(parsed, {
        headers: fallbackHeaders,
        signal: AbortSignal.timeout(20_000),
        cache
      });
    }
  } catch (error) {
    if (
      error instanceof HTTPException ||
      error instanceof SubscriptionDownloadError
    )
      throw error;
    throw new SubscriptionDownloadError(
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
        ? 'UPSTREAM_TIMEOUT'
        : 'UPSTREAM_NETWORK_ERROR'
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new SubscriptionDownloadError(`UPSTREAM_HTTP_${response.status}`);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty subscription response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 8 * 1024 * 1024) {
      await reader.cancel();
      throw new Error('Subscription response too large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

// Keep the same pattern for static nodes and Mihomo's dynamic Provider groups.
const multiplierAboveOne = String.raw`0*(?:(?:[2-9]|[1-9]\d+)(?:\.\d+)?|1\.\d*[1-9]\d*)`;
export const highMultiplierPattern = String.raw`(?:高倍率|高倍|倍率\s*[:：=]?\s*${multiplierAboveOne}(?![\d]|\.\d)|(?<![\d.])${multiplierAboveOne}\s*(?:[xX×]|倍(?:率)?)(?![A-Za-z\d])|[xX×]\s*${multiplierAboveOne}(?![A-Za-z\d]|\.\d))`;
const highMultiplier = mihomoRegex(highMultiplierPattern);

export function isHighMultiplier(name: string): boolean {
  return highMultiplier.test(name);
}
