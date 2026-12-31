// Render smoke tests for FilterBar (Phase 4 Task 1): sticky global filter row
// with range/cluster/namespace/category/metric selects wired to setFilter.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';
import FilterBar from './FilterBar';

// No vitest globals in this repo, so testing-library's auto-cleanup does not
// register itself — clean the DOM between tests explicitly.
afterEach(cleanup);

function wrap(ui: React.ReactElement, clusters = ['eks-a', 'eks-b']) {
  return render(<LanguageProvider><ClusterProvider clusters={clusters}>{ui}</ClusterProvider></LanguageProvider>);
}

describe('FilterBar', () => {
  it('renders the bar with the 5 filter selects', () => {
    wrap(
      <FilterBar
        filters={DEFAULT_FILTERS}
        setFilter={vi.fn()}
        namespaces={['default']}
      />,
    );
    const root = screen.getByTestId('filter-bar');
    expect(within(root).getAllByRole('combobox')).toHaveLength(5);
    // Category select: 'all' + the 11 fixed destination categories.
    const category = within(root).getByLabelText(ko['filter.category']) as HTMLSelectElement;
    expect(category.options).toHaveLength(12);
    expect(category.value).toBe('all');
  });

  it('calls setFilter with the right key/value when a select changes', () => {
    const setFilter = vi.fn();
    wrap(
      <FilterBar
        filters={DEFAULT_FILTERS}
        setFilter={setFilter}
        namespaces={['default']}
      />,
    );
    fireEvent.change(screen.getByLabelText(ko['filter.range']), { target: { value: '24h' } });
    expect(setFilter).toHaveBeenCalledWith('range', '24h');
    fireEvent.change(screen.getByLabelText(ko['filter.cluster']), { target: { value: 'eks-a' } });
    expect(setFilter).toHaveBeenCalledWith('cluster', 'eks-a');
    fireEvent.change(screen.getByLabelText(ko['filter.metric']), { target: { value: 'TIMEOUTS' } });
    expect(setFilter).toHaveBeenCalledWith('metric', 'TIMEOUTS');
  });

  it('omits hidden controls via the hide prop (insights hub hides cluster/metric)', () => {
    wrap(
      <FilterBar
        filters={DEFAULT_FILTERS}
        setFilter={vi.fn()}
        namespaces={['default']}
        hide={['cluster', 'metric']}
      />,
    );
    const root = screen.getByTestId('filter-bar');
    expect(within(root).getAllByRole('combobox')).toHaveLength(3);
    expect(within(root).queryByLabelText(ko['filter.cluster'])).toBeNull();
    expect(within(root).queryByLabelText(ko['filter.metric'])).toBeNull();
    expect(within(root).getByLabelText(ko['filter.range'])).toBeTruthy();
    expect(within(root).getByLabelText(ko['filter.namespace'])).toBeTruthy();
    expect(within(root).getByLabelText(ko['filter.category'])).toBeTruthy();
  });

  it('renders without namespaces (only "all" offered), and without the cluster when there is one', () => {
    wrap(<FilterBar filters={DEFAULT_FILTERS} setFilter={vi.fn()} />, ['eks-a']);
    expect(screen.queryByLabelText(ko['filter.cluster'])).toBeNull();
    expect((screen.getByLabelText(ko['filter.namespace']) as HTMLSelectElement).options).toHaveLength(1);
  });

  it('is sticky from md up only, because it would cover a fifth of a phone screen', () => {
    wrap(<FilterBar filters={DEFAULT_FILTERS} setFilter={vi.fn()} />);
    const classes = screen.getByTestId('filter-bar').className.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['md:sticky', 'md:top-14']));
    expect(classes).not.toContain('sticky');
  });

  it('keeps a selected namespace that is not in the list', () => {
    wrap(
      <FilterBar
        filters={{ ...DEFAULT_FILTERS, namespace: 'gone' }}
        setFilter={vi.fn()}
        namespaces={['default']}
      />,
    );
    const namespace = screen.getByLabelText(ko['filter.namespace']) as HTMLSelectElement;
    expect(namespace.value).toBe('gone');
    expect([...namespace.options].map((o) => o.value)).toEqual(['all', 'default', 'gone']);
  });

  // Literal, so a missing translation key cannot make the assertion vacuous.
  it('shows 필터 초기화 only when isDefault is false', () => {
    const onReset = vi.fn();
    const bar = (isDefault: boolean) => (
      <LanguageProvider>
        <FilterBar filters={DEFAULT_FILTERS} setFilter={vi.fn()} onReset={onReset} isDefault={isDefault} />
      </LanguageProvider>
    );
    const { rerender } = render(bar(true));
    expect(screen.queryByRole('button', { name: '필터 초기화' })).toBeNull();
    rerender(bar(false));
    fireEvent.click(screen.getByRole('button', { name: '필터 초기화' }));
    expect(onReset).toHaveBeenCalledOnce();
  });
});
