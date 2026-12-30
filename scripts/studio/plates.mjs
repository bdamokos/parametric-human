// Typeset the Cycles frames at native resolution. ImageMagick 7, DejaVu Sans.
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { contract } from 'parametric-human';

const [, , source, pattern = '.'] = process.argv;
const out = 'docs/media', select = new RegExp(pattern);
const navy = '#101e2b', mint = '#85e4cd', white = '#f0f3f5';
mkdirSync(out, { recursive: true });
function magick(args) {
  execFileSync('magick', ['-limit', 'thread', '4', ...args]);
}
const text = (value, size, color, x, font = 'DejaVu-Sans') => [
  '-font', font, '-fill', color, '-pointsize', String(size), '-gravity', 'West', '-annotate', '+' + x + '+0', value,
];
const labels = { mei: 'Wrap dress', sam: 'Hoodie', ruth: 'Peacoat', ada: 'Blazer' };
const outfits = { ...labels, idris: 'Dinner jacket', lena: 'Cable sweater', omar: 'Field jacket' };
const tile = (key, title, size = 39) => ({ keys: [key], title, size });

// Keep the chin in view as the jaw drops or the head nods. Each offset
// selects a 460 px window from the same 530 px portrait framing.
function portraitWindow(key) {
  if (key === 'face-expr_neck_strain') return 0;
  if (key === 'face-jaw_open' || key === 'acting-surprise') return 23;
  if (key === 'face-expr_jaw_drop') return 32;
  if (key.startsWith('acting-')) return 7;
  return 38;
}

function plate(id, rows, { width, footer = 103, format = 'webp' } = {}) {
  if (!select.test(id)) return;
  const lines = [];
  let count = 0;
  for (const [i, row] of rows.entries()) {
    const line = join(source, id + '-' + i + '.miff'), args = [];
    for (const { keys, title, size } of row) {
      const images = keys.map(key => join(source, key + '.png'));
      const w = execFileSync('magick', ['identify', '-format', '%w', images[0]], { encoding: 'utf8' });
      const label = String(++count).padStart(2, '0');
      const small = footer < 85;
      const crop = id === 'expressions'
        ? ['-gravity', 'North', '-crop', '434x460+0+' + portraitWindow(keys[0]), '+repage'] : [];
      args.push('(', ...images, ...crop, '(', '-size', w + 'x' + footer, 'xc:' + navy,
        ...text(label, small ? 24 : 30, mint, small ? 16 : 27, 'DejaVu-Sans-Mono'),
        ...text(title, size, white, small ? 62 : 92), ')', '-append', '-bordercolor', navy, '-border', '3x0', ')');
    }
    magick([...args, '+append', ...width ? ['-resize', width + 'x'] : [], line]);
    lines.push(line);
  }
  // As fine as fits in 400 kB, so that the page loads quickly.
  const path = join(out, id + '.' + format);
  for (const quality of [94, 90, 86, 82, 78, 74, 70, 64, 58]) {
    magick([...lines, '-append', '-strip', '-quality', String(quality), '-define', 'webp:method=6', path]);
    if (statSync(path).size < 4e5) break;
  }
}

plate('studio', [['mei', 'sam', 'ruth', 'ada'].map(name => tile(name + '-waist', labels[name], 44))], { width: 3000, footer: 128 });
plate('wardrobe', [['idris', 'lena', 'omar', 'mei', 'ruth', 'sam', 'ada'].map(name => tile(name + '-full', outfits[name], 34))], { width: 3200, footer: 112 });
plate('sockets', [[tile('frames', 'Glasses + stud', 50), tile('pendant', 'Collar', 50),
  tile('time', 'Watch', 50), tile('cuff', 'Bracelet', 50), tile('band', 'Ring', 50)]], { footer: 134, width: 3600 });

plate('topology', [
  [tile('flow-0', 'LOD0   /   26,756 body triangles', 48), tile('flow-1', 'LOD1   /   14,448 body triangles', 48)],
  [tile('knuckles', 'Finger chains', 50), tile('deltoid', 'Shoulder', 50),
    tile('patella', 'Knee', 50), tile('pivot', 'Eye pivot', 50)],
], { width: 2772, footer: 124 });

plate('motion', [[tile('grasp', 'Cylinder grip', 48), tile('reach', 'Overhead reach', 48),
  tile('seat', 'Seated pose', 48), tile('step', 'Heel strike', 48)]], { footer: 114 });

plate('builds', [
  ['athletic', 'muscular', 'lean', 'soft', 'broad'].map(id => tile('build-' + id, id[0].toUpperCase() + id.slice(1), 42)),
  [tile('elbow', 'Elbow + forearm', 46), tile('knee', 'Patella', 46), tile('heel', 'Achilles', 46)],
], { width: 2680, footer: 112 });
plate('stature', [[tile('stature-short', '25 years  /  1.58 m', 32), tile('stature-average', '50 years  /  1.745 m', 32),
  tile('stature-tall', '75 years  /  1.91 m', 32)]]);

// Lip seal and laugh change little on their own, so they are left out.
const expressions = ['neutral', ...contract.targets.expression.filter(id => !['expr_lip_seal', 'expr_laugh'].includes(id)), 'gaze'];
const tiles = expressions.map(key => {
  const name = key.replace('expr_smile_duchenne', 'Duchenne smile').replace(/^expr_/, '').replaceAll('_', ' ').replace(/ [lr]$/, s => s.toUpperCase());
  return tile('face-' + key, key === 'gaze' ? 'Gaze   /   0.00° error' : name[0].toUpperCase() + name.slice(1), 30);
});
for (const [key, label] of [['surprise', 'Surprise'], ['smirk', 'Amused smirk'], ['focus', 'Focus'],
  ['leak', 'Worry   /   0.50 s'], ['mask', 'Mask   /   1.52 s']]) {
  tiles.push(tile('acting-' + key, label, 30));
}
plate('expressions', Array.from({ length: Math.ceil(tiles.length / 7) }, (_, i) =>
  tiles.slice(i * 7, i * 7 + 7)), { footer: 78 });

plate('plugins', [[tile('clean', 'Base', 49), tile('trim', 'Facial hair', 49), tile('ink', 'Forearm ink', 49)]],
  { footer: 118 });
plate('optics', [[22, 45, 72].map(size => tile('iris-' + size, 'Pupil / iris    ' + size + '%', 46))], { footer: 116 });
const shapes = Object.keys(contract.face.eyes).map(key => tile('eyes-' + key, (key[0].toUpperCase() + key.slice(1)).replace('_', ' '), 40));
plate('eyes', [0, 3, 6].map(i => shapes.slice(i, i + 3)), { width: 2600, footer: 104 });
plate('signing', [[...'hand'].map(letter => tile('sign-' + letter, letter.toUpperCase(), 46))], { width: 2400, footer: 112 });
