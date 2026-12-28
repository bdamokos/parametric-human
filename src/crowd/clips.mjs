// Ready-made motion for bakePerson and promote: a stride and a stretch of idle
// standing. `settle` asks for swinging cloth and hair, with a run-up of that
// many seconds, and `steps` says how many times a second they are worked out.
// Eyes and lids are too quick for this. The full figure moves them itself.
import { createHelperDriver } from '../shared/helpers.mjs';
import { evaluateLocomotionPose, planFootsteps } from '../solvers/footstep-pose.mjs';
import { createIdleLife } from '../solvers/idle-life.mjs';
import { planStanding } from '../solvers/ways-to-stand.mjs';
import { mix, snap } from './keys.mjs';
import { inManner, mannerOf } from './manner.mjs';
import { overClothes } from './over.mjs';

// Solve a pose for every frame ahead. A figure that travels goes on from where
// the round before left it.
function record(human, { duration, frames }, solve) {
  const { root, bones: { pelvis }, skeleton } = human, over = overClothes(human);
  const joints = [root, ...skeleton.bones], hips = joints.indexOf(pelvis), keys = Array.from({ length: frames + 1 }, (_, f) => {
    const put = () => solve(duration * f / frames);
    f < frames ? over.bare(put) : put();
    return snap(joints);
  }), stride = keys[frames][hips].at.clone().sub(keys[0][hips].at);
  return t => {
    const round = Math.floor(t / duration), f = (t / duration - round) * frames, i = Math.min(frames - 1, Math.floor(f));
    mix(joints, keys[i], keys[i + 1], f - i);
    pelvis.position.addScaledVector(stride, round);
  };
}

// One stride at a steady pace. `speed` in m/s defaults to the figure's own. A
// `manner` tells people of the same pace apart: any seed, or see mannerOf.
// `mood` is that of planFootsteps.
export function walkClip(human, { speed, walker, manner, mood } = {}) {
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const { skeleton } = human, helpers = createHelperDriver(human), plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 14 }, variability: 0, ...speed && { speed }, ...walker && { walker }, mood });
  // Two steps of the same foot from the middle of the route.
  const lands = plan.steps.filter(step => step.side === plan.steps[0].side).map(step => step.land), middle = Math.floor(lands.length / 2), start = lands[middle];
  // Two steps of a sixtieth to a frame: hair falls a little otherwise in others.
  const duration = lands[middle + 1] - start, clip = { duration, frames: Math.ceil(30 * duration), settle: 1 }, stride = t => evaluateLocomotionPose(skeleton, plan, start + t);
  const pose = manner === undefined ? stride : inManner(human, mannerOf(manner), duration, stride), walk = record(human, { ...clip, frames: 48 }, t => { pose(t); helpers(); });
  return { ...clip, pose: (_, t) => walk(t) };
}

// Between two poses. An angle that one of them leaves out is zero there.
const between = (a, b, k) => {
  if (typeof (a ?? b) === 'number') return (a ?? 0) + ((b ?? 0) - (a ?? 0)) * k;
  if (typeof (a ?? b) !== 'object' || Array.isArray(a ?? b)) return k < .5 ? a : b;
  return Object.fromEntries([...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].map(key => [key, between(a?.[key], b?.[key], k)]));
};

// `way` 0 lets the arms hang, 1 and more give the hands something to do. Each
// seed has its own. Or pass `standing` from planStanding.
export function standClip(human, { seconds = 4, seed = human.root.name || 1, way = 0, standing = planStanding(human, { seed, uses: way }) } = {}) {
  const idle = createIdleLife({ seed, standing, way }), at = t => idle.sample(t + 2, { pose: { surfaceY: 0 } }).pose;
  // The start grows out of what comes after the end, so it goes on smoothly.
  const entry = t => {
    const now = t - Math.floor(t / seconds) * seconds, k = Math.min(1, now / Math.min(1, seconds / 2));
    return k < 1 ? between(at(now + seconds), at(now), k * k * (3 - 2 * k)) : at(now);
  };
  const clip = { duration: seconds, frames: Math.round(seconds * 8), settle: .5, steps: 10 }, stand = record(human, clip, t => human.setPose(entry(t)));
  return { ...clip, pose: (_, t) => stand(t) };
}
