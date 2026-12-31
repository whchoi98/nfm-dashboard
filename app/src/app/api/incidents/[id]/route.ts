import type { NextRequest } from 'next/server';
import { act, ConflictError, getIncident, NotFoundError } from '@/lib/incidents/store';
import { KNOWN_MAX_DAYS, NOTE_MAX, type IncidentAction } from '@/lib/incidents/types';
import { sessionName } from '@/lib/session-name';

export const dynamic = 'force-dynamic';

const ID = /^\d{8}-\d{4}-[0-9a-z]{4}$/;
const DAY = 86_400_000;
/** The clock of a browser may be a little ahead. */
const CLOCK = 5 * 60_000;

type Context = { params: Promise<{ id: string }> };
const refuse = (status: number, error: string) => Response.json({ error }, { status });

/** GET /api/incidents/<id> : one incident with its events and the marks that hold for it. */
export async function GET(_req: Request, { params }: Context) {
  try {
    const { id } = await params;
    const detail = ID.test(id) ? await getIncident(id) : null;
    return detail ? Response.json(detail) : refuse(404, 'not found');
  } catch (e) {
    console.error('[api/incidents/[id]]', e);
    return refuse(500, 'internal error');
  }
}

/** The action with nothing else of the body, or what is wrong with it. */
function read(body: unknown, now: number): IncidentAction | 'action' | 'note' | 'until' {
  const { action, text, until } = (body ?? {}) as Record<string, unknown>;
  if (action === 'take' || action === 'release' || action === 'unknown') return { action };
  if (action === 'note') {
    const note = typeof text === 'string' ? text.trim() : '';
    return note && note.length <= NOTE_MAX ? { action, text: note } : 'note';
  }
  if (action === 'known') {
    const end = typeof until === 'string' ? Date.parse(until) : NaN;
    return end > now && end <= now + KNOWN_MAX_DAYS * DAY + CLOCK ? { action, until: new Date(end).toISOString() } : 'until';
  }
  return 'action';
}

/**
 * PATCH /api/incidents/<id> with { action: take | release | note | known | unknown, text?, until? } :
 * the incident as it is afterwards. A page of another site can neither send JSON nor hide where it is.
 */
export async function PATCH(req: NextRequest, { params }: Context) {
  try {
    if (!/^application\/json\s*(;|$)/i.test(req.headers.get('content-type') ?? '')) return refuse(415, 'json only');
    const own = process.env.APP_URL ? new URL(process.env.APP_URL).origin : req.nextUrl.origin;
    if (req.headers.get('origin') !== own) return refuse(403, 'origin');
    const by = await sessionName(req);
    if (by === null) return refuse(401, 'unauthorized');
    const { id } = await params;
    if (!ID.test(id)) return refuse(404, 'not found');
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return refuse(400, 'body');
    }
    const now = Date.now();
    const action = read(body, now);
    if (typeof action === 'string') return refuse(400, action);
    await act(id, action, by, new Date(now).toISOString());
    return Response.json(await getIncident(id));
  } catch (e) {
    if (e instanceof NotFoundError) return refuse(404, 'not found');
    if (e instanceof ConflictError) return refuse(409, 'conflict');
    console.error('[api/incidents/[id]]', e);
    return refuse(500, 'internal error');
  }
}
