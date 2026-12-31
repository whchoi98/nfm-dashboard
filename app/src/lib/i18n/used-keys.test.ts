// A key that does not exist is shown to the user as it is ("reports.exportCsv").
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import ko from './translations/ko.json';

const SRC = join(__dirname, '..', '..');

it('every key written in the code has a text', () => {
  const missing = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .flatMap((f) => [...readFileSync(join(SRC, f), 'utf8').matchAll(/\bt\(\s*'([^']+)'/g)]
      .filter(([, key]) => !(key in ko)).map(([, key]) => `${f}: ${key}`));
  expect(missing).toEqual([]);
});
