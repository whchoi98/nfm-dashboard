'use client';
// The system map: which services the dashboard consists of and how its data flows are doing now.
import { useState } from 'react';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { AskLog, AskPanel } from '@/components/system-map/AskPanel';
import { CycleBars } from '@/components/system-map/CycleBars';
import { RoleList } from '@/components/system-map/RoleList';
import { SegmentTable } from '@/components/system-map/SegmentTable';
import { StepDetail } from '@/components/system-map/StepDetail';
import { StepStrip } from '@/components/system-map/StepStrip';
import { SystemMap } from '@/components/system-map/SystemMap';
import { TracePanel } from '@/components/system-map/TracePanel';
import { Card } from '@/components/ui/Controls';
import TabList from '@/components/ui/TabList';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { FLOWS, type FlowId } from '@/lib/system-map/map';
import {
  askState, collectState, traceState, type AskEvent, type SystemPayload, type TraceInput,
} from '@/lib/system-map/state';
import { usePolling } from '@/lib/use-polling';

const PANEL_ID = 'system-flow-panel';
const POLL_MS = 60_000;
const tabId = (flow: FlowId) => `system-tab-${flow}`;

export default function SystemPage() {
  const { t } = useLanguage();
  const [flow, setFlow] = useState<FlowId>('collect');
  // null until the visitor chooses a step: the drawing then shows the whole flow alike.
  const [picked, setPicked] = useState<string | null>(null);
  const [trace, setTrace] = useState<TraceInput>({ status: 'idle' });
  const [events, setEvents] = useState<AskEvent[]>([]);
  const [sentAt, setSentAt] = useState<{ trace?: string; ask?: string }>({});
  const polling = usePolling<SystemPayload>('/api/system', POLL_MS, true, 2 * POLL_MS);
  // usePolling keeps the last answer after a failure, also when it is too old: it says nothing about now.
  const failed = polling.error !== null;
  const system = failed ? null : polling.data;
  const collecting = flow === 'collect';

  const view = collecting ? collectState(system, failed)
    : flow === 'trace' ? traceState(trace)
    : askState(events);
  const step = picked ?? FLOWS[flow].steps[0].id;
  const sent = collecting ? undefined : sentAt[flow];

  /** A chosen step would dim most of what the new request goes through. */
  const started = (which: 'trace' | 'ask') => {
    setPicked(null);
    setSentAt((times) => ({ ...times, [which]: new Date().toISOString() }));
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader page="system" title={t('nav.system')} actions={<AnalyzeButton topic="system" />} />
      <TabList
        items={Object.values(FLOWS).map(({ id, labelKey }) => ({ id, label: t(labelKey) }))}
        selected={flow}
        onSelect={(next) => {
          setFlow(next);
          setPicked(null);
        }}
        label={t('system.flow.label')}
        tabId={tabId}
        panelId={PANEL_ID}
      />
      <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(flow)} className="flex flex-col gap-4">
        {/* Hidden, not removed: a request goes on while another flow is shown and ends with the page. */}
        <div hidden={flow !== 'trace'}>
          <TracePanel
            input={trace}
            onChange={(next) => {
              if (next.status === 'running') started('trace');
              setTrace(next);
            }}
          />
        </div>
        <div hidden={flow !== 'ask'}>
          <AskPanel
            events={events}
            onChange={(next) => {
              if (next.length === 1) started('ask');
              setEvents(next);
            }}
          />
        </div>
        <Card>
          <div className="flex flex-col gap-4">
            <div className="relative">
              {/* In a free place of the drawing, so that nothing moves when the first answer comes. */}
              {collecting && !system ? (
                <p role="status" className="pointer-events-none absolute left-0 top-[31%] text-sm text-secondary">
                  {t(polling.error === 'unauthorized' ? 'chat.errAuth' : failed ? 'system.notice.failed' : 'common.loading')}
                </p>
              ) : null}
              <SystemMap flow={flow} view={view} step={picked} />
            </div>
            <StepStrip key={`${flow} ${sent}`} flow={flow} view={view} step={step} onSelect={setPicked} />
          </div>
        </Card>
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <StepDetail flow={flow} view={view} step={step} at={(collecting ? system?.checkedAt : sent) ?? null} />
            {collecting && system ? (
              <Card title={t('system.cycles.title')}>
                <CycleBars history={system.history} />
              </Card>
            ) : null}
            {flow === 'ask' ? <AskLog events={events} /> : null}
          </div>
          <SegmentTable flow={flow} view={view} />
        </div>
      </div>
      <RoleList />
    </div>
  );
}
