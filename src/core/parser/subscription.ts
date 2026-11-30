import { HTTPException } from 'hono/http-exception';

export interface SourceProvider {
    name: string;
    definition?: Record<string, any>;
    ids: string[];
}

export class SubscriptionDownloadError extends Error {
    constructor(public readonly code: string) { super(code); }
}

// SubConverter expressions are evaluated on original names, before marker/type
// decoration. Reject syntax we cannot preserve rather than silently filter nodes.
export function parseSubscriptionFilter(value: string | null): { pattern: string; regex: RegExp } | null {
    if (!value) return null;
    // OpenClash may wrap an already case-insensitive filter: (?i)((?i)(a|b)).
    // Strip only repeated leading mode markers, keeping the capture groups.
    const pattern = value.replace(/^(\(\?[ims]+\))((?:\(*\1)+)/,
        (_match, marker: string, wrapped: string) => marker + wrapped.replaceAll(marker, ''));
    const inline = /^\(\?([ims]+)\)/.exec(pattern);
    try {
        return { pattern, regex: new RegExp(pattern.slice(inline?.[0].length ?? 0), inline?.[1]) };
    } catch {
        throw new HTTPException(400, { message: 'Unsupported include/exclude regex syntax' });
    }
}

export function subscriptionRegex(value: string | null): RegExp | null {
    return parseSubscriptionFilter(value)?.regex ?? null;
}

export async function downloadSubscription(url: string, headers?: HeadersInit): Promise<string> {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Unsupported subscription scheme');
    let response: Response;
    const requestHeaders = new Headers(headers);
    const allowHeaderFallback = !requestHeaders.has('User-Agent');
    if (!requestHeaders.has('User-Agent')) requestHeaders.set('User-Agent', 'clash.meta');
    if (!requestHeaders.has('Accept')) requestHeaders.set('Accept', 'application/yaml, text/yaml, text/plain, */*');
    try {
        response = await fetch(parsed, { headers: requestHeaders, signal: AbortSignal.timeout(20000) });
        // Some subscription endpoints reject client-specific User-Agents. One
        // same-origin retry uses ordinary HTTP negotiation, without a relay.
        if (response.status === 403 && allowHeaderFallback) {
            await response.body?.cancel();
            const fallbackHeaders = new Headers(requestHeaders);
            fallbackHeaders.set('User-Agent', 'Mozilla/5.0');
            fallbackHeaders.set('Accept', '*/*');
            response = await fetch(parsed, { headers: fallbackHeaders, signal: AbortSignal.timeout(20000) });
        }
    } catch (error) {
        throw new SubscriptionDownloadError(error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_NETWORK_ERROR');
    }
    if (!response.ok) throw new SubscriptionDownloadError('UPSTREAM_HTTP_' + response.status);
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
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return new TextDecoder().decode(bytes);
}

// Keep the same pattern for static nodes and Mihomo's dynamic Provider groups.
const multiplierAboveOne = String.raw`0*(?:(?:[2-9]|[1-9]\d+)(?:\.\d+)?|1\.\d*[1-9]\d*)`;
export const highMultiplierPattern = String.raw`(?:高倍率|高倍|倍率\s*[:：=]?\s*${multiplierAboveOne}(?![\d]|\.\d)|(?<![\d.])${multiplierAboveOne}\s*(?:[xX×]|倍(?:率)?)(?![A-Za-z\d])|[xX×]\s*${multiplierAboveOne}(?![A-Za-z\d]|\.\d))`;
const highMultiplier = new RegExp(highMultiplierPattern);

export function isHighMultiplier(name: string): boolean {
    return highMultiplier.test(name);
}
