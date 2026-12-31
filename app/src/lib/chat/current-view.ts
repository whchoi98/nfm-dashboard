// The filters and thresholds the pages use now, for a question that names none itself.
import { currentFilters } from '../hooks/useAnalyticsFilters';
import { parseSettings, SETTINGS_KEY } from '../settings';
import type { ChatView } from './types';

function savedSettings(): string | null {
  try {
    return window.localStorage.getItem(SETTINGS_KEY);
  } catch {
    return null; // storage blocked by the browser
  }
}

export function currentView(): ChatView {
  const { range, namespace, category } = currentFilters();
  const { retransThreshold, timeoutThreshold, anomalySigma } = parseSettings(savedSettings());
  return { range, namespace, category, retrans: retransThreshold, timeout: timeoutThreshold, sigma: anomalySigma };
}
