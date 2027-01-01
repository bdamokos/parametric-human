import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { parseGLB } from '../src/node/index.mjs';
import { createArmMotion, planArmMotion, prepareArmMotion } from '../src/solvers/arm-motion.mjs';
import { createChannelMixer } from '../src/solvers/channel-mixer.mjs';
import { solveHandChain } from '../src/solvers/hand-ik.mjs';
import { createIdleLife } from '../src/solvers/idle-life.mjs';
import { solveWholeBodyReach } from '../src/solvers/whole-body-ik.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = bone => bone.getWorldPosition(new Vector3());
const v = (...p) => new Vector3(...p);
const ease = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (10 + u * (6 * u - 15)); };
const mirror = g => ({ position: g.position.clone().multiply(v(-1, 1, 1)), palmNormal: g.palmNormal.clone().multiply(v(-1, 1, 1)),
  fingerDir: g.fingerDir.clone().multiply(v(-1, 1, 1)) });

// Goals of the left hand, measured on the figure.
function goalsOf(human) {
  human.setPose({});
  const { bones } = human, chest = at(bones.spine_03), eye = at(bones.eye_l);
  const goals = {
    chin: { position: v(.05, eye.y - .17, eye.z + .075), palmNormal: v(-.3, .2, -1), fingerDir: v(-.55, .83, 0) },
    cheek: { position: v(.13, eye.y - .13, eye.z + .02), palmNormal: v(-.9, 0, -.4), fingerDir: v(-.1, 1, .1) },
    chest: { position: v(.06, chest.y + .02, chest.z + .2), palmNormal: v(0, 0, -1), fingerDir: v(-1, .15, 0) },
    cross: { position: v(-.2, chest.y + .08, chest.z + .24), palmNormal: v(-.5, 0, -1), fingerDir: v(-.8, .5, -.3) },
  };
  for (const goal of Object.values(goals)) goal.quaternion = solveHandChain(human.skeleton, 'left', goal).quaternion.clone();
  human.setPose({});
  const rest = { position: at(bones.hand_l), quaternion: bones.hand_l.getWorldQuaternion(new Quaternion()) };
  const fold = { position: v(-.13, chest.y - .1, chest.z + .23), palmNormal: v(-.2, -.1, -1), fingerDir: v(-1, .25, -.25) };
  return { goals, rest, fold };
}

const paths = (goal, rest) => ({
  // From the hang to the goal and back by weight.
  fade: t => ({ left: { position: goal.position, quaternion: goal.quaternion, weight: ease(t / .6) * (1 - ease((t - 1) / .6)) } }),
  // Along a line, the hand held or turned on the way.
  held: t => ({ left: { position: rest.position.clone().lerp(goal.position, ease(t)), quaternion: goal.quaternion } }),
  turned: t => ({ left: { position: rest.position.clone().lerp(goal.position, ease(t)), quaternion: rest.quaternion.clone().slerp(goal.quaternion, ease(t)) } }),
});

// Largest move of an elbow from frame to frame.
function strides(human, fps, seconds, solve) {
  const elbows = [human.bones.lowerarm_l, human.bones.lowerarm_r];
  let before = null, most = 0, body = Infinity, arms = Infinity, last;
  for (let i = 0; i <= seconds * fps; i++) {
    human.setPose({});
    last = solve(i / fps, i ? 1 / fps : 0);
    const now = elbows.map(at);
    if (before) most = Math.max(most, ...now.map((p, k) => p.distanceTo(before[k])));
    before = now;
    body = Math.min(body, last.bodyClearance);
    arms = Math.min(arms, last.armClearance);
  }
  return { most, body, arms, last };
}

function reaches(human, { live = true, ways, press = .008 } = {}) {
  const { goals, rest, fold } = goalsOf(human), { skeleton } = human, pose = () => human.setPose({});
  for (const [name, way] of ways) {
    const targets = paths(goals[name], rest)[way];
    const label = name + ', ' + way, plan = planArmMotion(skeleton, targets, { to: 1.6, pose });
    const coarse = strides(human, 30, 1.6, t => plan.solve(t)), fine = strides(human, 120, 1.6, t => plan.solve(t));
    // A jump keeps its size at any rate. Motion shrinks with the step.
    assert.ok(coarse.most < .11, label + ' moves the elbow ' + coarse.most);
    assert.ok(fine.most < (way === 'fade' ? .3 : .45) * coarse.most + 1e-4, label + ' jumps ' + fine.most + ' of ' + coarse.most);
    // Held in the pose of its goal, a hand starts with its fingers in the hip.
    if (way === 'held') continue;
    assert.ok(fine.body > -.016, label + ' enters the body by ' + -fine.body);
    human.setPose({});
    const { left } = plan.solve(way === 'fade' ? .8 : 1.6);
    assert.ok(left.positionError < .03, label + ' misses by ' + left.positionError);
    if (!live) continue;
    const slow = createArmMotion(skeleton), quick = createArmMotion(skeleton);
    const a = strides(human, 30, 1.6, (t, dt) => slow.solve(targets(t), dt)), b = strides(human, 120, 1.6, (t, dt) => quick.solve(targets(t), dt));
    assert.ok(a.most < .13 && b.most < .4 * a.most + 1e-4, label + ' live ' + b.most + ' of ' + a.most);
  }
  // Both arms at once, one a moment behind the other.
  const other = mirror(fold), weight = t => ease(t / .6) * (1 - ease((t - 1.1) / .6));
  const folded = t => ({ left: { ...fold, weight: weight(t) }, right: { ...other, weight: weight(t - .1) } });
  const plan = planArmMotion(skeleton, folded, { to: 1.8, pose });
  const coarse = strides(human, 30, 1.8, t => plan.solve(t)), fine = strides(human, 120, 1.8, t => plan.solve(t));
  assert.ok(Number.isFinite(fine.arms) && fine.arms > -.012 && fine.body > -press, 'folded arms keep clear: ' + [fine.arms, fine.body]);
  assert.ok(fine.most < .4 * coarse.most, 'folding jumps ' + fine.most + ' of ' + coarse.most);
  return { goals, folded, plan };
}

// Each hand to the opposite shoulder and past the opposite side. The forearms
// turn from hanging to pointing up while they cross, and the crossing wanders
// from forearm to upper arm. On both ways the arms must pass round each other.
function crosses(human, runs, { live = false, give = .012 } = {}) {
  const { goals: { cross } } = goalsOf(human), chest = at(human.bones.spine_03), pose = () => human.setPose({});
  const shoulder = { position: v(-.15, chest.y + .2, chest.z + .2), palmNormal: v(0, 0, -1), fingerDir: v(-.4, .9, 0) };
  const { position, palmNormal, fingerDir } = cross;
  // How far the right arm lags on the way in and on the way out.
  for (const [name, late, back] of runs) {
    const left = name === 'shoulder' ? shoulder : { position, palmNormal, fingerDir };
    const right = mirror(left), weight = (t, on, off) => ease((t - on) / .7) * (1 - ease((t - 1.3 - off) / .7));
    const targets = t => ({ left: { ...left, weight: weight(t, 0, 0) }, right: { ...right, weight: weight(t, late, back) } });
    const label = name + ', right arm ' + late + ' and ' + back + ' s behind';
    const plan = planArmMotion(human.skeleton, targets, { to: 2.2, pose }), { arms } = strides(human, 60, 2.2, t => plan.solve(t));
    assert.ok(arms > -give, label + ': one arm enters the other by ' + -arms);
    human.setPose({});
    plan.solve(1.1);
    human.root.updateMatrixWorld(true);
    const face = at(human.bones.eye_l).y - Math.max(...'lr'.split('').map(s => at(human.bones['lowerarm_' + s]).y));
    assert.ok(face > .12, label + ': an elbow hides the face, ' + face + ' below the eyes');
    if (!live || !late || back) continue;
    const arm = createArmMotion(human.skeleton), now = strides(human, 60, 2.2, (t, dt) => arm.solve(targets(t), dt));
    assert.ok(now.arms > -.005, label + ', live: one arm enters the other by ' + -now.arms);
  }
}

const pose = human => human.skeleton.bones.map(b => [...b.quaternion.toArray(), ...b.position.toArray()]);

test('elbows and detours are functions of time, in any order and at any rate', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  // Swinging arms brush its boxy trunk.
  const { folded, plan } = reaches(human, { live: false, ways: [['chest', 'fade']], press: .015 });
  const frame = s => { human.setPose({}); plan.solve(s); return pose(human); };
  const first = frame(.7);
  frame(1.5); frame(.2);
  assert.deepEqual(frame(.7), first);
  // A bias lifts the elbow, as it does for a single instant.
  const { chest } = goalsOf(human).goals, high = [0, .3].map(swivelBias => {
    const lift = planArmMotion(human.skeleton, () => ({ left: { ...chest, swivelBias } }), { to: .5, pose: () => human.setPose({}) });
    human.setPose({});
    return lift.solve(.3).left.elbow.y;
  });
  assert.ok(high[1] > high[0] + .01, 'a bias lifts the elbow by ' + (high[1] - high[0]));
  frame(.7);
  // Solving again on top of the result changes nothing.
  plan.solve(.7);
  pose(human).forEach((bone, i) => bone.forEach((x, k) => assert.ok(Math.abs(x - first[i][k]) < 1e-9)));
  // Planning leaves the figure as it found it, and no weight leaves the pose alone.
  human.setPose({ joints: { shoulder_l: { raise: 20 } } });
  const before = pose(human);
  const idle = planArmMotion(human.skeleton, s => ({ left: { ...folded(s).left, weight: 0 } }), { to: 1, pose: () => human.setPose({}) });
  assert.deepEqual(pose(human), before);
  idle.solve(.5);
  assert.deepEqual(pose(human), before);
});

test('a live arm forgets its past on reset and holds a lost target before it lets go', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const { goals } = goalsOf(human), arm = createArmMotion(human.skeleton);
  const run = () => { human.setPose({}); arm.solve({ left: goals.chest }, 0); return pose(human); };
  const first = run();
  for (let i = 0; i < 10; i++) { human.setPose({}); arm.solve({ left: goals.chin }, 1 / 60); }
  assert.notDeepEqual(run(), first);
  arm.reset();
  assert.deepEqual(run(), first);
  human.setPose({});
  const rest = pose(human);
  // A target lost for a moment leaves the hand where it is. After a second the
  // arm is back.
  run();
  let last = at(human.bones.hand_l), step = 0;
  for (let i = 0; i < 60; i++) {
    human.setPose({});
    arm.solve(i === 3 ? { left: goals.chest } : {}, 1 / 60);
    const now = at(human.bones.hand_l);
    step = Math.max(step, now.distanceTo(last));
    last = now;
  }
  assert.ok(step < .06, 'a lost target moves the hand ' + step + ' in a frame');
  assert.deepEqual(pose(human), rest);
});

test('hand targets come straight from a mixer, on top of idle motion', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const { goals: { chest } } = goalsOf(human);
  const mixer = createChannelMixer({ layers: { task: {} } }), idle = createIdleLife({ seed: 3 });
  mixer.claim('task', { channels: ['hand_l'], at: .3, until: 1.4 });
  const layers = { task: { hands: { hand_l: { position: chest.position.toArray(), quaternion: chest.quaternion.toArray() } } } };
  const frame = s => idle.sample(s, { mixer, layers }).pose;
  const plan = planArmMotion(human.skeleton, s => frame(s).hands, { to: 3, pose: s => human.setPose(frame(s)) });
  const show = s => { human.setPose(frame(s)); return plan.solve(s); };
  assert.equal(show(.2).left, undefined);
  assert.ok(show(1.2).left.positionError < .02);
  assert.ok(show(1.8).left.weight < 1);
  // Hips and chest answer the hand before it moves off.
  const still = createIdleLife({ seed: 3 });
  assert.ok(frame(1.2).root.z < still.sample(1.2).pose.root.z - .003);
});

test('the arms can follow a whole-body reach', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  human.setPose({});
  const start = at(human.bones.hand_r), goal = v(-.25, .45, .45);
  const targets = s => ({ right: { position: start.clone().lerp(goal, ease(s)) } });
  const bend = s => { human.setPose({}); solveWholeBodyReach(human.skeleton, targets(s)); };
  const plan = planArmMotion(human.skeleton, targets, { to: 1.2, spine: false, pose: bend });
  const walk = fps => {
    let before = null, most = 0;
    for (let i = 0; i <= 1.2 * fps; i++) {
      bend(i / fps);
      const { right } = plan.solve(i / fps), now = at(human.bones.lowerarm_r);
      assert.ok(right.positionError < .02);
      if (before) most = Math.max(most, now.distanceTo(before));
      before = now;
    }
    return most;
  };
  assert.ok(walk(120) < .3 * walk(30) + 1e-4);
});

// Hands that hold a mug, clap or lie in each other were taken for arms in each
// other's way and pushed apart by up to 9 cm.
test('hands that are meant to meet do', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  human.setPose({});
  const { skeleton, bones } = human, c = at(bones.spine_03), pose = () => human.setPose({});
  const both = (position, palmNormal, fingerDir) => { const left = { position, palmNormal, fingerDir }; return { left, right: mirror(left) }; };
  const mug = both(v(.055, c.y - .06, c.z + .27), v(-1, 0, .1), v(-.1, .2, 1));
  const clap = s => both(v(.04 + .1 * (1 - Math.cos(8 * s)), c.y - .02, c.z + .27), v(-1, 0, 0), v(0, .5, 1));
  const start = s => ease(s / .6);
  for (const [name, targets] of [['mug', () => mug], ['clap', clap]]) {
    const faded = s => Object.fromEntries(Object.entries(targets(s)).map(([side, g]) => [side, { ...g, weight: start(s) }]));
    const plan = planArmMotion(skeleton, faded, { to: 1.2, pose }), arm = createArmMotion(skeleton);
    for (let i = 0; i <= 36; i++) for (const [how, solve] of [['planned', x => plan.solve(x)], ['live', x => arm.solve(faded(x), i && 1 / 30)]]) {
      pose();
      const { left, right } = solve(i / 30);
      if (i > 26) assert.ok(Math.max(left.positionError, right.positionError) < .01, how + ' ' + name + ' misses by ' + [left.positionError, right.positionError]);
    }
  }
  // The right palm lies against the left one, wherever that one ends up. The
  // wrists would sink 1 cm into each other: half of that is left without contact.
  const { left, right } = both(v(.03, c.y + .1, c.z + .27), v(-1, 0, 0), v(0, 1, .2)), hand = bones.hand_l;
  solveHandChain(skeleton, 'left', left);
  human.root.updateMatrixWorld(true);
  const back = hand.getWorldQuaternion(new Quaternion()).invert(), local = g => g.clone().normalize().applyQuaternion(back);
  const on = { frame: 'hand_l', position: hand.worldToLocal(right.position.clone()), palmNormal: local(right.palmNormal), fingerDir: local(right.fingerDir), contact: 1 };
  const aside = { ...left, position: left.position.clone().add(v(.05, .06, 0)) };
  const plan = planArmMotion(skeleton, s => ({ left: { ...aside, weight: start(s) }, right: { ...on, weight: start(s - .1) } }), { to: 1, pose });
  pose();
  plan.solve(1);
  human.root.updateMatrixWorld(true);
  assert.ok(at(bones.hand_r).distanceTo(hand.localToWorld(on.position.clone())) < .007, 'a hand leaves the one it lies on');
  // Halfway to a target of another owner in the room, as a mixer gives it.
  const task = { position: v(-.2, c.y, c.z + .35), palmNormal: v(1, 0, 0), fingerDir: v(0, .5, 1) }, mixer = createChannelMixer({ layers: { rest: { priority: 1 }, task: { priority: 2 } } });
  mixer.claim('rest', { channels: ['hand_r'], at: -9 });
  mixer.claim('task', { channels: ['hand_r'], at: 0, fadeIn: 1 });
  const arm = createArmMotion(skeleton), goal = mixer.mix(.5, {}, { rest: { hands: { hand_r: on } }, task: { hands: { hand_r: task } } }).hands;
  pose();
  arm.solve({ left, ...goal }, 0);
  human.root.updateMatrixWorld(true);
  assert.ok(at(bones.hand_r).distanceTo(hand.localToWorld(on.position.clone()).lerp(task.position, .5)) < .003, 'the way from a joint to a place in the room');
  assert.throws(() => planArmMotion(skeleton, () => ({ left: { ...on, frame: 'hand_r' }, right: on }), { to: 1, pose }), /follow/);
});

// Arms that hang beside a chair start inside the thighs. They were thrown out
// of them in one frame, however short that was.
test('arms rise from beside a chair without a jump, planned in one go or in slices', async t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const { fold } = goalsOf(human), { skeleton } = human, seat = { seat: true, joints: { hip_l: { raise: 88 }, hip_r: { raise: 88 }, knee_l: { flex: 88 }, knee_r: { flex: 88 } } };
  const pose = () => human.setPose(seat), before = goalsOf(human).rest.position.y;
  pose();
  const down = before - at(human.bones.hand_l).y, low = g => ({ ...g, position: g.position.clone().add(v(0, -down, 0)) });
  const targets = s => ({ left: { ...low(fold), weight: ease(s / .5) }, right: { ...low(mirror(fold)), weight: ease((s - .1) / .5) } });
  const plan = planArmMotion(skeleton, targets, { to: .6, pose });
  const most = (fps, solve) => {
    let last = null, step = 0;
    for (let i = 0; i <= .6 * fps; i++) {
      pose();
      solve(i / fps, i && 1 / fps);
      const now = [at(human.bones.lowerarm_l), at(human.bones.lowerarm_r)];
      if (last) step = Math.max(step, ...now.map((p, k) => p.distanceTo(last[k])));
      last = now;
    }
    return step;
  };
  const live = fps => { const arm = createArmMotion(skeleton); return most(fps, (s, dt) => arm.solve(targets(s), dt)); };
  for (const [name, coarse, fine] of [['planned', most(30, plan.solve), most(120, plan.solve)], ['live', live(30), live(120)]]) {
    assert.ok(fine < .4 * coarse, name + ' elbows jump ' + fine + ' of ' + coarse);
  }
  // Somebody else poses the figure in between the slices.
  let slices = 0;
  const same = await prepareArmMotion(skeleton, targets, { to: .6, pose, budget: 1, wait: () => { slices++; human.setPose({ joints: { shoulder_l: { raise: slices % 90 } } }); } });
  const elbow = p => { pose(); return p.solve(.5).left.elbow; };
  assert.ok(slices > 10 && elbow(plan).distanceTo(elbow(same)) < 1e-9);
  assert.equal(await prepareArmMotion(skeleton, targets, { to: 1, pose, signal: AbortSignal.abort() }), null);
});

// Both hands come, go from place to place and leave while the arms cross. Each
// stop is a position, a palm and a finger direction.
const errands = [
  // The elbows shot past each other in the middle.
  { late: [.143, .015], left: [[[.301, 1.343, .213], [-1, 0, 0], [0, .2, 1]], [[.098, 1.132, .363], [-1, 0, 0], [0, .2, 1]], [[-.076, 1.558, .442], [0, -1, 0], [0, 0, 1]]],
    right: [[[-.185, .991, .29], [0, -1, 0], [0, 0, 1]], [[-.141, 1.574, .44], [0, -1, 0], [0, 0, 1]], [[.078, 1.252, .436], [1, 0, 0], [0, .2, 1]]] },
  // The left hand waited behind the right arm under the chin and whipped down.
  { late: [.004, .175], left: [[[.211, 1.023, .421], [0, 0, -1], [-1, .2, 0]], [[-.02, 1.289, .311], [-1, 0, 0], [0, .2, 1]], [[-.096, 1.585, .239], [0, 0, -1], [-1, .2, 0]]],
    right: [[[-.167, 1.305, .391], [1, 0, 0], [0, .2, 1]], [[-.139, 1.133, .36], [0, -1, 0], [0, 0, 1]], [[-.15, 1.489, .451], [0, -1, 0], [0, 0, 1]]] },
];
function hurries(human, { late, ...stops }) {
  const target = (list, late, t) => {
    const u = Math.min(1.9999, Math.max(0, (t - .6 - late) / .9)), i = Math.floor(u), [position, palmNormal, fingerDir] = list[i].map((from, k) => v(...from).lerp(v(...list[i + 1][k]), ease(u - i)));
    return { position, palmNormal: palmNormal.normalize(), fingerDir: fingerDir.normalize(), weight: ease((t - late) / .8) * (1 - ease((t - late - 2.2) / .8)) };
  };
  const pose = () => human.setPose({ surfaceY: 0 }), plan = planArmMotion(human.skeleton, t => ({ left: target(stops.left, late[0], t), right: target(stops.right, late[1], t) }), { to: 3.4, pose });
  let before = null, most = 0;
  for (let i = 0; i <= 204; i++) {
    pose();
    plan.solve(i / 60);
    const now = ['l', 'r'].map(s => at(human.bones['middle_03_' + s]));
    if (before) most = Math.max(most, ...now.map((p, k) => 60 * p.distanceTo(before[k])));
    before = now;
  }
  assert.ok(most < 3, 'a hand goes at ' + most + ' m/s');
}

test('a hand that waited for the other arm does not whip', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  hurries(human, errands[0]);
});

// A hand that turns over by more than half a circle on its way. The arm jumped by
// 11 degrees as it arrived, or it unwound the whole way once the hand let go.
test('an arm that has turned far arrives without a jump and lets go the short way', t => {
  const human = assembleHuman(syntheticHuman()), { bones } = human, straight = x => Math.min(1, Math.max(0, x)), pose = () => human.setPose({});
  t.after(() => human.dispose());
  pose();
  human.root.updateMatrixWorld(true);
  const turned = b => b.getWorldQuaternion(new Quaternion()), rest = turned(bones.hand_l), axis = v(-.06, .55, -.99).normalize();
  const targets = t => ({ left: { position: v(.32, .82, .2).lerp(v(.19, 1.29, .25), straight(t)), quaternion: rest.clone().multiply(new Quaternion().setFromAxisAngle(axis, -3.79 * straight(t))), weight: straight(t) * (1 - straight((t - 1.2) / .5)) } });
  const plan = planArmMotion(human.skeleton, targets, { to: 1.8, pose });
  let last, most = 0, way = 0;
  for (let i = 0; i <= 432; i++) {
    pose();
    plan.solve(i / 240);
    human.root.updateMatrixWorld(true);
    const now = { turns: ['upperarm_l', 'lowerarm_l', 'hand_l'].map(name => turned(bones[name])), hand: at(bones.hand_l) };
    if (last) most = Math.max(most, ...now.turns.map((q, k) => q.angleTo(last.turns[k]) * 180 / Math.PI));
    if (i > 288) way += now.hand.distanceTo(last.hand);
    last = now;
  }
  assert.ok(most < 7, `the arm jumps by ${most.toFixed(1)} degrees in a frame`);
  assert.ok(way < .7, `the hand goes ${way.toFixed(2)} m on its way down`);
});

// Held out in front, the hand rolls on by half a turn to where no forearm can follow. The forearm went back
// through the whole of its range on the way, four times as fast as the hand asked for.
test('a forearm at its stop waits there while the hand rolls on', t => {
  const human = assembleHuman(syntheticHuman()), { bones, skeleton } = human, turned = b => b.getWorldQuaternion(new Quaternion());
  t.after(() => human.dispose());
  human.setPose({});
  const shoulder = at(bones.upperarm_r), elbow = at(bones.lowerarm_r), long = shoulder.distanceTo(elbow) + elbow.distanceTo(at(bones.hand_r));
  for (const way of [v(0, -.2, 1), v(.3, -.6, .6), v(-.5, -.5, .7)]) {
    const fingerDir = way.normalize(), palm = v(0, -1, 0).addScaledVector(fingerDir, fingerDir.y).normalize();
    const target = time => ({ right: { position: shoulder.clone().addScaledVector(fingerDir, .8 * long), fingerDir,
      palmNormal: palm.clone().applyAxisAngle(fingerDir, -Math.PI * ease(time)) } });
    const plan = planArmMotion(skeleton, target, { to: 1, spine: false, pose: () => human.setPose({}) });
    let last, most = 0;
    for (let i = 0; i <= 120; i++) {
      human.setPose({});
      plan.solve(i / 120);
      const now = turned(bones.lowerarm_r);
      if (last) most = Math.max(most, now.angleTo(last) * 180 / Math.PI);
      last = now;
    }
    // The hand itself turns by 2.8 degrees in a frame at most.
    assert.ok(most < 3, `the forearm turns ${most.toFixed(1)} degrees in a frame`);
  }
});

test('an arm is not thrown about to spare the forearm a spin', t => {
  const human = assembleHuman(syntheticHuman()), { bones, skeleton } = human;
  t.after(() => human.dispose());
  human.setPose({});
  const shoulder = at(bones.upperarm_r), elbow = at(bones.lowerarm_r), long = shoulder.distanceTo(elbow) + elbow.distanceTo(at(bones.hand_r));
  for (const [from, to, start, by] of [[[.2, -.6, .6], [-.1, -.5, .6], 5.9, -5.9], [[.2, -.6, .8], [.3, .3, .8], 5.1, -3.6]]) {
    const [a, b] = [from, to].map(p => v(...p).normalize());
    const target = time => {
      const late = ease((time - .3) / 1.4), fingerDir = a.clone().lerp(b, late).normalize();
      return { right: { position: shoulder.clone().addScaledVector(fingerDir, .7 * long), fingerDir, weight: Math.min(ease(time / .35), ease((2 - time) / .35)),
        palmNormal: v(0, -1, 0).addScaledVector(fingerDir, fingerDir.y).normalize().applyAxisAngle(fingerDir, start + by * late) } };
    };
    const plan = planArmMotion(skeleton, target, { to: 2, spine: false, pose: () => human.setPose({}) });
    let last, most = 0;
    for (let i = 0; i <= 120; i++) {
      human.setPose({});
      plan.solve(i / 60);
      const now = bones.upperarm_r.getWorldQuaternion(new Quaternion());
      if (last) most = Math.max(most, now.angleTo(last) * 180 / Math.PI);
      last = now;
    }
    assert.ok(most < 9, `the upper arm turns ${most.toFixed(1)} degrees in a frame`);
  }
});

test('nonsense is refused', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const { skeleton } = human, position = v(.2, 1.1, .3);
  assert.throws(() => planArmMotion(skeleton, { left: { position } }, { to: 1 }), /function/);
  assert.throws(() => planArmMotion(skeleton, () => ({}), { to: 0 }), /seconds/);
  assert.throws(() => createArmMotion(skeleton).solve({ left: { position, weight: 2 } }, 0), /weight/);
  assert.throws(() => createArmMotion(skeleton).solve({ left: { position } }, -1), /dt/);
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(f => /^(female|male)_base\.glb$/.test(f)) : [];
for (const file of files) test(file + ' reaches the face and across without jumps or contact', async t => {
  const human = assembleHuman(await parseGLB(await readFile(join(folder, file))));
  t.after(() => human.dispose());
  const female = file.startsWith('female');
  reaches(human, { live: female, ways: female ? [['chin', 'fade'], ['cross', 'turned']] : [['cheek', 'fade'], ['cross', 'fade'], ['chin', 'held']] });
  if (female) crosses(human, [['shoulder', .1, 0]], { live: true });
  hurries(human, errands[1]);
});

// The male base has the shorter way from sleeve to face.
for (const file of files.filter(f => f.startsWith('male'))) test(file + ' crosses the padded sleeves of a jacket', async t => {
  const human = assembleHuman(await parseGLB(await readFile(join(folder, file))), { wardrobe: ['jacket', 'trousers'] });
  t.after(() => human.dispose());
  crosses(human, [['shoulder', 0, 0], ['across', .1, .1]], { give: .015 });
});

test('planning flags a room target that falls inside the bent arm before playback', () => {
  const human = assembleHuman(syntheticHuman());
  try {
    human.setPose({ surfaceY: 0 });
    const shoulder = human.bones.upperarm_l.getWorldPosition(new Vector3());
    const plan = planArmMotion(human.skeleton, () => ({ left: { position: shoulder } }), { to: .25, spine: false });
    assert.ok(plan.unreachable.left.short > .04);
    assert.ok(plan.unreachable.left.at >= 0 && plan.unreachable.left.at <= .25);
  } finally { human.dispose(); }
});
