// `parametric-human pack`: bases with only what an app needs in them.
import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkFormat, contract } from '../contract.mjs';
import { verifyAsset } from '../node/adult.mjs';
import { chunks } from '../node/glb.mjs';
import { PackError, readConfig, wrong } from './config.mjs';
import { loadEncoder, loadMeshopt, loadSharp } from './images.mjs';
import { assemble, compare, compareImages, decodersFor, load } from './prove.mjs';
import { featuresOf, losses, MANIFEST, manifestOf, mega } from './report.mjs';
import { checkOutfits, findBases, metaOf, planOf } from './select.mjs';
import { pack, partsOf, sha256 } from './write.mjs';

export { PackError } from './config.mjs';
export { print } from './report.mjs';

const by = contract.version, exists = path => access(path).then(() => true, () => false);
const TINY = 'For figures of less than about 200 pixels, baked people (parametric-human/crowd) need no base at all.';

async function registryOf(path) {
  const module = await import(pathToFileURL(path).href).catch(error => { throw wrong('Cannot load the registry ' + path + ': ' + error.message); });
  const registry = module.registry ?? module.default;
  if (typeof registry?.get !== 'function' || typeof registry.has !== 'function') throw wrong('Expected ' + path + ' to export a registry from createFamilyRegistry');
  return registry;
}

// Reads and checks a source. Dressed bases have a check of their own in their loader.
async function open({ path, meta, registry }) {
  const bytes = await readFile(path), { json, binary } = chunks(bytes);
  try {
    checkFormat(meta);
    if (meta.kind === 'body') verifyAsset(bytes, registry ? { registry } : {});
    else if (meta.dataHash !== createHash('sha256').update(binary).digest('hex')) throw new Error('Binary data does not match its hash');
  } catch (error) { throw new PackError(basename(path) + ': ' + error.message); }
  return { json, binary, bytes: bytes.length };
}

const readManifest = async folder => {
  const text = await readFile(join(folder, MANIFEST), 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    const manifest = JSON.parse(text);
    if (manifest.format === 'parametric-human.people' && manifest.version === 1 && Array.isArray(manifest.files)) return manifest;
  } catch { /* the same answer as for another file */ }
  throw new PackError(join(folder, MANIFEST) + ' is not a manifest of pack');
};
const listed = async folder => (await readdir(folder, { recursive: true, withFileTypes: true })).filter(entry => !entry.isDirectory()).map(entry => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));

// Only a folder that pack wrote may be replaced.
async function mayReplace(output) {
  if (!await exists(output)) return null;
  const files = await listed(output), manifest = await readManifest(output), own = new Set([MANIFEST, ...(manifest?.files ?? []).map(({ file }) => file)]), other = files.find(file => !own.has(file));
  if (other) throw wrong('The output folder ' + output + ' holds ' + other + ', which pack did not write. Name another folder, or move the file');
  return manifest;
}

/**
 * Pack what a config asks for. `only` names some of its targets, `dry` writes nothing.
 * Resolves with the report, or throws a PackError whose `code` is that of the command.
 */
export async function run(value, { folder = '.', only = [], output: elsewhere, dry = false, say = () => {} } = {}) {
  const config = readConfig(elsewhere === undefined ? value : { ...value, output: resolve(elsewhere) }, folder), { output, budget } = config;
  const odd = only.find(name => !config.targets.some(target => target.name === name));
  if (odd) throw wrong('Unknown target ' + odd + '. The config has ' + config.targets.map(({ name }) => name).join(', '));
  const targets = config.targets.filter(({ name }) => !only.length || only.includes(name)), bases = await findBases(config);
  for (const target of targets) {
    checkOutfits(bases, target);
    for (const base of bases) planOf(base, target);
  }
  const old = dry ? null : await mayReplace(output), tools = {};
  if (!dry) {
    if (targets.some(({ geometry }) => geometry.compress === 'meshopt')) tools.meshopt = await loadMeshopt();
    if (targets.some(({ textures }) => textures && ['color', 'normal', 'data'].some(use => textures[use].format === 'webp'))) tools.sharp = await loadSharp();
    for (const { textures } of targets) if (textures?.encoder) tools[textures.encoder] ??= await loadEncoder(textures.encoder);
  }
  let made = null;
  if (!dry) {
    await mkdir(dirname(output), { recursive: true });
    made = await mkdtemp(join(dirname(output), '.' + basename(output) + '-'));
  }
  try {
    const entries = targets.map(({ name }) => ({ name, files: [] })), written = [];
    // One base in memory at a time.
    for (const base of bases) {
      const source = await open(base), registry = base.registry && await registryOf(base.registry), parts = partsOf(source);
      let decoded;
      for (const [i, target] of targets.entries()) {
        const plan = planOf(base, target), label = target.name + '/' + base.name;
        say((dry ? 'measuring ' : 'packing ') + label);
        const result = await pack(source, plan, target, { by, estimate: dry, tools: { ...tools, encoder: tools[target.textures?.encoder] } });
        const file = { base: base.name, before: source.bytes, was: parts, bytes: dry ? result.bytes : result.bytes.length, parts: result.parts, lost: losses(target, plan, base.group === 'adults') };
        entries[i].files.push(file);
        if (dry) continue;
        const hash = sha256(result.bytes), path = target.name + '/' + base.name + '.' + hash.slice(0, 8) + '.glb';
        await mkdir(join(made, target.name), { recursive: true });
        await writeFile(join(made, path), result.bytes);
        say('checking ' + label);
        try {
          const options = { ...registry && { registry }, decoders: decodersFor(tools) };
          decoded ??= await load(base.path, base.meta, options);
          const again = await load(join(made, path), base.meta, options);
          file.proof = { targets: compare(decoded, again, plan, target.geometry), images: compareImages(again, result.pictures) };
          await assemble(again, base.meta, plan, registry);
        } catch (error) { throw new PackError(label + ' failed its proof: ' + error.message); }
        file.file = path;
        written.push({ target: target.name, base: base.name, kind: result.meta.kind, family: result.meta.family, file: path, bytes: result.bytes.length, sha256: hash, source: base.meta.dataHash,
          levels: result.meta.packed.levels, identity: plan.identity, expression: plan.expression, ...plan.outfits && { outfits: plan.outfits }, images: result.meta.packed.images,
          decoders: [...result.meta.packed.compression ? ['meshopt'] : [], ...(result.meta.packed.images ?? []).filter(type => type !== 'image/png')], features: featuresOf(base.meta, result.meta, target) });
      }
    }
    const report = { dry, output, targets: entries.map(({ name, files }) => ({ name, files, lost: [...new Set(files.flatMap(({ lost }) => lost))], bytes: files.reduce((sum, { bytes }) => sum + bytes, 0), budget: budget[name] ?? null,
      hint: config.targets.find(target => target.name === name).textures === false ? TINY : null })) };
    // Targets that this run leaves alone stay in the output.
    const kept = (old?.files ?? []).filter(({ target }) => only.length && !only.includes(target) && config.targets.some(({ name }) => name === target));
    report.total = report.targets.reduce((sum, { bytes }) => sum + bytes, 0);
    const all = report.total + kept.reduce((sum, { bytes }) => sum + bytes, 0), over = report.targets.filter(({ bytes, budget }) => budget && bytes > budget).map(({ name, bytes, budget }) => name + ' has ' + mega(bytes) + ' of ' + mega(budget));
    if (budget.total && all > budget.total) over.push('total has ' + mega(all) + ' of ' + mega(budget.total));
    if (over.length) throw Object.assign(new PackError('Over budget: ' + over.join(', ') + (dry ? '' : '. The output is as it was'), 3), { report });
    if (dry) return report;
    for (const entry of kept) {
      await mkdir(dirname(join(made, entry.file)), { recursive: true });
      await copyFile(join(output, entry.file), join(made, entry.file));
    }
    await writeFile(join(made, MANIFEST), JSON.stringify(manifestOf(by, [...kept, ...written]), null, 2) + '\n');
    // The old folder goes last, so that a failure on the way leaves one that is whole.
    const aside = made + '-old', had = await exists(output);
    if (had) await rename(output, aside);
    try { await rename(made, output); } catch (error) {
      if (had) await rename(aside, output);
      throw error;
    }
    if (had) await rm(aside, { recursive: true });
    return report;
  } catch (error) {
    if (made) await rm(made, { recursive: true, force: true });
    throw error;
  }
}

/** Compare a folder that pack wrote with its manifest. Resolves with the number of files. */
export async function check(folder) {
  const manifest = await readManifest(folder);
  if (!manifest) throw new PackError('No ' + MANIFEST + ' in ' + folder);
  const own = new Set([MANIFEST, ...manifest.files.map(({ file }) => file)]), wrongs = (await listed(folder)).filter(file => !own.has(file)).map(file => file + ' is not in the manifest');
  for (const { file, bytes: size, sha256: hash, source, kind } of manifest.files) {
    const bytes = await readFile(join(folder, file)).catch(() => null);
    if (!bytes) wrongs.push(file + ' is missing');
    else if (bytes.length !== size || sha256(bytes) !== hash) wrongs.push(file + ' has changed');
    else {
      const meta = metaOf(chunks(bytes).json);
      if (meta?.kind !== kind || meta.packed?.source !== source) wrongs.push(file + ' was made from another base');
    }
  }
  if (wrongs.length) throw new PackError(wrongs.join('\n'));
  return manifest.files.length;
}

/** A config for the adults of a folder, and the names of the other bases in it. */
export async function starter(input) {
  const names = (await readdir(input).catch(() => { throw wrong('Cannot read the input folder ' + input); })).filter(name => name.endsWith('.glb')).map(name => name.replace(/\.glb$/, '')), adults = names.filter(name => name.endsWith('_base'));
  if (!adults.length) throw wrong('No bases of adults in ' + input + (names.length ? ', only ' + names.join(', ') + '. Write a config that names them in "bases"' : ''));
  return { others: names.filter(name => !adults.includes(name)), config: {
    $schema: './node_modules/parametric-human/config.schema.json', input: 'build', output: 'public/people', bases: ['adults'],
    targets: { hero: { morphs: 'all', textures: { size: 2048, format: 'webp', quality: 90 }, geometry: { sparse: true, compress: 'meshopt' } } },
  } };
}
