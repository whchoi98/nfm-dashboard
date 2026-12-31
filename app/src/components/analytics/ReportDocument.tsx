'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';
import StatusMark from '@/components/cards/StatusMark';
import { STATUS } from '@/lib/chart-tokens';
import { anomalyText } from '@/lib/analytics/anomalies';
import { entityLabel, formatBytes, formatCount, formatMicros, formatUsd } from '@/lib/format';
import type { ReportData } from '@/lib/report';

const DASH = '—';
const fmt = (v: number | null, f: (n: number) => string) => (v == null ? DASH : f(v));

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/** The document on screen, on paper and in the PDF. Lines and grey areas take their color from --ui-border, which printing sets back to light. */
export default function ReportDocument({
  data,
  generatedAt,
}: {
  data: ReportData;
  /** When the report was made, as the reader sees it. */
  generatedAt: string;
}) {
  const { t } = useLanguage();
  const usd = (n: number) => formatUsd(n, t);
  const { kpis, cost, topTalkers, anomalies } = data;
  const maxBytes = Math.max(1, ...topTalkers.map((tk) => tk.bytes));

  return (
    <div data-testid="report-doc" className="report-print-root flex flex-col gap-6">
      {/* Cover header */}
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-(--ui-border) pb-4">
        <h2 className="text-lg font-semibold">{t('report.title')}</h2>
        <p className="flex flex-wrap gap-x-4 text-xs tabular-nums text-muted">
          <span>{t('report.generatedAt')}: {generatedAt}</span>
          <span>{t('report.cost.window')}: {t('report.cost.lastMinutes', { n: Math.round(cost.windowSeconds / 60) })}</span>
        </p>
      </header>

      {/* Cost estimate basis */}
      <section data-testid="report-cost-basis" className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t('report.basis.title')}</h3>
        <ul className="flex flex-col gap-1 text-xs text-muted">
          <li>{t('report.basis.rate', { rate: cost.ratePerGbPerDirection })}</li>
          <li>{t('report.basis.billed')}</li>
          <li>{t('report.basis.estimate')}</li>
          <li className="font-medium text-secondary">
            {t('report.basis.runRate')}: {usd(cost.monthlyRunRate)}
          </li>
        </ul>
      </section>

      <section data-testid="report-kpis" className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t('report.kpis')}</h3>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
          <Kpi label={t('report.kpi.dataTransferred')} value={fmt(kpis.dataTransferred, formatBytes)} />
          <Kpi label={t('report.kpi.retransmissions')} value={fmt(kpis.retransmissions, formatCount)} />
          <Kpi label={t('report.kpi.timeouts')} value={fmt(kpis.timeouts, formatCount)} />
          <Kpi label={t('report.kpi.rtt')} value={`${fmt(kpis.rtt, formatMicros)}, p95 ${fmt(kpis.rttP95, formatMicros)}`} />
          <Kpi label={t('report.kpi.nhi')} value={fmt(kpis.nhi, formatCount)} />
        </dl>
      </section>

      {/* Cost detail */}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t('report.cost')}</h3>
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1 font-medium">{t('report.cost.colCategory')}</th>
              <th className="py-1 text-right font-medium">{t('report.cost.colBytes')}</th>
              <th className="py-1 text-right font-medium">{t('report.cost.colUsd')}</th>
            </tr>
          </thead>
          <tbody>
            {cost.byCategory.map((c) => (
              <tr
                key={c.category}
                data-testid={`report-cost-row-${c.category}`}
                className={`border-t border-(--ui-border) ${c.category === 'INTER_AZ' ? 'font-semibold' : ''}`}
              >
                <td className="py-1">{t(`category.${c.category}`)}</td>
                <td className="py-1 text-right tabular-nums">{formatBytes(c.bytes)}</td>
                <td className="py-1 text-right tabular-nums">{usd(c.usd)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-(--ui-border) font-semibold">
              <td className="py-1">{t('report.costTotal')}</td>
              <td className="py-1"></td>
              <td className="py-1 text-right tabular-nums">{usd(cost.totalUsd)}</td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* Top talkers */}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t('report.topTalkers')}</h3>
        {topTalkers.length === 0 ? (
          <p className="text-xs text-muted">{t('report.none')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {topTalkers.map((tk, i) => (
              <li key={tk.label} className="flex items-center gap-3 text-[13px]">
                <span className="min-w-0 flex-1 truncate sm:w-56 sm:flex-none" title={tk.label}>{entityLabel(tk.label, t)}</span>
                <span className="relative hidden h-3 flex-1 overflow-hidden rounded bg-(--ui-border) sm:block">
                  <span
                    data-testid={`report-talker-bar-${i}`}
                    className="absolute inset-y-0 left-0 rounded"
                    style={{ width: `${(tk.bytes / maxBytes) * 100}%`, backgroundColor: STATUS.ok }}
                  />
                </span>
                <span className="w-20 shrink-0 text-right tabular-nums">{formatBytes(tk.bytes)}</span>
                <span className="w-24 shrink-0 text-right tabular-nums">{usd(tk.usd)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Anomalies */}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t('report.anomalies')}</h3>
        <p className="text-xs text-muted">
          {t('report.breaches')}: {formatCount(data.breachCount)}, {t('report.anomaliesCount', { count: anomalies.length })}
        </p>
        {data.insufficientPrior && anomalies.length > 0 ? (
          <p className="text-xs text-muted">{t('common.insufficientPrior')}</p>
        ) : null}
        {anomalies.length === 0 ? (
          <p data-testid="report-anomalies-empty" className="text-xs text-muted">
            {t(data.insufficientPrior ? 'common.insufficientPrior' : 'report.none')}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {anomalies.map((a) => (
              <li key={`${a.kind}:${a.label}`} className="flex items-start gap-2 text-[13px]">
                <StatusMark
                  status={a.severity === 'critical' ? 'danger' : 'warn'}
                  label={t(`anomalies.severity.${a.severity}`)}
                />
                <p className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="mr-2 font-medium">{entityLabel(a.label, t)}</span>
                  <span className="tabular-nums text-secondary">{anomalyText(a, t)}</span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
