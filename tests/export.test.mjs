import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PNG } from 'pngjs';
import { BoxGeometry, Color, DataTexture, Mesh, MeshPhysicalMaterial, SRGBColorSpace, Texture, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { loadHuman, writeFigure } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

const pose = { joints: { shoulder_l: { abduct: 50 }, elbow_l: { flex: 70 }, hip_r: { raise: 40 }, knee_r: { flex: 60 } } };
// A mesh with several materials comes in parts that share its vertices.
const find = (description, name) => description.meshes.find(m => m.name === name || m.name === name + '/0');

function farthest(mesh, described, count = mesh.geometry.attributes.position.count) {
  const v = new Vector3(), w = new Vector3();
  let most = 0;
  for (let i = 0; i < count; i++) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    most = Math.max(most, v.distanceTo(w.fromArray(described.position, 3 * i)));
  }
  return most;
}

test('a description holds the figure as three.js draws it, morphed, posed and moved', () => {
  const human = assembleHuman(syntheticHuman(), { morphs: { height_delta: .8 } });
  human.setPose(pose);
  human.root.position.set(1, .2, -3);
  human.root.rotation.y = .7;
  const description = describeFigure(human, { film: false });
  const drawn = [];
  human.root.traverseVisible(m => { if (m.isMesh) drawn.push(m); });
  assert.equal(description.meshes.length, drawn.length);
  for (const mesh of drawn) {
    const described = find(description, mesh.name), { position: p, normal: n, index } = described;
    assert.ok(farthest(mesh, described) < 1e-5, mesh.name);
    // Normals turn with the surface: they agree with its own triangles.
    const at = i => new Vector3().fromArray(p, 3 * i);
    let agree = 0, all = 0;
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map(j => at(index[k + j])), across = b.sub(a).cross(c.sub(a));
      if (across.length() < 1e-7) continue;
      agree += new Vector3().fromArray(n, 3 * index[k]).dot(across.normalize()) > .5;
      all++;
    }
    assert.ok(agree > .95 * all, mesh.name + ' normals ' + agree + ' of ' + all);
  }
});

test('a mesh nobody here knows keeps its material, textures and film details', () => {
  const human = assembleHuman(syntheticHuman());
  const map = new DataTexture(new Uint8Array([10, 20, 30, 255, 40, 50, 60, 128]), 1, 2);
  map.colorSpace = SRGBColorSpace;
  const folds = new DataTexture(new Uint8Array(4), 1, 1);
  const material = new MeshPhysicalMaterial({ name: 'Visor', color: '#808080', map, alphaTest: .3, roughness: .2, transmission: .9,
    thickness: .01, ior: 1.6, sheen: .4, sheenColor: new Color(1, .5, .25), clearcoat: .7 });
  const visor = new Mesh(new BoxGeometry(.2, .1, .02), material);
  visor.name = 'visor';
  visor.userData.film = { surface: { subsurface_weight: .3, subsurface_radius_scale: [1, .3, .2], coat_ior: 1.4 }, displacement: [{ map, scale: .001 }, { map: folds, scale: .002, mid: 0 }] };
  human.bones.head.add(visor);
  const description = describeFigure(human), mesh = find(description, 'visor'), { surface, alpha } = description.materials[mesh.material];
  assert.ok(farthest(visor, mesh) < 1e-6);
  assert.deepEqual(alpha, { mode: 'mask', cutoff: .3 });
  assert.deepEqual([surface.transmission_weight, surface.specular_ior, surface.fuzz_weight, surface.coat_weight], [.9, 1.6, .4, .7]);
  assert.deepEqual(surface.fuzz_color, [1, .5, .25]);
  assert.deepEqual([surface.subsurface_weight, surface.subsurface_radius_scale, surface.coat_ior], [.3, [1, .3, .2], 1.4]);
  assert.equal(surface.geometry_opacity.channels, 'a');
  assert.deepEqual(mesh.displacement.map(({ value, mid }) => [value, mid]), [[.001, .5], [.002, 0]]);
  assert.notEqual(mesh.displacement[0].texture, mesh.displacement[1].texture);
  const texture = description.textures[surface.base_color.texture];
  assert.equal(texture.color_space, 'srgb');
  assert.deepEqual([...texture.data], [...map.image.data]);
  // The WebGL figure alone, without what was attached for film.
  const plain = describeFigure(human, { film: false });
  assert.equal(plain.materials[find(plain, 'visor').material].surface.subsurface_weight, undefined);
  visor.userData.film.surface = { subsurfaceWeight: 1 };
  assert.throws(() => describeFigure(human), /subsurfaceWeight/);
});

test('film meshes stand in for the live ones, once, where their owner put them', () => {
  const human = assembleHuman(syntheticHuman()), rise = new DataTexture(new Uint8Array(4), 1, 1);
  const lens = new Mesh(new BoxGeometry(.01, .01, .01), new MeshPhysicalMaterial({ name: 'Human_cornea', transmission: 1, thickness: 0, ior: 1.3375 }));
  const lining = new Mesh(new BoxGeometry(.01, .01, .01), new MeshPhysicalMaterial({ name: 'Human_waterline' }));
  lens.name = 'lens';
  lining.name = 'lining';
  lining.material.userData.role = 'mucosa';
  lining.userData.film = { displacement: { map: rise, scale: .0002 } };
  let calls = 0;
  const meshes = figure => {
    calls++;
    assert.equal(figure, human);
    for (const part of [lens, lining]) part.matrixWorld.copy(figure.bones.head.matrixWorld);
    return [lens, lining];
  };
  const live = [0, 1].map(k => {
    const mesh = new Mesh(new BoxGeometry(.02, .02, .02), new MeshPhysicalMaterial({ name: 'Live' }));
    mesh.name = 'live' + k;
    mesh.userData.film = { hidden: true, meshes };
    human.bones.head.add(mesh);
    return mesh;
  });
  human.setPose(pose);
  const description = describeFigure(human), names = description.meshes.map(m => m.name);
  assert.equal(calls, 1);
  assert.deepEqual(names.filter(name => /^(lens|lining|live)/.test(name)), ['lens', 'lining']);
  assert.ok(farthest(lens, find(description, 'lens')) < 1e-6);
  const cornea = description.materials[find(description, 'lens').material];
  // A thin wall would let light through without bending it.
  assert.deepEqual([cornea.role, cornea.surface.specular_ior, cornea.surface.geometry_thin_walled], ['cornea', 1.3375, false]);
  assert.equal(description.materials[find(description, 'lining').material].role, 'mucosa');
  assert.equal(find(description, 'lining').displacement[0].value, .0002);
  const plain = describeFigure(human, { film: false });
  assert.ok(live.every(mesh => find(plain, mesh.name)) && !find(plain, 'lens'));
});

test('spectacles are thin and clear, a solid piece of the same glass is neither', () => {
  const human = assembleHuman(syntheticHuman()), [thin, solid] = [false, true].map(depthWrite => {
    const mesh = new Mesh(new BoxGeometry(.01, .01, .01), new MeshPhysicalMaterial({ name: 'Glass', color: '#f3f8f8', transparent: true, opacity: .1, depthWrite }));
    mesh.name = 'glass' + depthWrite;
    mesh.material.userData.finish = 'lens';
    human.bones.head.add(mesh);
    return mesh;
  });
  const description = describeFigure(human), [one, other] = [thin, solid].map(mesh => description.materials[find(description, mesh.name).material].surface);
  assert.deepEqual([one.geometry_thin_walled, other.geometry_thin_walled], [true, false]);
  // Light crosses it twice on the way to an eye and back, so a tint counts double.
  assert.ok(Math.min(...one.base_color) > .94, 'clear glass keeps only ' + one.base_color);
  assert.ok(Math.max(...other.base_color) < Math.min(...one.base_color));
});

test('strands arrive as given in world space and follow the skin from the bind pose', () => {
  const human = assembleHuman(syntheticHuman());
  let body;
  human.root.traverseVisible(m => { if (m.name === 'LOD0_body') body = m; });
  const { position, skinIndex, skinWeight } = body.geometry.attributes, wrist = body.skeleton.bones.indexOf(human.bones.hand_l);
  const root = Array.from({ length: position.count }, (_, i) => i).find(i => skinIndex.getX(i) === wrist && skinWeight.getX(i) === 1);
  const hair = new Float32Array([0, 1.8, 0, .01, 1.7, .02, .02, 1.6, .03, 0, 1.8, .01, 0, 1.75, .01]);
  const seen = [];
  body.userData.film = { strands: figure => (seen.push(figure), [
    { space: 'world', points: hair, counts: [3, 2], radius: [4e-5, 1e-5], melanin: .8 },
    { space: 'bind', points: position.array.slice(3 * root, 3 * root + 3), counts: [1],
      skinIndex: skinIndex.array.slice(4 * root, 4 * root + 4), skinWeight: skinWeight.array.slice(4 * root, 4 * root + 4) },
    { space: 'bind', points: position.array.slice(3 * root, 3 * root + 3), counts: [1] },
  ]) };
  human.setPose(pose);
  const mesh = find(describeFigure(human), 'LOD0_body'), [world, weighted, riding] = mesh.strands;
  assert.deepEqual(seen, [human]);
  assert.deepEqual([world.points, world.radius, world.melanin], [hair, [4e-5, 1e-5], .8]);
  const skin = new Vector3().fromArray(mesh.position, 3 * root);
  assert.ok(skin.distanceTo(new Vector3().fromArray(position.array, 3 * root)) > .02, 'the pose moves this vertex');
  assert.ok(skin.distanceTo(new Vector3().fromArray(weighted.points)) < 1e-6);
  assert.ok(skin.distanceTo(new Vector3().fromArray(riding.points)) < .002);
});

// An offline renderer would light the hair of a turned head from the wrong side,
// or draw round hair where its owner gave none of this, as older figures do.
test('oval strands keep their shape and turn their wide side with the skin', () => {
  const human = assembleHuman(syntheticHuman());
  let body;
  human.root.traverseVisible(m => { if (m.name === 'LOD0_body') body = m; });
  const { position, skinIndex, skinWeight } = body.geometry.attributes, wrist = body.skeleton.bones.indexOf(human.bones.hand_l);
  const root = Array.from({ length: position.count }, (_, i) => i).find(i => skinIndex.getX(i) === wrist && skinWeight.getX(i) === 1);
  const from = [...position.array.slice(3 * root, 3 * root + 3)], hair = Array.from({ length: 5 }, (_, i) => [from[0] + .0025 * i, from[1], from[2]]).flat();
  const joints = { skinIndex: skinIndex.array.slice(4 * root, 4 * root + 4), skinWeight: skinWeight.array.slice(4 * root, 4 * root + 4) };
  const given = { space: 'bind', points: Float32Array.from(hair), counts: [5], radius: 4e-5 };
  const describe = set => {
    body.userData.film = { strands: () => set };
    return find(describeFigure(human), 'LOD0_body').strands[0];
  };
  human.setPose({ joints: { shoulder_l: { abduct: 80 }, elbow_l: { flex: 70 } } });
  assert.deepEqual(Object.keys(describe(given)), ['points', 'counts', 'radius']);
  // The hair itself runs along x, so its other end shows where a direction along x goes.
  for (const carried of [joints, {}]) for (const across of [[2, 0, 0], Array.from({ length: 15 }, (_, k) => k % 3 ? 0 : 2)]) {
    const out = describe({ ...given, ...carried, aspect: [.6], across }), [a, b] = [0, 12].map(i => new Vector3().fromArray(out.points, i));
    assert.ok(Math.abs(b.sub(a).normalize().x) < .9, 'the pose turns this hair');
    assert.equal(out.aspect[0], Math.fround(.6));
    assert.equal(out.across.length, across.length);
    for (let i = 0; i < across.length; i += 3) assert.ok(b.distanceTo(new Vector3().fromArray(out.across, i)) < .001);
  }
  for (const wrong of [{ aspect: 1.4 }, { aspect: 0 }, { aspect: [.5, .5] }, { aspect: .5, across: [1, 0, 0, 1] }]) assert.throws(() => describe({ ...given, ...wrong }), RangeError);
});

test('a texture that never loaded is reported with the mesh that wears it', () => {
  const human = assembleHuman(syntheticHuman()), badge = new Mesh(new BoxGeometry(.05, .05, .01), new MeshPhysicalMaterial({ name: 'Enamel', map: new Texture() }));
  badge.name = 'badge';
  human.bones.head.add(badge);
  assert.throws(() => describeFigure(human), /has no image yet, on mesh badge with material Enamel/);
});

test('the frames of an animation share all that stays the same', async () => {
  const human = assembleHuman(syntheticHuman()), folder = await mkdtemp(join(tmpdir(), 'figure-'));
  const map = new DataTexture(new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]), 1, 2);
  map.name = 'flag';
  human.bones.head.add(new Mesh(new BoxGeometry(.2, .1, .02), new MeshPhysicalMaterial({ map })));
  try {
    const described = [];
    writeFigure(folder, function* () {
      for (const flex of [0, 45, 90]) {
        human.setPose({ joints: { elbow_l: { flex } } });
        described.push(describeFigure(human, { film: false }));
        yield described.at(-1);
      }
    }());
    const { frames, meshes, materials, textures } = JSON.parse(await readFile(join(folder, 'figure.json'), 'utf8'));
    const bytes = await readFile(join(folder, 'figure.bin'));
    const read = ({ type, offset, count }) => new (type === 'f4' ? Float32Array : Uint32Array)(bytes.buffer.slice(bytes.byteOffset + offset, bytes.byteOffset + offset + 4 * count));
    assert.equal(meshes.length, described[0].meshes.length);
    assert.equal(materials.length, described[0].materials.length);
    for (const [f, frame] of frames.entries()) for (const [k, entry] of frame.meshes.entries()) {
      const mesh = described[f].meshes[k];
      assert.deepEqual(read(entry.position), mesh.position);
      assert.deepEqual(read(meshes[entry.mesh].index), mesh.index);
    }
    // The body moved, the eyes did not.
    const refs = name => new Set(frames.map(f => f.meshes.find(e => meshes[e.mesh].name === name).position.offset)).size;
    assert.deepEqual([refs('LOD0_body'), refs('LOD0_eyes')], [3, 1]);
    // A PNG starts at the top, a texture at v = 0.
    const { path } = textures.find(t => t.name === 'flag');
    assert.deepEqual([...PNG.sync.read(await readFile(join(folder, path))).data], [0, 0, 255, 255, 255, 0, 0, 255]);
    assert.equal((await readdir(join(folder, 'textures'))).length, described[0].textures.length);
  } finally {
    await rm(folder, { recursive: true });
  }
});

const bases = process.env.HUMAN_BASES;
test('a dressed figure on a real base comes through whole', { skip: !bases && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { level: 'live', hair: { id: 'long_waves' }, wardrobe: ['blazer', 'oxford_shirt', 'jeans'], accessories: ['watch'] });
  human.setPose({ ...pose, surfaceY: 0 });
  const stool = new Mesh(new BoxGeometry(.3, .4, .3));
  stool.name = 'stool';
  stool.position.y = .5;
  human.root.add(stool);
  const description = describeFigure(human), roles = new Set(description.materials.map(m => m.role));
  assert.deepEqual(description.skipped, []);
  for (const role of ['skin', 'sclera', 'cornea', 'iris', 'tears', 'teeth']) assert.ok(roles.has(role), role);
  assert.ok(description.materials.some(m => m.bump && m.surface.fuzz_weight > 0), 'woven cloth keeps its relief and fuzz');
  assert.ok(Math.abs(description.bounds[0][1]) < .003, 'the shoes stand on the ground');
  human.root.traverseVisible(m => {
    if (!m.isSkinnedMesh || m.userData.film?.hidden) return;
    // Garments have no names of their own.
    const count = m.geometry.userData.sourceVertexCount ?? m.geometry.attributes.position.count, same = description.meshes.filter(d => d.position.length === 3 * count);
    assert.ok(same.some(d => farthest(m, d, count) < 1e-5), m.name || m.material.name);
  });
  // Skin goes out as it was modelled, without the corners added for WebGL.
  const skin = human.lod[0].find(m => m.material.name === 'Human_skin').geometry, sent = description.meshes.find(m => description.materials[m.material].role === 'skin');
  assert.ok(skin.attributes.position.count > skin.userData.sourceVertexCount, 'the test needs a rounded head');
  assert.equal(sent.index.length, skin.userData.sourceIndex.count);
  assert.ok(sent.index.every(i => i < skin.userData.sourceVertexCount));
  for (const m of description.meshes) for (const values of [m.position, m.normal]) assert.ok(values.every(Number.isFinite), m.name);
  // What offline cloth needs. Without the skin under the clothes it falls into
  // the body, with the wrong garment two of them hang as one, and it falls
  // through a stool that is not marked.
  assert.equal(sent.index.length + sent.covered.length, skin.userData.sourceFull.count, 'drawn and covered skin make the whole body');
  assert.deepEqual(description.meshes.filter(m => m.stands).map(m => m.name), ['stool']);
  // In a mirror, covered skin has to turn its triangles round as drawn skin
  // does, or cloth is pushed into the body there.
  human.root.scale.x = -1;
  const mirrored = describeFigure(human).meshes.find(m => m.covered), [p, q, r, normal] = Array.from({ length: 4 }, () => new Vector3());
  human.root.scale.x = 1;
  for (const [name, faces] of [['drawn', mirrored.index], ['covered', mirrored.covered]]) {
    let outside = 0;
    for (let k = 0; k < faces.length; k += 3) {
      [p, q, r].forEach((v, j) => v.fromArray(mirrored.position, 3 * faces[k + j]));
      if (q.sub(p).cross(r.sub(p)).dot(normal.fromArray(mirrored.normal, 3 * faces[k])) > 0) outside++;
    }
    assert.ok(outside / (faces.length / 3) > .98, 'only ' + outside + ' of ' + faces.length / 3 + ' ' + name + ' triangles face outwards in a mirror');
  }
  const worn = name => description.meshes.filter(m => m.garment === 'wardrobe/' + name);
  for (const name of ['blazer', 'jeans']) {
    const heights = [], limbs = [];
    for (const m of worn(name)) m.limb.forEach((limb, i) => { heights.push(m.rest[3 * i + 1]); limbs.push(limb); });
    const top = Math.max(...heights), low = Math.min(...heights), mean = list => list.reduce((a, b) => a + b, 0) / list.length;
    if (name === 'jeans') assert.ok(mean(limbs.filter((_, i) => heights[i] < low + .2)) > .9 && mean(limbs.filter((_, i) => heights[i] > top - .03)) < .3, 'jeans follow the legs below and the trunk at the waist');
    else assert.ok(limbs.some(v => v > .9) && limbs.some(v => v < .05), 'a blazer follows arms and trunk');
    // Without its canvas a blazer hangs from the shoulders like a shirt.
    assert.ok(worn(name).every(m => !!m.structured === (name === 'blazer')), `${name} says whether it holds its own shape`);
  }
});
