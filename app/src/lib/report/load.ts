// Server only: runs everything a report needs at the same time and keeps the finished answers.
// A closed day does not change any more, so an answer never gets old. Athena keeps the results of
// the queries too, which serves the other pod and a pod that was started again.
import { runSql } from '../athena';
import { getNfmMetrics } from '../cw-metrics';
import { clusterNames, metricsOf, parseMonitorConfig } from '../monitors';
import { findActions } from './actions';
import { buildCloudWatch, buildCoverage, buildDaily, buildNamespaces, buildPairs, readPairs } from './build';
import { addDays, startMs, type Period } from './period';
import { coverageSql, dailySql, namespacesSql, pairsSql, type ReportClusters } from './sql';
import type { Coverage, PeriodReport } from './types';

/** The most that Athena allows. */
const REUSE_MINUTES = 7 * 24 * 60;
const MAX_KEPT = 40;
/** In the order of the last use, oldest first; also the reports that are being made. */
const kept = new Map<string, Promise<PeriodReport>>();

/** For tests. */
export const forgetReports = () => kept.clear();

const rowsOf = async (sql: string) => (await runSql(sql, { reuseMinutes: REUSE_MINUTES })).rows;

/** A part that cannot be read is null and does not stop the others. */
async function part<T>(name: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    console.error(`[report] ${name}`, e);
    return null;
  }
}

/** What the configuration says about clusters. undefined: there are not several, and none is chosen. */
function clustersFor(cluster: string | null): ReportClusters | undefined {
  const env = process.env.MONITORS;
  if (cluster === null && clusterNames(env).length < 2) return undefined;
  return {
    only: cluster !== null,
    monitors: parseMonitorConfig(env).flatMap((m): [string, string][] =>
      (m.cluster !== null && (cluster === null || m.cluster === cluster) ? [[m.name, m.cluster]] : [])),
  };
}

/** The monitors whose CloudWatch values count: also those of the archive that are no longer configured, but not those of somebody else. */
function monitorsOf(metrics: Parameters<typeof metricsOf>[0], cluster: string | null, coverage: Coverage | null) {
  const config = parseMonitorConfig(process.env.MONITORS);
  const former = (coverage?.monitors ?? []).map(({ name }) => ({ name, cluster: null, within: null }));
  return metricsOf(metrics, config.length ? [...config, ...former] : [], cluster);
}

async function makeReport(asked: Period, namespace: string | null, cluster: string | null): Promise<PeriodReport> {
  const clusters = clustersFor(cluster);
  const { prior } = asked;
  // The queries start together; what they answer is put together after the coverage, which says what can be compared.
  const covered = part('coverage', async () => {
    const rows = await rowsOf(coverageSql(asked, clusters));
    const coverage = buildCoverage(rows, asked, clusters);
    // Before its first collection a cluster had no traffic of zero bytes, it had no values.
    return cluster !== null && coverage.buckets.prior?.received === 0
      ? { coverage: buildCoverage(rows, { ...asked, prior: null }, clusters), uncollected: true } : { coverage, uncollected: false };
  });
  const periodOf = async () => ((await covered)?.uncollected ? { ...asked, prior: null } : asked);
  const [known, period, daily, namespaces, records, cloudwatch] = await Promise.all([
    covered,
    periodOf(),
    part('daily', async () => buildDaily(await rowsOf(dailySql(asked, namespace, clusters)), await periodOf())),
    part('namespaces', async () => buildNamespaces(await rowsOf(namespacesSql(asked, namespace, clusters)), await periodOf())),
    part('pairs', async () => {
      const [now, before] = await Promise.all([
        rowsOf(pairsSql(asked, namespace, clusters)), prior && rowsOf(pairsSql(prior, namespace, clusters)),
      ]);
      return readPairs(now, before, await periodOf(), (await covered)?.coverage.lacking);
    }),
    namespace !== null ? 'scoped' as const : part('cloudwatch', async () => {
      const minutes = (asked.days + (prior?.days ?? 0)) * 1440;
      const metrics = await getNfmMetrics(minutes, { periodSeconds: 3600, now: startMs(addDays(asked.to, 1)), whole: true });
      return buildCloudWatch(monitorsOf(metrics, cluster, (await covered)?.coverage ?? null), await periodOf());
    }),
  ]);
  return {
    period, namespace, cluster, madeAt: Date.now(), ...(known?.uncollected ? { priorUncollected: true } : {}),
    coverage: known && known.coverage, daily, namespaces,
    pairs: records && buildPairs(records), actions: records && findActions(records, period), cloudwatch,
  };
}

/** Parts that could not be read are null; these two are null on purpose. */
const complete = (r: PeriodReport) =>
  Object.entries(r).every(([key, value]) => value !== null || key === 'namespace' || key === 'cluster');

/** `cluster` is one of the configuration; null: all of them. */
export function loadReport(period: Period, namespace: string | null, cluster: string | null = null): Promise<PeriodReport> {
  const key = [period.type, period.from, period.to, namespace ?? '', cluster ?? ''].join('|');
  const known = kept.get(key);
  const report = known ?? makeReport(period, namespace, cluster);
  kept.delete(key);
  kept.set(key, report);
  if (!known) {
    const forget = () => { if (kept.get(key) === report) kept.delete(key); };
    report.then((r) => { if (!complete(r)) forget(); }, forget);
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  }
  return report;
}
