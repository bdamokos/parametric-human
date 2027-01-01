import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three';
import {
  assembleHuman, bindGarment, contract, createFamilyRegistry, createHelperDriver, definePlugin, families,
  fittedPositions, hideCovered, restingHeight, transferSkin,
} from 'parametric-human';
import { solveHandChain, solveWholeBodyReach, planFootsteps, evaluateLocomotionPose } from 'parametric-human/solvers';
import { sight } from './support/sight.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = bone => bone.getWorldPosition(new Vector3());
const turnOf = bone => bone.getWorldQuaternion(new Quaternion());
const close = (a, b, tolerance = 1e-6, label) => assert.ok(Math.abs(a - b) <= tolerance, (label ?? '') + ' ' + a + ' is not ' + b);
const degrees = 180 / Math.PI;
const base = syntheticHuman();
const pupil = (human, s) => new Vector3(0, 1, 0).applyQuaternion(turnOf(human.bones['eye_' + s]));
const misses = (human, s, target) => sight(human, s).angleTo(target.clone().sub(at(human.bones['eye_' + s]))) * degrees;

function lowest(human) {
  const p = new Vector3();
  let low = Infinity;
  for (const mesh of human.lod[0]) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    low = Math.min(low, mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y);
  }
  return low;
}

test('figures are independent and leave the template untouched', () => {
  const before = base.scene.getObjectByName('LOD0_body').morphTargetInfluences.slice();
  const a = assembleHuman(base, { level: { name: 'live', body: 'full' }, morphs: { weight: -1, smile: .5 }, heightScale: .9 });
  const b = assembleHuman(base, { level: { name: 'live', body: 'full' }, morphs: { height_delta: 1 } });
  assert.notEqual(a.skeleton, b.skeleton);
  // Each figure weighs its own upper arms. Points and shapes, which are most of the skin, stay those of the template.
  const [one, other] = [a, b].map(({ lod: [[{ geometry }]] }) => geometry);
  assert.equal(one.attributes.position, other.attributes.position);
  assert.equal(one.index, other.index);
  one.morphAttributes.position.forEach((shape, i) => assert.equal(shape, other.morphAttributes.position[i]));
  close(b.nativeHeight, 1.805);
  close(a.state.height, 1.745 * .9);
  a.setPose({ morphs: { blink: 1 }, joints: { elbow_l: { flex: 90 } } });
  assert.equal(b.lod[0][0].morphTargetInfluences[b.lod[0][0].morphTargetDictionary.blink], 0);
  a.dispose();
  a.dispose();
  b.setPose({});
  assert.deepEqual(base.scene.getObjectByName('LOD0_body').morphTargetInfluences, before);
});

test('rebinding moves joints with the identity and leaves the rest shape still', () => {
  const human = assembleHuman(base, { morphs: { height_delta: 1 } });
  const { skeleton } = human, fitted = fittedPositions(human.lod[0][0]), p = new Vector3();
  close(new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(human.bones.head)].clone().invert()).y, 1.62);
  // In the bind pose, skinning must not add to the identity morph.
  human.lod[0][0].bindMatrixInverse.identity();
  for (const bone of skeleton.bones) bone.matrixWorld.copy(skeleton.boneInverses[skeleton.bones.indexOf(bone)]).invert();
  for (let i = 0; i < fitted.length / 3; i += 37) {
    human.lod[0][0].getVertexPosition(i, p);
    close(p.distanceTo(new Vector3().fromArray(fitted, 3 * i)), 0, 1e-6);
  }
});

test('posing rotates joints and never stretches them', () => {
  const human = assembleHuman(base);
  const rest = Object.fromEntries(Object.entries(human.bones).map(([name, bone]) => [name, bone.position.clone()]));
  human.setPose({ root: { x: 1, yaw: 2, pitch: 12 }, gaze: [3, 1, 4], joints: { spine: { lean: 20, twist: 30, side: -10 },
    shoulder_l: { raise: 150, abduct: 20 }, hip_r: { raise: 95, abduct: 12 }, knee_r: { flex: 100 }, wrist_l: { flex: 30 } } });
  // Helpers carry flesh, not bone. Those of a finger slide a little even at rest, those of an elbow as the fold closes,
  // and that of a wrist goes out on the curve of its bend.
  const slides = name => /_01_(half|pad)_/.test(name) ? .003 : /_fold_/.test(name) ? .12 : /^lowerarm_half/.test(name) ? .04 : /^hand_half_/.test(name) ? .008 : 0;
  for (const [name, bone] of Object.entries(human.bones)) assert.ok(bone.position.distanceTo(rest[name]) <= slides(name), name);
});

test('explicit zero controls hang the limbs and a flexed knee keeps the shin vertical on a chair', () => {
  const human = assembleHuman(base, { pose: { joints: { shoulder_l: { abduct: 0 } } } });
  for (const [a, b] of [['upperarm_l', 'lowerarm_l'], ['thigh_r', 'calf_r'], ['calf_r', 'foot_r']]) {
    close(at(human.bones[b]).sub(at(human.bones[a])).normalize().y, -1, 1e-6, a);
  }
  human.setPose({ joints: { hip_l: { raise: 90 }, knee_l: { flex: 90 } } });
  close(at(human.bones.calf_l).sub(at(human.bones.thigh_l)).normalize().z, 1);
  close(at(human.bones.foot_l).sub(at(human.bones.calf_l)).normalize().y, -1);
});

test('helpers take half of the swing, also after another system poses the limb', () => {
  const human = assembleHuman(base), { thigh_l, thigh_half_l } = human.bones;
  const axis = bone => new Vector3(0, 1, 0).applyQuaternion(turnOf(bone));
  human.setPose({});
  const rest = axis(thigh_l), start = axis(thigh_half_l);
  human.setPose({ joints: { hip_l: { raise: 80 } } });
  close(rest.angleTo(axis(thigh_l)) * degrees, 80, 1e-4);
  const half = start.angleTo(axis(thigh_half_l)) * degrees;
  assert.ok(half > 30 && half < 50, 'helper turned ' + half);
  const expected = thigh_half_l.quaternion.clone();
  thigh_half_l.quaternion.identity();
  createHelperDriver(human)(); // Created on a posed figure, so it must find the bind pose itself.
  close(thigh_half_l.quaternion.angleTo(expected), 0, 1e-3);
});

test('a near gaze target is met by head and eyes together', () => {
  const human = assembleHuman(base);
  for (const point of [[0, 1.63, .5], [.7, 1.2, .8], [-2, 2.5, 3]]) {
    const target = new Vector3(...point);
    human.setPose({ root: { yaw: .3 }, gaze: point });
    for (const s of ['l', 'r']) close(misses(human, s, target), 0, .01, point + ' ' + s);
  }
});

// Pupils that point at the viewer themselves look slightly cross-eyed.
test('the pupils stand a little further apart than the lines of sight', () => {
  const human = assembleHuman(base), { kappa } = contract.pose, yaw = s => Math.atan2(pupil(human, s).x, pupil(human, s).z) * degrees;
  // Resting eyes look straight ahead, like explicit zeros.
  for (const pose of [{}, { eyes: { yaw: 0, pitch: 0 } }]) {
    human.setPose(pose);
    close(yaw('l'), kappa, 1e-3);
    close(yaw('r'), -kappa, 1e-3);
  }
  human.setPose({ eyes: { yaw: 10, pitch: 0 } });
  close(yaw('l'), 10 + kappa, 1e-3);
  close(yaw('r'), 10 - kappa, 1e-3);
  close(human.state.gaze.r.yaw, 10);
  const eyes = at(human.bones.eye_l).lerp(at(human.bones.eye_r), .5);
  for (const distance of [.4, 1.2, 6]) {
    human.setPose({ gaze: [0, eyes.y, eyes.z + distance] });
    const converged = human.state.gaze.r.yaw;
    assert.ok(converged > 0);
    close(yaw('r'), converged - kappa, .01);
    close(yaw('l'), kappa - converged, .01);
  }
});

test('the head faces a level target instead of nodding up from the neck', () => {
  const human = assembleHuman(base);
  human.setPose({});
  const eyes = at(human.bones.eye_l).lerp(at(human.bones.eye_r), .5), before = turnOf(human.bones.head);
  human.setPose({ gaze: [eyes.x, eyes.y, eyes.z + .6] });
  close(before.angleTo(turnOf(human.bones.head)) * degrees, 0, .5);
});

test('a posed head is kept and only the eyes follow the gaze', () => {
  const human = assembleHuman(base), joints = { head: { yaw: 20, pitch: 5 } };
  human.setPose({ joints });
  const head = turnOf(human.bones.head), ahead = at(human.bones.eye_l).add(new Vector3(1, -.2, 2));
  human.setPose({ joints, gaze: ahead.toArray() });
  close(head.angleTo(turnOf(human.bones.head)), 0);
  close(misses(human, 'l', ahead), 0, .01);
});

test('gaze stays on target after the contact fit moves the figure', () => {
  const human = assembleHuman(base, { heightScale: .75 }), target = new Vector3(.2, 1, 1.2);
  human.setPose({ surfaceY: .3, gaze: target.toArray() });
  close(lowest(human), .3, 1e-5);
  close(misses(human, 'r', target), 0, .01);
});

test('eyes clamp to their range and reset on the next pose', () => {
  const human = assembleHuman(base);
  human.setPose({});
  const rest = human.bones.eye_l.quaternion.clone();
  human.setPose({ eyes: { yaw: 90, pitch: -90 } });
  assert.deepEqual([human.state.gaze.l.yaw, human.state.gaze.l.pitch, human.state.gaze.l.reached].map(v => typeof v === 'number' ? Math.round(v) : v), [35, -25, false]);
  assert.ok(pupil(human, 'l').x > .4 && pupil(human, 'l').y > .4);
  human.setPose({});
  assert.ok(human.bones.eye_l.quaternion.equals(rest));
  assert.throws(() => human.setPose({ gaze: [0, NaN, 1] }), TypeError);
});

test('a seated pose rests its seat skin on the surface and its feet on the floor', () => {
  const human = assembleHuman(base, {}, { fitSupports: true, floorY: 0 });
  const joints = { hip_l: { raise: 80 }, hip_r: { raise: 80 }, knee_l: { flex: 80 }, knee_r: { flex: 80 } };
  human.setPose({ seat: true, surfaceY: .47, joints });
  assert.ok(Math.abs(human.state.gap) < .003, 'heel gap ' + human.state.gap);
  close(lowest(human), 0, .003);
});

test('a raised heel comes down whatever mix of abduct and twist points the thigh ahead', () => {
  const human = assembleHuman(base, {}, { fitSupports: true, floorY: 0 });
  // At a right angle these two turn the thigh about the same axis, against each other.
  for (const turned of [0, 47, 80, 116]) {
    const hip = { raise: 88, abduct: turned + 4, twist: turned }, knee = { flex: 88 };
    human.setPose({ seat: true, surfaceY: .47, joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } });
    assert.ok(Math.abs(human.state.gap) < 1e-5, `abduct ${turned + 4}, twist ${turned}: ${1000 * human.state.gap} mm left`);
  }
});

test('contact is measured on LOD0 and the display level survives', () => {
  const human = assembleHuman(base);
  human.setLOD(1);
  human.setPose({ surfaceY: .1 });
  assert.ok(human.lod[1].every(mesh => mesh.visible) && human.lod[0].every(mesh => !mesh.visible));
  close(lowest(human), .1, 1e-5);
});

test('invalid recipes and frames throw', () => {
  for (const recipe of [{ family: 'male' }, { variant: 'other' }, { heightScale: 0 }, { morphs: { weight: 2 } },
    { morphs: { blink: -1 } }, { morphs: { nothing: 0 } }, { morphs: { weight: NaN } }, { skinHex: 'red' }]) {
    assert.throws(() => assembleHuman(base, recipe), undefined, JSON.stringify(recipe));
  }
  const human = assembleHuman(base);
  assert.throws(() => human.setPose({ morphs: { weight: .5 } }), RangeError);
});

test('a played expression goes on top of the one at rest, and none wipes it', () => {
  const human = assembleHuman(syntheticHuman(), { morphs: { smile: .2 } }), mesh = human.lod[0].find(m => 'smile' in (m.morphTargetDictionary ?? {}));
  for (const [morphs, expected] of [[{}, .2], [{ smile: 0 }, .2], [{ smile: .5 }, .6], [{ smile: 1 }, 1]]) {
    human.setPose({ morphs });
    assert.ok(Math.abs(mesh.morphTargetInfluences[mesh.morphTargetDictionary.smile] - expected) < 1e-9, JSON.stringify(morphs));
  }
  human.dispose();
});

test('a wink adds to a blink without passing closed', () => {
  const human = assembleHuman(base), [mesh] = human.lod[0];
  human.setPose({ morphs: { blink: .7, blink_l: 1 } });
  const value = name => mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]];
  close(value('blink') + value('blink_l'), 1);
});

test('plugins install, follow poses and clean up in order', () => {
  const events = [];
  const plugin = (id, extra) => definePlugin({ id, install: () => ({
    update: () => { events.push(id + ':update'); return { [id]: true }; },
    afterPose: () => events.push(id + ':after'),
    setLOD: level => events.push(id + ':lod' + level),
    dispose: () => events.push(id + ':dispose'),
  }), ...extra });
  const human = assembleHuman(base, {}, { plugins: [plugin('one'), plugin('two')] });
  assert.ok(human.state.one && human.state.two);
  human.dispose();
  assert.deepEqual(events, ['one:lod0', 'two:lod0', 'one:update', 'two:update', 'one:after', 'two:after', 'two:dispose', 'one:dispose']);
});

test('a plugin attaches rigid meshes that follow the head', () => {
  let freed = 0;
  const hat = definePlugin({ id: 'hat', install({ addMesh, own }) {
    const geometry = own(new BoxGeometry(.2, .1, .2).translate(0, 1.8, 0));
    geometry.addEventListener('dispose', () => freed++);
    addMesh(new Mesh(geometry, own(new MeshBasicMaterial())), { bone: 'head' });
  } });
  const human = assembleHuman(base, {}, { plugins: [hat] });
  const mesh = human.lod[0].at(-1), centre = () => mesh.localToWorld(new Vector3(0, 1.8, 0));
  human.setPose({});
  const gap = centre().distanceTo(at(human.bones.head));
  human.setPose({ joints: { spine: { lean: 40 } } });
  close(centre().distanceTo(at(human.bones.head)), gap);
  assert.ok(centre().z > .2);
  human.setLOD(1);
  assert.ok(mesh.visible);
  human.dispose();
  assert.equal(freed, 1);
});

test('rigid meshes follow the identity of their joint unless already fitted', () => {
  const place = (space, morphs) => {
    let mesh;
    const pin = definePlugin({ id: 'pin', install({ addMesh }) {
      mesh = addMesh(new Mesh(new BoxGeometry(.01, .01, .01).translate(0, 1.8, 0)), { bone: 'head', space });
    } });
    const human = assembleHuman(base, { morphs }, { plugins: [pin] });
    return human.bones.head.worldToLocal(mesh.localToWorld(new Vector3(0, 1.8, 0)));
  };
  const plain = place('template', {}), tall = { height_delta: 1 };
  close(plain.distanceTo(place('template', tall)), 0);
  close(plain.distanceTo(place('fitted', tall)), .06);
  assert.throws(() => place('world', {}), RangeError);
});

test('extra targets work only when a plugin claims them', () => {
  const source = syntheticHuman({ extraIdentity: ['ear_point'], extraExpression: ['ear_wiggle'] });
  const ears = definePlugin({ id: 'ears', targets: { identity: ['ear_point'], signed: ['ear_point'], expression: ['ear_wiggle'] } });
  assert.throws(() => assembleHuman(source, { morphs: { ear_point: 1 } }), RangeError);
  assembleHuman(source, { morphs: { ear_point: -1 } }, { plugins: [ears] }).setPose({ morphs: { ear_wiggle: 1 } });
  assert.throws(() => assembleHuman(base, {}, { plugins: [ears] }), RangeError);
  assert.throws(() => definePlugin({ id: 'x', targets: { expression: ['blink'] } }), RangeError);
});

test('garments follow the body through a deep bend', () => {
  const human = assembleHuman(base, { morphs: { weight: 1 } }), [body] = human.lod[0];
  const fitted = fittedPositions(body), { index, attributes } = body.geometry;
  // A sleeve 4 mm outside the skin, offset along the normals.
  const shell = fitted.map((v, i) => v + .004 * attributes.normal.array[i]);
  const garment = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(shell, 3)).setIndex(index);
  const mesh = bindGarment(human, transferSkin(garment, body), new MeshBasicMaterial(), { lod: 0 });
  human.setPose({ joints: { hip_l: { raise: 95 }, knee_l: { flex: 100 }, elbow_l: { flex: 90 } } });
  const p = new Vector3(), q = new Vector3();
  // Tubes of the stand-in overlap at the joints, so compare the shins.
  for (let i = 0; i < shell.length / 3; i++) {
    if (shell[3 * i + 1] < .15 || shell[3 * i + 1] > .4) continue;
    const d = mesh.getVertexPosition(i, p).distanceTo(body.getVertexPosition(i, q));
    assert.ok(d < .006, 'vertex ' + i + ' drifted ' + d);
  }
  const full = body.geometry.index.count, restore = hideCovered(body, i => attributes.position.getY(i) < 1);
  assert.ok(body.geometry.index.count < full);
  assert.equal(body.geometry.attributes.position, attributes.position);
  restore();
  assert.equal(body.geometry.index.count, full);
  assert.throws(() => transferSkin(new BoxGeometry().translate(5, 0, 0), body), RangeError);
});

test('families are open for extension and checked', () => {
  assert.deepEqual(families.ids(), ['female', 'male']);
  const own = createFamilyRegistry(contract.families).register('tall', { stage: 'adult', defaultVariant: 'a', identity: [], variants: { a: { nativeHeight: 2 } } });
  assert.equal(own.variant('tall').nativeHeight, 2);
  assert.ok(!families.has('tall'));
  assert.throws(() => own.register('other', { stage: 'unknown', defaultVariant: 'a', identity: [], variants: { a: { nativeHeight: 1.7 } } }), RangeError);
});

test('a flat object rests only on a surface that surrounds its middle', () => {
  const table = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, .7, 0));
  const square = (x, z) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * .1, z + b * .1]);
  close(restingHeight([table], square(0, 0)), .7);
  assert.throws(() => restingHeight([table], square(.55, 0)), /Unbalanced/);
});

test('the solvers drive an assembled figure', () => {
  const human = assembleHuman(base);
  const reach = human.bones.hand_l.getWorldPosition(new Vector3()).add(new Vector3(0, .25, .3));
  const result = solveHandChain(human.skeleton, 'left', { position: reach, palmNormal: new Vector3(0, -1, 0), fingerDir: new Vector3(0, 0, 1) });
  human.root.updateMatrixWorld(true);
  close(at(human.bones.hand_l).distanceTo(reach), 0, 1e-3);
  assert.ok(result.reached);
  human.setPose({ surfaceY: 0 });
  assert.ok(solveWholeBodyReach(human.skeleton, { right: { position: new Vector3(-.2, .8, .4) } }).balanced);
  human.setPose({ surfaceY: 0 });
  const plan = planFootsteps({ skeleton: human.skeleton, targetPos: new Vector3(0, 0, 2) });
  evaluateLocomotionPose(human.skeleton, plan, plan.duration / 2);
  for (const bone of human.skeleton.bones) assert.ok(Number.isFinite(bone.quaternion.lengthSq()), bone.name);
});

test('the pelvis tilts between legs and chest that keep their directions, and the soles stay flat', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const turn = name => human.bones[name].getWorldQuaternion(new Quaternion());
  const still = ['thigh_l', 'foot_r', 'spine_03', 'head'];
  human.setPose({});
  const rest = Object.fromEntries([...still, 'pelvis', 'spine_01'].map(name => [name, turn(name)]));
  human.setPose({ joints: { pelvis: { side: 6 } } });
  for (const name of still) assert.ok(turn(name).angleTo(rest[name]) < 1e-6, name);
  assert.ok(Math.abs(turn('pelvis').angleTo(rest.pelvis) - 6 * Math.PI / 180) < 1e-6);
  assert.ok(Math.abs(turn('spine_01').angleTo(rest.spine_01) - 4 * Math.PI / 180) < 1e-6);
  const y = name => human.bones[name].getWorldPosition(new Vector3()).y;
  assert.ok(y('thigh_l') < y('thigh_r') - .01); // towards the figure's left, like spine.side
  human.setPose({ joints: { hip_l: { abduct: 9 }, ankle_l: { invert: 9 } } });
  const flat = turn('foot_l');
  human.setPose({});
  assert.ok(turn('foot_l').angleTo(flat) < 1e-6);
});
