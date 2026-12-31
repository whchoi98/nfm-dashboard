'use client';
// A ranking as a table: name (link), total over the range, a second value and the trend.
import Link from 'next/link';
import ZtdSparkline from '@/components/charts/ztd/ZtdSparkline';
import type { RankRow } from '@/lib/analytics/entity-ranking';
import { SERIES_COLORS, ZTD_OVERRIDES } from '@/lib/chart-tokens';
import { formatNumber } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';

/** Each end of an `a ↔ b` path on its own line: cut at the end, two paths from one source look alike. */
function NameLines({ name }: { name: string }) {
  const ends = name.split(' ↔ ');
  return ends.map((end, i) => (
    <span key={i} className="block truncate">
      {i > 0 ? `↔ ${end}` : end}
    </span>
  ));
}

const headCls = 'py-1.5 text-xs font-semibold text-muted';

function defaultAux({ aux }: RankRow): string {
  if (!aux) return '—';
  return aux.kind === 'share' ? `${formatNumber(aux.value * 100)}%` : formatNumber(aux.value);
}

export default function RankTable({
  rows,
  totalHeader,
  auxHeader,
  formatTotal,
  formatAux = defaultAux,
  hrefOf,
  colorOf,
  footnote,
  emptyLabel,
  testId,
}: {
  rows: RankRow[];
  totalHeader: string;
  auxHeader: string;
  formatTotal: (v: number) => string;
  formatAux?: (row: RankRow) => string;
  hrefOf: (row: RankRow) => string | null;
  /** The color of what a row stands for (a category), as a dot in front of the name. */
  colorOf?: (row: RankRow) => string | undefined;
  footnote?: string;
  /** Says what an empty ranking means; the default is "no data yet". */
  emptyLabel?: string;
  testId: string;
}) {
  const { t } = useLanguage();
  const { theme } = useTheme();
  const showTrend = rows.some((r) => r.spark.length > 1);

  return (
    <div data-testid={testId}>
      {rows.length === 0 ? (
        <p className="ui-empty flex h-32 items-center justify-center text-sm text-muted">
          {emptyLabel ?? t('chart.empty')}
        </p>
      ) : (
        <table className="ui-table-dense w-full">
          <thead>
            <tr>
              <th className={`${headCls} text-left`}>{t('common.name')}</th>
              <th className={`${headCls} whitespace-nowrap pl-3 text-right`}>{totalHeader}</th>
              <th className={`${headCls} whitespace-nowrap pl-3 text-right`}>{auxHeader}</th>
              {showTrend ? (
                <th aria-hidden className={`${headCls} hidden pl-3 text-right sm:table-cell`}>{t('home.col.trend')}</th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const href = hrefOf(row);
              const name = colorOf ? (
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: colorOf(row) }} />
                  <span className="truncate">{row.name}</span>
                </span>
              ) : <NameLines name={row.name} />;
              return (
                <tr key={row.key}>
                  {/* max-w-0 lets the name take the remaining width and truncate. */}
                  <td className="w-full max-w-0 py-1.5">
                    {href ? (
                      <Link href={href} title={row.name} aria-label={row.name} className="block font-medium underline-offset-2 hover:underline">
                        {name}
                      </Link>
                    ) : (
                      <span title={row.name} className="block font-medium">
                        {name}
                      </span>
                    )}
                    {row.sub ? (
                      <span title={row.sub} className="block truncate text-xs text-muted">{row.sub}</span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pl-3 text-right tabular-nums">{formatTotal(row.total)}</td>
                  <td className="whitespace-nowrap py-1.5 pl-3 text-right tabular-nums">{formatAux(row)}</td>
                  {showTrend ? (
                    <td aria-hidden className="hidden py-1.5 pl-3 sm:table-cell">
                      <ZtdSparkline
                        values={row.spark}
                        color={i === 0 ? SERIES_COLORS[0] : ZTD_OVERRIDES[theme].neutral}
                        width={56}
                        height={28}
                      />
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {footnote ? <p className="mt-2 text-xs text-muted">{footnote}</p> : null}
    </div>
  );
}
