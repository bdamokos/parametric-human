// Lay out the catalog frames from style-render.py as labelled contact sheets,
// one per group of hairstyles or accessories, with a manifest.
//   node scripts/studio/style-plates.mjs <frames> <out> [pattern]
// ImageMagick 7, DejaVu Sans. Writes <sheet>.webp, <sheet>.png and catalog.json.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { library } from 'parametric-human';
import { headwrapsCatalog, registerHeadwraps } from 'parametric-human/accessories/headwear';
import { accessoryCatalog as basics } from '../../src/accessories.mjs';
import { facialHairCatalog } from '../../src/facial-hair.mjs';
import { hairCatalog } from '../../src/hair.mjs';
import { heroes } from './style-heroes.mjs';

const [, , source, out, pattern = '.'] = process.argv;
if (!source || !out) throw new Error('Usage: style-plates.mjs <frames> <out> [pattern]');
registerHeadwraps();
const accessoryCatalog = [...basics, ...headwrapsCatalog];
const select = new RegExp(pattern);
const ink = '#17181a', accent = '#c9b28a', white = '#f1efea', grey = '#8d8f93';
mkdirSync(out, { recursive: true });
const magick = args => execFileSync('magick', ['-limit', 'thread', '4', ...args]);
const text = (value, size, color, x, font = 'DejaVu-Sans', gravity = 'West', y = 0) => [
  '-font', font, '-fill', color, '-pointsize', String(size), '-gravity', gravity, '-annotate', '+' + x + (y < 0 ? '' : '+') + y, value,
];
const width = path => Number(execFileSync('magick', ['identify', '-format', '%w', path], { encoding: 'utf8' }));

const group = (catalog, ...groups) => catalog.filter(e => groups.includes(e.group));
const watch = e => e.group === 'wrist' && /watch|fitness_band/.test(e.id);
// [file, title, widest row in pixels, entries]
const sheets = [
  ['portraits', 'Portraits', 3300, heroes.map(e => ({ ...e, group: 'portraits', hero: true }))],
  ['hair-short', 'Hair  /  Short', 4000, group(hairCatalog, 'short')],
  ['hair-medium', 'Hair  /  Medium', 4000, group(hairCatalog, 'medium')],
  ['hair-long', 'Hair  /  Long', 4000, group(hairCatalog, 'long')],
  ['hair-curly', 'Hair  /  Curls, coils and locs', 4000, group(hairCatalog, 'curls', 'coils', 'locs')],
  ['hair-updos', 'Hair  /  Updos, tails and braids', 4000, group(hairCatalog, 'updo', 'braids')],
  ['facial-hair', 'Facial hair', 4000, facialHairCatalog.map(e => ({ ...e, group: 'facial-hair', beard: true }))],
  ['eyewear', 'Eyewear', 4000, group(accessoryCatalog, 'eyewear')],
  ['headwear', 'Hats and hair accessories', 4000, group(accessoryCatalog, 'headwear', 'hair')],
  ['earrings', 'Earrings', 4000, group(accessoryCatalog, 'ears')],
  ['necklaces', 'Necklaces', 4000, group(accessoryCatalog, 'neck')],
  ['watches', 'Watches', 4000, accessoryCatalog.filter(watch)],
  ['bracelets-rings', 'Bracelets and rings', 4000, group(accessoryCatalog, 'wrist', 'hands').filter(e => !watch(e))],
  ['audio', 'Earbuds, headphones and hearing devices', 4000, group(accessoryCatalog, 'audio')],
  ['scarves-belts-pins', 'Scarves, belt and pins', 4000, group(accessoryCatalog, 'wraps', 'waist', 'pins')],
  ['bags', 'Bags', 4000, group(accessoryCatalog, 'bags')],
];
const known = new Set(sheets.flatMap(sheet => sheet[3]));
const kind = entry => hairCatalog.includes(entry) ? 'hair' : entry.beard ? 'facial-hair' : entry.hero ? 'portrait' : 'accessory';
const stray = [...hairCatalog, ...accessoryCatalog].filter(entry => !known.has(entry));
if (stray.length) throw new Error('No sheet for group of ' + stray.map(entry => entry.id).join(', '));

const manifest = [];
for (const [id, title, widest, entries] of sheets) {
  if (!select.test(id) || !entries.length) continue;
  const tiles = [];
  for (const entry of entries) {
    const hair = hairCatalog.includes(entry);
    const keys = hair ? ['front', 'side', 'back'].map(view => 'hair-' + entry.id + '-' + view)
      : entry.beard ? ['front', 'side'].map(view => 'beard-' + entry.id + '-' + view)
        : entry.hero ? ['hero-' + entry.id]
          : (entry.shots ?? [entry.shot]).map((_, i) => 'acc-' + entry.id + (i ? '-' + (i + 1) : ''));
    const images = keys.map(key => join(source, key + '.png'));
    if (!images.every(existsSync)) {
      console.warn('Missing frames for ' + entry.id);
      continue;
    }
    const number = String(tiles.length + 1).padStart(2, '0'), file = join(source, id + '-tile-' + tiles.length + '.miff');
    // Bring every picture of a tile to the same height before joining them.
    magick([...images.flatMap(image => ['(', image, '-resize', entry.hero ? 'x1200' : 'x720', ')']), '+append', '+repage', file]);
    const w = width(file);
    // The label over the id, which a single picture is too narrow to show side by side.
    const line = entry.hero ? 0 : -22;
    magick([file, '(', '-size', w + 'x' + (entry.hero ? 96 : 124), 'xc:' + ink, ...text(number, 30, accent, 24, 'DejaVu-Sans-Mono', 'West', line),
      ...text(entry.label, entry.hero ? 26 : 36, white, 88, undefined, undefined, line),
      ...(entry.hero ? [] : text(entry.id, 24, grey, 88, 'DejaVu-Sans-Mono', 'West', 28)), ')',
    '-append', '+repage', '-bordercolor', ink, '-border', '3x0', '+repage', file]);
    tiles.push({ file, w: w + 6 });
    manifest.push({ sheet: id, number: Number(number), kind: kind(entry), id: entry.id, label: entry.label, group: entry.group,
      ...(kind(entry) === 'accessory' ? { sockets: library.accessories.get(entry.id).sockets } : {}),
      ...(entry.hero ? { wears: entry.ids } : {}) });
  }
  if (!tiles.length) continue;
  // Fill each row up to the widest it may be.
  const rows = [[]];
  for (const tile of tiles) {
    const row = rows.at(-1);
    if (row.length && row.reduce((sum, t) => sum + t.w, tile.w) > widest) rows.push([tile]);
    else row.push(tile);
  }
  const full = Math.max(...rows.map(row => row.reduce((sum, tile) => sum + tile.w, 0)));
  const lines = rows.map((row, i) => {
    const line = join(source, id + '-row-' + i + '.miff');
    magick([...row.map(tile => tile.file), '+append', '+repage', '-background', ink, '-gravity', 'NorthWest', '-extent', full + 'x', '+repage', line]);
    return line;
  });
  const head = join(source, id + '-head.miff');
  magick(['-size', full + 'x120', 'xc:' + ink, ...text(title, 52, white, 30),
    ...text(tiles.length + (tiles.length === 1 ? ' item' : ' items'), 30, accent, 30, 'DejaVu-Sans-Mono', 'East'), head]);
  for (const format of ['webp', 'png']) {
    magick([head, ...lines, '-append', '+repage', '-strip', '-quality', '94', '-define', 'webp:method=6', join(out, id + '.' + format)]);
  }
  for (const file of [head, ...lines, ...tiles.map(tile => tile.file)]) rmSync(file);
  console.log(id, tiles.length);
}
writeFileSync(join(out, 'catalog.json'), JSON.stringify(manifest, null, 2) + '\n');
