// app/src/lib/chart-tokens.test.ts
import { it, expect } from 'vitest';
import { CARD_BG, CATEGORY_COLORS, CATEGORY_ORDER, LINK_COLORS, MAP_COLORS, SERIES_COLORS, STATUS } from './chart-tokens';
import type { DestCategory } from './types';

it('every DestCategory has a color', () => {
  const cats: DestCategory[] = ['INTRA_AZ','INTER_AZ','INTER_VPC','UNCLASSIFIED','AMAZON_S3','AMAZON_DYNAMODB','INTER_REGION',
    'INTERNET','TRANSIT_GATEWAY','LOCAL_ZONE','AWS_SERVICE'];
  for (const c of cats) expect(CATEGORY_COLORS[c]).toMatch(/^#[0-9A-Fa-f]{6}$/);
  expect(CATEGORY_ORDER).toHaveLength(11);
  // Fixed per-category colors must be distinct so legends stay unambiguous.
  expect(new Set(Object.values(CATEGORY_COLORS)).size).toBe(11);
});
it('status + 8 series colors', () => {
  expect(STATUS.ok).toMatch(/^#/); expect(STATUS.warn).toMatch(/^#/); expect(STATUS.danger).toMatch(/^#/);
  expect(SERIES_COLORS.length).toBeGreaterThanOrEqual(8);
});
it('the line colors of warning and critical stand out on every ground of the map', () => {
  const luminance = (hex: string) => [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a: string, b: string) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
  };
  for (const theme of ['light', 'dark'] as const) {
    const { map, box, card } = MAP_COLORS[theme];
    for (const ground of [CARD_BG[theme], map, box, card]) {
      expect(contrast(LINK_COLORS[theme].warn, ground)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(LINK_COLORS[theme].danger, ground)).toBeGreaterThanOrEqual(4.5);
    }
    // A healthy line is quiet, and still visible.
    expect(contrast(LINK_COLORS[theme].ok, CARD_BG[theme])).toBeGreaterThanOrEqual(2.5);
  }
});
