// Ready-made motion for bakePerson and promote: a stride and a stretch of idle
// standing. `settle` asks for swinging cloth and hair, with a run-up of that
// many seconds, and `steps` says how many times a second they are worked out.
import { createHelperDriver } from '../helpers.mjs';
import { evaluateLocomotionPose, planFootsteps } from '../solvers/footstep-pose.mjs';
import { createIdleLife } from '../solvers/idle-life.mjs';
import { planStanding } from '../solvers/ways-to-stand.mjs';

// Solving a pose takes longer than a picture should. So solve one for every
// frame ahead, and turn each joint part of the way in between. A figure that
// travels goes on from where the round before left it.
function record({ root, bones: { pelvis }, skeleton }, { duration, frames }, solve) {
  const joints = [root, ...skeleton.bones], keys = Array.from({ length: frames + 1 }, (_, f) => {
    solve(duration * f / frames);
    return joints.map(({ position, quaternion }) => ({ at: position.clone(), turn: quaternion.clone() }));
  });
  const hips = joints.indexOf(pelvis), stride = keys[frames][hips].at.clone().sub(keys[0][hips].at);
  return t => {
    const round = Math.floor(t / duration), f = (t / duration - round) * frames, i = Math.min(frames - 1, Math.floor(f));
    joints.forEach(({ position, quaternion }, j) => {
      const a = keys[i][j], b = keys[i + 1][j];
      position.lerpVectors(a.at, b.at, f - i);
      quaternion.slerpQuaternions(a.turn, b.turn, f - i);
    });
    pelvis.position.addScaledVector(stride, round);
  };
}

// Figures whose face is on the move. A walk puts it to rest once.
const alive = new WeakSet();

// One stride at a steady pace. `speed` in m/s defaults to the figure's own.
export function walkClip(human, { speed, walker } = {}) {
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const { skeleton } = human, helpers = createHelperDriver(human), plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 14 }, variability: 0, ...speed && { speed }, ...walker && { walker } });
  // Two steps of the same foot from the middle of the route.
  const lands = plan.steps.filter(step => step.side === plan.steps[0].side).map(step => step.land), middle = Math.floor(lands.length / 2), start = lands[middle];
  // Two steps of a sixtieth to a frame: hair falls a little otherwise in others.
  const duration = lands[middle + 1] - start, clip = { duration, frames: Math.ceil(30 * duration), settle: 1 }, walk = record(human, { ...clip, frames: 48 }, t => { evaluateLocomotionPose(skeleton, plan, start + t); helpers(); });
  return {
    ...clip,
    pose(_, t) {
      walk(t);
      if (alive.delete(human)) human.updateOptics({});
    },
  };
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
  return {
    ...clip,
    // Eyes and lids are too quick for that and cheap enough to do in full.
    pose(_, t) {
      stand(t);
      human.updateOptics(entry(t));
      alive.add(human);
    },
  };
}
