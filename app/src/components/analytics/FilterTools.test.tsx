import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';
import { SAVED_FILTERS_KEY, filterLink, parseSavedFilters, sharedFilters } from '@/lib/analytics/saved-filters';
import FilterTools from './FilterTools';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const filters = { ...DEFAULT_FILTERS, range: '3h', namespace: 'shop', cluster: 'blue', category: 'INTER_AZ' } as const;
const button = (name: string) => screen.getByRole('button', { name });
function show() {
  const apply = vi.fn();
  render(<LanguageProvider initialLang="en"><FilterTools filters={filters} context={{ page: '/', view: 'infra' }} onApply={apply} /></LanguageProvider>);
  fireEvent.click(button('Save and share'));
  return apply;
}

it('saves only shared fields, rejects duplicate names, reapplies a set, and confirms deletion', () => {
  const apply = show();
  const input = screen.getByLabelText('Filter name');
  fireEvent.change(input, { target: { value: '  Checkout ' } });
  fireEvent.click(button('Save'));
  const data = sessionStorage.getItem(SAVED_FILTERS_KEY);
  expect(JSON.parse(data!)).toEqual([{ name: 'Checkout', filters: sharedFilters(filters) }]);
  expect(data).not.toMatch(/metric|infra/);
  fireEvent.change(input, { target: { value: 'checkout' } });
  fireEvent.click(button('Save'));
  expect(screen.getByRole('alert').textContent).toContain('already in use');
  fireEvent.click(button('Apply filter Checkout'));
  expect(apply).toHaveBeenCalledExactlyOnceWith(sharedFilters(filters));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(button('Save and share'));
  fireEvent.click(button('Remove filter Checkout'));
  expect(sessionStorage.getItem(SAVED_FILTERS_KEY)).toBe(data);
  fireEvent.click(button('Delete'));
  expect(parseSavedFilters(sessionStorage.getItem(SAVED_FILTERS_KEY))).toEqual([]);
});

it('does not report success when storage or clipboard access fails', async () => {
  show();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('quota'); });
  fireEvent.change(screen.getByLabelText('Filter name'), { target: { value: 'blocked' } });
  fireEvent.click(button('Save'));
  expect(screen.getByRole('alert').textContent).toContain('unavailable');
  fireEvent.click(button('Copy link to this view'));
  const field = await within(screen.getByRole('dialog')).findByLabelText<HTMLTextAreaElement>('Text to copy');
  expect(field.value).toBe(window.location.origin + '/?range=3h&cluster=blue&namespace=shop&category=INTER_AZ&view=infra');
  expect(field.selectionEnd).toBe(field.value.length);
});

it('ignores incomplete or malformed saved sets instead of widening the query', () => {
  expect(parseSavedFilters('{')).toEqual([]);
  expect(parseSavedFilters(JSON.stringify([null, { name: 'A', filters: { ...filters, category: 'bad' } },
    { name: 'B', filters: { range: '1h' } }, { name: 'C', filters }]))).toEqual([{ name: 'C', filters: sharedFilters(filters) }]);
});

it('copies the active view and explicit defaults, excluding unrelated parameters', () => {
  const base = 'https://nfm.example/other?code=secret#private';
  const defaults = 'range=1h&cluster=all&namespace=all&category=all';
  expect(filterLink(base, { page: '/insights', tab: 'dns' }, DEFAULT_FILTERS))
    .toBe('https://nfm.example/insights?' + defaults + '&tab=dns');
  expect(filterLink(base, { page: '/network', src: 'port', dst: 'namespace', netMetric: 'rtt' }, DEFAULT_FILTERS))
    .toBe('https://nfm.example/network?' + defaults + '&src=port&dst=namespace&netMetric=rtt');
});
