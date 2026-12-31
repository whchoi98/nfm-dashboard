'use client';

import { TOKENS } from '@/lib/chart-tokens';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export interface ParetoRow {
  label: string;
  value: number;
  cumulativePct: number; // 0-100, precomputed by the caller
}

const MOST = 80;

/**
 * Pareto as a list: the names are pairs of long names, which no axis has room for; on a phone they
 * stand above the bar, or both ends would not fit. Each row has its bar, its value and the share of
 * the total up to it, and a sentence says how many rows make 80%.
 */
export default function Pareto({
  rows,
  valueFormatter = (n: number) => String(n),
}: {
  rows: ParetoRow[];
  valueFormatter?: (n: number) => string;
}) {
  const { t } = useLanguage();

  if (rows.length === 0) {
    return (
      <div data-testid="chart-pareto" className="flex h-60 items-center justify-center text-sm text-muted">
        {t('chart.empty')}
      </div>
    );
  }

  const max = Math.max(...rows.map((r) => r.value));
  const most = rows.findIndex((r) => r.cumulativePct >= MOST) + 1;
  return (
    <div data-testid="chart-pareto">
      {most > 0 ? (
        <p data-testid="pareto-share" className="mb-2 break-keep text-xs text-secondary">{t('chart.pareto80', { n: most })}</p>
      ) : null}
      <div data-testid="pareto-head" aria-hidden className="mb-1 text-right text-xs text-muted">{t('chart.cumulativeShare')}</div>
      <ol className="flex flex-col gap-1">
        {rows.map((r, i) => (
          <li key={`${r.label}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto_3.5rem] items-center gap-x-3 text-[13px] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5.5rem_3.5rem]">
            <span className="col-span-full break-words py-0.5 sm:col-span-1 sm:truncate" title={r.label}>{r.label}</span>
            <span aria-hidden className="h-2.5">
              <span
                className="block h-full rounded-r"
                style={{ width: `${max > 0 ? Math.max(0.5, (r.value / max) * 100) : 0}%`, backgroundColor: TOKENS.chartViolet }}
              />
            </span>
            <span className="text-right font-semibold tabular-nums">{valueFormatter(r.value)}</span>
            <span className="text-right tabular-nums text-secondary">
              <span className="sr-only">{t('chart.cumulativeShare')} </span>
              {r.cumulativePct.toFixed(1)}%
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
