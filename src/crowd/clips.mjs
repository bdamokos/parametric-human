// Ready-made motion for bakePerson and promote: a stride and a stretch of idle
// standing. `settle` asks for swinging cloth and hair, with a run-up of that
// many seconds, and `steps` says how many times a second they are worked out.
import { createHelperDriver } from '../helpers.mjs';
import { evaluateLocomotionPose, planFootsteps } from '../solvers/footstep-pose.mjs';
import { createIdleLife } from '../solvers/idle-life.mjs';

// One stride at a steady pace. `speed` in m/s defaults to the figure's own.
export function walkClip(human, { speed, profile } = {}) {
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const { skeleton } = human, helpers = createHelperDriver(human), plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 14 }, ...speed && { speed }, ...profile && { profile } });
  // Two steps of the same foot from the middle of the route.
  const lands = plan.steps.filter(step => step.side === plan.steps[0].side).map(step => step.land), middle = Math.floor(lands.length / 2), start = lands[middle];
  return { duration: lands[middle + 1] - start, frames: 24, settle: 1, pose(_, t) { evaluateLocomotionPose(skeleton, plan, start + t); helpers(); } };
}

// Between two poses. An angle that one of them leaves out is zero there.
const between = (a, b, k) => {
  if (typeof (a ?? b) === 'number') return (a ?? 0) + ((b ?? 0) - (a ?? 0)) * k;
  if (typeof (a ?? b) !== 'object' || Array.isArray(a ?? b)) return k < .5 ? a : b;
  return Object.fromEntries([...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].map(key => [key, between(a?.[key], b?.[key], k)]));
};

export function standClip(human, { seconds = 4, seed = human.root.name || 1 } = {}) {
  const idle = createIdleLife({ seed }), at = t => idle.sample(t + 2, { pose: { surfaceY: 0 } }).pose;
  return {
    duration: seconds, frames: Math.round(seconds * 8), settle: .5, steps: 30,
    pose(_, t) {
      // The start grows out of what comes after the end, so it goes on smoothly.
      const now = t - Math.floor(t / seconds) * seconds, k = Math.min(1, now / Math.min(1, seconds / 2));
      human.setPose(k < 1 ? between(at(now + seconds), at(now), k * k * (3 - 2 * k)) : at(now));
    },
  };
}
