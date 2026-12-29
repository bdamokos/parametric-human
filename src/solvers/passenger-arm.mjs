// The arm that has hold of a pole, a rail or a strap through a whole ride: where
// its elbow is, how it lets go and how it comes back. The elbow follows one path
// that is chosen when the ride is planned, so that it never jumps.
// Metres, seconds, radians. Method: docs/passengers.md.
import { Quaternion, Vector3 } from 'three';
import { armChain } from './hand-ik.mjs';
import { clamp, smooth } from './footstep-plan.mjs';
import { gravity } from './push-force.mjs';
import { table } from './rolling.mjs';

const { rig, request, setup, bodyAxes, collar, circle, bender, obstacles, clearance } = armChain;
// Elbow angles that are considered, and how far the hand can hold on further out
// along its rail, as shares of the arm.
const ANGLES = 36, OUT = [0, .08, .16, .24], HZ = 30;
// One look stands for at most this share of a second. The price of a radian that the
// elbow turns within a second, and of a whole arm that the hand goes out, and how many
// seconds even out a change of mind.
const LOOK = 1 / 3, TURN = .05, SLIDE = 6, ASIDE = 9, EVEN = .22;
// Seconds in which an arm that lost its hold comes down, in which the way it was going
// dies out, and in which its fingers open. How far the elbow bends more on the way down
// and up again, in radians: a hand passes close to the body, not on a wide arc.
const FALL = .75, ALONG = .07, OPEN = .12, FOLD = 1.1;
// A strap that nobody holds swings like a pendulum, with this damping.
const SWING = .16;

// What each angle of the elbow costs at one moment, with the figure posed. The angles
// count from `frame.from`, which goes along with the arm from the last moment without turning
// about it. The arm's own reference spins when the hand passes over the shoulder.
function costs(skeleton, side, target, radius, out, frame) {
  const r = rig(skeleton), g = request(r[side[0]], target);
  setup(r, [g], false);
  const axes = bodyAxes(r), body = obstacles(r, axes, {});
  g.radius = radius;
  collar(g, axes);
  const c = circle(g, g.position, axes), at = bender(g, c, axes), hint = target.elbowPole.clone().sub(c.centre), wanted = Math.atan2(hint.dot(c.tangent), hint.dot(c.p));
  if (!out.length) {
    if (frame.axis) frame.from.applyQuaternion(new Quaternion().setFromUnitVectors(frame.axis, c.axis)); else frame.from = c.p.clone();
    frame.axis = c.axis.clone();
  }
  const first = Math.atan2(frame.from.dot(c.tangent), frame.from.dot(c.p));
  for (let i = 0; i < ANGLES; i++) {
    const angle = first + 2 * Math.PI * i / ANGLES, { elbow, strain, w, effort } = at(angle), near = Math.max(0, .02 - clearance(elbow, c.wrist, body, radius) / g.length);
    out.push(1 - Math.cos(angle - wanted) + .02 * effort + 12 * near + 900 * near * near + 30 * strain + 40 * w.excess * w.excess);
  }
}

// The path of the elbow and of the hand along its rail. `pose(t)` poses the
// body, `target(out)` gives the hand with its hold so far out, and `busy(t)` is
// the share of the moments that need a look. Null for the time in which the hand has no hold.
export function planElbow({ human, hold, duration, radius, pose, target, busy, held }) {
  const wide = hold.type === 'pole' ? [0] : OUT, moments = [], step = 2 * Math.PI / ANGLES, states = ANGLES * wide.length, frame = {};
  for (let i = 0, n = Math.ceil(duration * HZ); i <= n; i++) {
    const t = Math.min(duration, i / HZ);
    if (!held(t) || i && i < n && i % Math.round(1 / busy(t))) continue;
    pose(t);
    const list = [];
    for (const out of wide) { costs(human.skeleton, hold.hand, target(out), radius, list, frame); }
    for (let j = 0; j < states; j++) list[j] += ASIDE * wide[Math.floor(j / ANGLES)];
    moments.push({ t, list, from: frame.from.clone(), axis: frame.axis });
  }
  if (!moments.length) return { way: () => new Vector3(0, -1, 0), out: () => 0 };
  // The cheapest way through all moments.
  let total = Float64Array.from(moments[0].list, x => x * LOOK);
  const back = [];
  for (let k = 1; k < moments.length; k++) {
    const gap = moments[k].t - moments[k - 1].t, next = new Float64Array(states), from = new Int16Array(states), weight = Math.min(gap, LOOK), most = gap > 1 / HZ + 1e-6 ? ANGLES / 2 : 5;
    for (let j = 0; j < states; j++) {
      const o = Math.floor(j / ANGLES), a = j % ANGLES;
      let best = Infinity;
      for (let q = Math.max(0, o - 1); q <= Math.min(wide.length - 1, o + 1); q++) for (let d = -most; d <= most; d++) {
        const i = q * ANGLES + (a - d + ANGLES) % ANGLES, c = total[i] + (TURN * (d * step) ** 2 + SLIDE * (wide[o] - wide[q]) ** 2) / gap;
        if (c < best) [best, from[j]] = [c, i];
      }
      next[j] = best + moments[k].list[j] * weight;
    }
    total = next; back.push(from);
  }
  const path = [total.indexOf(Math.min(...total))];
  for (const from of back.reverse()) path.unshift(from[path[0]]);
  // Between the angles of the grid lies the bottom of the costs.
  let last = null;
  const angles = path.map((j, k) => {
    const { list } = moments[k], base = j - j % ANGLES, [a, b, c] = [-1, 0, 1].map(d => list[base + (j + d + ANGLES) % ANGLES]), curve = a + c - 2 * b, angle = step * (j % ANGLES + (curve > 1e-9 ? clamp((a - c) / (2 * curve), -.5, .5) : 0));
    return last = last === null ? Math.atan2(Math.sin(angle), Math.cos(angle)) : last + Math.atan2(Math.sin(angle - last), Math.cos(angle - last));
  });
  const outs = path.map(j => wide[Math.floor(j / ANGLES)]), n = Math.ceil(duration * HZ) + 1, read = (values, even = EVEN) => {
    let k = 0;
    const list = Array.from({ length: n }, (_, i) => {
      const t = i / HZ;
      while (k < moments.length - 2 && moments[k + 1].t < t) k++;
      const a = moments[k], b = moments[k + 1] ?? a;
      return values[k] + ((values[k + 1] ?? values[k]) - values[k]) * (b === a ? 0 : clamp((t - a.t) / (b.t - a.t)));
    });
    const near = Math.round(even * HZ);
    return table(list.map((_, i) => { let sum = 0, all = 0; for (let d = -near; d <= near; d++) { const w = (1 - (d / (near + 1)) ** 2) ** 2; sum += w * list[clamp(i + d, 0, n - 1)]; all += w; } return sum / all; }), 1 / HZ);
  };
  const turn = read(angles), [from, axis] = ['from', 'axis'].map(name => { const [x, y, z] = ['x', 'y', 'z'].map(key => read(moments.map(m => m[name][key]), ALONG)); return t => new Vector3(x(t), y(t), z(t)).normalize(); });
  // Which way the elbow points from the line between shoulder and hand.
  return { way: t => from(t).applyAxisAngle(axis(t), turn(t)), out: read(outs) };
}

const quintic = x => { const u = clamp(x); return u * u * u * (10 + u * (6 * u - 15)); };

// How much of the arm belongs to the hold at time t: 1 while the hand has it, and 0
// while it hangs free. An arm that lost its hold keeps the share `up` of how it was
// then. `fingers` close last, and `open` spreads them on the way.
export function graspAt(releases, t) {
  for (const now of releases) if (t > now.lift && !(now.hold && t >= now.hold)) {
    const { lift, reach, hold } = now, u = reach === null ? 0 : clamp((t - reach) / (hold - reach)), gone = t - lift, up = 1 - smooth(gone / FALL), arm = quintic(u / .92);
    return { held: false, from: now, up, gone, fold: 4 * FOLD * (up * (1 - up) * (1 - arm) + arm * (1 - arm)), trunk: quintic(u), arm, fingers: Math.max(1 - smooth(gone / OPEN), smooth((u - .78) / .22)), open: Math.max(smooth(gone / OPEN) * (1 - smooth(gone / FALL)) * .6, smooth(u / .35) * (1 - smooth((u - .78) / .22))), way: u };
  }
  return { held: true, arm: 1, trunk: 1 };
}

// The bones of an arm from the collarbone to the fingertips.
const chains = new WeakMap();
function chainOf(skeleton, side) {
  if (!chains.has(skeleton)) chains.set(skeleton, {});
  const own = chains.get(skeleton);
  return own[side] ??= (() => {
    const arm = [], fingers = [], rest = new Map();
    skeleton.bones.forEach((b, i) => {
      if (!(b.name.endsWith('_' + side[0]) && /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/.test(b.name))) return;
      const digit = /^(thumb|index|middle|ring|pinky)/.test(b.name);
      (digit ? fingers : arm).push(b);
      if (digit) { const up = skeleton.bones.indexOf(b.parent), local = skeleton.boneInverses[up].clone().multiply(skeleton.boneInverses[i].clone().invert()); rest.set(b, new Quaternion().setFromRotationMatrix(local.extractRotation(local))); }
    });
    return { arm, fingers, rest };
  })();
}
export const readArm = (skeleton, side) => { const { arm, fingers } = chainOf(skeleton, side); return [arm, fingers].map(list => list.map(b => b.quaternion.clone())); };

// Between the free arm `free`, as `readArm` gives it, the arm as it lost its hold, which
// goes on for a moment the way it went, and the arm with its hold, as the figure has it
// now. `lost` is what `readArm` gave then, and `step` seconds before.
export function blendArm(skeleton, side, free, { lost, before, step }, { arm: share, up, gone, fold, fingers, open }) {
  const chain = chainOf(skeleton, side), q = new Quaternion(), turn = new Quaternion(), on = ALONG * (1 - Math.exp(-gone / ALONG)) / step;
  chain.arm.forEach((b, i) => {
    turn.copy(lost[0][i]).multiply(q.copy(before[0][i]).invert());
    if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
    const half = Math.acos(Math.min(1, turn.w)), size = half > 1e-6 ? Math.sin(half * on) / Math.sin(half) : on;
    turn.set(turn.x * size, turn.y * size, turn.z * size, Math.cos(half * on)).normalize().multiply(lost[0][i]);
    b.quaternion.copy(q.copy(free[0][i]).slerp(turn, up).slerp(b.quaternion, share));
  });
  // The elbow bends the way it does in both poses.
  const k = chain.arm.findIndex(b => b.name.startsWith('lowerarm_') && b.name.length === 10), fore = chain.arm[k], along = fore.position.clone().normalize(), hand = chain.arm.find(b => b.name === 'hand_' + side[0]).position.clone().normalize();
  const hinge = [free, lost].reduce((sum, list) => sum.add(along.clone().cross(hand.clone().applyQuaternion(list[0][k]))), new Vector3());
  if (hinge.lengthSq() > 1e-6) fore.quaternion.premultiply(q.setFromAxisAngle(hinge.normalize(), fold));
  chain.fingers.forEach((b, i) => { b.quaternion.copy(q.copy(free[1][i]).slerp(chain.rest.get(b), .8 * open).slerp(share ? b.quaternion : lost[1][i], fingers)); });
  chain.arm[0].updateWorldMatrix(false, true);
}

// A strap that swings by itself after the hand let go of it, as how far its end
// is off from below its rail. `from` is where it was then.
export function swingStrap({ length }, motion, duration, releases) {
  const step = 1 / 240, w2 = gravity / length, lists = { x: [0], z: [0] };
  for (const key of ['x', 'z']) for (let i = 0, x = 0, v = 0; i < duration * 240; i++) {
    v += step * (-w2 * x - 2 * SWING * Math.sqrt(w2) * v - (motion(i * step)[key] ?? 0));
    x += step * v;
    if (i % 4 === 3) lists[key].push(x);
  }
  const read = { x: table(lists.x, 4 * step), z: table(lists.z, 4 * step) }, damped = Math.sqrt(w2 * (1 - SWING ** 2));
  return t => {
    const now = releases.findLast(r => t >= r.lift), out = new Vector3(read.x(t), 0, read.z(t));
    if (now?.from) { const u = t - now.lift, left = Math.exp(-SWING * Math.sqrt(w2) * u) * (Math.cos(damped * u) + SWING / Math.sqrt(1 - SWING ** 2) * Math.sin(damped * u)); out.x += left * (now.from.x - read.x(now.lift)); out.z += left * (now.from.z - read.z(now.lift)); }
    return out.clampLength(0, .8 * length);
  };
}
