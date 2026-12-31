'use client';
// What the selected step does, what was read for it, where and when.
import { Card } from '@/components/ui/Controls';
import { clockTime } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { FLOWS, type FlowId, type NodeId } from '@/lib/system-map/map';
import type { MapView } from '@/lib/system-map/state';
import { StateLabel, breakable, nodeName, textOf } from './segment';

/** The steps of the collection that do not come from its record. */
const OTHER_SOURCES: Record<string, string> = { archive: 'metrics', judge: 'incidents', notify: 'incidents' };
const sourceKey = (flow: FlowId, step: string) =>
  `system.source.${flow === 'collect' ? OTHER_SOURCES[step] ?? 'record' : flow}`;

/** `at`: when the collection was read or the request was sent; null while there is no answer or request. */
export function StepDetail({ flow, view, step, at }: {
  flow: FlowId; view: MapView; step: string; at: string | null;
}) {
  const { t } = useLanguage();
  const { steps } = FLOWS[flow];
  const index = steps.findIndex((s) => s.id === step);
  const { labelKey, bodyKey, nodes } = steps[index];
  const { state, value, note } = view.steps[step];
  // A part shows a value of the first step it belongs to; the browser, of the step that brings the answer back to it.
  const ownStep = (id: NodeId) =>
    (id === 'browser' && steps.find((s) => s.backwards)) || steps.find((s) => s.nodes.includes(id));
  const facts: [string, string][] = [
    ...nodes.filter((id) => ownStep(id) === steps[index]).flatMap((id): [string, string][] => {
      const text = textOf(t, view.nodes[id].value);
      return text ? [[nodeName(t, id), text]] : [];
    }),
    [t('system.detail.source'), t(sourceKey(flow, step))],
    ...(at ? [[t(flow === 'collect' ? 'system.detail.checkedAt' : 'system.detail.sentAt'), clockTime(at)] as [string, string]] : []),
  ];

  return (
    <Card testId="step-detail" title={`${index + 1}. ${t(labelKey)}`} action={<StateLabel state={state} />}>
      {value || note ? (
        <p className="mb-2 text-sm font-medium">
          {breakable([textOf(t, value), textOf(t, note)].filter(Boolean).join(', '))}
        </p>
      ) : null}
      <p className="text-sm text-secondary">{t(bodyKey)}</p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {facts.map(([term, text]) => (
          <div key={term} className="contents">
            <dt className="text-muted">{term}</dt>
            <dd className="tabular-nums">{breakable(text)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
