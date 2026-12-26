// The runner reuses a pass while the code it entered is the same. A mistake
// here would hide a fault anywhere, so every kind of edit is tried on a small project.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { differences } from '../scripts/test/looks.mjs';
import { Code } from '../scripts/test/parts.mjs';
import { cover } from './support/cover.mjs';

const files = {
  'package.json': '{ "name": "sample", "type": "module", "exports": { ".": "./src/index.mjs" } }',
  'src/index.mjs': "export * from './hair.mjs';\nexport { cut as trim } from './cut.mjs';\n",
  'src/hair.mjs': `import { WIDTH as width } from './sizes.mjs';
import * as styles from './styles.mjs';
const LENGTH = 3, spare = 4;
const table = { length: LENGTH };
const list = [];
list.push('bob');
function helper(x) { return x * width; }
function idle(x) { return x + spare; }
export const grow = n => Math.abs(helper(n)) + table.length;
export class Strand { constructor() { this.n = 1; } get tip() { return this.n; } bend() { return idle(this.n); } }
export const pick = id => styles[id].map(style => style + 1);
export const names = () => list.join();
`,
  'src/sizes.mjs': 'export const WIDTH = 2;\nexport const DEPTH = 9;\n',
  'src/styles.mjs': 'export const short = [1];\nexport const long = [2];\n',
  'src/cut.mjs': 'export function cut(x) { if (x) return x; return never(); }\nfunction never() { return 0; }\nexport default 5;\n',
  'tests/a.test.mjs': `import { Strand, grow, names, pick, trim } from 'sample';
import { near } from './support.mjs';
near(grow(2) + new Strand().tip + pick('short')[0] + trim(1), 11);
names();
`,
  'tests/support.mjs': "export const near = (a, b) => { if (Math.abs(a - b) > 1e-6) throw new Error(a + ' is not ' + b); };\n",
};

test('a pass is reused only while everything the run used is the same', () => {
  const root = mkdtempSync(join(tmpdir(), 'selection-')) + '/', write = (path, text) => writeFileSync(root + path, text), entry = 'tests/a.test.mjs';
  try {
    for (const folder of ['src', 'tests']) mkdirSync(root + folder);
    for (const [path, text] of Object.entries(files)) write(path, text);
    const env = { ...process.env, HUMAN_ROOT: root, HUMAN_TRACE: root + 'trace', HUMAN_MARKED: root + 'marked', HUMAN_KNOWN: '' };
    const run = more => spawnSync(process.execPath, ['--import', fileURLToPath(new URL('../scripts/test/trace.mjs', import.meta.url)), root + entry], { env: { ...env, ...more }, encoding: 'utf8' });
    const { status, stderr } = run();
    assert.equal(status, 0, stderr);
    const used = new Code(root).used(entry, JSON.parse(readFileSync(root + 'trace', 'utf8')).entered);
    assert.deepEqual(new Code(root).changes(entry, used), []);

    // The audit lets the functions of the record run and no others.
    const { helper, ...fewer } = used['src/hair.mjs'];
    for (const [known, passes] of [[used, true], [{ ...used, 'src/hair.mjs': fewer }, false]]) {
      write('known', JSON.stringify(known));
      assert.equal(run({ HUMAN_KNOWN: root + 'known' }).status === 0, passes);
    }

    const edits = (list, reruns) => {
      for (const [path, from, to] of list) {
        assert.ok(files[path].includes(from), from);
        write(path, files[path].replace(from, to));
        assert.equal(new Code(root).changes(entry, used).length > 0, reruns, `${path}: ${from} → ${to}`);
        write(path, files[path]);
      }
    };
    edits([
      ['src/hair.mjs', 'x * width', 'x + width'], ['src/hair.mjs', 'LENGTH = 3', 'LENGTH = 4'], ['src/hair.mjs', '{ length: LENGTH }', '{ length: spare }'],
      ['src/hair.mjs', "push('bob')", "push('lob')"], ['src/hair.mjs', 'WIDTH as width', 'DEPTH as width'], ['src/hair.mjs', 'return this.n; }', 'return 0; }'],
      ['src/hair.mjs', 'style + 1', 'style + 2'], ['src/hair.mjs', 'this.n = 1', 'this.n = 2'], ['src/hair.mjs', 'function helper', 'function Math() {}\nfunction helper'],
      ['src/sizes.mjs', 'WIDTH = 2', 'WIDTH = 3'], ['src/styles.mjs', '[1]', '[7]'], ['src/cut.mjs', 'if (x)', 'if (!x)'],
      ['src/index.mjs', 'cut as trim', 'default as trim'], ['src/index.mjs', "export * from './hair.mjs'", "export const grow = () => 0; export * from './hair.mjs'"],
      ['tests/a.test.mjs', '11', '12'], ['tests/support.mjs', '1e-6', '1e-3'],
    ], true);
    edits([
      ['src/hair.mjs', 'x + spare', 'x - spare'], ['src/hair.mjs', 'spare = 4', 'spare = 4 /* no unit */'], ['src/hair.mjs', 'const table', '// Lengths in metres.\nconst   table'],
      ['src/hair.mjs', 'function idle', 'export const fresh = 1;\nfunction added() { return fresh; }\nfunction idle'], ['src/sizes.mjs', 'DEPTH = 9', 'DEPTH = 8'],
      ['src/cut.mjs', 'return 0', 'return 1'], ['src/hair.mjs', 'return idle(this.n)', 'return 0'],
    ], false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a covering list shows every item and declared pair, and grows with the items alone', () => {
  const list = (word, n) => Array.from({ length: n }, (_, i) => word + i);
  const figures = (hair, from) => cover({ hair: list('hair', hair), collar: list('collar', 3), body: list('body', 6), pose: list('pose', 5) }, { pairs: [['hair', 'collar'], ['body', 'pose']], fixed: [{ hair: 'hair1', body: 'body2' }], from });
  for (const from of [1, 2, 3]) {
    const rows = figures(12, from), seen = (...names) => new Set(rows.map(row => names.map(name => row[name]).join())).size;
    assert.deepEqual([seen('hair', 'collar'), seen('body', 'pose')], [36, 30]);
    assert.deepEqual(rows, figures(12, from));
    assert.ok(rows.length <= 36, rows.length + ' figures');
    assert.ok(figures(13, from).length - rows.length <= 3);
  }
  assert.notDeepEqual(figures(12, 1), figures(12, 2));
});

test('the comparison with main names what changed on an item', () => {
  const mesh = { count: 2, at: [0, 0, 0, 1, 0, 0], shape: 'a', finish: 'b', maps: 'c' }, was = { bob: { cards: mesh }, coat: { cloth: mesh }, ring: { band: mesh }, hat: { felt: mesh } };
  const now = { bob: { cards: { ...mesh, shape: 'd', at: [0, 0, 0, 1, .002, 0] } }, coat: { cloth: { ...mesh, finish: 'd', maps: 'e' } }, ring: { band: mesh, gem: mesh }, scarf: {} };
  assert.deepEqual(differences(was, now), [['bob', 'shape (up to 2.0 mm)'], ['coat', 'material, texture'], ['ring', 'with gem'], ['hat', 'is gone'], ['scarf', 'is new']]);
});

// Each of these once passed for a good run.
test('a full run fails for a killed test, a hung one and a missing figure, says what it skipped and lets go of figures', () => {
  const root = mkdtempSync(join(tmpdir(), 'human-runner-')), at = name => join(root, name), repo = name => fileURLToPath(new URL('../' + name, import.meta.url));
  try {
    for (const folder of ['bases', 'tests', 'src/children']) mkdirSync(at(folder), { recursive: true });
    cpSync(repo('scripts/test'), at('scripts/test'), { recursive: true });
    cpSync(repo('scripts/test.mjs'), at('scripts/test.mjs'));
    symlinkSync(repo('node_modules'), at('node_modules'), 'junction');
    const test = "import test from 'node:test';\n";
    for (const [name, text] of Object.entries({
      'package.json': '{ "name": "sample", "type": "module", "exports": { ".": "./src/children/sample.mjs" } }', 'package-lock.json': '{}', 'contract.json': '{ "families": { "female": {} } }',
      'src/children/sample.mjs': 'export const childAges = [7], teenBases = ["15_female"];', 'bases/female_base.glb': 'figure',
      'tests/skips.test.mjs': test + "test('fine', () => {}); test('rendered', { skip: 'no renderer' }, () => {});",
      'tests/releases.test.mjs': test + `import { setFlagsFromString } from 'node:v8'; import { runInNewContext } from 'node:vm';
        let figure; test('disposes', t => { const h = { dispose() {} }; figure = new WeakRef(h); t.after(() => h.dispose()); });
        test('is let go', async () => { await new Promise(setImmediate); setFlagsFromString('--expose-gc'); runInNewContext('gc')(); if (figure.deref()) throw new Error('still there'); });`,
      'tests/timings.json': '{ "tests/skips.test.mjs": { "seconds": 1, "memory": 100, "slow": { "lost": 0.6 } }, "tests/releases.test.mjs": { "seconds": 1200, "memory": 100, "slow": {} } }',
    })) writeFileSync(at(name), text);
    const run = (more, ...words) => {
      const { HUMAN_KNOWN, HUMAN_TRACE, ...env } = process.env, { status, stdout } = spawnSync(process.execPath, [at('scripts/test.mjs'), 'all', '--bases', at('bases'), ...words], { env: { ...env, HUMAN_TEST_CACHE: at('cache'), ...more }, encoding: 'utf8', timeout: 150e3 });
      return { status, stdout };
    };
    const short = run();
    assert.equal(short.status, 1, short.stdout);
    for (const words of [/1 skipped: no renderer/, /has no child_07\.glb, child_15_female\.glb, baby\.glb/, /skips\.test\.mjs › lost/, /incomplete, no failures: 3 tests passed/]) assert.match(short.stdout, words);
    // A shard that brings nothing back leaves the recorded times alone.
    const before = readFileSync(at('tests/timings.json'), 'utf8'), gone = run({}, '--fresh', '--shards', '2', '--via', 'false', '--record');
    assert.match(gone.stdout, /no result came back/);
    assert.equal(readFileSync(at('tests/timings.json'), 'utf8'), before);
    for (const name of ['child_07', 'child_15_female', 'baby']) writeFileSync(at(`bases/${name}.glb`), 'figure');
    // Shards that run elsewhere come together again. What brought no result runs here, what failed does not.
    writeFileSync(at('tests/fails.test.mjs'), test + `import { appendFileSync } from 'node:fs'; test('fails', () => { appendFileSync(${JSON.stringify(at('tries'))}, 'x'); throw new Error('torn'); });`);
    const shards = ['--fresh', '--shards', '2'];
    assert.equal(run({}, ...shards, '--split', at('shards')).status, 0);
    const plans = [0, 1].map(i => JSON.parse(readFileSync(at(`shards/shard-${i}/plan.json`), 'utf8')).units.map(({ file }) => file)), bad = plans.findIndex(files => files.includes('tests/fails.test.mjs'));
    assert.deepEqual(plans.flat().sort(), ['tests/fails.test.mjs', 'tests/releases.test.mjs', 'tests/skips.test.mjs']);
    const { HUMAN_KNOWN, HUMAN_TRACE, ...env } = process.env, part = spawnSync(process.execPath, [at('scripts/test.mjs'), 'run', at('shards/shard-' + bad), '--bases', at('bases')], { env: { ...env, HUMAN_TEST_CACHE: at('cache') }, encoding: 'utf8' });
    assert.equal(part.status, 1, part.stderr);
    assert.match(part.stdout, /fails: torn/);
    const joined = run({}, ...shards, '--from', at('shards'));
    assert.equal(joined.status, 1);
    for (const words of [/1 part without a result/, /1 failure: 3 tests passed/]) assert.match(joined.stdout, words);
    assert.equal(readFileSync(at('tries'), 'utf8'), 'x');
    // Their passes count from then on, a failure never does.
    const later = run({}, '--from', at('nowhere'));
    assert.equal(later.status, 1);
    for (const words of [/2 passed before on the same code, 1 to run/, /Taken over from the runs at no commit \(4\)/, /1 failure/]) assert.match(later.stdout, words);
    assert.equal(readFileSync(at('tries'), 'utf8'), 'xx');
    rmSync(at('tests/fails.test.mjs'));
    // Known faults are listed at any depth, and so is one that has gone.
    mkdirSync(at('tests/support'));
    writeFileSync(at('tests/support/known.mjs'), "export const faults = [[/a/, /b/, 'a sleeve is torn'], [/a/, /b/, 'a shoe floats']];");
    writeFileSync(at('tests/dies.test.mjs'), test + "const torn = () => { throw new Error('torn'); }; test('wears', t => t.test('a', { todo: 'a sleeve is torn' }, torn)); test('stands', { todo: 'a knee jumps' }, torn); test('sits', () => {});");
    const faulty = run();
    assert.equal(faulty.status, 0, faulty.stdout);
    assert.match(faulty.stdout, /known faults: 2\n  a sleeve is torn\n  a knee jumps\n\n.*known\.mjs.*\n  a shoe floats\n\n/);
    assert.equal(run().stdout.match(/known faults: 2/)?.length, 1, 'a pass that is used again keeps its faults');
    rmSync(at('tests/support'), { recursive: true });
    writeFileSync(at('tests/dies.test.mjs'), test + "test('twin', () => {}); test('twin', () => {});");
    assert.match(run().stdout, /Rename:\n  tests\/dies\.test\.mjs › twin[^]*incomplete, no failures/);
    rmSync(at('tests/dies.test.mjs'));
    assert.equal(run().status, 0);
    writeFileSync(at('tests/dies.test.mjs'), test + "test('too big', () => process.kill(process.pid, 'SIGKILL'));");
    const killed = run();
    assert.equal(killed.status, 1, killed.stdout);
    assert.match(killed.stdout, /1 failure/);
    // It waits for a program that never ends and holds on to the output. Both are stopped.
    writeFileSync(at('tests/dies.test.mjs'), test + `import { spawnSync } from 'node:child_process';
      test('passes', () => {});
      test('waits', async () => { await new Promise(done => setTimeout(done, 200)); spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 200e3)'], { stdio: ['ignore', 'ignore', 'inherit'] }); });`);
    const hung = run({ HUMAN_PATIENCE: '1' });
    assert.equal(hung.status, 1, hung.stdout);
    assert.match(hung.stdout, /hung: stopped after .* The last one before: passes/);
    // Tests that never wait are heard of one by one: together they may take longer than the patience.
    writeFileSync(at('tests/dies.test.mjs'), test + "for (let i = 0; i < 5; i++) test('busy ' + i, () => { for (const from = Date.now(); Date.now() - from < 800;); });");
    const busy = run({ HUMAN_PATIENCE: '1' });
    assert.equal(busy.status, 0, busy.stdout);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('milliseconds are measured in tests/speed alone', () => {
  // Anywhere else such a budget fails a whole run by chance when the machine is busy.
  const tests = new URL('./', import.meta.url), timed = readdirSync(tests).filter(name => name.endsWith('.test.mjs') && /import \{[^}]*\b(spent|slowness)\b/.test(readFileSync(new URL(name, tests), 'utf8')));
  assert.deepEqual(timed, []);
});
