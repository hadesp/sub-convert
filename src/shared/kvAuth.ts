import type { Context } from 'hono';
import type { AppBindings, AppEnv } from '../bindings';
import { HTTPException } from 'hono/http-exception';
import { safeEqualString } from './adminKey';

const deskSession = {
  cookieName: 'site_session',
  path: '/desk',
  signingContext: 'sub-convert:kv-session:v1'
};
export const tvSession = {
  cookieName: 'tv_session',
  path: '/tv',
  signingContext: 'sub-convert:tv-session:v1'
};
const lifetime = 7 * 24 * 60 * 60;
const encoder = new TextEncoder();

export async function getMasterKey(env: AppEnv): Promise<string | undefined> {
  return (await env.SUB_KV?.get('sys:admin_key')) ?? env.ADMIN_KEY;
}

export function privateKvHeaders(c: Context<AppBindings>): void {
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
}

export function providedKey(c: Context<AppBindings>): string {
  return (
    c.req.query('v') ??
    c.req.query('key') ??
    c.req.header('X-Key') ??
    c.req.header('Authorization')?.replace(/^Bearer /, '') ??
    ''
  );
}

export function headerKey(headers: Headers): string {
  return (
    headers.get('X-Key') ??
    /^Bearer\s+(\S.*)$/i.exec(headers.get('Authorization') ?? '')?.[1] ??
    ''
  );
}

export function matchesKey(provided: string, expected?: string): boolean {
  return !!provided && !!expected && safeEqualString(provided, expected);
}

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function decode(value: string): Uint8Array {
  return Uint8Array.from(
    atob(value.replaceAll('-', '+').replaceAll('_', '/')),
    (char) => char.charCodeAt(0)
  );
}

async function signingKey(
  masterKey: string,
  signingContext: string
): Promise<CryptoKey> {
  const derived = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`${signingContext}\0${masterKey}`)
  );
  return crypto.subtle.importKey(
    'raw',
    derived,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function hasAdminSession(
  c: Context<AppBindings>,
  masterKey?: string,
  scope = deskSession
): Promise<boolean> {
  const master = masterKey ?? (await getMasterKey(c.env));
  if (!master) return false;
  const { cookieName, signingContext } = scope;
  const token = c.req
    .header('Cookie')
    ?.split(/;\s*/)
    .find((part) => part.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  if (!token || token.length > 1024) return false;
  try {
    const [version, payload, signature, extra] = token.split('.');
    if (version !== 'v1' || !payload || !signature || extra !== undefined)
      return false;
    const valid = await crypto.subtle.verify(
      'HMAC',
      await signingKey(master, signingContext),
      decode(signature),
      encoder.encode(`${version}.${payload}`)
    );
    if (!valid) return false;
    const session = JSON.parse(new TextDecoder().decode(decode(payload)));
    const now = Math.floor(Date.now() / 1000);
    return (
      Number.isInteger(session.iat) &&
      Number.isInteger(session.exp) &&
      session.exp > now &&
      session.iat <= now + 60 &&
      session.exp - session.iat === lifetime &&
      typeof session.nonce === 'string'
    );
  } catch {
    return false;
  }
}

export async function setAdminSession(
  c: Context<AppBindings>,
  master: string,
  scope = deskSession
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const payload = encode(
    encoder.encode(
      JSON.stringify({
        iat: now,
        exp: now + lifetime,
        nonce: crypto.randomUUID()
      })
    )
  );
  const signedValue = `v1.${payload}`;
  const key = await signingKey(master, scope.signingContext);
  const signature = encode(
    new Uint8Array(
      await crypto.subtle.sign('HMAC', key, encoder.encode(signedValue))
    )
  );
  c.header(
    'Set-Cookie',
    [
      `${scope.cookieName}=${signedValue}.${signature}`,
      `Max-Age=${lifetime}`,
      `Expires=${new Date((now + lifetime) * 1000).toUTCString()}`,
      'HttpOnly',
      'Secure',
      'SameSite=Strict',
      `Path=${scope.path}`
    ].join('; ')
  );
}

export function clearAdminSession(
  c: Context<AppBindings>,
  scope = deskSession
): void {
  c.header(
    'Set-Cookie',
    `${scope.cookieName}=; Max-Age=0; HttpOnly; Secure; SameSite=Strict; Path=${scope.path}`
  );
}

export function sameOrigin(c: Context<AppBindings>): void {
  const requestOrigin = new URL(c.req.url).origin;
  const origin = c.req.header('Origin');
  const referer = c.req.header('Referer');
  if (origin !== undefined) {
    if (origin === requestOrigin) return;
  } else if (referer !== undefined) {
    if (URL.canParse(referer) && new URL(referer).origin === requestOrigin)
      return;
  } else {
    const fetchSite = c.req.header('Sec-Fetch-Site');
    if (
      fetchSite === undefined ||
      fetchSite === 'same-origin' ||
      fetchSite === 'none'
    )
      return;
  }
  throw new HTTPException(403, { message: '不允许跨站管理请求。' });
}

export async function authorizeAdmin(
  c: Context<AppBindings>,
  scope = deskSession
) {
  privateKvHeaders(c);
  const masterKey = await getMasterKey(c.env);
  const kv = c.env.SUB_KV;
  if (!kv || !masterKey)
    throw new HTTPException(503, { message: 'KV 管理服务尚未配置。' });
  if (!matchesKey(providedKey(c), masterKey)) {
    if (!(await hasAdminSession(c, masterKey, scope)))
      throw new HTTPException(401, { message: '口令无效。' });
    sameOrigin(c);
  }
  return { kv, masterKey };
}

export function validatePassword(value: unknown, minimum = 1): string {
  if (
    typeof value !== 'string' ||
    value.length < minimum ||
    value.length > 128 ||
    /[\r\n\0]/.test(value)
  ) {
    throw new HTTPException(400, {
      message: `密码长度需为 ${minimum}～128 个字符，不能包含换行或空字符。`
    });
  }
  return value;
}

export function randomSubscriptionKey(): string {
  return encode(crypto.getRandomValues(new Uint8Array(24)));
}
