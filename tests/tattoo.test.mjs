import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Ray, Texture, Triangle, Vector3 } from 'three';
import { assembleHuman, contract, definePlugin, hideCovered } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { tattoo } from 'parametric-human/examples/tattoo';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const skin = level => level.find(m => m.material.name === contract.asset.materials.skin);
const ink = level => level.filter(m => m.material.name === 'Tattoo');

test('tattoos are opt-in, independently coloured and owned by one figure', () => {
  const source = syntheticHuman(), plain = assembleHuman(source);
  const patches = plain.lod.map(level => skin(level).geometry.attributes.position.array.slice());
  const human = assembleHuman(source, { skinHex: '#aa8765' }, {
    plugins: [tattoo(), tattoo({ side: 'right', color: '#901812' })],
  });
  const owned = new Set();
  for (const [lod, level] of human.lod.entries()) {
    assert.equal(ink(plain.lod[lod]).length, 0);
    assert.equal(skin(level).material.color.getHexString(), human.skinHex.slice(1));
    assert.deepEqual(skin(level).geometry.attributes.position.array, patches[lod]);
    const tattoos = ink(level);
    assert.equal(tattoos.length, 2);
    assert.equal(tattoos.find(m => m.parent === human.bones.lowerarm_r).material.color.getHexString(), '901812');
    human.setLOD(lod);
    for (const m of tattoos) {
      assert.ok(m.visible && !m.userData.contact);
      owned.add(m.geometry).add(m.material);
    }
    assert.ok(ink(human.lod[1 - lod]).every(m => !m.visible));
  }
  for (const resource of owned) resource.addEventListener('dispose', () => assert.ok(owned.delete(resource)));
  human.dispose();
  human.dispose();
  assert.equal(owned.size, 0);
  plain.dispose();
});

test('invalid tattoo settings fail before assembly', () => {
  assert.throws(() => tattoo({ side: 'either' }), /side/);
  assert.throws(() => tattoo({ color: '#ccc' }), /color/);
  assert.throws(() => tattoo({ map: 'ink.png' }), /texture/);
});

test('a caller-owned pigment map stays registered across poses and LODs', () => {
  const map = new Texture();
  let released = false;
  map.addEventListener('dispose', () => { released = true; });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [tattoo({ map })] });
  for (const [level, meshes] of human.lod.entries()) {
    human.setLOD(level);
    const [mesh] = ink(meshes), { uv, position } = mesh.geometry.attributes;
    assert.equal(mesh.material.map, map);
    assert.equal(uv.count, position.count);
    assert.ok(uv.array.every(v => v >= 0 && v <= 1));
    const before = uv.array.slice();
    human.setPose({ joints: { elbow_l: { flex: 85 - 30 * level } } });
    assert.deepEqual(mesh.geometry.attributes.uv.array, before);
  }
  human.dispose();
  assert.equal(released, false);
  map.dispose();
});

test('a later sleeve can remove the whole tattoo patch from both levels', () => {
  const sleeve = definePlugin({
    id: 'sleeve',
    install({ figure }) {
      const joint = figure.skeleton.bones.indexOf(figure.bones.lowerarm_l);
      const restore = figure.lod.map(level => {
        const body = skin(level), { skinIndex } = body.geometry.attributes;
        return hideCovered(body, i => skinIndex.getX(i) === joint);
      });
      return { dispose() { for (const undo of restore) undo(); } };
    },
  });
  const human = assembleHuman(syntheticHuman(), { level: 'preview' }, { plugins: [tattoo(), sleeve] });
  for (const level of [0, 1]) {
    human.setLOD(level);
    assert.ok(ink(human.lod[level]).every(m => !m.visible));
  }
  human.dispose();
});

// Cast inwards from the middle of every ink triangle. Checking only corners
// misses strokes that bridge two faces and cut into the arm between them.
function checkSurface(human, level, suffix) {
  const [mesh] = ink(level), bounds = new Box3().setFromObject(mesh).expandByScalar(.001);
  const faces = [], ray = new Ray(), hit = new Vector3(), triangle = new Triangle();
  eachFace(skin(level), (points, box) => {
    if (box.intersectsBox(bounds)) faces.push({ points, box });
  });
  const elbow = human.bones['lowerarm_' + suffix].getWorldPosition(new Vector3());
  const wrist = human.bones['hand_' + suffix].getWorldPosition(new Vector3());
  const axis = wrist.clone().sub(elbow), delta = new Vector3();
  let start = 1, end = 0, area = 0;
  eachFace(mesh, points => {
    triangle.set(...points);
    area += triangle.getArea();
    triangle.getMidpoint(ray.origin);
    triangle.getNormal(ray.direction).negate();
    const t = delta.subVectors(ray.origin, elbow).dot(axis) / axis.lengthSq();
    start = Math.min(start, t);
    end = Math.max(end, t);
    const close = faces.some(({ points, box }) =>
      box.distanceToPoint(ray.origin) < .00025 && ray.intersectTriangle(...points, true, hit)
      && hit.distanceTo(ray.origin) < .00025);
    assert.ok(close, mesh.name + ' detached at ' + ray.origin.toArray());
  });
  assert.ok(start > .1 && start < .3 && end > .7 && end < .9, 'ink should span the middle of this forearm');
  return area / axis.lengthSq();
}

function checkPoses(source, recipe, side) {
  const human = assembleHuman(source, recipe, { plugins: [tattoo({ side })] });
  const suffix = side === 'right' ? 'r' : 'l';
  for (const pose of [{}, {
    root: { x: .3, yaw: 40, roll: -12 }, joints: {
      ['shoulder_' + suffix]: { raise: 25, abduct: 19, twist: -38 },
      ['elbow_' + suffix]: { flex: 107 }, ['wrist_' + suffix]: { flex: -30, twist: 55 },
    },
  }]) {
    human.setLOD(1);
    human.setPose(pose);
    const [high, low] = human.lod.map(level => checkSurface(human, level, suffix));
    assert.ok(high > .01 && high < .04, 'expected a complete sprig');
    assert.ok(Math.abs(low / high - 1) < .1, 'ink coverage changed across LODs');
  }
  human.dispose();
}

test('ink stays against the moving forearm on both LODs', () => {
  // The fixture uses rigid capsules. Blend in the hand so a rigid stamp
  // attached to the forearm alone would slide off when the wrist turns.
  const source = syntheticHuman();
  source.scene.traverse(mesh => {
    if (mesh.material?.name !== contract.asset.materials.skin) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    const joint = name => mesh.skeleton.bones.findIndex(b => b.name === name);
    const forearm = joint('lowerarm_r'), hand = joint('hand_r');
    for (let i = 0; i < skinIndex.count; i++) if (skinIndex.getX(i) === forearm) {
      skinIndex.setY(i, hand);
      skinWeight.setXY(i, .9, .1);
    }
  });
  checkPoses(source, { level: 'preview', morphs: { height_delta: 1 }, pose: { root: { yaw: 40 } } }, 'right');
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' tattoos follow the fitted skin through elbow and wrist movement', async () => {
    const source = await loadHuman(join(folder, file));
    checkPoses(source, { level: 'preview', wardrobe: ['basic_top', 'trousers'], accessories: ['watch'] }, 'left');
    checkPoses(source, { build: 'muscular', stature: 'tall', age: 'older_adult' }, 'right');
    if (process.env.HUMAN_SWEEP) for (const build of Object.keys(contract.presets.build)) {
      for (const side of ['left', 'right']) checkPoses(source, { build, stature: 'short' }, side);
    }
  });
}
