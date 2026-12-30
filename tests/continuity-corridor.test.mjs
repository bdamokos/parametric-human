import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { applyCorridorPose, corridorWalkLoad, sampleCorridor } from 'parametric-human/solvers/corridor';
import { createMotionComposer } from 'parametric-human/solvers/composer';
import { posing, smooth, walking } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

test('walking through an opening and adding a timed hand and head task are continuous', () => {
  const human = assembleHuman(syntheticHuman());
  try {
    const { skeleton } = human;
    const cue = z => sampleCorridor({
      self: { position: [0, 0, z], velocity: [0, 0, 1.1], yaw: 0 },
      clearance: { doorway: { left: .20, right: .20, distance: 1.5 - z, depth: .3 } },
    });
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 3.2 }, load: corridorWalkLoad(cue), variability: 0 });
    smooth('standalone corridor', posing(human)(time => {
      human.setPose({});
      const walk = evaluateLocomotionPose(skeleton, plan, time);
      applyCorridorPose(skeleton, cue(walk.pelvis.z));
    }), { from: 1, to: plan.duration - .3, step: 1 / 20, ...walking });

    const motion = createMotionComposer(human, {
      locomotion: plan,
      corridor: frame => cue(frame.walking.pelvis.z),
      tasks: [
        { channel: 'leftHand', start: 1.2, end: 3.7, contact: true,
          goal: frame => ({ position: frame.point([.30, .055, .13]), elbowPole: frame.point([.48, .24, -.1]) }) },
        { channel: 'gaze', start: 1.5, end: 3.3, goal: frame => ({ target: frame.point(new Vector3(-.2, .5, .5)), headWeight: .55 }) },
      ],
    });
    smooth('composed grip and gaze', posing(human)(time => motion.pose(time)),
      { from: 1.1, to: 3.9, step: 1 / 20, ...walking });
  } finally { human.dispose(); }
});
