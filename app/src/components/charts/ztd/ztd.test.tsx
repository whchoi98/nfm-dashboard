import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { contrastRatio } from 'ztd-charts';
import { CARD_BG } from '@/lib/chart-tokens';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import en from '@/lib/i18n/translations/en.json';
import AzHeatmap from './AzHeatmap';
import ChangeDumbbell from './ChangeDumbbell';
import { ztdTheme } from './theme';
import ZtdProvider from './ZtdProvider';
import ZtdSparkline from './ZtdSparkline';

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.cookie = 'nfm-lang=; max-age=0';
});

const wrap = (ui: React.ReactElement) =>
  render(
    <LanguageProvider initialLang="en">
      <ZtdProvider>{ui}</ZtdProvider>
    </LanguageProvider>,
  );

/** Text drawn in the chart itself, not the screen reader description or table. */
const drawnText = (root: HTMLElement) => [...root.querySelectorAll('svg text')].map((n) => n.textContent);

describe.each(['light', 'dark'] as const)('ztdTheme(%s)', (mode) => {
  const th = ztdTheme(mode);

  it('draws text in the page font', () => {
    expect(th.fontFamily).toBe('var(--font-sans)');
  });

  it('uses the card background of the app', () => {
    expect(th.panel).toBe(CARD_BG[mode]);
  });

  it.each(['neutral', 'dim', 'accent'] as const)('draws %s shapes at 3:1 or more on the card', (token) => {
    expect(contrastRatio(th[token], CARD_BG[mode])).toBeGreaterThanOrEqual(3);
  });

  it('draws muted text at 4.5:1 or more on the card', () => {
    expect(contrastRatio(th.muted, CARD_BG[mode])).toBeGreaterThanOrEqual(4.5);
  });
});

describe('ZtdProvider', () => {
  it('passes the app theme and language to the charts', () => {
    const { container } = wrap(<span />);
    const root = container.querySelector('[data-ztd-theme]')!;
    expect(root.getAttribute('data-ztd-theme')).toBe('minimal-light');
    expect(root.getAttribute('lang')).toBe('en-US');
  });
});

describe('ZtdSparkline', () => {
  it('renders an svg', () => {
    const { container } = wrap(<ZtdSparkline values={[1, 3, 2]} />);
    expect(container.querySelector('svg')).toBeTruthy();
  });

  it.each([{ values: [] }, { values: [5] }])('renders nothing for fewer than 2 values ($values)', ({ values }) => {
    const { container } = wrap(<ZtdSparkline values={values} />);
    expect(container.querySelector('[data-ztd-theme]')!.childElementCount).toBe(0);
  });

  it('is decoration: hidden from assistive technology and out of the tab order', () => {
    const { container } = wrap(<ZtdSparkline values={[1, 3, 2]} />);
    const box = container.querySelector('[data-ztd-theme]')!.firstElementChild!;
    expect(box.getAttribute('aria-hidden')).toBe('true');
    expect(box.hasAttribute('inert')).toBe(true);
  });

  it('draws the line in the given color', () => {
    const { container } = wrap(<ZtdSparkline values={[1, 3, 2]} color="#FFB4B4" />);
    const root = container.querySelector<HTMLElement>('.ztd-root')!;
    expect(root.style.getPropertyValue('--ztd-accent')).toBe('#FFB4B4');
  });
});

describe('ChangeDumbbell', () => {
  const rows = [
    // Deliberately unsorted by either value, so a chart that sorts would fail.
    { label: 'search', prior: 40, current: 5 },
    { label: 'checkout', prior: 10, current: 30 },
    { label: 'payments', prior: 0, current: 12 },
  ];
  const format = (v: number) => `${v} req`;

  it('renders every label in the given order, including a row whose prior is 0', () => {
    const { container } = wrap(<ChangeDumbbell rows={rows} format={format} />);
    const labels = drawnText(container).filter((s) => rows.some((r) => r.label === s));
    expect(labels).toEqual(['search', 'checkout', 'payments']);
    expect(drawnText(container)).toContain('12 req');
  });

  it('reports the selected label', () => {
    const onSelect = vi.fn();
    const { container } = wrap(<ChangeDumbbell rows={rows} format={format} onSelect={onSelect} />);
    fireEvent.click(container.querySelectorAll('.ztd-mark')[1]);
    expect(onSelect).toHaveBeenCalledWith('checkout');
  });

  it('renders an empty notice for no rows', () => {
    wrap(<ChangeDumbbell rows={[]} format={format} />);
    expect(screen.getByText(en['chart.empty'])).toBeTruthy();
  });
});

describe('AzHeatmap', () => {
  const cells = [
    { a: 'apne2-az1', b: 'apne2-az1', bytes: 2000 },
    { a: 'apne2-az1', b: 'apne2-az2', bytes: 3_000_000 },
  ];

  it('renders an empty notice for no cells', () => {
    const { container } = wrap(<AzHeatmap cells={[]} />);
    expect(screen.getByText(en['chart.empty'])).toBeTruthy();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('labels both zones and formats the values as bytes', () => {
    const { container } = wrap(<AzHeatmap cells={cells} />);
    expect(drawnText(container)).toContain('apne2-az1');
    expect(drawnText(container)).toContain('apne2-az2');
    expect(container.querySelector('table')!.textContent).toContain('3 MB');
  });

  it('names the two zones in the tooltip without a middle dot', () => {
    const { container } = wrap(<AzHeatmap cells={cells} />);
    fireEvent.keyDown(container.querySelector('.ztd-root')!, { key: 'ArrowRight' });
    expect(screen.getByTestId('az-heatmap-tip').textContent).toBe('apne2-az1, apne2-az12 KB');
  });

  it('reports a click on a cell', () => {
    const onSelect = vi.fn();
    const { container } = wrap(<AzHeatmap cells={cells} onSelect={onSelect} />);
    fireEvent.click(container.querySelector('.ztd-mark')!);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

it('only components/charts/ztd imports ztd-charts', () => {
  const src = path.resolve(__dirname, '../../..');
  const own = path.join('components', 'charts', 'ztd') + path.sep;
  const importers = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => /(from|import\()\s*['"]ztd-charts/.test(readFileSync(path.join(src, file), 'utf8')));
  expect(importers.filter((file) => file.startsWith(own)).length).toBeGreaterThan(0);
  expect(importers.filter((file) => !file.startsWith(own))).toEqual([]);
});
