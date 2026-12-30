'use client';

import { Heatmap } from 'ztd-charts';
import { formatBytes } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';

const NONE: number[] = [];

/** Bytes transferred between availability zones: `a` is the row, `b` the column. */
export default function AzHeatmap({
  cells,
  onSelect,
}: {
  cells: { a: string; b: string; bytes: number }[];
  onSelect?: () => void;
}) {
  const { t } = useLanguage();
  if (cells.length === 0) {
    return (
      <p className="ui-empty flex h-32 items-center justify-center text-sm text-ink/60 dark:text-white/60">
        {t('chart.empty')}
      </p>
    );
  }

  return (
    <Heatmap
      data={cells}
      x="b"
      y="a"
      value="bytes"
      format={formatBytes}
      highlight={NONE}
      // The library joins the two zones with a middle dot in its own tooltip.
      tooltip={({ datum }) => datum && (
        <span data-testid="az-heatmap-tip">
          <span className="block opacity-70">{`${datum.a}, ${datum.b}`}</span>
          <span className="block font-semibold">{formatBytes(datum.bytes)}</span>
        </span>
      )}
      onClick={onSelect && (() => onSelect())}
    />
  );
}
