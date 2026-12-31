// Writing one packed base.
import { createHash } from 'node:crypto';
import { container, encodings, kinds, store, types } from '../export/store.mjs';
import { PackError } from './config.mjs';
import { convert, useOf } from './images.mjs';
import { eachTexture, metaOf, select } from './select.mjs';
import { pruneTargets } from './targets.mjs';

const arrays = new Map([...kinds].map(([type, id]) => [id, type])), widths = Object.fromEntries(Object.entries(types).map(([size, name]) => [name, +size]));
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** The numbers of an accessor as the builder wrote them, in an array of their own. */
export function readAccessor(json, data, index) {
  const { bufferView, byteOffset = 0, componentType, count, type, sparse } = json.accessors[index], Type = arrays.get(componentType), size = widths[type];
  if (!Type || !size) throw new PackError('Cannot read numbers of type ' + componentType + ' ' + type);
  const own = Type.BYTES_PER_ELEMENT * size, out = new Uint8Array(own * count), take = (view, offset, length) => {
    const { byteOffset: start = 0, extensions } = json.bufferViews[view];
    if (extensions) throw new PackError('The base is compressed already. Pack the base that the builder made');
    return data.subarray(start + offset, start + offset + length);
  };
  if (bufferView !== undefined) {
    const stride = json.bufferViews[bufferView].byteStride ?? own;
    if (stride === own) out.set(take(bufferView, byteOffset, own * count));
    else for (let i = 0; i < count; i++) out.set(take(bufferView, byteOffset + i * stride, own), i * own);
  }
  if (sparse) {
    const Index = arrays.get(sparse.indices.componentType), ids = new Index(new Uint8Array(take(sparse.indices.bufferView, sparse.indices.byteOffset ?? 0, sparse.count * Index.BYTES_PER_ELEMENT)).buffer);
    ids.forEach((id, i) => out.set(take(sparse.values.bufferView, (sparse.values.byteOffset ?? 0) + i * own, own), id * own));
  }
  return { array: new Type(out.buffer), size };
}

const sorts = ['geometry', 'targets', 'clothes', 'images', 'text'];
const empty = () => Object.fromEntries(sorts.map(name => [name, 0]));

// Which part of the file each buffer belongs to.
export function partsOf({ json, binary, bytes }) {
  const parts = empty(), sizes = json.bufferViews.map(({ byteLength, extensions }) => extensions?.EXT_meshopt_compression?.byteLength ?? byteLength), seen = new Set();
  const count = (view, part) => {
    if (view === undefined || seen.has(view)) return;
    seen.add(view);
    parts[part] += sizes[view];
  };
  const accessor = (i, part) => {
    if (i === undefined) return;
    const { bufferView, sparse } = json.accessors[i];
    count(bufferView, part);
    count(sparse?.indices.bufferView, part);
    count(sparse?.values.bufferView, part);
  };
  const worn = new Set();
  const visit = i => {
    if (json.nodes[i].mesh !== undefined) worn.add(json.nodes[i].mesh);
    json.nodes[i].children?.forEach(visit);
  };
  json.scenes.forEach((scene, i) => { if (i !== (json.scene ?? 0)) scene.nodes?.forEach(visit); });
  json.meshes.forEach(({ name, primitives }, i) => {
    const part = worn.has(i) || /^LOD[01]_outfit_/.test(name) ? 'clothes' : 'geometry';
    for (const { attributes, indices, targets = [] } of primitives) {
      Object.values(attributes).forEach(at => accessor(at, part));
      accessor(indices, part);
      for (const target of targets) Object.values(target).forEach(at => accessor(at, part === 'clothes' ? part : 'targets'));
    }
  });
  for (const { bufferView } of json.images ?? []) count(bufferView, 'images');
  for (const { inverseBindMatrices } of json.skins ?? []) accessor(inverseBindMatrices, 'geometry');
  parts.text = bytes - binary.length;
  return parts;
}

// What a dry run counts with, measured on both adult bases: the shares that meshopt
// leaves of each part, and that WebP leaves of a PNG of the same size.
const SHARES = { geometry: .53, targets: .64, clothes: .58, text: 1.5 }, WEBP = { lossless: .6, color: .08, normal: .2, data: .07 };
const guess = ({ width, height }, use, { format, quality, size = Infinity }, now) => {
  const k = .5 ** Math.max(0, Math.ceil(Math.log2(Math.max(width, height) / size)));
  return Math.round(now * k * k * (!format || format === 'png' ? 1 : WEBP[quality === 'lossless' ? quality : use]));
};

/**
 * Pack one base for one target. `source` is `{ json, binary }` with the binary
 * chunk of the file, `tools` holds what the target needs of `meshopt`, `sharp` and
 * `encoder`. With `estimate` nothing is encoded, and `bytes` is a number.
 */
export async function pack(source, plan, target, { by, tools = {}, estimate = false }) {
  const { json: before, binary } = source, data = binary.subarray(8), json = select(before, plan), { geometry, textures } = target, dense = !geometry.sparse;
  pruneTargets(json, plan);
  const meta = metaOf(json), squeeze = geometry.compress === 'meshopt', out = store(squeeze && !estimate ? tools.meshopt.encoder : null, { exact: true });
  const done = new Map(), once = (index, kind, write) => {
    const key = index + kind;
    if (!done.has(key)) done.set(key, write(readAccessor(before, data, index), before.accessors[index]));
    return done.get(key);
  };
  const plain = options => ({ array, size }, { normalized, min }) => out.accessor(array, size, { normalized, bounds: min !== undefined, use: 'raw', ...options });
  const vertices = plain({ target: 34962 }), faces = plain({ target: 34963, use: 'index' }), moves = dense ? vertices : ({ array, size }, { min }) => out.sparse(array, size, { bounds: min !== undefined, use: 'raw' });
  for (const { primitives } of json.meshes) for (const primitive of primitives) {
    for (const [name, index] of Object.entries(primitive.attributes)) primitive.attributes[name] = once(index, 'v', vertices);
    if (primitive.indices !== undefined) primitive.indices = once(primitive.indices, 'f', faces);
    for (const move of primitive.targets ?? []) for (const [name, index] of Object.entries(move)) move[name] = once(index, 'm', moves);
  }
  for (const skin of json.skins ?? []) if (skin.inverseBindMatrices !== undefined) skin.inverseBindMatrices = once(skin.inverseBindMatrices, 's', plain());

  const uses = new Map(), pictures = [], extensions = new Set();
  eachTexture(json.materials, ({ index }, key) => {
    const { source: image } = json.textures[index], use = useOf(key);
    if (!uses.has(image) || use === 'color') uses.set(image, use);
  });
  const old = json.images ?? [], places = new Map();
  let guessed = 0;
  json.images = [];
  for (const [index, use] of [...uses].sort(([a], [b]) => a - b)) {
    const { name, mimeType, bufferView, ...rest } = old[index], { byteOffset = 0, byteLength } = before.bufferViews[bufferView], bytes = data.subarray(byteOffset, byteOffset + byteLength);
    places.set(index, json.images.length);
    if (estimate) {
      const head = new DataView(bytes.buffer, bytes.byteOffset);
      const size = textures ? guess({ width: head.getUint32(16), height: head.getUint32(20) }, use, textures[use], byteLength) : byteLength;
      guessed += size;
      json.images.push({ name, mimeType: textures?.[use].format ? 'image/' + textures[use].format : mimeType, bytes: size });
      continue;
    }
    const made = textures ? await convert({ name, mimeType, bytes }, use, textures[use], tools) : { mimeType, bytes };
    json.images.push({ ...rest, name, mimeType: made.mimeType, bufferView: out.view(made.bytes, 1)[0] });
    if (made.image) pictures.push({ name, use, ...made.image, exact: textures[use].quality === 'lossless' || made.mimeType === 'image/png', mimeType: made.mimeType });
  }
  for (const texture of json.textures ?? []) {
    const at = places.get(texture.source), extension = encodings[json.images[at].mimeType];
    if (extension) {
      delete texture.source;
      texture.extensions = { ...texture.extensions, [extension]: { source: at } };
      extensions.add(extension);
    } else texture.source = at;
  }

  const { bytes: body, fallback } = out.finish(), kindsOf = [...new Set(json.images.map(({ mimeType }) => mimeType))].sort();
  json.accessors = out.json.accessors;
  json.bufferViews = out.json.bufferViews;
  json.buffers = [{ byteLength: body.length }];
  if (squeeze && !estimate) {
    json.buffers.push({ byteLength: fallback, extensions: { EXT_meshopt_compression: { fallback: true } } });
    extensions.add('EXT_meshopt_compression');
  }
  const used = new Set(extensions), look = value => {
    if (Array.isArray(value)) return value.forEach(look);
    if (!value || typeof value !== 'object') return;
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'extensions') Object.keys(entry).forEach(name => used.add(name));
      if (key !== 'extras') look(entry);
    }
  };
  look(json.materials);
  delete json.extensionsUsed;
  delete json.extensionsRequired;
  if (used.size) json.extensionsUsed = [...used].sort();
  if (extensions.size) json.extensionsRequired = [...extensions].sort();
  for (const key of ['images', 'textures', 'samplers', 'materials']) if (!json[key]?.length || key === 'samplers' && !json.textures) delete json[key];

  const dressed = json.scenes.length > 1;
  meta.packed = {
    by, set: sha256(JSON.stringify([metaOf(before).dataHash, plan, geometry, textures && { ...textures, encoder: null }])).slice(0, 12), source: metaOf(before).dataHash,
    levels: [0, 1], identity: plan.identity, expression: plan.expression, clothes: dressed, images: kindsOf.length ? kindsOf : null, compression: squeeze ? 'meshopt' : null,
  };
  const head = Buffer.alloc(8);
  head.writeUInt32LE(body.length, 0);
  head.write('BIN\0', 4, 'latin1');
  meta.dataHash = createHash('sha256').update(head).update(body).digest('hex');
  if (estimate) {
    const size = Buffer.byteLength(JSON.stringify({ ...json, images: undefined })), parts = partsOf({ json: { ...json, images: [] }, binary: body, bytes: body.length + size });
    if (squeeze) for (const [part, share] of Object.entries(SHARES)) parts[part] *= share;
    parts.images = guessed;
    return { bytes: Math.round(Object.values(parts).reduce((a, b) => a + b, 0)), parts, meta, estimate: true };
  }
  const bytes = container(json, body);
  return { bytes, parts: partsOf({ json, binary: body, bytes: bytes.length }), meta, pictures };
}
