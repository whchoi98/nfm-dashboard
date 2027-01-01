import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import AgentsPage from './page';

type Reply = { data: unknown; error: string | null; loading: boolean };
let reply: Reply;
vi.mock('@/lib/use-polling', () => ({ usePolling: () => reply }));

const agent = (n: number, over: object = {}) =>
  ({ instanceId: `i-${n}`, roleName: 'role', tagged: true, policyAttached: true, ...over });
const cycle = (minute: number) => ({
  cycleTs: `2026-12-30T10:${minute}:00Z`,
  stats: { started: 60, succeeded: 60, failed: 0, throttled: 0, rows: 326 },
});
const data = (standalone = [agent(1), agent(2), agent(3)]) => ({
  coverage: { eksNodeCount: 61, standalone },
  status: cycle(15),
  history: [cycle(10), cycle(15)],
});

afterEach(cleanup);
const show = (over: Partial<Reply> = {}) => {
  reply = { data: data(), error: null, loading: false, ...over };
  return render(<LanguageProvider><AgentsPage /></LanguageProvider>).container;
};
const count = (text: string, part: string) => text.split(part).length - 1;

it('puts both rates and the recent collections into one card', () => {
  show();
  const cards = ['agents-gauge-policy', 'agents-gauge-tagged', 'agents-cycles']
    .map((id) => screen.getByTestId(id).closest('.ui-card'));
  expect(cards[0]).not.toBeNull();
  expect(new Set(cards).size).toBe(1);
});

it('shows every figure once', () => {
  const text = show().textContent!;
  expect(count(text, '3/3')).toBe(2); // tagged and policy, once each
  expect(count(text, '100%')).toBe(2);
  expect(count(text, '326')).toBe(1);
});

it('marks a rate only when too few agents have it', () => {
  show({ data: data([agent(1), agent(2, { policyAttached: false }), agent(3, { policyAttached: false })]) });
  const policy = screen.getByTestId('agents-gauge-policy');
  expect(policy.textContent).toContain('33%');
  expect(within(policy).getByText(ko['anomalies.severity.critical']).querySelector('svg')).not.toBeNull();
  const tagged = screen.getByTestId('agents-gauge-tagged');
  expect(within(tagged).getByText(ko['status.healthy']).querySelector('svg')).toBeNull();
});

it('gives an icon only to what an agent lacks', () => {
  show({ data: data([agent(1), agent(2, { tagged: false })]) });
  const cells = [...screen.getByRole('table').querySelectorAll('tbody td')];
  const icons = (word: string) => cells.filter((c) => c.textContent === word).map((c) => c.querySelectorAll('svg').length);
  expect(icons(ko['agents.yes'])).toEqual([0, 0, 0]);
  expect(icons(ko['agents.no'])).toEqual([1]);
});

it('shows no zero for what could not be read', () => {
  const text = show({ data: null, error: 'boom' }).textContent!;
  expect(text).toContain(ko['common.error']);
  expect(text).not.toMatch(/\d/);
  expect(text).not.toContain(ko['agents.noStandalone']);
});

it('keeps the last answer below the message when a later read fails', () => {
  const text = show({ error: 'boom' }).textContent!;
  expect(text).toContain(ko['common.error']);
  expect(text).toContain('61');
});

it('says that it shows all clusters while one is chosen', () => {
  reply = { data: data(), error: null, loading: false };
  const at = (query: string, clusters: string[]) => {
    cleanup();
    sessionStorage.clear();
    window.history.replaceState(null, '', `/${query}`);
    render(<LanguageProvider><ClusterProvider clusters={clusters}><AgentsPage /></ClusterProvider></LanguageProvider>);
    return screen.queryByText('이 페이지의 값은 클러스터를 선택해도 모든 클러스터 기준입니다') !== null;
  };
  expect(at('?cluster=blue', ['blue', 'green'])).toBe(true);
  expect(at('', ['blue', 'green'])).toBe(false);
  expect(at('?cluster=blue', ['blue'])).toBe(false);
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
});
