'use client';
import { Check, Copy, X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export default function ToolDialog({ title, onClose, children }: {
  title: string; onClose: () => void; children: ReactNode;
}) {
  const { t } = useLanguage();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);

  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="fixed m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-[var(--ui-border)] bg-[var(--ui-card)] text-[var(--ui-title)] backdrop:bg-black/40">
      <div className="[overflow-wrap:anywhere]">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-card)] px-4 py-2 sm:px-5">
          <h2 id={id} className="ui-section-title">{title}</h2>
          <button type="button" className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-[var(--ui-hover)]"
            aria-label={t('common.close')} onClick={onClose}><X size={18} aria-hidden /></button>
        </div>
        <div className="flex flex-col gap-4 p-4 text-sm sm:p-5">{children}</div>
      </div>
    </dialog>
  );
}

/** The same text is available for manual selection if the clipboard is blocked. */
export function CopyText({ text, label, preview = false }: { text: string; label: string; preview?: boolean }) {
  const { t } = useLanguage();
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (state === 'manual') {
      field.current?.focus();
      field.current?.select();
    }
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('manual');
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {preview || state === 'manual' ? (
        <textarea readOnly ref={field} value={text} aria-label={t('tools.preview')} rows={preview ? 12 : 3}
          className="max-h-[42dvh] w-full resize-y rounded-lg border border-[var(--ui-control-border)] bg-[var(--ui-canvas)] p-3 text-[13px] leading-5 text-secondary"/>
      ) : null}
      {state === 'manual' ? <p role="status" className="text-xs text-muted">{t('tools.manual')}</p> : null}
      <button type="button" onClick={copy} className="ui-outline inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium">
        {state === 'copied' ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
        <span aria-live="polite">{state === 'copied' ? t('tools.copied') : label}</span>
      </button>
    </div>
  );
}
