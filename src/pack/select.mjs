// Which bases a config names, and which parts of one stay in it.
import { open, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { contract } from '../contract.mjs';
import { groups, keptTargets, PackError, wrong } from './config.mjs';

const { asset } = contract, short = file => basename(file).replace(/(_base)?\.glb$/, '');
export const metaOf = json => json.scenes[json.scene ?? 0]?.extras?.[asset.userDataKey];

// The JSON of a GLB without the megabytes behind it.
async function header(path) {
  const file = await open(path).catch(() => { throw wrong('Cannot read ' + path); });
  try {
    const { buffer: head, bytesRead } = await file.read(Buffer.alloc(20), 0, 20, 0);
    if (bytesRead < 20 || head.toString('latin1', 0, 4) !== 'glTF') throw new PackError(path + ' is not a GLB file');
    const size = head.readUInt32LE(12), { buffer } = await file.read(Buffer.alloc(size), 0, size, 20);
    return JSON.parse(buffer.toString('utf8'));
  } finally { await file.close(); }
}

const groupOf = ({ kind, stage, age }) => kind === 'body' && stage === 'adult' ? 'adults' : kind === 'baby' ? 'babies' : kind === 'child' ? age > 13.5 ? 'teenagers' : 'children' : null;

/** The bases that a config names, each with its file, its metadata and its registry. */
export async function findBases({ input, bases }) {
  const files = (await readdir(input).catch(() => { throw wrong('Cannot read the input folder ' + input); })).filter(name => name.endsWith('.glb')).sort();
  const heads = new Map(), read = async path => {
    if (!heads.has(path)) heads.set(path, await header(path));
    return heads.get(path);
  };
  const found = new Map(), add = async (path, registry = null) => {
    const json = await read(path), meta = metaOf(json);
    if (!meta) throw new PackError(path + ' is no base of a parametric human');
    if (meta.packed) throw new PackError(path + ' is packed already. Pack the base that the builder made');
    const name = short(path), other = found.get(name);
    if (other && other.path !== path) throw wrong('Two bases are called ' + name + ': ' + other.path + ' and ' + path);
    found.set(name, { name, path, registry: registry ?? other?.registry ?? null, meta, group: groupOf(meta) });
  };
  for (const base of bases) {
    if (typeof base !== 'string') await add(resolve(input, base.file), base.registry);
    else if (groups.includes(base)) {
      let any = false;
      for (const file of files) if (groupOf(metaOf(await read(join(input, file))) ?? {}) === base) {
        any = true;
        await add(join(input, file));
      }
      if (!any) throw wrong('No bases of ' + base + ' in ' + input);
    } else {
      const file = files.find(name => name === base || short(name) === base);
      if (!file) throw wrong('Unknown base ' + base + '. ' + input + ' has ' + (files.map(short).join(', ') || 'no GLB files') + '. Groups are ' + groups.join(', '));
      await add(join(input, file));
    }
  }
  return [...found.values()];
}

/** What stays of a base in a target. Throws for names that the base does not have. */
export function planOf({ name, meta }, target) {
  const where = 'targets.' + target.name, bare = target.textures === false || (meta.appearance?.quality ?? 'low') === 'low';
  const outfits = meta.outfits && (target.outfits === 'all' ? [...meta.outfits] : meta.outfits.filter(outfit => target.outfits.includes(outfit)));
  if (outfits && !outfits.length) throw wrong(where + '.outfits names nothing that ' + name + ' has: ' + meta.outfits.join(', '));
  return { ...keptTargets(meta.targets, target, where + '.morphs'), outfits: outfits ?? null, clothes: target.clothes, bare };
}

/** Names of outfits that no base has are mistakes. */
export function checkOutfits(bases, { name, outfits }) {
  if (outfits === 'all') return;
  const known = new Set(bases.flatMap(({ meta }) => meta.outfits ?? [])), odd = outfits.find(outfit => !known.has(outfit));
  if (odd) throw wrong('Unknown outfit ' + odd + ' in targets.' + name + '.outfits. ' + (known.size ? 'These bases have ' + [...known].join(', ') : 'Only children, teenagers and babies come in outfits'));
}

const textureOf = (value, visit) => {
  if (!value || typeof value !== 'object') return;
  for (const [key, entry] of Object.entries(value)) if (/Texture$/.test(key) && Number.isInteger(entry?.index)) visit(entry, key, value);
    else if (key !== 'extras') textureOf(entry, visit);
};
export { textureOf as eachTexture };

/**
 * Cut the JSON down to what a plan keeps. Joints all stay, because the runtime
 * finds them by name. Accessors and images keep their old numbers for the writer.
 */
export function select(source, { clothes, outfits, bare }) {
  const json = structuredClone(source), meta = metaOf(json), gone = new Set(), features = asset.features.map(name => 'LOD0_' + name);
  const drop = i => {
    gone.add(i);
    json.nodes[i].children?.forEach(drop);
  };
  if (!clothes) {
    const scene = json.scenes.find(({ name }) => name === asset.clothes.scene);
    scene?.nodes?.forEach(drop);
    const shown = json.scenes[json.scene ?? 0];
    json.scenes = json.scenes.filter(entry => entry !== scene);
    json.scene = json.scenes.indexOf(shown);
  }
  json.nodes.forEach(({ name, mesh }, i) => {
    if (mesh === undefined) return;
    const outfit = /^LOD[01]_outfit_(\w+)$/.exec(name)?.[1];
    if (outfit && outfits && !outfits.includes(outfit) || bare && features.includes(name)) drop(i);
  });
  if (bare) {
    // As a base that was built without images: the tint takes over the mean of the map.
    const reference = meta.appearance?.albedoReference ?? 1;
    for (const material of json.materials) {
      const pbr = material.pbrMetallicRoughness, tinted = material.name === asset.materials.skin && pbr?.baseColorTexture;
      textureOf(material, (entry, key, owner) => { delete owner[key]; });
      if (tinted) pbr.baseColorFactor = (pbr.baseColorFactor ?? [1, 1, 1, 1]).map((v, i) => i < 3 ? v * reference : v);
    }
    meta.appearance = { ...meta.appearance, quality: 'low', resolution: 0, assetIds: [], albedoReference: 1 };
  }
  if (outfits) {
    meta.outfits = outfits;
    if (meta.outfitTargets) meta.outfitTargets = Object.fromEntries(Object.entries(meta.outfitTargets).filter(([name]) => outfits.includes(name)));
  }
  // Number again what is left.
  const renumber = (list, used) => {
    const now = new Map();
    const left = list.filter((_, i) => used(i) && now.set(i, now.size));
    return [left, i => now.get(i)];
  };
  const [nodes, node] = renumber(json.nodes, i => !gone.has(i));
  for (const entry of nodes) if (entry.children) {
    entry.children = entry.children.filter(i => !gone.has(i)).map(node);
    if (!entry.children.length) delete entry.children;
  }
  for (const scene of json.scenes) if (scene.nodes) scene.nodes = scene.nodes.filter(i => !gone.has(i)).map(node);
  for (const skin of json.skins ?? []) {
    skin.joints = skin.joints.map(node);
    if (skin.skeleton !== undefined) skin.skeleton = node(skin.skeleton);
  }
  json.nodes = nodes;
  const shown = new Set(nodes.map(({ mesh }) => mesh)), [meshes, mesh] = renumber(json.meshes, i => shown.has(i));
  for (const entry of nodes) if (entry.mesh !== undefined) entry.mesh = mesh(entry.mesh);
  json.meshes = meshes;
  const worn = new Set(meshes.flatMap(({ primitives }) => primitives.map(p => p.material))), [materials, material] = renumber(json.materials ?? [], i => worn.has(i));
  for (const { primitives } of meshes) for (const p of primitives) if (p.material !== undefined) p.material = material(p.material);
  json.materials = materials;
  const seen = new Set();
  textureOf(materials, ({ index }) => seen.add(index));
  const [textures, texture] = renumber(json.textures ?? [], i => seen.has(i));
  textureOf(materials, entry => { entry.index = texture(entry.index); });
  json.textures = textures;
  return json;
}
