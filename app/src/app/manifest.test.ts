// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from './manifest';

const APP = __dirname;
const PUBLIC = join(APP, '..', '..', 'public');

/** Size and transparency from the header of a PNG file. */
function png(file: string) {
  const bytes = readFileSync(file);
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  return { size: `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, alpha: [4, 6].includes(bytes[25]) };
}

it('describes one app window that starts at the home', () => {
  expect(manifest()).toMatchObject({
    name: 'NFM Dashboard', short_name: 'NFM', id: '/', start_url: '/', scope: '/',
    display: 'standalone', background_color: '#FFFFFF', theme_color: '#FFFFFF',
  });
});

it('names nothing of the environment: it opens without a login', () => {
  expect(JSON.stringify(manifest())).not.toMatch(/amazon|aws|cognito|cloudfront|eks|arn:|https?:|\d{12}|\d+\.\d+/i);
});

describe('icons', () => {
  const icons = manifest().icons!;

  it('has 192 and 512 px, and one that a launcher may cut', () => {
    expect(icons.map((i) => [i.sizes, i.purpose])).toEqual([
      ['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]);
  });

  it.each(icons.map((i) => [i.src, i] as const))('%s is a PNG file of the size it names', (src, icon) => {
    expect(icon.type).toBe('image/png');
    expect(png(join(PUBLIC, src)).size).toBe(icon.sizes);
  });

  it('fills the whole square where the system cuts the corners itself', () => {
    expect(png(join(PUBLIC, icons[2].src)).alpha).toBe(false);
    expect(png(join(APP, 'apple-icon.png'))).toEqual({ size: '180x180', alpha: false });
  });

  it('replaces the default favicon', () => {
    expect(png(join(APP, 'icon.png')).size).toBe('64x64');
    expect(existsSync(join(APP, 'favicon.ico'))).toBe(false);
  });
});
