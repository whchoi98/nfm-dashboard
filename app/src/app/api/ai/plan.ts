// How a question is answered: which figures come first, how long the answer gets and whether it
// needs tools. A button knows the kind of its question, otherwise the Decider is asked.
import { askDecider, deciderConfigured } from '@/lib/chat/decider';
import { MAX_QUESTION } from '@/lib/chat/scope';
import type { AnswerForm, ChatHint, ChatView, Decision, Figures } from '@/lib/chat/types';
import { readFigures } from './figures';

export interface Plan { form: AnswerForm; tools: boolean; figures: Figures | null }

/** The answer from before there were figures: the model looks up everything itself. */
const LOOK_UP_ALL: Plan = { form: 'full', tools: true, figures: null };

export async function planAnswer({ question, view, hint, detail, send, signal }: {
  question: string;
  /** null: a page from before there were figures, which would not show them. */
  view: ChatView | null;
  hint: ChatHint | null;
  /** "Analyze in detail": the same question again, with all tools. */
  detail: boolean;
  send: (event: 'status' | 'decision' | 'figures', data: unknown) => void;
  signal: AbortSignal;
}): Promise<Plan> {
  if (!view || question.length > MAX_QUESTION || (detail && !hint)) return LOOK_UP_ALL;
  let decision: Decision;
  if (hint) {
    decision = { by: 'rule', state: 'answered', kind: hint.kind, confidence: null, deep: hint.deep ?? false,
      resources: false, ms: null };
  } else {
    if (deciderConfigured()) send('status', { stage: 'deciding' });
    decision = await askDecider(question, signal);
  }
  send('decision', decision);

  const { kind } = decision;
  if (!kind || kind === 'none') return LOOK_UP_ALL;
  send('status', { stage: 'figures' });
  const result = await readFigures({ kind, question, view, focus: hint?.focus ?? [], report: hint?.report, exact: hint?.exact, deep: decision.deep, signal });
  signal.throwIfAborted();
  send('figures', result);
  const { figures } = result;
  if (!figures) return LOOK_UP_ALL;
  if (detail || (decision.deep && decision.resources)) return { form: 'full', tools: true, figures };
  return { form: decision.deep ? 'deep' : 'short', tools: decision.resources, figures };
}
