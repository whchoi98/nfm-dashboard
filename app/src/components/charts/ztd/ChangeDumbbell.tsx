'use client';

import { DumbbellChart } from 'ztd-charts';
import { useLanguage } from '@/lib/i18n/LanguageContext';

const NONE: number[] = [];

/** One arrow per row from the prior value to the current one, in the order given. */
export default function ChangeDumbbell({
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
      <p className="ui-empty flex h-32 items-center justify-center text-sm text-ink/60 dark:text-white/60">
        {t('chart.empty')}
      </p>
    );
  }

  return (
    <DumbbellChart
      data={rows}
      label="label"
      start="prior"
      end="current"
      format={format}
      arrow
      sort={false}
      highlight={NONE}
      onClick={onSelect && ((e) => onSelect(e.label))}
    />
  );
}
