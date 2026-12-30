import { describe, expect, it } from 'vitest';
import { answerStyle } from './ai-style';

describe('answerStyle', () => {
  it('names the joining characters an answer must not use and keeps identifiers as they are', () => {
    for (const lang of ['ko', 'en'] as const) {
      const rules = answerStyle(lang);
      expect(rules).toMatch(/middle dots?/i);
      expect(rules).toMatch(/em dash/i);
      expect(rules).toMatch(/arrows?/i);
      expect(rules).toMatch(/emoji/i);
      expect(rules).toMatch(/identifiers/i);
    }
  });

  it('adds the Korean rules for a Korean answer only', () => {
    expect(answerStyle('ko')).toContain('합니다');
    expect(answerStyle('en')).not.toMatch(/[가-힣]/);
  });
});
