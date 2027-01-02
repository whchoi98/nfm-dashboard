import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { CostExplorerResult } from '@/lib/analytics/cost-explorer';
import { CATEGORY_ORDER } from '@/lib/chart-tokens';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Lang } from '@/lib/i18n/lang';
import CostPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const cost: CostExplorerResult = {
  totalUsd: 0.004, monthlyRunRate: 4.92, monthFactor: 1230, byCluster: [], byNamespace: [], byMonitor: [],
  byCategory: Object.fromEntries(CATEGORY_ORDER.map((c) => [c, { bytes: 0, usd: 0 }])) as CostExplorerResult['byCategory'],
  savings: [{ label: 'shop/a-very-long-service-name ↔ pay/another-very-long-service-name', usd: 0.004, hint: 'costHint.colocate' }],
  trend: { label: 'usd', points: [{ t: '2026-12-30T03:00:00Z', v: 1 }, { t: '2026-12-30T03:05:00Z', v: 2 }] },
};
const show = async (lang: Lang, reply: () => Response) => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    (url.startsWith('/api/cost-explorer') ? reply() : Response.json({ nodes: [] }))));
  render(<LanguageProvider initialLang={lang}><CostPage /></LanguageProvider>);
  await act(async () => {});
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOTE = {
  ko: 'NFM이 보고한 전송 바이트로 추정한 값입니다. 실제 청구 금액과 다를 수 있습니다.',
  en: 'Estimated from the bytes NFM reported. The actual bill may differ.',
};

it.each(['ko', 'en'] as const)('has one title and one sentence, and says in %s under the amounts that they are estimates', async (lang) => {
  await show(lang, () => Response.json(cost));
  const header = screen.getByTestId('page-header');
  expect(within(header).getAllByRole('heading')).toHaveLength(1);
  expect(header.textContent).not.toContain(NOTE[lang]);
  expect(within(screen.getByTestId('widget-cost-summary')).getByText(NOTE[lang])).toBeTruthy();
});

it('gives every amount for a month, except the total of the range', async () => {
  await show('ko', () => Response.json({ ...cost, byCluster: [{ label: 'blue', bytes: 4e8, usd: 0.004 }], byNamespace: [{ label: 'shop', bytes: 4e8, usd: 0.004 }] }));
  const text = (id: string) => screen.getByTestId(id).textContent;
  expect(text('stat-cost-total')).toContain('0.01달러 미만');
  for (const id of ['toplist-cost-cluster', 'toplist-cost-namespace', 'toplist-cost-savings']) {
    expect(text(id), id).toContain('$4.92');
    expect(text(id), id).toContain('월 환산 (USD)');
  }
  expect(text('widget-cost-summary')).toContain('선택한 기간의 전송량을 30일로 환산한 값입니다');
});

it('states no amount for a range without traffic', async () => {
  await show('ko', () => Response.json({ ...cost, totalUsd: 0, monthlyRunRate: 0, savings: [] }));
  for (const id of ['stat-cost-total', 'stat-cost-monthly']) {
    expect(screen.getByTestId(id).textContent).toContain('—');
    expect(screen.getByTestId(id).textContent).not.toContain('$');
  }
  cleanup();
  await show('ko', () => Response.json({ ...cost, totalUsd: 0, monthlyRunRate: 0, savings: [], byNamespace: [{ label: 'shop', usd: 0, bytes: 5e6 }] }));
  expect(screen.getByTestId('stat-cost-total').textContent).toContain('$0');
});

it('keeps the note and says so when the amounts could not be read', async () => {
  await show('ko', () => Response.json({ error: 'boom' }, { status: 500 }));
  const summary = screen.getByTestId('widget-cost-summary').textContent;
  expect(summary).toContain('오류가 발생했습니다');
  expect(summary).toContain(NOTE.ko);
});

it('shows the advice in full under a long path, and no small trend line in the tiles', async () => {
  await show('ko', () => Response.json(cost));
  const advice = within(screen.getByTestId('toplist-cost-savings')).getByText('같은 AZ에 두는 방안 검토 (AZ 간 전송 비용)');
  // Its own line, which wraps: beside the name, both would be cut.
  expect(advice.parentElement!.className).toContain('flex-col');
  expect(advice.className).not.toContain('truncate');
  expect(screen.getByTestId('widget-cost-summary').querySelector('.ztd-root')).toBeNull();
});

it('asks for the costs of the chosen cluster', async () => {
  window.history.replaceState(null, '', '/cost?cluster=blue');
  const asked = vi.fn(async (url: string) => (url.startsWith('/api/cost-explorer') ? Response.json(cost) : Response.json({ nodes: [] })));
  vi.stubGlobal('fetch', asked);
  render(<LanguageProvider><ClusterProvider clusters={['blue', 'green']}><CostPage /></ClusterProvider></LanguageProvider>);
  await act(async () => {});
  expect(asked.mock.calls.map(([u]) => u).filter((u) => u.startsWith('/api/cost'))).toEqual(['/api/cost-explorer?buckets=12&cluster=blue']);
  expect(screen.getByLabelText<HTMLSelectElement>('클러스터').value).toBe('blue');
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});
