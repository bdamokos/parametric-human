// The turn of a forearm, the muscles that tense and the flesh on a seat follow
// the pose and the load without a jump. See continuity.test.mjs.
import { join } from 'node:path';
import test from 'node:test';
import { Bone, Matrix3, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import {
  createMuscleTissue, distributeForearmTwist, forearmTwistProfile, measureForearmTwist, sampleMuscleTension, sampleSeatedCompression,
} from 'parametric-human/solvers/muscle-tissue';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers/sit-to-stand';
import { smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// From one value to another in a second.
const wave = (t, from = 0, to = 1) => from + (to - from) * (.5 - .5 * Math.cos(Math.PI * t));
const both = joints => Object.fromEntries(Object.entries(joints).flatMap(([name, angles]) => [[name + '_l', angles], [name + '_r', angles]]));
const second = { to: 1, step: 1 / 30 };

// What an arm does in a day. Each goes through the pose in which nothing is turned or bent.
const arms = {
  'a palm that turns': t => ({ elbow: { flex: 80 }, wrist: { twist: wave(t, -85, 85) } }),
  'a hand that bends': t => ({ elbow: { flex: 80 }, wrist: { flex: wave(t, -60, 60) } }),
  'a hand that waves': t => ({ elbow: { flex: 100 }, wrist: { twist: 40, abduct: wave(t, -20, 30) } }),
  'an elbow that bends': t => ({ elbow: { flex: wave(t, 0, 145) }, wrist: { twist: 30 } }),
  'an arm that goes up': t => ({ shoulder: { raise: wave(t, 0, 170), abduct: 10 }, elbow: { flex: 40 }, wrist: { twist: -30, flex: 20 } }),
};

test('the turn of a forearm grows without a jump, along it and with the hand', () => {
  for (const angle of [-1.5, .4, 1.5]) smooth('along it', t => forearmTwistProfile(t, angle), { from: -.1, to: 1.1, fastest: 3 });
  smooth('with the hand', t => forearmTwistProfile(.6, wave(t, -1.5, 1.5)), second);
  const human = assembleHuman(syntheticHuman());
  for (const [name, joints] of Object.entries(arms)) smooth(name, t => {
    human.setPose({ joints: both(joints(t)) });
    return Object.fromEntries(['left', 'right'].flatMap(side => {
      const { total, elbow, wrist, bend, bendAxis, forearmAxis, handAxis, helperTwists } = measureForearmTwist(human.skeleton, side);
      // An unbent wrist has no axis to bend about.
      return Object.entries({ total, elbow, wrist, bend: bendAxis.multiplyScalar(bend), forearmAxis, handAxis, helpers: Object.values(helperTwists) }).map(([key, value]) => [side + ' ' + key, value]);
    }));
  }, { ...second, fastest: 12 });
  human.dispose();
});

test('bones that carry the twist of a forearm turn without a jump', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), { skeleton, bones } = human;
  const twists = [1, 2].map(k => {
    const bone = new Bone();
    bone.name = `lowerarm_twist_0${k}_l`;
    bone.position.copy(bones.hand_l.position).multiplyScalar(k / 3);
    bones.lowerarm_l.add(bone);
    return bone;
  });
  human.root.updateMatrixWorld(true);
  skeleton.boneInverses.push(...twists.map(bone => bone.matrixWorld.clone().invert()));
  // Only the driver knows these bones, a pose goes by those of a base.
  const pose = joints => {
    skeleton.bones.length -= twists.length;
    human.setPose({ joints: both(joints) });
    skeleton.bones.push(...twists);
  };
  skeleton.bones.push(...twists);
  for (const [name, joints] of Object.entries(arms)) smooth(name, t => {
    pose(joints(t));
    distributeForearmTwist(skeleton, { sides: ['left'] });
    return Object.fromEntries(twists.map(bone => [bone.name, [0, 1, 2].flatMap(axis => new Vector3().setFromMatrixColumn(bone.matrixWorld, axis).toArray())]));
  }, { ...second, fastest: 12 });
  human.dispose();
});

test('muscles tense and let go without a jump, with the pose and with the load', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' });
  const legs = { hip: { raise: 90 }, knee: { flex: 90 } };
  const ways = {
    ...Object.fromEntries(Object.entries(arms).map(([name, joints]) => [name, [t => ({ joints: both(joints(t)) }), () => ({ load: .8, push: .3 })]])),
    'a head that turns': [t => ({ joints: { head: { yaw: wave(t, -70, 70) } } }), () => ({})],
    'a head that nods': [t => ({ joints: { head: { pitch: wave(t, -40, 40) } } }), () => ({ load: .5 })],
    'a squat': [t => ({ joints: both({ hip: { raise: wave(t, 0, 110) }, knee: { flex: wave(t, 0, 130) } }) }), () => ({ load: .6 })],
    'someone who sits down': [t => ({ joints: both({ hip: { raise: wave(t, 0, 90) }, knee: { flex: wave(t, 0, 90) } }) }), () => ({ load: .6, seated: true })],
    'a foot that points': [t => ({ joints: both({ ankle: { flex: wave(t, -40, 20) } }) }), () => ({})],
    'a heel that lifts': [t => ({ joints: both({ ankle: { flex: wave(t, -10, 35) } }) }), () => ({})],
    'feet that go out before a squat': [t => ({ joints: both({ hip: { raise: 90 }, knee: { flex: wave(t, 120, 60) } }) }), () => ({})],
    'someone who lies down': [t => ({ pitch: wave(t, 0, -90), joints: both({ hip: { raise: 60 }, knee: { flex: 70 } }) }), () => ({ load: .5 })],
    'a load': [() => ({ joints: both({ ...legs, elbow: { flex: 70 }, shoulder: { raise: 60 } }) }), t => ({ load: wave(t) })],
    'a grip, a push and a heel': [() => ({ joints: both({ elbow: { flex: 40 } }) }), t => ({ grip: { left: wave(t), right: wave(t, 1, 0) }, push: wave(t), heelRaise: wave(t), carry: wave(t, 1, 0) })],
    'a build': [() => ({ joints: both({ elbow: { flex: 90 } }) }), t => ({ load: 1, athleticism: wave(t), bodyFat: wave(t, 1, 0) })],
  };
  for (const [name, [pose, options]] of Object.entries(ways)) smooth(name, t => {
    human.setPose(pose(t));
    const { scale, left, right } = sampleMuscleTension(human.skeleton, options(t));
    return { scale, ...Object.fromEntries(Object.entries({ left, right }).flatMap(([side, groups]) => Object.entries(groups).map(([group, value]) => [side + ' ' + group, value]))) };
  }, second);
  human.dispose();
});

test('flesh on a seat gives way without a jump, with the pressure and with the build', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' });
  for (const [name, options] of Object.entries({
    'more pressure': t => ({ pressure: 60 * t }), 'more fat': t => ({ bodyFat: t }), 'more muscle': t => ({ muscleTone: t }),
    'more of it': t => ({ strength: t }), 'a depth': t => ({ depth: .05 * t }), 'a spread': t => ({ lateralSpread: t }),
  })) smooth(name, t => {
    const { depth, hipIndentationMm, thighIndentationMm, spreadRatio, contactBand, maxLateralSpread } = sampleSeatedCompression(human.skeleton, options(t));
    return { depth: 1000 * depth, hipIndentationMm, thighIndentationMm, spreadRatio, contactBand: 1000 * contactBand, maxLateralSpread: 1000 * maxLateralSpread };
  }, { ...second, jump: 1e-3 });
  human.dispose();
});

// What the eye sees: where the skin is, and how the light falls on it.
for (const family of ['female', 'male']) test('the skin of a ' + family + ' follows its arms, muscles and seat without a jump', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async t => {
  const human = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb')), { level: 'live', wardrobe: ['basic_top', 'basic_shorts'] }), tissue = createMuscleTissue(human);
  t.after(() => { tissue.dispose(); human.dispose(); });
  const { bones } = human.skeleton, [body, shorts] = ['Human_skin', 'Garment_bottom'].map(name => human.lod[0].find(mesh => mesh.material.name === name));
  // Some points of a mesh that go with the bones whose names match.
  const some = (mesh, names, count) => {
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes, found = [];
    for (let i = 0; i < position.count; i++) if (names.test(bones[skinIndex.getX(i)].name) && skinWeight.getX(i) > .3) found.push([mesh, i]);
    return found.filter((_, k) => k % Math.ceil(found.length / count) === 0);
  };
  const point = new Vector3(), light = new Vector3(), turn = new Matrix3(), part = new Vector3();
  const show = (points, pose, state) => t => {
    tissue.clear();
    // A pose to take, or it has been taken.
    const asked = pose(t);
    if (asked) human.setPose(asked);
    tissue.apply(state(t));
    human.root.updateMatrixWorld(true);
    return Object.fromEntries(points.flatMap(([mesh, i]) => {
      const { normal, skinIndex, skinWeight } = mesh.geometry.attributes, name = mesh.material.name + ' ' + i;
      light.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const b = skinIndex.getComponent(i, k);
        light.addScaledVector(part.fromBufferAttribute(normal, i).transformDirection(mesh.bindMatrix).applyMatrix3(turn.setFromMatrix4(bones[b].matrixWorld.clone().multiply(mesh.skeleton.boneInverses[b]))), skinWeight.getComponent(i, k));
      }
      return [[name, mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).toArray()], [name + ' light', light.normalize().multiplyScalar(.1).toArray()]];
    }));
  };
  // Half a millimetre, or a third of a degree of light, is not seen on a moving arm.
  const skin = { to: 1, step: 1 / 15, fastest: 6, jump: 5e-4 };
  const arm = some(body, /^(lowerarm|hand)_.*l$/, 150);
  for (const [name, joints] of Object.entries(arms)) smooth(name, show(arm, t => ({ joints: Object.fromEntries(Object.entries(joints(t)).map(([joint, angles]) => [joint + '_l', angles])) }), () => ({ forearmTwist: true })), skin);
  // An arm that hangs is always turned a little. As modelled it is not, so here the hand sets out from nothing.
  const { hand_l: hand } = human.bones, bent = new Quaternion();
  human.skeleton.pose();
  const straight = hand.quaternion.clone(), axis = new Vector3();
  for (const way of ['x', 'y', 'z']) smooth('a hand that sets out about ' + way, show(arm, t => {
    human.skeleton.pose();
    axis.set(0, 0, 0)[way] = 1;
    hand.quaternion.copy(straight).multiply(bent.setFromAxisAngle(axis, wave(t, -.1, .1)));
    human.root.updateMatrixWorld(true);
  }, () => ({ forearmTwist: true })), skin);
  const all = some(body, /arm_|clavicle|scapula|neck|thigh|calf/, 200);
  smooth('a load', show(all, () => ({ joints: both({ shoulder: { raise: 60 }, elbow: { flex: 80 }, knee: { flex: 30 }, hip: { raise: 20 } }) }), t => ({ forearmTwist: false, muscleTension: { load: wave(t), grip: wave(t), heelRaise: wave(t) } })), skin);
  smooth('a curl', show(all, t => ({ joints: both({ elbow: { flex: wave(t, 0, 130) }, shoulder: { raise: wave(t, 0, 100) } }) }), () => ({ muscleTension: { load: .8 } })), skin);
  const seated = [...some(body, /pelvis|thigh/, 120), ...some(shorts, /./, 120)], sits = { seat: true, surfaceY: .45, joints: both({ hip: { raise: 90 }, knee: { flex: 90 } }) };
  smooth('a seat that presses in', show(seated, () => sits, t => ({ forearmTwist: false, seat: { surfaceY: wave(t, .43, .47) } })), skin);
  const chair = planSitToStand({ skeleton: human.skeleton, direction: 'sit' });
  // A cushion comes up round the thighs before they lie on it.
  for (const [seat, soft] of [['a chair', 0], ['a cushion', .05]]) smooth('someone who sits down on ' + seat, show(seated, t => { human.setPose({}); evaluateSitToStandPose(human.skeleton, chair, t); }, () => ({ forearmTwist: false, seat: { surfaceY: chair.seat.y + soft } })), { ...skin, to: chair.duration });
});
