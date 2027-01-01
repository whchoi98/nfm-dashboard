// The filters and thresholds the pages use now, for a question that names none itself.
import { currentFilters } from '../hooks/useAnalyticsFilters';
import { parseSettings, SETTINGS_KEY } from '../settings';
import type { ChatView, Figures } from './types';

function savedSettings(): string | null {
  try {
    return window.localStorage.getItem(SETTINGS_KEY);
  } catch {
    return null; // storage blocked by the browser
  }
}

export function currentView(): ChatView {
  const { range, namespace, category, cluster } = currentFilters();
  const { retransThreshold, timeoutThreshold, anomalySigma } = parseSettings(savedSettings());
  return { range, namespace, category, cluster, retrans: retransThreshold, timeout: timeoutThreshold, sigma: anomalySigma };
}

/** What was sent with a question, and what the page had at that time. */
export interface Asked { view: ChatView; page: ChatView }

const NOW = /지금|현재|\b(now|current|currently)\b/i;
const EVERYTHING = /전체|모든|전부|\b(all|overall|entire|whole)\b/i;

/**
 * For a typed question: after figures "and the timeouts?" means their period and filters, unless
 * the user has changed those of the page since, or the question itself is about now or about everything.
 */
export function followingView(page: ChatView, question: string, last?: { figures?: Figures; asked?: Asked }): ChatView {
  const { figures, asked } = last ?? {};
  if (!figures || !asked || JSON.stringify(asked.page) !== JSON.stringify(page)) return page;
  const { range, namespace, category, cluster } = { ...page, ...figures.filters };
  return {
    ...page,
    ...(NOW.test(question) ? {} : { range }),
    ...(EVERYTHING.test(question) ? {} : { namespace, category, cluster }),
  };
}
