// Somebody walks up and settles into a stance of their own: the last two steps
// land where that stance has its feet, and the rest of the body goes over into
// it on the way.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createArrival, planFootsteps, planStanding } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), at = name => human.bones[name].getWorldPosition(new Vector3()), rate = 60;

function arrives(name, { slope = 0, seed = 1, uses = 0, target = { x: .3, z: 3.2 }, yaw = 8, pelvis = 15, ...walk } = {}) {
  const targetYaw = yaw * Math.PI / 180, ground = slope ? (x, z) => slope * z : undefined, mark = { root: { ...target, yaw: -targetYaw }, surfaceY: slope * target.z };
  const standing = planStanding(human, { seed, uses, ...ground && { ground, mark } });
  const route = planFootsteps({ skeleton: human.skeleton, targetPos: target, targetYaw, seed, standing, ...ground && { ground }, ...walk });
  const arrival = createArrival(human, { route, seed }), feet = ['foot_l', 'foot_r'], names = [...feet, 'pelvis', 'spine_03', 'head', 'hand_l', 'hand_r'];
  const read = t => { arrival.pose(t); human.root.updateMatrixWorld(true); return names.map(at); };
  // The same stance, stood in from the start.
  human.setPose(arrival.idle.sample(40, { pose: { surfaceY: mark.surfaceY, root: mark.root } }).pose);
  human.root.updateMatrixWorld(true);
  const stands = feet.map(at), first = Math.max(0, route.arrival.start - .9), landed = route.arrival.feet - first, path = Array.from({ length: Math.ceil(rate * (arrival.end + .5 - first)) }, (_, i) => read(first + i / rate));
  const label = `${name}, seed ${seed}`, after = path.slice(Math.ceil(rate * landed) + 1);
  for (const k of [0, 1]) for (const now of after) assert.ok(now[k].distanceTo(stands[k]) < .001, `${label}: ${feet[k]} is ${1000 * now[k].distanceTo(stands[k])} mm from its place`);
  for (const [k, most] of [[2, pelvis], [3, 16], [4, 18], [5, 30], [6, 30]]) for (let i = 1; i < path.length - 1; i++) {
    const jolt = rate ** 2 * path[i + 1][k].clone().add(path[i - 1][k]).addScaledVector(path[i][k], -2).length();
    assert.ok(jolt < most, `${label}: ${names[k]} jolts by ${jolt} m/s² ${i / rate - landed} s after the last footfall`);
  }
  return { arrival, path, landed: Math.round(rate * landed) };
}

test('people of any gait stop with their feet where their stance has them', () => {
  for (let seed = 0; seed < 6; seed++) arrives('an adult', { seed });
  arrives('an old person', { seed: 2, walker: { age: 85 } });
  arrives('somebody with a weak leg', { seed: 3, walker: { weaker: { side: 'left', strength: .6 } } });
  arrives('an even walk', { seed: 4, variability: 0 });
});

test('a few steps, a turn on the spot and a turn at the end lead into a stance as well', () => {
  arrives('one step', { seed: 1, target: { x: .1, z: .4 }, yaw: 0 });
  arrives('a step aside', { seed: 2, target: { x: .35, z: .05 }, yaw: 0 });
  arrives('a turn', { seed: 3, target: { x: 0, z: 0 }, yaw: 80 });
  // Every walk that stops and then turns has a jolt where the turn begins.
  arrives('a turn after the walk', { seed: 4, yaw: 120, pelvis: 30 });
});

test('on a slope the hips come down for the lower foot in good time', () => {
  for (const slope of [-.1, .1]) for (const seed of [1, 3]) arrives('slope ' + slope, { slope, seed });
});

test('hands go to what they do while the last foot lands, not after a pause', () => {
  const { arrival, path, landed } = arrives('folding', { seed: 2, uses: ['clasp'] }), last = path.at(-1);
  assert.equal(arrival.standing.ways[1]?.use, 'clasp');
  const gap = k => path[k][5].clone().sub(path[k][6]).length(), end = last[5].distanceTo(last[6]);
  assert.ok(gap(landed) > end + .05 && gap(landed + Math.round(1.6 * rate)) < end + .02, `hands ${gap(landed)} m apart as the foot lands, ${gap(landed + Math.round(1.6 * rate))} later, ${end} at the end`);
});
