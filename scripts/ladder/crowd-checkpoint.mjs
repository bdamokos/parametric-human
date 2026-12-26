// Checkpoints and streaming publication for the offline crowd baker.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, linkSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { peopleHeader, readPeopleHeader } from '../../src/crowd/pack.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
export const baseFile = (folder, base) => join(folder, base + '_base.glb');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));

// A run identity includes the list in its original order, bake settings,
// source and dependency versions, the Node runtime and the actual bases.
export function signature(input, folder, bases, options) {
  const source = ['src', 'examples', 'scripts/ladder'].flatMap(dir => readdirSync(join(root, dir), { recursive: true }).filter(name => name.endsWith('.mjs')).map(name => join(dir, name)));
  const files = [...source, 'package.json', 'package-lock.json'].sort();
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

export function checkpoint(dir, identity) {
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
export function readPart(dir, id, expected) {
  const bytes = readFileSync(join(dir, id + '.bin')), metadata = json(join(dir, id + '.json'));
  if ((!metadata.recipe || typeof metadata.recipe !== 'object' || Array.isArray(metadata.recipe)) || sha(bytes) !== metadata.sha) throw new Error('Checkpoint checksum or recipe is invalid');
  const { begin, table } = readPeopleHeader(bytes), entries = JSON.parse(table);
  if (entries.length !== 1 || entries[0].name !== expected || (bytes.length - begin) % 4) throw new Error('Checkpoint has the wrong person or layout');
  return { bytes, begin, table, recipe: metadata.recipe };
}

export function writePart(dir, id, bytes, recipe) {
  save(join(dir, id + '.bin'), bytes);
  save(join(dir, id + '.json'), JSON.stringify({ sha: sha(bytes), recipe }));
}

// Reuse the standard table and array layout. Rebase the offsets in the small
// JSON records, then write one person's array payload at a time.
export function publish(list, dir, to, recipes) {
  let offset = 0;
  const fitted = [];
  const table = list.map((row, id) => {
    const { bytes, begin, table, recipe } = readPart(dir, id, row.name);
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
      const { bytes, begin } = readPart(dir, id, row.name);
      writeFileSync(fd, bytes.subarray(begin));
    });
    if (recipes) save(recipes, JSON.stringify(fitted) + '\n');
  });
}
