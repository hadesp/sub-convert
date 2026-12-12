import type { AppEnv } from '../bindings';
import type { AtomicNamespace } from '../storage/state-store';
import type { SubscriptionMetadata } from './hosted-subscriptions';
import type { AlertConfig } from './subscription-alerts';
import type { readFetchAttempt,
  StatusMap } from './subscription-library';
import type { ProfileSlot } from './subscription-profiles';
import { HTTPException } from 'hono/http-exception';
import { templateDigest } from '../core/confuse/public-cache';
import {
  parseUserinfo,
  remainingFromNodeNames,
  userinfoFromNodeNames
} from '../shared/subscriptionUserinfo';
import { readControlValues } from '../storage/state-store';
import { readStoredSubscription } from './hosted-subscriptions';
import { providerNodes, usableProviderNodeCount } from './provider-nodes';
import {
  readAlertConfig,
  sendAlertEmail,
  sendAlertWebhook
} from './subscription-alerts';
import {
  latestFailure,
  libraryMetrics,
  libraryPrefix,
  readLibraryState,
  readStatusMap,
  refreshLibraryItem
} from './subscription-library';
import {
  listProfiles,
  slotStatusKey,
  statusPrefix
} from './subscription-profiles';

type Health = 'HEALTHY' | 'WARNING' | 'INVALID';
type AlertState = Exclude<Health, 'HEALTHY'>;
interface Notice {
  state: AlertState;
  sentAt: number;
}

const hour = 3_600_000;
const day = 24 * hour;
const cooldown = 3 * day;
const localFreshness = 3 * day;
const concurrency = 4;
const refreshBudget = 12;
// Two UAs and one redirect per UA, leaving room for notifications.
export const inspectionConfigKey = 'sys:sub-inspection-config';
const runPrefix = 'sys:sub-inspection-run:';
const defaultInspection = { enabled: true, intervalHours: 6 };
const eligibleIntervals = [1, 6, 12, 24];

interface Run {
  checkedAt: string;
  counts: Record<Health, number>;
  cursor?: number;
  libraryCursor?: string;
}

export async function readInspection(kv: KVNamespace, now = Date.now()) {
  const values = await readControlValues(kv, [
    inspectionConfigKey,
    `${runPrefix}auto`,
    `${runPrefix}manual`
  ]);
  const [config, auto, manual] = values.map((value) =>
    value === null ? null : JSON.parse(value)
  ) as [typeof defaultInspection | null, Run | null, Run | null];
  const settings = config ?? defaultInspection;
  const due = auto
    ? Date.parse(auto.checkedAt) + settings.intervalHours * hour
    : now;
  const next = Math.max(
    Math.ceil(due / hour) * hour,
    (Math.floor(now / hour) + 1) * hour
  );
  return {
    ...settings,
    auto,
    manual,
    nextAutoAt: settings.enabled ? new Date(next).toISOString() : null
  };
}

export function parseInspection(input: Record<string, unknown>) {
  const { enabled, intervalHours } = input;
  if (
    typeof enabled !== 'boolean' ||
    typeof intervalHours !== 'number' ||
    !eligibleIntervals.includes(intervalHours)
  ) {
    throw new HTTPException(400, {
      message: '请选择每 1、6、12 或 24 小时巡检一次。'
    });
  }
  return { enabled, intervalHours };
}

export async function saveInspection(
  kv: KVNamespace,
  input: Record<string, unknown>
) {
  const settings = parseInspection(input);
  await kv.put(inspectionConfigKey, JSON.stringify(settings));
  return settings;
}

export function healthForPool(
  metadata: SubscriptionMetadata | null,
  attempt: Awaited<ReturnType<typeof readFetchAttempt>>,
  config: AlertConfig,
  now: number,
  localOnly: boolean,
  hasSource: boolean
) {
  attempt = latestFailure(metadata, attempt);
  const metrics = libraryMetrics(metadata, attempt, now);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!metrics.nodes) errors.push('固化节点池没有有效节点');
  const local = localOnly || attempt?.state === 'LOCAL_REQUIRED';
  if (metrics.expire !== null && metrics.expire * 1000 <= now)
    errors.push('订阅已到期');
  else if (
    metrics.expire !== null &&
    metrics.expire * 1000 - now < config.expiryDays * day
  )
    warnings.push(`距到期不足 ${config.expiryDays} 天`);
  if (metrics.remainingBytes === 0) errors.push('流量已耗尽');
  else if (
    metrics.remainingPercent !== null &&
    metrics.remainingPercent < config.remainingPercent
  )
    warnings.push(`剩余流量低于 ${config.remainingPercent}%`);
  if (
    local &&
    metrics.fetchedAt &&
    now - Date.parse(metrics.fetchedAt) > localFreshness
  )
    warnings.push('超过 3 天未本地同步');
  if (metrics.fetchState === 'FAILED' && metrics.fetchReason)
    warnings.push(metrics.fetchReason);
  if (
    hasSource &&
    metrics.nodes &&
    (metrics.remainingBytes === null ||
        (metrics.expire === null &&
            parseUserinfo(metadata?.userinfo).expire !== 0))
  ) {
    warnings.push('上游流量或到期信息不完整');
  }
  const state: Health = errors.length
    ? 'INVALID'
    : warnings.length
      ? 'WARNING'
      : 'HEALTHY';
  return {
    ...metrics,
    state,
    localOnly: !!local,
    reasons: [...errors, ...warnings]
  };
}

async function probePool(
  kv: KVNamespace,
  name: string,
  config: AlertConfig,
  now: number,
  refresh: boolean,
  automatic = false
) {
  let initial = await readLibraryState(kv, name);
  const source = initial.source;
  let attempt = initial.attempt;
  let metadata = initial.metadata;
  let requested = false;
  const coolingDown =
    automatic &&
    attempt?.state === 'LOCAL_REQUIRED' &&
    now - Date.parse(attempt.checkedAt) < day;
  if (
    source.mode === 'remote' &&
    refresh &&
    !source.localOnly &&
    !coolingDown
  ) {
    const previous = automatic ? metadata : null;
    const last = Math.max(
      Date.parse(previous?.fetchedAt ?? previous?.updatedAt ?? '') || 0,
      Date.parse(attempt?.checkedAt ?? '') || 0
    );
    if (
      !automatic ||
      (source.autoRefresh && now - last >= source.intervalSeconds * 1000)
    ) {
      requested = true;
      try {
        metadata = await refreshLibraryItem(kv, name, source);
        return {
          probe: healthForPool(metadata, attempt, config, now, false, true),
          requested,
          metadata,
          attempt,
          source
        };
      } catch {
        initial = await readLibraryState(kv, name);
        metadata = initial.metadata;
        attempt = initial.attempt;
      }
    }
  }
  if (initial.exists && metadata?.nodes === undefined) {
    const snapshot = await readStoredSubscription(kv, name);
    metadata = snapshot.metadata;
    if (snapshot.value) {
      const nodes = providerNodes(snapshot.value);
      const names = nodes.map((node) => String(node.name));
      metadata = {
        ...metadata,
        nodes: usableProviderNodeCount(nodes),
        bytes: metadata?.bytes ?? 0,
        updatedAt: metadata?.updatedAt ?? '',
        contentType: metadata?.contentType ?? '',
        userinfo: metadata?.userinfo ?? userinfoFromNodeNames(names),
        remaining: metadata?.remaining ?? remainingFromNodeNames(names)
      };
    }
  }
  return {
    probe: healthForPool(
      metadata,
      attempt,
      config,
      now,
      source.mode === 'remote' && source.localOnly === true,
      source.mode === 'remote'
    ),
    requested,
    metadata,
    attempt,
    source
  };
}

type Probe = ReturnType<typeof healthForPool>;
type StoredStatus = Probe & {
  id: string;
  fingerprint: string;
  checkedAt: string;
  alert?: Notice;
};

function slotSource(slot: ProfileSlot) {
  return slot.mode === 'once'
    ? `once\0${slot.storedName}`
    : `auto\0${slot.url}`;
}

function alertDue(
  state: AlertState,
  previous: Notice | undefined,
  now: number
) {
  return (
    !previous ||
    (previous.state === 'WARNING' && state === 'INVALID') ||
    now - previous.sentAt >= cooldown
  );
}

function alertLabel(name: string) {
  return name
    .replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, '[链接]')
    .replace(/(?:[?&]|\b)(?:token|key|password|auth|x-key)=\S+/gi, '[凭据]')
    .slice(0, 80);
}

async function legacyStatuses(kv: KVNamespace, map: StatusMap, id: string) {
  const value =
    map.profiles && Object.hasOwn(map.profiles, id)
      ? map.profiles[id]
      : undefined;
  return Array.isArray(value)
    ? (value as StoredStatus[])
    : ((await kv.get<StoredStatus[]>(statusPrefix + id, 'json')) ?? []);
}

export async function readStatusDashboard(
  kv: KVNamespace,
  live?: ReadonlyMap<string, StoredStatus>,
  latestRun?: { manual: Run }
) {
  const [profiles, map, inspection, thresholds] = await Promise.all([
    listProfiles(kv),
    readStatusMap(kv),
    readInspection(kv),
    readAlertConfig(kv)
  ]);
  const now = Date.now();
  const pools = new Map<
    string,
    Promise<Awaited<ReturnType<typeof probePool>>>
  >();
  const pool = (name: string) => {
    let value = pools.get(name);
    if (!value) {
      value = probePool(kv, name, thresholds, now, false);
      pools.set(name, value);
    }
    return value;
  };
  const entries = await Promise.all(
    profiles
      .filter((profile) => profile.enabled)
      .map(async (profile) => {
        const legacy = await legacyStatuses(kv, map, profile.id);
        const slots = await Promise.all(
          profile.slots.map(async (slot, index) => {
            const key = slotStatusKey(profile.id, slot.id);
            const status = slot.enabled
              ? (live?.get(key) ??
                  (await kv.get<StoredStatus>(key, 'json')) ??
                  legacy.find((item) => item.id === slot.id))
              : undefined;
            let current =
              status &&
              status.fingerprint === (await templateDigest(slotSource(slot)))
                ? status
                : undefined;
            if (slot.enabled && slot.mode === 'once') {
              const result = await pool(slot.storedName);
              const evaluatedAt = Math.max(
                now,
                Date.parse(current?.checkedAt ?? '') || 0
              );
              const probe =
                evaluatedAt === now
                  ? result.probe
                  : healthForPool(
                      result.metadata,
                      result.attempt,
                      thresholds,
                      evaluatedAt,
                      result.source.mode === 'remote' &&
                      result.source.localOnly === true,
                      result.source.mode === 'remote'
                    );
              const checkedAt =
                [current?.checkedAt, probe.lastAttemptAt]
                  .filter((value): value is string => !!value)
                  .sort()
                  .at(-1) ?? new Date(now).toISOString();
              current = {
                ...probe,
                id: slot.id,
                fingerprint: await templateDigest(slotSource(slot)),
                checkedAt,
                ...(current?.state === probe.state && current.alert
                  ? { alert: current.alert }
                  : {})
              };
            }
            return {
              id: slot.id,
              name: slot.name,
              slot: index + 1,
              enabled: slot.enabled,
              storedName: slot.mode === 'once' ? slot.storedName : undefined,
              status: current ?? null
            };
          })
        );
        return { id: profile.id, name: profile.name, slots };
      })
  );
  const settings = { ...inspection, ...latestRun };
  const lastCheckAt =
    [settings.auto?.checkedAt, settings.manual?.checkedAt]
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
  return {
    inspection: { ...settings, lastCheckAt },
    profiles: entries,
    alerts: entries.flatMap((profile) =>
      profile.slots.flatMap((slot) => {
        const state = slot.status?.state;
        return state && state !== 'HEALTHY'
          ? [
              {
                profileId: profile.id,
                slotId: slot.id,
                profile: profile.name,
                slot: slot.name,
                state,
                reasons: slot.status!.reasons
              }
            ]
          : [];
      })
    )
  };
}

interface CheckOptions {
  now?: number;
  profileId?: string;
  slotId?: string;
  auto?: Run | null;
}
export async function runSubscriptionChecks(
  env: AppEnv,
  options: CheckOptions = {}
) {
  const atomic = env.SUB_KV as Partial<AtomicNamespace> | undefined;
  const token = crypto.randomUUID();
  if (atomic?.acquireLease && !(await atomic.acquireLease('inspection', token)))
    throw new HTTPException(409, { message: '巡检正在运行，请稍后重试。' });
  try {
    return await executeSubscriptionChecks(env, options);
  } finally {
    await atomic?.releaseLease?.('inspection', token).catch(() => {});
  }
}
async function executeSubscriptionChecks(
  env: AppEnv,
  options: CheckOptions = {}
) {
  const kv = env.SUB_KV;
  if (!kv) throw new HTTPException(503, { message: '订阅巡检未配置。' });
  const automatic = Object.hasOwn(options, 'auto');
  const now = options.now ?? Date.now();
  const [allProfiles, config, map] = await Promise.all([
    listProfiles(kv),
    readAlertConfig(kv),
    readStatusMap(kv)
  ]);
  const profiles = allProfiles.filter(
    (profile) =>
      profile.enabled &&
      (!options.profileId || profile.id === options.profileId)
  );
  const tasks = profiles.flatMap((profile) =>
    profile.slots
      .filter(
        (slot) =>
          slot.enabled && (!options.slotId || options.slotId === slot.id)
      )
      .map((slot) => ({ profile, slot }))
  );
  if (options.slotId && !tasks.length)
    throw new HTTPException(404, { message: '未找到已启用的槽位。' });
  const names = [
    ...new Set(
      tasks.flatMap(({ slot }) =>
        slot.mode === 'once' ? [slot.storedName] : []
      )
    )
  ].sort();
  const start = (options.auto?.cursor ?? 0) % (names.length || 1);
  const ordered = names.slice(start).concat(names.slice(0, start));
  let remaining = refreshBudget;
  let nextCursor = 0;
  const results = new Map<string, Probe>();
  for (let index = 0; index < ordered.length; index += concurrency) {
    const batch = ordered.slice(index, index + concurrency);
    const checked = await Promise.all(
      batch.map((name, position) =>
        probePool(kv, name, config, now, position < remaining, automatic)
      )
    );
    if (remaining > 0)
      nextCursor =
        (start + index + Math.min(remaining, batch.length)) % ordered.length;
    checked.forEach(({ probe, requested }, position) => {
      results.set(batch[position], probe);
      if (requested) remaining--;
    });
  }
  let libraryCursor = options.auto?.libraryCursor;
  if (automatic && remaining > 0) {
    const page = await kv.list({
      prefix: libraryPrefix,
      limit: remaining,
      cursor: libraryCursor || undefined
    });
    libraryCursor = page.list_complete ? '' : page.cursor;
    await Promise.all(
      page.keys.map((entry) => {
        const name = entry.name.slice(libraryPrefix.length);
        return results.has(name)
          ? undefined
          : probePool(kv, name, config, now, true, true);
      })
    );
  }

  const pending: { status: StoredStatus; state: AlertState; line: string }[] =
    [];
  const checkedAt = new Date(now).toISOString();
  const legacy = new Map(
    await Promise.all(
      profiles.map(
        async (profile) =>
          [profile.id, await legacyStatuses(kv, map, profile.id)] as const
      )
    )
  );
  const records = await Promise.all(
    tasks.map(async ({ profile, slot }) => {
      const key = slotStatusKey(profile.id, slot.id);
      const [old, fingerprint] = await Promise.all([
        kv.get<StoredStatus>(key, 'json'),
        templateDigest(slotSource(slot))
      ]);
      const previous =
        old ?? legacy.get(profile.id)?.find((status) => status.id === slot.id);
      const probe =
        slot.mode === 'once'
          ? results.get(slot.storedName)!
          : {
              ...healthForPool(null, null, config, now, false, false),
              reasons: ['旧槽位等待迁移到订阅库']
            };
      const { state } = probe;
      const alert =
        state !== 'HEALTHY' && previous?.fingerprint === fingerprint
          ? previous.alert
          : undefined;
      const status: StoredStatus = {
        ...probe,
        id: slot.id,
        checkedAt,
        fingerprint,
        alert
      };
      if (state !== 'HEALTHY' && alertDue(state, alert, now)) {
        pending.push({
          status,
          state,
          line: `${alertLabel(profile.name)} / ${alertLabel(slot.name)} [${state}] ${status.reasons.join('、')}`
        });
      }
      return [key, status] as const;
    })
  );

  if (automatic && config.enabled && pending.length) {
    const lines = pending.map((item) => item.line);
    const webhook = config.webhookUrl || env.ALERT_WEBHOOK_URL;
    const deliveries = await Promise.allSettled([
      ...(env.EMAIL
        ? [sendAlertEmail(env, config, '订阅巡检告警', lines)]
        : []),
      ...(webhook ? [sendAlertWebhook(webhook, lines)] : [])
    ]);
    if (deliveries.some((delivery) => delivery.status === 'rejected'))
      console.warn('[subscription-status] alert delivery failed');
    if (deliveries.some((delivery) => delivery.status === 'fulfilled')) {
      for (const item of pending)
        item.status.alert = { state: item.state, sentAt: now };
    }
  }
  const counts = { HEALTHY: 0, WARNING: 0, INVALID: 0 };
  await Promise.all(
    records.map(async ([key, status]) => {
      counts[status.state]++;
      await kv.put(key, JSON.stringify(status));
    })
  );
  const run: Run = {
    checkedAt,
    counts,
    ...(automatic ? { cursor: nextCursor, libraryCursor } : {})
  };
  await kv.put(
    runPrefix + (automatic ? 'auto' : 'manual'),
    JSON.stringify(run)
  );
  return { live: new Map(records), run };
}

export async function runScheduledSubscriptionChecks(
  env: AppEnv,
  now = Date.now()
) {
  if (!env.SUB_KV) return;
  const config = await readInspection(env.SUB_KV, now);
  if (
    !config.enabled ||
    (config.auto &&
        now < Date.parse(config.auto.checkedAt) + config.intervalHours * hour)
  )
    return;
  await runSubscriptionChecks(env, { now, auto: config.auto });
}
