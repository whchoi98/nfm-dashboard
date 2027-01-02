'use client';

import { ClipboardList, Download } from 'lucide-react';
import { useState } from 'react';
import ToolDialog, { CopyText } from '@/components/ui/ToolDialog';
import { downloadText } from '@/lib/csv';
import { koreanMinute } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { T } from '@/lib/i18n/translate';
import { kindsText } from '@/lib/incidents/text';
import { INCIDENT_STATES, type IncidentRow, type JudgeStatus } from '@/lib/incidents/types';
import { judgeIsLate } from '@/lib/incidents/view';

interface HandoffProps {
  rows: IncidentRow[];
  judge: JudgeStatus;
  scope: string[];
}

const line = (s: string) => s.replace(/\p{Cc}+/gu, ' ');

/** Snapshot the visible table once. No private notes, chat messages or extra data reads. */
function handoffText(t: T, { rows, judge, scope }: HandoffProps, now: number, origin: string) {
  const counts = INCIDENT_STATES.map((state) =>
    t(`incidents.summary.${state}`, { n: rows.filter((row) => row.state === state).length }));
  const unassigned = rows.filter((row) => row.state === 'active' && !row.owner).length;
  const heading = [
    t('handoff.created', { time: koreanMinute(now) }) + ' (KST)',
    t('incidents.summary.basis', { time: koreanMinute(judge.cycleTs) }),
    judgeIsLate(judge, now) ? t('handoff.outdated') : '',
    [t('handoff.scope'), ...scope.map(line)].join(' / '),
    [...counts, t('handoff.summary', { n: unassigned })].join(', '),
  ].filter(Boolean).join('\n');

  const details = rows.map((row, i) => {
    const extra = row.outcome === 'notReturned' || row.outcome === 'unread'
      ? t(`incidents.${row.outcome}`) : row.noTraffic ? t('incidents.noTraffic') : '';
    return [
      String(i + 1) + '. ' + [t(`incidents.state.${row.state}`), extra, row.targets.map((x) => line(x.name)).join(', '),
        row.clusters.map(line).join(', ')].filter(Boolean).join(' / '),
      [kindsText(t, row.kinds), row.owner ? t('incidents.summary.owner', { name: line(row.owner) }) : t('incidents.summary.noOwner'),
        t('handoff.recurrence', { count: row.restarts, nth: row.nth })].join(', '),
      [t('incidents.row.start') + ' ' + koreanMinute(row.start), t('incidents.col.last') + ' ' + koreanMinute(row.last),
        row.endedAt ? t('incidents.col.ended') + ' ' + koreanMinute(row.endedAt) : ''].filter(Boolean).join(', '),
      origin + '/incidents?id=' + encodeURIComponent(row.id),
    ].join('\n');
  });
  return [heading, ...details].join('\n\n');
}

export default function Handoff(props: HandoffProps) {
  const { t } = useLanguage();
  const [snapshot, setSnapshot] = useState<{ text: string; count: number; file: string } | null>(null);
  function prepare() {
    const now = Date.now();
    setSnapshot({
      text: handoffText(t, props, now, window.location.origin),
      count: props.rows.length,
      file: 'nfm-handoff-' + koreanMinute(now).replace(/\D/g, '') + '.txt',
    });
  }
  return (
    <>
      <button type="button" className="ui-outline inline-flex min-h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium"
        onClick={prepare} aria-haspopup="dialog" disabled={!props.rows.length || !props.judge.cycleTs}>
        <ClipboardList size={16} aria-hidden />{t('handoff.open')}
      </button>
      {snapshot ? (
        <ToolDialog title={t('handoff.open')} onClose={() => setSnapshot(null)}>
          <p className="text-[13px] leading-5 text-secondary">{t('handoff.preview', { n: snapshot.count })}</p>
          <CopyText label={t('handoff.copy')} text={snapshot.text} preview />
          <button type="button" className="ui-action inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3 font-medium"
            onClick={() => downloadText(snapshot.file, snapshot.text, 'text/plain;charset=utf-8')}>
            <Download size={16} aria-hidden />{t('handoff.download')}
          </button>
        </ToolDialog>
      ) : null}
    </>
  );
}
