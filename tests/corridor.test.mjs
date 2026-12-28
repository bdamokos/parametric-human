import assert from 'node:assert/strict';
import test from 'node:test';
import { planFootsteps } from 'parametric-human/solvers';
import { sampleCorridor, corridorWalkLoad } from 'parametric-human/solvers/corridor';

const self = { position: [0, 0, 0], velocity: [0, 0, 1.25], yaw: 0 };
const oncoming = (z, x = .3) => ({ position: [x, 0, z], velocity: [0, 0, -1.15] });

test('anticipates a narrow pass and recovers after the other walker leaves', () => {
  const see = z => sampleCorridor({ self, neighbors: [oncoming(z)], clearance: { left: .55, right: .29 } });
  const early = see(1.7), nearby = see(.35);
  assert.ok(early.steer < -.03);
  assert.ok(nearby.torsoYaw > .3 && nearby.armTuck.left > .5);
  assert.ok(nearby.stepWidthScale < .9 && nearby.speedScale < 1 && nearby.gazeYaw > 0);
  assert.ok(nearby.pelvisShift < 0);
  assert.deepEqual(see(-2), see(8));
  assert.deepEqual(see(.35), nearby);
  const rotate = ([x, y, z]) => [-z, y, x];
  const rotated = sampleCorridor({
    self: { position: rotate(self.position), velocity: rotate(self.velocity), yaw: Math.PI / 2 },
    neighbors: [{ position: rotate(oncoming(.35).position), velocity: rotate(oncoming(.35).velocity) }],
    clearance: { left: .55, right: .29 },
  });
  assert.ok(Math.abs(rotated.steer - nearby.steer) < 1e-12 && Math.abs(rotated.torsoYaw - nearby.torsoYaw) < 1e-12);
});

test('squeezes through a doorway alone and signals a physically undersized opening', () => {
  const at = (distance, width) => sampleCorridor({ self, clearance: { doorway: { left: width / 2, right: width / 2, distance, depth: .35 } } });
  assert.equal(at(4, .39).torsoYaw, 0);
  assert.ok(at(.65, .39).torsoYaw > .1 && at(0, .39).torsoYaw > .5);
  assert.ok(at(0, .39).armTuck.left > .7 && at(0, .39).clearanceDeficit === 0);
  assert.equal(at(-2, .39).torsoYaw, 0);
  assert.ok(at(0, .22).clearanceDeficit > .05 && at(0, .22).yielding > .25);
});

test('follows in a tight lane and asks to overtake where there is lateral room', () => {
  const slow = { position: [0, 0, 1], velocity: [0, 0, .5] };
  const follow = sampleCorridor({ self, neighbors: [slow], clearance: { left: .4, right: .4 }, cue: 'nod' });
  assert.ok(follow.follow > .7 && follow.speedScale < .6 && follow.strideScale < .9 && follow.nodPitch > .025);
  const pass = sampleCorridor({ self, neighbors: [slow], passingSide: 'left' });
  assert.ok(pass.overtaking > .7 && pass.follow === 0 && pass.steer > .15);
  const away = sampleCorridor({ self, neighbors: [{ ...slow, velocity: [0, 0, 2] }] });
  assert.equal(away.speedScale, 1);
});

test('an asymmetric corridor has no jump when the preferred side changes', () => {
  const see = x => sampleCorridor({
    self, neighbors: [oncoming(.25, x)], clearance: { left: .85, right: .29 },
  });
  const a = see(-.11 - 1e-8), b = see(-.11 + 1e-8);
  assert.ok(Math.abs(a.torsoYaw - b.torsoYaw) < 1e-4);
  assert.ok(Math.abs(a.steer - b.steer) < 1e-4);
});

test('sets upcoming step width and pace through the distance-indexed load', () => {
  const options = { legLength: .82, targetPos: { x: 0, z: 8 }, speed: 1.2, variability: 0, stepWidth: .14 };
  const sample = distance => sampleCorridor({
    self, clearance: { doorway: { left: .19, right: .19, depth: 2, distance: 3 - distance } },
  });
  const squeeze = planFootsteps({ ...options, load: corridorWalkLoad(sample) });
  const ordinary = planFootsteps(options);
  const step = squeeze.steps.find(({ to }) => to.position.z >= 3.1 && to.position.z <= 4.9);
  assert.ok(step.load.width < .85 && step.load.pace < 1);
  assert.ok(Math.abs(step.to.position.x) < ordinary.stepWidth * .46);
  assert.ok(squeeze.duration > ordinary.duration);
});
