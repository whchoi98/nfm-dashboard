'use client';
// The steps of a flow, to choose one or to play them one after the other.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Pause, Play } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { FLOWS, type FlowId } from '@/lib/system-map/map';
import type { MapView } from '@/lib/system-map/state';
import { StateLabel, breakable, namesState, textOf } from './segment';

const PLAY_MS = 2600;

/** Give it a key of the flow and its request, so that a new one ends the playback. `onSelect` has to be stable while playing. */
export function StepStrip({ flow, view, step, onSelect }: {
  flow: FlowId; view: MapView; step: string; onSelect: (id: string) => void;
}) {
  const { t } = useLanguage();
  const { steps } = FLOWS[flow];
  const last = steps.length - 1;
  const index = steps.findIndex((s) => s.id === step);
  const [playing, setPlaying] = useState(false);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      onSelect(steps[index + 1].id);
      if (index + 1 === last) setPlaying(false);
    }, PLAY_MS);
    return () => clearTimeout(timer);
  }, [playing, index, last, steps, onSelect]);

  const play = () => {
    onSelect(steps[index === last ? 0 : index].id);
    setPlaying(true);
  };
  const choose = (i: number) => {
    setPlaying(false);
    onSelect(steps[i].id);
  };
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const target = e.key === 'ArrowRight' ? Math.min(i + 1, last) : e.key === 'ArrowLeft' ? Math.max(i - 1, 0) : null;
    if (target === null) return;
    e.preventDefault();
    choose(target);
    buttons.current[target]?.focus();
  };

  const PlayIcon = playing ? Pause : Play;
  return (
    <div className="flex flex-col gap-2 md:flex-row">
      <ol aria-label={t('system.steps.label')} className="flex min-w-0 flex-1 flex-col gap-2 md:flex-row">
        {steps.map((s, i) => {
          const { state, value, note } = view.steps[s.id];
          const current = i === index;
          return (
            <li key={s.id} className="min-w-0 flex-1">
              <button
                ref={(el) => { buttons.current[i] = el; }}
                type="button"
                aria-current={current ? 'step' : undefined}
                onClick={() => choose(i)}
                onKeyDown={(e) => onKeyDown(e, i)}
                className={`flex h-full w-full flex-col gap-1 rounded-lg border px-3 py-2 text-left ${
                  current
                    ? 'border-ink bg-white ring-1 ring-ink dark:border-white dark:bg-white/10 dark:ring-white'
                    : 'border-black/10 hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10'
                }`}
              >
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                  <span className="text-ink/60 tabular-nums dark:text-white/60">{i + 1}</span>
                  <span>{t(s.labelKey)}</span>
                  {namesState(view.steps[s.id]) ? <StateLabel state={state} /> : null}
                </span>
                {value ? <span className="text-sm tabular-nums [overflow-wrap:anywhere]">{breakable(textOf(t, value))}</span> : null}
                {note ? <span className="text-xs text-ink/70 dark:text-white/70">{textOf(t, note)}</span> : null}
              </button>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        onClick={playing ? () => setPlaying(false) : play}
        className="flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-black/10 px-4 text-sm font-medium text-ink/70 hover:bg-black/5 dark:border-white/15 dark:text-white/70 dark:hover:bg-white/10"
      >
        <PlayIcon size={16} strokeWidth={1.5} aria-hidden />
        {t(playing ? 'system.pause' : 'system.play')}
      </button>
    </div>
  );
}
