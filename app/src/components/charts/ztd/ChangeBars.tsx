'use client';

import { BarChart } from 'ztd-charts';
import { useLanguage } from '@/lib/i18n/LanguageContext';

const NONE: number[] = [];
/** About as many letters as the name column of a chart in a card holds. */
const NAME_LENGTH = 12;

/** The chart cuts a long name at its end. Rows that would read the same after that show the end of their name. */
function rowNames(labels: string[]): string[] {
  const start = (l: string) => l.slice(0, NAME_LENGTH);
  const end = (l: string) => `…${l.slice(-NAME_LENGTH)}`;
  const repeats = (part: (l: string) => string, l: string) => labels.filter((o) => part(o) === part(l)).length > 1;
  return labels.map((l) => (l.length > NAME_LENGTH && repeats(start, l) && !repeats(end, l) ? end(l) : l));
}

/**
 * One bar per row for the change from the prior value to the current one, in the order given.
 * The scale is the change and not the two values: 3 MB more on 460 MB would be less than a pixel.
 */
export default function ChangeBars({
  rows,
  format,
  onSelect,
}: {
  rows: { label: string; prior: number; current: number }[];
  format: (v: number) => string;
  onSelect?: (label: string) => void;
}) {
  const { t } = useLanguage();
  if (rows.length === 0) {
    return (
      <p className="ui-empty flex h-32 items-center justify-center text-sm text-muted">
        {t('chart.empty')}
      </p>
    );
  }

  const names = rowNames(rows.map((r) => r.label));
  const signed = (v: number) => (v > 0 ? `+${format(v)}` : format(v));
  return (
    <BarChart
      data={rows.map((r, i) => ({ ...r, name: names[i], change: r.current - r.prior }))}
      x="name"
      y="change"
      orientation="horizontal"
      format={signed}
      highlight={NONE}
      showXAxis={false}
      tooltip={({ datum }) => datum && (
        <span data-testid="change-bars-tip">
          <span className="block opacity-80">{datum.label}</span>
          <span className="block font-semibold">{signed(datum.change)}</span>
          <span className="block">{t('chart.change.prior', { v: format(datum.prior) })}</span>
          <span className="block">{t('chart.change.current', { v: format(datum.current) })}</span>
        </span>
      )}
      onClick={onSelect && ((e) => e.datum && onSelect(e.datum.label))}
    />
  );
}
