import { beforeEach, expect, it } from 'vitest';
import { currentView, followingView } from './current-view';
import { parseView, type Figures } from './types';

beforeEach(() => sessionStorage.clear());

it('has the chosen cluster with the other filters', () => {
  expect(currentView().cluster).toBe('all');
  sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ range: '3h', cluster: 'GPU01' }));
  expect(currentView()).toMatchObject({ range: '3h', cluster: 'GPU01' });
});

it('the next question keeps the cluster of the last figures, unless it is about everything', () => {
  const page = parseView({});
  const last = { asked: { view: page, page }, figures: { filters: { range: '3h', cluster: 'GPU01', namespace: 'all', category: 'all' } } as Figures };
  expect(followingView(page, '타임아웃은?', last)).toMatchObject({ range: '3h', cluster: 'GPU01' });
  expect(followingView(page, '지금은?', last)).toMatchObject({ range: '1h', cluster: 'GPU01' });
  expect(followingView(page, '전체는 어떤가요?', last)).toMatchObject({ cluster: 'all' });
  // Figures that were saved before there were clusters.
  const { cluster: _, ...older } = last.figures.filters;
  expect(followingView(page, '타임아웃은?', { ...last, figures: { filters: older } as Figures }).cluster).toBe('all');
});
