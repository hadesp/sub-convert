import type { ClashType } from '../types';
import { HTTPException } from 'hono/http-exception';
import { mihomoRegex } from './mihomo-regex';

const types = new Set(
  'DOMAIN DOMAIN-SUFFIX DOMAIN-KEYWORD DOMAIN-WILDCARD DOMAIN-REGEX GEOSITE IP-CIDR IP-CIDR6 IP-SUFFIX IP-ASN GEOIP SRC-GEOIP SRC-IP-ASN SRC-IP-CIDR SRC-IP-SUFFIX DST-PORT SRC-PORT IN-PORT IN-TYPE IN-USER IN-NAME REMATCH-NAME PROCESS-PATH PROCESS-PATH-WILDCARD PROCESS-PATH-REGEX PROCESS-NAME PROCESS-NAME-WILDCARD PROCESS-NAME-REGEX UID NETWORK DSCP RULE-SET SUB-RULE'.split(
    ' '
  )
);
const invalid = () =>
  new HTTPException(400, { message: '分流规则的类型、参数或目标策略组无效。' });
function fields(rule: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rule.length; i++) {
    if (rule[i] === '(') depth++;
    if (rule[i] === ')' && --depth < 0) throw invalid();
    if (rule[i] === ',' && depth === 0) {
      result.push(rule.slice(start, i));
      start = i + 1;
    }
  }
  if (depth !== 0) throw invalid();
  result.push(rule.slice(start));
  return result;
}
export function validateRule(
  rule: string,
  targets?: ReadonlySet<string>,
  providers?: ReadonlySet<string>
) {
  const parts = fields(rule);
  const type = parts[0].toUpperCase();
  let end = parts.length;
  while (end > 1 && ['no-resolve', 'src'].includes(parts[end - 1])) end--;
  const target = parts[end - 1];
  if (type === 'MATCH' || type === 'FINAL') {
    if (end !== 2 || parts.length !== 2) throw invalid();
  } else if (['AND', 'OR', 'NOT'].includes(type)) {
    if (end !== 3 || !parts[1].startsWith('(') || !parts[1].endsWith(')'))
      throw invalid();
    const operands = fields(parts[1].slice(1, -1));
    if (!operands.length || (type === 'NOT' && operands.length !== 1))
      throw invalid();
    for (const operand of operands) {
      if (!operand.startsWith('(') || !operand.endsWith(')')) throw invalid();
      validateRule(`${operand.slice(1, -1)},DIRECT`);
    }
  } else {
    if (!types.has(type) || end !== 3 || !parts[1]) throw invalid();
    if (type === 'RULE-SET' && providers && !providers.has(parts[1]))
      throw invalid();
    if (type.endsWith('-REGEX')) {
      try {
        mihomoRegex(parts[1]);
      } catch {
        throw invalid();
      }
    }
    if (
      ['DST-PORT', 'SRC-PORT', 'IN-PORT'].includes(type) &&
      !/^\d+(?:-\d+)?(?:\/\d+(?:-\d+)?)*$/.test(parts[1])
    )
      throw invalid();
  }
  if (!target || (targets && !targets.has(target))) throw invalid();
}
export function validateClashRules(config: ClashType) {
  const targets = new Set([
    'DIRECT',
    'REJECT',
    'REJECT-DROP',
    'PASS',
    'COMPATIBLE',
    'GLOBAL',
    ...config['proxy-groups'].map((group) => group.name),
    ...(config.proxies ?? []).map((proxy) => proxy.name)
  ]);
  const providers = new Set(Object.keys(config['rule-providers'] ?? {}));
  for (const rule of config.rules ?? []) validateRule(rule, targets, providers);
  for (const group of config['proxy-groups'])
    if (
      (group.proxies ?? []).some(
        (name) => !targets.has(name) || name === group.name
      )
    )
      throw invalid();
}
