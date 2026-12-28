// Loaded before a test file (--import). Records the functions the run enters and
// the files it reads, for parts.mjs.
import child from 'node:child_process';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { afterEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import workers from 'node:worker_threads';
import { digest, marked } from './parts.mjs';
import './release.mjs';

const { HUMAN_TRACE, HUMAN_ROOT, HUMAN_MARKED, HUMAN_KNOWN, HUMAN_EACH } = process.env, { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } = fs;
const reads = new Set(), seen = { opaque: false }, known = HUMAN_KNOWN && JSON.parse(fs.readFileSync(HUMAN_KNOWN, 'utf8')), entered = globalThis[Symbol.for('human.entered')] = {};

// Every module of this repository goes through `marked`, once per version.
mkdirSync(HUMAN_MARKED, { recursive: true });
const own = url => url.startsWith('file:') && url.endsWith('.mjs') && !url.includes('/node_modules/') && !url.includes('/scripts/test/');
registerHooks({
  resolve: (id, context, next) => id.startsWith('entered:') ? { url: id, shortCircuit: true } : next(id, context),
  load(url, context, next) {
    if (url.startsWith('entered:')) {
      const [, count, path] = url.split(':');
      const source = `export default globalThis[Symbol.for('human.entered')][${JSON.stringify(path)}] = new Uint8Array(${count})`;
      return { format: 'module', source, shortCircuit: true };
    }
    const path = own(url) && fileURLToPath(url);
    if (!path || !path.startsWith(HUMAN_ROOT)) return next(url, context);
    const source = readFileSync(path, 'utf8'), name = path.slice(HUMAN_ROOT.length);
    if (known) return { format: 'module', source: marked(source, name, new Set(Object.keys(known[name] ?? {}))), shortCircuit: true };
    const copy = join(HUMAN_MARKED, digest(name + '\0' + source));
    if (!existsSync(copy)) { writeFileSync(copy + process.pid, marked(source, name)); renameSync(copy + process.pid, copy); }
    return { format: 'module', source: readFileSync(copy, 'utf8'), shortCircuit: true };
  },
});

const spy = (object, name, note) => {
  const watched = original => function (...args) { note(args[0]); return new.target ? new original(...args) : original.apply(this, args); };
  const original = object[name], promised = original[promisify.custom];
  object[name] = watched(original);
  // `exec` and `execFile` have a form of their own for `promisify`, which gives { stdout, stderr }.
  if (promised) object[name][promisify.custom] = watched(promised);
};
const noteRead = path => {
  if (path instanceof URL) path = fileURLToPath(path);
  // Node loads modules through the same functions; those are known already.
  if (typeof path !== 'string' || /\.m?js$/.test(path) && new Error().stack.split('\n')[3]?.includes('node:internal/modules')) return;
  if (path.startsWith(HUMAN_ROOT + 'scripts/test/') || path.startsWith(HUMAN_TRACE.replace(/trace$/, ''))) return;
  reads.add(path);
};
for (const name of ['readFile', 'readdir', 'open', 'stat', 'access']) for (const object of [fs, fs.promises]) spy(object, name, noteRead);
for (const name of ['readFileSync', 'readdirSync', 'openSync', 'statSync', 'existsSync', 'accessSync', 'createReadStream']) spy(fs, name, noteRead);
// What another process or thread does is out of sight, so such a run is never reused.
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) spy(child, name, () => seen.opaque = true);
spy(workers, 'Worker', () => seen.opaque = true);
syncBuiltinESMExports();

// Tells the runner at once that a test has ended. The reporter's file can't: tests that never
// wait leave Node no time to write it, and the lines of minutes arrive together at the end.
afterEach(({ name }) => appendFileSync(HUMAN_TRACE.replace(/trace$/, 'ended'), name + '\n'));

// Which test entered what, to choose the tests of `npm test`. Each entry sets its mark to 1 again.
const each = {};
if (HUMAN_EACH) afterEach(({ name }) => {
  const list = each[name] = [];
  for (const [path, marks] of Object.entries(entered)) for (let i = 0; i < marks.length; i++) if (marks[i] === 1) { list.push(path + ' ' + i); marks[i] = 2; }
});

process.on('exit', () => {
  const lists = Object.entries(entered).map(([path, marks]) => [path, [...marks.keys()].filter(i => marks[i])]);
  writeFileSync(HUMAN_TRACE, JSON.stringify({ ...seen, reads: [...reads], entered: Object.fromEntries(lists), each, memory: process.resourceUsage().maxRSS / 1024 }));
});
