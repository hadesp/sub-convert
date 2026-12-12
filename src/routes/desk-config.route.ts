import type { Context } from 'hono';
import type { AppBindings } from '../bindings';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { DEFAULT_CONFIG } from '../config';
import { downloadSubscription } from '../core/parser/subscription';
import { normalizePolicyNames } from '../core/restore/group-layout';
import { auditKey, readAudit } from '../services/desk-audit';
import { createBackup, restoreBackup } from '../services/desk-backup';
import {
  convertAuthKey,
  parseConvertAuth,
  readConvertAuth
} from '../services/desk-security';
import {
  compileLocalIni,
  customIniKey,
  customRulesKey,
  parsePatch,
  readHostedTemplate
} from '../services/desk-templates';
import { readSubscriptionBody } from '../services/hosted-subscriptions';
import { authorizeAdmin } from '../shared/kvAuth';
import { validateRule } from '../shared/rule-validation';

export const deskConfigRoute = new Hono<AppBindings>();
async function json(c: Context<AppBindings>) {
  try {
    const content = await readSubscriptionBody(c.req.raw.body);
    if (content.length > 300 * 1024)
      throw new HTTPException(413, { message: '设置内容过大。' });
    const value: unknown = JSON.parse(content);
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HTTPException) throw error;
  }
  throw new HTTPException(400, { message: '设置内容有误。' });
}

deskConfigRoute.get('/convert-auth', async (c) => {
  const { kv } = await authorizeAdmin(c);
  return c.json(await readConvertAuth(kv));
});
deskConfigRoute.put('/convert-auth', async (c) => {
  const { kv, masterKey } = await authorizeAdmin(c);
  const config = parseConvertAuth(
    await json(c),
    await readConvertAuth(kv),
    masterKey,
    c.env.ADMIN_KEY
  );
  await kv.put(convertAuthKey, JSON.stringify(config));
  return c.json(config);
});
deskConfigRoute.get('/custom-rules', async (c) => {
  const { kv } = await authorizeAdmin(c);
  return c.json({
    rules: (await kv.get<string[]>(customRulesKey, 'json')) ?? []
  });
});
deskConfigRoute.put('/custom-rules', async (c) => {
  const { kv } = await authorizeAdmin(c);
  const rules = parsePatch((await json(c)).rules);
  const hosted = await readHostedTemplate(kv);
  let ini = hosted.ini;
  if (!hosted.enabled) {
    try {
      ini = await downloadSubscription(DEFAULT_CONFIG.REMOTE_CONFIG);
    } catch {
      throw new HTTPException(503, {
        message: '暂时无法读取当前模板校验策略组，请稍后重试。'
      });
    }
  }
  const config = compileLocalIni(ini);
  normalizePolicyNames(config);
  const normalized = {
    proxies: [],
    'proxy-groups': [],
    rules: [...rules]
  } as ReturnType<typeof compileLocalIni>;
  normalizePolicyNames(normalized);
  const targets = new Set([
    'DIRECT',
    'REJECT',
    'REJECT-DROP',
    'PASS',
    'COMPATIBLE',
    'GLOBAL',
    '⚖️ 负载均衡',
    '🔯 故障转移',
    '⚖️ 低倍均衡',
    '🛟 灾备节点',
    ...config['proxy-groups'].map((group) => group.name)
  ]);
  for (const rule of normalized.rules) validateRule(rule, targets);
  await kv.put(customRulesKey, JSON.stringify(normalized.rules));
  return c.json({ rules: normalized.rules });
});
deskConfigRoute.get('/custom-ini', async (c) => {
  const { kv } = await authorizeAdmin(c);
  return c.json(await readHostedTemplate(kv));
});
deskConfigRoute.put('/custom-ini', async (c) => {
  const { kv } = await authorizeAdmin(c);
  const { enabled, ini } = await json(c);
  if (typeof enabled !== 'boolean' || typeof ini !== 'string')
    throw new HTTPException(400, { message: 'INI 模板设置有误。' });
  if (enabled || ini) compileLocalIni(ini);
  await kv.put(customIniKey, JSON.stringify({ enabled, ini }));
  return c.json({ enabled, ini });
});
deskConfigRoute.post('/custom-ini/sync', async (c) => {
  const { kv } = await authorizeAdmin(c);
  const ini = await downloadSubscription(
    DEFAULT_CONFIG.REMOTE_CONFIG,
    undefined,
    'no-store'
  );
  compileLocalIni(ini);
  const { enabled } = await readHostedTemplate(kv);
  await kv.put(customIniKey, JSON.stringify({ enabled, ini }));
  return c.json({ enabled, ini });
});
deskConfigRoute.delete('/custom-ini', async (c) => {
  const { kv } = await authorizeAdmin(c);
  await kv.delete(customIniKey);
  return c.json({ enabled: false, ini: '' });
});
deskConfigRoute.get('/audit-logs', async (c) => {
  const { kv } = await authorizeAdmin(c);
  return c.json({ logs: await readAudit(kv) });
});
deskConfigRoute.delete('/audit-logs', async (c) => {
  const { kv } = await authorizeAdmin(c);
  await kv.delete(auditKey);
  return c.json({ logs: [] });
});
deskConfigRoute.get('/backup', async (c) => {
  const { kv } = await authorizeAdmin(c);
  return c.body(await createBackup(kv), 200, {
    'Content-Type': 'application/json; charset=UTF-8',
    'Content-Disposition': 'attachment; filename="site-blog-hub-backup.json"'
  });
});
deskConfigRoute.post('/restore', async (c) => {
  const { kv, masterKey } = await authorizeAdmin(c);
  return c.json(
    await restoreBackup(
      kv,
      await readSubscriptionBody(c.req.raw.body),
      masterKey,
      c.env.ADMIN_KEY
    )
  );
});
