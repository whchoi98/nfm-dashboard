// The table of the incidents in memory, with the rules of `store.ts` that a run depends on: for the
// tests, and for the replay of past days, which must not write anything.
import { FIRST_STATE } from '../../app/src/lib/incidents/rules';
import { ConflictError } from '../../app/src/lib/incidents/store';
import type { Incident, IncidentEvent, JudgeState, Known } from '../../app/src/lib/incidents/types';
import type { Store } from './run';

type Ref = { id: string; at: string; event: IncidentEvent['kind']; seq?: number };
const keyOf = ({ id, at, event, seq }: Ref) => `${id} ${at} ${event} ${seq ?? ''}`;

export class MemoryStore implements Store {
  state: JudgeState = FIRST_STATE;
  incidents = new Map<string, Incident>();
  events = new Map<string, IncidentEvent>();
  known: Known[] = [];
  owners = new Map<string, string>();

  private write(prev: JudgeState, next: JudgeState): JudgeState {
    if (prev.rev !== this.state.rev) throw new ConflictError('changed by somebody else');
    return (this.state = structuredClone({ ...next, rev: prev.rev + 1 }));
  }

  async readJudge() {
    const state = structuredClone(this.state);
    return { state, open: await this.readIncidents(state.open.map((o) => o.id)), known: [...this.known] };
  }

  async readIncidents(ids: string[]) {
    return structuredClone(ids.flatMap((id) => this.incidents.get(id) ?? []));
  }

  async readEvents(refs: Ref[]) {
    return structuredClone(refs.flatMap((ref) => this.events.get(keyOf(ref)) ?? []));
  }

  async listIncidents(which: { from: string; to: string } | { open: true }) {
    const isOpen = new Set(this.state.open.map((o) => o.id));
    return [...this.incidents.values()].filter((i) => ('open' in which ? isOpen.has(i.id)
      : i.start <= which.to && (i.endedAt === null || i.endedAt >= which.from)))
      .map(({ figures: _figures, analysis: _analysis, ...rest }) => ({ ...rest, owner: this.owners.get(rest.id) ?? null }));
  }

  async commit(prev: JudgeState, { state, incidents, events }: { state: JudgeState; incidents: Incident[]; events: IncidentEvent[] }) {
    const stored = this.write(prev, state);
    for (const incident of structuredClone(incidents)) {
      const { sentAt = null, analysis = null } = this.incidents.get(incident.id) ?? {};
      this.incidents.set(incident.id, { ...incident, sentAt, analysis });
    }
    for (const e of structuredClone(events)) this.events.set(keyOf({ ...e, id: e.incident, event: e.kind }), e);
    return structuredClone(stored);
  }

  private settle(prev: JudgeState, index: number, state: Partial<JudgeState>, event: Partial<IncidentEvent>, incident: Partial<Incident>) {
    const entry = prev.outbox[index];
    const stored = this.write(prev, { ...prev, ...state, outbox: prev.outbox.filter((_, i) => i !== index) });
    for (const ref of entry.kind === 'events' ? entry.refs : []) {
      Object.assign(this.events.get(keyOf(ref))!, event);
      Object.assign(this.incidents.get(ref.id)!, incident);
    }
    return structuredClone(stored);
  }

  async delivered(prev: JudgeState, index: number, sentAt: string) {
    return this.settle(prev, index, { lastMessageAt: sentAt }, { delivery: 'sent', sentAt }, { sentAt });
  }

  async withheld(prev: JudgeState, index: number, held: NonNullable<Incident['held']>) {
    return this.settle(prev, index, {}, { delivery: 'held', held }, { held });
  }

  async setAnalysis(id: string, analysis: NonNullable<Incident['analysis']>) {
    this.incidents.get(id)!.analysis = analysis;
  }
}
