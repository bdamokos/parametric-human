import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { AnimationMixer, PropertyBinding, Quaternion, Vector3 } from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { USDCParser } from 'three/addons/loaders/usd/USDCParser.js';
import { assembleHuman } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { bakeClip, chairTransfer, gesture, gestureNames, idling, phoneUse, rigFigure, walking, writeBVH, writeGLB, writeUSDZ, writeVRM, writeVRMA } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { writeCrate } from '../src/export/crate.mjs';
import { fillClear } from '../src/export/surfaces.mjs';
import { createPhone } from 'parametric-human/props/phones';
import { createPhoneInteraction } from 'parametric-human/solvers/phone-interaction';
import { decodePNG } from './support/png.mjs';
import { schemaFaults } from './support/schema.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const bases = process.env.HUMAN_BASES, needsBases = { skip: bases ? false : 'set HUMAN_BASES' };
const people = [
  ['female', { build: 'broad', hair: 'chignon', wardrobe: ['pintuck_blouse', 'pencil_skirt', 'blazer', 'block_heel'], accessories: ['aviator', 'pendant', 'crossbody_bag'] }],
  ['male', { stature: 'tall', hair: 'short', wardrobe: ['oxford_shirt', 'jeans', 'court_sneaker'], accessories: ['watch'] }],
];
globalThis.self ??= globalThis; // three's loader looks for the browser's global

// three.js reads the file back. Node cannot decode the images, so they go.
async function readGLB(rig, options) {
  let kept;
  const bytes = await writeGLB(rig, { ...options, extend(gltf) {
    kept = structuredClone({ materials: gltf.materials, textures: gltf.textures, images: gltf.images, meshes: gltf.meshes });
    gltf.materials = gltf.materials.map(({ name, doubleSided }) => ({ name, doubleSided }));
    gltf.textures = [];
    gltf.images = [];
    gltf.samplers = [];
  } });
  const { scene, animations } = await new GLTFLoader().parseAsync(bytes.buffer, '');
  return { bytes, kept, scene, animations };
}

function skeletonOf(scene) {
  const bones = new Map();
  scene.traverse(node => bones.set(node.name, node));
  return bones;
}

// The largest distance in mm between the joints and surfaces of the figure and
// those of the file.
function compare(human, rig, scene) {
  scene.updateMatrixWorld(true);
  const bones = skeletonOf(scene), a = new Vector3(), b = new Vector3(), described = describeFigure(human, { film: false, include: mesh => mesh.visible });
  let joints = 0, surface = 0;
  for (const { name } of rig.joints) {
    const node = bones.get(name);
    assert.ok(node, 'missing joint ' + name);
    joints = Math.max(joints, node.getWorldPosition(a).distanceTo(human.skeleton.bones.find(bone => bone.name === name).getWorldPosition(b)));
  }
  const meshes = [];
  scene.traverse(node => { if (node.isMesh) meshes.push(node); });
  for (const [k, { name }] of rig.parts.entries()) {
    // One part becomes several meshes when it has several materials.
    const found = meshes.filter(node => [node, node.parent].includes(bones.get(PropertyBinding.sanitizeNodeName(name))));
    assert.ok(found.length, 'missing ' + name);
    // The file leaves out vertices without triangles, so look for the nearest.
    const { position: wanted, index } = described.meshes[k], corners = [...new Set(index)];
    for (const mesh of found) for (let i = 0, { count } = mesh.geometry.attributes.position; i < count; i += Math.ceil(count / 30)) {
      let near = Infinity;
      mesh.getVertexPosition(i, a).applyMatrix4(mesh.matrixWorld);
      for (const c of corners) near = Math.min(near, (wanted[3 * c] - a.x) ** 2 + (wanted[3 * c + 1] - a.y) ** 2 + (wanted[3 * c + 2] - a.z) ** 2);
      surface = Math.max(surface, Math.sqrt(near));
    }
  }
  return { joints: 1000 * joints, surface: 1000 * surface };
}

// Triangles must face the way their normals do.
function facing(position, normal, index) {
  let against = 0;
  const p = i => new Vector3().fromArray(position, 3 * i), n = i => new Vector3().fromArray(normal, 3 * i);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]], face = p(b).sub(p(a)).cross(p(c).sub(p(a)));
    if (face.dot(n(a).add(n(b)).add(n(c))) < 0) against++;
  }
  return against / (index.length / 3);
}

function checkReferences({ materials, textures = [], images = [], meshes }) {
  const look = value => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (/Texture$/.test(key)) assert.ok(images[textures[child.index].source ?? Object.values(textures[child.index].extensions)[0].source], key);
      look(child);
    }
  };
  materials.forEach(look);
  for (const { primitives } of meshes) for (const { material } of primitives) assert.ok(materials[material]);
}

test('a rig holds every joint, the pose and the expressions, without a base file', () => {
  const human = assembleHuman(syntheticHuman());
  human.setPose({ joints: { elbow_l: { flex: 70 } } });
  const rig = rigFigure(human);
  assert.deepEqual(rig.joints.map(j => j.name).sort(), human.skeleton.bones.map(b => b.name).sort());
  rig.joints.forEach(({ parent }, i) => assert.ok(parent < i, 'parents come first'));
  assert.equal(rig.pose.length, rig.joints.length);
  const seconds = [0, .5, 1], turns = { name: 'turn', duration: 1, pose: t => human.setPose({ joints: { head: { yaw: 40 * t } } }) };
  const clip = bakeClip(human, rig, turns, { fps: 10 }), head = rig.joints.findIndex(j => j.name === 'head');
  assert.equal(clip.times.length, 11);
  const at = t => new Quaternion().fromArray(clip.rotations, 4 * (Math.round(10 * t) * rig.joints.length + head));
  assert.ok(at(seconds[0]).angleTo(at(seconds[2])) > at(seconds[0]).angleTo(at(seconds[1])));
  assert.throws(() => bakeClip(human, rig, turns), /already/);
  assert.throws(() => gesture(human, 'salute'), /salute/);
  assert.throws(() => rigFigure(human, { expressions: ['blink', 'smiel'] }), /smiel/);
  assert.deepEqual(rigFigure(human, { expressions: ['blink'] }).morphs, ['blink']);

  const other = assembleHuman(syntheticHuman()), its = rigFigure(other);
  assert.throws(() => bakeClip(human, its, turns), /another figure/);
  other.dispose();
  assert.throws(() => rigFigure(other), /disposed/);
  assert.throws(() => bakeClip(other, its, turns), /disposed/);
  human.dispose();
});

test('a USDZ takes clips of one frame rate and never writes a property twice', async () => {
  const human = assembleHuman(syntheticHuman()), rig = rigFigure(human);
  const clips = [24, 30].map(fps => bakeClip(human, rig, { name: 'still_' + fps, duration: 1, pose: () => human.setPose({}) }, { fps }));
  await assert.rejects(writeUSDZ(rig, { clips }), /24 and 30/);
  human.dispose();
  const prop = { name: 'inputs:opacity', type: 'float', value: 1 };
  assert.throws(() => writeCrate({ fields: {}, prims: [{ name: 'glass', type: 'Shader', props: [prop, prop] }] }), /glass.inputs:opacity/);
});

test('clear pixels take the colour of what shows next to them', () => {
  const size = 8, data = new Uint8Array(4 * size * size);
  for (let y = 0; y < size; y++) data.set([200, 150, 90, 255], 4 * (y * size + 2));
  fillClear(data, size, size);
  for (let i = 0; i < size * size; i++) assert.deepEqual([...data.subarray(4 * i, 4 * i + 4)], [200, 150, 90, i % size === 2 ? 255 : 0]);
});

// What a viewer paints on every triangle of the eyes, read from the bytes of a
// file: the angle of the triangle to the line of sight, and its linear colour.
const linear = v => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
function paintOf({ points, faces, uv, image, tint }) {
  const mean = (values, face, size, c) => face.reduce((sum, i) => sum + values[size * i + c], 0) / 3;
  return faces.map(face => {
    // The synthetic eyes stand 32 mm to either side, 1.63 m up.
    const [x, y, z] = [0, 1, 2].map(c => mean(points, face, 3, c)), angle = Math.acos((z - .1) / Math.hypot(Math.abs(x) - .032, y - 1.63, z - .1)), color = tint(face);
    if (!image) return { angle, color };
    const [i, j] = [0, 1].map(c => Math.min(image.width - 1, Math.floor(mean(uv, face, 2, c) * image.width)));
    return { angle, color: color.map((v, c) => v * linear(image.data[image.channels * (j * image.width + i) + c] / 255)) };
  });
}
const triples = index => Array.from({ length: index.length / 3 }, (_, t) => [...index.subarray(3 * t, 3 * t + 3)]);
function eyesOfGLB(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset), length = view.getUint32(12, true), gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)));
  const slice = ({ byteOffset = 0, byteLength }) => bytes.slice(28 + length + byteOffset, 28 + length + byteOffset + byteLength);
  const read = id => { const a = gltf.accessors[id], v = gltf.bufferViews[a.bufferView], at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), Kind = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
    return new Kind(slice({ byteOffset: at, byteLength: v.byteLength - (a.byteOffset ?? 0) }).buffer).slice(0, a.count * { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type]); };
  return gltf.meshes.find(m => /eyes/.test(m.name)).primitives.flatMap(({ attributes: a, indices, material }) => {
    const { baseColorFactor = [1, 1, 1], baseColorTexture: map } = gltf.materials[material].pbrMetallicRoughness, paint = a.COLOR_0 === undefined ? null : read(a.COLOR_0);
    return paintOf({ points: read(a.POSITION), faces: triples(read(indices)), uv: map && read(a.TEXCOORD_0), image: map && decodePNG(slice(gltf.bufferViews[gltf.images[gltf.textures[map.index].source].bufferView])),
      tint: face => [0, 1, 2].map(c => baseColorFactor[c] * (paint ? face.reduce((sum, i) => sum + paint[4 * i + c] / 65535, 0) / 3 : 1)) });
  });
}
function eyesOfUSDZ(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset), files = new Map();
  for (let at = 0; view.getUint32(at, true) === 0x04034b50;) {
    const size = view.getUint32(at + 18, true), name = view.getUint16(at + 26, true), start = at + 30 + name + view.getUint16(at + 28, true);
    files.set(new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + name)), bytes.slice(start, start + size));
    at = start + size;
  }
  const { specsByPath: specs } = new USDCParser().parseData([...files.values()][0].buffer), paths = Object.keys(specs), value = path => specs[path]?.fields.default;
  const mesh = paths.find(p => /eyes[^/]*\.points$/.test(p)).slice(0, -'.points'.length), faces = triples(value(mesh + '.faceVertexIndices')), uv = value(mesh + '.primvars:st')?.map((v, i) => (i % 2 ? 1 - v : v));
  const target = path => { const { targetPaths, targetChildren, default: own } = specs[path].fields; return String([targetPaths?.explicitItems ?? targetPaths ?? targetChildren ?? own].flat()[0]); };
  const bound = paths.filter(p => p.startsWith(mesh) && p.endsWith('.material:binding'));
  return bound.flatMap(p => {
    const material = target(p), picked = value(p.replace('material:binding', 'indices')), file = value(material + '/color.inputs:file');
    const factor = [...value(material + '/color.inputs:scale') ?? value(material + '/preview.inputs:diffuseColor')].slice(0, 3);
    return paintOf({ points: value(mesh + '.points'), faces: picked ? [...picked].map(t => faces[t]) : faces, uv, image: file && decodePNG(files.get(String(file))), tint: () => factor });
  });
}

test('eyes keep their pupil, iris and white in the files, from the lightest level to the richest', async () => {
  for (const level of ['crowd', 'live', 'film']) {
    const human = assembleHuman(syntheticHuman(), { level, irisHex: '#4a7fc0' }), rig = rigFigure(human, { include: mesh => /eyes/.test(mesh.name) && mesh.visible, expressions: false });
    for (const [format, eyes] of [['GLB', eyesOfGLB(await writeGLB(rig))], ['USDZ', eyesOfUSDZ(await writeUSDZ(rig))]]) {
      // For a crowd the synthetic eye has few triangles: one ring holds pupil and iris.
      const coarse = level === 'crowd', [pupil, iris, white] = [[0, coarse ? .2 : .15], coarse ? [0, .2] : [.32, .44], [.62, .9]].map(([from, to]) => {
        const own = eyes.filter(e => e.angle > from && e.angle < to);
        assert.ok(own.length, level + ' ' + format + ' has triangles from ' + from);
        return [0, 1, 2].map(c => own.reduce((sum, e) => sum + e.color[c], 0) / own.length);
      });
      const at = level + ' ' + format + ' ' + JSON.stringify([pupil, iris, white].map(c => c.map(v => Number(v.toFixed(3)))));
      assert.ok(Math.max(...pupil) < (coarse ? .15 : .02), 'pupil, ' + at);
      assert.ok(iris[2] > 1.5 * iris[0] && iris[2] > .05, 'iris, ' + at);
      assert.ok(Math.min(...white) > .3, 'white, ' + at);
    }
    human.dispose();
  }
});

test('a necklace gives way to a raised arm in the file too', async () => {
  const human = assembleHuman(syntheticHuman(), { accessories: ['pendant'] }), rig = rigFigure(human);
  const motion = { name: 'reach', duration: 1, pose: t => human.setPose({ joints: { shoulder_r: { raise: 160 * t } } }) }, clip = bakeClip(human, rig, motion, { fps: 10 });
  const { scene, animations } = await readGLB(rig, { clips: [clip] }), mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).play();
  for (const t of [.4, .9]) {
    motion.pose(t);
    mixer.setTime(t);
    const { surface } = compare(human, rig, scene);
    assert.ok(surface < 1.5, 'surface ' + surface.toFixed(2) + ' mm');
  }
  human.dispose();
});

test('a walk stays at the origin, or starts there and travels', needsBases, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb'))), rig = rigFigure(human), n = rig.joints.length, hips = rig.joints.findIndex(j => j.name === 'pelvis');
  for (const travel of [false, true]) {
    const motion = walking(human, { name: 'walk_' + travel, travel }), clip = bakeClip(human, rig, motion), { stride } = clip.extras, last = clip.times.length - 1;
    assert.equal(rig.joints[0].parent, -1);
    for (const [f, t] of clip.times.entries()) {
      const [x, , z] = clip.translations.subarray(3 * f * n), pelvis = new Vector3(...clip.translations.subarray(3 * (f * n + hips), 3 * (f * n + hips) + 3)).applyQuaternion(new Quaternion(...clip.rotations.subarray(4 * f * n, 4 * f * n + 4)));
      assert.ok(Math.abs(x) < 1e-4 && Math.abs(z - (travel ? stride * t / clip.duration : 0)) < 1e-4, 'root at ' + z);
      assert.ok(Math.hypot(pelvis.x, pelvis.z) < .1, 'the hips stay over the root');
    }
    // Both ends of the loop show the same body.
    for (let k = 4; k < 4 * n; k++) assert.ok(Math.abs(clip.rotations[k] - clip.rotations[4 * last * n + k]) < 1e-3, rig.joints[k >> 2].name);
    for (let k = 3; k < 3 * n; k++) assert.ok(Math.abs(clip.translations[k] - clip.translations[3 * last * n + k]) < 1e-3, rig.joints[Math.floor(k / 3)].name);
    human.setPose({});
    assert.ok(human.bones.pelvis.getWorldPosition(new Vector3()).setY(0).length() < .1, 'the figure is back');
    const usdz = await writeUSDZ(rig, { clips: [clip] }), view = new DataView(usdz.buffer, usdz.byteOffset), start = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    const { specsByPath: specs } = new USDCParser().parseData(usdz.slice(start, start + view.getUint32(18, true)).buffer), extent = specs[Object.keys(specs).find(p => /^\/[^/]+\.extent$/.test(p))].fields.default;
    assert.ok(extent[5] - extent[2] < 1.6 + (travel ? stride : 0) && extent[2] < 0 && extent[5] > 0, 'depth ' + (extent[5] - extent[2]));
  }
  human.dispose();
});

for (const [sex, recipe] of people) test('a dressed ' + sex + ' walks and stands up the same after a round trip', needsBases, async () => {
  const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), recipe), rig = rigFigure(human);
  const motions = [walking(human), chairTransfer(human)], clips = motions.map(motion => bakeClip(human, rig, motion, { cloth: 60 }));
  human.setPose({});

  for (const part of rig.parts) {
    assert.ok(part.position.every(Number.isFinite) && part.normal.every(Number.isFinite), part.name);
    // The film along the lids folds over in the corners of the eye: 40 of its 1952 triangles on a man.
    if (!rig.materials[part.material].double_sided) assert.ok(facing(part.position, part.normal, part.index) < .025, part.name + ' faces outward');
  }

  const { kept, scene, animations } = await readGLB(rig, { clips });
  checkReferences(kept);
  assert.deepEqual(animations.map(a => a.name), ['walk', 'stand_up']);
  const mixer = new AnimationMixer(scene);
  for (const [i, motion] of motions.entries()) {
    mixer.stopAllAction();
    mixer.clipAction(animations[i]).play();
    motion.begin();
    for (const share of [.2, .6]) {
      const frame = Math.round(share * (clips[i].times.length - 1)), t = clips[i].times[frame];
      motion.pose(t);
      mixer.setTime(t);
      const { joints, surface } = compare(human, rig, scene);
      assert.ok(joints < 1 && surface < 1, motion.name + ' joints ' + joints.toFixed(2) + ' mm, surface ' + surface.toFixed(2) + ' mm');
    }
  }

  // Images from an encoder of the caller's go in as they are, the others as PNG.
  const texel = new Uint8Array([1, 2, 3, 4]), encodeImage = ({ use }) => use === 'normal' ? { mimeType: 'image/ktx2', bytes: texel } : null;
  const bytes = await writeGLB(rig, { encodeImage }), length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
  const packed = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)));
  checkReferences(packed);
  assert.deepEqual([...new Set(packed.images.map(i => i.mimeType))].sort(), ['image/ktx2', 'image/png']);
  assert.ok(packed.extensionsRequired.includes('KHR_texture_basisu') && packed.extensionsUsed.includes('KHR_texture_basisu'));
  packed.textures.forEach(({ source, extensions }) => assert.equal(packed.images[source ?? extensions.KHR_texture_basisu.source].mimeType, extensions ? 'image/ktx2' : 'image/png'));
  await assert.rejects(writeGLB(rig, { encodeImage: () => ({ mimeType: 'image/bmp', bytes: texel }) }), /bmp/);

  // BVH: the same joints at the same places, in centimetres.
  const bvh = new BVHLoader().parse(writeBVH(rig, clips[0])), player = new AnimationMixer(bvh.skeleton.bones[0]);
  player.clipAction(bvh.clip).play();
  const frame = 8, a = new Vector3(), b = new Vector3();
  motions[0].begin();
  motions[0].pose(clips[0].times[frame]);
  player.setTime(clips[0].times[frame]);
  bvh.skeleton.bones[0].updateMatrixWorld(true);
  for (const bone of bvh.skeleton.bones) {
    const own = human.skeleton.bones.find(o => o.name === bone.name);
    if (own) assert.ok(bone.getWorldPosition(a).multiplyScalar(.01).distanceTo(own.getWorldPosition(b)) < 1e-3, 'BVH ' + bone.name);
  }

  // USD: the crate parses, names every joint and holds both clips.
  human.setPose({});
  const usdz = await writeUSDZ(rig, { clips }), view = new DataView(usdz.buffer, usdz.byteOffset);
  const start = 30 + view.getUint16(26, true) + view.getUint16(28, true), size = view.getUint32(18, true);
  assert.equal(start % 64, 0);
  const { specsByPath: specs } = new USDCParser().parseData(usdz.slice(start, start + size).buffer), paths = Object.keys(specs);
  const joints = specs[paths.find(p => p.endsWith('/Skeleton.joints'))].fields.default;
  assert.deepEqual(rig.joints.map(j => j.name).filter(name => !joints.some(path => path.split('/').at(-1) === name)), []);
  for (const { name } of clips) assert.ok(paths.some(p => p.endsWith('/Skeleton/' + name + '.rotations')), name);
  for (const part of rig.parts) assert.ok(paths.some(p => p.includes('/Geometry/') && p.endsWith('.points')), part.name);
  human.dispose();
});

// Fails when a clip takes the flesh of a bent knee along but lights it like a straight leg.
test('the skin of a bent knee has its own light in the file', needsBases, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'male_base.glb')), { wardrobe: ['basic_top', 'bermuda_shorts'] }), rig = rigFigure(human);
  const bend = t => human.setPose({ joints: { hip_l: { raise: 100 * t }, knee_l: { flex: 130 * t } } });
  const clip = bakeClip(human, rig, { name: 'bend', duration: 1, pose: bend }, { fps: 10 }), frame = 10;
  bend(clip.times[frame]);
  const bent = rigFigure(human), k = rig.parts.findIndex(part => /skin/i.test(rig.materials[part.material].name)), part = rig.parts[k], own = bent.parts[k];
  const light = part.normal.slice(), moved = new Set(), a = new Vector3(), b = new Vector3();
  for (const { name, position, normal } of part.morphs) {
    const w = clip.weights[name]?.[frame];
    if (!w || !name.startsWith('cloth_')) continue;
    for (let i = 0; i < light.length; i++) {
      if (Math.abs(position[i]) > .002) moved.add(Math.floor(i / 3));
      light[i] += w * (normal?.[i] ?? 0);
    }
  }
  assert.ok(moved.size > 200, moved.size + ' points moved');
  const off = [...moved].map(i => a.fromArray(light, 3 * i).angleTo(b.fromArray(own.normal, 3 * i)) * 180 / Math.PI);
  assert.ok(Math.max(...off) < 1, 'light off by ' + Math.max(...off).toFixed(1) + ' degrees');
  human.dispose();
});

test('a phone goes along with the hand that uses it', needsBases, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { wardrobe: ['basic_top', 'jeans', 'court_sneaker'] });
  const interaction = createPhoneInteraction(human, createPhone('smartphone'), { seed: 4 });
  interaction.sample(0, { mode: 'scroll' });
  const motion = phoneUse(human, interaction, { mode: 'scroll', duration: 2 }), rig = rigFigure(human), clip = bakeClip(human, rig, motion);
  assert.ok(rig.parts.length > 10, 'the phone is in the rig');
  const { scene, animations } = await readGLB(rig, { clips: [clip] }), mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).play();
  for (const frame of [12, 47]) {
    motion.pose(clip.times[frame]);
    mixer.setTime(clip.times[frame]);
    const { joints, surface } = compare(human, rig, scene);
    // The eyes look down at the screen, and the lids with their lashes go along.
    assert.ok(joints < 1 && surface < 1, 'joints ' + joints.toFixed(2) + ' mm, surface ' + surface.toFixed(2) + ' mm');
  }
  human.dispose();
});

test('an avatar follows VRM 1.0', needsBases, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), people[0][1]), rig = rigFigure(human), json = bytes => {
    const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
    return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)));
  };
  // The licence says what the caller says, and nothing for the rest.
  const terms = { name: 'Ada', authors: ['Studio'] };
  await assert.rejects(async () => writeVRM(rig), /meta.name/);
  await assert.rejects(async () => writeVRM(rig, { meta: { name: 'Ada' } }), /meta.authors/);
  await assert.rejects(async () => writeVRM(rig, { meta: { ...terms, comercialUsage: 'corporation' } }), /comercialUsage/);
  await assert.rejects(async () => writeVRM(rig, { meta: { ...terms, commercialUsage: 'anything' } }), /personalNonProfit/);
  await assert.rejects(async () => writeVRM(rig, { meta: terms, expressions: { smirk: { smrik: 1 } } }), /smrik/);
  const file = json(await writeVRM(rig, { meta: terms })), { humanoid, expressions, meta, specVersion } = file.extensions.VRMC_vrm;
  assert.deepEqual(meta, { ...terms, licenseUrl: 'https://vrm.dev/licenses/1.0/' });
  assert.equal(specVersion, '1.0');
  const sides = name => ['left' + name, 'right' + name];
  for (const bone of ['hips', 'spine', 'head', ...['UpperLeg', 'LowerLeg', 'Foot', 'UpperArm', 'LowerArm', 'Hand'].flatMap(sides)]) assert.ok(file.nodes[humanoid.humanBones[bone]?.node], bone);
  // A T-pose: the hands level with the shoulders.
  const parent = [];
  file.nodes.forEach(({ children = [] }, i) => children.forEach(child => { parent[child] = i; }));
  const place = i => {
    const { translation = [0, 0, 0], rotation = [0, 0, 0, 1] } = file.nodes[i], here = { p: new Vector3(...translation), q: new Quaternion(...rotation) };
    if (parent[i] === undefined) return here;
    const up = place(parent[i]);
    return { p: here.p.applyQuaternion(up.q).add(up.p), q: up.q.multiply(here.q) };
  };
  for (const side of ['left', 'right']) {
    const [arm, hand] = ['UpperArm', 'Hand'].map(name => place(humanoid.humanBones[side + name].node).p);
    assert.ok(Math.abs(arm.y - hand.y) < .01 && Math.abs(arm.x - hand.x) > .4, side + ' arm is level');
  }
  for (const name of ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'blinkLeft', 'blinkRight']) assert.ok(expressions.preset[name]?.morphTargetBinds?.length, name);

  assert.deepEqual([...gestureNames].sort(), ['explain', 'nod', 'point', 'wave']);
  const clip = bakeClip(human, rig, gesture(human, 'nod')), animation = json(await writeVRMA(rig, clip));
  assert.ok(animation.extensions.VRMC_vrm_animation.humanoid.humanBones.hips);
  // The specification allows no empty lists. VRM_SCHEMAS is a folder with its
  // JSON schemas, for the full check.
  for (const { extensions, nodes } of [file, animation]) {
    const found = [...Object.entries(extensions), ...nodes.flatMap(node => Object.entries(node.extensions ?? {}))];
    for (const [name, content] of found.filter(([name]) => name.startsWith('VRMC_'))) {
      const empty = (value, path) => typeof value !== 'object' || value === null ? [] : Object.keys(value).length ? Object.entries(value).flatMap(([key, v]) => empty(v, path + '.' + key)) : [path];
      assert.deepEqual(empty(content, name), []);
      if (process.env.VRM_SCHEMAS) assert.deepEqual(schemaFaults(process.env.VRM_SCHEMAS, name + '.schema.json', content), []);
    }
  }
  assert.equal(animation.animations.length, 1);
  assert.ok(bakeClip(human, rig, idling(human, { duration: 1 })).times.length > 20);
  human.dispose();
});
