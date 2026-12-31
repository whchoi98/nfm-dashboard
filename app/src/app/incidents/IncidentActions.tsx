'use client';
// What a person can do with an incident: take it, mark it as known, write a note (ADR-021).
import { useId, useState, type FormEvent } from 'react';
import { PrimaryButton, SecondaryButton } from '@/components/ui/Controls';
import { formatInteger, koreanMinute } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { isKnown, koreanDay } from '@/lib/incidents/delivery';
import { KNOWN_MAX_DAYS, NOTE_MAX, type IncidentAction, type IncidentDetail } from '@/lib/incidents/types';

const DAY = 86_400_000;
const KNOWN_DAYS = 7;
const dayAhead = (days: number) => koreanDay(new Date(Date.now() + days * DAY).toISOString());

/** Resolves to whether it was saved. */
type Send = (action: IncidentAction) => Promise<boolean>;

const fieldCls = 'rounded-lg border border-black/10 bg-white px-2.5 text-sm text-ink outline-none focus:border-chartViolet dark:border-white/15 dark:bg-ink dark:text-white';

export function ActionError({ text }: { text: string | null }) {
  return text ? <p role="alert" className="text-sm font-medium">{text}</p> : null;
}

/** Take, release and the mark of a known problem. */
export function IncidentActions({ detail: { incident, owner, known }, send }: { detail: IncidentDetail; send: Send }) {
  const { t } = useLanguage();
  const [day, setDay] = useState<string | null>(null);
  const all = isKnown(known, incident.targets.map((x) => x.key), incident.kinds, new Date().toISOString());
  // The mark that ends first says how long all of them hold.
  const first = [...known].sort((a, b) => a.until.localeCompare(b.until))[0];

  const mark = async (e: FormEvent) => {
    e.preventDefault();
    // To the end of that day in Korea, but the limit is counted from now.
    const until = Math.min(Date.parse(`${day}T23:59:59+09:00`), Date.now() + KNOWN_MAX_DAYS * DAY);
    if (await send({ action: 'known', until: new Date(until).toISOString() })) setDay(null);
  };

  return (
    <>
      {first ? <p className="w-full text-sm">{t(`incidents.known.${all ? 'all' : 'part'}`, { until: koreanMinute(first.until), by: first.by })}</p> : null}
      <SecondaryButton onClick={() => send({ action: 'take' })}>{t(owner ? 'incidents.act.takeOver' : 'incidents.act.take')}</SecondaryButton>
      {owner ? <SecondaryButton onClick={() => send({ action: 'release' })}>{t('incidents.act.release')}</SecondaryButton> : null}
      {first ? <SecondaryButton onClick={() => send({ action: 'unknown' })}>{t('incidents.act.unknown')}</SecondaryButton> : null}
      {!all && day === null ? <SecondaryButton onClick={() => setDay(dayAhead(KNOWN_DAYS))}>{t('incidents.act.known')}</SecondaryButton> : null}
      {day !== null ? (
        <form onSubmit={mark} className="flex w-full flex-col gap-2 rounded-lg border border-[var(--ui-border)] p-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted">
            {t('incidents.act.until')}
            <input type="date" required value={day} min={dayAhead(0)} max={dayAhead(KNOWN_MAX_DAYS)} onChange={(e) => setDay(e.target.value)} className={`${fieldCls} h-9 w-44`} />
          </label>
          <p className="text-xs text-secondary">{t('incidents.act.knownHint')}</p>
          <div className="flex gap-2">
            <PrimaryButton type="submit">{t('incidents.act.mark')}</PrimaryButton>
            <SecondaryButton onClick={() => setDay(null)}>{t('incidents.act.cancel')}</SecondaryButton>
          </div>
        </form>
      ) : null}
    </>
  );
}

export function NoteForm({ send, error }: { send: Send; error: string | null }) {
  const { t, lang } = useLanguage();
  const [text, setText] = useState('');
  const id = useId();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await send({ action: 'note', text: text.trim() })) setText('');
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-2 border-t border-[var(--ui-border)] pt-4">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-semibold">{t('incidents.act.note')}</label>
        <span className="text-xs tabular-nums text-muted">{`${formatInteger(text.length, lang)}/${formatInteger(NOTE_MAX, lang)}`}</span>
      </div>
      <textarea id={id} value={text} maxLength={NOTE_MAX} rows={3} onChange={(e) => setText(e.target.value)} className={`${fieldCls} py-2`} />
      <ActionError text={error} />
      <div className="flex justify-end">
        <SecondaryButton type="submit" disabled={text.trim() === ''}>{t('incidents.act.saveNote')}</SecondaryButton>
      </div>
    </form>
  );
}
