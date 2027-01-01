// npm test, npm run test:changed, npm run test:all and npm run test:speed. See docs/testing.md.
//
//   node scripts/test.mjs fast|changed|all|speed [words in file names...]
//     --bases <folder>   built bases (default: HUMAN_BASES); `fast` never uses them
//     --minutes <n>      changed: start nothing that would end later (default 5)
//     --since <ref>      changed, looks: compare with this branch or commit (default main)
//     --fresh            forget earlier passes
//     --shards <n> --via <command>   all: split over up to n runs of `<command> <folder>`, one for
//                        every 20 minutes of work, which must call `node scripts/test.mjs run <folder>`
//                        on the same commit. Exit code 75 says that it could not start.
//     --split <folder>   all: only write the plans of up to --shards runs, <folder>/shard-0 and on
//     --from <folder>    all: take the results of those runs, keep their passes, and run here
//                        whatever has no result
//     --jobs <n>         processes at a time; memory may allow fewer
//     --record           all: update tests/timings.json; fast: choose its tests again
//     speed              the budgets in milliseconds of tests/speed, one by one and always anew
//     looks              only the last part of `changed`: which items of the library differ from main
//     audit              rerun what would be skipped, with every function throwing that
//                        the earlier pass did not enter: proof that nothing was missed
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir, loadavg, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { differences } from './test/looks.mjs';
import { Code, cut, digest } from './test/parts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), here = file => join(root, file);
const { values: flags, positionals: [mode, ...words] } = parseArgs({ allowPositionals: true, options: {
  bases: { type: 'string' }, since: { type: 'string', default: 'main' }, minutes: { type: 'string', default: '5' }, fresh: { type: 'boolean' }, jobs: { type: 'string' },
  shards: { type: 'string', default: '1' }, via: { type: 'string' }, split: { type: 'string' }, from: { type: 'string' }, record: { type: 'boolean' } } });
const bases = mode === 'fast' ? '' : resolve(flags.bases ?? process.env.HUMAN_BASES ?? '') === resolve('') ? '' : resolve(flags.bases ?? process.env.HUMAN_BASES);
const store = process.env.HUMAN_TEST_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'parametric-human-tests');
const code = new Code(root), timings = existsSync(here('tests/timings.json')) ? JSON.parse(readFileSync(here('tests/timings.json'), 'utf8')) : {};
// Seconds on a free core. From QUICK on, `npm test` leaves a test out; from LONG on, it gets a process of its own.
const QUICK = .5, EXTRA = 30, LONG = 15, SHARD = 20 * 60, PATIENCE = Number(process.env.HUMAN_PATIENCE ?? 5 * 60);
// Tests that hold one rule for everything of a kind. `npm test` runs them whatever they take, `changed` starts with their files.
const RULES = [/^tests\/continuity/, / attach (to|at live)/], isRule = (file, name = '') => RULES.some(rule => rule.test(file + ' › ' + name));

// Passes only count on the same kind of machine, packages and settings.
const { HUMAN_BASES, HUMAN_TEST_CACHE, ...settings } = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(HUMAN_|WARDROBE_|VRM_|BLENDER$)/.test(name)));
const setting = [process.version.split('.')[0], process.arch, digest(['package-lock.json', 'scripts/test/trace.mjs', 'scripts/test/report.mjs'].map(name => readFileSync(here(name), 'utf8')).join()), JSON.stringify(settings), bases ? 'bases' : ''].join(' ');

// A unit is what one process runs: a file, or a long test of it, or the file without those.
const quoted = names => '^(?:' + names.map(name => name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('|') + ')$';
function unitsOf(file) {
  if (mode === 'speed') return [{ file, skip: [] }];
  const slow = timings[file]?.slow ?? {}, over = limit => Object.keys(slow).filter(name => slow[name] >= limit).sort();
  if (mode === 'fast' || mode === 'audit' && !bases) return [{ file, skip: words.length || flags.record ? [] : over(QUICK).filter(name => !timings[file].quick?.includes(name) && !isRule(file, name)) }];
  return [{ file, skip: over(LONG) }, ...over(LONG).map(only => ({ file, only }))];
}
const idOf = unit => unit.file + (unit.only ? ' › ' + unit.only : unit.skip.length ? ' without ' + digest(unit.skip.join()) : '');
// A file without timings starts early: a long one that starts last keeps everybody waiting. Without built figures it is short.
const expected = unit => unit.only ? timings[unit.file].slow[unit.only] : (timings[unit.file]?.seconds ?? (mode === 'fast' ? 5 : 120)) - unit.skip.reduce((sum, name) => sum + timings[unit.file].slow[name], 0);

// What a path held: a file, a listing or nothing.
const held = new Map();
function content(path) {
  if (!held.has(path)) {
    const file = path.startsWith('bases:') ? join(bases, path.slice(6)) : resolve(root, path), stat = existsSync(file) && statSync(file);
    held.set(path, !stat ? 'none' : digest(stat.isDirectory() ? readdirSync(file).sort().join() : readFileSync(file)));
  }
  return held.get(path);
}
const short = path => bases && !relative(bases, path).startsWith('..') ? 'bases:' + relative(bases, path) : path.startsWith(root) ? path.slice(root.length) || '.' : path;

// The figures that a build makes. Many tests run once for each file they find, so
// without this list a missing one would go unnoticed.
async function modelsOfBuild() {
  const { childAges, teenBases } = await import('../src/children/sample.mjs'), { families } = JSON.parse(readFileSync(here('contract.json'), 'utf8'));
  return [...Object.keys(families).map(name => name + '_base.glb'), ...childAges.map(age => `child_${String(age).padStart(2, '0')}.glb`), ...teenBases.map(key => `child_${key}.glb`), 'baby.glb'];
}
const modelsHere = models => Object.fromEntries(models.map(name => [name, content('bases:' + name)]));

// Earlier passes of a file, newest first, each with what has changed since.
const shelf = file => join(store, 'passes', file.replace(/^tests\/|\.test\.mjs$/g, '')), shelves = new Map();
function passes(file) {
  if (!shelves.has(file)) {
    const folder = shelf(file), names = existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.gz')).sort().reverse() : [];
    for (const name of names.slice(80)) rmSync(join(folder, name), { force: true });
    shelves.set(file, names.slice(0, 80).map(name => { try { return JSON.parse(gunzipSync(readFileSync(join(folder, name)))); } catch { return {}; } }).filter(pass => pass.setting === setting));
  }
  return shelves.get(file);
}
function keep({ file, only, skip }, pass) {
  mkdirSync(shelf(file), { recursive: true });
  const path = join(shelf(file), Date.now() + '-' + digest(JSON.stringify([only, skip, pass.used]))), text = gzipSync(JSON.stringify({ only, skip, ...pass }));
  writeFileSync(path, text);
  renameSync(path, path + '.gz');
}
const changesOf = pass => pass.changes ??= [...Object.entries(pass.reads).filter(([path, hash]) => content(path) !== hash).map(([path]) => path), ...code.changes(pass.file, pass.used)];
// The pass that answers for a unit now, whatever the split was when it ran, or the closest one.
function lookUp({ file, only, skip }) {
  const all = passes(file), good = name => all.find(pass => (pass.only === name || !pass.only && pass.tests.some(test => test.name === name)) && !changesOf(pass).length);
  if (only) {
    const pass = good(only), ran = pass?.tests.filter(test => test.name === only);
    if (pass) return { ...pass, whole: true, seconds: ran[0]?.seconds ?? 0, tests: ran };
  } else for (const pass of all) {
    if (pass.only || changesOf(pass).length) continue;
    const more = pass.skip.filter(name => !skip.includes(name)), others = more.map(good);
    if (!others.every(Boolean)) continue;
    const used = structuredClone(pass.used), tests = pass.tests.filter(test => !skip.includes(test.name));
    for (const [i, other] of others.entries()) {
      for (const path in other.used) Object.assign(used[path] ??= {}, other.used[path]);
      tests.push(...other.tests.filter(test => test.name === more[i]));
    }
    return { ...pass, whole: true, used, tests };
  }
  const near = all.filter(pass => only ? pass.only === only || !pass.only : !pass.only);
  return near.length ? near.reduce((a, b) => changesOf(b).length < changesOf(a).length ? b : a) : null;
}

let work;
// Each test process leads a group of its own, so that what it started ends with it.
const groups = new Set(), end = child => { try { if (process.platform === 'win32') child.kill('SIGKILL'); else process.kill(-child.pid, 'SIGKILL'); } catch { /* it has just ended */ } };
process.on('exit', () => groups.forEach(end));
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(signal, () => process.exit(code));

// Seconds without a finished test after which a unit counts as hung. An unknown
// file may take longer, and so may everything on a busy machine.
const patience = unit => Math.max(PATIENCE, 3 * (timings[unit.file] ? expected(unit) : PATIENCE)) * Math.max(1, loadavg()[0] / availableParallelism());

function run(unit) {
  const out = join(work, digest(idOf(unit))), { file, only, skip } = unit;
  const args = ['--import', here('scripts/test/trace.mjs'), '--import', here('scripts/test/brief.mjs'), '--test-reporter=' + here('scripts/test/report.mjs'), '--test-reporter-destination=' + out + '.lines'];
  if (only) args.push('--test-name-pattern=' + quoted([only])); else if (skip.length) args.push('--test-skip-pattern=' + quoted(skip));
  if (unit.known) writeFileSync(out + '.known', JSON.stringify(unit.known));
  const env = { ...process.env, ...unit.known && { HUMAN_KNOWN: out + '.known' }, HUMAN_TRACE: out + '.trace', HUMAN_ROOT: root, HUMAN_MARKED: join(store, 'marked'), HUMAN_BASES: bases };
  if (mode === 'fast' && flags.record) env.HUMAN_EACH = 1;
  if (!bases) delete env.HUMAN_BASES;
  delete env.NODE_TEST_CONTEXT; // set inside `node --test`, where results would go to that run instead
  const from = Date.now();
  return new Promise(done => {
    const child = spawn(process.execPath, [...args, here(file)], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    let errors = '', waited = 0, finished = 0, hung = false;
    const ended = () => existsSync(out + '.ended') ? readFileSync(out + '.ended', 'utf8').split('\n').slice(0, -1) : [];
    groups.add(child);
    // Counted in ticks: a machine that slept has not waited.
    const watch = setInterval(() => {
      const { length } = ended();
      if (length > finished) [finished, waited] = [length, 0];
      if (++waited > patience(unit)) { hung = true; end(child); }
    }, 1000);
    child.stderr.on('data', data => errors = (errors + data).slice(-3000));
    child.on('close', (status, signal) => {
      clearInterval(watch);
      groups.delete(child);
      const lines = existsSync(out + '.lines') ? readFileSync(out + '.lines', 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
      const failed = lines.filter(line => line.failed), result = { unit, hung, seconds: (Date.now() - from) / 1000, tests: lines.filter(line => !line.nesting).map(({ name, seconds, skipped, known, failed }) => ({ name, seconds, skipped, known, failed })), failed };
      if (hung) failed.push({ name: only ?? file, message: `hung: stopped after ${minutes(waited)} in which no test finished. ${ended().length ? 'The last one before: ' + ended().at(-1) : 'None had finished before'}` });
      else if (status !== 0 && !failed.length) failed.push({ name: file, message: `stopped with ${signal ?? 'status ' + status}\n` + errors });
      if (existsSync(out + '.trace')) Object.assign(result, traced(unit, JSON.parse(readFileSync(out + '.trace', 'utf8')), result));
      for (const kind of ['.lines', '.trace', '.ended', '.known']) rmSync(out + kind, { force: true });
      done(result);
    });
  });
}
function traced(unit, trace, { tests, seconds }) {
  const used = code.used(unit.file, trace.entered), reads = {};
  for (const path of trace.reads.map(short)) if (!path.includes('node_modules/')) reads[path] = content(path);
  // Code that changed under our feet, or that asks for modules by a computed name, says nothing for later.
  const steady = Object.keys(used).every(path => new Code(root).module(path).whole === code.module(path).whole);
  const pass = { file: unit.file, setting, commit: commit(), used, reads, seconds, memory: Math.round(trace.memory), tests: tests.map(({ name, seconds, skipped, known }) => ({ name, seconds, skipped, known })) };
  return { pass, each: trace.each, lasting: steady && !trace.opaque && !code.blind(used) };
}

// Megabytes that may be used now.
const memory = () => Math.min(process.availableMemory(), process.constrainedMemory() || Infinity) / 2 ** 20 * .85;

const cores = availableParallelism(), jobs = mode === 'speed' ? 1 : Number(flags.jobs) || (mode === 'fast' ? Math.max(Math.min(cores, 4), cores >> 1) : Math.max(2, Math.floor(cores / 3)));
// Runs units side by side as memory allows, budgets in milliseconds one by one.
async function runAll(units, { until = Infinity, tell = () => {} } = {}) {
  const fast = mode === 'fast', room = memory();
  const list = [...units], results = [], left = [], running = new Map();
  let slowness = 1, spent = 0, hoped = 0;
  // The memory in the timings is that with built figures, the synthetic one takes less than half.
  const need = unit => (timings[unit.file]?.memory ?? 700) / (fast ? 2 : 1), fits = unit => Date.now() + expected(unit) * slowness * 1000 <= until;
  const start = unit => running.set(unit, run(unit).then(async result => {
    if (result.failed.length && !result.hung && mode === 'speed') { const again = await run(unit); if (!again.failed.length) result = { ...again, second: true }; }
    running.delete(unit);
    if (!result.failed.length && result.lasting && !unit.known && mode !== 'speed') keep(unit, result.pass);
    if (!result.hung) { spent += result.seconds; hoped += expected(unit); }
    if (hoped > 20) slowness = Math.max(.3, spent / hoped);
    results.push(result);
    tell(result, results.length);
  }));
  while (list.length || running.size) {
    while (list.length && running.size < jobs) {
      if (!fits(list[0])) { left.push(list.shift()); continue; }
      const used = [...running.keys()].reduce((sum, unit) => sum + need(unit), 0), i = list.findIndex(unit => fits(unit) && (!running.size || used + need(unit) < room));
      if (i < 0) break;
      start(list.splice(i, 1)[0]);
    }
    if (running.size) await Promise.race(running.values());
  }
  return { results, left };
}

// The rarest changed parts first, each with its cheapest unit; then what covers most for its time.
function byRisk(units, found) {
  const users = new Map();
  for (const unit of units) for (const part of found.get(unit)?.changes ?? []) users.set(part, [...users.get(part) ?? [], unit]);
  const order = new Set([...units.filter(unit => isRule(unit.file)), ...units.filter(unit => !found.get(unit) && isNew(unit.file))]);
  for (const [, list] of [...users].sort((a, b) => a[1].length - b[1].length)) if (!list.some(unit => order.has(unit))) order.add(list.reduce((a, b) => expected(b) < expected(a) ? b : a));
  // A new entry in a catalogue touches everybody; those who use most of that module come first.
  const files = new Set([...users.keys()].map(part => part.split(' ')[0])), share = new Map(units.map(unit => [unit, 0]));
  for (const file of files) {
    const counts = units.map(unit => Object.keys(found.get(unit)?.used[file] ?? {}).length), most = Math.max(...counts), least = Math.min(...counts);
    units.forEach((unit, i) => share.set(unit, share.get(unit) + (most > least ? (counts[i] - least) / (most - least) : 0)));
  }
  const worth = new Map(units.map(unit => [unit, (share.get(unit) ** 2 + (found.get(unit)?.changes ?? []).reduce((sum, part) => sum + 1 / users.get(part).length, 0)) / (2 + expected(unit))]));
  return [...order, ...units.filter(unit => !order.has(unit)).sort((a, b) => worth.get(b) - worth.get(a) || expected(a) - expected(b))];
}

const git = (...args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 2 ** 28 }); } catch { return ''; } };
// What a pass is remembered by.
let stand;
const commit = () => stand ??= (git('rev-parse', '--short=8', 'HEAD').trim() || 'no commit') + (git('status', '--porcelain', '--untracked-files=no') && ' with edits');
let since;
const base = () => since ??= git('merge-base', 'HEAD', flags.since).trim() || 'HEAD';
const isNew = file => (isNew.list ??= new Set((git('diff', '--name-only', '--diff-filter=A', base()) + git('ls-files', '--others', '--exclude-standard')).split('\n'))).has(file);
// Functions that differ from main and that none of these runs entered.
function untested(uses) {
  const files = (git('diff', '--name-only', base(), '--', 'src', 'examples/plugins') + git('ls-files', '--others', '--exclude-standard', 'src')).split('\n').filter(file => file.endsWith('.mjs') && existsSync(here(file)));
  return files.flatMap(file => {
    const before = cut(git('show', base() + ':' + file)).parts, now = code.module(file);
    return now.functions.map(f => f.id).filter(id => before.get(id)?.hash !== now.parts.get(id).hash && !uses.some(used => used[file]?.[id])).map(id => file + ' ' + id);
  });
}

// Everything the library draws, here and at the commit this branch left `--since`.
async function compareLooks() {
  const from = base(), changed = git('diff', '--name-only', from, '--', 'src', 'examples', 'contract.json') + git('ls-files', '--others', '--exclude-standard', 'src');
  if (!changed) return null;
  const script = 'scripts/test/looks.mjs', kept = join(store, 'looks', digest([from, process.version, readFileSync(here(script)), bases && ['female_base', 'male_base', 'child_07'].map(name => content(`bases:${name}.glb`))].join()) + '.gz');
  const jobs = Math.max(1, Math.min(availableParallelism() >> 1, Math.floor(memory() / 700)));
  const draw = async folder => Object.fromEntries((await Promise.all(Array.from({ length: jobs }, (_, k) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(folder, script), k, jobs], { cwd: folder, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, HUMAN_BASES: bases }, timeout: 30 * 60e3 }), out = [];
    child.stdout.on('data', data => out.push(data));
    child.on('close', (status, signal) => status !== 0 ? fail(new Error('looks.mjs stopped with ' + (signal ?? 'status ' + status))) : done(Buffer.concat(out).toString().split('\n').filter(Boolean).map(line => JSON.parse(line))));
  })))).flat());
  if (!existsSync(kept)) {
    const folder = join(work, 'before');
    mkdirSync(folder);
    execFileSync('tar', ['-x', '-C', folder], { input: execFileSync('git', ['archive', from], { cwd: root, maxBuffer: 2 ** 30 }) });
    symlinkSync(realpathSync(here('node_modules')), join(folder, 'node_modules'), 'junction');
    mkdirSync(join(folder, 'scripts/test'), { recursive: true });
    copyFileSync(here(script), join(folder, script));
    let before;
    try { before = await draw(folder); }
    catch (error) { return console.log(`\nThe library is not compared: ${flags.since} does not work with these bases (${error.message}). Name a branch that does with --since.`); }
    mkdirSync(join(store, 'looks'), { recursive: true });
    writeFileSync(kept, gzipSync(JSON.stringify(before)));
  }
  return differences(JSON.parse(gunzipSync(readFileSync(kept))), await draw(root));
}
function tellLooks(list) {
  if (!list) return;
  if (!list.length) return console.log(`\nEverything in the library looks as it does on ${flags.since}.`);
  const alike = new Map();
  for (const [item, what] of list) alike.set(what, [...alike.get(what) ?? [], item]);
  const lines = [...alike].sort((a, b) => b[1].length - a[1].length).map(([what, all]) => `${all.slice(0, 8).join(', ')}${all.length > 8 ? ` and ${all.length - 8} more` : ''}: ${what}`);
  console.log(`\n${plural(list.length, 'item')} of the library ${list.length === 1 ? 'differs' : 'differ'} from ${flags.since}. Is that what you meant?\n  ${lines.slice(0, 25).join('\n  ')}${lines.length > 25 ? `\n  and ${lines.length - 25} more kinds of change` : ''}`);
}

// Checks that only run when asked for: [the setting, what it adds, how].
const EXTRAS = [['HUMAN_SWEEP', 'the wide sweeps over bodies and poses', 'HUMAN_SWEEP=1'], ['VRM_SCHEMAS', 'VRM files against the schemas of the specification', 'VRM_SCHEMAS=<their folder>']];
function tellExtras() {
  const texts = ['tests/', 'tests/support/'].filter(folder => existsSync(here(folder))).flatMap(folder => readdirSync(here(folder)).filter(name => name.endsWith('.mjs')).map(name => readFileSync(here(folder + name), 'utf8')));
  const out = EXTRAS.filter(([name]) => !process.env[name] && texts.some(text => text.includes('process.env.' + name)));
  if (out.length) console.log(`\nLeft out unless asked for:\n  ${out.map(([, what, how]) => `${what} (${how})`).join('\n  ')}`);
}

// Names what was left out and why. True if a full run lacks figures that a build makes.
function tellSkipped(results, missing) {
  const tests = results.flatMap(({ unit, file = unit.file, tests }) => tests.map(test => ({ ...test, id: file + ' › ' + test.name }))), skipped = tests.filter(test => test.skipped && test.skipped !== 'known fault'), seen = new Set(tests.map(test => test.id)), why = new Map();
  for (const { skipped: reason } of skipped) why.set(reason, (why.get(reason) ?? 0) + 1);
  if (skipped.length) console.log(`\n${skipped.length} skipped: ${[...why].sort((a, b) => b[1] - a[1]).map(([reason, n]) => reason + (why.size > 1 ? ` (${n})` : '')).join(', ')}`);
  const twins = [...new Set(tests.map(({ id }) => id).filter((id, i, ids) => ids.indexOf(id) !== i))];
  if (twins.length) console.log(`\nTwo tests of a file with one name are run and timed as one. Rename:\n  ${twins.slice(0, 12).join('\n  ')}`);
  if (mode !== 'all' || !bases || words.length) return twins.length > 0;
  const lost = Object.entries(timings).flatMap(([file, { slow }]) => Object.keys(slow).map(name => file + ' › ' + name)).filter(id => !seen.has(id));
  if (lost.length) console.log(`\nIn tests/timings.json, but not found any more:\n  ${lost.slice(0, 12).join('\n  ')}${lost.length > 12 ? `\n  and ${lost.length - 12} more` : ''}`);
  if (missing.length) console.log(`\nNot the whole suite: ${bases} has no ${missing.join(', ')}. The build makes ${missing.length === 1 ? 'it' : 'them'}.`);
  return missing.length + twins.length > 0;
}

// Names the known faults that showed. A full run without failures also tells which of known.mjs did not.
async function tellKnown(results, full) {
  const shown = new Set(results.flatMap(({ tests }) => tests.flatMap(({ known = [] }) => known))), list = here('tests/support/known.mjs');
  if (shown.size) console.log(`\nknown faults: ${shown.size}\n  ${[...shown].join('\n  ')}`);
  const gone = full && existsSync(list) ? (await import(pathToFileURL(list))).faults.map(([, , fault]) => fault).filter(fault => !shown.has(fault)) : [];
  if (gone.length) console.log(`\nIn tests/support/known.mjs, but did not show. Repaired? Then delete the line:\n  ${gone.join('\n  ')}`);
}

// Every module must at least load: a broken one can break a user before any test meets it.
function loads() {
  const files = [...new Set(Object.values(code.manifest.exports).filter(file => file.endsWith('.mjs')))];
  const text = files.map(file => `import ${JSON.stringify(new URL('../' + file, import.meta.url).href)};`).join('');
  execFileSync(process.execPath, ['--input-type=module', '-e', text], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
}

function record(all) {
  const next = {};
  for (const { unit: { file }, pass } of all.filter(item => item.pass)) {
    const entry = next[file] ??= { seconds: 0, memory: 0, slow: {} };
    for (const { name, seconds } of pass.tests) { entry.seconds += seconds; if (seconds >= QUICK) entry.slow[name] = seconds < LONG ? Number(seconds.toFixed(1)) : Math.round(seconds); }
    entry.memory = Math.max(entry.memory, pass.memory);
  }
  for (const [file, entry] of Object.entries(next)) {
    entry.seconds = Math.ceil(entry.seconds);
    const quick = timings[file]?.quick?.filter(name => name in entry.slow);
    if (quick?.length) entry.quick = quick;
  }
  save({ ...timings, ...next });
}

// `npm test` has the tests under QUICK seconds, those under RULES, and of the others those that
// enter the most new functions for their time, up to EXTRA seconds together.
function chooseQuick(results) {
  const tests = results.flatMap(({ unit: { file }, tests, each = {} }) => tests.map(({ name, seconds }) => ({ file, name, seconds, enters: (each[name] ?? []).filter(id => id.startsWith('src/')) })));
  const always = test => test.seconds < QUICK || isRule(test.file, test.name);
  const seen = new Set(tests.filter(always).flatMap(test => test.enters)), open = tests.filter(test => !always(test));
  for (const file in timings) delete timings[file].quick;
  for (let left = EXTRA; open.length;) {
    const worth = test => test.seconds > left ? 0 : test.enters.reduce((sum, id) => sum + !seen.has(id), 0) / test.seconds;
    const best = open.reduce((a, b) => worth(b) > worth(a) ? b : a);
    if (!worth(best)) break;
    open.splice(open.indexOf(best), 1);
    left -= best.seconds;
    for (const id of best.enters) seen.add(id);
    const entry = timings[best.file] ??= { seconds: 0, memory: 700, slow: {} };
    entry.slow[best.name] ??= Number(best.seconds.toFixed(1));
    (entry.quick ??= []).push(best.name);
  }
  save(timings);
  console.log(`npm test now enters ${seen.size} functions of src; all of these tests enter ${new Set(tests.flatMap(test => test.enters)).size}.`);
}
const save = table => writeFileSync(here('tests/timings.json'), JSON.stringify(Object.fromEntries(Object.entries(table).filter(([file]) => existsSync(here(file))).sort(([a], [b]) => a < b ? -1 : 1)), null, 1) + '\n');

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's'), minutes = seconds => seconds < 90 ? Math.round(seconds) + ' s' : (seconds / 60).toFixed(1) + ' min';
const began = Date.now();
mkdirSync(store, { recursive: true });
work = mkdtempSync(join(tmpdir(), 'human-tests-'));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));

if (mode === 'looks') tellLooks(await compareLooks());
else if (mode === 'run') {
  // One shard: run the units of <folder>/plan.json and leave <folder>/results.gz.
  const folder = resolve(words[0]), { units, models } = JSON.parse(readFileSync(join(folder, 'plan.json'), 'utf8')), here = modelsHere(Object.keys(models));
  const other = Object.keys(models).filter(name => here[name] !== models[name]);
  if (other.length) {
    writeFileSync(join(folder, 'results.gz'), gzipSync(JSON.stringify({ error: 'missing or different on that machine: ' + other.join(', ') })));
    process.exit(1);
  }
  const { results } = await runAll(units, { tell: ({ unit, seconds, failed }) => {
    console.log(failed.length ? '✖' : '✔', idOf(unit), minutes(seconds));
    for (const { name, message } of failed) console.log(`  ${name}: ${message}`.replaceAll('\n', '\n    '));
  } });
  writeFileSync(join(folder, 'results.gz'), gzipSync(JSON.stringify({ results })));
  process.exitCode = results.some(({ failed }) => failed.length) ? 1 : 0;
} else if (mode === 'audit') {
  const files = readdirSync(here('tests')).filter(name => name.endsWith('.test.mjs') && (!words.length || words.some(word => name.includes(word))));
  const units = files.flatMap(name => unitsOf('tests/' + name)).flatMap(unit => { const pass = lookUp(unit); return pass?.whole ? [{ ...unit, known: pass.used }] : []; });
  const { results } = await runAll(units, { tell: ({ unit, failed }) => { for (const { name, message } of failed) console.log(`✖ ${idOf(unit)} › ${name}: ${message}`); } });
  console.log(`${plural(results.filter(result => !result.failed.length).length, 'part')} of ${results.length} passed with every other function throwing.`);
  process.exitCode = results.some(result => result.failed.length) ? 1 : 0;
} else if (['fast', 'changed', 'all', 'speed'].includes(mode)) {
  loads();
  // Budgets in milliseconds stay out of the other runs: a busy machine fails them by chance.
  const folder = mode === 'speed' ? 'tests/speed/' : 'tests/', files = readdirSync(here(folder)).filter(name => name.endsWith('.test.mjs') && (!words.length || words.some(word => (folder + name).includes(word)))).map(name => folder + name);
  const units = files.flatMap(unitsOf), found = new Map(units.map(unit => [unit, flags.fresh || mode === 'speed' ? null : lookUp(unit)]));
  const same = units.filter(unit => found.get(unit)?.whole), open = units.filter(unit => !same.includes(unit));
  // All of them run in the end, except with `changed`: then the longest go first, so that none is left alone at the end.
  const todo = mode === 'changed' ? byRisk(open, found) : open.sort((a, b) => expected(b) - expected(a));
  const models = bases ? await modelsOfBuild() : [], missing = models.filter(name => content('bases:' + name) === 'none');
  if (mode !== 'fast' && !bases) console.log('No bases given (--bases or HUMAN_BASES): tests on the built figures are left out.');
  if (missing.length) console.log(`${bases} has no ${missing.join(', ')}: tests on ${missing.length === 1 ? 'it' : 'them'} are left out.`);
  console.log(`${plural(units.length, 'part')} of ${plural(files.length, 'test file')}: ${same.length} passed before on the same code, ${todo.length} to run, ${flags.split || flags.via || flags.from ? `about ${minutes(todo.reduce((sum, unit) => sum + expected(unit), 0))} of work` : `about ${minutes(todo.reduce((sum, unit) => sum + expected(unit) + 1, 0) / Math.min(jobs, todo.length || 1))} with ${jobs} at a time on a free machine`}.`);

  const print = ({ unit, seconds, failed, second }, count) => {
    for (const { name, message, lost } of failed) console.log(`\n✖ ${lost ? name : unit.file + ' › ' + name}\n  ${message.replaceAll('\n', '\n  ')}` + (lost ? '' : `\n  Again: ${process.env.HUMAN_SEED ? `HUMAN_SEED=${process.env.HUMAN_SEED} ` : ''}${bases ? `HUMAN_BASES=${bases} ` : ''}node --test ${name === unit.file ? '' : `--test-name-pattern='${quoted([name]).replaceAll("'", '.')}' `}${unit.file}`));
    if (second) console.log(`! ${idOf(unit)} passed only at the second try`);
    if (count && (seconds > 60 || count % 20 === 0)) console.log(`  ${count} of ${todo.length}, ${minutes((Date.now() - began) / 1000)}`);
  };
  // Before the tests, so that it counts towards the minutes.
  const looks = mode === 'changed' && !words.length ? await compareLooks() : null;
  let results, left = [];
  const needed = Math.ceil(todo.reduce((sum, unit) => sum + expected(unit) + 2, 0) / SHARD);
  const split = most => {
    const shards = Array.from({ length: Math.min(Number(flags.shards), most) }, () => ({ units: [], sum: 0 }));
    for (const unit of todo) { const s = shards.reduce((a, b) => b.sum < a.sum ? b : a); s.units.push(unit); s.sum += expected(unit) + 2; }
    return shards.filter(s => s.units.length).map(({ units }) => units);
  };
  const plan = (folder, units) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'plan.json'), JSON.stringify({ units, models: modelsHere(models.filter(name => !missing.includes(name))) }));
  };
  const brought = folder => { const file = join(folder, 'results.gz'); return existsSync(file) ? JSON.parse(gunzipSync(readFileSync(file))) : {}; };
  if (mode === 'all' && flags.split) {
    split(needed).forEach((units, i) => plan(join(flags.split, 'shard-' + i), units));
    process.exit();
  } else if (mode === 'all' && flags.from) {
    // Whatever has no result, because its machine was lost or never asked, runs here. What failed has one.
    const back = new Map((existsSync(flags.from) ? readdirSync(flags.from) : []).flatMap(name => brought(join(flags.from, name)).results ?? []).map(item => [idOf(item.unit), item]));
    results = todo.flatMap(unit => back.get(idOf(unit)) ?? []);
    for (const item of results) { if (item.lasting && !item.failed.length) keep(item.unit, item.pass); print(item, 0); }
    const rest = todo.filter(unit => !back.has(idOf(unit)));
    if (rest.length) console.log(`\n${plural(rest.length, 'part')} without a result from another machine, run here:`);
    results.push(...(await runAll(rest, { tell: print })).results);
  } else if (mode === 'all' && flags.via) {
    const refused = [], shards = split(needed);
    const parts = await Promise.all(shards.map((units, i) => new Promise(done => {
      const folder = join(work, 'shard-' + i);
      plan(folder, units);
      spawn(flags.via, [folder], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, HUMAN_BASES: bases } }).on('close', status => {
        if (status === 75) { refused.push(i); return done([]); }
        const { results: list = [], error = 'no result came back' } = brought(folder), back = new Set(list.map(item => idOf(item.unit)));
        const lost = units.filter(unit => !back.has(idOf(unit)));
        if (lost.length) list.push({ unit: lost[0], seconds: 0, tests: [], failed: [{ name: 'shard ' + i, lost: true, message: `${error}. Not run: ${lost.map(idOf).join(', ')}`.slice(0, 2000) }] });
        for (const item of list) { if (item.lasting && !item.failed.length) keep(item.unit, item.pass); print(item, 0); }
        console.log(`  shard ${i} back after ${minutes((Date.now() - began) / 1000)}`);
        done(list);
      });
    })));
    if (refused.length) {
      console.error(`\n${plural(refused.length, 'shard')} of ${parts.length} could not start, so this is no result. What the others passed is kept for the next run.`);
      process.exit(2);
    }
    results = parts.flat();
  } else ({ results, left } = await runAll(todo, { tell: print, until: mode === 'changed' ? began + Number(flags.minutes) * 60e3 : Infinity }));

  const count = list => list.reduce((sum, { tests }) => sum + tests.filter(test => !test.failed && !test.skipped).length, 0), failures = results.flatMap(({ failed }) => failed);
  if (mode === 'changed') {
    const unseen = untested([...results.map(({ pass }) => pass?.used ?? {}), ...same.map(unit => found.get(unit).used)]);
    if (unseen.length) console.log(`\nChanged code that no test here entered:\n  ${unseen.slice(0, 20).join('\n  ')}${unseen.length > 20 ? `\n  and ${unseen.length - 20} more` : ''}`);
    tellLooks(looks);
    if (left.length) console.log(`\nAffected but not run within ${flags.minutes} minutes (${minutes(left.reduce((sum, unit) => sum + expected(unit), 0))} of work):\n  ${left.slice(0, 12).map(idOf).join('\n  ')}${left.length > 12 ? `\n  and ${left.length - 12} more` : ''}`);
  }
  if (mode === 'all' && bases && !words.length) tellExtras();
  const incomplete = mode !== 'fast' && tellSkipped([...results, ...same.map(unit => found.get(unit))], missing);
  // Growth is watched here: what costs clearly more than tests/timings.json says, and what slows `npm test`.
  const took = results.flatMap(({ unit, tests }) => tests.map(({ name, seconds }) => ({ unit, name, seconds })));
  if (mode === 'fast' && !words.length && !flags.record) {
    const heavy = took.filter(({ seconds }) => seconds > 10 * QUICK).sort((a, b) => b.seconds - a.seconds).slice(0, 5);
    if (heavy.length) console.log(`\nSlow for npm test:\n  ${heavy.map(({ unit, name, seconds }) => `${minutes(seconds)}  ${unit.file} › ${name}`).join('\n  ')}`);
  }
  if (mode === 'all' && Object.keys(timings).length) {
    const now = {};
    for (const { unit, seconds } of took) now[unit.file] = (now[unit.file] ?? 0) + seconds;
    const whole = new Set(files.filter(file => units.every(unit => unit.file !== file || todo.includes(unit))));
    const pace = Object.keys(now).reduce((sum, file) => sum + now[file], 0) / Math.max(1, Object.keys(now).reduce((sum, file) => sum + (timings[file]?.seconds ?? 0), 0));
    const usual = file => (timings[file]?.seconds ?? 0) * Math.max(1, pace), grown = [...whole].map(file => [file, (now[file] ?? 0) - usual(file)]).filter(([file, more]) => more > 30 && more > usual(file) / 2).sort((a, b) => b[1] - a[1]);
    console.log(`\n${minutes(took.reduce((sum, { seconds }) => sum + seconds, 0))} of tests${grown.length ? '. Grown since tests/timings.json:\n  ' + grown.map(([file, more]) => `+${minutes(more)}  ${file}`).join('\n  ') : '.'}`);
  }
  const taken = new Map();
  for (const unit of same) { const { commit = 'an earlier commit', tests } = found.get(unit); taken.set(commit, (taken.get(commit) ?? 0) + tests.length); }
  if (taken.size) console.log(`\nTaken over from the runs at ${[...taken].sort((a, b) => b[1] - a[1]).map(([commit, n]) => `${commit} (${n})`).join(', ')}.`);
  if (flags.record && mode === 'fast') chooseQuick(results);
  // Half a run knows half the times.
  else if (flags.record && !failures.some(({ lost }) => lost)) record([...results, ...same.map(unit => ({ unit, pass: found.get(unit) }))]);
  if (mode !== 'fast') await tellKnown([...results, ...same.map(unit => found.get(unit))], mode === 'all' && bases && !words.length && !missing.length && !failures.length);
  console.log(`\n${failures.length ? '✖ ' + plural(failures.length, 'failure') : incomplete ? '✖ incomplete, no failures' : '✔ no failures'}: ${plural(count(results), 'test')} passed now, ${count(same.map(unit => found.get(unit)))} earlier on the same code, in ${minutes((Date.now() - began) / 1000)}.`);
  process.exitCode = failures.length || incomplete ? 1 : 0;
} else {
  console.error('usage: node scripts/test.mjs fast|changed|all|speed|looks|audit');
  process.exitCode = 2;
}
