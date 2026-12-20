// A full-length view and a closer study of each fastening.
// node scripts/studio/wardrobe-details.mjs <hero frames> <destination> [textile frames]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { heroes, studies } from './wardrobe-worn.mjs';

const [, , source, out, textile] = process.argv;
mkdirSync(out, { recursive: true });
const navy = '#101e2b', mint = '#85e4cd', white = '#f0f3f5', muted = '#a4b8c5';
const mono = 'DejaVu-Sans-Mono', bold = 'DejaVu-Sans-Bold';
const magick = args => execFileSync('magick', ['-limit', 'thread', '3', ...args]);
const type = (value, size, color, x, y = 0, font = 'DejaVu-Sans', gravity = 'West') => [
  '-font', font, '-fill', color, '-pointsize', String(size), '-gravity', gravity,
  '-annotate', '+' + x + (y < 0 ? '' : '+') + y, value,
];
const notes = {
  A: { heading: 'Hopsack blazer', female: 'Right front over left', male: 'Left front over right' },
  B: { heading: 'Cashmere hoodie', female: 'Soft hood and tonal drawcords', male: 'Marl knit and ribbed hem' },
  C: { heading: 'Crêpe wrap dress', female: 'Folded edge and waist ties' },
  D: { heading: 'Dinner jacket', female: 'Silk shawl collar', male: 'Bow tie and double jets' },
};
const panels = heroes.flatMap(({ id, recipes }) => Object.keys(recipes).map(family => ({ id, family })));
const width = 800, border = 6;
const args = ['(', '-size', (width + 2 * border) * panels.length + 'x120', 'xc:' + navy,
  ...type('WARDROBE    /    TAILORING AND FINISHES', 42, white, 36, 0, bold),
  ...type('FOUR OUTFITS    /    SEVEN FITS', 32, mint, 36, 0, mono, 'East'), ')', '('];
for (const { id, family } of panels) {
  const name = id + '-' + family;
  const { heading, [family]: detail } = notes[id];
  args.push('(', join(source, name + '-full.png'),
    '(', '-size', width + 'x76', 'xc:' + navy,
    ...type(id, 32, mint, 24, 0, mono), ...type(heading, 32, white, 74, 0, bold),
    ...type(family.toUpperCase(), 26, muted, 26, 0, mono, 'East'), ')',
    '(', join(source, name + '-detail.png'), '-resize', width + 'x', ')',
    '(', '-size', width + 'x92', 'xc:' + navy, ...type(detail, 31, white, 24), ')',
    '-append', '-bordercolor', navy, '-border', border + 'x0', ')');
}
const png = join(out, 'tailoring.png');
magick([...args, '+append', ')', '-append', '-strip', '-depth', '8', png]);
magick([png, '-quality', '96', '-define', 'webp:method=6', join(out, 'tailoring.webp')]);

if (textile) {
  const width = 1600, columns = 4;
  const rows = ['(', '-size', (width + 2 * border) * columns + 'x126', 'xc:' + navy,
    ...type('WARDROBE    /    CLOTH AND CONSTRUCTION', 44, white, 40, 0, bold),
    ...type('DETAIL STUDIES', 36, mint, 40, 0, mono, 'East'), ')'];
  for (let i = 0; i < studies.length; i += columns) {
    const row = studies.slice(i, i + columns);
    // The pocket studies can be captured independently of the fastenings.
    // Include a complete row or fail on the missing member.
    if (row.every(s => s.piece && !existsSync(join(textile, s.id + '.png')))) continue;
    rows.push('(');
    for (const { id, title, look } of row) {
      rows.push('(', join(textile, id + '.png'),
        '(', '-size', width + 'x108', 'xc:' + navy,
        ...type(look, 38, mint, 36, 0, mono), ...type(title, 43, white, 103),
        ')', '-append', '-bordercolor', navy, '-border', border + 'x0', ')');
    }
    rows.push('+append', ')');
  }
  const cloth = join(out, 'construction.png');
  magick([...rows, '-append', '-strip', '-depth', '8', cloth]);
  magick([cloth, '-quality', '97', '-define', 'webp:method=6', join(out, 'construction.webp')]);
}
