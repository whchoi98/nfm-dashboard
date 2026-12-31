import { expect, it } from 'vitest';
import { translate } from '../i18n/translate';
import { signalValues } from './signal-text';
import type { AttentionSignal } from './attention';

const change = (changePct: number, lang: 'ko' | 'en' = 'ko') => signalValues((k, p) => translate(lang, k, p),
  { kind: 'spike', metric: 'DATA_TRANSFERRED', severity: 'warn', value: 1, baseline: 1, changePct } as AttentionSignal).change;

it('writes a change of up to ten times as a percentage and more as a factor', () => {
  expect(change(250)).toBe('직전 1시간 대비 +250%');
  expect(change(-80)).toBe('직전 1시간 대비 -80%');
  expect(change(51_413.3)).toBe('직전 1시간 대비 515배');
  expect(change(51_413.3, 'en')).toBe('515 times vs. the hour before');
});
