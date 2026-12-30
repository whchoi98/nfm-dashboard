import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import PageHeader from './PageHeader';

afterEach(cleanup);

const header = (actions?: React.ReactNode) => {
  render(<LanguageProvider><PageHeader page="cost" title="비용" actions={actions} /></LanguageProvider>);
  return screen.getByTestId('page-header');
};

describe('PageHeader', () => {
  it('has one title of 18px without an icon, and the sentence of the page below it', () => {
    const root = header();
    const titles = within(root).getAllByRole('heading');
    expect(titles.map((h) => [h.tagName, h.textContent])).toEqual([['H1', '비용']]);
    expect(titles[0].className).toContain('text-lg');
    expect(root.querySelector('svg')).toBeNull();
    const intro = within(root).getByTestId('page-intro');
    expect(intro.textContent).toBe(ko['pageintro.cost']);
    expect(titles[0].compareDocumentPosition(intro)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('puts the actions after the title and lets them wrap under it', () => {
    const root = header(<button type="button">save</button>);
    expect(within(root).getByRole('button', { name: 'save' })).toBeTruthy();
    expect(root.className).toContain('flex-wrap');
  });

  it('leaves no empty box when there are no actions', () => {
    expect(header().children).toHaveLength(1);
  });
});
