import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { contrastRatio } from 'ztd-charts';
import { CARD_BG } from '@/lib/chart-tokens';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import en from '@/lib/i18n/translations/en.json';
import AzHeatmap from './AzHeatmap';
import ChangeBars from './ChangeBars';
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

describe('ChangeBars', () => {
  const rows = [
    // Deliberately unsorted, so a chart that sorts would fail.
    { label: 'search', prior: 40, current: 5 },
    { label: 'checkout', prior: 10, current: 30 },
    { label: 'payments', prior: 0, current: 12 },
  ];
  const format = (v: number) => `${v} req`;
  const bars = (root: HTMLElement) => [...root.querySelectorAll('.ztd-mark')];

  it('draws the signed change of every row, in the given order', () => {
    const { container } = wrap(<ChangeBars rows={rows} format={format} />);
    const drawn = drawnText(container);
    expect(drawn.filter((s) => rows.some((r) => r.label === s))).toEqual(['search', 'checkout', 'payments']);
    expect(drawn).toEqual(expect.arrayContaining(['-35 req', '+20 req', '+12 req']));
  });

  it('scales to the change, so a small change of a large value is visible', () => {
    const big = [
      { label: 'large', prior: 457_000, current: 460_000 },
      { label: 'small', prior: 21_000, current: 20_000 },
    ];
    const { container } = wrap(<ChangeBars rows={big} format={format} />);
    expect(drawnText(container)).toEqual(expect.arrayContaining(['+3000 req', '-1000 req']));
    expect(drawnText(container)).not.toContain('400000 req');
  });

  it('shows the end of long names that start the same, and reports the full name', () => {
    const pods = ['telemetry-system/telemetry-node-lwpzb', 'telemetry-system/telemetry-node-b7f22', 'opencost/prometheus-server']
      .map((label, i) => ({ label, prior: 10, current: 20 + i }));
    const onSelect = vi.fn();
    const { container } = wrap(<ChangeBars rows={pods} format={format} onSelect={onSelect} />);
    const drawn = drawnText(container).join(' ');
    expect(drawn).toMatch(/…\S*node-lwpzb/);
    expect(drawn).toMatch(/…\S*node-b7f22/);
    expect(drawn).toContain('opencost/');
    fireEvent.click(bars(container)[1]);
    expect(onSelect).toHaveBeenCalledWith('telemetry-system/telemetry-node-b7f22');
  });

  it('has no axis texts: every bar carries its value, and rounded ticks would repeat', () => {
    const one = [{ label: 'a', prior: 0, current: 1 }, { label: 'b', prior: 1, current: 0 }];
    const { container } = wrap(<ChangeBars rows={one} format={(v) => String(Math.round(v))} />);
    expect(drawnText(container).sort()).toEqual(['+1', '-1', 'a', 'b']);
  });

  it('gives both values and the change in the tooltip', () => {
    const { container } = wrap(<ChangeBars rows={rows} format={format} />);
    fireEvent.keyDown(container.querySelector('.ztd-root')!, { key: 'ArrowRight' });
    const tip = screen.getByTestId('change-bars-tip').textContent!;
    for (const part of ['search', '40 req', '5 req', '-35 req']) expect(tip).toContain(part);
  });

  it('reports the selected label', () => {
    const onSelect = vi.fn();
    const { container } = wrap(<ChangeBars rows={rows} format={format} onSelect={onSelect} />);
    fireEvent.click(bars(container)[1]);
    expect(onSelect).toHaveBeenCalledWith('checkout');
  });

  it('renders an empty notice for no rows', () => {
    wrap(<ChangeBars rows={[]} format={format} />);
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
