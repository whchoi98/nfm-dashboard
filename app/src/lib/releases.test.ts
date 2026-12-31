import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GET } from '@/app/api/releases/route';
import { CHANGE_KINDS, parseChangelog, type Releases } from './releases';
import { APP_VERSION } from './version';

const SAMPLE = `# Changelog

<a id="english"></a>

# English

> The version shown in the app

## [Unreleased]

## [1.2.0] - 2026-02-03

### Added
- A page (\`/a\`).
  - With a part.
- Another.

### Fixed
- A bug.

## [1.1.0] - 2026-01-02

The first one.

### Removed
- A menu.

[Unreleased]: https://example.com/compare/v1.2.0...HEAD
[1.2.0]: https://example.com/compare/v1.1.0...v1.2.0

---

<a id="korean"></a>

# 한국어

## [Unreleased]

## [1.2.0] - 2026-02-03

### Added
- 화면(\`/a\`).
`;

describe('parseChangelog', () => {
  it('reads the releases of both languages, newest first, and leaves out what is not released', () => {
    expect(parseChangelog(SAMPLE)).toEqual({
      en: [
        {
          version: '1.2.0', date: '2026-02-03', intro: '',
          changes: [
            { kind: 'added', text: '- A page (`/a`).\n  - With a part.\n- Another.' },
            { kind: 'fixed', text: '- A bug.' },
          ],
        },
        { version: '1.1.0', date: '2026-01-02', intro: 'The first one.', changes: [{ kind: 'removed', text: '- A menu.' }] },
      ],
      ko: [{ version: '1.2.0', date: '2026-02-03', intro: '', changes: [{ kind: 'added', text: '- 화면(`/a`).' }] }],
    });
  });

  it('does not take a heading it has no name for as a change of another kind', () => {
    expect(() => parseChangelog('## [1.0.0] - 2026-01-01\n\n### Improved\n- x\n<a id="korean"></a>')).toThrow('Improved');
  });
});

describe('CHANGELOG.md', () => {
  const source = readFileSync(join(process.cwd(), '..', 'CHANGELOG.md'), 'utf8');
  const releases = parseChangelog(source);

  it('has the running version at the top in both languages', () => {
    expect([releases.en[0].version, releases.ko[0].version]).toEqual([APP_VERSION, APP_VERSION]);
  });

  it('has the same releases, dates and kinds of changes in both languages', () => {
    const outline = (list: Releases['en']) => list.map(({ version, date, changes }) => [version, date, changes.map((c) => c.kind)]);
    expect(outline(releases.ko)).toEqual(outline(releases.en));
    expect(releases.en.length).toBeGreaterThan(20);
    expect(releases.en.flatMap((r) => r.changes).every((c) => CHANGE_KINDS.includes(c.kind) && c.text.startsWith('- '))).toBe(true);
  });

  it('joins no words with dots, dashes or arrows, as every text of the pages', () => {
    const texts = [...releases.en, ...releases.ko].flatMap((r) => [r.intro, ...r.changes.map((c) => c.text)].map((x) => `${r.version} ${x}`));
    const lines = texts.flatMap((x) => x.split('\n')).filter((line) => /[·•–—→←↔]|\p{Extended_Pictographic}/u.test(line.replace(/`[^`]*`/g, '')));
    expect(lines).toEqual([]);
  });

  it('is what the route answers', async () => {
    expect(await GET().json()).toEqual(releases);
  });
});
