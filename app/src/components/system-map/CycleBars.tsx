'use client';
// The recent collections, oldest first: how many of their queries succeeded, and where one is missing.
import { Fragment } from 'react';
import { STATUS, TOKENS } from '@/lib/chart-tokens';
import { STALE_SECONDS } from '@/lib/collection-status';
import { clockTime, shortDate } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { SystemPayload } from '@/lib/system-map/state';

// At the bottom of its row, so that the bars are in line whether a date is above them or not.
const itemCls = 'flex flex-col justify-end text-center text-[11px] leading-4 tabular-nums';

export function CycleBars({ history }: { history: SystemPayload['history'] }) {
  const { t, lang } = useLanguage();
  if (history.length === 0) return <p className="text-sm text-ink/70 dark:text-white/70">{t('chart.empty')}</p>;

  return (
    <>
      <ol className="grid grid-cols-6 gap-x-1 gap-y-3 sm:grid-cols-12 xl:grid-cols-8 2xl:grid-cols-12">
        {history.map(({ cycleTs, stats: { started, succeeded } }, i) => {
          const share = started > 0 ? (succeeded / started) * 100 : 0;
          const before = history[i - 1]?.cycleTs;
          const gap = before ? (Date.parse(cycleTs) - Date.parse(before)) / 1000 : 0;
          const date = shortDate(cycleTs, lang);
          return (
            <Fragment key={cycleTs}>
              {gap > STALE_SECONDS ? (
                <li className={itemCls}>
                  <span className="mx-auto mb-1 h-7 w-3 rounded-sm border border-dashed border-ink/50 dark:border-white/50" />
                  <span className="min-h-8">{t('system.cycles.gap', { min: Math.floor(gap / 60) })}</span>
                </li>
              ) : null}
              <li className={itemCls}>
                {before && shortDate(before, lang) === date ? null : <span className="font-medium">{`${date} `}</span>}
                <span className="mx-auto mb-1 flex h-7 w-3 flex-col overflow-hidden rounded-sm bg-black/5 dark:bg-white/10">
                  {started > 0 && share < 100 ? (
                    <span className="min-h-1 shrink-0" style={{ height: `${100 - share}%`, backgroundColor: STATUS.danger }} />
                  ) : null}
                  {share > 0 ? <span style={{ height: `${share}%`, backgroundColor: TOKENS.chartBlue }} /> : null}
                </span>
                <span className="text-ink/70 dark:text-white/70">{clockTime(cycleTs)}</span>{' '}
                <span>{succeeded}/{started}</span>
              </li>
            </Fragment>
          );
        })}
      </ol>
      <p className="mt-3 text-xs text-ink/60 dark:text-white/60">{t('system.cycles.basis')}</p>
    </>
  );
}
