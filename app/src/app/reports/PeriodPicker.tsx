'use client';

import { useState } from 'react';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import { PrimaryButton, Select } from '@/components/ui/Controls';
import { calendarMonth } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { ARCHIVE_START, closedMonths, closedWeeks, lastClosedDay, type Days, type PeriodType, type ReportQuery } from '@/lib/report/period';
import { daySpan } from '@/lib/report/text';

/** What the link of a report says; everything is optional there. */

const TYPES: PeriodType[] = ['week', 'month', 'custom'];
const dateLabelCls = 'flex max-w-full flex-col gap-1 text-xs font-medium text-muted';
const dateFieldCls =
  'h-9 max-w-full rounded-lg border border-black/10 bg-white px-2.5 text-xs text-ink outline-none focus:border-chartViolet dark:border-white/15 dark:bg-ink dark:text-white dark:[color-scheme:dark]';

/** Only closed periods can be chosen. `period` is the one on screen; null when the link has a wrong one. */
export default function PeriodPicker({ query, period, namespaces, now, onChange }: {
  query: ReportQuery;
  period: Days | null;
  namespaces: string[];
  now: number;
  onChange: (query: ReportQuery) => void;
}) {
  const { t, lang } = useLanguage();
  const type = TYPES.find((name) => name === (query.type ?? 'week'));
  const { cluster, ns } = query;
  const lists = { week: closedWeeks(now), month: closedMonths(now) };

  const chooseType = (next: string) => {
    if (next !== 'custom') return onChange({ type: next, from: lists[next as 'week' | 'month'][0]?.from, cluster, ns });
    const { from, to } = period ?? lists.week[0];
    onChange({ type: next, from, to, cluster, ns });
  };

  return (
    <div data-testid="report-controls" className="flex flex-wrap items-end gap-3">
      <Select
        label={t('reports.type')}
        value={type ?? ''}
        onChange={chooseType}
        options={TYPES.map((value) => ({ value, label: t(`reports.type.${value}`) }))}
        allLabel={type ? undefined : t('reports.choose')}
      />
      {(type === 'week' || type === 'month') && (
        <Select
          label={t(`reports.${type}`)}
          value={period?.from ?? ''}
          onChange={(from) => from && onChange({ type, from, cluster, ns })}
          options={lists[type].map((d) => ({
            value: d.from, label: type === 'week' ? daySpan(d, { t, lang }) : calendarMonth(d.from, lang),
          }))}
          allLabel={period ? undefined : t('reports.choose')}
        />
      )}
      {type === 'custom' && (
        <ChosenDates
          key={`${query.from} ${query.to}`}
          from={query.from ?? ''}
          to={query.to ?? ''}
          last={lastClosedDay(now)}
          onSubmit={(from, to) => onChange({ type, from, to, cluster, ns })}
        />
      )}
      <ClusterSelect value={cluster ?? 'all'} onChange={(name) => onChange({ ...query, cluster: name === 'all' ? undefined : name })} />
      <Select
        label={t('reports.namespace')}
        value={ns ?? ''}
        onChange={(name) => onChange({ ...query, ns: name || undefined })}
        options={[...new Set(ns ? [...namespaces, ns] : namespaces)].sort().map((name) => ({ value: name, label: name }))}
        allLabel={t('reports.allNamespaces')}
      />
    </div>
  );
}

/** With a button, because every report reads two periods of the archive and a date is typed in parts. */
function ChosenDates({ from: start, to: end, last, onSubmit }: {
  from: string; to: string; last: string; onSubmit: (from: string, to: string) => void;
}) {
  const { t } = useLanguage();
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(end);
  const field = (label: string, value: string, set: (v: string) => void) => (
    <label className={dateLabelCls}>
      {label}
      <input type="date" value={value} min={ARCHIVE_START} max={last} onChange={(e) => set(e.target.value)} className={dateFieldCls} />
    </label>
  );
  // noValidate: the page explains a wrong period in the language of the app.
  return (
    <form noValidate className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); onSubmit(from, to); }}>
      {field(t('reports.from'), from, setFrom)}
      {field(t('reports.to'), to, setTo)}
      <PrimaryButton type="submit">{t('reports.make')}</PrimaryButton>
    </form>
  );
}
