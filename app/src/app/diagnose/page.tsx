'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Play, RefreshCw, TriangleAlert } from 'lucide-react';
import Markdown from '@/components/Markdown';
import PageHeader from '@/components/PageHeader';
import { Card, PrimaryButton, SecondaryButton } from '@/components/ui/Controls';
import { LensState } from '@/app/insights/tabs/shared';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { sendSse, sseErrorKey, type SseDone, type SseRequest } from '@/lib/use-sse';

// AI network diagnosis: streams /api/diagnose (topology + anomaly context →
// sonnet) as markdown; Regenerate re-runs with a different analytical angle.
export default function DiagnosePage() {
  const { t, lang } = useLanguage();
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const [meta, setMeta] = useState<Pick<SseDone, 'model' | 'elapsedMs'> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef<SseRequest | null>(null);

  useEffect(() => () => reqRef.current?.abort(), []);

  const run = (regenerate: boolean) => {
    if (running) return;
    setRunning(true);
    setOutput('');
    setMeta(null);
    setError(null);
    reqRef.current = sendSse('/api/diagnose', { lang, regenerate }, {
      onChunk: (c) => setOutput((prev) => prev + c.delta),
      onDone: (d) => {
        setOutput(d.content);
        setMeta({ model: d.model, elapsedMs: d.elapsedMs });
        setRunning(false);
      },
      onError: (e) => {
        // sendSse surfaces stable tokens ('unauthorized', 'HTTP <n>') —
        // localize them here, same mapping as ChatPanel.
        setError(t(sseErrorKey(e.message)));
        setRunning(false);
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        page="diagnose"
        title={t('diagnose.title')}
        actions={(
          <>
            {output || meta ? (
              <SecondaryButton data-testid="diagnose-regenerate" onClick={() => run(true)} disabled={running}>
                <RefreshCw size={16} strokeWidth={1.5} aria-hidden />
                {t('diagnose.regenerate')}
              </SecondaryButton>
            ) : null}
            <PrimaryButton testId="diagnose-run" onClick={() => run(false)} busy={running}>
              {running
                ? <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden />
                : <Play size={16} strokeWidth={1.5} aria-hidden />}
              {t('diagnose.run')}
            </PrimaryButton>
          </>
        )}
      />

      {error ? (
        <Card>
          <p role="alert" className="flex items-start gap-2 text-sm">
            <TriangleAlert size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden />
            {error}
          </p>
        </Card>
      ) : null}

      {output || running ? (
        <Card testId="diagnose-output">
          {output ? (
            <Markdown>{output}</Markdown>
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm text-muted">
              <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden />
              {t('diagnose.running')}
            </p>
          )}
          {meta ? (
            <p className="mt-4 border-t border-black/5 pt-3 text-xs text-muted dark:border-white/10">
              {t('diagnose.meta', { model: meta.model, sec: (meta.elapsedMs / 1000).toFixed(1) })}
            </p>
          ) : null}
        </Card>
      ) : error ? null : (
        <Card>
          <LensState loading={false} error={null} empty emptyLabel={t('diagnose.hint')}>{null}</LensState>
        </Card>
      )}
    </div>
  );
}
