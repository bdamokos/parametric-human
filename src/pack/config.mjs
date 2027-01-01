// The config of `parametric-human pack`: every field, its values and its defaults.
import { contract } from '../contract.mjs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** What went wrong, with the exit code of the command: 1 a base or the proof, 2 the config, 3 the budget. */
export class PackError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.name = 'PackError';
    this.code = code;
  }
}
export const wrong = message => new PackError(message, 2);

const { identity, expression } = contract.targets, plain = expression.filter(name => !name.startsWith('expr_'));
export const presets = Object.freeze({
  all: { identity: 'all', expression: 'all' },
  basic: { identity: 'all', expression: plain },
  identity: { identity: 'all', expression: 'none' },
  none: { identity: 'none', expression: 'none' },
});
export const groups = ['adults', 'children', 'teenagers', 'babies'];
const formats = ['png', 'webp', 'ktx2'], uses = ['runtime', 'bake', 'export'];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function fields(value, names, where) {
  if (!isObject(value)) throw wrong('Expected ' + where + ' as an object');
  for (const name of Object.keys(value)) if (!names.includes(name)) throw wrong('Unknown field ' + name + ' in ' + where + '. Expected ' + names.join(', '));
  return value;
}
function oneOf(value, names, where) {
  if (!names.includes(value)) throw wrong('Unknown value ' + JSON.stringify(value) + ' for ' + where + '. Expected ' + names.join(', '));
  return value;
}
function yes(value, where) {
  if (typeof value !== 'boolean') throw wrong('Expected ' + where + ' as true or false');
  return value;
}
function text(value, where) {
  if (typeof value !== 'string' || !value) throw wrong('Expected ' + where + ' as text');
  return value;
}
function list(value, where) {
  if (!Array.isArray(value) || !value.length || value.some(name => typeof name !== 'string' || !name)) throw wrong('Expected ' + where + ' as a list of names');
  return [...new Set(value)];
}

const units = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3 };
function size(value, where) {
  const [, number, unit = 'B'] = /^(\d+(?:\.\d+)?)\s*([KMG]i?B|B)?$/i.exec(value) ?? [], bytes = number * units[unit.toUpperCase()];
  if (!(bytes > 0)) throw wrong('Expected ' + where + ' as bytes or text such as "30MB"');
  return bytes;
}

function morphs(value, where) {
  if (typeof value === 'string') return presets[oneOf(value, Object.keys(presets), where)];
  const given = fields(value, ['identity', 'expression'], where), read = kind => {
    const names = given[kind] ?? 'all';
    if (names === 'all' || names === 'none') return names;
    if (!Array.isArray(names)) throw wrong('Expected ' + where + '.' + kind + ' as all, none or a list of targets');
    return names.length ? list(names, where + '.' + kind) : 'none';
  };
  return { identity: read('identity'), expression: read('expression') };
}

const quality = (value, where) => {
  if (value !== 'lossless' && !(Number.isInteger(value) && value >= 1 && value <= 100)) throw wrong('Expected ' + where + ' from 1 to 100, or lossless');
  return value;
};
function picture(value, inherited, names, where) {
  const given = fields(value, names, where), side = given.size ?? inherited.size;
  if (side !== undefined && !(Number.isInteger(side) && side >= 16)) throw wrong('Expected ' + where + '.size in pixels, from 16');
  return { size: side, format: given.format === undefined ? inherited.format : oneOf(given.format, formats, where + '.format'), quality: given.quality === undefined ? inherited.quality : quality(given.quality, where + '.quality') };
}
function textures(value, { use, makeup }, folder, where) {
  if (value === undefined || value === false) return value ?? null;
  const names = ['size', 'format', 'quality'], color = picture(value, { quality: 90 }, [...names, 'normal', 'data', 'encoder'], where);
  // Steps in a normal map show as facets in every highlight.
  const rest = { ...color, quality: 'lossless' };
  const out = { color, normal: picture(value.normal ?? {}, rest, names, where + '.normal'), data: picture(value.data ?? {}, rest, names, where + '.data'), encoder: null };
  if ([out.color, out.normal, out.data].some(({ format }) => format === 'ktx2')) {
    if (use !== 'runtime') throw wrong(where + ': KTX2 images stay on the GPU, and figures that are baked or exported need their pixels. Use png or webp, or "use": "runtime"');
    if (color.format === 'ktx2' && makeup) throw wrong(where + ': makeup reads the pixels of the colour map, which KTX2 does not give. Use webp for colour, or say "makeup": false');
    if (value.encoder === undefined) throw wrong(where + ': ktx2 needs "encoder", a module whose default export is ({ name, width, height, channels, data, use }) => ({ mimeType: "image/ktx2", bytes })');
  }
  if (value.encoder !== undefined) out.encoder = resolve(folder, text(value.encoder, where + '.encoder'));
  return out;
}

const reasons = {
  draco: 'Draco may change the order and the number of vertices, which clothes, lips and folds rely on, and it does not compress morph targets',
  quantize: 'The runtime reads vertices as 32-bit floats, and quantized ones would be read as whole numbers',
};
reasons.quantization = reasons.KHR_mesh_quantization = reasons.quantize;
reasons.KHR_draco_mesh_compression = reasons.draco;
function geometry(value, where) {
  const { sparse = true, compress = 'none', precision = 'exact' } = fields(value, ['sparse', 'compress', 'precision'], where);
  if (Object.hasOwn(reasons, compress)) throw wrong(where + '.compress: ' + reasons[compress] + '. Use "meshopt"');
  if (precision === 'compact') throw wrong(where + '.precision: compact is not available. Use "exact", which keeps every vertex as it is');
  return { sparse: yes(sparse, where + '.sparse'), compress: oneOf(compress, ['none', 'meshopt'], where + '.compress'), precision: oneOf(precision, ['exact'], where + '.precision') };
}

const parts = ['lod', 'morphs', 'clothes', 'outfits', 'textures', 'geometry', 'makeup', 'use'];
function target(name, value, folder) {
  const where = 'targets.' + name, given = fields(value, parts, where), { lod = 'full' } = given;
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name) || name === 'total') throw wrong('Name the target ' + JSON.stringify(name) + ' with letters, digits, - and _, and not "total"');
  if (lod === 'crowd' || lod === 'progressive') throw wrong(where + '.lod: ' + lod + ' is not available, because a figure is assembled from both levels of detail. Use "full". For distant figures bake people and play them with parametric-human/crowd, which loads no base at all');
  const use = oneOf(given.use ?? 'runtime', uses, where + '.use'), makeup = yes(given.makeup ?? true, where + '.makeup');
  return {
    name, lod: oneOf(lod, ['full'], where + '.lod'), use, makeup, morphs: morphs(given.morphs ?? 'all', where + '.morphs'), clothes: yes(given.clothes ?? true, where + '.clothes'),
    outfits: given.outfits === undefined || given.outfits === 'all' ? 'all' : list(given.outfits, where + '.outfits'),
    textures: textures(given.textures, { use, makeup }, folder, where + '.textures'), geometry: geometry(given.geometry ?? {}, where + '.geometry'),
  };
}

const inside = (path, folder) => { const way = relative(folder, path); return !way || !isAbsolute(way) && way !== '..' && !way.startsWith('..' + sep); };

/** Check a config and fill in what it leaves out. Paths are relative to `folder`. */
export function readConfig(value, folder = '.') {
  const given = fields(value, ['$schema', 'input', 'output', 'bases', 'targets', 'budget'], 'the config');
  const input = resolve(folder, text(given.input ?? 'build', 'input')), output = resolve(folder, text(given.output ?? 'dist/people', 'output'));
  if (inside(input, output) || inside(output, input)) throw wrong('Expected input and output as separate folders. pack replaces the output and never touches its sources');
  const { bases = ['adults'] } = given;
  if (!Array.isArray(bases) || !bases.length) throw wrong('Expected bases as a list, such as ["adults"] or ["female", "child_07"]');
  const wanted = bases.map((base, i) => {
    if (typeof base === 'string' && base) return base;
    const { file, registry } = fields(base, ['file', 'registry'], 'bases[' + i + ']');
    return { file: text(file, 'bases[' + i + '].file'), registry: registry === undefined ? null : resolve(folder, text(registry, 'bases[' + i + '].registry')) };
  });
  const targets = Object.entries(fields(given.targets ?? {}, Object.keys(given.targets ?? {}), 'targets')).map(([name, entry]) => target(name, entry, folder));
  if (!targets.length) throw wrong('Expected at least one target, such as "targets": { "hero": {} }');
  const budget = Object.fromEntries(Object.entries(fields(given.budget ?? {}, [...targets.map(({ name }) => name), 'total'], 'budget')).map(([name, most]) => [name, size(most, 'budget.' + name)]));
  return { input, output, bases: wanted, targets, budget };
}

/** The targets of one base that stay, in the order of the base. */
export function keptTargets(declared, { morphs: wanted }, where) {
  const known = { identity: new Set([...identity, ...declared.identity]), expression: new Set([...expression, ...declared.expression]) };
  const kept = Object.fromEntries(['identity', 'expression'].map(kind => {
    const names = wanted[kind];
    if (names === 'all' || names === 'none') return [kind, names === 'all' ? [...declared[kind]] : []];
    const odd = names.find(name => !known[kind].has(name));
    if (odd) throw wrong('Unknown ' + kind + ' target ' + odd + ' in ' + where + '. Expected ' + [...known[kind]].join(', '));
    return [kind, declared[kind].filter(name => names.includes(name))];
  }));
  // Shapes that a pose drives stay with any other target. A base without targets costs figures no memory for them.
  return { ...kept, pose: kept.identity.length || kept.expression.length ? [...declared.pose ?? []] : [] };
}
