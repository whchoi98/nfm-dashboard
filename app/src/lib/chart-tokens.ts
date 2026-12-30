// Chart color tokens (mirrors tailwind.config.ts — keep in sync).
// CVD separation (ΔE≥32) was validated for the original 8 tokens; the expanded
// hues are not all ≥32 apart, so dual-encoding (legends, direct value labels or
// tooltips, tables/side panels) is the mandated relief. The pastel palette also
// sits below the 3:1 light-mode contrast bar, and some charts cycle SERIES_COLORS.
import type { DestCategory } from './types';

export type { DestCategory } from './types';

export const TOKENS = {
  ink: '#1C1C1C',
  surface: '#F7F9FB',
  accentBlue: '#E3F5FF',
  accentLav: '#E5ECF6',
  accentMint: '#BAEDBD',
  chartBlue: '#A8C5DA',
  chartViolet: '#95A4FC',
  chartSky: '#B1E3FF',
  chartAmber: '#FFE5B4',
  chartRose: '#FFD6E0',
  chartTeal: '#A1E3CB',
  chartGrey: '#C9D0DA',
  // WI-only "unmonitored" categories (INTERNET/TRANSIT_GATEWAY/LOCAL_ZONE/AWS_SERVICE) —
  // same pastel register, hues picked away from the original 7 (coral vs amber/rose,
  // lilac vs violet/grey, sand vs amber, aqua vs mint/sky). Dual-encoding still applies.
  chartCoral: '#FFBFA0',
  chartLilac: '#D9C2F0',
  chartSand: '#E3CE8F',
  chartAqua: '#7AD1CD',
} as const;

/** Fixed categorical series order for multi-series charts. */
export const SERIES_COLORS = [
  TOKENS.chartViolet,
  TOKENS.chartBlue,
  TOKENS.accentMint,
  TOKENS.chartSky,
  TOKENS.chartAmber,
  TOKENS.chartRose,
  TOKENS.chartTeal,
  TOKENS.chartGrey,
] as const;

/** Fixed color per destination category — identical on every page. */
export const CATEGORY_COLORS: Record<DestCategory, string> = {
  INTRA_AZ: TOKENS.chartViolet,
  INTER_AZ: TOKENS.chartBlue,
  INTER_VPC: TOKENS.accentMint,
  UNCLASSIFIED: TOKENS.chartGrey,
  AMAZON_S3: TOKENS.chartAmber,
  AMAZON_DYNAMODB: TOKENS.chartSky,
  INTER_REGION: TOKENS.chartRose,
  INTERNET: TOKENS.chartCoral,
  TRANSIT_GATEWAY: TOKENS.chartLilac,
  LOCAL_ZONE: TOKENS.chartSand,
  AWS_SERVICE: TOKENS.chartAqua,
};

export const CATEGORY_ORDER: DestCategory[] = [
  'INTRA_AZ',
  'INTER_AZ',
  'INTER_VPC',
  'UNCLASSIFIED',
  'AMAZON_S3',
  'AMAZON_DYNAMODB',
  'INTER_REGION',
  // WI-only categories, in the console's grouping order.
  'INTERNET',
  'TRANSIT_GATEWAY',
  'LOCAL_ZONE',
  'AWS_SERVICE',
];

/** Status colors (pastel) — always dual-encoded with an icon or text label, never color alone. */
export const STATUS = {
  ok: TOKENS.accentMint,
  warn: TOKENS.chartAmber,
  danger: '#FFB4B4', // no matching TOKENS hue — status-only pastel red, defined here
} as const;

/**
 * UI chrome (hairline borders, hover/zebra washes, focus ring) — mirrors the
 * `--ui-*` CSS variables in app/globals.css (keep in sync). For TSX/SVG
 * consumers that cannot read CSS variables (inline SVG strokes, reactflow
 * edge styles); DOM components should prefer the globals.css utilities
 * (.ui-hairline / .ui-table-dense / .ui-empty / .ui-skeleton).
 */
export const CHROME = {
  light: {
    border: 'rgba(28, 28, 28, 0.08)',
    borderSoft: 'rgba(28, 28, 28, 0.05)',
    zebra: 'rgba(28, 28, 28, 0.02)',
    hover: 'rgba(28, 28, 28, 0.045)',
  },
  dark: {
    border: 'rgba(255, 255, 255, 0.1)',
    borderSoft: 'rgba(255, 255, 255, 0.06)',
    zebra: 'rgba(255, 255, 255, 0.02)',
    hover: 'rgba(255, 255, 255, 0.06)',
  },
  focus: TOKENS.chartViolet,
} as const;

/** The card background charts sit on: `bg-surface`, and `dark:bg-white/5` composited over `ink`. */
export const CARD_BG = { light: TOKENS.surface, dark: '#272727' } as const;

/**
 * ztd-charts minimal theme tokens replaced for CARD_BG. The stock `neutral` grays are below 3:1
 * on it, so they are darkened (light) or lightened (dark) just past that bar.
 */
export const ZTD_OVERRIDES: Record<'light' | 'dark', { panel: string; neutral: string; dim: string }> = {
  light: { panel: CARD_BG.light, neutral: '#86909E', dim: '#87919E' },
  dark: { panel: CARD_BG.dark, neutral: '#6A727D', dim: '#6B7480' },
};

/** Axis and scale labels of every chart: the muted text role (`.text-axis` in HTML) at 11px, the smallest text there is. */
export const AXIS_TEXT = { fill: 'var(--ui-text-muted)', fontSize: 11 } as const;

/**
 * Lines of the namespace map on CARD_BG. STATUS is too pale for a line (below 2:1 on white), so
 * warning and critical have colors of their own, at least 4.5:1; a healthy line stays grey.
 */
export const LINK_COLORS: Record<'light' | 'dark', Record<'ok' | 'warn' | 'danger', string>> = {
  light: { ok: '#8A929E', warn: '#8A5A00', danger: '#C0262D' },
  dark: { ok: '#7A828E', warn: '#F2C14E', danger: '#FF7B7B' },
};

/**
 * Grounds of the namespace map: the map, a namespace box on it and a card in the box. Opaque,
 * because lines run behind the cards.
 */
export const MAP_COLORS: Record<'light' | 'dark', { map: string; box: string; card: string; border: string }> = {
  light: { map: '#FFFFFF', box: CARD_BG.light, card: '#FFFFFF', border: '#E1E4E8' },
  dark: { map: TOKENS.ink, box: CARD_BG.dark, card: '#333333', border: '#454545' },
};
