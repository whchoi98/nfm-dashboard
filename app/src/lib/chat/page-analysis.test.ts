import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NAV_GROUPS } from '@/components/layout/nav';
import { pageQuestion, PAGE_TOPICS, type PageTopic } from './page-analysis';
import { parseHint } from './types';
import { translator } from '../i18n/translate';
import en from '../i18n/translations/en.json';
import ko from '../i18n/translations/ko.json';

const TOPICS = Object.keys(PAGE_TOPICS) as PageTopic[];

describe('the question of a page', () => {
  it.each(TOPICS)('%s is written in both languages and its kind is known to the server', (topic) => {
    for (const texts of [ko, en] as Record<string, string>[]) expect(texts[`analyze.q.${topic}`]).toBeTruthy();
    expect(parseHint({ kind: PAGE_TOPICS[topic], deep: true })?.kind).toBe(PAGE_TOPICS[topic]);
  });

  it('is a deep one with the filters of the page as they are, and what the page adds', () => {
    expect(pageQuestion(translator('ko'), 'flowsPod', { params: { name: 'shop/web-0' }, focus: ['shop/web-0'], view: { range: '1h' } }))
      .toEqual({ question: expect.stringContaining('shop/web-0'),
        hint: { kind: 'workload', deep: true, exact: true, focus: ['shop/web-0'], view: { range: '1h' } } });
    expect(pageQuestion(translator('en'), 'cost').hint).toEqual({ kind: 'cost', deep: true, exact: true });
  });

  it('is about every cluster on a page that has no choice of one, whatever is chosen elsewhere', () => {
    for (const topic of ['system', 'clusters', 'paths', 'pathsEdge', 'workload', 'agents'] as const) {
      expect(pageQuestion(translator('ko'), topic, { view: { range: '1h' } }).hint.view, topic).toEqual({ range: '1h', cluster: 'all' });
    }
    for (const topic of ['home', 'monitors', 'flows'] as const) expect(pageQuestion(translator('ko'), topic).hint.view, topic).toBeUndefined();
  });
});

it('every page of the menu that shows data has the button', () => {
  // Diagnose is an analysis itself; the tools group finds and sets things.
  const pages = NAV_GROUPS.filter((group) => group.key !== 'tools').flatMap((group) => group.items.map((item) => item.href))
    .filter((href) => href !== '/diagnose').concat('/monitors/[name]');
  expect(pages.length).toBeGreaterThan(14);
  const without = pages.filter((href) => !readFileSync(`src/app${href === '/' ? '' : href}/page.tsx`, 'utf8').includes('<AnalyzeButton'));
  expect(without).toEqual([]);
});
