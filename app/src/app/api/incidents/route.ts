import { judgeStatus, listIncidents } from '@/lib/incidents/store';
import { INCIDENT_STATES, type IncidentState } from '@/lib/incidents/types';

export const dynamic = 'force-dynamic';

const DAY = 86_400_000;
const DEFAULT_DAYS = 7;
/** As long as the table keeps an incident. */
const MAX_DAYS = 400;

/** GET /api/incidents?state=&from=&to=&namespace= : the incidents that overlap the period, and what the judge does. */
export async function GET(req: Request) {
  try {
    const query = new URL(req.url).searchParams;
    const state = query.get('state') || null;
    if (state !== null && state !== 'open' && !INCIDENT_STATES.includes(state as IncidentState)) {
      return Response.json({ error: 'state' }, { status: 400 });
    }
    const to = query.get('to') ? Date.parse(query.get('to')!) : Date.now();
    const from = query.get('from') ? Date.parse(query.get('from')!) : to - DEFAULT_DAYS * DAY;
    // Also false for a date that cannot be read.
    if (!(from < to && to - from <= MAX_DAYS * DAY)) return Response.json({ error: 'period' }, { status: 400 });
    const namespace = query.get('namespace') || null;
    const [items, judge] = await Promise.all([
      listIncidents(state === 'open' ? { open: true } : { from: new Date(from).toISOString(), to: new Date(to).toISOString() }), judgeStatus(),
    ]);
    return Response.json({
      items: items.filter((i) => (state === null || state === 'open' || i.state === state) && (namespace === null || i.targets.some((t) => t.namespace === namespace))),
      judge,
    });
  } catch (e) {
    console.error('[api/incidents]', e);
    return Response.json({ error: 'internal error' }, { status: 500 });
  }
}
