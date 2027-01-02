'use client';

// /agents: coverage tiles, one card with both rates and the recent collections,
// the standalone agents and the last collection.
import { CircleX } from 'lucide-react';
import { Line, LineChart, ResponsiveContainer } from 'recharts';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import type { CollectionStatus, Coverage } from '@/lib/types';
import { formatCount } from '@/lib/format';
import { SERIES_COLORS, STATUS } from '@/lib/chart-tokens';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';
import StatDelta, { type StatStatus } from '@/components/charts/StatDelta';
import CollectionStatusCard from '@/components/cards/CollectionStatusCard';
import StatusMark, { STATUS_WORD } from '@/components/cards/StatusMark';
import { SortableHeader } from '@/components/SortableHeader';
import { Card } from '@/components/ui/Controls';
import AllClustersNote from '@/components/AllClustersNote';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { LensState } from '@/app/insights/tabs/shared';

type StandaloneAgent = Coverage['standalone'][number];

// Sort on the RAW fields — `role` falls back to '' (never rendered as '—' for sorting).
// This is the boolean-comparator exercise: `tagged`/`policyAttached` sort false < true.
const AGENT_COLUMNS: SortColumn<StandaloneAgent>[] = [
  { key: 'instanceId', type: 'string', accessor: (s) => s.instanceId },
  { key: 'role', type: 'string', accessor: (s) => s.roleName ?? '' },
  { key: 'tagged', type: 'boolean', accessor: (s) => s.tagged },
  { key: 'policyAttached', type: 'boolean', accessor: (s) => s.policyAttached },
];

// Coverage-rate thresholds: onboarding aims at the full fleet, so <90% warns
// and <60% is danger — lab-scale heuristics, revisit with real fleet sizes.
const RATE_OK = 90;
const RATE_WARN = 60;
const rateStatus = (pct: number): StatStatus =>
  pct >= RATE_OK ? 'ok' : pct >= RATE_WARN ? 'warn' : 'danger';

/** Only what is missing gets an icon, so it stands out in a column of "yes". */
function BoolCell({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  if (ok) return <>{yes}</>;
  return (
    <span className="inline-flex items-center gap-1.5 font-medium">
      <CircleX size={14} strokeWidth={1.5} aria-hidden />
      {no}
    </span>
  );
}

/** One figure of the row of rates; the height of its lines is fixed, so nothing moves when the data comes. */
function Cell({ label, mark, testId, children }: { label: string; mark?: React.ReactNode; testId: string; children: React.ReactNode }) {
  return (
    <div data-testid={testId} className="min-w-0">
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-medium text-muted">{label}</h2>
        {mark}
      </div>
      {children}
    </div>
  );
}

/** Share of the agents that have something; how many they are stands in the tiles above. */
function Rate({ label, count, total, loading, testId }: { label: string; count: number; total: number; loading: boolean; testId: string }) {
  const { t } = useLanguage();
  const pct = total ? Math.round((count / total) * 100) : 0;
  const status = rateStatus(pct);
  return (
    <Cell label={label} testId={testId} mark={total ? <StatusMark status={status} label={t(STATUS_WORD[status])}
      analysis={{ subject: label, evidence: `${count}/${total} (${pct}%)`, hint: { kind: 'agents', view: { cluster: 'all' } } }} /> : null}>
      {total || loading ? (
        <p className="mt-1 text-2xl font-semibold tabular-nums">{loading ? '…' : `${pct}%`}</p>
      ) : (
        <p className="mt-1 flex h-8 items-center text-sm text-muted">{t('chart.empty')}</p>
      )}
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/5 dark:bg-white/10" aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: status === 'ok' ? SERIES_COLORS[0] : STATUS[status] }} />
      </div>
    </Cell>
  );
}

/** Rows of the recent collections; the number of the last one is in the collection card. */
function CycleSpark({ values }: { values: number[] }) {
  const rows = values.map((v, i) => ({ i, v }));
  return (
    <div className="mt-1 h-8" aria-hidden>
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

export default function AgentsPage() {
  const { t } = useLanguage();
  const { data, error, loading } = usePolling<{
    coverage: Coverage | null;
    status: CollectionStatus | null;
    history: CollectionStatus[];
  }>('/api/agents');
  const firstLoad = loading && !data;

  const coverage = data?.coverage;
  const standalone = coverage?.standalone ?? [];
  // Default sort = instanceId asc (exercises the boolean comparator via tagged/policyAttached).
  const { sorted: sortedStandalone, sort: agentSort, onSort: onAgentSort } = useSortableRows(
    standalone,
    AGENT_COLUMNS,
    { key: 'instanceId', dir: 'asc' },
  );
  const total = standalone.length;
  const taggedCount = standalone.filter((s) => s.tagged).length;
  const policyCount = standalone.filter((s) => s.policyAttached).length;

  // getCollectionHistory returns oldest→newest — feed the spark left-to-right.
  const history = data?.history ?? [];
  const cycleRows = history.map((h) => h.stats.rows);

  const header = (
    <>
      <PageHeader page="agents" title={t('nav.agents')} actions={<AnalyzeButton topic="agents" />} />
      <AllClustersNote />
    </>
  );

  // Nothing was read, so a zero or "no agents" would be a claim.
  if (error && !data) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <Card><LensState loading={false} error={error}>{null}</LensState></Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {header}

      {error ? <p className="text-sm text-muted">{t('common.error')}</p> : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatDelta
          testId="stat-agents-eks-nodes"
          label={t('overview.eksNodes')}
          value={firstLoad ? '…' : formatCount(coverage?.eksNodeCount ?? 0)}
        />
        <StatDelta
          testId="stat-agents-standalone"
          label={t('overview.standaloneAgents')}
          value={firstLoad ? '…' : formatCount(total)}
        />
        <StatDelta
          testId="stat-agents-tagged"
          label={t('agents.tagged')}
          value={firstLoad ? '…' : `${taggedCount}/${total}`}
        />
        <StatDelta
          testId="stat-agents-policy"
          label={t('agents.policyAttached')}
          value={firstLoad ? '…' : `${policyCount}/${total}`}
        />
      </div>

      <Card>
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-3">
          <Rate label={t('agents.policyRate')} count={policyCount} total={total} loading={firstLoad} testId="agents-gauge-policy" />
          <Rate label={t('agents.taggedRate')} count={taggedCount} total={total} loading={firstLoad} testId="agents-gauge-tagged" />
          <Cell label={t('agents.collectionCycles')} testId="agents-cycles">
            {cycleRows.length < 2 ? (
              <p className="mt-1 flex h-8 items-center text-sm text-muted">{t(firstLoad ? 'common.loading' : 'chart.empty')}</p>
            ) : (
              <>
                <CycleSpark values={cycleRows} />
                <p className="text-xs text-muted">{t('agents.cyclesWindow', { count: cycleRows.length })}</p>
              </>
            )}
          </Cell>
        </div>
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <Card title={t('agents.coverageTitle')} className="xl:col-span-2" testId="agents-table">
          <LensState loading={firstLoad} error={null} empty={standalone.length === 0} emptyLabel={t('agents.noStandalone')}>
            <div className="overflow-x-auto">
              <table className="ui-table-dense w-full whitespace-nowrap">
                <thead>
                  <tr className="text-left">
                    <SortableHeader label={t('agents.instanceId')} columnKey="instanceId" sort={agentSort} onSort={onAgentSort} className="pr-3" />
                    <SortableHeader label={t('agents.role')} columnKey="role" sort={agentSort} onSort={onAgentSort} className="pr-3" />
                    <SortableHeader label={t('agents.tagged')} columnKey="tagged" sort={agentSort} onSort={onAgentSort} className="pr-3" />
                    <SortableHeader label={t('agents.policyAttached')} columnKey="policyAttached" sort={agentSort} onSort={onAgentSort} />
                  </tr>
                </thead>
                <tbody>
                  {sortedStandalone.map((s) => (
                    <tr key={s.instanceId}>
                      <td className="py-2 pr-3 font-medium">{s.instanceId}</td>
                      <td className="max-w-72 truncate py-2 pr-3 text-secondary" title={s.roleName}>{s.roleName ?? '—'}</td>
                      <td className="py-2 pr-3">
                        <BoolCell ok={s.tagged} yes={t('agents.yes')} no={t('agents.no')} />
                      </td>
                      <td className="py-2">
                        <BoolCell ok={s.policyAttached} yes={t('agents.yes')} no={t('agents.no')} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </LensState>
        </Card>
        <CollectionStatusCard status={data?.status ?? null} />
      </div>
    </div>
  );
}
