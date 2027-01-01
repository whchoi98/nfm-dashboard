'use client';

// /reports: the report of a closed week, month or chosen dates (ADR-017). The link has the period, the
// cluster and the namespace, so it opens the same document again. /api/reports/period has the numbers; the page,
// the Markdown file, the CSV files and the PDF are made of them here, in the language of the app.
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Download, Printer } from 'lucide-react';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { SecondaryButton } from '@/components/ui/Controls';
import { downloadText } from '@/lib/csv';
import { calendarDay } from '@/lib/format';
import { currentFilters, saveFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { reportMarkdown } from '@/lib/report/markdown';
import { ARCHIVE_START, parsePeriod, PeriodError, reportQuery, type Period, type ReportQuery } from '@/lib/report/period';
import { fileName, hasNothing, words } from '@/lib/report/text';
import type { PeriodReport } from '@/lib/report/types';
import { usePolling } from '@/lib/use-polling';
import PeriodPicker from './PeriodPicker';
import ReportDocument from './ReportDocument';

const DAY_MS = 86_400_000;
/** What the server says about a wrong link; every other error is one sentence. */
const CODES = ['format', 'start', 'length', 'open', 'archive', 'namespace', 'cluster'];

const queryText = (query: ReportQuery) =>
  new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();

function readPeriod(query: ReportQuery, now: number): Period | PeriodError['code'] {
  try {
    return parsePeriod(query, now);
  } catch (e) {
    if (e instanceof PeriodError) return e.code;
    throw e;
  }
}

export default function ReportsPage() {
  return <Suspense><Reports /></Suspense>; // for useSearchParams
}

function Reports() {
  const { t, lang } = useLanguage();
  const params = useSearchParams();
  const value = (name: string) => params.get(name) || undefined;
  // The closed periods depend on the clock, so the server leaves them to the browser.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // A link that names a period opens the same report for everybody: without a cluster it is about all of them.
  const named = value('type') !== undefined && value('from') !== undefined;
  const chosen = value('cluster') ?? (mounted && !named ? currentFilters().cluster : 'all');
  const query: ReportQuery = {
    type: value('type'), from: value('from'), to: value('to'), cluster: chosen === 'all' ? undefined : chosen, ns: value('ns'),
  };
  const now = mounted ? Date.now() : null;
  const read = now === null ? null : readPeriod(query, now);
  const period = typeof read === 'string' ? null : read;

  // As in useAnalyticsFilters: the link changes at once and useSearchParams follows.
  const writeLink = (next: ReportQuery) => window.history.replaceState(null, '', `${window.location.pathname}?${queryText(next)}`);
  // A link that names no period would open another document next week, so it gets the one on screen.
  useEffect(() => {
    if (period && !named) writeLink({ type: period.type, from: period.from, cluster: query.cluster, ns: query.ns });
  });
  // The pages that the document links to show the same cluster.
  useEffect(() => {
    if (mounted) saveFilters({ cluster: chosen });
  }, [mounted, chosen]);

  // A closed period does not change, so it is asked for once; the refresh button asks again.
  const { data, error } = usePolling<PeriodReport>(
    period && `/api/reports/period?${queryText(reportQuery({ period, cluster: query.cluster ?? null, namespace: query.ns ?? null }))}`, DAY_MS);
  const nothing = data && hasNothing(data) ? t('reports.nothing', { name: data.cluster ?? '' }) : null;
  const w = useMemo(() => (data && !hasNothing(data) ? words(data, t, lang) : null), [data, t, lang]);

  // The list stays while the next report is made.
  const [namespaces, setNamespaces] = useState<string[]>([]);
  useEffect(() => {
    if (data?.namespaces) setNamespaces(data.namespaces.options);
  }, [data]);

  // The browser offers the title of the page as the name of the PDF.
  const name = data && fileName(data);
  useEffect(() => {
    if (!name) return;
    let title = document.title;
    const before = () => { title = document.title; document.title = name; };
    const after = () => { document.title = title; };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [name]);

  const problem = typeof read === 'string' ? read : error && (CODES.includes(error) ? error : 'other');

  return (
    <div data-testid="reports-page" className="flex flex-col gap-4">
      <PageHeader
        page="reports"
        title={t('reports.title')}
        actions={(
          <>
            <AnalyzeButton topic="reports" report={w ? reportQuery(w.report) : undefined}
              unavailable={w ? undefined : nothing ?? t('analyze.unavailable.reports')} />
            <SecondaryButton disabled={!w} onClick={() => w && downloadText(`${fileName(w.report)}.md`, reportMarkdown(w), 'text/markdown')}>
              <Download size={16} strokeWidth={1.5} aria-hidden />
              {t('reports.downloadMd')}
            </SecondaryButton>
            <SecondaryButton disabled={!w} onClick={() => window.print()} title={t('reports.printHint')}>
              <Printer size={16} strokeWidth={1.5} aria-hidden />
              {t('reports.print')}
            </SecondaryButton>
          </>
        )}
      />
      {now !== null && (
        <PeriodPicker
          query={query}
          period={period}
          namespaces={namespaces}
          now={now}
          onChange={writeLink}
        />
      )}
      {problem && <p role="alert" className="text-sm">{t(`reports.error.${problem}`, { day: calendarDay(ARCHIVE_START, lang, { year: true }) })}</p>}
      {nothing && <p role="status" className="text-sm">{nothing}</p>}
      {w && now !== null ? <ReportDocument words={w} now={now} /> : !problem && !nothing && (
        <div role="status" className="ui-card mx-auto flex w-full max-w-5xl flex-col gap-3 sm:p-8">
          <p className="text-sm text-secondary">{t('reports.making')}</p>
          <div className="ui-skeleton h-3 w-2/5" aria-hidden />
          <div className="ui-skeleton h-3 w-full" aria-hidden />
          <div className="ui-skeleton h-3 w-4/5" aria-hidden />
        </div>
      )}
    </div>
  );
}
