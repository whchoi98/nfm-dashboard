'use client';
// Datadog-style toplist: ranked horizontal bars (width ∝ value / max value)
// with label, optional sub text and a right-aligned formatted value. Ten rows
// at first, the others on request (ShowMore). A warning
// or critical row gets its STATUS color, an icon and an sr-only word, never
// color alone; a normal row looks like a row without a status.
import { useState } from 'react';
import { ArrowDown, ArrowUp, OctagonAlert, TriangleAlert } from 'lucide-react';
import { ShowAll } from '@/components/ShowMore';
import { SERIES_COLORS, STATUS } from '@/lib/chart-tokens';
import { entityLabel } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';

export type ToplistRow = {
  label: string;
  value: number;
  sub?: string;
  status?: keyof typeof STATUS; // 'ok' | 'warn' | 'danger'
  /** Pre-formatted value text for this row; overrides valueFormatter (for
   *  lists that mix units, e.g. bytes and counts). Bars still use `value`. */
  display?: string;
};

const FIRST_ROWS = 10;

// Sort on the RAW `label`/`value` fields — never the formatted `display` text.
const TOPLIST_SORT_COLUMNS: SortColumn<ToplistRow>[] = [
  { key: 'label', type: 'string', accessor: (r) => r.label },
  { key: 'value', type: 'number', accessor: (r) => r.value },
];

/** A compact, `<ul>`-friendly sort toggle for the Toplist header row (Phase 16)
 *  — `SortableHeader` is `<th>`-bound so doesn't fit here. `aria-pressed` +
 *  `aria-label` stand in for `aria-sort` outside a table. */
function ToplistSortButton({
  label,
  active,
  dir,
  onClick,
  testId,
  align = 'left',
}: {
  label: string;
  active: boolean;
  dir: 'asc' | 'desc';
  onClick: () => void;
  testId: string;
  align?: 'left' | 'right';
}) {
  const { t } = useLanguage();
  const ariaLabel = active
    ? `${label}, ${t(dir === 'asc' ? 'common.sortAscending' : 'common.sortDescending')}`
    : label;
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      aria-pressed={active}
      aria-label={ariaLabel}
      className={`flex items-center gap-1 text-xs font-semibold text-muted hover:text-ink dark:hover:text-white ${align === 'right' ? 'ml-auto' : ''}`}
    >
      {label}
      {active ? (
        dir === 'desc' ? (
          <ArrowDown size={12} strokeWidth={1.5} aria-hidden />
        ) : (
          <ArrowUp size={12} strokeWidth={1.5} aria-hidden />
        )
      ) : null}
    </button>
  );
}

export default function Toplist({
  rows,
  valueFormatter = String,
  onSelect,
  testId = 'toplist',
  sortable = false,
  labelHeader,
  valueHeader,
  subFit = 'cut',
}: {
  rows: ToplistRow[];
  valueFormatter?: (v: number) => string;
  onSelect?: (label: string) => void;
  testId?: string;
  /** Opt-in click-to-sort header (Phase 16). Off by default: output is
   *  byte-identical to the pre-Phase-16 component. */
  sortable?: boolean;
  labelHeader?: string;
  valueHeader?: string;
  /** What gives way when a name and its `sub` are too long for the line: both
   *  are cut (default), only the name ('whole', for a short `sub` beside short
   *  names), or `sub` goes below the name and wraps ('below', for paths and
   *  sentences). */
  subFit?: 'cut' | 'whole' | 'below';
}) {
  const { t } = useLanguage();
  const [all, setAll] = useState(false);

  // Always called (rules of hooks) but only rendered/used when `sortable` —
  // `key: null` preserves the caller's incoming (value-desc) order until the
  // user clicks a header, so behavior is unchanged before first interaction.
  const { sorted, sort, onSort } = useSortableRows(rows, TOPLIST_SORT_COLUMNS, {
    key: null,
    dir: 'desc',
  });

  if (rows.length === 0) {
    return (
      <p data-testid={testId} className="ui-empty flex h-32 items-center justify-center px-4 text-center text-sm text-muted">
        {t('toplist.empty')}
      </p>
    );
  }

  // Bar-width max computed over ALL rows regardless of sort order — sorting
  // reorders rows but must never rescale bars, nor does opening the rest.
  const max = Math.max(...rows.map((r) => r.value));
  const ordered = sortable ? sorted : rows;
  const displayRows = all ? ordered : ordered.slice(0, FIRST_ROWS);
  const more = <ShowAll rest={rows.length - FIRST_ROWS} open={all} onToggle={() => setAll((v) => !v)} />;

  const list = (
    <ul className="flex flex-col gap-1.5">
      {displayRows.map((r, i) => {
        const pct = max > 0 ? Math.max(0, (r.value / max) * 100) : 0;
        const problem = r.status === 'warn' || r.status === 'danger' ? r.status : null;
        const barColor = problem ? STATUS[problem] : SERIES_COLORS[0];
        const Icon = problem === 'danger' ? OctagonAlert : TriangleAlert;
        const name = entityLabel(r.label, t);
        const rowCls =
          'relative flex w-full items-center gap-2 overflow-hidden rounded-lg px-2 py-1.5 text-left text-[13px] text-ink dark:text-white';
        const texts = (
          <>
            <span className="truncate font-medium" title={name}>{name}</span>
            {/* Not muted: it stands on the bar. */}
            {r.sub ? (
              <span className={`${{ cut: 'truncate', whole: 'shrink-0', below: 'break-keep' }[subFit]} text-xs text-secondary`} title={r.sub}>{r.sub}</span>
            ) : null}
          </>
        );
        const content = (
          <>
            <span
              aria-hidden
              data-testid="toplist-bar"
              className="absolute inset-y-0 left-0 rounded-lg opacity-70 dark:opacity-30"
              style={{ width: `${pct}%`, backgroundColor: barColor }}
            />
            <span className="relative flex min-w-0 flex-1 items-baseline gap-1.5">
              {problem ? <Icon size={14} strokeWidth={1.5} className="shrink-0 self-center" aria-hidden /> : null}
              {r.status ? <span className="sr-only">{t(`toplist.status.${r.status}`)}</span> : null}
              {subFit === 'below' ? <span className="flex min-w-0 flex-col">{texts}</span> : texts}
            </span>
            <span className="relative shrink-0 font-semibold tabular-nums">{r.display ?? valueFormatter(r.value)}</span>
          </>
        );
        return (
          <li key={`${r.label}-${i}`}>
            {onSelect ? (
              <button
                type="button"
                onClick={() => onSelect(r.label)}
                className={`${rowCls} cursor-pointer hover:bg-black/5 dark:hover:bg-white/10`}
              >
                {content}
              </button>
            ) : (
              <div className={rowCls}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );

  if (!sortable) return <div data-testid={testId}>{list}{more}</div>;

  return (
    <div data-testid={testId}>
      <div className="mb-1 flex items-center justify-between gap-2 px-2">
        <ToplistSortButton
          label={labelHeader ?? t('common.name')}
          active={sort.key === 'label'}
          dir={sort.dir}
          onClick={() => onSort('label')}
          testId="toplist-sort-label"
        />
        <ToplistSortButton
          label={valueHeader ?? t('common.value')}
          active={sort.key === 'value'}
          dir={sort.dir}
          onClick={() => onSort('value')}
          testId="toplist-sort-value"
          align="right"
        />
      </div>
      {list}
      {more}
    </div>
  );
}
