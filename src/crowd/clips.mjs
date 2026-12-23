// Ready-made motion for bakePerson: a stride and a stretch of idle standing,
// with cloth and hair moving as they do on the full figure.
import { createHelperDriver } from '../helpers.mjs';
import { evaluateLocomotionPose, planFootsteps } from '../solvers/footstep-pose.mjs';
import { createGarmentMotion } from '../solvers/garment-motion.mjs';
import { createHairPhysics } from '../solvers/hair-physics.mjs';
import { createIdleLife } from '../solvers/idle-life.mjs';

// Loose cloth and hair remember where they were. Run up to each requested
// moment from `before` seconds earlier, unless it follows the last one.
function flowing(human, pose, before, rate = 60) {
  const cloth = createGarmentMotion(human), hair = createHairPhysics(human);
  let last = NaN;
  const advance = (t, dt) => {
    pose(t);
    human.root.updateMatrixWorld(true);
    cloth.step(dt);
    hair.step(dt);
  };
  return {
    pose(_, t) {
      const from = t > last && t - last < .25 ? last : t - before, steps = Math.max(1, Math.round((t - from) * rate));
      if (from !== last) advance(from, .3);
      for (let i = 1; i <= steps; i++) advance(from + (t - from) * i / steps, (t - from) / steps);
      last = t;
    },
    dispose() {
      hair.dispose?.();
      cloth.dispose();
    },
  };
}

// One stride at a steady pace. `speed` in m/s defaults to the figure's own.
export function walkClip(human, { speed, walker } = {}) {
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const { skeleton } = human, helpers = createHelperDriver(human), plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 14 }, variability: 0, ...speed && { speed }, ...walker && { walker } });
  // Two steps of the same foot from the middle of the route.
  const lands = plan.steps.filter(step => step.side === plan.steps[0].side).map(step => step.land), middle = Math.floor(lands.length / 2), start = lands[middle];
  const motion = flowing(human, t => { evaluateLocomotionPose(skeleton, plan, t); helpers(); }, 1);
  return { duration: lands[middle + 1] - start, frames: 24, pose: (_, t) => motion.pose(_, start + t), dispose: motion.dispose };
}

export function standClip(human, { seconds = 4, seed = human.root.name || 1 } = {}) {
  const idle = createIdleLife({ seed }), motion = flowing(human, t => human.setPose(idle.sample(t + 2, { pose: { surfaceY: 0 } }).pose), .5, 30);
  return { duration: seconds, frames: Math.round(seconds * 8), pose: motion.pose, dispose: motion.dispose };
}
