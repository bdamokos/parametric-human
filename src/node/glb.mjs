// Reading GLB files in Node, whatever they hold.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { contract } from '../contract.mjs';

export function chunks(bytes) {
  const buffer = Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength);
  if (buffer.length < 20 || buffer.toString('latin1', 0, 4) !== 'glTF') throw new TypeError('Expected a GLB file');
  const size = buffer.readUInt32LE(12);
  return { json: JSON.parse(buffer.toString('utf8', 20, 20 + size)), binary: buffer.subarray(20 + size) };
}

// GLTFLoader delegates embedded images to the DOM by default. Keep the
// decoder local to this loader so parallel loads do not patch global APIs.
// PNG is read here. `decode` reads every other format.
const encodings = ['EXT_texture_webp', 'KHR_texture_basisu', 'EXT_texture_avif'];
const images = decode => parser => ({
  name: 'EmbeddedImages',
  async loadTexture(index) {
    const { source, extensions = {} } = parser.json.textures[index], encoding = encodings.find(name => extensions[name]);
    const image = parser.json.images[extensions[encoding]?.source ?? source], png = image?.mimeType === 'image/png';
    if (!image || image.bufferView == null) throw new Error('Expected an embedded PNG');
    if (!png && !decode) throw new Error('This base has images in ' + image.mimeType + '. Pass { decoders: { image: (bytes, mimeType) => ({ width, height, data }) } }, with four bytes per pixel in data');
    const bytes = await parser.getDependency('bufferView', image.bufferView);
    const { width, height, data } = png ? PNG.sync.read(Buffer.from(bytes)) : await decode(new Uint8Array(bytes), image.mimeType);
    if (data?.byteLength !== 4 * width * height) throw new TypeError('Expected four bytes per pixel from decoders.image for ' + (image.name ?? image.mimeType));
    const texture = new DataTexture(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height);
    texture.name = image.name ?? '';
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = texture.needsUpdate = true;
    parser.associations.set(texture, { textures: index });
    return texture;
  },
});

export const compressed = json => ['EXT_meshopt_compression', 'KHR_meshopt_compression'].some(name => json.extensionsRequired?.includes(name));

/**
 * Decode a base. `decoders.meshopt` is MeshoptDecoder of the package
 * meshoptimizer, for bases with compressed geometry. `decoders.image` reads
 * images that are no PNG: `(bytes, mimeType) => ({ width, height, data })`.
 */
export async function parseGLB(bytes, { decoders = {} } = {}) {
  const copy = new Uint8Array(bytes).slice(), { meshopt, image, ...rest } = decoders;
  if (Object.keys(rest).length) throw new RangeError('Unknown decoder ' + Object.keys(rest)[0] + '. Expected meshopt or image');
  if (!meshopt && compressed(chunks(copy).json)) throw new Error("The geometry of this base is compressed. Pass { decoders: { meshopt: MeshoptDecoder } } with MeshoptDecoder from 'meshoptimizer'");
  const loader = new GLTFLoader();
  if (meshopt) loader.setMeshoptDecoder(meshopt);
  // Under the names of the loader's own readers, which want a browser.
  for (const name of ['EmbeddedImages', ...encodings]) loader.register(parser => ({ ...images(image)(parser), name }));
  return loader.parseAsync(copy.buffer, '');
}

// A packed base lists what was left in it. Throws where the file differs.
export function checkPacked(json, { packed, targets }) {
  const check = (ok, message) => { if (!ok) throw new Error(message); }, same = (a, b) => a.length === b.length && b.every(v => a.includes(v));
  for (const kind of ['identity', 'expression']) check(Array.isArray(packed[kind]) && same(targets[kind], packed[kind]), 'Unexpected ' + kind + ' targets in a packed base');
  check(same(packed.levels ?? [], contract.asset.lods), 'A packed base needs both levels of detail');
  check((packed.compression === 'meshopt') === compressed(json), 'The compression of a packed base is not the one it lists');
  const types = [...new Set((json.images ?? []).map(({ mimeType }) => mimeType))];
  check(same(types, packed.images ?? []), 'Unexpected images in a packed base');
  check((json.images ?? []).every(i => i.bufferView != null && !i.uri), 'Expected embedded images');
  const names = json.scenes.map(({ name }) => name);
  check(names.includes(contract.asset.clothes.scene) === Boolean(packed.clothes), 'Unexpected clothes in a packed base');
}

// Bases that come dressed are figures of their own, with other metadata.
export async function loadDressed(path, kind, options) {
  const bytes = await readFile(path), { json, binary } = chunks(bytes);
  const meta = json.scenes[json.scene ?? 0].extras?.[contract.asset.userDataKey];
  if (meta?.schema !== contract.schema || meta.kind !== kind) throw new Error('Missing or unsupported ' + kind + ' metadata. Rebuild with the current builder.');
  if (meta.dataHash !== createHash('sha256').update(binary).digest('hex')) throw new Error('Binary data does not match its hash');
  if (meta.packed) checkPacked(json, meta);
  return parseGLB(bytes, options);
}
