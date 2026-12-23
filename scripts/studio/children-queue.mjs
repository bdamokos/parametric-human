// The line of people in children-scenes.mjs. World metres, +Y
// up, seconds. The figures can be of any height.
import { createChannelMixer } from '../../src/solvers/channel-mixer.mjs';
import { evaluateLocomotionPose, measureLegs, planFootsteps } from '../../src/solvers/footstep-pose.mjs';
import { createIdleLife } from '../../src/solvers/idle-life.mjs';

const soft = {
  hip_l: { raise: 5.7 }, hip_r: { raise: 5.7 }, knee_l: { flex: 11.5 }, knee_r: { flex: 11.5 },
  ankle_l: { flex: -5.7 }, ankle_r: { flex: -5.7 },
};
const share = (seed, i, k) => { const x = Math.sin(seed * 311.7 + i * 127.1 + k * 74.7 + 1) * 43758.5453; return x - Math.floor(x); };

// `front` is where the first in line stands once every move is done, and `yaw`
// the way the line faces, in radians, positive to the left. `moves` are the
// seconds at which the first one takes a place forward. The others notice one
// after another. `gap` is the distance between two people, or a list with the
// distance of each figure to the one ahead. The line moves by the distance
// between the first two.
export function planQueue({ figures, front = { x: 0, z: 0 }, yaw = 0, gap = .8, moves = [], seed = 0, restlessness }) {
  if (!Array.isArray(figures) || !figures.length || figures.some(f => !f?.skeleton || !f.setPose)) throw new TypeError('Expected a list of assembled figures');
  const step = typeof gap === 'number' ? gap : gap[1], ahead = [0];
  if (!(step > .2 && step < 3)) throw new RangeError('Expected a gap from 0.2 to 3 m');
  if (moves.some((t, i) => !(t >= 0) || t - (moves[i - 1] ?? -Infinity) < 3)) throw new RangeError('Expected moves in order, at least 3 s apart');
  for (let i = 1; i < figures.length; i++) ahead.push(ahead[i - 1] + (typeof gap === 'number' ? gap : gap[i]));
  const place = (i, k) => {
    const back = ahead[i] + step * (moves.length - k);
    return { x: front.x - Math.sin(yaw) * back, z: front.z - Math.cos(yaw) * back };
  };
  const line = figures.map((figure, i) => {
    const child = figure.meta?.kind === 'child', { skeleton } = figure, legs = measureLegs(skeleton);
    const idle = createIdleLife({ seed: seed + 17 * i, legs, seekable: true, restlessness: restlessness ?? (child ? 3 : 1.8) });
    const mixer = createChannelMixer({ layers: { walk: { priority: 1 } } }), walks = [];
    moves.forEach((t, k) => {
      let at = t;
      for (let j = 1; j <= i; j++) at += .35 + .5 * share(seed, j, k);
      at = Math.max(at, walks.length ? walks.at(-1).until + .3 : 0);
      const plan = planFootsteps({ skeleton, startPos: place(i, k), targetPos: place(i, k + 1), startYaw: -yaw, targetYaw: -yaw,
        stanceWidth: legs.hips.l[0] - legs.hips.r[0], speed: .75, seed: seed + 31 * i + k, ...child && { profile: 'child' } });
      walks.push({ at, until: at + plan.duration, plan });
      mixer.claim('walk', { channels: ['root', 'torso', 'head'], at, fadeIn: 0, until: at + plan.duration });
      mixer.claim('walk', { channels: ['legs'], at, fadeIn: 0, until: at + plan.duration, fadeOut: .4 });
    });
    return { figure, idle, mixer, walks, places: Array.from({ length: moves.length + 1 }, (_, k) => place(i, k)) };
  });
  return { line, yaw, duration: Math.max(0, ...line.flatMap(({ walks }) => walks.map(w => w.until))) };
}

// Pose everybody at one moment. `poses` lists what each one does besides, such
// as a gaze or a bag. Returns who is walking and where each one stands. Run the
// helper driver of each figure afterwards.
export function evaluateQueue({ line, yaw }, t, { poses = [] } = {}) {
  return line.map(({ figure, idle, mixer, walks, places }, i) => {
    const done = walks.filter(w => t >= w.until).length, walk = walks[done], walking = Boolean(walk && t >= walk.at);
    const root = { ...places[done], yaw }, pose = { surfaceY: 0, ...poses[i], root };
    figure.setPose(idle.sample(t, { pose, mixer, layers: { walk: { root, joints: soft } } }).pose);
    if (walking) evaluateLocomotionPose(figure.skeleton, walk.plan, t - walk.at);
    return { walking, place: walking ? null : places[done] };
  });
}
