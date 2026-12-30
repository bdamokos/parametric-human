import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createGarmentMotion, evaluateLocomotionPose, groundSlope, planFootsteps } from 'parametric-human/solvers';
import { createMotionComposer } from 'parametric-human/solvers/composer';
import { sampleCorridor } from 'parametric-human/solvers/corridor';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman();
const at = bone => bone.getWorldPosition(new Vector3());
const turn = bone => bone.getWorldQuaternion(new Quaternion());

test('motion composition refuses floating locomotion before using a grounded stance seam', t => {
  const human = assembleHuman(base);
  t.after(() => human.dispose());
  const floating = planFootsteps({ skeleton: human.skeleton, targetPos: { y: .5, z: 2 }, gravity: 0 });
  for (const locomotion of [floating, { plan: floating }, [floating]]) {
    assert.throws(() => createMotionComposer(human, { locomotion }), /grounded footstep plan/);
  }
  const composer = createMotionComposer(human, { locomotion: () => ({ plan: floating }) });
  assert.throws(() => composer.pose(.25), /grounded footstep plan/);
});

test('arbitrates priorities with C2 activation and preserves rocker positions through a pelvic shift', () => {
  const human = assembleHuman(base);
  try {
    const { skeleton, bones } = human;
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 4 } });
    const corridor = sampleCorridor({
      self: { position: [0, 0, 0], velocity: [0, 0, 1], yaw: 0 }, clearance: { left: .2, right: .2 },
    });
    const tasks = [
      { channel: 'torso', goal: { pitch: .1 } },
      { channel: 'torso', priority: 2, start: 1, end: 3, fadeIn: .5, fadeOut: .5, goal: { pitch: -.12 } },
      { channel: 'lowerBody', goal: { lateral: .035 } },
    ];
    const motion = createMotionComposer(human, { locomotion: plan, tasks, corridor });
    assert.equal(motion.pose(2).torso.pitch, -.12);
    assert.equal(motion.pose(1).torso.pitch, .1);
    const epsilon = 1e-4;
    assert.ok(Math.abs(motion.pose(1 + epsilon).torso.pitch - .1) < 1e-10);
    assert.ok(Math.abs(motion.pose(3 - epsilon).torso.pitch - .1) < 1e-10);
    let shift = 0;
    for (const t of [2.4, .8, 1.5, 2.4, 3.6]) {
      human.setPose({});
      evaluateLocomotionPose(skeleton, plan, t);
      const names = ['foot_l', 'ball_l', 'foot_r', 'ball_r'];
      const expected = names.map(name => at(bones[name]));
      shift = Math.max(shift, motion.pose(t).pelvisShift);
      names.forEach((name, i) => assert.ok(at(bones[name]).distanceTo(expected[i]) < 3e-6, name));
    }
    assert.ok(shift > .02);
  } finally { human.dispose(); }
});

test('two arm tasks seek independently and the held grip outranks the other goals', () => {
  const human = assembleHuman(base);
  try {
    const { skeleton, bones } = human;
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 } });
    const motion = createMotionComposer(human, {
      locomotion: plan,
      tasks: [
        { channel: 'leftHand', priority: 80, goal: frame => ({ position: frame.point([.33, -.19, .23]) }) },
        { channel: 'leftHand', start: 1, end: 3, contact: true,
          goal: frame => {
            const position = frame.point([.27, .025, .09]);
            const rotation = new Quaternion();
            return { position, quaternion: rotation, grasp: { type: 'cylinder', radius: 0.012 },
              transform: { position: position.clone().add(new Vector3(0, -.1, 0)).toArray(), rotation: rotation.toArray() } };
          } },
        { channel: 'rightHand', start: 1.3, end: 2.8,
          goal: frame => ({ position: frame.point([-.24, .12, .37]), grasp: 'relaxed' }) },
        { channel: 'gaze', start: 1.4, end: 2.9, goal: frame => ({ target: frame.point([-.24, .22, .42]) }) },
      ],
    });
    const initial = motion.pose(2), grip = initial.point([.27, .025, .09]);
    assert.ok(initial.hands.left.contact && initial.hands.left.position.distanceTo(grip) < .001, JSON.stringify(initial.hands.left));
    const carried = initial.hands.left;
    const hanging = new Vector3(0, -.1, 0).applyQuaternion(carried.quaternion).add(carried.position);
    assert.ok(hanging.distanceTo(new Vector3(...carried.transform.position)) < 1e-10);
    assert.ok(carried.quaternion.angleTo(new Quaternion(...carried.transform.rotation)) < 1e-7);
    assert.ok(initial.hands.right.positionError < .001 && initial.gaze.weight > .99, JSON.stringify(initial.hands.right));
    const names = ['head', 'hand_l', 'index_03_l', 'hand_r', 'lowerarm_r'];
    const expected = names.map(name => [at(bones[name]), turn(bones[name])]);
    for (const t of [2.9, .1, 1.5, 4, .6]) motion.pose(t);
    motion.pose(2);
    names.forEach((name, i) => {
      assert.ok(at(bones[name]).distanceTo(expected[i][0]) < 2e-6, name);
      assert.ok(turn(bones[name]).angleTo(expected[i][1]) < 2e-5, name);
    });
  } finally { human.dispose(); }
});

test('a low carried grip keeps the shoulder and sleeve steady through the arm swing', () => {
  const human = assembleHuman(base, { wardrobe: ['long_sleeve'] });
  try {
    const { skeleton, bones } = human;
    const walk = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, variability: 0 });
    const motion = createMotionComposer(human, { locomotion: walk, tasks: [
      { channel: 'torso', goal: { roll: .058 } },
      { channel: 'leftHand', start: .5, contact: true, goal: frame => ({
        position: frame.point([.255, -.035, .028]),
        fingerDir: new Vector3(.13, -.97, .23), palmNormal: new Vector3(-1, -.1, .13),
      }) },
    ] });
    motion.pose(.5);
    const start = turn(bones.upperarm_half_l);
    motion.pose(.50001);
    assert.ok(start.angleTo(turn(bones.upperarm_half_l)) < 1e-5, 'the shoulder cap jumps at the fade');
    let previous;
    for (let i = 0; i < 60; i++) {
      const { hands } = motion.pose(1 + i / 30), arm = turn(bones.upperarm_l);
      assert.ok(hands.left.orientationError < 1e-5, 'the palm keeps its grip');
      if (previous) assert.ok(arm.angleTo(previous) < .3, 'the shoulder rolls over between frames');
      previous = arm;
    }
    // Settling the same pose again must not move the shoulder cap.
    const cap = turn(bones.upperarm_half_l);
    createGarmentMotion(human).settle();
    assert.ok(cap.angleTo(turn(bones.upperarm_half_l)) < 1e-6);
  } finally { human.dispose(); }
});

test('compatible routes preserve their shared stance while walking changes to a ramp', () => {
  const human = assembleHuman(base);
  try {
    const { skeleton, bones } = human;
    const a = planFootsteps({ skeleton, targetPos: { x: 0, z: 2.5 } });
    const ground = groundSlope({ pitch: 5, start: 3.05 });
    const b = planFootsteps({ skeleton, startPos: a.targetPos, startYaw: a.targetYaw,
      leftFoot: a.feet.left, rightFoot: a.feet.right, targetPos: { x: 0, z: 4.5 }, ground });
    const motion = createMotionComposer(human, { locomotion: [a, b] });
    motion.pose(a.duration);
    const expected = ['foot_l', 'foot_r'].map(name => at(bones[name]));
    for (const t of [.001, .14, .279]) {
      motion.pose(a.duration + t);
      ['foot_l', 'foot_r'].forEach((name, i) => assert.ok(at(bones[name]).distanceTo(expected[i]) < 1e-5));
    }
    motion.pose(a.duration + .28 + b.duration);
    assert.ok(at(bones.foot_l).y > expected[0].y + .1);
  } finally { human.dispose(); }
});

test('a later hand claim starts and releases without a wrist jump', () => {
  const human = assembleHuman(base);
  try {
    const { hand_l } = human.bones;
    const goal = { position: new Vector3(.35, 1.05, .18), grasp: 'relaxed' };
    const composer = createMotionComposer(human, {
      tasks: [
        { channel: 'leftHand', goal },
        { channel: 'leftHand', start: 1, end: 3, goal: {
          position: new Vector3(.3, 1.24, .38), grasp: 'pinch',
        } },
      ],
    });
    const read = time => (composer.pose(time), at(hand_l));
    for (const [a, b] of [[1, 1.0001], [2.9999, 3]]) {
      assert.ok(read(a).distanceTo(read(b)) < 1e-8);
    }
    assert.ok(read(2).distanceTo(read(1)) > .1);
    assert.throws(() => createMotionComposer(human, {
      tasks: [0, 1].map(start => ({ channel: 'leftHand', contact: true, start, end: 4, goal })),
    }), /Overlapping grip contacts/);
  } finally { human.dispose(); }
});

test('a ramp that is all but full asks for no more than the whole gaze', t => {
  const human = assembleHuman(base);
  t.after(() => human.dispose());
  const plan = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 3 } });
  const composer = createMotionComposer(human, { locomotion: plan, tasks: [{ channel: 'gaze', start: 0, fadeIn: 1, goal: { target: new Vector3(.5, 1.5, 4) } }] });
  // A millionth before the end of its ramp the quintic rounds above one, and the eyes refuse a weight like that.
  const frame = composer.pose(.999999);
  assert.ok(frame.gaze.weight <= 1 && frame.gaze.weight > .999999);
});

test('sleeves lie the same whether the frames before were played or skipped', () => {
  // Catches folds that stay in the cloth from frame to frame until a top bulges or tears.
  const human = assembleHuman(base, { level: 'live', wardrobe: ['oxford_shirt', 'chinos'] });
  try {
    const walk = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 4 }, variability: 0 });
    const motion = createMotionComposer(human, { locomotion: walk, tasks: [{ channel: 'leftHand', start: .5, contact: true, goal: frame => ({ position: frame.point([.26, .05, .12]) }) }] });
    const tops = human.lod[0].filter(mesh => mesh.material.name === 'Garment_top');
    const shape = t => (motion.pose(t), tops.map(mesh => mesh.geometry.attributes.position.array.slice()));
    const alone = shape(2);
    for (let i = 0; i < 30; i++) shape(1 + i / 30);
    let worst = 0;
    shape(2).forEach((played, m) => played.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - alone[m][i])); }));
    assert.ok(tops.length && worst < 1e-5, `the top has moved ${(1e3 * worst).toFixed(1)} mm`);
  } finally { human.dispose(); }
});
