'use client';

import { ChartNoAxesCombined } from 'lucide-react';
import { SecondaryButton } from '@/components/ui/Controls';
import { analyzeInChat } from '@/lib/chat-launcher';
import { pageQuestion, type PageContext, type PageTopic } from '@/lib/chat/page-analysis';
import { useLanguage } from '@/lib/i18n/LanguageContext';

/** Beside the title of a page: opens the chat and sends the question of this page with its filters. */
export default function AnalyzeButton({ topic, unavailable, ...context }: PageContext & {
  topic: PageTopic;
  /** Why there is nothing to analyze yet. */
  unavailable?: string;
}) {
  const { t } = useLanguage();
  const { question, hint } = pageQuestion(t, topic, context);
  return (
    <SecondaryButton data-testid="page-analyze" disabled={unavailable !== undefined} title={unavailable ?? question}
      onClick={() => analyzeInChat(question, hint)}>
      <ChartNoAxesCombined size={16} strokeWidth={1.5} aria-hidden />
      {t('analyze.button')}
    </SecondaryButton>
  );
}
