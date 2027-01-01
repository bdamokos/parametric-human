// Getting on a bicycle, off it, and pushing it: any second in any order, without jumps, for the
// figure and for what the bicycle reads. The ride itself is in continuity.test.mjs, and
// bike-mount.test.mjs checks the seams between these movements.
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { evaluateBikeMount, planBikeMount } from 'parametric-human/solvers/bike-mount';
import { planBikeRide } from 'parametric-human/solvers/bike-ride';
import { evaluateBikeWalk, planBikeWalk } from 'parametric-human/solvers/bike-walk';
import { posing, smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human;
const rideOf = (stepThrough, side = 'left') => planBikeRide({ skeleton, stepThrough, duration: 12, stops: [{ time: 0, seconds: 2, side }, { time: 10, side }] });
const check = (name, plan, sample, limb) => {
  let frame;
  const read = posing(human)(t => { frame = sample(skeleton, plan, t); });
  smooth(name, t => {
    const places = read(t), { origin, orientation, steer, brake, wheelAngle } = frame;
    return { ...places, origin: origin.clone(), orientation: orientation.toArray(), steer, brake, wheelAngle };
  }, { to: plan.duration, step: 1 / 25, fastest: { ...Object.fromEntries(Object.keys(read(0)).map(key => [key, limb])), origin: 2, orientation: 1, steer: 2, brake: 8, wheelAngle: 6 } });
};

for (const stepThrough of [false, true]) test(`getting on and off ${stepThrough ? 'through a low frame' : 'over the saddle'} is continuous`, () => {
  const ride = rideOf(stepThrough);
  for (const off of [false, true]) check('getting ' + (off ? 'off' : 'on'), planBikeMount({ ride, off }), (...at) => evaluateBikeMount(...at), 5);
});

test('pushing a bicycle through a bend each way and to a stand is continuous', () => {
  check('pushing', planBikeWalk({ ride: rideOf(false), route: [[3, -12], [3, -8], [0, -4]], turnRadius: 2 }), (...at) => evaluateBikeWalk(...at), 6);
});

test('getting on a bicycle that rolls is continuous', () => {
  // As fast as over a standing bicycle, and the way that this one rolls.
  for (const pushes of [2, 3]) check(`getting on with ${pushes} pushes`, planBikeMount({ ride: rideOf(false), start: 'rolling', pushes }), (...at) => evaluateBikeMount(...at), 6);
});
