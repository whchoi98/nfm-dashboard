import { describe, expect, it } from 'vitest';
import { fitText, textWidth } from './fit-text';

describe('fitText', () => {
  it('leaves a name that fits', () => {
    expect(fitText('shop/cart', 200)).toBe('shop/cart');
  });

  it('shortens in the middle, because names differ at both ends', () => {
    const cut = fitText('production-payments/settlement-worker-v2', 170);
    expect(cut).toMatch(/^production.*….*worker-v2$/);
    expect(textWidth(cut, 12)).toBeLessThanOrEqual(170);
  });

  it('counts Korean letters as wide ones', () => {
    expect(textWidth('가나', 12)).toBeGreaterThan(textWidth('ab', 12) * 1.4);
    expect(textWidth(fitText('인터넷 및 분류되지 않은 대상', 80), 12)).toBeLessThanOrEqual(80);
  });

  it('writes nothing where not even a few letters fit', () => {
    expect(fitText('shop/cart', 20)).toBe('');
    expect(fitText('ab', 20)).toBe('ab');
  });
});
