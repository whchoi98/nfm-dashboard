// The look of the screens (docs/reference/ui.md): readable text, no shouting labels, flat cards.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

/** The topology is being rebuilt on its own branch, with the same rules. */
const OUT_OF_SCOPE = /^(app|components)\/topology\//;

/** Old classes that are still in use, by file. A page that is cleaned up leaves the list; nothing joins it. */
const LEFT: Record<string, number> = {
  'app/agents/page.tsx': 10,
  'app/alerts/page.tsx': 24,
  'app/anomalies/page.tsx': 16,
  'app/cost/page.tsx': 3,
  'app/diagnose/page.tsx': 6,
  'app/flows/page.tsx': 6,
  'app/history/page.tsx': 13,
  'app/home/AttentionCard.tsx': 4,
  'app/home/AttentionPanel.tsx': 4,
  'app/home/AttentionRow.tsx': 1,
  'app/home/BottomCards.tsx': 1,
  'app/home/CollectingCard.tsx': 1,
  'app/home/CoverageCard.tsx': 4,
  'app/home/InfraView.tsx': 2,
  'app/home/KpiRow.tsx': 4,
  'app/home/KubernetesView.tsx': 3,
  'app/home/RankCard.tsx': 1,
  'app/home/RankTable.tsx': 6,
  'app/home/ServiceChanges.tsx': 1,
  'app/home/SummaryCard.tsx': 4,
  'app/home/TrafficWidget.tsx': 3,
  'app/home/ViewContent.tsx': 1,
  'app/insights/page.tsx': 3,
  'app/insights/tabs/DependenciesTab.tsx': 3,
  'app/insights/tabs/DnsTab.tsx': 19,
  'app/insights/tabs/LatencyTab.tsx': 3,
  'app/insights/tabs/MoversTab.tsx': 6,
  'app/insights/tabs/ReliabilityTab.tsx': 6,
  'app/insights/tabs/ScorecardTab.tsx': 12,
  'app/monitors/[name]/page.tsx': 17,
  'app/monitors/page.tsx': 12,
  'app/network/page.tsx': 8,
  'app/paths/page.tsx': 27,
  'app/reports/page.tsx': 5,
  'app/search/page.tsx': 6,
  'app/settings/page.tsx': 5,
  'app/workload/page.tsx': 9,
  'components/system-map/AskPanel.tsx': 1,
  'components/system-map/CycleBars.tsx': 2,
  'components/system-map/SegmentTable.tsx': 2,
  'components/system-map/StepDetail.tsx': 1,
  'components/system-map/StepStrip.tsx': 1,
  'components/system-map/SystemMap.tsx': 1,
};

/** Things that float over the page may cast a shadow: drawers, dialogs, the chat, tooltips. */
const FLOATING: Record<string, number> = {
  'app/home/AttentionPanel.tsx': 1,
  'app/monitors/[name]/page.tsx': 1,
  'components/analytics/AnomalyDetailPanel.tsx': 1,
  'components/charts/ChartTooltip.tsx': 1,
  'components/chat/ChatPanel.tsx': 1,
  'components/chat/FloatingChat.tsx': 3,
  'components/layout/QuickJump.tsx': 1,
};

/** Classes in front of a rule that take it out of the normal text. */
const EXEMPT = /(^|:)(placeholder|disabled|aria-disabled):/;

/** Why a class is not allowed, or null. */
function broken(token: string): string | null {
  const cut = token.lastIndexOf(':') + 1;
  const [variants, name] = [token.slice(0, cut), token.slice(cut)];
  const color = /^text-(ink|white)\/(.+)$/.exec(name);
  if (color && !EXEMPT.test(variants)) {
    // An arbitrary value ([0.5]) is NaN here and fails too.
    const floor = color[1] === 'ink' ? 65 : 60;
    if (!(Number(color[2]) >= floor)) return 'text paler than .text-muted';
  }
  const size = /^text-\[([\d.]+)(px|rem|em)\]$/.exec(name);
  if (size && Number(size[1]) * (size[2] === 'px' ? 1 : 16) < 12) return 'text under 12px';
  if (name === 'uppercase') return 'uppercase label';
  if (/^tracking-(wide|wider|widest|\[(?!-).*)$/.test(name)) return 'wide letter spacing';
  return null;
}

const isShadow = (token: string) => /^shadow(-|$)/.test(token.slice(token.lastIndexOf(':') + 1)) && !token.endsWith('shadow-none');

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !OUT_OF_SCOPE.test(f))
  .sort();

/** Source lines without comments. */
const codeLines = (file: string) => readFileSync(join(SRC, file), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ''))
  .split('\n')
  .map((line) => line.replace(/(^|\s)\/\/.*$/, ''));

type Finding = { file: string; text: string };

/** One finding per offending class, not per line: a second one on the same line counts too. */
const find = (inspect: (token: string) => string | null): Finding[] =>
  files.filter((f) => f.endsWith('.tsx')).flatMap((file) => codeLines(file).flatMap((line, i) =>
    line.split(/[\s'"`{}]+/).flatMap((token) => {
      const why = inspect(token);
      return why ? [{ file, text: `${file}:${i + 1} ${token}: ${why}` }] : [];
    })));

/** The files whose number of findings is not the listed one, with every finding of theirs. */
function unlisted(findings: Finding[], listed: Record<string, number>): string[] {
  const names = new Set([...findings.map((f) => f.file), ...Object.keys(listed)]);
  return [...names].sort().flatMap((file) => {
    const own = findings.filter((f) => f.file === file);
    const want = listed[file] ?? 0;
    return own.length === want ? [] : [`${file}: ${own.length} found, ${want} listed`, ...own.map((f) => f.text)];
  });
}

describe('the rule itself', () => {
  it.each([
    'text-ink/60', 'dark:text-white/50', 'hover:text-ink/40', 'text-ink/[0.5]', 'text-[11px]', 'sm:text-[10px]',
    'text-[0.7rem]', 'uppercase', 'tracking-wide', 'tracking-widest', 'tracking-[0.1em]',
  ])('finds %s', (token) => expect(broken(token)).not.toBeNull());

  it.each([
    'text-ink/65', 'text-ink/80', 'dark:text-white/60', 'placeholder:text-ink/40', 'disabled:text-ink/40', 'bg-ink/5',
    'text-[13px]', 'text-xs', 'text-white', 'tracking-tight', 'normal-case',
  ])('accepts %s', (token) => expect(broken(token)).toBeNull());

  it('counts every class of a file and compares both ways', () => {
    const findings = [{ file: 'a.tsx', text: 'one' }, { file: 'a.tsx', text: 'two' }];
    expect(unlisted(findings, { 'a.tsx': 2 })).toEqual([]);
    expect(unlisted(findings, { 'a.tsx': 1 })).toEqual(['a.tsx: 2 found, 1 listed', 'one', 'two']);
    expect(unlisted(findings, { 'a.tsx': 3 })[0]).toBe('a.tsx: 2 found, 3 listed');
    expect(unlisted([], { 'a.tsx': 1 })).toEqual(['a.tsx: 0 found, 1 listed']);
  });
});

describe('the screens', () => {
  it('use readable text without uppercase labels and wide spacing', () => {
    expect(unlisted(find(broken), LEFT)).toEqual([]);
  });

  it('cast a shadow only under things that float', () => {
    expect(unlisted(find((token) => (isShadow(token) ? 'shadow' : null)), FLOATING)).toEqual([]);
  });

  it('write no chart text under 11px', () => {
    const small = files.flatMap((file) => codeLines(file).flatMap((line, i) =>
      [...line.matchAll(/fontSize(?:=\{|: )(\d+)\b/g)].filter(([, px]) => Number(px) < 11)
        .map(([text]) => `${file}:${i + 1} ${text}`)));
    expect(small).toEqual([]);
  });
});

// A date or number that a page formats itself follows the browser, not the language of the app.
it('dates and numbers are formatted in lib/format.ts only', () => {
  const found = files.filter((file) => file !== 'lib/format.ts').flatMap((file) => codeLines(file).flatMap((line, i) =>
    (/\.toLocale\w*\(|\bIntl\./.test(line) ? [`${file}:${i + 1} ${line.trim()}`] : [])));
  expect(found).toEqual([]);
});

describe('the text roles', () => {
  const css = readFileSync(join(SRC, 'app/globals.css'), 'utf8');
  type Rgb = [number, number, number];
  const INK: Rgb = [28, 28, 28];
  const WHITE: Rgb = [255, 255, 255];
  const over = (front: Rgb, alpha: number, back: Rgb) => front.map((v, i) => v * alpha + back[i] * (1 - alpha)) as Rgb;
  const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;

  const luminance = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: Rgb, b: Rgb) => {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  };

  /** The opacity of a role in one theme: the block of `:root` or `.dark` that sets it. */
  const alpha = (theme: ':root' | '.dark', role: string) => {
    const block = css.split(/\n(?=\S)/).find((b) => b.startsWith(`${theme} {`) && b.includes(`${role}:`));
    return Number(new RegExp(`${role}: rgb\\([\\d ]+/ ([\\d.]+)\\)`).exec(block ?? '')?.[1]);
  };

  it.each(['--ui-text-secondary', '--ui-text-muted'])('%s is readable on every card and page background', (role) => {
    // Page, card, and the two tinted backgrounds of the light theme.
    for (const back of [WHITE, hex('#F7F9FB'), hex('#E3F5FF'), hex('#E5ECF6')]) {
      expect(contrast(over(INK, alpha(':root', role), back), back)).toBeGreaterThanOrEqual(4.5);
    }
    // Page, card and the selected row of the dark theme.
    for (const back of [INK, over(WHITE, 0.05, INK), over(WHITE, 0.1, INK)]) {
      expect(contrast(over(WHITE, alpha('.dark', role), back), back)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
