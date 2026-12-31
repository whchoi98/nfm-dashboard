import { historyHref, networkHref } from '@/app/home/links';
import { addDays, startMs, type Period } from '@/lib/report/period';
import type { Action } from '@/lib/report/types';

const WEEK_MS = 7 * 86_400_000;
/** The archive and /history count days in UTC. */
const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);

/** The page that has the data behind an action item: /network for its last seven days, /history before that. */
export function actionLink(
  { a, b, first, last }: Action, period: Period, now: number,
): { page: 'network' | 'history'; href: string } {
  const spaces = [a, b].map((code) => /^w:([^/]+)\//.exec(code)?.[1]).filter((name) => name !== undefined);
  // `default` has the Kubernetes API, whose other end says more.
  const namespace = spaces.find((name) => name !== 'default') ?? spaces[0];
  const end = last ?? startMs(addDays(period.to, 1)) - 1;
  return end > now - WEEK_MS
    ? { page: 'network', href: networkHref({ namespace, range: '7d' }) }
    : { page: 'history', href: historyHref({ from: utcDay(first ?? startMs(period.from)), to: utcDay(end), namespace }) };
}
