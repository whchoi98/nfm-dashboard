// Draws the icons of the installed app: a white N on ink. Run from anywhere: node scripts/make-icons.mjs
// The letter is a polygon, so no font file is needed. `sharp` comes with Next.js.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');
const INK = '#1C1C1C'; // `ink` in app/tailwind.config.ts

// The letter in a box of 100 x 112: two stems and a diagonal from corner to corner.
const [W, H, STEM, DIAGONAL] = [100, 112, 24, 31];
const LETTER = [
  [0, 0], [DIAGONAL, 0], [W - STEM, ((W - STEM - DIAGONAL) / (W - DIAGONAL)) * H], [W - STEM, 0], [W, 0],
  [W, H], [W - DIAGONAL, H], [STEM, (STEM / (W - DIAGONAL)) * H], [STEM, H], [0, H],
];

/** `letter` is the height of the N and `corner` the corner radius, both as a part of the icon. */
function svg(size, letter, corner) {
  const scale = (size * letter) / H;
  const [left, top] = [(size - W * scale) / 2, (size - H * scale) / 2];
  const points = LETTER.map(([x, y]) => `${(left + x * scale).toFixed(3)},${(top + y * scale).toFixed(3)}`).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect width="${size}" height="${size}" rx="${size * corner}" fill="${INK}"/>
    <polygon points="${points}" fill="#FFFFFF"/></svg>`;
}

const ICONS = [
  { file: 'public/icons/192.png', size: 192, letter: 0.54, corner: 0.2 },
  { file: 'public/icons/512.png', size: 512, letter: 0.54, corner: 0.2 },
  { file: 'src/app/icon.png', size: 64, letter: 0.6, corner: 0.2 },
  // The system cuts the corners of these two: full squares without transparency. A launcher may
  // cut the maskable one to a circle of 80%, and the N stays well inside it.
  { file: 'public/icons/maskable-512.png', size: 512, letter: 0.44, corner: 0 },
  { file: 'src/app/apple-icon.png', size: 180, letter: 0.5, corner: 0 },
];

mkdirSync(join(APP, 'public/icons'), { recursive: true });
for (const { file, size, letter, corner } of ICONS) {
  const image = sharp(Buffer.from(svg(size, letter, corner)));
  await (corner ? image : image.flatten({ background: INK })).png({ compressionLevel: 9 }).toFile(join(APP, file));
  console.log(`app/${file} ${size}x${size}`);
}
