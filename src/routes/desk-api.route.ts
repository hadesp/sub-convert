import type { Context } from 'hono';
import type { AppBindings } from '../bindings';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { DEFAULT_CONFIG } from '../config';
import { readGroupFilters } from '../core/confuse';
import { publicCacheKey, readPublicCache } from '../core/confuse/public-cache';
import { diagnoseNode } from '../core/restore/client/clash';
import {
  readStoredSubscription,
  saveHostedSubscription,
  subscriptionName
} from '../services/hosted-subscriptions';
import { migrateProfileSlots } from '../services/profile-providers';
import {
  readAlertConfig,
  saveAlertConfig,
  sendAlertEmail
} from '../services/subscription-alerts';
import { saveLibraryItem } from '../services/subscription-library';
import {
  deleteProfile,
  independentKey,
  listProfiles,
  readProfile,
  readProfileKey,
  resetProfileKey,
  saveProfile
} from '../services/subscription-profiles';
import {
  readStatusDashboard,
  runSubscriptionChecks,
  saveInspection
} from '../services/subscription-status';
import {
  authorizeAdmin,
  getMasterKey,
  randomSubscriptionKey
} from '../shared/kvAuth';

export const deskApiRoute = new Hono<AppBindings>();
const limitedBody = bodyLimit({
  maxSize: 640 * 1024,
  onError: () => {
    throw new HTTPException(413, { message: '请求内容过大。' });
  }
});

async function readBody(
  c: Context<AppBindings>
): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: '请求需为 JSON 对象。' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HTTPException(400, { message: '请求需为 JSON 对象。' });
  }
  return body as Record<string, unknown>;
}

for (const path of [
  '/profiles/*',
  '/sub-status/*',
  '/alerts/*',
  '/test-rules'
]) {
  deskApiRoute.use(path, async (c, next) => {
    await authorizeAdmin(c);
    await next();
  });
}

deskApiRoute.get('/profiles', async (c) => {
  const kv = c.env.SUB_KV!;
  const profiles = await listProfiles(kv);
  return c.json({
    profiles: await Promise.all(
      profiles.map(async (profile) => ({
        ...profile,
        profileKey: await readProfileKey(kv, profile.id)
      }))
    )
  });
});

deskApiRoute.get('/profiles/:id', async (c) => {
  const kv = c.env.SUB_KV!;
  const id = c.req.param('id');
  const profile = await readProfile(kv, id);
  if (!profile) throw new HTTPException(404, { message: '订阅档案不存在。' });
  return c.json({ ...profile, profileKey: await readProfileKey(kv, id) });
});

deskApiRoute.post('/profiles', limitedBody, async (c) =>
  c.json(
    await saveProfile(
      c.env.SUB_KV!,
      await readBody(c),
      undefined,
      await getMasterKey(c.env),
      c.env.ADMIN_KEY
    ),
    201
  )
);

deskApiRoute.put('/profiles/:id', limitedBody, async (c) =>
  c.json(
    await saveProfile(
      c.env.SUB_KV!,
      await readBody(c),
      c.req.param('id'),
      await getMasterKey(c.env),
      c.env.ADMIN_KEY
    )
  )
);

deskApiRoute.delete('/profiles/:id', async (c) => {
  await deleteProfile(c.env.SUB_KV!, c.req.param('id'));
  return c.json({ deleted: true });
});

deskApiRoute.post('/profiles/:id/reset-key', async (c) =>
  c.json({
    profileKey: await resetProfileKey(c.env.SUB_KV!, c.req.param('id'))
  })
);

deskApiRoute.post('/profiles/:id/migrate', limitedBody, async (c) =>
  c.json(
    await migrateProfileSlots(
      c.env.SUB_KV!,
      c.req.param('id'),
      (await readBody(c)).slots
    )
  )
);

deskApiRoute.post('/profiles/capture', limitedBody, async (c) => {
  const { storedName, url } = await readBody(c);
  const name = subscriptionName(
    typeof storedName === 'string' ? storedName.trim() : undefined
  );
  if (
    url !== undefined &&
    (typeof url !== 'string' || !url.trim() || url.length > 16_384)
  ) {
    throw new HTTPException(400, { message: '请提供有效的单次抓取链接。' });
  }
  const kv = c.env.SUB_KV!;
  const previous = await readStoredSubscription(kv, name);
  const masterKey = await getMasterKey(c.env);
  const oldKey = previous.metadata?.subKey;
  const key = independentKey(oldKey, masterKey, c.env.ADMIN_KEY)
    ? oldKey
    : randomSubscriptionKey();
  if (typeof url === 'string') {
    const saved = await saveLibraryItem(kv, name, {
      mode: 'remote',
      url,
      subKey: key,
      fetchNow: true
    });
    return c.json({
      storedName: name,
      nodes: saved.nodes,
      updatedAt: saved.updatedAt
    });
  }
  if (previous.value === null)
    throw new HTTPException(404, { message: '请先抓取或上传此固化订阅。' });
  const saved =
    key === oldKey && previous.metadata
      ? previous.metadata
      : await saveHostedSubscription(
          kv,
          name,
          previous.value,
          previous.metadata?.userinfo,
          key
        );
  return c.json({
    storedName: name,
    nodes: saved.nodes,
    updatedAt: saved.updatedAt
  });
});

deskApiRoute.get('/sub-status', async (c) =>
  c.json(await readStatusDashboard(c.env.SUB_KV!))
);

deskApiRoute.post('/sub-status/refresh', async (c) => {
  const profileId = c.req.query('profileId');
  const slotId = c.req.query('slotId');
  if (
    (slotId && !profileId) ||
    (profileId && !(await readProfile(c.env.SUB_KV!, profileId)))
  ) {
    throw new HTTPException(404, { message: '订阅档案不存在。' });
  }
  const { live, run } = await runSubscriptionChecks(c.env, {
    profileId,
    slotId
  });
  return c.json(
    await readStatusDashboard(c.env.SUB_KV!, live, { manual: run })
  );
});

deskApiRoute.put('/sub-status/schedule', limitedBody, async (c) =>
  c.json(await saveInspection(c.env.SUB_KV!, await readBody(c)))
);

deskApiRoute.get('/alerts', async (c) =>
  c.json(await readAlertConfig(c.env.SUB_KV!))
);

deskApiRoute.put('/alerts', limitedBody, async (c) =>
  c.json(await saveAlertConfig(c.env.SUB_KV!, await readBody(c)))
);

deskApiRoute.post('/alerts/test', async (c) => {
  const config = await readAlertConfig(c.env.SUB_KV!);
  try {
    await sendAlertEmail(c.env, config, '订阅巡检测试邮件', [
      '订阅巡检的邮件提醒已连通。'
    ]);
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(502, {
      message: '邮件发送失败，请检查 Cloudflare 发件域名和收件地址。'
    });
  }
  return c.json({ sent: true });
});

deskApiRoute.post('/test-rules', limitedBody, async (c) => {
  const { nodes } = await readBody(c);
  if (
    !Array.isArray(nodes) ||
    nodes.length > 200 ||
    !nodes.every((name) => typeof name === 'string' && name.length <= 512)
  ) {
    throw new HTTPException(400, {
      message: '最多测试 200 个节点名，每行最长 512 个字符。'
    });
  }
  const key = await publicCacheKey(
    new URL(c.req.url).origin,
    'template',
    DEFAULT_CONFIG.REMOTE_CONFIG
  );
  const ini = await readPublicCache(key);
  const filters = ini ? readGroupFilters(ini) : undefined;
  return c.json({
    rules: ini ? 'template' : 'builtin',
    results: nodes
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => diagnoseNode(name, filters))
  });
});
