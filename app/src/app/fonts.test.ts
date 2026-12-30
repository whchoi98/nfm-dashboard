import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const range = /value: '(.+)'/.exec(readFileSync(join(__dirname, 'fonts.ts'), 'utf8'))![1];
const ranges = [...range.matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)]
  .map((m) => [parseInt(m[1], 16), parseInt(m[2] ?? m[1], 16)]);
const drawn = (char: string) => ranges.some(([low, high]) => char.codePointAt(0)! >= low && char.codePointAt(0)! <= high);

describe('NanumSquare', () => {
  it('draws Latin letters, digits and common Korean syllables', () => {
    expect([...'NFM Dashboard 0123456789 네트워크 재전송 → ↔ —'].filter((c) => !drawn(c))).toEqual([]);
  });

  // The font lists these characters but their glyphs are empty; a password field shows its text as U+2022.
  it('leaves the characters without a shape to the next font', () => {
    expect([...'•≈漢갃'].filter(drawn)).toEqual([]);
  });
});
