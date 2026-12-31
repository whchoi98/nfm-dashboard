import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ClusterSelect from './ClusterSelect';

afterEach(cleanup);

const onChange = vi.fn();
const show = (clusters: string[] | null, value = 'all') => {
  const select = <ClusterSelect value={value} onChange={onChange} />;
  render(<LanguageProvider>{clusters ? <ClusterProvider clusters={clusters}>{select}</ClusterProvider> : select}</LanguageProvider>);
};
const control = () => screen.queryByLabelText<HTMLSelectElement>('클러스터');
const options = () => within(control()!).getAllByRole<HTMLOptionElement>('option').map((o) => [o.value, o.textContent]);

it.each([['no', null], ['no configured', []], ['one configured', ['blue']]])('is not there with %s cluster', (_, clusters) => {
  show(clusters);
  expect(control()).toBeNull();
});

it('offers all clusters and each of them from two on', () => {
  show(['blue', 'green'], 'green');
  expect(options()).toEqual([['all', '전체'], ['blue', 'blue'], ['green', 'green']]);
  expect(control()!.value).toBe('green');
  fireEvent.change(control()!, { target: { value: 'all' } });
  expect(onChange).toHaveBeenCalledWith('all');
});

it.each([['several', ['blue', 'green']], ['one', ['blue']], ['no', []]])(
  'stays with a chosen cluster that is not collected any more, says so and leads out of it (%s configured)', (_, clusters) => {
    show(clusters, 'old');
    expect(control()!.value).toBe('old');
    expect(options()).toEqual([['all', '전체'], ...clusters.map((c) => [c, c]), ['old', 'old (수집 설정에 없음)']]);
  });

it('stays with the chosen cluster when it is the only one', () => {
  show(['blue'], 'blue');
  expect(options()).toEqual([['all', '전체'], ['blue', 'blue']]);
});
