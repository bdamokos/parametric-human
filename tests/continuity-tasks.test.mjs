// Tasks nobody thought of, for the planners that pose a figure: they are drawn
// at random and must be as continuous as the usual ones. With bases, a real
// figure does them. HUMAN_SEED=<n> draws others.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { standClip, walkClip } from 'parametric-human/crowd';
import { chairTransfer, gesture, gestureNames, idling, walking } from 'parametric-human/export/formats';
import { loadChild, loadHuman } from 'parametric-human/node';
import { createArrival, createIdleLife, evaluateLocomotionPose, evaluateSitToStandPose, planArmMotion, planFootsteps, planHandTransition, planSitting, planSitToStand, planStanding } from 'parametric-human/solvers';
import { evaluateHandInHand, planHandInHand } from 'parametric-human/solvers/hand-holding';
import { evaluateGuiding, evaluateHandover, evaluateHandshake, planGuiding, planHandover, planHandshake } from 'parametric-human/solvers/encounters';
import { daily, places, posing, smooth, touching, walking as onFoot } from './support/continuity.mjs';
import { seed } from './support/cover.mjs';
import { random } from './support/speech.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, base = folder && join(folder, 'female_base.glb'), child = folder && join(folder, 'child_07.glb');
const human = assembleHuman(base ? await loadHuman(base) : syntheticHuman()), { skeleton, bones } = human, posed = posing(human);
// An arm that shoots up in a gesture takes the fingertips along. On real skin a thumb finds
// its place on a thigh to within half a millimetre.
const brisk = { fastest: 4 }, settling = { ...touching, memory: 5e-4 };
const label = (name, task) => `HUMAN_SEED=${seed}, ${name} ${JSON.stringify(task)}`;
const draw = random(seed), among = (low, high) => +(low + (high - low) * draw()).toFixed(3), pick = list => list[Math.floor(draw() * list.length)];
const ease = u => (u = Math.min(1, Math.max(0, u)), u * u * u * (10 + u * (6 * u - 15)));

// A hand goes through three places in front of the body and back.
function errand(side) {
  const holds = [{ palm: [0, -1, 0], fingers: [0, 0, 1] }, { palm: [-side, 0, 0], fingers: [0, .2, 1] }, { palm: [0, 0, -1], fingers: [-side, .2, 0] }];
  const stops = Array.from({ length: 3 }, () => ({ at: [side * among(-.1, .35), among(.95, 1.55), among(.2, .45)], ...pick(holds) })), late = among(0, .3);
  return { stops, late, target(t) {
    const u = Math.min(1.9999, Math.max(0, (t - .6 - late) / .9)), i = Math.floor(u), way = name => new Vector3(...stops[i][name]).lerp(new Vector3(...stops[i + 1][name]), ease(u - i));
    return { position: way('at'), palmNormal: way('palm').normalize(), fingerDir: way('fingers').normalize(), weight: ease((t - late) / .8) * (1 - ease((t - late - 2.2) / .8)) };
  } };
}
test('an errand of one or both hands is continuous', () => {
  human.setPose({});
  const out = Math.sign(places(human).hand_l.x), sides = pick([['left'], ['right'], ['left', 'right'], ['left', 'right']]), tasks = sides.map(side => [side, errand(side === 'left' ? out : -out)]);
  const plan = planArmMotion(skeleton, t => Object.fromEntries(tasks.map(([side, { target }]) => [side, target(t)])), { to: 3.4, pose: () => human.setPose({}) });
  smooth(label('errand', tasks), posed(t => (human.setPose({}), plan.solve(t))), { to: 3.4, step: 1 / 30, ...daily, fastest: 3.3 });
});

// A stretch in which the hands find something else to do.
test('a way to stand or to sit is continuous', () => {
  const standing = createIdleLife({ seed, standing: planStanding(human, { seed, uses: 1 }) }), sitting = createIdleLife({ seed }), { pose } = planSitting(human, { seed, hands: 'lap' });
  smooth(label('standing'), posed(t => human.setPose(standing.sample(t).pose)), { from: 8, to: 24, step: 1 / 10, ...daily });
  smooth(label('sitting'), posed(t => human.setPose(sitting.sample(t, { pose }).pose)), { to: 3, step: 1 / 10, ...daily });
});

test('any chair is continuous', () => {
  const chair = { direction: pick(['rise', 'sit']), assistance: pick(['unassisted', 'thigh_push', 'armrest_push']), seatHeight: among(.38, .56), yaw: among(-3, 3), duration: among(1.4, 3) };
  const plan = planSitToStand({ skeleton, ...chair });
  smooth(label('chair', chair), posed(t => evaluateSitToStandPose(skeleton, plan, t)), { to: plan.duration, step: 1 / 30, ...settling });
});

test('any route is continuous', () => {
  const route = { waypoints: [{ x: among(-1, 1), z: among(.6, 1.2) }], targetPos: { x: among(-1.5, 1.5), z: among(1.6, 2.4) }, targetYaw: among(-3, 3), variability: 1, seed };
  const plan = planFootsteps({ skeleton, ...route });
  smooth(label('route', route), posed(t => evaluateLocomotionPose(skeleton, plan, t)), { to: plan.duration, step: 1 / 30, ...onFoot });
});

test('any way into a stance is continuous', () => {
  const route = { targetPos: { x: among(-1, 1), z: among(.2, 2.4) }, targetYaw: among(-1.5, 1.5), seed }, standing = planStanding(human, { seed, uses: 0 });
  const arrival = createArrival(human, { route: planFootsteps({ skeleton, ...route, standing }), seed });
  smooth(label('arrival', route), posed(t => arrival.pose(t)), { to: arrival.end + .5, step: 1 / 30, ...onFoot });
});

test('ready-made motions are continuous', () => {
  const kind = pick(gestureNames), side = pick(['left', 'right']);
  for (const [name, make, limits] of [
    ['stride', () => walking(human), onFoot], ['chair', () => chairTransfer(human, { direction: pick(['rise', 'sit']) }), settling], ['idling', () => idling(human, { duration: 2, seed }), daily],
    [kind + ' ' + side, () => gesture(human, kind, { side, seed }), brisk],
  ]) {
    const motion = make();
    motion.begin?.();
    smooth(label(name), posed(t => motion.pose(t)), { to: motion.duration, step: 1 / 30, ...limits });
  }
  for (const clip of [walkClip(human), standClip(human, { seed })]) smooth(label('crowd'), posed(t => clip.pose(human, t)), { to: 1.2 * clip.duration, step: 1 / 30, ...onFoot });
});

// The digits feel each other's skin.
test('a change of handshape is continuous', { skip: !base && 'set HUMAN_BASES to the folder with the GLB files' }, () => {
  const shapes = ['relaxed', 'fist', 'pad_pinch', 'A', 'M', 'O', 'F', 'T'], from = pick(shapes), to = pick(shapes.filter(shape => shape !== from)), side = pick(['left', 'right']);
  human.setPose({});
  const change = planHandTransition(skeleton, side, from, to), links = ['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap(digit => [digit + '_02_' + side[0], digit + '_03_' + side[0]]);
  // It takes half a second.
  smooth(label('handshape', [side, from, to]), t => (change.apply(2 * t), human.root.updateMatrixWorld(true), Object.fromEntries(links.map(name => [name, bones[name].getWorldPosition(new Vector3())]))), { to: .5, ...daily });
});

test('a walk hand in hand is continuous for both', { skip: !base ? 'set HUMAN_BASES to the folder with the GLB files' : !existsSync(child) && 'no child_07.glb' }, async () => {
  const right = assembleChild(await loadChild(child), { pose: { surfaceY: 0 } }), points = [{ x: 0, z: 0 }, { x: among(-.5, .5), z: 1.2 }, { x: among(-1, 1), z: 2.4 }];
  human.setPose({ surfaceY: 0 });
  const plan = planHandInHand({ left: human, right, points, variability: { left: 1, right: 1 }, seed });
  for (const [who, figure] of [['adult', human], ['child', right]]) smooth(label(who, points), posing(figure)(t => evaluateHandInHand(plan, t)), { to: plan.duration, step: 1 / 30, ...onFoot });
  right.dispose();
});

test('two people who shake hands, pass a cup or walk as guide and guided move without jumps', { skip: !base && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const other = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { heightScale: among(.94, 1.06) }), cup = { massKg: among(.2, 1.5), parts: [{ id: 'cup', type: 'cylinder', radius: .034, height: .2 }], handles: [{ part: 'cup', style: 'wrap', offset: -.052 }, { part: 'cup', style: 'wrap', offset: .052 }] };
  const shake = planHandshake(human, other, { seed }), pass = planHandover(human, other, cup, { seed }), points = [{ x: 0, z: 0 }, { x: among(-.5, .5), z: 1.2 }, { x: among(-1, 1), z: 2.4 }], guide = planGuiding(human, other, { points, side: pick(['left', 'right']), seed });
  for (const [who, figure] of [['one', human], ['other', other]]) {
    smooth(label(who + ' shakes'), posing(figure)(t => evaluateHandshake(shake, t)), { to: shake.duration, step: 1 / 16, ...brisk });
    smooth(label(who + ' passes', cup.massKg), posing(figure)(t => evaluateHandover(pass, t)), { to: pass.duration, step: 1 / 16, ...brisk });
    smooth(label(who + ' guides', points), posing(figure)(t => evaluateGuiding(guide, t)), { to: guide.duration, step: 1 / 16, ...onFoot });
  }
  other.dispose();
});
