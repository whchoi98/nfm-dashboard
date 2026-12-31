// Server only: runs everything a report needs at the same time and keeps the finished answers.
// A closed day does not change any more, so an answer never gets old. Athena keeps the results of
// the queries too, which serves the other pod and a pod that was started again.
import { runSql } from '../athena';
import { getNfmMetrics } from '../cw-metrics';
import { findActions } from './actions';
import { buildCloudWatch, buildCoverage, buildDaily, buildNamespaces, buildPairs, readPairs } from './build';
import { addDays, startMs, type Period } from './period';
import { coverageSql, dailySql, namespacesSql, pairsSql } from './sql';
import type { PeriodReport } from './types';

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

async function makeReport(period: Period, namespace: string | null): Promise<PeriodReport> {
  const { prior } = period;
  const [coverage, daily, namespaces, records, cloudwatch] = await Promise.all([
    part('coverage', async () => buildCoverage(await rowsOf(coverageSql(period)), period)),
    part('daily', async () => buildDaily(await rowsOf(dailySql(period, namespace)), period)),
    part('namespaces', async () => buildNamespaces(await rowsOf(namespacesSql(period, namespace)), period)),
    part('pairs', async () => {
      const [now, before] = await Promise.all([
        rowsOf(pairsSql(period, namespace)), prior && rowsOf(pairsSql(prior, namespace)),
      ]);
      return readPairs(now, before, period);
    }),
    namespace !== null ? 'scoped' as const : part('cloudwatch', async () => {
      const minutes = (period.days + (prior?.days ?? 0)) * 1440;
      const now = startMs(addDays(period.to, 1));
      return buildCloudWatch(await getNfmMetrics(minutes, { periodSeconds: 3600, now, whole: true }), period);
    }),
  ]);
  return {
    period, namespace, madeAt: Date.now(), coverage, daily, namespaces,
    pairs: records && buildPairs(records), actions: records && findActions(records, period), cloudwatch,
  };
}

const complete = (r: PeriodReport) => Object.entries(r).every(([key, value]) => value !== null || key === 'namespace');

export function loadReport(period: Period, namespace: string | null): Promise<PeriodReport> {
  const key = [period.type, period.from, period.to, namespace ?? ''].join('|');
  const known = kept.get(key);
  const report = known ?? makeReport(period, namespace);
  kept.delete(key);
  kept.set(key, report);
  if (!known) {
    const forget = () => { if (kept.get(key) === report) kept.delete(key); };
    report.then((r) => { if (!complete(r)) forget(); }, forget);
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  }
  return report;
}
