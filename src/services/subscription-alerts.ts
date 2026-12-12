import type { AppEnv } from '../bindings';
import { HTTPException } from 'hono/http-exception';
import { sourceUrl } from '../shared/sourceUrl';

const key = 'sys:alert_config';
const defaultConfig = {
  enabled: false,
  senderEmail: 'alert@52052009.xyz',
  recipientEmail: 'a12340478@126.com',
  webhookUrl: '',
  remainingPercent: 10,
  expiryDays: 7
};
export type AlertConfig = typeof defaultConfig;

export async function readAlertConfig(kv: KVNamespace) {
  return { ...defaultConfig, ...(await kv.get<AlertConfig>(key, 'json')) };
}

export function validateAlertConfig(
  input: Record<string, unknown>
): AlertConfig {
  const {
    enabled,
    senderEmail,
    recipientEmail,
    webhookUrl,
    remainingPercent,
    expiryDays
  } = input;
  const email = /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
  if (
    typeof enabled !== 'boolean' ||
    typeof senderEmail !== 'string' ||
    !email.test(senderEmail) ||
    !senderEmail.toLowerCase().endsWith('@52052009.xyz') ||
    typeof recipientEmail !== 'string' ||
    !email.test(recipientEmail) ||
    typeof webhookUrl !== 'string' ||
    webhookUrl.length > 8192 ||
    typeof remainingPercent !== 'number' ||
    !Number.isFinite(remainingPercent) ||
    remainingPercent < 0 ||
    remainingPercent > 100 ||
    typeof expiryDays !== 'number' ||
    !Number.isFinite(expiryDays) ||
    expiryDays < 0 ||
    expiryDays > 365
  ) {
    throw new HTTPException(400, {
      message: '检查邮件地址与阈值。发件人需使用 @52052009.xyz。'
    });
  }
  return {
    enabled,
    senderEmail,
    recipientEmail,
    remainingPercent,
    expiryDays,
    webhookUrl: webhookUrl.trim() ? sourceUrl(webhookUrl.trim()).href : ''
  };
}

export async function saveAlertConfig(
  kv: KVNamespace,
  input: Record<string, unknown>
) {
  const config = validateAlertConfig(input);
  await kv.put(key, JSON.stringify(config));
  return config;
}

export interface AlertMessage {
  from: { email: string; name: string };
  to: string;
  subject: string;
  text: string;
  html: string;
}

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\'': '&#39;'
};

export async function sendAlertEmail(
  env: AppEnv,
  config: AlertConfig,
  subject: string,
  lines: string[]
) {
  if (!env.EMAIL)
    throw new HTTPException(503, { message: '邮件发送绑定尚未配置。' });
  await env.EMAIL.send({
    from: { email: config.senderEmail, name: 'Sub Monitor' },
    to: config.recipientEmail,
    subject,
    text: lines.join('\n'),
    html: `<ul>${lines.map((line) => `<li>${line.replace(/[&<>"']/g, (char) => entities[char])}</li>`).join('')}</ul>`
  });
}

export async function sendAlertWebhook(url: string, lines: string[]) {
  const response = await fetch(sourceUrl(url), {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: ['订阅巡检告警', ...lines].join('\n') })
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error('Webhook delivery failed');
}
