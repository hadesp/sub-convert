import { HTTPException } from 'hono/http-exception';
import { dump, JSON_SCHEMA, load } from 'js-yaml';
import { templateDigest } from '../core/confuse/public-cache';

type NodeConfig = Record<string, unknown>;
const notice =
  /剩余流量|流量剩余|距离下次重置|套餐到期|到期时间|过期|官网|网址|备用地址|防失联|公告|教程|客服|电报|群组|频道|客户端|返利|\bt\.me\/|\btg@|https?:\/\//i;
const regions = [
  ['🇭🇰', '香港', /🇭🇰|香港|hong[ -]?kong|\bHKG?\b/i],
  ['🇹🇼', '台湾', /🇹🇼|台湾|臺灣|台北|taiwan|\b(TW|TPE)\b/i],
  ['🇯🇵', '日本', /🇯🇵|日本|东京|大阪|japan|tokyo|\b(JP|NRT|KIX)\b/i],
  ['🇸🇬', '新加坡', /🇸🇬|新加坡|狮城|singapore|\b(SG|SIN)\b/i],
  ['🇺🇸', '美国', /🇺🇸|美国|洛杉矶|硅谷|united states|\b(US|USA|SJC|LAX)\b/i],
  ['🇰🇷', '韩国', /🇰🇷|韩国|首尔|korea|\bKR\b/i],
  ['🇬🇧', '英国', /🇬🇧|英国|伦敦|united kingdom|\b(UK|GB)\b/i],
  ['🇨🇦', '加拿大', /🇨🇦|加拿大|canada|\bCA\b/i],
  ['🇩🇪', '德国', /🇩🇪|德国|germany|\bDE\b/i],
  ['🇫🇷', '法国', /🇫🇷|法国|france|\bFR\b/i],
  ['🇦🇺', '澳大利亚', /🇦🇺|澳大利亚|澳洲|australia|\bAU\b/i],
  ['🇳🇱', '荷兰', /🇳🇱|荷兰|netherlands|\bNL\b/i],
  ['🇲🇾', '马来西亚', /🇲🇾|马来西亚|malaysia|\bMY\b/i],
  ['🇮🇳', '印度', /🇮🇳|印度(?!尼西亚)|\bindia\b/i],
  ['🇮🇩', '印度尼西亚', /🇮🇩|印度尼西亚|印尼|indonesia/i],
  ['🇹🇭', '泰国', /🇹🇭|泰国|thailand/i],
  ['🇻🇳', '越南', /🇻🇳|越南|vietnam/i],
  ['🇵🇭', '菲律宾', /🇵🇭|菲律宾|philippines/i],
  ['🇷🇺', '俄罗斯', /🇷🇺|俄罗斯|russia/i],
  ['🇲🇴', '澳门', /🇲🇴|澳门|澳門|macao|macau/i],
  ['🇨🇭', '瑞士', /🇨🇭|瑞士|switzerland/i]
] as const;
const tags = [
  ['家宽', /家宽|家庭宽带|\bresidential\b/i],
  ['住宅', /住宅/],
  ['商宽', /商宽/],
  ['IEPL', /\b(?:IEPL|IPEL|IPEE)\b/i],
  ['IPLC', /\bIPLC\b/i],
  ['ISP', /\bISP\b/i],
  ['内网专线', /内网专线/],
  ['专线', /(?<!内网)专线/],
  ['下载专用', /下载/],
  ['大流量', /大流量/],
  ['省流', /省流/],
  ['特惠', /特惠/],
  ['福利', /福利/],
  ['低倍率', /低倍率|低倍/],
  ['高倍率', /高倍率|高倍/]
] as const;

export function slotLetters(number: number): string {
  let code = '';
  for (; number > 0; number = Math.floor((number - 1) / 26))
    code = String.fromCharCode(65 + ((number - 1) % 26)) + code;
  return code;
}

function decode64(value: string) {
  const cleaned = value
    .trim()
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .replace(/\s/g, '');
  return new TextDecoder().decode(
    Uint8Array.from(atob(cleaned), (char) => char.charCodeAt(0))
  );
}

function parseShareLink(link: string): NodeConfig | undefined {
  try {
    const colon = link.indexOf(':');
    let type = link.slice(0, colon).toLowerCase();
    if (type === 'vmess') {
      const v = JSON.parse(decode64(link.slice(colon + 3)));
      return {
        name: v.ps,
        type,
        server: v.add,
        port: +v.port,
        uuid: v.id,
        alterId: +(v.aid ?? 0),
        cipher: v.scy ?? 'auto',
        ...(v.tls === 'tls' ? { tls: true, servername: v.sni || v.host } : {}),
        ...(v.net && v.net !== 'tcp' ? { network: v.net } : {}),
        ...(v.net === 'ws'
          ? {
              'ws-opts': {
                path: v.path,
                ...(v.host ? { headers: { Host: v.host } } : {})
              }
            }
          : {}),
        ...(v.net === 'grpc'
          ? { 'grpc-opts': { 'grpc-service-name': v.path } }
          : {})
      };
    }
    if (type === 'ssr') {
      const [base, query] = decode64(link.slice(colon + 3)).split('/?');
      const [server, port, protocol, cipher, obfs, password] = base.split(':');
      const q = new URLSearchParams(query);
      return {
        name: q.get('remarks') ? decode64(q.get('remarks')!) : server,
        type,
        server,
        port: +port,
        protocol,
        cipher,
        obfs,
        password: decode64(password),
        ...(q.get('obfsparam')
          ? { 'obfs-param': decode64(q.get('obfsparam')!) }
          : {}),
        ...(q.get('protoparam')
          ? { 'protocol-param': decode64(q.get('protoparam')!) }
          : {})
      };
    }
    if (type === 'ss' && !link.split('#')[0].includes('@')) {
      const [payload, fragment] = link.slice(5).split('#');
      link = `ss://${decode64(payload)}${fragment ? `#${fragment}` : ''}`;
    }
    if (
      ![
        'ss',
        'vless',
        'trojan',
        'anytls',
        'hy2',
        'hysteria2',
        'tuic',
        'hysteria'
      ].includes(type)
    )
      return;
    const url = new URL(link);
    const q = url.searchParams;
    type = type === 'hy2' ? 'hysteria2' : type;
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const node: NodeConfig = {
      name: decodeURIComponent(url.hash.slice(1)) || url.hostname,
      type,
      server: url.hostname.replace(/^\[|\]$/g, ''),
      port: Number(url.port) || 443
    };
    if (type === 'ss') {
      const auth = password ? [user, password] : decode64(user).split(/:(.*)/s);
      if (!auth[0] || !auth[1]) return;
      node.cipher = auth[0];
      node.password = auth[1];
      const [plugin, ...options] = (q.get('plugin') ?? '').split(';');
      if (plugin) {
        node.plugin = plugin;
        node['plugin-opts'] = Object.fromEntries(
          options
            .filter(Boolean)
            .map((option) =>
              option.includes('=')
                ? option.split(/=(.*)/s).slice(0, 2)
                : [option, true]
            )
        );
      }
    } else if (type === 'vless' || type === 'tuic') {
      if (!user) return;
      node.uuid = user;
      if (type === 'tuic') node.password = password;
    } else {
      node[type === 'hysteria' ? 'auth-str' : 'password'] =
        q.get('auth') ?? (password ? `${user}:${password}` : user);
      if (!node[type === 'hysteria' ? 'auth-str' : 'password']) return;
    }
    const names = {
      sni: type === 'vless' ? 'servername' : 'sni',
      flow: 'flow',
      fp: 'client-fingerprint',
      pinSHA256: 'fingerprint',
      'obfs-password': 'obfs-password',
      obfs: 'obfs',
      'congestion-control': 'congestion-controller',
      'udp-relay-mode': 'udp-relay-mode',
      upmbps: 'up',
      downmbps: 'down',
      mport: 'ports',
      hopInterval: 'hop-interval'
    };
    for (const [key, property] of Object.entries(names))
      if (q.has(key)) node[property] = q.get(key);
    if (q.has('alpn')) node.alpn = q.get('alpn')!.split(',');
    if (q.get('insecure') === '1' || q.get('allowInsecure') === '1')
      node['skip-cert-verify'] = true;
    if (['tls', 'reality'].includes(q.get('security') ?? '')) node.tls = true;
    const network = q.get('type');
    if (network && network !== 'tcp') node.network = network;
    if (network === 'ws')
      node['ws-opts'] = {
        path: q.get('path') ?? '/',
        ...(q.has('host') ? { headers: { Host: q.get('host') } } : {}),
        ...(q.has('ed')
          ? {
              'max-early-data': +q.get('ed')!,
              'early-data-header-name': q.get('eh') ?? 'Sec-WebSocket-Protocol'
            }
          : {})
      };
    if (network === 'grpc')
      node['grpc-opts'] = { 'grpc-service-name': q.get('serviceName') ?? '' };
    if (q.get('security') === 'reality')
      node['reality-opts'] = {
        'public-key': q.get('pbk'),
        'short-id': q.get('sid') ?? ''
      };
    return node;
  } catch {
    return undefined;
  }
}

function validNode(value: unknown): value is NodeConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const node = value as NodeConfig;
  return (
    typeof node.name === 'string' &&
    !!node.name.trim() &&
    typeof node.server === 'string' &&
    !!node.server.trim() &&
    typeof node.type === 'string' &&
    !!node.type &&
    Number.isInteger(Number(node.port)) &&
    Number(node.port) > 0 &&
    Number(node.port) <= 65535
  );
}

const usableNode = (node: NodeConfig) =>
  !notice.test(node.name as string) &&
  !/^(?:127\.0\.0\.1|0\.0\.0\.0|localhost\.?|example\.\S+)$/i.test(
    node.server as string
  );

export function usableProviderNodeCount(nodes: NodeConfig[]) {
  return nodes.filter(usableNode).length;
}

export function providerNodes(raw: string): NodeConfig[] {
  let text = raw.trim().replace(/^\uFEFF/, '');
  let parsed: unknown;
  if (
    /^(?:\{|proxies:|[^\n]*\n[\s\S]*\n[ \t]*proxies:)/.test(text) ||
    /(?:^|\n)\s*proxies\s*:/.test(text)
  ) {
    try {
      parsed = load(text, { schema: JSON_SCHEMA });
    } catch {
      /* Validation below. */
    }
    const nodes = (parsed as { proxies?: unknown[] } | undefined)?.proxies;
    return Array.isArray(nodes) ? nodes.filter(validNode) : [];
  }
  if (!text.includes('://') && /^[\w+/=\s-]+$/.test(text)) {
    try {
      text = decode64(text);
    } catch {
      return [];
    }
  }
  return text
    .split(/\r?\n/)
    .map((line) => parseShareLink(line.trim()))
    .filter(validNode);
}

export function sanitizeProviderNodes(
  raw: string,
  slotCode: string,
  sanitize = true
): string {
  const proxies: NodeConfig[] = [];
  const names = new Set<string>();
  for (const node of providerNodes(raw)) {
    const sourceName = node.name as string;
    if (sanitize && !usableNode(node)) continue;
    let name = sourceName
      .replace(/\[\s*订阅\s*\d[^\]]*\]|订阅\s*\d+/g, '')
      .trim();
    if (sanitize) {
      const region = regions.find(([, , pattern]) => pattern.test(sourceName));
      const fields: string[] = tags
        .filter(([, pattern]) => pattern.test(sourceName))
        .map(([label]) => label);
      const multiplier =
        /(?<![\w.])[x×]\s*(\d+(?:\.\d+)?|\.\d+)(?![\d.])|(?<![\w.])(\d+(?:\.\d+)?|\.\d+)\s*[x×](?![\w.])/i.exec(
          sourceName
        );
      if (multiplier) fields.push(`x${multiplier[1] ?? multiplier[2]}`);
      name = `${region ? `${region[0]} ${region[1]}` : '🌐 其他'} · ${slotCode}${String(
        proxies.length + 1
      ).padStart(2, '0')}${fields.length ? ` | ${fields.join(' | ')}` : ''}`;
    }
    const base = name || 'Node';
    name = base;
    for (let suffix = 2; names.has(name); suffix++)
      name = `${base} · ${suffix}`;
    names.add(name);
    proxies.push({ ...node, name });
  }
  if (!proxies.length)
    throw new HTTPException(422, { message: '没有可用节点。' });
  return dump({ proxies }, { indent: 2, lineWidth: 200, noRefs: true });
}

export async function normalizedNodeHash(body: string): Promise<string> {
  function stable(value: any): any {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, stable(value[key])])
      );
    return value;
  }
  // Array order and all node options are significant; YAML formatting and refresh metadata are not.
  return templateDigest(
    JSON.stringify(stable(providerNodes(body).filter(usableNode)))
  );
}
