// Loaded before a test file (--import). Records the functions V8 enters, the
// files the test reads and whether it looks at the clock, for parts.mjs.
import child from 'node:child_process';
import fs from 'node:fs';
import { Session } from 'node:inspector';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import workers from 'node:worker_threads';

const { HUMAN_TRACE, HUMAN_ROOT } = process.env, write = fs.writeFileSync;
const reads = new Set(), seen = { opaque: false, clock: false };
const session = new Session();
session.connect();
session.post('Profiler.enable');
// Binary, per function: it costs nothing once a function has been counted.


const spy = (object, name, note) => {
  const original = object[name];
  object[name] = function (...args) { note(args[0]); return new.target ? new original(...args) : original.apply(this, args); };
};
const noteRead = path => {
  if (path instanceof URL) path = fileURLToPath(path);
  // Node loads modules through the same functions; those are known already.
  if (typeof path !== 'string' || /\.m?js$/.test(path) && new Error().stack.split('\n')[3]?.includes('node:internal/modules')) return;
  reads.add(path);
};
for (const name of ['readFile', 'readdir', 'open', 'stat', 'access']) for (const object of [fs, fs.promises]) spy(object, name, noteRead);
for (const name of ['readFileSync', 'readdirSync', 'openSync', 'statSync', 'existsSync', 'accessSync', 'createReadStream']) spy(fs, name, noteRead);
// What another process or thread does is out of sight, so such a run is never reused.
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) spy(child, name, () => seen.opaque = true);
spy(workers, 'Worker', () => seen.opaque = true);
spy(performance, 'now', () => seen.clock = true);
syncBuiltinESMExports();

process.on('exit', () => session.post('Profiler.takePreciseCoverage', (error, coverage) => {
  const entered = [];
  for (const { url, functions } of coverage?.result ?? []) {
    if (!url.startsWith('file:') || url.includes('/node_modules/')) continue;
    const path = fileURLToPath(url);
    if (!path.startsWith(HUMAN_ROOT) || path.startsWith(HUMAN_ROOT + 'scripts/test/')) continue;
    for (const { ranges: [{ startOffset, endOffset, count }] } of functions) if (count) entered.push([path.slice(HUMAN_ROOT.length), startOffset, endOffset]);
  }
  write(HUMAN_TRACE, JSON.stringify({ ...seen, opaque: seen.opaque || Boolean(error), reads: [...reads], entered, memory: process.resourceUsage().maxRSS / 1024 }));
}));
