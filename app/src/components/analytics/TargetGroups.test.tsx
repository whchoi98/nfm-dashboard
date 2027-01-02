import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import TargetGroups from './TargetGroups';

afterEach(cleanup);

const target = (name: string, severity: 'critical' | 'warn', ...clusters: string[]) => ({ key: name, name, severity, ...(clusters.length ? { clusters } : {}) });
const show = (items: ReturnType<typeof target>[], cluster = 'all') =>
  render(<LanguageProvider><TargetGroups items={items} cluster={cluster}>{(i, nameOf) => <span data-testid="row">{nameOf(i.name)}</span>}</TargetGroups></LanguageProvider>);
const rows = (within_: HTMLElement = document.body) => within(within_).queryAllByTestId('row').map((e) => e.textContent);

it('puts the targets under their cluster, with the number of each severity', () => {
  show([target('shop/a@blue', 'critical', 'blue'), target('i-0aa', 'warn', 'blue', 'green'), target('shop/b@blue', 'warn', 'blue'), target('10.0.0.1', 'warn')]);
  const groups = screen.getAllByRole('region');
  expect(groups.map((g) => within(g).getByRole('heading', { level: 3 }).textContent)).toEqual([
    'blue위험 1, 주의 1', '여러 클러스터주의 1', '클러스터를 알 수 없음주의 1']);
  // The heading says the cluster, so the names need not.
  expect(rows(groups[0])).toEqual(['shop/a', 'shop/b']);
  expect(screen.getByRole('region', { name: 'blue' })).toBe(groups[0]);
});

it('has no heading for a single group, and then the name keeps its cluster unless it was chosen', () => {
  show([target('shop/a@blue', 'warn', 'blue')]);
  expect(screen.queryByRole('heading')).toBeNull();
  expect(rows()).toEqual(['shop/a@blue']);
  cleanup();
  show([target('shop/a@blue', 'warn', 'blue')], 'blue');
  expect(rows()).toEqual(['shop/a']);
});

it('shows ten targets of a cluster and says how many more there are', () => {
  show([...Array.from({ length: 13 }, (_, i) => target(`a${i}`, 'warn', 'blue')), target('b', 'warn', 'green')]);
  expect(rows()).toHaveLength(11);
  const more = screen.getByRole('button', { name: /3개 더 보기/ });
  expect(more.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(more);
  expect(rows()).toHaveLength(14);
  fireEvent.click(screen.getByRole('button', { name: /접기/ }));
  expect(rows()).toHaveLength(11);
});
