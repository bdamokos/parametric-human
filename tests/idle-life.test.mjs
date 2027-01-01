import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { parseGLB } from '../src/node/index.mjs';
import { createChannelMixer } from '../src/solvers/channel-mixer.mjs';
import { planFacialExpression, sampleFacialExpression } from '../src/solvers/facial-expression.mjs';
import { measureLegLength, measureLegs } from '../src/solvers/footstep-pose.mjs';
import { createIdleLife } from '../src/solvers/idle-life.mjs';
import { createTissueMotion, solveSoftTissue } from '../src/solvers/soft-tissue.mjs';
import { sight } from './support/sight.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = bone => bone.getWorldPosition(new Vector3());
const deg = Math.PI / 180;
const view = { yaw: -47, pitch: 27, distance: 1.8 };

test('seekable idle motion preserves the caller’s authored pose and expression channels', () => {
  const life = createIdleLife({ seed: 7 });
  const pose = { root: { x: 2, z: -1, yaw: .45 }, controls: { a: 2 },
    joints: { shoulder_l: { raise: 10 }, head: { tilt: 4 } }, morphs: { blink_l: .4 } };
  const face = sampleFacialExpression(planFacialExpression('curious_quirk'), .9);
  const input = { pose, face }, original = structuredClone(input);
  const first = life.sample(3, input);
  life.sample(18, input);
  assert.deepEqual(life.sample(3, input), first);
  assert.deepEqual(input, original);
  assert.deepEqual(first.pose.joints.shoulder_l, pose.joints.shoulder_l);
  assert.deepEqual(first.pose.controls, pose.controls);
  assert.equal(first.pose.morphs.blink_l, .4);
  assert.equal(first.pose.morphs.expr_brow_raise, face.expressions.expr_brow_raise);
  const idle = life.sample(3, { pose });
  const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10);
  near(first.pose.eyes.pitch - idle.pose.eyes.pitch, -face.gazePitchDeg);
  near(first.pose.joints.head.tilt - idle.pose.joints.head.tilt, face.headTiltDeg);
  assert.notEqual(first.sway, createIdleLife({ seed: 9 }).sample(3).sway);
});

test('an idle figure that starts to work breathes no faster than its exertion asks for', () => {
  const life = createIdleLife({ seed: 3 }), exertion = [{ at: 300, value: 0 }, { at: 310, value: 1 }, { at: 330, value: 0 }];
  for (let t = 295; t < 335; t += .1) {
    const [a, b] = [t, t + .1].map(t => life.sample(t, { exertion }).breath), turns = b.phase - a.phase, perMinute = 600 * (turns - Math.floor(turns));
    assert.ok(Math.abs(perMinute - a.breathsPerMinute) < 5, `${perMinute} breaths a minute instead of ${a.breathsPerMinute} at ${t}`);
  }
});

test('the body leads a hand to a place on the body as it does to the same place in the world', () => {
  const human = assembleHuman(syntheticHuman()), { bones, boneInverses } = human.skeleton, idle = createIdleLife({ seed: 7, legs: measureLegs(human.skeleton) });
  const mark = new Vector3(.12, 1.2, .3), on = frame => ({ frame, position: mark.clone().applyMatrix4(boneInverses[bones.indexOf(human.bones[frame])]) });
  const pose = hand_r => { const { joints, root } = idle.sample(3, { pose: { hands: { hand_r } } }).pose; return [joints.spine.side, joints.spine.lean, joints.spine.twist, root.x, root.z]; };
  const near = (a, b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-6, `${a} is not ${b}`));
  const world = pose({ position: mark });
  assert.ok(Math.abs(world[2] - pose({ position: mark, weight: 0 })[2]) > 1, 'a reach turns the chest');
  for (const frame of ['head', 'spine_03', 'hand_l', 'thigh_r']) near(pose(on(frame)), world);
  near(pose({ ...on('head'), share: .3, over: on('pelvis') }), world);
});

test('every burst of a laugh shakes both shoulders, and a smile does not', () => {
  const shakes = emotion => {
    const life = createIdleLife({ seed: 4 }), plan = planFacialExpression(emotion, 4);
    const lifts = Array.from({ length: 130 }, (_, i) => life.sample(.3 + i / 100, { face: sampleFacialExpression(plan, .3 + i / 100) }).pose.joints);
    return ['clavicle_l', 'clavicle_r'].map(name => lifts.filter((joints, i) => i > 4 && i < 125
      && joints[name].lift > lifts[i - 1][name].lift && joints[name].lift >= lifts[i + 1][name].lift && joints[name].lift > lifts[i - 5][name].lift + .5).length);
  };
  for (const count of shakes('belly_laugh')) assert.ok(count >= 5, String(count));
  assert.deepEqual(shakes('warm_affection'), [0, 0]);
});

test('world targets and authored legs keep control, even during attention', () => {
  const life = createIdleLife();
  life.setViewer(0, view);
  const gaze = { target: [1, 1, 4], headShare: .6 };
  const pose = { gaze, joints: { knee_r: { flex: 7 } } };
  const frame = life.sample(2.2, { pose });
  assert.equal(frame.attention.phase, 'hold');
  assert.equal(frame.pose.eyes, undefined);
  assert.equal(frame.pose.joints.head, undefined);
  assert.deepEqual(frame.pose.gaze, gaze);
  assert.equal(frame.shift, 0);
  assert.equal(frame.pose.root, undefined);
  assert.deepEqual(frame.pose.joints.knee_r, pose.joints.knee_r);
  const eyes = { yaw: 2, pitch: -6 };
  assert.deepEqual(life.sample(2.2, { pose: { eyes } }).pose.eyes, eyes);
  for (const pose of [{ seat: true }, { base: 'kneel' }, { base: 'floor_sit' }, { root: { pitch: 90 } }]) {
    assert.equal(life.sample(2, { pose }).shift, 0);
  }
  assert.equal(life.sample(2, { stance: false }).shift, 0);
});

test('a seated torso settles continuously as a world wrist returns to a thigh target', () => {
  const life = createIdleLife({ seed: 289, seekable: true });
  const pose = { seat: true, root: { x: .5, z: -.2, yaw: .55 },
    hands: { hand_l: { frame: 'thigh_l', position: [.014, .055, .18] } } };
  const mixer = createChannelMixer({ layers: { reach: {} } });
  mixer.claim('reach', { channels: 'hand_l', at: 0, until: 1, fadeIn: .2, fadeOut: .4 });
  const layers = { reach: { hands: { hand_l: { position: [1.01, 1, .84] } } } };
  const spine = t => life.sample(t, { pose, mixer, layers }).pose.joints.spine;

  assert.ok(Math.abs(spine(.8).twist - life.sample(.8, { pose }).pose.joints.spine.twist) > 1);
  const before = spine(1.34 - .00001), after = spine(1.34 + .00001);
  for (const axis of ['lean', 'twist', 'side']) {
    assert.ok(Math.abs(before[axis] - after[axis]) < .001, axis + ' jumps as the wrist finishes settling');
  }
});

test('idle eyes turn against the head, with a standing plan or without', () => {
  for (const state of [{}, { stance: false }]) for (const seed of [1, 2, 3]) {
    const life = createIdleLife({ seed });
    let together = 0, head = 0;
    // Over .4 s the slow turn of the head stands out from the eyes' own jumps.
    const at = t => { const { eyes, joints } = life.sample(t, state).pose; return [joints.head.yaw, eyes.yaw]; };
    for (let t = 0; t < 60; t += .1) {
      const [a, b] = [at(t), at(t + .4)], turn = b[0] - a[0];
      together += turn * (b[1] - a[1]);
      head += turn * turn;
    }
    assert.ok(together / head < -.5, `eyes move by ${together / head} of the head`);
  }
});

test('interaction eases out instead of snapping or restarting, then motion resumes', () => {
  const idle = createIdleLife();
  idle.setViewer(0, view);
  const first = idle.sample(2.1);
  idle.noteInteraction(2.1);
  assert.deepEqual(idle.sample(2.1).pose, first.pose);
  for (let i = 1; i <= 6; i++) idle.noteInteraction(2.1 + .05 * i);
  const quiet = idle.sample(2.6);
  assert.equal(Math.abs(quiet.sway), 0);
  assert.equal(Math.abs(idle.sample(4.3).shift), 0);
  assert.equal(quiet.pose.joints.head.yaw, 0);
  assert.notEqual(idle.sample(3).breath.phase, quiet.breath.phase);
  const baseline = createIdleLife();
  for (const t of [7, 8, 9]) assert.deepEqual(idle.sample(t), baseline.sample(t));
  assert.throws(() => idle.sample(1), /Replay/);
  idle.reset();
  assert.deepEqual(idle.sample(1), createIdleLife().sample(1));
  assert.throws(() => createIdleLife({ legLength: 0 }));
  assert.throws(() => idle.sample(2, { breath: { lift: NaN, abdomen: 0 } }));
});

function exercise(figure) {
  // This one changes legs after seven seconds.
  const life = createIdleLife({ seed: 6, legLength: measureLegLength(figure.skeleton) });
  const pose = { root: { yaw: .86, x: 1.3, z: -.34 } };
  figure.setPose(pose);
  const { pelvis, foot_l, foot_r } = figure.bones;
  const feet = [foot_l, foot_r].map(at);
  // `shift` counts from where a figure at ease has its hips, ahead of the ankles.
  const still = createIdleLife({ seed: 6, legLength: measureLegLength(figure.skeleton) });
  still.noteInteraction(0);
  figure.setPose(still.sample(2, { pose }).pose);
  const start = at(pelvis);
  life.setViewer(0, view);
  const wanted = new Vector3(0, 0, 1)
    .applyAxisAngle(new Vector3(1, 0, 0), view.pitch * deg)
    .applyAxisAngle(new Vector3(0, 1, 0), view.yaw * deg + pose.root.yaw);
  const shifts = [];
  for (const t of [0, 2.2, 4, 6, 8, 10, 12]) {
    const f = life.sample(t, { pose });
    figure.setPose(f.pose);
    shifts.push(f.shift);
    const delta = at(pelvis).sub(start);
    assert.ok(Math.abs(Math.hypot(delta.x, delta.z) - Math.abs(f.shift)) < 1e-6);
    for (const [k, foot] of [foot_l, foot_r].entries()) assert.ok(feet[k].distanceTo(at(foot)) < 1e-5);
    if (t === 2.2) {
      assert.equal(f.attention.phase, 'hold');
      // Observe the actual lines of sight. Summing yaw and pitch would miss
      // this elevated, off-centre target once the head tilts.
      for (const side of ['l', 'r']) assert.ok(sight(figure, side).angleTo(wanted) < 1.2 * deg);
    }
  }
  assert.ok(Math.min(...shifts) < -.015 && Math.max(...shifts) > .015);
}

test('the ankle anchors stay planted and pupils track the viewer on a scaled, rotated rig', t => {
  const human = assembleHuman(syntheticHuman(), { heightScale: 1.15, morphs: { height_delta: .6 } });
  t.after(() => human.dispose());
  exercise(human);
  // Weight that the caller moves goes through the legs too, not over the floor.
  const options = { seed: 4, legs: measureLegs(human.skeleton) }, lean = t => ({ x: .03 * Math.min(1, t), z: .02 * Math.min(1, t) });
  const { pelvis, foot_l, foot_r } = human.bones, stand = settings => {
    human.setPose(createIdleLife(settings).sample(3).pose);
    return [pelvis, foot_l, foot_r].map(at);
  };
  const [before, after] = [options, { ...options, lean }].map(stand), moved = after[0].sub(before[0]);
  assert.ok(moved.x > .01 && moved.z > .015, 'the hips stay behind: ' + moved.toArray());
  for (const k of [1, 2]) assert.ok(after[k].distanceTo(before[k]) < 1e-5, 'a foot slides');
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(f => /^(female|male)_base\.glb$/.test(f)) : [];
for (const file of files) test(file + ' supports idle, eye contact and reversible skin motion', async t => {
  const figure = assembleHuman(await parseGLB(await readFile(join(folder, file))));
  t.after(() => figure.dispose());
  exercise(figure);
  const bodies = figure.lod.flat().filter(mesh => mesh.material.name === 'Human_skin');
  assert.equal(bodies.length, 2);
  const original = bodies.map(mesh => mesh.geometry);
  const motion = createTissueMotion(bodies);
  const life = createIdleLife();
  const frame = life.sample(2, { breathPhase: .42, pose: { morphs: { blink: .85 } } });
  figure.setPose(frame.pose);
  motion.apply(frame.breath, solveSoftTissue(figure.skeleton));
  for (const [k, mesh] of bodies.entries()) {
    const p = mesh.geometry.attributes.position, base = original[k].attributes.position;
    assert.ok(mesh.morphTargetInfluences[mesh.morphTargetDictionary.blink] >= .85);
    let forward = 0, sag = 0;
    for (let i = 0; i < p.count; i++) {
      forward = Math.max(forward, p.getZ(i) - base.getZ(i));
      sag = Math.max(sag, base.getY(i) - p.getY(i));
    }
    assert.ok(forward > .002 && forward < .01 && sag > .001 && sag < .01);
  }
  motion.dispose();
  bodies.forEach((m, k) => assert.equal(m.geometry, original[k]));
});
