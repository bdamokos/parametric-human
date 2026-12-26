// Node-only loading and verification of base assets.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { contract } from '../contract.mjs';

export { writeFigure } from './export.mjs';

function chunks(bytes) {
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

// Throws on the first departure from the contract and returns the metadata.
// A core base has exactly the listed meshes, materials and targets. Pass
// extensions: true for a downstream base that adds its own.
export function verifyAsset(bytes, { extensions = false } = {}) {
  const { json, binary } = chunks(bytes);
  const meta = json.scenes[json.scene ?? 0].extras?.[contract.asset.userDataKey];
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const includes = (a, b) => b.every(v => a.includes(v));
  const same = (a, b) => a.length === b.length && includes(a, b);
  const matches = extensions ? includes : same;
  check(meta?.schema === contract.schema && meta.kind === 'body', 'Missing or unsupported base metadata. Rebuild with the current builder.');
  check(meta.dataHash === createHash('sha256').update(binary).digest('hex'), 'Binary data does not match its hash');
  const { bones, helpers, gazePivots, articulators } = contract.skeleton;
  const parents = { ...bones };
  for (const [name, { parent }] of Object.entries({ ...helpers, ...gazePivots, ...articulators })) parents[name] = parent;
  check(json.skins.length === 1, 'Expected one skin');
  const { joints } = json.skins[0], names = joints.map(i => json.nodes[i].name), above = new Map();
  check(matches(names, Object.keys(parents)), 'Unexpected joints');
  json.nodes.forEach(({ children = [] }, i) => children.forEach(child => above.set(child, i)));
  for (const [name, parent] of Object.entries(parents)) {
    check(json.nodes.filter(node => node.name === name).length === 1, 'More than one ' + name);
    // The root hangs on no other joint.
    const host = names[joints.indexOf(above.get(joints[names.indexOf(name)]))];
    check(host === (parent ?? undefined), 'Wrong parent for ' + name);
  }
  // Sewn clothes lie in a scene of their own and may be left out.
  const { clothes } = contract.asset, dressed = (json.scenes.find(scene => scene.name === clothes.scene)?.nodes ?? []).map(i => json.nodes[i]);
  check(extensions || includes(clothes.meshes, dressed.map(node => node.name)), 'Unexpected clothes');
  const meshes = json.nodes.filter(node => node.mesh != null && !dressed.includes(node));
  const { quality = 'low' } = meta.appearance ?? {};
  check(contract.asset.qualities.includes(quality), 'Unknown build quality');
  const features = quality === 'low' ? [] : contract.asset.features;
  check(matches(meshes.map(node => node.name), [...contract.asset.meshes, ...features.map(id => 'LOD0_' + id)]), 'Unexpected meshes');
  const family = contract.families[meta.family];
  check(family?.stage === meta.stage, 'Wrong stage for ' + meta.family);
  check(matches(json.materials.map(m => m.name), [...Object.values(contract.asset.materials), ...features.map(id => 'Human_' + id)]), 'Unexpected materials');
  if (quality === 'low') {
    check(extensions || !json.images?.length && !json.textures?.length, 'Low quality bases carry no textures');
  } else {
    check(json.images?.length && json.images.every(i => i.mimeType === 'image/png' && i.bufferView != null && !i.uri),
      'Expected embedded PNGs');
    const skin = json.materials.find(m => m.name === contract.asset.materials.skin);
    check(skin.normalTexture && skin.pbrMetallicRoughness.baseColorTexture && skin.pbrMetallicRoughness.metallicRoughnessTexture,
      'Incomplete skin material');
    check(meshes.every(node => json.meshes[node.mesh].primitives.every(p => p.attributes.TEXCOORD_0 != null)), 'Missing UV coordinates');
  }
  check(meta.mouth?.jaw && meshes.some(node => node.name.endsWith('_body') && json.meshes[node.mesh].primitives[0].attributes.TEXCOORD_1 != null),
    'Missing lip chart');
  check(contract.asset.landmarks.every(name => meta.landmarks?.[name]), 'Missing landmarks');
  check(matches(meta.targets.identity, family.identity), 'Unexpected identity targets');
  check(matches(meta.targets.expression, contract.targets.expression), 'Unexpected expression targets');
  const all = [...meta.targets.identity, ...meta.targets.expression];
  for (const node of meshes) {
    const targets = json.meshes[node.mesh].extras?.targetNames ?? [];
    check(targets.every(name => all.includes(name)), 'Undeclared target on ' + node.name);
    check(!node.name.endsWith('_body') || same(targets, all), 'Incomplete targets on ' + node.name);
  }
  return meta;
}

export async function loadHuman(path, options) {
  const bytes = await readFile(path);
  verifyAsset(bytes, options);
  return parseGLB(bytes);
}

// The bases of children and babies are figures of their own, dressed and with other metadata.
async function loadDressed(path, kind) {
  const bytes = await readFile(path), { json, binary } = chunks(bytes);
  const meta = json.scenes[json.scene ?? 0].extras?.[contract.asset.userDataKey];
  if (meta?.schema !== contract.schema || meta.kind !== kind) throw new Error('Missing or unsupported ' + kind + ' metadata. Rebuild with the current builder.');
  if (meta.dataHash !== createHash('sha256').update(binary).digest('hex')) throw new Error('Binary data does not match its hash');
  return parseGLB(bytes);
}
export const loadChild = path => loadDressed(path, 'child');
export const loadBaby = path => loadDressed(path, 'baby');
