import { describe, expect, it } from 'vitest';
import { diagnoseNode } from '../../../src/core/restore/client/clash';

describe('diagnostic slot identities', () => {
  it.each([
    [1, 'A'],
    [2, 'B'],
    [3, 'C'],
    [4, 'D'],
    [5, 'E'],
    [11, 'K'],
    [26, 'Z'],
    [27, 'AA'],
    [32, 'AF']
  ])(
    'keeps slot %i classification identical across legacy, sanitized and prefixed names',
    (number, code) => {
      const expected = diagnoseNode(`[订阅 ${number}] 🇭🇰 香港 IPLC`).matched;
      expect(diagnoseNode(`🇭🇰 香港 · ${code}01 | IPLC`).matched).toEqual(
        expected
      );
      expect(diagnoseNode(`[${code}] 🇭🇰 香港 IPLC`).matched).toEqual(expected);
    }
  );
  it('does not change Gemini policy or provider roles when recognizing an E-prefixed node', () => {
    const result = diagnoseNode('🇭🇰 香港 · E01 | IPLC');
    expect(result.matched).toContain('💎 高质量节点');
    expect(result.excluded).toContain('🇭🇰 AI香港');
  });
});
