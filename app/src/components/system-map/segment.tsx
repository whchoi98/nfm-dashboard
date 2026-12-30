'use client';
// How the state and the value of a part read in words, shared by the drawing and the lists.
import StatusPill from '@/components/cards/StatusPill';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { NODES, type NodeId } from '@/lib/system-map/map';
import type { SegmentState, SegmentText, StepView } from '@/lib/system-map/state';

type T = (key: string, vars?: Record<string, string | number>) => string;

const LABEL_KEYS = new Map(NODES.map((n) => [n.id, n.labelKey]));
export const nodeName = (t: T, id: NodeId) => t(LABEL_KEYS.get(id)!);
export const textOf = (t: T, text: SegmentText | null) => (text ? t(text.key, text.vars) : null);
/** A text that may break after an underscore, the only good place in a long tool name. */
export const breakable = (text: string | null) =>
  text?.split(/(?<=_)/).flatMap((part, i) => (i ? [<wbr key={i} />, part] : [part]));
export const stateWord = (t: T, state: SegmentState) => t(`system.state.${state}`);

/** Whether a step has to name its state: a value alone says that it is in order. */
export const namesState = ({ state, value }: StepView) => state !== 'ok' || value === null;

/** A step in one line: its state, its value and its note. */
export const stepSummary = (t: T, step: StepView) =>
  [namesState(step) ? stateWord(t, step.state) : null, textOf(t, step.value), textOf(t, step.note)]
    .filter(Boolean).join(', ');

/** The STATUS color of the states that have one; words, borders and lines tell the others apart. */
export const STATE_STATUS: Partial<Record<SegmentState, 'warn' | 'danger'>> = { delayed: 'warn', failed: 'danger' };

export function StateLabel({ state }: { state: SegmentState }) {
  const { t } = useLanguage();
  const status = STATE_STATUS[state];
  return status
    ? <StatusPill status={status} label={stateWord(t, state)} />
    : <span className="text-xs text-ink/70 dark:text-white/70">{stateWord(t, state)}</span>;
}
