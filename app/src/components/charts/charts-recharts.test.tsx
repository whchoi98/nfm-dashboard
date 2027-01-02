// Render smoke tests for the 7 recharts-based chart components (Task 8).
// jsdom gives ResponsiveContainer a 0x0 box, so assertions are limited to
// "mounts without throwing + root testid present" and the empty-state text.
import { afterEach, describe, it, expect } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import StatDelta from './StatDelta';
import Scatter from './Scatter';
import StreamGraph from './StreamGraph';
import Pareto from './Pareto';
import Treemap from './Treemap';
import Distribution from './Distribution';
import Gauge from './Gauge';
import TimeSeries from './TimeSeries';
import { LINE_COLORS } from '@/lib/chart-tokens';

const EMPTY = ko['chart.empty'];

// No vitest globals in this repo, so testing-library's auto-cleanup does not
// register itself — clean the DOM between tests explicitly.
afterEach(cleanup);

function wrap(ui: React.ReactElement) {
  return render(<LanguageProvider>{ui}</LanguageProvider>);
}

describe('TimeSeries', () => {
  const points = [{ t: '2026-12-30T12:00:00Z', v: 1 }];
  /** Color and dash of the sample of each legend entry. */
  const samples = (root: HTMLElement) => [...root.querySelectorAll('li')].map((li) => {
    const line = li.querySelector('line')!;
    return [li.textContent, line.getAttribute('stroke'), line.getAttribute('stroke-dasharray')];
  });

  it('shows values at the matched time only and uses the requested metric color', () => {
    const series = [
      { name: 'Retries', points, colorIndex: 6, area: true },
      { name: 'Timeouts', points: [{ t: '2026-12-30T12:05:00Z', v: 7 }] },
    ];
    const { container } = wrap(<TimeSeries series={series} activeT="2026-12-30T12:01:00Z" />);
    const [first, second] = samples(container);
    expect(first).toEqual(['Retries1', LINE_COLORS.light[6], null]);
    expect(second[0]).toBe('Timeouts');
  });

  it('names ten lines in the legend, each with a look of its own', () => {
    const { container } = wrap(<TimeSeries series={Array.from({ length: 10 }, (_, i) => ({ name: `m${i}`, points }))} />);
    const looks = samples(container);
    expect(looks.map(([name]) => name)).toEqual(Array.from({ length: 10 }, (_, i) => `m${i}`));
    expect(looks[0].slice(1)).toEqual([LINE_COLORS.light[0], null]);
    expect(new Set(looks.map(([, color, dash]) => `${color} ${dash}`)).size).toBe(10);
  });

  it('draws a line to compare with in grey, and it takes no color of the others', () => {
    const { container } = wrap(<TimeSeries series={[{ name: 'before', points, role: 'reference' }, { name: 'now', points }, { name: 'dashed', points, dashed: true }]} />);
    const [before, now, dashed] = samples(container);
    expect(LINE_COLORS.light).not.toContain(before[1]);
    expect(now).toEqual(['now', LINE_COLORS.light[0], null]);
    expect(dashed[1]).toBe(LINE_COLORS.light[1]);
    expect(dashed[2]).not.toBeNull();
  });
});

describe('StatDelta', () => {
  it('separates the thousands of a number and makes a long value smaller in a narrow tile', () => {
    wrap(<StatDelta label="Breaches" value={15552} />);
    expect(screen.getByText('15,552').className).toMatch(/(^| )text-2xl/);
    wrap(<StatDelta label="Rate" value="1,234,567.8/GB" />);
    expect(screen.getByText('1,234,567.8/GB').className).toMatch(/ text-xl @min-\[11rem\]:text-2xl/);
  });

  it('puts further figures in the label line', () => {
    wrap(<StatDelta label="RTT" value="23 µs" detail="p50 25 µs, p95 33 µs" />);
    expect(screen.getByText('p50 25 µs, p95 33 µs').parentElement!.textContent).toContain('RTT');
  });

  it('renders value and delta badge', () => {
    wrap(
      <StatDelta
        label="Total Bytes"
        value="1.2 GB"
        unit="GB"
        deltaPct={12.5}
        trend="up"
        status="ok"
      />,
    );
    const root = screen.getByTestId('stat-total-bytes');
    expect(within(root).getByText('1.2 GB')).toBeTruthy();
    expect(within(root).getByText(/12\.5/)).toBeTruthy();
  });

  it.each([['danger', ko['anomalies.severity.critical']], ['warn', ko['anomalies.severity.warn']]] as const)(
    'shows status %s as an icon and a visible word',
    (status, word) => {
      wrap(<StatDelta label="Total Bytes" value={1} status={status} />);
      const shown = screen.getByText(word);
      expect(shown.className).not.toContain('sr-only');
      expect(shown.parentElement!.querySelector('svg')).toBeTruthy();
      expect(screen.getByText('Total Bytes')).toBeTruthy();
    },
  );

  it('names an ok status as a plain word without color', () => {
    wrap(<StatDelta label="Total Bytes" value={1} status="ok" />);
    const word = screen.getByText(ko['status.healthy']);
    expect(word.className).toContain('text-muted');
    expect(screen.getByTestId('stat-total-bytes').innerHTML).not.toContain('background-color');
  });

  it('gives the line of the label the same height with and without a status', () => {
    for (const status of [undefined, 'ok', 'danger'] as const) {
      wrap(<StatDelta label="Total Bytes" value={1} status={status} />);
      expect(screen.getByTestId('stat-total-bytes').firstElementChild!.className).toContain('min-h-5');
      cleanup();
    }
  });

  it('says beside a change what it compares with, and nothing when there is no change', () => {
    wrap(<StatDelta label="Total Bytes" value={1} deltaPct={12.5} compare="직전 1시간 대비" />);
    expect(screen.getByText('직전 1시간 대비').parentElement!.textContent).toBe('+12.5%직전 1시간 대비');
    cleanup();
    wrap(<StatDelta label="Total Bytes" value={1} compare="직전 1시간 대비" />);
    expect(screen.queryByText('직전 1시간 대비')).toBeNull();
  });

  it('is a card like the others', () => {
    wrap(<StatDelta label="Total Bytes" value={1} deltaPct={1} />);
    const root = screen.getByTestId('stat-total-bytes');
    expect(root.className).toContain('ui-card');
  });

  it('renders without optional props', () => {
    wrap(<StatDelta label="P95 RTT" value={42} />);
    expect(screen.getByTestId('stat-p95-rtt')).toBeTruthy();
  });

  it('uses the explicit testId over the label slug (non-ASCII labels slug to "stat-")', () => {
    wrap(<StatDelta label="총 바이트" value={1} testId="stat-total-bytes-ko" />);
    expect(screen.getByTestId('stat-total-bytes-ko')).toBeTruthy();
  });
});

describe('Scatter', () => {
  it('renders with points', () => {
    wrap(
      <Scatter
        points={[
          { x: 1, y: 10, label: 'a' },
          { x: 2, y: 20, label: 'b' },
          { x: 3, y: 5 },
        ]}
        xLabel="RTT"
        yLabel="Bytes"
      />,
    );
    expect(screen.getByTestId('chart-scatter')).toBeTruthy();
  });

  it('shows empty state without points', () => {
    wrap(<Scatter points={[]} xLabel="RTT" yLabel="Bytes" />);
    expect(within(screen.getByTestId('chart-scatter')).getByText(EMPTY)).toBeTruthy();
  });
});

describe('StreamGraph', () => {
  it('renders stacked stream with keys', () => {
    wrap(
      <StreamGraph
        data={[
          { t: '2026-07-08T00:00:00Z', values: { INTRA_AZ: 1, INTER_AZ: 2 } },
          { t: '2026-07-08T01:00:00Z', values: { INTRA_AZ: 3, INTER_AZ: 1 } },
        ]}
        keys={['INTRA_AZ', 'INTER_AZ']}
      />,
    );
    const root = screen.getByTestId('chart-stream');
    expect(within(root).getByText(ko['category.INTER_AZ'])).toBeTruthy();
    expect(root.textContent).not.toContain('INTER_AZ');
  });

  it('shows empty state without data', () => {
    wrap(<StreamGraph data={[]} keys={['INTRA_AZ']} />);
    expect(within(screen.getByTestId('chart-stream')).getByText(EMPTY)).toBeTruthy();
  });
});

describe('Pareto', () => {
  it('renders bars + cumulative line', () => {
    wrap(
      <Pareto
        rows={[
          { label: 'A', value: 50, cumulativePct: 50 },
          { label: 'B', value: 30, cumulativePct: 80 },
          { label: 'C', value: 20, cumulativePct: 100 },
        ]}
      />,
    );
    expect(screen.getByTestId('chart-pareto')).toBeTruthy();
  });

  it('shows empty state without rows', () => {
    wrap(<Pareto rows={[]} />);
    expect(within(screen.getByTestId('chart-pareto')).getByText(EMPTY)).toBeTruthy();
  });
});

describe('Treemap', () => {
  it('renders with data', () => {
    wrap(
      <Treemap
        data={[
          { name: 'vpc-a', value: 400 },
          { name: 'vpc-b', value: 200 },
          { name: 'vpc-c', value: 100 },
        ]}
      />,
    );
    expect(screen.getByTestId('chart-treemap')).toBeTruthy();
  });

  it('shows empty state without data', () => {
    wrap(<Treemap data={[]} />);
    expect(within(screen.getByTestId('chart-treemap')).getByText(EMPTY)).toBeTruthy();
  });
});

describe('Distribution', () => {
  it('renders histogram bins', () => {
    wrap(
      <Distribution
        bins={[
          { bucketMs: 0, count: 12 },
          { bucketMs: 10, count: 30 },
          { bucketMs: 20, count: 7 },
        ]}
      />,
    );
    expect(screen.getByTestId('chart-distribution')).toBeTruthy();
  });

  it('shows empty state without bins', () => {
    wrap(<Distribution bins={[]} />);
    expect(within(screen.getByTestId('chart-distribution')).getByText(EMPTY)).toBeTruthy();
  });
});

describe('Gauge', () => {
  it('renders semicircle with center value', () => {
    wrap(<Gauge value={75} max={100} label="Health" status="warn" />);
    const root = screen.getByTestId('chart-gauge');
    expect(within(root).getByText('75')).toBeTruthy();
    expect(within(root).getByText('Health')).toBeTruthy();
    // The word is visible: the color of the arc alone would not say it.
    expect(within(root).getByText(ko['anomalies.severity.warn']).className).not.toContain('sr-only');
  });

  it('shows empty state when max is zero', () => {
    wrap(<Gauge value={0} max={0} label="Health" />);
    expect(within(screen.getByTestId('chart-gauge')).getByText(EMPTY)).toBeTruthy();
  });
});
