import rewritePattern from 'regexpu-core';

const compiled = new Map<string, RegExp>();

/** Evaluate scoped Mihomo flags on Node 22 without altering the emitted filter. */
export function mihomoRegex(pattern: string, flags = ''): RegExp {
  const key = `${flags}\0${pattern}`;
  const cached = compiled.get(key);
  if (cached) return cached;
  const leading = /^\(\?([ims]+)\)/.exec(pattern);
  if (leading) {
    flags = [...new Set(flags + leading[1])].join('');
    pattern = pattern.slice(leading[0].length);
  }
  let emittedFlags = flags;
  const rewritten = rewritePattern(pattern, flags, {
    modifiers: 'transform',
    onNewFlags(value) {
      emittedFlags = value;
    }
  });
  const regex = new RegExp(rewritten, emittedFlags);
  if (compiled.size >= 256) compiled.delete(compiled.keys().next().value!);
  compiled.set(key, regex);
  return regex;
}
