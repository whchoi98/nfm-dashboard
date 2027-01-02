'use client';
// The targets of /anomalies and /alerts under the name of their cluster: ten per cluster, the rest on request.
import { useId, useState } from 'react';
import { Severity } from '@/app/home/signals';
import { ShowAll } from '@/components/ShowMore';
import { groupByCluster } from '@/lib/analytics/target-groups';
import { withoutCluster } from '@/lib/cluster-name';
import { useLanguage } from '@/lib/i18n/LanguageContext';

const FIRST_ROWS = 10;

interface Target { key: string; severity: 'critical' | 'warn'; clusters?: string[] }

/** The columns that the cells of a row (TargetCells) share with the other rows of its list. */
const listCls =
  'grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 divide-y divide-black/5 dark:divide-white/10 lg:grid-cols-[auto_minmax(0,2fr)_minmax(0,3fr)_auto]';
export const targetRowCls = 'col-span-full grid grid-cols-subgrid items-center';

/** Severity, name and what was measured: side by side on wide screens, so that a long list stays short. */
export function TargetCells({ severity, name, lines }: { severity: Target['severity']; name: string; lines: string[] }) {
  return (
    <>
      <span><Severity severity={severity} /></span>
      <span className="min-w-0 lg:contents">
        <span className="block truncate text-sm font-medium" title={name}>{name}</span>
        <span className="block min-w-0 text-xs tabular-nums text-secondary">
          {lines.map((line) => <span key={line} className="block break-words">{line}</span>)}
        </span>
      </span>
    </>
  );
}

export default function TargetGroups<T extends Target>({ items, cluster, children }: {
  items: T[];
  /** The chosen cluster or 'all'. */
  cluster: string;
  /** One row (li); `nameOf` leaves out the cluster that the heading or the filter says already. */
  children: (item: T, nameOf: (label: string) => string) => React.ReactNode;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const groups = groupByCluster(items);
  const headed = groups.length > 1;

  return (
    <div className="flex flex-col gap-5">
      {groups.map((g) => {
        const said = headed ? g.cluster : cluster === 'all' ? null : cluster;
        const expanded = open.has(g.key);
        const rows = expanded ? g.items : g.items.slice(0, FIRST_ROWS);
        const headingId = `${id}-${g.key}`;
        const counts = (['critical', 'warn'] as const)
          .map((s) => [t(`anomalies.severity.${s}`), g.items.filter((i) => i.severity === s).length] as const)
          .filter(([, n]) => n > 0);
        return (
          <div key={g.key} {...(headed ? { role: 'region', 'aria-labelledby': headingId } : {})}>
            {headed ? (
              <h3 className="mb-1 flex flex-wrap items-baseline gap-x-3 text-sm font-semibold">
                <span id={headingId}>{g.cluster ?? t(`group.${g.key}`)}</span>
                <span className="text-xs font-normal tabular-nums text-muted">{counts.map(([word, n]) => `${word} ${n}`).join(', ')}</span>
              </h3>
            ) : null}
            <ul className={listCls}>
              {rows.map((item) => children(item, (label) => (said ? withoutCluster(label, said) : label)))}
            </ul>
            <ShowAll
              rest={g.items.length - FIRST_ROWS}
              open={expanded}
              describedBy={headed ? headingId : undefined}
              onToggle={() => setOpen((s) => new Set(expanded ? [...s].filter((k) => k !== g.key) : [...s, g.key]))}
            />
          </div>
        );
      })}
    </div>
  );
}
