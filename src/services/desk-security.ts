import { HTTPException } from 'hono/http-exception';
import { ageRecipient } from '../shared/age';
import { matchesKey, randomSubscriptionKey } from '../shared/kvAuth';

export const convertAuthKey = 'sys:convert_auth';
export const defaultConvertAuth = {
  enabled: false,
  headerAuthEnabled: false,
  authHeaderName: 'X-Key',
  profileKey: '',
  ageEnabled: false,
  agePublicKey: ''
};
export type ConvertAuth = typeof defaultConvertAuth;
export const isBool = (value: unknown): value is boolean =>
  typeof value === 'boolean';
export const invalidSettings = (message = '设置格式无效。') =>
  new HTTPException(400, { message });

export function authHeaderName(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[!#$%&'*+.^\w`|~-]{1,64}$/.test(value) ||
    /^(?:x-age-public-key|cookie|set-cookie|host|content-length)$/i.test(value)
  ) {
    throw invalidSettings('请选择可用于鉴权的 HTTP 请求头名称。');
  }
  return value;
}
export function isIndependentKey(
  key: unknown,
  master?: string,
  fallback?: string
): key is string {
  return (
    typeof key === 'string' &&
    /^[\x21-\x7E]{1,128}$/.test(key) &&
    !/AGE-SECRET-KEY-1/i.test(key) &&
    !matchesKey(key, master) &&
    !matchesKey(key, fallback)
  );
}
export function optionalRecipient(value: unknown, required: boolean): string {
  return required || value ? ageRecipient(value) : '';
}
export function keyMatches(
  headers: Headers,
  name: string,
  expected?: string
): boolean {
  const direct = headers.get(name) ?? '';
  if (matchesKey(direct, expected)) return true;
  const bearer = /^(?:x-key|authorization)$/i.test(name)
    ? /^Bearer\s+(\S.*)$/i.exec(headers.get('Authorization') ?? '')?.[1]
    : undefined;
  return !!bearer && matchesKey(bearer, expected);
}
export async function readConvertAuth(kv?: KVNamespace): Promise<ConvertAuth> {
  return {
    ...defaultConvertAuth,
    ...(await kv?.get<ConvertAuth>(convertAuthKey, 'json'))
  };
}
export function parseConvertAuth(
  input: Record<string, unknown>,
  existing = defaultConvertAuth,
  master?: string,
  fallback?: string
): ConvertAuth {
  const {
    enabled = false,
    headerAuthEnabled = false,
    ageEnabled = false
  } = input;
  if (!isBool(enabled) || !isBool(headerAuthEnabled) || !isBool(ageEnabled))
    throw invalidSettings();
  const profileKey =
    input.profileKey ||
    existing.profileKey ||
    (headerAuthEnabled ? randomSubscriptionKey() : '');
  if (
    (profileKey || headerAuthEnabled) &&
    !isIndependentKey(profileKey, master, fallback)
  )
    throw invalidSettings('请输入独立的访问密钥。');
  return {
    enabled,
    headerAuthEnabled,
    ageEnabled,
    authHeaderName: authHeaderName(input.authHeaderName ?? 'X-Key'),
    profileKey: String(profileKey),
    agePublicKey: optionalRecipient(input.agePublicKey, ageEnabled)
  };
}
