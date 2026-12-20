// node scripts/studio/wardrobe-worn-plates.mjs <frame directory> <destination> [section regexp]
// Typeset the Cycles frames at native resolution. Match wardrobe-plates.mjs
// with a second line listing the accompanying pieces in each outfit.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, sections } from './wardrobe-catalog.mjs';
import { hands, looks, views, width, pixels } from './wardrobe-worn.mjs';

const [, , source, out, pattern = '.'] = process.argv;
const select = new RegExp(pattern);
mkdirSync(out, { recursive: true });

const navy = '#101e2b', mint = '#85e4cd', white = '#f0f3f5', muted = '#a4b8c5';
const mono = 'DejaVu-Sans-Mono', bold = 'DejaVu-Sans-Bold';
const magick = args => execFileSync('magick', ['-limit', 'thread', '4', ...args]);
const text = (value, size, color, x, y = 0, font = 'DejaVu-Sans', gravity = 'West') => [
  '-font', font, '-fill', color, '-pointsize', String(size), '-gravity', gravity,
  '-annotate', '+' + x + (y < 0 ? '' : '+') + y, value,
];
const pair = 2 * width, gutter = 12;

function tile({ number, id, label, recipes }, rear = false) {
  const withItems = recipes.female.wardrobe.map(p => p.id ?? p)
    .filter(part => part !== id).map(part => describe(part).label);
  const frames = views.map(view => join(source, id + '-' + view + (rear ? '-back' : '') + '.png'));
  const index = String(number).padStart(2, '0') + (rear ? 'b' : '');
  return ['(', '(', ...frames, '+append', ')',
    '(', '-size', pair + 'x126', 'xc:' + navy,
    ...text(index, 31, mint, 25, -24, mono),
    ...text(label + (rear ? '   /   Back' : ''), 37, white, 100, -24),
    ...text(id, 26, muted, 28, -24, mono, 'East'),
    ...text('WITH', 23, mint, 101, 24, mono),
    ...text(withItems.join('  +  '), 28, muted, 190, 24),
    ')', '-append', '-bordercolor', navy, '-border', gutter / 2 + 'x0', ')'];
}

const catalog = { views, hands, sections: [] };
for (const { id, name, back } of sections) {
  const items = looks.filter(item => item.section === id);
  const files = ['png', 'webp'].map(ext => 'worn-' + id + '.' + ext);
  catalog.sections.push({ id, name, files, items });
  if (!select.test(id)) continue;
  const tiles = items.map(item => tile(item));
  if (back) tiles.push(tile(items.find(item => item.id === back), true));
  const rows = ['(', '-size', 2 * (pair + gutter) + 'x124', 'xc:' + navy,
    ...text('WORN    /    ' + name.toUpperCase(), 42, white, 34, 0, bold),
    ...text('FEMALE   +   MALE     /     ' + items.length + ' STYLES', 32, mint, 34, 0, mono, 'East'), ')'];
  for (let i = 0; i < tiles.length; i += 2) {
    rows.push('(', ...tiles[i], ...(tiles[i + 1] ?? [
      '-size', (pair + gutter) + 'x' + (pixels + 126), 'xc:' + navy,
    ]), '+append', ')');
  }
  const [png, webp] = files.map(file => join(out, file));
  magick([...rows, '-append', '-strip', '-depth', '8', png]);
  magick([png, '-quality', '95', '-define', 'webp:method=6', webp]);
}
writeFileSync(join(out, 'worn-outfits.json'), JSON.stringify(catalog, null, 2) + '\n');
