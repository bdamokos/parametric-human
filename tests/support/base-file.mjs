// The procedural stand-in as the file that the builder writes: every mesh, material
// and joint that `verifyAsset` asks for, 32 pixels to an image, and sewn clothes.
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { contract } from '../../src/contract.mjs';
import { container, store } from '../../src/export/store.mjs';
import { syntheticHuman } from './synthetic.mjs';

const { asset } = contract, VERTEX = 34962, FACE = 34963;

export function pixels(at, side = 32) {
  const image = new PNG({ width: side, height: side });
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) image.data.set(at(x, y), 4 * (y * side + x));
  return PNG.sync.write(image);
}

/** `change({ gltf, meta })` edits the file before it is written. */
export function baseFile({ quality = 'standard', change } = {}) {
  const { scene } = syntheticHuman(), out = store(), nodes = [], meshes = [], materials = [], images = [], textures = [], bones = [], index = new Map(), textured = quality !== 'low';
  const meta = { ...scene.userData.parametricHuman, appearance: { quality, resolution: textured ? 32 : 0, assetIds: [], albedoReference: textured ? .8 : 1 }, mouth: { jaw: {} } };
  const visit = bone => {
    const at = nodes.push({ name: bone.name, translation: bone.position.toArray(), rotation: bone.quaternion.toArray() }) - 1;
    index.set(bone, at);
    const children = bone.children.filter(({ isBone }) => isBone).map(visit);
    if (children.length) nodes[at].children = children;
    return at;
  };
  const root = visit(scene.children.find(({ isBone }) => isBone)), parts = scene.children.filter(({ isSkinnedMesh }) => isSkinnedMesh);
  const { skeleton } = parts[0];
  skeleton.bones.forEach(bone => bones.push(index.get(bone)));
  const picture = (name, at) => textures.push({ source: images.push({ name, mimeType: 'image/png', bufferView: out.view(pixels(at), 1)[0] }) - 1, sampler: 0 }) - 1;
  const material = name => {
    let at = materials.findIndex(m => m.name === name);
    if (at >= 0) return at;
    const pbrMetallicRoughness = { baseColorFactor: [.5, .4, .3, 1], metallicFactor: 0 }, entry = { name, doubleSided: true, pbrMetallicRoughness };
    at = materials.push(entry) - 1;
    if (textured && name !== asset.materials.mouth) pbrMetallicRoughness.baseColorTexture = { index: picture(name + '_colour', (x, y) => [x < 16 ? 0 : 255, 4 * y, 128, y < 16 ? 255 : 0]) };
    if (textured && name === asset.materials.skin) {
      entry.normalTexture = { index: picture('normal', x => [128 + 2 * x, 128, 230, 255]) };
      pbrMetallicRoughness.metallicRoughnessTexture = { index: picture('roughness', (x, y) => [255, 7 * y, 0, 255]) };
    }
    return at;
  };
  const roots = [], add = (name, geometry, of, names = []) => {
    const { attributes: { position, normal, skinIndex, skinWeight, color }, morphAttributes, index: order } = geometry, { count } = position, flat = new Float32Array(2 * count).map((_, i) => i / (2 * count));
    const attributes = { POSITION: out.accessor(position.array, 3, { bounds: true, target: VERTEX }), NORMAL: out.accessor(normal?.array ?? position.array, 3, { target: VERTEX }), TEXCOORD_0: out.accessor(flat, 2, { target: VERTEX }) };
    if (name.endsWith('_body')) attributes.TEXCOORD_1 = out.accessor(flat, 2, { target: VERTEX });
    if (color) attributes.COLOR_0 = out.accessor(color.array, 3, { target: VERTEX });
    attributes.JOINTS_0 = out.accessor(Uint8Array.from(skinIndex.array), 4, { target: VERTEX });
    attributes.WEIGHTS_0 = out.accessor(skinWeight.array, 4, { target: VERTEX });
    const targets = names.map((_, k) => ({ POSITION: out.accessor(morphAttributes.position[k].array, 3, { bounds: true, target: VERTEX }), NORMAL: out.accessor(morphAttributes.position[k].array.map(v => v / 2), 3, { target: VERTEX }) }));
    const mesh = { name, primitives: [{ attributes, indices: out.accessor(Uint16Array.from(order.array), 1, { target: FACE }), ...of && { material: material(of) }, ...targets.length && { targets } }], ...names.length && { weights: names.map(() => 0), extras: { targetNames: names } } };
    roots.push(nodes.push({ name, mesh: meshes.push(mesh) - 1, skin: 0 }) - 1);
  };
  for (const part of parts) add(part.name, part.geometry, part.material.name, Object.keys(part.morphTargetDictionary ?? {}));
  const eyes = parts.find(({ name }) => name === 'LOD1_eyes').geometry;
  add('LOD1_mouth', eyes, asset.materials.mouth);
  if (textured) for (const id of asset.features) add('LOD0_' + id, eyes, 'Human_' + id);
  nodes[root].children.push(...roots);
  const cloth = out.accessor(new Float32Array(9).map((_, i) => i), 3, { bounds: true, target: VERTEX }), shirt = nodes.push({ name: 'shirt', mesh: meshes.push({ name: 'shirt', primitives: [{ attributes: { POSITION: cloth }, indices: out.accessor(Uint16Array.of(0, 1, 2), 1) }] }) - 1 }) - 1;
  const inverseBindMatrices = out.accessor(Float32Array.from(skeleton.boneInverses.flatMap(({ elements: e }) => e.map((v, i) => i % 4 === 3 ? +(i === 15) : v))), 16);
  const gltf = { asset: { version: '2.0', generator: 'test' }, scene: 0, scenes: [{ name: 'Scene', nodes: [root], extras: { [asset.userDataKey]: meta } }, { name: asset.clothes.scene, nodes: [shirt] }], nodes, meshes, materials,
    ...textured && { images, textures, samplers: [{ magFilter: 9729, minFilter: 9987 }] }, skins: [{ inverseBindMatrices, joints: bones }], ...out.json };
  const { bytes } = out.finish(), head = Buffer.alloc(8);
  gltf.buffers = [{ byteLength: bytes.length }];
  head.writeUInt32LE(bytes.length, 0);
  head.write('BIN\0', 4, 'latin1');
  meta.dataHash = createHash('sha256').update(head).update(bytes).digest('hex');
  change?.({ gltf, meta });
  return Buffer.from(container(gltf, bytes));
}
