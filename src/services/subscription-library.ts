import { HTTPException } from 'hono/http-exception';
import { sourceUrl } from '../shared/sourceUrl';
import { parseUserinfo, summarizeUserinfo } from '../shared/subscriptionUserinfo';
import { fetchSubscription, readStoredSubscription, saveHostedSubscription, subscriptionName } from './hosted-subscriptions';

export const libraryPrefix = 'sys:sub-source:';
export const statusMapKey = 'sys:sub_status_map';
export type LibrarySource = { mode: 'manual' } | { mode: 'remote'; url: string; autoRefresh: boolean; intervalSeconds: number };
type LibraryStatus = ReturnType<typeof summarizeUserinfo> & { state: 'HEALTHY' | 'WARNING' | 'INVALID'; checkedAt: number; reason?: string };
export interface StatusMap { profiles?: Record<string, unknown>; library?: Record<string, LibraryStatus>; cursor?: string }
export const readStatusMap = async (kv: KVNamespace) => await kv.get<StatusMap>(statusMapKey, 'json') ?? {};

export function parseLibrarySource(input: Record<string, unknown>): LibrarySource {
    if (input.mode === 'manual') return { mode: 'manual' };
    const { url, mode, intervalSeconds = 21600, autoRefresh = false } = input;
    if (mode !== 'remote' || typeof url !== 'string' || url.length > 16_384 || /AGE-SECRET-KEY-1/i.test(url)
        || !Number.isSafeInteger(intervalSeconds) || Number(intervalSeconds) < 3600 || typeof autoRefresh !== 'boolean') {
        throw new HTTPException(400, { message: '请填写公网远程地址，持续抓取间隔至少 3600 秒。' });
    }
    return { mode, url: sourceUrl(url.trim()).href, intervalSeconds: Number(intervalSeconds), autoRefresh };
}

export async function librarySource(kv: KVNamespace, name: string): Promise<LibrarySource> {
    return await kv.get<LibrarySource>(libraryPrefix + name, 'json') ?? { mode: 'manual' };
}

export async function refreshLibraryItem(kv: KVNamespace, name: string, source: LibrarySource, redirectLimit = 4) {
    if (source.mode !== 'remote') throw new HTTPException(400, { message: '手动节点池无需抓取。' });
    const { body, userinfo } = await fetchSubscription(source.url, 10_000, redirectLimit);
    return saveHostedSubscription(kv, name, body, userinfo);
}

export async function saveLibraryItem(kv: KVNamespace, name: string, input: Record<string, unknown>) {
    subscriptionName(name);
    const source = parseLibrarySource(input);
    const oldSource = await librarySource(kv, name);
    const previous = await readStoredSubscription(kv, name);
    let metadata = previous.metadata;
    if (source.mode === 'manual') {
        if (typeof input.content !== 'string' || !input.content.trim()) throw new HTTPException(400, { message: '请填写节点内容。' });
        if (input.content !== previous.value || input.subKey) metadata = await saveHostedSubscription(kv, name, input.content, undefined, input.subKey);
    } else if (previous.value === null || oldSource.mode !== 'remote' || oldSource.url !== source.url || input.fetchNow === true) {
        const item = await fetchSubscription(source.url);
        metadata = await saveHostedSubscription(kv, name, item.body, item.userinfo, input.subKey);
    } else if (input.subKey) {
        metadata = await saveHostedSubscription(kv, name, previous.value, previous.metadata?.userinfo, input.subKey);
    }
    if (JSON.stringify(oldSource) !== JSON.stringify(source)) await kv.put(libraryPrefix + name, JSON.stringify(source));
    return { name, ...source, nodes: metadata?.nodes ?? null, updatedAt: metadata?.updatedAt ?? null, subKey: metadata?.subKey ?? null };
}

export async function scheduledLibrary(kv: KVNamespace, now = Date.now()) {
    const map = await readStatusMap(kv);
    const page = await kv.list({ prefix: libraryPrefix, limit: 20, cursor: map.cursor || undefined });
    const statuses = Object.assign(Object.create(null) as Record<string, LibraryStatus>, map.library);
    // Each eligible source is read once and permits just one redirect. At most
    // 40 external fetch calls per schedule, with room for the alert channels.
    for (let index = 0; index < page.keys.length; index += 3) {
        await Promise.all(page.keys.slice(index, index + 3).map(async entry => {
            const name = entry.name.slice(libraryPrefix.length);
            const source = await librarySource(kv, name);
            if (source.mode !== 'remote' || !source.autoRefresh) return;
            const stored = await readStoredSubscription(kv, name);
            const last = Math.max(Date.parse(stored.metadata?.updatedAt ?? '') || 0, statuses[name]?.checkedAt ?? 0);
            if (last && now - last < source.intervalSeconds * 1000) return;
            try {
                const info = (await refreshLibraryItem(kv, name, source, 1)).userinfo;
                const summary = summarizeUserinfo(info);
                const { expire, total, upload, download } = parseUserinfo(info);
                const expired = expire !== undefined && expire * 1000 <= now;
                const exhausted = total !== undefined && (upload ?? 0) + (download ?? 0) >= total;
                const warning = (summary.expire !== null && summary.expire * 1000 - now < 7 * 86400000)
                    || (!!total && (summary.remainingBytes ?? 0) < total * 0.1);
                statuses[name] = { ...summary, checkedAt: now, state: expired || exhausted ? 'INVALID' : warning ? 'WARNING' : 'HEALTHY' };
            } catch {
                statuses[name] = { ...summarizeUserinfo(stored.metadata?.userinfo), checkedAt: now, state: 'INVALID', reason: '抓取失败' };
            }
        }));
    }
    return { ...map, library: statuses, cursor: page.list_complete ? '' : page.cursor };
}
