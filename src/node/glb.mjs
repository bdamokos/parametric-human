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
function images(parser) {
  return {
    name: 'EmbeddedPNG',
    async loadTexture(index) {
      const { source } = parser.json.textures[index];
      const image = parser.json.images[source];
      if (image?.mimeType !== 'image/png' || image.bufferView == null) throw new Error('Expected an embedded PNG');
      const bytes = await parser.getDependency('bufferView', image.bufferView);
      const { width, height, data } = PNG.sync.read(Buffer.from(bytes));
      const texture = new DataTexture(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height);
      texture.name = image.name ?? '';
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.magFilter = LinearFilter;
      texture.minFilter = LinearMipmapLinearFilter;
      texture.generateMipmaps = texture.needsUpdate = true;
      parser.associations.set(texture, { textures: index });
      return texture;
    },
  };
}

export async function parseGLB(bytes) {
  const copy = new Uint8Array(bytes).slice();
  return new GLTFLoader().register(images).parseAsync(copy.buffer, '');
}

// Bases that come dressed are figures of their own, with other metadata.
export async function loadDressed(path, kind) {
  const bytes = await readFile(path), { json, binary } = chunks(bytes);
  const meta = json.scenes[json.scene ?? 0].extras?.[contract.asset.userDataKey];
  if (meta?.schema !== contract.schema || meta.kind !== kind) throw new Error('Missing or unsupported ' + kind + ' metadata. Rebuild with the current builder.');
  if (meta.dataHash !== createHash('sha256').update(binary).digest('hex')) throw new Error('Binary data does not match its hash');
  return parseGLB(bytes);
}
