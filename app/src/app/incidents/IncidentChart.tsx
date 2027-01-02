'use client';
// When the incidents of the list happened, one bar each. The list below has the same ones in words, so
// the bars are for the pointer only.
import { useState } from 'react';
import HoverTip from '@/components/charts/HoverTip';
import { Card } from '@/components/ui/Controls';
import { LINK_COLORS, ZTD_OVERRIDES } from '@/lib/chart-tokens';
import { koreanMinute } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { incidentBars, periodTicks } from '@/lib/incidents/chart';
import { kindsText, targetsText } from '@/lib/incidents/text';
import type { IncidentRow } from '@/lib/incidents/types';
import { useTheme } from '@/lib/theme/ThemeContext';

/** Pixels from one lane to the next. */
const LANE = 9;

export default function IncidentChart({ rows, days, onOpen }: { rows: IncidentRow[]; days: number; onOpen: (id: string) => void }) {
  const { t } = useLanguage();
  const { theme } = useTheme();
  const [over, setOver] = useState<string | null>(null);
  const now = Date.now();
  const { bars, lanes, before } = incidentBars(rows, days, now);
  const ticks = periodTicks(days, now);
  const colors = { active: LINK_COLORS[theme].warn, past: ZTD_OVERRIDES[theme].neutral };
  const colorOf = (row: IncidentRow) => (row.state === 'active' ? colors.active : colors.past);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const bar = bars.find((b) => b.id === over);
  const row = bar && byId.get(bar.id);

  return (
    <Card title={t('incidents.chart.title')} testId="incidents-chart" action={(
      <ul className="flex flex-wrap gap-x-4 text-xs text-muted">
        {([['incidents.state.active', colors.active], ['incidents.chart.past', colors.past]] as const).map(([label, color]) => (
          <li key={label} className="flex items-center gap-1.5">
            <span aria-hidden className="h-1.5 w-4 rounded-full" style={{ backgroundColor: color }} />
            {t(label)}
          </li>
        ))}
      </ul>
    )}>
      <p className="mb-3 text-xs text-muted">{t('incidents.chart.note')}</p>
      <div className="relative" role="img" aria-label={t('incidents.chart.label', { n: bars.length })}>
        {ticks.map(({ left }) => <span key={left} aria-hidden className="absolute inset-y-0 w-px bg-[var(--ui-border)]" style={{ left: `${left}%` }} />)}
        <div className="relative" style={{ height: lanes * LANE }}>
          {bars.map((b) => {
            const incident = byId.get(b.id)!;
            return (
              <button
                key={b.id}
                type="button"
                tabIndex={-1}
                data-testid={`incident-bar-${b.id}`}
                data-state={incident.state}
                onPointerEnter={() => setOver(b.id)}
                onPointerLeave={() => setOver(null)}
                onClick={() => onOpen(b.id)}
                className="absolute flex cursor-pointer items-center"
                style={{ left: `${b.left}%`, width: `${b.width}%`, top: b.lane * LANE, height: LANE }}
              >
                <span className={`h-1.5 w-full rounded-full ${over === b.id ? 'outline-2 outline-offset-1 outline-ink dark:outline-white' : ''}`} style={{ backgroundColor: colorOf(incident) }} />
              </button>
            );
          })}
          {bar && row ? (
            <HoverTip
              x={bar.left + bar.width / 2}
              y={((bar.lane + (bar.lane < lanes / 2 ? 1 : 0)) / lanes) * 100}
              above={bar.lane >= lanes / 2}
              title={targetsText(t, row)}
              rows={[
                { name: t('incidents.col.state'), value: t(`incidents.state.${row.state}`), color: colorOf(row) },
                { name: t('incidents.col.kinds'), value: kindsText(t, row.kinds) },
                { name: t('incidents.row.start'), value: koreanMinute(row.start) },
                { name: t('incidents.col.last'), value: koreanMinute(row.last) },
              ]}
            />
          ) : null}
        </div>
      </div>
      <div aria-hidden className="relative mt-1 h-4 overflow-hidden">
        {ticks.map(({ left, label }) => <span key={left} className={`absolute pl-1 text-axis tabular-nums ${left > 90 ? 'max-sm:hidden' : ''}`} style={{ left: `${left}%` }}>{label}</span>)}
      </div>
      {before > 0 ? <p className="mt-2 text-xs text-muted">{t('incidents.chart.before', { n: before })}</p> : null}
    </Card>
  );
}
