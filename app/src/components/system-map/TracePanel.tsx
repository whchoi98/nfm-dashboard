'use client';
// Sends one page load and measures it. The page holds the result, so that the drawing can show it.
import { useEffect, useRef } from 'react';
import { Card, PrimaryButton } from '@/components/ui/Controls';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { TraceInput, TracePayload } from '@/lib/system-map/state';

const TIMEOUT_MS = 30_000;
const FAILURE_KEYS = { auth: 'chat.errAuth', timeout: 'system.trace.timeout' };

/** Unmounting it aborts the request, so the page only hides it while another flow is shown. */
export function TracePanel({ input, onChange }: { input: TraceInput; onChange: (next: TraceInput) => void }) {
  const { t } = useLanguage();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, []);

  const send = async () => {
    const start = performance.now();
    const controller = new AbortController();
    request.current = controller;
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    onChange({ status: 'running' });
    let next: TraceInput;
    try {
      const res = await fetch('/api/system/trace', { cache: 'no-store', signal: controller.signal });
      if (res.ok) {
        const server = (await res.json()) as TracePayload;
        next = { status: 'done', totalMs: performance.now() - start, pop: res.headers.get('x-amz-cf-pop'), server };
      } else {
        next = { status: 'failed', reason: res.status === 401 ? 'auth' : undefined };
      }
    } catch {
      next = { status: 'failed', reason: controller.signal.aborted ? 'timeout' : undefined };
    }
    clearTimeout(timer);
    if (request.current === controller) onChange(next); // or the visitor has left the page
  };

  const message = input.status === 'done' ? t('system.trace.done', { ms: Math.round(input.totalMs) })
    : input.status === 'failed' ? t(input.reason ? FAILURE_KEYS[input.reason] : 'chat.errGeneric')
    : t(input.status === 'running' ? 'system.waiting' : 'system.trace.hint');

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PrimaryButton onClick={send} disabled={input.status === 'running'}>{t('system.trace.send')}</PrimaryButton>
        <p role="status" className="text-sm">{message}</p>
      </div>
    </Card>
  );
}
