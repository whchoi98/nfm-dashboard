'use client';

// /monitors — one card per NFM monitor: name + latest NHI StatusBadge +
// retrans/timeout rates + window traffic total + a DataTransferred
// sparkline. Each card links to the per-monitor page (/monitors/[name]).
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import { usePolling } from '@/lib/use-polling';
import type { MonitorListItem } from '@/lib/monitors';
import {
  judgedRate,
  ratePerGb,
  RETRANS_RATE_DANGER,
  RETRANS_RATE_WARN,
  TIMEOUT_RATE_DANGER,
  TIMEOUT_RATE_WARN,
} from '@/lib/analytics/aggregate';
import { formatBytes, formatRate } from '@/lib/format';
import { SERIES_COLORS } from '@/lib/chart-tokens';
import { withQuery } from '@/app/home/links';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import StatusBadge from '@/components/cards/StatusBadge';
import StatusMark, { type MarkStatus } from '@/components/cards/StatusMark';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { Card } from '@/components/ui/Controls';
import { LensState } from '@/app/insights/tabs/shared';
import { Line, LineChart, ResponsiveContainer } from 'recharts';

/** overview's statusFor, on per-GB rates: ok < warnAt <= warn < dangerAt <= danger. */
function statusFor(rate: number, warnAt: number, dangerAt: number): MarkStatus {
  return rate >= dangerAt ? 'danger' : rate >= warnAt ? 'warn' : 'ok';
}

/** Tiny inline sparkline (StatDelta's mini-chart, without the tile chrome). */
function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const rows = values.map((v, i) => ({ i, v }));
  return (
    <div className="h-10 w-24 shrink-0" aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
          <Line
            type="monotone"
            dataKey="v"
            stroke={SERIES_COLORS[0]}
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function MonitorsPage() {
  const { t } = useLanguage();
  // The overview of every monitor: a cluster chosen on another page does not count here.
  const { cluster, setCluster, ready } = useClusterChoice({ shared: false });
  const { data, error, loading } = usePolling<{ monitors: MonitorListItem[] }>(
    ready ? withQuery('/api/monitors', { cluster: cluster === 'all' ? undefined : cluster }) : null,
  );
  const monitors = data?.monitors ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader page="monitors" title={t('monitors.title')} actions={<AnalyzeButton topic="monitors" view={{ cluster }} />} />

      <div className="flex empty:hidden"><ClusterSelect value={cluster} onChange={setCluster} /></div>

      {data?.monitors.length && !error ? (
        <div
          data-testid="monitors-list"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
        >
          {monitors.map((m) => {
            // Without metrics there is no page of its own to open either.
            if (m.noData) return (
              <div key={m.name} data-testid="monitor-card" className="ui-card">
                <p className="min-w-0 truncate text-sm font-semibold" title={m.name}>{m.name}</p>
                <p className="mt-1 truncate text-xs text-muted" title={m.cluster ?? undefined}>{m.cluster}</p>
                <div className="mt-2"><StatusMark status="unknown" label={t('monitors.noData')} /></div>
              </div>
            );
            const retransRate = ratePerGb(m.retransmissions, m.dataTransferred);
            const timeoutRate = ratePerGb(m.timeouts, m.dataTransferred);
            const analysis = { subject: m.name, evidence: t('monitors.trafficWindow'),
              hint: { kind: 'collection' as const, focus: [m.name],
                view: { cluster: m.cluster ?? cluster, namespace: 'all', category: 'all' } } };
            return (
              <div
                key={m.name}
                data-testid="monitor-card"
                className="ui-card relative transition-colors hover:bg-black/5 dark:hover:bg-white/10 [&_button]:relative"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 truncate text-sm font-semibold" title={m.name}>
                    <Link href={`/monitors/${encodeURIComponent(m.name)}`} className="after:absolute after:inset-0">{m.name}</Link>
                  </p>
                  <span title={t('monitors.nhi')} className="flex shrink-0 items-center gap-1.5 text-xs">
                    <span className="text-muted">{t('monitors.nhiShort')}</span>
                    <StatusBadge value={m.nhi} monitor={m.name} cluster={m.cluster ?? cluster} />
                  </span>
                </div>
                {/* Beside other cards the line stays without a cluster, so that their figures line up. */}
                <p className="mt-1 truncate text-xs text-muted empty:hidden sm:min-h-4 sm:empty:block" title={m.cluster ?? undefined}>{m.cluster}</p>
                <div className="mt-2 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                  <StatusMark
                    testId="monitor-chip-retrans"
                    analysis={analysis}
                    label={t('monitors.retransChip', { rate: formatRate(retransRate) })}
                    status={statusFor(judgedRate(m.retransmissions, m.dataTransferred), RETRANS_RATE_WARN, RETRANS_RATE_DANGER)}
                  />
                  <StatusMark
                    testId="monitor-chip-timeouts"
                    analysis={analysis}
                    label={t('monitors.timeoutChip', { rate: formatRate(timeoutRate) })}
                    status={statusFor(judgedRate(m.timeouts, m.dataTransferred), TIMEOUT_RATE_WARN, TIMEOUT_RATE_DANGER)}
                  />
                </div>
                <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-muted">
                      {t('monitors.trafficWindow')}
                    </p>
                    <p className="text-2xl font-semibold tabular-nums">
                      {formatBytes(m.dataTransferred)}
                    </p>
                  </div>
                  <Spark values={m.spark} />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card>
          <LensState loading={loading && !data} error={error} empty emptyLabel={t('monitors.noMonitors')}>{null}</LensState>
        </Card>
      )}
    </div>
  );
}
