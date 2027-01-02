'use client';

// The document of /reports: what the screen shows is what the PDF has, without the buttons and links.
// No `dark:` classes here: its colors are the variables of globals.css, which the print rules turn back to light.
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Download } from 'lucide-react';
import StatusMark from '@/components/cards/StatusMark';
import { ratePerGb } from '@/lib/analytics/aggregate';
import { askInChat } from '@/lib/chat-launcher';
import { downloadText } from '@/lib/csv';
import { formatBytes, formatNumber, formatUsd } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { reportQuery } from '@/lib/report/period';
import { reportTables, tableCsv, type Table, type TableId } from '@/lib/report/tables';
import {
  actionDays, actionFacts, actionState, appendix, askText, carefulNote, changeText, costOf, daySpan, fileName, headerFacts,
  koreanTime, lackingNote, monthlyCost, monthlyNote, pairName, ratesOf, summaryLines, type Words,
} from '@/lib/report/text';
import type { Action, Compared } from '@/lib/report/types';
import { actionLink } from './action-link';
import DailyChart from './DailyChart';

const toolCls = 'inline-flex items-center gap-1 rounded text-xs font-medium text-secondary underline decoration-1 underline-offset-2 hover:decoration-2 print:hidden';

export default function ReportDocument({ words: w, now }: { words: Words; now: number }) {
  const { t, report } = w;
  const { daily, actions, period } = report;
  const tables = reportTables(w);
  const show = (...ids: TableId[]) => ids.map((id) => (
    <ReportTable key={id} table={tables[id]} file={fileName(report, id)} />
  ));
  const items = (id: 'problems' | 'changes') => (
    <ActionList table={tables[id]} actions={actions && actions[id]} w={w} now={now} />
  );
  const cautions = [carefulNote(w), lackingNote(w)].filter((note) => note !== null);
  const monthly = monthlyNote(w);
  // The head and foot of every printed page. Browsers without margin boxes print without them.
  const pages = `@page { size: A4; margin: 18mm 14mm 16mm;
    @top-left { content: "${t('report.title')}"; font: 8pt sans-serif; color: #555; }
    @top-right { content: "${daySpan(period, w)}"; font: 8pt sans-serif; color: #555; }
    @bottom-right { content: counter(page) " / " counter(pages); font: 8pt sans-serif; color: #555; } }`;

  return (
    <article data-testid="report-doc" className="report-print-root ui-card mx-auto flex w-full max-w-5xl flex-col gap-10 sm:p-8">
      <style>{pages}</style>
      <header className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">{t('report.title')}</h2>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          {headerFacts(w).map(({ label, value }) => (
            <div key={label} className="contents"><dt className="text-muted">{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
        {cautions.map((note) => (
          <p key={note} className="flex flex-wrap items-center gap-2 text-sm">
            <StatusMark status="warn" label={t('report.careful')}
              analysis={{ subject: t('report.title'), evidence: note, hint: { kind: 'report', report: reportQuery(report) } }} />{note}
          </p>
        ))}
      </header>

      <Section title={t('report.section.summary')}>
        <Stats w={w} />
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed">
          {summaryLines(w).map((line) => <li key={line}>{line}</li>)}
        </ul>
        {monthly && <p className="text-xs text-muted">{monthly}</p>}
      </Section>

      <Section title={t('report.section.actions')}>
        {items('problems')}
        {items('changes')}
      </Section>

      <Section title={t('report.section.traffic')}>
        {daily && <DailyChart title={t('report.chart.traffic')} days={daily.days} value={(c) => c.bytes} format={formatBytes} />}
        {show('categories', 'namespaces', 'traffic')}
      </Section>

      <Section title={t('report.section.reliability')}>
        {daily && (
          <div className="grid gap-6 md:grid-cols-2">
            {(['retransmissions', 'timeouts'] as const).map((metric) => (
              <DailyChart
                key={metric}
                title={t(`report.chart.${metric}`)}
                days={daily.days}
                value={(c) => (c.bytes > 0 ? ratePerGb(c[metric], c.bytes) : null)}
                format={(n) => formatNumber(n)}
              />
            ))}
          </div>
        )}
        {show('quality', 'retransmissions', 'timeouts')}
      </Section>

      <Section title={t('report.section.cost')}>
        {daily && <p className="text-sm">{t('report.cost.monthly', { value: formatUsd(monthlyCost(daily, period), t) })}</p>}
        {show('costCategories', 'cost')}
      </Section>

      <Section title={t('report.section.appendix')}>
        {appendix(w).map(({ title, lines }) => (
          <div key={title} className="flex flex-col gap-1.5">
            <h4 className="ui-section-title">{title}</h4>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed">
              {lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
        ))}
        {show('monitors', 'gaps', 'daily')}
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-6">
      <h3 className="pb-2 text-base font-semibold" style={{ borderBottom: '1px solid var(--ui-border)' }}>{title}</h3>
      {children}
    </section>
  );
}

/** The four numbers of the period, each with the prior one. */
function Stats({ w }: { w: Words }) {
  const { t, report: { daily } } = w;
  if (!daily) return null;
  const { totals } = daily;
  const { retransmissions, timeouts } = ratesOf(totals);
  const stats: { label: string; value: Compared<number | null>; format: (n: number) => string; rate?: boolean }[] = [
    { label: t('report.col.bytes'), value: { current: totals.current.bytes, prior: totals.prior && totals.prior.bytes }, format: formatBytes },
    { label: t('report.col.retransRate'), value: retransmissions, format: (n) => formatNumber(n), rate: true },
    { label: t('report.col.timeoutRate'), value: timeouts, format: (n) => formatNumber(n), rate: true },
    { label: t('report.stat.cost'), value: costOf(daily), format: (n) => formatUsd(n, t) },
  ];
  return (
    <dl data-testid="report-stats" className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
      {stats.map(({ label, value, format, rate }) => (
        <div key={label} className="flex min-w-0 flex-col gap-1">
          <dt className="text-xs font-medium text-muted">{label}</dt>
          <dd className="text-xl font-semibold tabular-nums">{value.current === null ? '—' : format(value.current)}</dd>
          {value.prior !== null && (
            <dd className="text-xs text-muted">
              {t('report.stat.prior', { prior: format(value.prior), change: changeText(value, w, { rate }) })}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function NotRead() {
  const { t } = useLanguage();
  return (
    <p className="text-sm">
      <span className="font-medium">{t('report.notRead')}</span>
      <span className="ml-2 text-muted print:hidden">{t('report.notReadHint')}</span>
    </p>
  );
}

function Heading({ table, file }: { table: Table; file: string }) {
  const { t } = useLanguage();
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h4 className="ui-section-title">{table.title}</h4>
      {table.rows.length > 0 && (
        <button
          type="button"
          className={toolCls}
          aria-label={t('reports.csv', { table: table.title })}
          // The mark tells Excel that the file is UTF-8.
          onClick={() => downloadText(`${file}.csv`, `\uFEFF${tableCsv(table)}`)}
        >
          <Download size={14} strokeWidth={1.5} aria-hidden />
          {t('reports.csvShort')}
        </button>
      )}
    </div>
  );
}

/** The names of a pair break anywhere, but on a phone the table scrolls before they get too narrow. */
function textCell(key: string): string {
  if (key === 'pair') return 'min-w-56 wrap-anywhere print:min-w-0';
  if (key === 'category') return 'sm:whitespace-nowrap';
  return /day/i.test(key) ? 'whitespace-nowrap' : 'wrap-break-word';
}

function ReportTable({ table, file }: { table: Table; file: string }) {
  const { columns, rows, missing, empty, note, total } = table;
  return (
    <div data-testid={`report-${table.id}`} className="flex min-w-0 break-inside-avoid flex-col gap-2">
      <Heading table={table} file={file} />
      {missing ? <NotRead /> : rows.length === 0 ? <p className="text-sm text-muted">{empty}</p> : (
        <>
          <div className="report-scroll overflow-x-auto">
            <table className="ui-table-dense w-full">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c.key} scope="col" className={`py-1.5 pr-4 align-bottom text-xs font-medium text-muted last:pr-0 ${c.numeric ? 'break-keep text-right sm:whitespace-nowrap' : 'text-left'}`}>
                      {c.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i} className={total && i === rows.length - 1 ? 'font-semibold' : undefined}>
                    {columns.map((c) => (
                      <td key={c.key} className={`py-1.5 pr-4 align-top last:pr-0 ${c.numeric ? 'whitespace-nowrap text-right tabular-nums' : textCell(c.key)}`}>
                        {row[c.key].text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {note && <p className="text-xs leading-relaxed text-muted">{note}</p>}
        </>
      )}
    </div>
  );
}

/** The action items as a list: their sentences do not fit into a table. The CSV file has them as rows. */
function ActionList({ table, actions, w, now }: { table: Table; actions: Action[] | null; w: Words; now: number }) {
  const { t, lang, report } = w;
  return (
    <div data-testid={`report-${table.id}`} className="flex min-w-0 flex-col gap-2">
      <Heading table={table} file={fileName(report, table.id)} />
      {actions === null ? <NotRead /> : actions.length === 0 ? <p className="text-sm text-muted">{table.empty}</p> : (
        <ol className="flex flex-col">
          {actions.map((a) => {
            const target = pairName(a, t);
            const link = actionLink(a, report.period, now, report.cluster);
            const times = [
              a.first !== null && t('report.action.span', { first: koreanTime(a.first, lang), last: koreanTime(a.last, lang) }),
              actionDays(a, w),
              a.pods > 0 && t('report.action.pods', { n: a.pods }),
            ].filter(Boolean).join(', ');
            return (
              <li key={target} className="flex flex-col gap-1 py-3 first:pt-1" style={{ borderBottom: '1px solid var(--ui-border-soft)' }}>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {a.severity !== 'info' && (
                    <StatusMark status={a.severity === 'critical' ? 'danger' : 'warn'} label={t(`anomalies.severity.${a.severity}`)}
                      analysis={{ subject: target, evidence: actionFacts(a, w).join(' '),
                        hint: { kind: 'report', report: reportQuery(report) } }} />
                  )}
                  <span className="wrap-anywhere text-sm font-semibold">{target}</span>
                  <span className="text-xs text-muted">{actionState(a, w)}</span>
                </p>
                <p className="text-sm leading-relaxed">{actionFacts(a, w).join(' ')}</p>
                {times && <p className="text-xs text-muted">{times}</p>}
                <p className="flex flex-wrap gap-x-4 gap-y-1 print:hidden">
                  <Link href={link.href} className={toolCls} aria-label={`${t('report.action.open', { page: t(`nav.${link.page}`) })}: ${target}`}>
                    {t('report.action.open', { page: t(`nav.${link.page}`) })}
                  </Link>
                  <button type="button" className={toolCls} aria-label={`${t('report.action.ask')}: ${target}`} onClick={() => askInChat(askText(a, w),
                    { kind: 'report', deep: true, exact: true, report: reportQuery(report) })}>
                    {t('report.action.ask')}
                  </button>
                </p>
              </li>
            );
          })}
        </ol>
      )}
      {table.note && <p className="text-xs leading-relaxed text-muted">{table.note}</p>}
    </div>
  );
}
