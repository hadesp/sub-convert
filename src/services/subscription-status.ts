import type { AppEnv } from '../bindings';
import { HTTPException } from 'hono/http-exception';
import { templateDigest } from '../core/confuse/public-cache';
import { parseUserinfo, summarizeUserinfo } from '../shared/subscriptionUserinfo';
import { fetchSubscription, readStoredSubscription, subscriptionDetails, UpstreamSubscriptionError } from './hosted-subscriptions';
import { readAlertConfig, sendAlertEmail, sendAlertWebhook, type AlertConfig } from './subscription-alerts';
import { listProfiles, statusPrefix, type ProfileSlot } from './subscription-profiles';

type Health = 'HEALTHY' | 'WARNING' | 'INVALID';
type AlertState = Exclude<Health, 'HEALTHY'>;
interface Notice { state: AlertState; sentAt: number }
const day = 86_400_000;
const cooldown = 3 * day;
const concurrency = 4;

async function probeSlot(kv: KVNamespace, slot: ProfileSlot, config: AlertConfig, now: number) {
    let quota: string | undefined;
    let reason: string | undefined;
    let httpStatus: number | null = null;
    const started = Date.now();
    try {
        if (slot.mode === 'once') {
            const snapshot = await readStoredSubscription(kv, slot.storedName);
            if (snapshot.value === null) {
                reason = '固化订阅不存在';
            } else {
                const details = await subscriptionDetails(snapshot.value, true);
                quota = snapshot.metadata?.userinfo || details.userinfo;
            }
        } else {
            const fetched = await fetchSubscription(slot.url, 10_000);
            httpStatus = fetched.httpStatus;
            const details = await subscriptionDetails(fetched.body, true);
            quota = fetched.userinfo || details.userinfo;
        }
    } catch (error) {
        // Never include upstream exceptions or raw response content in dashboard or alerts.
        if (error instanceof UpstreamSubscriptionError) httpStatus = error.httpStatus;
        reason = error instanceof HTTPException ? error.message : '无法读取或解析订阅';
    }
    const summary = summarizeUserinfo(quota);
    const { upload, download, total, expire } = parseUserinfo(quota);
    const errors: string[] = [];
    const warnings: string[] = [];
    if (reason) errors.push(reason);
    if (expire !== undefined && expire * 1000 <= now) errors.push('订阅已到期');
    else if (summary.expire !== null && summary.expire * 1000 - now < config.expiryDays * day) warnings.push('距到期不足 ' + config.expiryDays + ' 天');
    if (total !== undefined && (upload ?? 0) + (download ?? 0) >= total) errors.push('流量已耗尽');
    else if (total && summary.remainingBytes !== null && summary.remainingBytes / total * 100 < config.remainingPercent) {
        warnings.push('剩余流量低于 ' + config.remainingPercent + '%');
    }
    const state: Health = errors.length ? 'INVALID' : warnings.length ? 'WARNING' : 'HEALTHY';
    return { state, httpStatus, reasons: [...errors, ...warnings], ...summary, upload: upload ?? null, download: download ?? null,
        checkedAt: new Date(now).toISOString(), latencyMs: Date.now() - started };
}

type Probe = Awaited<ReturnType<typeof probeSlot>>;
type StoredStatus = Probe & { id: string; fingerprint: string; alert?: Notice };

function slotSource(slot: ProfileSlot) {
    return slot.mode === 'once' ? 'once\0' + slot.storedName : 'auto\0' + slot.url;
}

function alertDue(state: AlertState, previous: Notice | undefined, now: number) {
    return !previous || (previous.state === 'WARNING' && state === 'INVALID') || now - previous.sentAt >= cooldown;
}

function alertLabel(name: string) {
    return name.replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, '[链接]')
        .replace(/(?:[?&]|\b)(?:token|key|password|auth|x-key)=\S+/gi, '[凭据]').slice(0, 80);
}

export async function readStatusDashboard(kv: KVNamespace, live?: ReadonlyMap<string, StoredStatus[]>) {
    const active = (await listProfiles(kv)).filter(profile => profile.enabled);
    const entries = await Promise.all(active.map(async profile => {
        const stored = live?.get(profile.id) ?? await kv.get<StoredStatus[]>(statusPrefix + profile.id, 'json');
        const statuses = new Map(stored?.map(status => [status.id, status]) ?? []);
        const slots = await Promise.all(profile.slots.map(async (slot, index) => {
            const status = slot.enabled ? statuses.get(slot.id) : undefined;
            const current = status && status.fingerprint === await templateDigest(slotSource(slot)) ? status : undefined;
            return { id: slot.id, name: slot.name, slot: index + 1, enabled: slot.enabled,
                storedName: slot.mode === 'once' ? slot.storedName : undefined,
                status: current ?? null };
        }));
        return { id: profile.id, name: profile.name, slots };
    }));
    return { profiles: entries, alerts: entries.flatMap(profile => profile.slots.flatMap(slot => {
        const state = slot.status?.state;
        return state && state !== 'HEALTHY' ? [{ profileId: profile.id, profile: profile.name, slot: slot.name, state, reasons: slot.status!.reasons }] : [];
    })) };
}

export async function runSubscriptionChecks(env: AppEnv, notify = true, now = Date.now(), profileId?: string) {
    const kv = env.SUB_KV;
    if (!kv) return new Map<string, StoredStatus[]>();
    const [allProfiles, config] = await Promise.all([listProfiles(kv), readAlertConfig(kv)]);
    const profiles = allProfiles.filter(profile => profile.enabled && (!profileId || profile.id === profileId));
    const tasks = new Map<string, ProfileSlot>();
    for (const profile of profiles) {
        for (const slot of profile.slots) if (slot.enabled) tasks.set(slotSource(slot), slot);
    }
    const unique = Array.from(tasks);
    const results = new Map<string, { probe: Probe; hash: string }>();
    for (let index = 0; index < unique.length; index += concurrency) {
        await Promise.all(unique.slice(index, index + concurrency).map(async ([source, slot]) => {
            const [probe, hash] = await Promise.all([probeSlot(kv, slot, config, now), templateDigest(source)]);
            results.set(source, { probe, hash });
        }));
    }
    const pending: { status: StoredStatus; state: AlertState; line: string }[] = [];
    const records = await Promise.all(profiles.map(async profile => {
        const before = await kv.get<StoredStatus[]>(statusPrefix + profile.id, 'json');
        const previous = new Map(before?.map(status => [status.id, status]) ?? []);
        const statuses = profile.slots.filter(slot => slot.enabled).map(slot => {
            const result = results.get(slotSource(slot))!;
            const old = previous.get(slot.id);
            const state = result.probe.state;
            const alert = state !== 'HEALTHY' && old?.fingerprint === result.hash ? old.alert : undefined;
            const status: StoredStatus = { ...result.probe, id: slot.id, fingerprint: result.hash, alert };
            if (state !== 'HEALTHY' && alertDue(state, alert, now)) {
                pending.push({ status, state, line: alertLabel(profile.name) + ' / ' + alertLabel(slot.name) + ' [' + state + '] ' + status.reasons.join('、') });
            }
            return status;
        });
        return { id: profile.id, statuses };
    }));

    if (notify && config.enabled && pending.length) {
        const lines = pending.map(item => item.line);
        const webhook = config.webhookUrl || env.ALERT_WEBHOOK_URL;
        const emailDelivery = env.EMAIL ? sendAlertEmail(env, config, '订阅巡检告警', lines) : undefined;
        const webhookDelivery = webhook ? sendAlertWebhook(webhook, lines) : undefined;
        const [emailResult, webhookResult] = await Promise.allSettled([emailDelivery, webhookDelivery]);
        if (emailResult.status === 'rejected') console.warn('[subscription-status] email delivery failed');
        if (webhookResult.status === 'rejected') console.warn('[subscription-status] webhook delivery failed');
        if (emailDelivery ? emailResult.status === 'fulfilled' : webhookDelivery && webhookResult.status === 'fulfilled') {
            for (const item of pending) item.status.alert = { state: item.state, sentAt: now };
        }
    }
    await Promise.all(records.map(record => kv.put(statusPrefix + record.id, JSON.stringify(record.statuses))));
    return new Map(records.map(record => [record.id, record.statuses]));
}
