'use client';
// Summary strip of the former overview. Removed when the per-role views replace it.
import Link from 'next/link';
import type { StatStatus } from '@/components/charts/StatDelta';
import { formatUsd } from '@/app/insights/tabs/shared';
import { STATUS } from '@/lib/chart-tokens';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { OverviewSummary } from '@/lib/overview-metrics';

// Fleet DNS failure-fraction thresholds for the summary card (0..1 scale).
const DNS_FAIL_WARN = 0.01;
const DNS_FAIL_DANGER = 0.05;

export function statusFor(
  v: number | null | undefined,
  warnAt: number,
  dangerAt: number,
): StatStatus | undefined {
  if (v == null) return undefined;
  return v >= dangerAt ? 'danger' : v >= warnAt ? 'warn' : 'ok';
}

/**
 * Whole-card deep link for the at-a-glance summary strip (Phase 12):
 * label + big value + optional sub line. Status is dual-encoded like
 * StatDelta (STATUS dot + sr-only word next to the number) — never
 * color-only. Chrome mirrors Card/StatDelta (ui-hairline + bg-surface).
 */
function SummaryCard({
  testId,
  href,
  label,
  value,
  sub,
  status,
}: {
  testId: string;
  href: string;
  label: string;
  value: string;
  sub?: string;
  status?: StatStatus;
}) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className="group ui-hairline block rounded-card bg-surface p-4 text-ink dark:bg-white/5 dark:text-white"
    >
      <p className="flex items-center gap-1.5 text-xs font-medium text-ink/60 dark:text-white/60">
        {status ? (
          <span
            className="inline-block h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: STATUS[status] }}
            aria-hidden
          />
        ) : null}
        <span className="min-w-0 truncate">{label}</span>
        {status ? <span className="sr-only">({status})</span> : null}
        <span
          className="ml-auto shrink-0 text-ink/40 group-hover:text-ink dark:text-white/40 dark:group-hover:text-white"
          aria-hidden
        >
          →
        </span>
      </p>
      <p className="mt-2 truncate text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
      {sub ? (
        <p className="mt-1 truncate text-xs text-ink/50 dark:text-white/50">{sub}</p>
      ) : null}
    </Link>
  );
}

export default function LegacySummary({
  summary,
  firstLoad,
}: {
  summary: OverviewSummary | undefined;
  firstLoad: boolean;
}) {
  const { t } = useLanguage();

  // At-a-glance summary strip. `…` while first loading, `—` when a loaded
  // payload lacks the block or a value is null (stale API / no samples).
  const summaryValue = (fmt: (s: OverviewSummary) => string) =>
    firstLoad ? '…' : summary ? fmt(summary) : '—';
  const monitorsStatus: StatStatus | undefined =
    !summary || summary.monitorsTotal === 0
      ? undefined
      : summary.monitorsDegraded === 0
        ? 'ok'
        : summary.monitorsDegraded >= summary.monitorsTotal
          ? 'danger'
          : 'warn';
  return (
    <div data-testid="overview-summary" className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
      <SummaryCard
        testId="summary-card-reliability"
        href="/insights?tab=scorecard"
        label={t('overview.summary.reliability')}
        value={summaryValue((s) => `${Math.round(s.reliabilityScore)}/100`)}
        sub={
          summary
            ? summary.availabilityPct != null
              ? t('overview.summary.availability', { p: summary.availabilityPct.toFixed(1) })
              : '—'
            : undefined
        }
        status={summary?.reliabilityStatus}
      />
      <SummaryCard
        testId="summary-card-cost"
        href="/cost"
        label={t('overview.summary.monthlyCost')}
        value={summaryValue((s) => formatUsd(s.monthlyUsdRunRate))}
      />
      <SummaryCard
        testId="summary-card-billed"
        href="/insights?tab=efficiency"
        label={t('overview.summary.billedRatio')}
        value={summaryValue((s) => `${(s.billedRatio * 100).toFixed(0)}%`)}
      />
      <SummaryCard
        testId="summary-card-dns"
        href="/insights?tab=dns"
        label={t('overview.summary.dns')}
        value={summaryValue((s) =>
          !s.dnsEnabled
            ? t('overview.summary.dnsOff')
            : s.dnsFailRate != null
              ? `${(s.dnsFailRate * 100).toFixed(1)}%`
              : '—',
        )}
        sub={
          summary?.dnsEnabled && summary.dnsResolverP95 != null
            ? t('overview.summary.resolverP95', { ms: Math.round(summary.dnsResolverP95) })
            : undefined
        }
        status={
          summary?.dnsEnabled
            ? statusFor(summary.dnsFailRate, DNS_FAIL_WARN, DNS_FAIL_DANGER)
            : undefined
        }
      />
      <SummaryCard
        testId="summary-card-concentration"
        href="/insights?tab=dependencies"
        label={t('overview.summary.concentration')}
        value={summaryValue((s) => `${(s.concentrationTopShare * 100).toFixed(0)}%`)}
      />
      <SummaryCard
        testId="summary-card-monitors"
        href="/monitors"
        label={t('overview.summary.monitors')}
        value={summaryValue((s) => `${s.monitorsTotal - s.monitorsDegraded}/${s.monitorsTotal}`)}
        status={monitorsStatus}
      />
    </div>
  );
}
