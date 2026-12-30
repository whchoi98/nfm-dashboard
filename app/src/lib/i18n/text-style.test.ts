// The product's texts: plain sentences, no typographic shortcuts between words.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from './translations/en.json';
import ko from './translations/ko.json';

const SRC = join(__dirname, '..', '..');

/** Middle dot, bullet, en and em dash, arrows, emoji. */
const JOINERS = /[·•–—→←↔]|\p{Extended_Pictographic}/u;

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((f) => join(SRC, f));

/** Source lines without comments and log messages. */
function codeLines(file: string): string[] {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ''))
    .split('\n')
    .map((line) => line.replace(/(^|\s)\/\/.*$/, ''))
    .map((line) => (/console\.(warn|error|log)\(/.test(line) ? '' : line));
}

const found = (allowed: RegExp, wanted: RegExp) =>
  sources.flatMap((file) => codeLines(file).flatMap((line, i) =>
    wanted.test(line.replace(allowed, '')) ? [`${relative(SRC, file)}:${i + 1} ${line.trim()}`] : []));

describe('translations', () => {
  it.each([['ko', ko], ['en', en]] as const)('%s joins no words with dots, dashes or arrows', (_, texts) => {
    expect(Object.entries(texts).filter(([, text]) => JOINERS.test(text))).toEqual([]);
  });

  it('has the same placeholders in both languages', () => {
    const params = (text = '') => (text.match(/\{\w+\}/g) ?? []).sort();
    const english = en as Record<string, string>;
    expect(Object.keys(english).sort()).toEqual(Object.keys(ko).sort());
    expect(Object.entries(ko).filter(([key, text]) => `${params(text)}` !== `${params(english[key])}`)).toEqual([]);
  });
});

describe('texts built in code', () => {
  it('join no words with a middle dot', () => {
    // parseFollowups strips a bullet that a model may write.
    expect(found(/\[-\*•\]/g, /[·•]/)).toEqual([]);
  });

  it('use a dash only as the placeholder of a missing value', () => {
    expect(found(/(['"`])[—–]\1|>\s*[—–]\s*<|^\s*[—–]\s*$|: —`/g, /[—–]/)).toEqual([]);
  });

  it('use an arrow only between the two names of a path', () => {
    expect(found(/\}\s?[→↔]\s?\$\{|' ↔ '|`↔ \$\{end\}`|\( → \| ↔ \)/g, /[→←↔]/)).toEqual([]);
  });
});
