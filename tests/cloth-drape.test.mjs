import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Mesh, PlaneGeometry, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { bakeCloth, createClothSim, extractClothColliders } from 'parametric-human/solvers/cloth-drape';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

function swatch() {
  const mesh = new Mesh(new PlaneGeometry(.4, .4, 6, 6).rotateX(-Math.PI / 2));
  mesh.position.y = .12;
  return mesh;
}

test('gravity settles a pinned sheet on a support in world space and bakes a relative morph', () => {
  const base = swatch(), mesh = swatch(), pins = [0, 6];
  const support = new Mesh(new BoxGeometry(2, .2, 2));
  support.position.y = -.1;
  const colliders = extractClothColliders(null, { furniture: [support] });
  support.position.y = 3; // snapshots must stay put
  const sim = createClothSim(mesh, { pins, colliders, polish: 24 });
  sim.settle(40);
  const { maxStretch, maxCompression, intersections, penetrations, inverted } = sim.measure();
  assert.ok(maxStretch < .02 && maxCompression < .01);
  assert.equal(intersections + penetrations + inverted, 0);
  assert.ok(Math.abs(mesh.geometry.boundingBox.min.y + mesh.position.y - .007) < 1e-5);
  const baked = sim.bake(base, 'Fold');
  baked.morphTargetInfluences[baked.morphTargetDictionary.Fold] = 1;
  const p = new Vector3(), q = new Vector3();
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, p);
    if (pins.includes(i)) assert.ok(p.distanceTo(base.getVertexPosition(i, q)) < 1e-7);
    assert.ok(p.distanceTo(baked.getVertexPosition(i, q)) < 1e-7);
  }
  assert.notEqual(sim.bake().geometry.attributes.position.array, mesh.geometry.attributes.position.array);
  assert.throws(() => bakeCloth(mesh, new Mesh(new PlaneGeometry())), /topology/);
  mesh.geometry.deleteAttribute('normal');
  base.geometry.deleteAttribute('normal');
  const morph = bakeCloth(mesh, base).geometry.morphAttributes;
  assert.deepEqual(morph.normal[0].array, baked.geometry.morphAttributes.normal[0].array);
  assert.ok(!mesh.geometry.attributes.normal && !base.geometry.attributes.normal);
});

test('fixed steps agree with a batch under time-varying wind', () => {
  const config = { pins: [0, 6], wind: t => [Math.sin(t * 10), 0, .3],
    colliders: extractClothColliders(null, { floorY: 0 }) };
  const batch = createClothSim(swatch(), config), single = createClothSim(swatch(), config);
  const state = batch.settle(36);
  for (let i = 0; i < 35; i++) single.step();
  assert.deepEqual(single.step(), state);
  assert.deepEqual(batch.mesh.geometry.attributes.position.array, single.mesh.geometry.attributes.position.array);
  assert.equal(batch.measure().intersections, 0);
});

test('a hinge relaxes to the requested fraction of its signed angle while keeping edge lengths', () => {
  for (const sign of [-1, 1]) {
    const points = [-.1, 0, 0, .1, 0, 0, 0, .1, 0, 0, 0, sign * .1];
    const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));
    g.setIndex([0, 1, 2, 1, 0, 3]);
    const sim = createClothSim(new Mesh(g), {
      pins: [0, 1, 2], gravity: [0, 0, 0], bendCompliance: 0, creaseMemory: .5,
    });
    sim.settle(20);
    const p = new Vector3().fromBufferAttribute(g.attributes.position, 3);
    assert.ok(Math.abs(Math.atan2(p.z, -p.y) - sign * Math.PI / 4) < 1e-6);
    assert.ok(sim.measure().maxStretch < 1e-6);
  }
});

test('one-sided contact separates overlapping panels without displacing the pinned layer', () => {
  const panel = [0, 0, 0, .1, 0, 0, .1, .1, 0];
  const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([...panel, ...panel], 3));
  g.setIndex([0, 1, 2, 3, 4, 5]);
  const pins = [0, 1, 2];
  const layers = pins.map(inner => ({ inner, outer: inner + 3, normal: [0, 0, 1], gap: .008 }));
  const sim = createClothSim(new Mesh(g), { pins, layers, gravity: [0, 0, 0] });
  sim.step();
  for (const { inner, outer, gap } of layers) {
    assert.equal(g.attributes.position.getZ(inner), 0);
    assert.ok(Math.abs(g.attributes.position.getZ(outer) - gap) < 1e-7);
  }
  assert.ok(sim.measure().maxStretch < 1e-6);
});

test('collider snapshots sample the current skinned pose and remain usable after a pose change', () => {
  const figure = assembleHuman(syntheticHuman(), { pose: { joints: { shoulder_l: { raise: 90 } } } });
  const point = figure.bones.lowerarm_l.getWorldPosition(new Vector3()), normal = new Vector3();
  const [armUp] = extractClothColliders(figure);
  figure.setPose({});
  const [armDown] = extractClothColliders(figure);
  assert.ok(armUp.contact(point, normal) < 0);
  assert.ok(armDown.contact(point, normal) > .1);
  figure.dispose();
});

test('face checks find a capsule between vertices and reject invalid constraints', () => {
  const mesh = new Mesh(new PlaneGeometry(1, 1));
  const colliders = extractClothColliders(null, { capsules: [{ a: [.26, .15, -.1], b: [.26, .15, .1], radius: .01 }] });
  const result = createClothSim(mesh, { colliders }).measure();
  assert.equal(result.penetrations, 0);
  assert.equal(result.byType.capsule, 1);
  for (const config of [{ gravity: [0, Infinity, 0] }, { pins: [4] }, { dt: 0 }, { iterations: .5 }]) {
    assert.throws(() => createClothSim(mesh, config), RangeError);
  }
  mesh.geometry.setIndex([0, 1, 2, 0, 1, 3]);
  assert.throws(() => createClothSim(mesh), /winding/);
  mesh.geometry.setIndex([0, 1, 1]);
  assert.throws(() => createClothSim(mesh), /Degenerate/);
});

const both = (key, value) => ({ [key + '_l']: value, [key + '_r']: value });
const standing = { surfaceY: 0, joints: both('shoulder', { abduct: 13 }) };
const overhead = { surfaceY: 0, joints: { shoulder_l: { raise: 170, abduct: -8 }, shoulder_r: { abduct: 13 } } };
const seated = { surfaceY: .45, seat: true, joints: {
  ...standing.joints, ...both('hip', { raise: 100, abduct: 8 }), ...both('knee', { flex: 110 }), spine: { lean: 10 },
} };
const find = (meshes, name) => meshes.find(m => m.material.name === name);
const clothes = meshes => ['Garment_top', 'Garment_bottom'].map(name => find(meshes, name));

test('studio panel positions and normals are independent of pose history and LOD', () => {
  const base = syntheticHuman(), wardrobe = ['basic_top', 'trousers'];
  const studio = assembleHuman(base, { level: 'preview', wardrobe });
  // Each level folds when it is shown.
  const snapshot = () => studio.lod.flatMap((meshes, level) => {
    studio.setLOD(level);
    return clothes(meshes).map(m => {
      const { position, normal } = m.geometry.attributes;
      return [position.array.slice(), normal.array.slice()];
    });
  });
  const rest = snapshot();
  studio.setPose(seated);
  const bent = snapshot();
  for (let i = 0; i < bent.length; i++) assert.notDeepEqual(bent[i][0], rest[i][0]);
  studio.setLOD(1);
  studio.setPose(overhead);
  studio.setPose(seated);
  assert.deepEqual(snapshot(), bent);
  studio.setPose({});
  assert.deepEqual(snapshot(), rest);
  studio.dispose();
});

test('simple fabric bypasses studio settling', () => {
  const base = syntheticHuman(), wardrobe = ['basic_top', 'trousers'];
  const recipe = { wardrobe, pose: seated };
  const low = assembleHuman(base, { ...recipe, level: 'crowd' });
  const studio = assembleHuman(base, { ...recipe, level: { name: 'preview', cloth: 'plain' } });
  const positions = h => h.lod.flatMap(clothes).map(mesh => mesh.geometry.attributes.position.array);
  assert.deepEqual(positions(studio), positions(low));
  low.dispose();
  studio.dispose();
});

// Trousers hang from the seat of someone who stands. Clothes that settle once would
// take that shape down into a chair.
test('trousers that move with the joints alone end on the seat', () => {
  const base = syntheticHuman(), alone = { name: 'live', motion: 'joints' }, p = new Vector3();
  const sunk = figure => {
    const { z } = figure.bones.thigh_l.getWorldPosition(new Vector3()), mesh = find(figure.lod[0], 'Garment_bottom');
    let low = Infinity;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) if (mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).z < z + .15) low = Math.min(low, p.y);
    return seated.surfaceY - low;
  };
  for (const bottom of ['trousers', 'basic_shorts']) {
    const wardrobe = ['basic_top', bottom], still = assembleHuman(base, { wardrobe, level: alone }), live = assembleHuman(base, { wardrobe, level: 'live' });
    const ends = (figure, when) => assert.ok(sunk(figure) < 1e-4, bottom + ' ' + when + ' ' + (1000 * sunk(figure)).toFixed(1) + ' mm below the seat');
    still.setPose(seated);
    ends(still, 'built so');
    live.setPose(seated);
    const { array } = find(live.lod[0], 'Garment_bottom').geometry.attributes.position, before = array.slice();
    live.setLevel(alone);
    ends(live, 'switched while seated');
    live.setPose({});
    live.setPose(seated);
    ends(live, 'seated after the switch');
    live.setLevel();
    ends(live, 'switched back');
    const back = find(live.lod[0], 'Garment_bottom').geometry.attributes.position.array;
    assert.ok(back.every((v, k) => Math.abs(v - before[k]) < 1e-6), bottom + ' came back in another shape');
    still.dispose();
    live.dispose();
  }
});

// Compare the fully skinned panels in the same pose. The two cuts share
// indices, so a change of winding or a new kink can be measured directly.
function checkPanel(mesh, reference, checkDrop) {
  const { position } = mesh.geometry.attributes, ids = mesh.geometry.index.array;
  const points = model => Array.from({ length: position.count }, (_, i) => model.getVertexPosition(i, new Vector3()));
  const before = points(reference), after = points(mesh), moved = new Map();
  for (let i = 0; i < position.count; i++) {
    const d = before[i].distanceTo(after[i]);
    assert.ok(d <= .00601, 'panel exceeded its allowance');
    if (d > 1e-6) moved.set(i, new Set());
  }
  assert.ok(moved.size > 50);
  if (checkDrop) {
    const drop = [...moved.keys()].reduce((sum, i) => sum + before[i].y - after[i].y, 0);
    assert.ok(drop / moved.size > .0005, 'loose fabric did not settle under gravity');
  }
  const a = new Triangle(), b = new Triangle(), p = new Vector3(), q = new Vector3();
  for (let k = 0; k < ids.length; k += 3) {
    const u = ids[k], v = ids[k + 1], w = ids[k + 2];
    if (!moved.has(u) && !moved.has(v) && !moved.has(w)) continue;
    a.setFromPointsAndIndices(before, u, v, w);
    b.setFromPointsAndIndices(after, u, v, w);
    assert.ok(a.getNormal(p).dot(b.getNormal(q)) > 0, 'panel folded through itself');
    moved.get(u)?.add(v).add(w);
    moved.get(v)?.add(w).add(u);
    moved.get(w)?.add(u).add(v);
  }
  function bending(vertices) {
    let energy = 0;
    for (const [i, neighbours] of moved) {
      p.setScalar(0);
      for (const j of neighbours) p.add(vertices[j]);
      energy += p.divideScalar(neighbours.size).distanceToSquared(vertices[i]);
    }
    return energy;
  }
  assert.ok(bending(after) < bending(before), 'panel kinks increased');
  return (_, face) => face.some(i => moved.has(i));
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' studio shirt and legs settle clear of visible skin, trim and adjacent layers', async () => {
    const base = await loadHuman(join(folder, file)), wardrobe = ['long_sleeve', 'trousers', 'shoes'];
    const standard = assembleHuman(base, { level: 'live', wardrobe });
    const studio = assembleHuman(base, { level: 'preview', wardrobe });
    for (const pose of [standing, seated, overhead]) {
      studio.setPose(pose);
      standard.setPose(pose);
      for (const [level, meshes] of studio.lod.entries()) {
        studio.setLOD(level);
        standard.setLOD(level);
        const [top, legs] = clothes(meshes), skin = find(meshes, 'Human_skin'), shoes = find(meshes, 'Garment_feet');
        const bare = firstCrossing([skin], [top, legs]);
        if (bare) assert.fail('skin crosses ' + bare.meshB.material.name + ' at ' + bare.point.toArray() + ' LOD' + level);
        // Exclude the deliberately shared waistband edge from the layer test.
        for (const [i, mesh] of [top, legs].entries()) {
          const panel = checkPanel(mesh, clothes(standard.lod[level])[i], level === 0 && pose === standing);
          const hit = firstCrossing([mesh], [mesh, i ? top : legs, shoes], { includeA: panel });
          if (hit) assert.fail(mesh.material.name + ' crosses ' + hit.meshB.material.name + ' at ' + hit.point.toArray());
        }
      }
    }
    studio.dispose();
    standard.dispose();
  });
}
