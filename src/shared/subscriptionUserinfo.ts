/** Infer only the quota/expiry explicitly advertised by subscription information nodes. */
export function userinfoFromNodeNames(names: string[]): string | undefined {
  let quota: { remaining: number; total: number } | undefined;
  let expiry: number | undefined;
  for (const name of names) {
    if (!quota) {
      const match = name.match(
        /(?:剩余|剩餘)(?:流量)?\s*(?:[:：]\s*)?(\d+(?:\.\d+)?)\s*(?:([KMGTPE]?i?B|字节|字節)\s*)?[/／]\s*(\d+(?:\.\d+)?)\s*([KMGTPE]?i?B\b|字节|字節)/i
      );
      if (match) {
        const remaining = byteSize(match[1], match[2] || match[4]);
        const total = byteSize(match[3], match[4]);
        if (
          remaining !== undefined &&
          total !== undefined &&
          remaining <= total
        )
          quota = { remaining, total };
      }
    }
    if (expiry === undefined) {
      const match = name.match(
        /(?:到期(?:时间|時間|日期)?|有效期(?:至|到)?)\s*(?:[:：]\s*)?(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?/i
      );
      if (match) expiry = expiryTimestamp(match);
    }
  }
  const fields: string[] = [];
  if (quota)
    fields.push(
      'upload=0',
      `download=${quota.total - quota.remaining}`,
      `total=${quota.total}`
    );
  if (expiry !== undefined) fields.push(`expire=${expiry}`);
  return fields.length ? fields.join('; ') : undefined;
}

export function parseUserinfo(userinfo?: string) {
  const values: Record<string, number> = {};
  for (const match of (userinfo ?? '').matchAll(
    /(?:^|[;,])\s*(upload|download|total|expire)\s*=\s*(\d+)\s*(?=[;,]|$)/gi
  )) {
    const value = Number(match[2]);
    if (Number.isSafeInteger(value) && value >= 0)
      values[match[1].toLowerCase()] = value;
  }
  return values;
}

export function remainingFromNodeNames(names: string[]) {
  for (const name of names) {
    const match =
      /(?:剩余(?:流量)?|剩餘(?:流量)?|流量剩余)\s*(?:[:：]\s*)?(\d+(?:\.\d+)?)\s*([KMGTPE]?i?B\b|字节|字節)/i.exec(
        name
      );
    if (match) return byteSize(match[1], match[2]);
  }
  return undefined;
}

export function summarizeUserinfo(
  userinfo?: string,
  fallbackRemaining?: number,
  now = Date.now()
) {
  const values = parseUserinfo(userinfo);
  const usedBytes =
    values.upload === undefined && values.download === undefined
      ? null
      : (values.upload ?? 0) + (values.download ?? 0);
  const remainingBytes =
    values.total === undefined || usedBytes === null
      ? (fallbackRemaining ?? null)
      : Math.max(0, values.total - usedBytes);
  const remainingPercent =
    values.total > 0 && remainingBytes !== null
      ? Math.min(100, (remainingBytes / values.total) * 100)
      : null;
  const expire =
    values.expire && values.expire <= 8_640_000_000_000 ? values.expire : null;
  const remainingDays =
    expire === null ? null : Math.ceil((expire * 1000 - now) / 86_400_000);
  return {
    usedBytes,
    remainingBytes,
    remainingPercent,
    totalBytes: values.total ?? null,
    expire,
    remainingDays,
    expiresAt: expire === null ? null : new Date(expire * 1000).toISOString()
  };
}

function byteSize(value: string, unit: string): number | undefined {
  const normalized = unit.toUpperCase();
  const exponent = normalized.startsWith('字')
    ? 0
    : 'BKMGTPE'.indexOf(normalized[0]);
  // Airport information nodes conventionally display GB/GiB using 1024-based units.
  const bytes = Math.round(Number(value) * 1024 ** exponent);
  return exponent >= 0 && Number.isSafeInteger(bytes) && bytes >= 0
    ? bytes
    : undefined;
}

function expiryTimestamp(match: RegExpMatchArray): number | undefined {
  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map((value) => Number(value || 0));
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(utc);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  )
    return undefined;
  // Unqualified Chinese subscription dates use Asia/Shanghai, regardless of Worker/local machine timezone.
  const zone = match[7];
  let offsetMinutes = 8 * 60;
  if (zone?.toUpperCase() === 'Z') offsetMinutes = 0;
  else if (zone) {
    const parts = zone.match(/^([+-])(\d{2}):?(\d{2})$/)!;
    if (Number(parts[2]) > 23 || Number(parts[3]) > 59) return undefined;
    offsetMinutes =
      (Number(parts[2]) * 60 + Number(parts[3])) * (parts[1] === '+' ? 1 : -1);
  }
  const timestamp = (utc - offsetMinutes * 60_000) / 1000;
  return Number.isSafeInteger(timestamp) && timestamp > 0
    ? timestamp
    : undefined;
}
