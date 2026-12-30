'use client';
// The drawing as text: every part with its state in words and its value.
import { Card } from '@/components/ui/Controls';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { FLOWS, NODE_IDS, type FlowId } from '@/lib/system-map/map';
import type { MapView } from '@/lib/system-map/state';
import { StateLabel, breakable, nodeName, textOf } from './segment';

const headCls = 'py-1.5 text-left text-[11px] font-semibold text-ink/60 dark:text-white/60';

export function SegmentTable({ flow, view }: { flow: FlowId; view: MapView }) {
  const { t } = useLanguage();
  const { steps, optional } = FLOWS[flow];
  // In the order of the steps. The others are only named, below the table: not as unused, since the
  // tools of a question read some of them.
  const rows = [...new Set([...steps.flatMap((s) => s.nodes), ...optional])];
  const rest = NODE_IDS.filter((id) => !rows.includes(id));

  return (
    <Card testId="segment-table" title={t('system.table.title')}>
      <table className="ui-table-dense w-full text-sm">
        <thead>
          <tr>
            <th scope="col" className={headCls}>{t('system.table.segment')}</th>
            <th scope="col" className={`${headCls} pl-3`}>{t('system.table.state')}</th>
            <th scope="col" className={`${headCls} pl-3`}>{t('common.value')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((id) => {
            const { state, value } = view.nodes[id];
            return (
              <tr key={id}>
                <th scope="row" className="py-1.5 text-left font-medium">{nodeName(t, id)}</th>
                <td className="w-px whitespace-nowrap py-1.5 pl-3"><StateLabel state={state} /></td>
                <td className="w-[36%] py-1.5 pl-3 tabular-nums [overflow-wrap:anywhere]">
                  {optional.includes(id) ? t('system.optional') : breakable(textOf(t, value))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-ink/70 dark:text-white/70">
        {`${t('system.table.rest')}: ${rest.map((id) => nodeName(t, id)).join(', ')}`}
      </p>
    </Card>
  );
}
