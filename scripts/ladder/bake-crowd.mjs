// Bake recipes into a crowd file, keeping only one person's packed data per worker.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { closeLevel, crowdLevels } from '../../src/crowd/index.mjs';
import { peopleHeader, readPeopleHeader } from '../../src/crowd/pack.mjs';
import { loadHuman } from '../../src/node/index.mjs';
import { aidTypes, bakeRecipe } from './crowd-recipes.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const baseFile = (folder, base) => join(folder, base + '_base.glb');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const usage = 'Usage: node scripts/ladder/bake-crowd.mjs people.json people.bin [workers] [close] [--resume directory] [--recipes file] [--more-clips]';

function peopleOf(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new TypeError('Expected a non-empty list of people');
  const names = new Set();
  return rows.map((row, id) => {
    const where = 'Person ' + (id + 1);
    if (!record(row)) throw new TypeError(where + ' must be an object');
    const { base, name = 'person_' + id, recipe, cloth, person, look, met, aid } = row;
    if (typeof base !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(base)) throw new TypeError(where + ' needs a base name');
    if (typeof name !== 'string' || !name.trim() || names.has(name)) throw new TypeError(where + ' needs a non-empty, unique name');
    if (recipe !== undefined && !record(recipe) || look !== undefined && !record(look)) throw new TypeError(name + ' needs a recipe or look object');
    if (cloth !== undefined && typeof cloth !== 'boolean' || met !== undefined && typeof met !== 'boolean') throw new TypeError(name + ' needs a boolean cloth or met field');
    if (person !== undefined && (!record(person) || person.child || !Number.isFinite(person.age) || !record(person.dimensions))) throw new TypeError(name + ' needs adult population measurements');
    if (aid !== undefined && (!record(aid) || !aidTypes.includes(aid.type))) throw new TypeError(name + ' has an unsupported aid type');
    names.add(name);
    return { ...row, name };
  });
}

// A run identity includes the list in its original order, bake settings,
// source and dependency versions, the Node runtime and the actual bases.
function signature(input, folder, bases, options) {
  const source = ['src', 'examples', 'scripts/ladder'].flatMap(dir => readdirSync(join(root, dir), { recursive: true }).map(name => join(dir, name)));
  const files = [...source, 'package.json', 'package-lock.json'].filter(path => statSync(join(root, path)).isFile()).sort();
  const code = files.map(path => [path, sha(readFileSync(join(root, path)))]);
  const assets = bases.map(base => [base, sha(readFileSync(baseFile(folder, base)))]);
  return sha(JSON.stringify({ input: sha(input), node: process.version, os: process.platform, arch: process.arch, options, code, assets }));
}

function atomic(file, write, install = renameSync) {
  const temp = join(dirname(file), '.crowd-' + randomUUID());
  try {
    const fd = openSync(temp, 'wx');
    try { write(fd); } finally { closeSync(fd); }
    install(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}
const save = (file, bytes) => atomic(file, fd => writeFileSync(fd, bytes));

function checkpoint(dir, identity) {
  const file = join(dir, 'run.json'), manifest = { version: 1, identity };
  if (!existsSync(file)) {
    if (readdirSync(dir).some(name => !name.startsWith('.crowd-') && name !== 'run.json') && !existsSync(file)) {
      throw new Error('Use an empty directory for a new checkpoint');
    }
    try { atomic(file, fd => writeFileSync(fd, JSON.stringify(manifest) + '\n'), linkSync); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const saved = json(file);
  if (saved.version !== manifest.version || saved.identity !== identity) {
    throw new Error('Checkpoint belongs to another bake. Use a new directory or restore the original inputs, code and bases.');
  }
}

// The recipe and digest are committed after the packet. An interrupted or
// damaged checkpoint is baked again; a complete one needs no solver work.
function partAt(dir, id, expected) {
  const bytes = readFileSync(join(dir, id + '.bin')), metadata = json(join(dir, id + '.json'));
  if (!record(metadata.recipe) || sha(bytes) !== metadata.sha) throw new Error('Checkpoint checksum or recipe is invalid');
  const { begin, table } = readPeopleHeader(bytes), entries = JSON.parse(table);
  if (entries.length !== 1 || entries[0].name !== expected || (bytes.length - begin) % 4) throw new Error('Checkpoint has the wrong person or layout');
  return { bytes, begin, table, recipe: metadata.recipe };
}

function oneWorker(settings, task) {
  const worker = new Worker(new URL(import.meta.url), { workerData: settings });
  const done = new Promise((ok, reject) => {
    worker.on('error', reject);
    worker.on('exit', status => reject(new Error('Crowd worker exited before completing its assignments (status ' + status + ')')));
    try {
      const give = () => {
        const job = task.next();
        if (job) worker.postMessage(job);
        else ok();
      };
      worker.on('message', message => {
        try {
          task.save(message);
          give();
        } catch (error) {
          reject(error);
        }
      });
      give();
    } catch (error) {
      reject(error);
    }
  });
  return { worker, done };
}

// Reuse the standard table and array layout. Rebase the offsets in the small
// JSON records, then write one person's array payload at a time.
function publish(list, dir, to, recipes) {
  let offset = 0;
  const fitted = [];
  const table = list.map((row, id) => {
    const { bytes, begin, table, recipe } = partAt(dir, id, row.name);
    const [entry] = JSON.parse(table, (_, value) => {
      if (value?.$) value.$[1] += offset;
      return value;
    });
    offset += bytes.length - begin;
    if (recipes) fitted.push({ ...row, recipe });
    return entry;
  });
  const header = peopleHeader(JSON.stringify(table));
  atomic(to, fd => {
    writeFileSync(fd, header);
    list.forEach((row, id) => {
      const { bytes, begin } = partAt(dir, id, row.name);
      writeFileSync(fd, bytes.subarray(begin));
    });
    if (recipes) save(recipes, JSON.stringify(fitted) + '\n');
  });
}

function outputPath(file) {
  const path = resolve(file);
  return join(realpathSync(dirname(path)), basename(path));
}

function within(dir, file) {
  const path = relative(dir, file);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true, options: { resume: { type: 'string' }, recipes: { type: 'string' }, 'more-clips': { type: 'boolean' }, help: { type: 'boolean' } },
  });
  const [from, output, workerCount = '4', level] = positionals;
  if (values.help) return console.log(usage);
  if (!from || !output || positionals.length > 4 || level !== undefined && level !== 'close' || !/^[1-8]$/.test(workerCount)) throw new Error(usage);
  const input = readFileSync(from), list = peopleOf(JSON.parse(input)), to = outputPath(output), recipes = values.recipes && outputPath(values.recipes);
  const folder = realpathSync(process.env.HUMAN_BASES ?? 'build'), bases = [...new Set(list.map(({ base }) => base))];
  const outputs = recipes ? [to, recipes] : [to], sources = [realpathSync(from), ...bases.map(base => realpathSync(baseFile(folder, base)))];
  if (to === recipes || outputs.some(path => sources.includes(path) || existsSync(path) && sources.includes(realpathSync(path)))) throw new Error('Output files must be distinct from the input list, bases and each other');
  const close = level === 'close', levels = close ? [closeLevel, ...crowdLevels] : crowdLevels, more = !!values['more-clips'];
  const persistent = values.resume !== undefined;
  if (persistent) mkdirSync(resolve(values.resume), { recursive: true });
  const dir = persistent ? realpathSync(values.resume) : mkdtempSync(join(dirname(to), '.crowd-'));
  const pool = [];
  try {
    if (outputs.some(path => within(dir, path))) throw new Error('Keep the output files outside the checkpoint directory');
    if (persistent) checkpoint(dir, signature(input, folder, bases, { close, more }));
    const missing = [];
    list.forEach(({ name }, id) => {
      if (persistent) {
        try { partAt(dir, id, name); return; } catch (error) {
          if (error.code !== 'ENOENT') console.error(name + ': rebaking invalid checkpoint (' + error.message + ')');
        }
      }
      missing.push(id);
    });
    let cursor = 0, ready = list.length - missing.length;
    console.log(ready + '/' + list.length + ' people already baked');
    const task = {
      next() {
        const id = missing[cursor++];
        if (id !== undefined) return { id, row: list[id] };
      },
      save({ id, bytes, recipe, note, error }) {
        const { name } = list[id];
        if (error) throw new Error(name + ': ' + error);
        save(join(dir, id + '.bin'), bytes);
        save(join(dir, id + '.json'), JSON.stringify({ sha: sha(bytes), recipe }));
        console.log(++ready + '/' + list.length + ' ' + name + ' · ' + note);
      },
    };
    const parallel = Math.min(+workerCount, missing.length);
    for (let i = 0; i < parallel; i++) pool.push(oneWorker({ folder, levels, more }, task));
    await Promise.all(pool.map(({ done }) => done));
    publish(list, dir, to, recipes);
    console.log(list.length + ' people in ' + to);
  } finally {
    await Promise.allSettled(pool.map(({ worker }) => worker.terminate()));
    if (!persistent) rmSync(dir, { recursive: true, force: true });
  }
}

if (isMainThread) {
  try { await main(); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  const bases = new Map(), { folder } = workerData;
  parentPort.on('message', async ({ id, row }) => {
    try {
      if (!bases.has(row.base)) {
        if (bases.size === 2) bases.delete(bases.keys().next().value);
        bases.set(row.base, await loadHuman(baseFile(folder, row.base)));
      }
      const result = bakeRecipe(bases.get(row.base), row, id, workerData);
      parentPort.postMessage({ id, ...result }, [result.bytes.buffer]);
    } catch (error) {
      parentPort.postMessage({ id, error: error.stack ?? String(error) });
    }
  });
}
