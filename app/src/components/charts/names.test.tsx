// Names in charts that place their own labels: they never lie on each other and never leave their
// box. recharts needs a size, which jsdom does not give, so ResponsiveContainer has a fixed one.
import { cloneElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { textWidth } from '@/lib/fit-text';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';

const WIDTH = 640;
vi.mock('recharts', async (original) => ({
  ...(await original<typeof import('recharts')>()),
  ResponsiveContainer: ({ height, children }: { height: number; children: ReactElement<{ width: number; height: number }> }) => (
    <div data-testid="box" data-height={height}>{cloneElement(children, { width: WIDTH, height })}</div>
  ),
}));

import Pareto from './Pareto';
import Sankey, { type SankeyInput } from './Sankey';
import Treemap from './Treemap';

afterEach(cleanup);
const wrap = (ui: ReactElement) => render(<LanguageProvider>{ui}</LanguageProvider>);
const LONG = 'production-payments-namespace/settlement-worker-with-a-long-name-v';

describe('Sankey names', () => {
  /** One source to `n` targets: one large flow and many small ones. */
  const star = (n: number): SankeyInput => ({
    nodes: [{ name: 'shop/gateway' }, ...Array.from({ length: n }, (_, i) => ({ name: `${LONG}${i}` }))],
    links: Array.from({ length: n }, (_, i) => ({ source: 0, target: i + 1, value: i === 0 ? 1e9 : 1 })),
  });

  it('gives every name its own line, however many there are', () => {
    wrap(<Sankey data={star(30)} height={320} />);
    const names = [...screen.getByTestId('chart-sankey').querySelectorAll('text')].filter((n) => n.textContent !== 'shop/gateway');
    expect(names).toHaveLength(30);
    const ys = names.map((n) => Number(n.getAttribute('y'))).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(13);
    expect(Math.max(...ys)).toBeLessThanOrEqual(Number(screen.getByTestId('box').dataset.height));
  });

  it('keeps the asked height for a few names', () => {
    wrap(<Sankey data={star(5)} height={320} />);
    expect(screen.getByTestId('box').dataset.height).toBe('320');
  });

  it('shortens the names of two neighboring columns so that they do not meet', () => {
    wrap(<Sankey data={{ nodes: [{ name: `${LONG}a` }, { name: `${LONG}b` }], links: [{ source: 0, target: 1, value: 5 }] }} />);
    const [a, b] = screen.getByTestId('chart-sankey').querySelectorAll('text');
    const end = Number(a.getAttribute('x')) + textWidth(a.textContent!, 12);
    const start = Number(b.getAttribute('x')) - textWidth(b.textContent!, 12);
    expect(a.textContent).toContain('…');
    expect(end).toBeLessThanOrEqual(start);
    // The whole name is still there for the pointer and for screen readers.
    expect(screen.getByTestId('chart-sankey').querySelector('rect title')!.textContent).toContain(`${LONG}a`);
  });
});

describe('Treemap names', () => {
  it('shortens a name to its field and leaves it out where nothing fits', () => {
    wrap(<Treemap data={[{ name: LONG, value: 60 }, { name: `${LONG}2`, value: 38 }, { name: 'tiny', value: 0.2 }]} height={240} />);
    const fields = [...screen.getByTestId('chart-treemap').querySelectorAll('g')].filter((g) => g.firstElementChild?.tagName === 'rect');
    for (const g of fields) {
      const width = Number(g.querySelector('rect')!.getAttribute('width'));
      for (const text of g.querySelectorAll('text')) expect(textWidth(text.textContent!, 12)).toBeLessThanOrEqual(width - 8);
    }
    expect(screen.getByTestId('chart-treemap').textContent).toContain('…');
  });
});

describe('Pareto', () => {
  const rows = [
    { label: `${LONG}a`, value: 50, cumulativePct: 50 },
    { label: 'shop/cart', value: 31, cumulativePct: 81 },
    { label: 'shop/pay', value: 9, cumulativePct: 90 },
  ];

  it('is a list with the name, the value and the share so far of every row', () => {
    wrap(<Pareto rows={rows} valueFormatter={(n) => `${n} MB`} />);
    const items = within(screen.getByTestId('chart-pareto')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[1].textContent).toContain('shop/cart');
    expect(items[1].textContent).toContain('31 MB');
    expect(items[1].textContent).toContain('81.0%');
    expect(within(items[0]).getByTitle(`${LONG}a`)).toBeTruthy();
  });

  it('says that the last column is the share of all rows up to there', () => {
    wrap(<Pareto rows={rows} />);
    const chart = screen.getByTestId('chart-pareto');
    expect(within(chart).getByTestId('pareto-head').textContent).toContain('누적 비중');
    // A screen reader reads the rows alone.
    expect(within(chart).getAllByRole('listitem')[1].textContent).toContain('누적 비중 81.0%');
  });

  it('says how many rows make 80 percent, and nothing when the listed rows do not', () => {
    const { unmount } = wrap(<Pareto rows={rows} />);
    expect(screen.getByTestId('pareto-share').textContent).toBe('위에서 2개가 전체의 80%를 넘습니다');
    unmount();
    wrap(<Pareto rows={rows.slice(0, 1)} />);
    expect(screen.queryByTestId('pareto-share')).toBeNull();
  });
});
