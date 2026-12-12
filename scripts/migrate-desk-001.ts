import type { SubscriptionProfile } from '../src/services/subscription-profiles';
import process from 'node:process';
import {
  fetchSubscription,
  subscriptionDetails
} from '../src/services/hosted-subscriptions';
import {
  providerNodes,
  usableProviderNodeCount
} from '../src/services/provider-nodes';

const origin = 'https://blog.52052009.xyz';
const profilePath = '/desk/profiles/001';
const names = [
  '多宝',
  '吹雪云',
  '三毛',
  '闪电猫',
  '良心云',
  '赔钱',
  '亏本',
  '北美',
  '小黑子',
  '白嫖'
];
const localOnly = new Set(['吹雪云', '良心云', '赔钱', '亏本']);
type Profile = SubscriptionProfile & { profileKey: string };
interface Pool {
  mode: 'manual' | 'remote';
  url?: string;
  content?: string;
  userinfo?: string;
}
interface Stage {
  id: string;
  storedName: string;
  data: Record<string, unknown>;
}

const adminKey = process.env.DESK_ADMIN_KEY;
const phase = process.argv[2];
if (!adminKey || !['check', 'migrate', 'verify'].includes(phase)) {
  console.error(
    'Load DESK_ADMIN_KEY in the process environment. Usage: tsx scripts/migrate-desk-001.ts check|migrate|verify'
  );
  process.exit(2);
}

async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown
): Promise<T> {
  const response = await fetch(origin + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(150_000),
    headers: {
      Authorization: `Bearer ${adminKey}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${method} ${path} returned HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

function assertProfile(profile: Profile) {
  if (
    profile.id !== '001' ||
    !profile.enabled ||
    profile.slots.length !== names.length ||
    profile.slots.some((slot) => !slot.enabled) ||
    profile.headerAuthEnabled === false ||
    profile.authHeaderName !== 'X-Wlab' ||
    !profile.profileKey ||
    profile.ageMode !== 'top' ||
    !profile.agePublicKey
  ) {
    throw new Error(
      '001 does not match the expected slot count and OpenClash gate. No profile was changed.'
    );
  }
}

function assertMapping(profile: Profile) {
  if (
    profile.slots.some(
      (slot, index) => slot.mode !== 'once' || slot.storedName !== names[index]
    )
  ) {
    throw new Error(
      '001 does not yet link all ten snapshots in the expected order.'
    );
  }
}

async function stageSnapshots(profile: Profile) {
  const { subscriptions } = await api<{ subscriptions: { name: string }[] }>(
    '/desk/list'
  );
  const existing = new Set(subscriptions.map((pool) => pool.name));
  const staged: Stage[] = [];
  for (const [index, slot] of profile.slots.entries()) {
    const name = names[index];
    const path = `/desk/sub/${encodeURIComponent(name)}`;
    const source =
      slot.mode === 'auto'
        ? ({ mode: 'remote', url: slot.url } as Pool)
        : await api<Pool>(`/desk/sub/${encodeURIComponent(slot.storedName)}`);
    if (
      existing.has(name) &&
      !(slot.mode === 'once' && slot.storedName === name)
    ) {
      const target = await api<Pool>(path);
      if (!source.url || target.url !== source.url)
        throw new Error(`Existing pool ${name} has a different source.`);
    }
    try {
      const captured = source.url
        ? await fetchSubscription(source.url, 25_000, 4)
        : { body: source.content ?? '', userinfo: source.userinfo };
      subscriptionDetails(captured.body);
      const nodes = usableProviderNodeCount(providerNodes(captured.body));
      if (!nodes) throw new Error('no nodes');
      staged.push({
        id: slot.id,
        storedName: name,
        data: {
          mode: source.mode,
          url: source.url,
          localOnly: localOnly.has(name),
          content: captured.body,
          userinfo: captured.userinfo
        }
      });
      console.log(
        `pool-${String.fromCharCode(97 + index)}`,
        name,
        `${nodes} nodes`,
        captured.userinfo ? 'userinfo received' : 'checking node notices'
      );
    } catch {
      throw new Error(
        `Home-network fetch or validation failed for ${name}. No profile was changed.`
      );
    }
  }
  return staged;
}

async function verify(profile: Profile) {
  assertMapping(profile);
  const health = await api<{
    profiles: {
      id: string;
      slots: {
        status: {
          state: string;
          nodes: number;
          remainingBytes: number | null;
          expiresAt: string | null;
        } | null;
      }[];
    }[];
    inspection: { lastCheckAt: string; nextAutoAt: string };
  }>('/desk/sub-status');
  const slots = health.profiles.find((item) => item.id === '001')?.slots ?? [];
  if (
    slots.length !== names.length ||
    slots.some((slot) => !slot.status?.nodes) ||
    !health.inspection.lastCheckAt ||
    !health.inspection.nextAutoAt
  ) {
    throw new Error(
      'Inspection or scheduling has not yet been verified for all ten slots.'
    );
  }
  const paths = [
    '/sub/profile/001',
    ...names.map(
      (_, index) => `/sub/provider/001/pool-${String.fromCharCode(97 + index)}`
    )
  ];
  for (const path of paths) {
    const response = await fetch(origin + path, {
      headers: { 'X-Wlab': profile.profileKey },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000)
    });
    console.log(path, 'HTTP', response.status);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Authenticated profile or provider request failed.');
    }
    if (path === paths[0]) {
      if (
        !(await response.text()).startsWith(
          '-----BEGIN AGE ENCRYPTED FILE-----'
        )
      )
        throw new Error('Expected a top-level Age encrypted profile.');
    } else {
      await response.body?.cancel();
    }
  }
  for (const [index, { status }] of slots.entries()) {
    console.log(
      names[index],
      status!.state,
      `${status!.nodes} nodes`,
      status!.remainingBytes === null
        ? 'quota missing upstream'
        : 'quota present',
      status!.expiresAt === null
        ? 'no finite expiry reported'
        : 'expiry present'
    );
  }
  console.log(
    'Last inspection:',
    health.inspection.lastCheckAt,
    'Next scheduled:',
    health.inspection.nextAutoAt
  );
}

try {
  const before = await api<Profile>(profilePath);
  assertProfile(before);
  if (phase === 'verify') {
    await verify(before);
  } else {
    const staged = await stageSnapshots(before);
    if (phase === 'migrate') {
      for (const entry of staged) {
        await api(
          `/desk/sub/${encodeURIComponent(entry.storedName)}`,
          'PUT',
          entry.data
        );
      }
      await api(`${profilePath}/migrate`, 'POST', {
        slots: staged.map(({ id, storedName }) => ({ id, storedName }))
      });
      const after = await api<Profile>(profilePath);
      assertProfile(after);
      if (
        before.profileKey !== after.profileKey ||
        before.agePublicKey !== after.agePublicKey
      )
        throw new Error('Existing gate values did not match.');
      await api('/desk/sub-status/refresh', 'POST');
      await verify(after);
    }
  }
} catch (error) {
  console.error(
    error instanceof Error && !(error instanceof TypeError)
      ? error.message
      : 'Network request failed.'
  );
  process.exitCode = 1;
}
