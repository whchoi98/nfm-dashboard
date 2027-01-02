// Smoke tests for the Phase 9 FacetRail: group/option rendering with counts,
// controlled radio selection via onChange, and the mobile collapse toggle.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import FacetRail, { type FacetGroup } from './FacetRail';

afterEach(cleanup);

const facets: FacetGroup[] = [
  {
    key: 'namespace',
    label: 'Namespace',
    options: [
      { value: 'all', label: 'All' },
      { value: 'default', label: 'default', count: 4 },
      { value: 'kube-system', label: 'kube-system', count: 12 },
    ],
  },
  {
    key: 'category',
    label: 'Category',
    options: [
      { value: 'all', label: 'All' },
      { value: 'INTRA_AZ', label: 'Intra-AZ' },
    ],
  },
];

function wrap(value: Record<string, string>, onChange = vi.fn()) {
  render(
    <LanguageProvider>
      <FacetRail facets={facets} value={value} onChange={onChange} />
    </LanguageProvider>,
  );
  return onChange;
}

describe('FacetRail', () => {
  it('renders every facet group with its options and counts', () => {
    wrap({ namespace: 'all', category: 'all' });
    const rail = screen.getByTestId('facet-rail');
    expect(within(rail).getByText('Namespace')).toBeTruthy();
    expect(within(rail).getByText('Category')).toBeTruthy();
    expect(within(rail).getByText('kube-system')).toBeTruthy();
    expect(within(rail).getByText('12')).toBeTruthy(); // option count
    expect(within(rail).getAllByRole('radio')).toHaveLength(5);
  });

  it('checks the radio matching value[key] per group', () => {
    wrap({ namespace: 'default', category: 'all' });
    const ns = screen.getByRole('radio', { name: /default/ }) as HTMLInputElement;
    expect(ns.checked).toBe(true);
    const cat = screen.getByRole('radio', { name: /Intra-AZ/ }) as HTMLInputElement;
    expect(cat.checked).toBe(false);
  });

  it('reports selections as onChange(key, value)', () => {
    const onChange = wrap({ namespace: 'all', category: 'all' });
    fireEvent.click(screen.getByRole('radio', { name: /kube-system/ }));
    expect(onChange).toHaveBeenCalledWith('namespace', 'kube-system');
    fireEvent.click(screen.getByRole('radio', { name: /Intra-AZ/ }));
    expect(onChange).toHaveBeenCalledWith('category', 'INTRA_AZ');
  });

  it('toggles the mobile panel via the aria-expanded button', () => {
    wrap({ namespace: 'all', category: 'all' });
    const toggle = screen.getByRole('button', { expanded: false });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  describe('a group with many options', () => {
    const many: FacetGroup = {
      key: 'namespace', label: 'Namespace',
      options: [{ value: 'all', label: 'All' }, ...Array.from({ length: 20 }, (_, i) => ({ value: `ns-${i}`, label: `ns-${i}` }))],
    };
    const show = (value: string) => {
      const onChange = vi.fn();
      render(<LanguageProvider><FacetRail facets={[many, facets[1]]} value={{ namespace: value, category: 'all' }} onChange={onChange} /></LanguageProvider>);
      return onChange;
    };
    const names = () => within(screen.getByRole('group', { name: 'Namespace' })).getAllByRole('radio').map((r) => (r as HTMLInputElement).value);

    it('finds an option by a part of its name and keeps the chosen one in the list', () => {
      const onChange = show('ns-3');
      const search = screen.getByRole('searchbox', { name: 'Namespace 검색' });
      fireEvent.change(search, { target: { value: 'NS-1' } });
      expect(names()).toEqual(['ns-1', 'ns-3', 'ns-10', 'ns-11', 'ns-12', 'ns-13', 'ns-14', 'ns-15', 'ns-16', 'ns-17', 'ns-18', 'ns-19']);
      fireEvent.click(screen.getByRole('radio', { name: 'ns-12' }));
      expect(onChange).toHaveBeenCalledWith('namespace', 'ns-12');
    });

    it('says so when nothing has the name, and shows all again without a text', () => {
      show('all');
      const search = screen.getByRole('searchbox');
      fireEvent.change(search, { target: { value: 'nothing' } });
      expect(names()).toEqual(['all']);
      expect(screen.getByText('일치하는 항목이 없습니다')).toBeTruthy();
      fireEvent.change(search, { target: { value: ' ' } });
      expect(names()).toHaveLength(21);
    });

    it('scrolls inside itself; a short group has neither a search nor a scroll', () => {
      show('all');
      expect(screen.getAllByRole('searchbox')).toHaveLength(1);
      const list = (name: string) => within(screen.getByRole('group', { name })).getAllByRole('radio')[0].closest('label')!.parentElement!;
      expect(list('Namespace').className).toContain('overflow-y-auto');
      expect(list('Category').className).not.toContain('overflow-y-auto');
    });

    it('brings the option of a link into view when the options arrive, and then leaves the list alone', () => {
      // Rows of 24px below each other: a list of one row has nowhere to scroll to.
      const top = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get')
        .mockImplementation(function (this: HTMLElement) { return [...this.parentElement!.children].indexOf(this) * 24; });
      const rail = (options: FacetGroup['options'], value: string) =>
        <LanguageProvider><FacetRail facets={[{ ...many, options }]} value={{ namespace: value }} onChange={() => {}} /></LanguageProvider>;
      const { rerender } = render(rail([{ value: 'ns-9', label: 'ns-9' }], 'ns-9'));
      rerender(rail(many.options, 'ns-9'));
      const list = screen.getByRole('radio', { name: 'ns-9' }).closest('label')!.parentElement!;
      expect(list.scrollTop).toBe(many.options.findIndex((o) => o.value === 'ns-9') * 24);
      expect(list.scrollTop).toBeGreaterThan(0);
      // The reader scrolls on, a poll brings one more namespace, and an option is chosen by hand.
      list.scrollTop = 40;
      rerender(rail([...many.options, { value: 'ns-new', label: 'ns-new' }], 'ns-9'));
      fireEvent.click(screen.getByRole('radio', { name: 'ns-2' }));
      rerender(rail(many.options, 'ns-2'));
      expect(list.scrollTop).toBe(40);
      top.mockRestore();
    });

    it('does so when the filters are opened, where they are folded at first', () => {
      let visible = false;
      const top = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get')
        .mockImplementation(function (this: HTMLElement) { return visible ? [...this.parentElement!.children].indexOf(this) * 24 : 0; });
      render(<LanguageProvider><FacetRail facets={[many]} value={{ namespace: 'ns-9' }} onChange={() => {}} /></LanguageProvider>);
      const list = screen.getByRole('radio', { name: 'ns-9' }).closest('label')!.parentElement!;
      expect(list.scrollTop).toBe(0);
      visible = true;
      fireEvent.click(screen.getByRole('button', { expanded: false }));
      expect(list.scrollTop).toBeGreaterThan(0);
      top.mockRestore();
    });
  });

  // A fieldset is as wide as its longest line unless it is told otherwise.
  it('cuts a long name instead of leaving the card', () => {
    wrap({ namespace: 'all', category: 'all' });
    for (const group of screen.getAllByRole('group')) expect(group.className).toContain('min-w-0');
  });
});
