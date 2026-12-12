import type { AppBindings } from '../bindings';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { UrlController } from '../controllers/url.controller';
import { cachedPrivateOutput } from '../core/confuse/public-cache';
import { auditSuccess } from '../services/desk-audit';
import { keyMatches, readConvertAuth } from '../services/desk-security';
import { customRulesKey, readHostedTemplate } from '../services/desk-templates';
import { profileProvider, profileSources } from '../services/profile-providers';
import { limitAnonymousConversion } from '../services/request-limits';
import {
  isProfileId,
  profileOption,
  readProfileWithKey
} from '../services/subscription-profiles';
import { UrlService } from '../services/url.service';
import { matchesKey, privateKvHeaders } from '../shared/kvAuth';
import { emptySite404 } from '../shared/notFound';

export const subRoute = new Hono<AppBindings>();

subRoute.get('/sub', async (c) => {
  const config = await readConvertAuth(c.env.SUB_KV);
  const dedicated = config.enabled && config.headerAuthEnabled;
  if (
    dedicated &&
    !keyMatches(c.req.raw.headers, config.authHeaderName, config.profileKey)
  )
    return emptySite404(c);
  if (!dedicated) await limitAnonymousConversion(c);
  privateKvHeaders(c);
  let request = c.req.raw;
  if (dedicated && /^user-agent$/i.test(config.authHeaderName)) {
    const headers = new Headers(request.headers);
    headers.delete('User-Agent');
    request = new Request(request, { headers });
  }
  const recipient =
    config.enabled && config.ageEnabled ? config.agePublicKey : undefined;
  const produce = () =>
    new UrlController(new UrlService(c.get('repo'))).toSub(
      c,
      request,
      undefined,
      {
        allowColdWrite: dedicated,
        recipient
      }
    );
  const url = new URL(request.url);
  const result =
    recipient && url.searchParams.get('refresh') !== '1'
      ? await cachedPrivateOutput(
          url.origin,
          JSON.stringify([
            'online',
            url.search,
            recipient,
            request.headers.get('User-Agent')
          ]),
          produce
        )
      : await produce();
  if (result.status === 200 && dedicated) auditSuccess(c, '/sub');
  return result;
});

subRoute.get('/sub/profile/:id', async (c) => {
  privateKvHeaders(c);
  const id = c.req.param('id');
  const kv = c.env.SUB_KV;
  const deny = () => new HTTPException(403, { message: '口令无效。' });
  if (!isProfileId(id) || !kv) throw deny();
  const [profile, expected] = await readProfileWithKey(kv, id);
  if (!profile?.enabled || !expected) throw deny();
  const headers = c.req.raw.headers;
  const query =
    c.req.query('key') ??
    (profile.allowQueryAuth === undefined ? c.req.query('token') : undefined);
  const queryAllowed =
    profile.allowQueryAuth ?? profile.headerAuthOnly === false;
  const authorized =
    (profile.headerAuthEnabled !== false &&
        keyMatches(headers, profile.authHeaderName ?? 'X-Key', expected)) ||
        (profile.uaAuthEnabled &&
            matchesKey(headers.get('User-Agent') ?? '', profile.uaSecret)) ||
            (queryAllowed && matchesKey(query ?? '', expected));
  if (!authorized) throw deny();

  const origin = new URL(c.req.url).origin;
  const [sources, template, patch] = await Promise.all([
    profileSources(profile, expected, origin),
    readHostedTemplate(kv),
    kv.get<string[]>(customRulesKey, 'json')
  ]);
  if (!sources.length)
    throw new HTTPException(422, { message: '此档案没有启用的订阅。' });
  const url = new URL('/sub', origin);
  url.search = new URLSearchParams(profile.options).toString();
  for (const [key, value] of Object.entries(c.req.query())) {
    const option = profileOption(key, value);
    if (option !== undefined || (key === 'refresh' && value === '1'))
      url.searchParams.set(key, option ?? value);
  }
  const controller = new UrlController(new UrlService(c.get('repo')));
  const recipient =
    profile.ageMode === 'top' || profile.ageMode === 'both'
      ? profile.agePublicKey
      : undefined;
  const produce = () =>
    controller.toSub(c, new Request(url, c.req.raw), sources, {
      allowColdWrite: true,
      localIni: template.enabled ? template.ini : undefined,
      rules: patch ?? undefined,
      recipient
    });
  const result =
    recipient && url.searchParams.get('refresh') !== '1'
      ? await cachedPrivateOutput(
          origin,
          JSON.stringify([
            'profile',
            profile,
            expected,
            template,
            patch,
            url.search
          ]),
          produce
        )
      : await produce();
  if (result.status === 200) auditSuccess(c, `/sub/profile/${id}`);
  return result;
});

subRoute.get('/sub/provider/:id/:slot', async (c) => {
  const { id, slot } = c.req.param();
  const kv = c.env.SUB_KV;
  if (!kv || !isProfileId(id) || !isProfileId(slot)) return emptySite404(c);
  const [profile, key] = await readProfileWithKey(kv, id);
  if (!profile?.enabled || !key) return emptySite404(c);
  const response = await profileProvider(kv, profile, key, slot, c.req.raw);
  if (!response) return emptySite404(c);
  // Only the internal synthetic key can access the edge cache; downstream requests revalidate.
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(response.body, { headers, status: response.status });
});

subRoute.get('/version', async (c) => {
  const config = await readConvertAuth(c.env.SUB_KV);
  if (
    config.enabled &&
    config.headerAuthEnabled &&
    !keyMatches(c.req.raw.headers, config.authHeaderName, config.profileKey)
  )
    return emptySite404(c);
  if (config.enabled) privateKvHeaders(c);
  const service = new UrlService(c.get('repo'));
  return new UrlController(service).getVersion(c);
});
