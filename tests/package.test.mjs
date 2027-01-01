import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { posix } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { modules, render } from '../scripts/make-contract.mjs';
import { cut } from '../scripts/test/parts.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('the published exports match the contract', async () => {
  const { exports } = JSON.parse(await read('contract.json')), published = Object.keys(JSON.parse(await read('package.json')).exports);
  assert.deepEqual(published.filter(path => !path.endsWith('.json')).sort(), Object.keys(exports).sort());
  for (const [path, names] of Object.entries(exports)) {
    const module = await import('parametric-human' + path.slice(1));
    assert.deepEqual(Object.keys(module).sort(), [...names].sort(), path);
  }
});

test('the generated modules are current', async () => {
  for (const [source, target] of Object.entries(modules)) assert.equal(await read(target), render(await read(source), source));
});

test('the tables of the contract page name every export and field, and nothing that is gone', async () => {
  const page = await read('CONTRACT.md'), { exports, recipe, options, poseEntry, schema } = JSON.parse(await read('contract.json'));
  const table = heading => page.split('\n' + heading + '\n')[1].match(/(?:^\|.*\n)+/m)[0].trim().split('\n').slice(2).map(row => row.split('|').slice(1, -1));
  const names = cell => [...cell.matchAll(/`([\w$]+)(?=[`(:.])/g)].map(([, name]) => name);
  const paths = Object.fromEntries(table('## Package exports').map(([path, cell]) => [path.trim().replace(/^`parametric-human(.*)`$/, '.$1'), names(cell)]));
  // Some solvers have an entry of their own only, so that nobody loads them by accident.
  for (const [path, list] of Object.entries(exports)) if (path.startsWith('./solvers/')) paths['./solvers'].push(...list.filter(name => exports['./solvers'].includes(name)));
  for (const [path, list] of Object.entries(exports)) assert.deepEqual([...new Set(paths[path])].sort(), [...list].sort(), path);
  for (const [heading, fields] of [['## Assembling a human', recipe], ['### Pose entries', poseEntry]]) {
    assert.deepEqual([...new Set(table(heading).flatMap(([field]) => names(field)))].sort(), [...fields].sort(), heading);
  }
  assert.deepEqual(names(page.match(/^The third argument takes .*$/m)[0]).sort(), [...options].sort());
  assert.ok(page.includes('require schema ' + schema + '.'));
});

// Tests and pictures are in the repository. A script that needs them would fail in the package.
test('the package has every file that its modules import, without tests and pictures', async () => {
  const listed = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: fileURLToPath(root), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  const { files } = Array.isArray(listed) ? listed[0] : Object.values(listed)[0], packed = new Set(files.map(({ path }) => path));
  assert.deepEqual([...packed].filter(path => /^(tests|docs\/media)\//.test(path)), []);
  for (const path of Object.values(JSON.parse(await read('package.json')).exports)) assert.ok(packed.has(posix.normalize(path)), path);
  const lost = [];
  for (const path of packed) if (path.endsWith('.mjs')) for (const [, id] of (await read(path)).matchAll(/(?:^(?:import|export)\b[^;]*?from |^import |\bimport\()'(\.[^']+)'/gm)) {
    if (!packed.has(posix.join(posix.dirname(path), id))) lost.push(path + ' → ' + id);
  }
  assert.deepEqual(lost, []);
});

// A gallery change can leave either a broken image or an old plate in the package.
test('the README embeds every gallery sheet and the WebP files are complete', async () => {
  const markdown = await read('README.md');
  const images = [...markdown.matchAll(/!\[[^\]]+\]\(docs\/media\/([^)]+)\)/g)].map(m => m[1]);
  assert.ok(images.length > 0);
  const sheets = await readdir(new URL('docs/media/', root));
  assert.deepEqual(images.sort(), sheets.filter(name => name.endsWith('.webp')).sort());
  for (const name of images) {
    const data = await readFile(new URL('docs/media/' + name, root));
    assert.equal(data.toString('ascii', 0, 4), 'RIFF', name);
    assert.equal(data.toString('ascii', 8, 12), 'WEBP', name);
    assert.equal(data.readUInt32LE(4) + 8, data.length, name);
  }
});

// A browser has no Node built-ins and needs an import map entry per package.
// `src/node` and `src/pack` run in Node alone. Nothing is loaded while a page runs, but for
// the compiled cloth solvers: they are 77 KB that most of a page does without, and where
// they don't come, those in JavaScript go on.
const later = { 'shared/crew.mjs': ['./kernels.mjs'] };
test('browser modules import only each other and three', async () => {
  for (const name of await readdir(new URL('src/', root), { recursive: true })) {
    if (!name.endsWith('.mjs') || /^(node|pack)\//.test(name)) continue;
    const { imports, parts } = cut(await read('src/' + name));
    assert.deepEqual([...parts.values()].flatMap(({ asks }) => asks), later[name] ?? [], 'src/' + name + ' loads a module while it runs');
    for (const part of parts.values()) assert.ok(!part.names.has('require'), 'src/' + name + ' requires a module');
    for (const id of imports) assert.match(id, /^(three|\.\.?\/(?!(.*\/)?(node|pack)\/)[\w./-]+\.mjs)$/, 'src/' + name);
  }
  assert.doesNotMatch(await read('src/shared/scapulohumeral.mjs'), /^import/m);
});

// A module Web Worker has no import map, so one import of three, however deep, keeps it from starting.
test('the solvers for a worker reach no module of three', async () => {
  const { exports } = JSON.parse(await read('package.json'));
  for (const entry of ['load', 'grip', 'rigid-motion', 'scapulohumeral']) {
    const start = posix.normalize(exports['./solvers/' + entry]), routes = new Map([[start, start]]);
    for (const [path, route] of routes) for (const id of cut(await read(path)).imports) {
      assert.match(id, /^\.\.?\//, route + ' → ' + id);
      const next = posix.join(posix.dirname(path), id);
      if (!routes.has(next)) routes.set(next, route + ' → ' + next);
    }
  }
});

// What solvers may take from `src/shared`. One name a line, so that two branches can add one each.
const forSolvers = `
aids
arm-clearance
bare-feet
bicycle
body-envelope
body-zones
carried-things
cloth
cloth-net
cloth-shading
door-geometry
fingertips
foot-load
grown
gravity
gravity-field
hair-motion
hair-surface
hand-contact
hand-library
hand-model
hand-rest
handshape-angles
hanging
hanging-arms
healing
heels
helpers
hinge-fold
hung
lap-cloth
lap-hands
leading-joint
limb-rig
lip-edge
lowest
luggage
nail-reach
napkin
object-fields
options
own-geometry
packet
pocket-aside
pocket-cloth
pose-grid
pose-names
pregnancy
pressed-skin
random
scapulohumeral
seat-contact
seated
seeded
shader-edit
shoulder-girdle
sign-shapes
sole-profile
solids
speaking
spare-time
step-room
sweat-rates
touch-places
trunk-load
upload
vehicle
worn
worn-handles
worn-surface
`.trim().split('\n');

test('the two layers stay separate', async () => {
  assert.doesNotMatch(await read('src/shared/object-fields.mjs'), /^import/m);
  for (const name of await readdir(new URL('src/solvers/', root))) for (const id of cut(await read('src/solvers/' + name)).imports) {
    if (id.startsWith('../')) assert.ok(forSolvers.some(shared => id === '../shared/' + shared + '.mjs'), 'src/solvers/' + name + ' imports ' + id);
  }
  for (const folder of ['src/', 'src/wardrobe/', 'src/footwear/', 'src/hair/', 'src/accessories/', 'src/props/', 'src/population/']) {
    for (const name of await readdir(new URL(folder, root))) {
      if (name.endsWith('.mjs')) assert.doesNotMatch(await read(folder + name), /from '\.\.?\/solvers/, name);
    }
  }
});
