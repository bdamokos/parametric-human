// Typeset paired Cycles frames at native resolution with ImageMagick 7.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, sections } from './wardrobe-catalog.mjs';

const [, , source, out, pattern = '.'] = process.argv;
mkdirSync(out, { recursive: true });
const navy = '#101e2b', mint = '#85e4cd', white = '#f0f3f5', muted = '#a4b8c5';
const text = (value, size, color, x, font = 'DejaVu-Sans', gravity = 'West') => [
  '-font', font, '-fill', color, '-pointsize', String(size), '-gravity', gravity, '-annotate', '+' + x + '+0', value,
];
const mono = 'DejaVu-Sans-Mono';
const pad = n => String(n).padStart(2, '0');
const magick = args => execFileSync('magick', ['-limit', 'thread', '4', ...args]);
const catalog = { views: ['female', 'male'], sections: [] };
let number = 0;
for (const { id, name, width, pixels, ids, back } of sections) {
  const items = ids.map(item => ({ number: ++number, ...describe(item) }));
  const files = ['png', 'webp'].map(ext => id + '.' + ext);
  catalog.sections.push({ id, name, files, items });
  const tiles = [...items];
  if (back) {
    const item = items.find(item => item.id === back);
    item.backView = true;
    tiles.push({ ...item, label: item.label + '   /   Back', rear: true });
  }
  if (!new RegExp(pattern).test(id)) continue;
  const pair = 2 * width, footer = 88;
  const rows = ['(', '-size', (pair * 2 + 12) + 'x124', 'xc:' + navy,
    ...text('WARDROBE    /    ' + name.toUpperCase(), 42, white, 34, 'DejaVu-Sans-Bold'),
    ...text('FEMALE   +   MALE     /     ' + items.length + ' STYLES', 32, mint, 34, mono, 'East'), ')'];
  for (let i = 0; i < tiles.length; i += 2) {
    rows.push('(');
    for (const item of [tiles[i], tiles[i + 1]]) {
      if (!item) {
        rows.push('(', '-size', (pair + 6) + 'x' + (pixels + footer), 'xc:' + navy, ')');
        continue;
      }
      rows.push('(', '(', ...catalog.views.map(view => join(source, item.id + '-' + view + (item.rear ? '-back' : '') + '.png')), '+append', ')',
        '(', '-size', pair + 'x' + footer, 'xc:' + navy,
        ...text(pad(item.number) + (item.rear ? 'b' : ''), 31, mint, 25, mono), ...text(item.label, 36, white, 94),
        ...text(item.id, 26, muted, 28, mono, 'East'), ')', '-append', '-bordercolor', navy, '-border', '3x0', ')');
    }
    rows.push('+append', ')');
  }
  const [png, webp] = files.map(file => join(out, file));
  magick([...rows, '-append', '-strip', '-depth', '8', png]);
  magick([png, '-quality', '95', '-define', 'webp:method=6', webp]);
}
writeFileSync(join(out, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
