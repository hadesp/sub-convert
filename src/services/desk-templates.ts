import type { ClashType } from '../types';
import { HTTPException } from 'hono/http-exception';
import { enforceMrsRules } from '../core/restore/mrs-output';
import { validateClashRules, validateRule } from '../shared/rule-validation';
import { sourceUrl } from '../shared/sourceUrl';

export const customIniKey = 'sys:custom_ini';
export const customRulesKey = 'sys:custom_rules';
export interface HostedTemplate {
  enabled: boolean;
  ini: string;
}

export async function readHostedTemplate(
  kv?: KVNamespace
): Promise<HostedTemplate> {
  return (
    (await kv?.get<HostedTemplate>(customIniKey, 'json')) ?? {
      enabled: false,
      ini: ''
    }
  );
}

export function parsePatch(input: unknown): string[] {
  if (
    !Array.isArray(input) ||
    input.length > 200 ||
    input.some(
      (rule) =>
        typeof rule !== 'string' ||
        rule.length > 1024 ||
        /[\r\n\0]/.test(rule) ||
        /AGE-SECRET-KEY-1/i.test(rule) ||
        !/^[A-Z][A-Z0-9-]+,.+/i.test(rule.trim())
    )
  ) {
    throw new HTTPException(400, {
      message: '规则补丁最多 200 行，每行需为合法的分流规则。'
    });
  }
  return input.map((rule) => {
    const value = rule.trim();
    validateRule(value);
    return value;
  });
}

export function compileLocalIni(ini: string): ClashType {
  const fail = () =>
    new HTTPException(400, {
      message: 'INI 模板无效，请检查策略组和 ruleset。'
    });
  if (
    !ini.trim() ||
    new TextEncoder().encode(ini).length > 256 * 1024 ||
        /AGE-SECRET-KEY-1/i.test(ini)
  )
    throw fail();
  const groups: ClashType['proxy-groups'] = [];
  const providers: Record<string, unknown> = {};
  const rules: string[] = [];
  let final: string | undefined;
  const ruleIds = new Map<string, string>();
  const names = new Set<string>();
  for (const line of ini.split(/\r?\n/).map((line) => line.trim())) {
    if (line.startsWith('custom_proxy_group=')) {
      const [name, type, ...items] = line
        .slice('custom_proxy_group='.length)
        .split('\u0060');
      if (
        !name ||
        names.has(name) ||
        !['select', 'url-test', 'fallback', 'load-balance', 'relay'].includes(
          type
        )
      )
        throw fail();
      names.add(name);
      const proxies = items
        .filter((item) => item.startsWith('[]'))
        .map((item) => item.slice(2));
      const filter = items.find(
        (item) => item && !item.startsWith('[]') && !/^https?:\/\//i.test(item)
      );
      const urlIndex = items.findIndex((item) => /^https?:\/\//i.test(item));
      const interval = Number(items[urlIndex + 1]?.split(',')[0]) || 300;
      groups.push({
        name,
        type,
        proxies: proxies.length ? proxies : ['COMPATIBLE'],
        ...(filter ? { filter } : {}),
        ...(urlIndex >= 0
          ? { url: sourceUrl(items[urlIndex]).href, interval }
          : {})
      });
    } else if (line.startsWith('ruleset=')) {
      const body = line.slice('ruleset='.length);
      const comma = body.indexOf(',');
      if (comma < 1) throw fail();
      const target = body.slice(0, comma).trim();
      const value = body.slice(comma + 1).trim();
      if (value.startsWith('[]')) {
        const fields = value.slice(2).split(',');
        if (fields[0] === 'FINAL' || fields[0] === 'MATCH')
          final = `MATCH,${target}`;
        else {
          fields.splice(
            fields.at(-1) === 'no-resolve' ? fields.length - 1 : fields.length,
            0,
            target
          );
          rules.push(fields.join(','));
        }
      } else {
        const source = value.replace(
          /^(?:clash-domain|clash-ipcidr|clash-classic|surge|quanx):/i,
          ''
        );
        const intervalSuffix = /,(\d+)$/.exec(source);
        const withoutInterval = intervalSuffix
          ? source.slice(0, intervalSuffix.index)
          : source;
        const mrs = URL.parse(withoutInterval)
          ?.pathname.toLowerCase()
          .endsWith('.mrs');
        const url = sourceUrl(withoutInterval).href;
        let id = ruleIds.get(url);
        if (!id) {
          id = `ini-rule-${ruleIds.size + 1}`;
          ruleIds.set(url, id);
          const path = new URL(url).pathname.toLowerCase();
          providers[id] = {
            type: 'http',
            behavior:
              /^clash-ipcidr:/i.test(value) || (mrs && /\/geoip\//.test(path))
                ? 'ipcidr'
                : /^clash-domain:/i.test(value) || mrs
                  ? 'domain'
                  : 'classical',
            format: mrs ? 'mrs' : /\.ya?ml$/.test(path) ? 'yaml' : 'text',
            url,
            interval: intervalSuffix ? Number(intervalSuffix[1]) : 86400,
            path: `./ruleset/${id}${mrs ? '.mrs' : /\.ya?ml$/.test(path) ? '.yaml' : '.list'}`
          };
        }
        rules.push(`RULE-SET,${id},${target}`);
      }
    }
  }
  if (!groups.length || !final) throw fail();
  const config = {
    proxies: [],
    'proxy-groups': groups,
    rules: [...rules, final],
    ...(ruleIds.size ? { 'rule-providers': providers } : {})
  } as ClashType;
  enforceMrsRules(config);
  validateClashRules(config);
  return config;
}
