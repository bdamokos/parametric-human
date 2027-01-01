// Floor geometry and timing, independent of animation state. Lengths in metres,
// times in seconds. Facing +Z, anatomical right is -X. Positive yaw turns right.
import { pregnancyAmounts } from '../shared/pregnancy.mjs';
import { CatmullRomCurve3, Vector3 } from 'three';
import { sampleGait, sampleMotorNoise } from './motor-variability.mjs';
import { EARTH_GRAVITY, floorGravity, resolveGravity } from './gravity.mjs';
import { planArrival } from './walk-arrival.mjs';
import { heelGait } from './heel-gait.mjs';
import { naturalSpeed, walkingProfile } from './walking-profile.mjs';
import { moodyGait, readMood, sharedLean, SPINE } from './walking-mood.mjs';
import { plainSole, readGround, restSole } from './ground.mjs';
import { EDGE, findFootholds, lastStep, standingShift, surveyRoute } from './footstep-route.mjs';
import { grownShare, legOf, typicalWalker } from './walker.mjs';

export const degree = Math.PI / 180;
export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export function smooth(value) {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
}

// How far a bag at the hip makes way for the arms of a walk or run, from 0 to 1. It rises
// once the first foot leaves the ground and is back at 0 when the last one lands. With an
// arm that does not swing the bag stays: the hand may hold its strap.
export const strideShare = ({ steps, armSwing }, time) => steps.length && armSwing && armSwing.left !== false && armSwing.right !== false ? smooth((time - steps[0].lift) / .7) * smooth((steps.at(-1).land - time) / .7) : 0;

export const sign = side => side === 'left' ? 1 : -1;
export const other = side => side === 'left' ? 'right' : 'left';
export const left = angle => new Vector3(Math.cos(angle), 0, Math.sin(angle));
const delta = a => Math.atan2(Math.sin(a), Math.cos(a));
const direction = d => Math.atan2(-d.x, d.z);
const open = angle => angle > 0 ? 'right' : 'left';
const midpoint = (a, b) => a.clone().lerp(b, .5);

function point(value) {
  const { x, z } = value;
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw TypeError('Expected finite floor coordinates {x,z}');
  return new Vector3(x, 0, z);
}

// Solve the bounded least-squares projection onto sum(lengths) = distance.
// KKT: every free variable has the same additive correction. Enumerate counts
// rather than rounding and leaving an awkward partial step at the destination.
function strides(distance, preferred, pace, longest = 1.18) {
  const units = distance / preferred;
  if (units <= 1.10) return [distance];
  let best, cost = Infinity;
  for (let n = 2; n <= 2 + units / .75; ++n) {
    const cruise = n - 2;
    // On very short routes there are gaps between feasible counts. Let the
    // two transition steps absorb these gaps, never the interior strides.
    const lo = Math.max(.35, (units - longest * cruise) / 2);
    const hi = Math.min(longest, (units - .75 * cruise) / 2);
    if (lo > hi) continue;
    const slow = clamp(.72, lo, hi), fast = clamp(.85, lo, hi);
    const edge = clamp(.79 + (units - 1.58 - cruise) / n, slow, fast);
    const middle = cruise ? (units - 2 * edge) / cruise : 1;
    const penalty = 2 * (edge - .79) ** 2 + cruise * (middle - 1) ** 2
      + 4 * (edge - clamp(edge, .72, .85)) ** 2;
    if (penalty < cost) {
      cost = penalty;
      const spare = cruise > 1 ? lastStep(pace) - edge : 0;
      best = Array.from({ length: n }, (_, i) => preferred * (i === n - 1 ? edge + spare : i ? middle - spare / cruise : edge));
    }
  }
  return best;
}

// What the hands push, pull or carry changes the walk along the route. `load`
// takes the distance walked and returns any of: `pace` (share of the free
// speed), `stride` (share of the usual step), `maxStep` (m), `both` (more double support, share of a step), `ahead`
// (hips over the feet, m), `turn` (share of the pelvis and thorax rotation),
// `swing` (share of the arm swing) and `face` (how far the body turns away from
// its line of travel, radians), `width` (share of the usual step width),
// `lateral` (offset of the stepping line, metres to the left) and `stiff` (how
// much less the knee bends in swing, degrees, for weight that the hands carry).
function readLoad(load) {
  if (!load) return null;
  return s => {
    const { pace = 1, stride = 1, maxStep = Infinity, both = 0, ahead = 0, turn = 1, swing = 1, face = 0, width = 1, lateral = 0, stiff = 0 } = load(s) ?? {};
    if (!(pace > 0 && pace <= 1.5 && stride > 0 && stride <= 1.25 && maxStep >= .2 && both >= 0 && both <= .1 && Math.abs(ahead) <= .3 && turn >= 0 && turn <= 1 && swing >= 0 && swing <= 1 && Math.abs(face) <= 1 && width >= .5 && width <= 1.5 && Math.abs(lateral) <= .1 && stiff >= 0 && stiff <= 20))
      throw RangeError('Invalid walking load at ' + s + ' m');
    return { pace, stride, maxStep, both, ahead, turn, swing, face, width, lateral, stiff };
  };
}

// A pack, a box or a baby would pull the trunk over the hips. Whoever walks with
// it leans until trunk, head and arms balance it: they are .678 of the body mass
// (Winter 2009), their centre .38 of a leg length above the hips. With `behind`
// at .22 m that gives the 7.8 and 12.6 degrees of men with a pack of 15 and 30 %
// of their mass (Goh et al. 1998) and the 4 to 5.5 backwards of those with a baby in
// front (Havens et al. 2024). Radians, forwards positive. Metres from the hips.
function carriedLean(carrying, legLength) {
  if (!carrying) return 0;
  let turning = 0, upright = .678 * .38 * legLength;
  for (const { share = 0, behind = .22, above = .3, ...rest } of [carrying].flat()) {
    const [unknown] = Object.keys(rest);
    if (unknown) throw new TypeError('Unknown ' + unknown + ' in carrying. Use share, behind, above');
    if (!(share >= 0 && share <= 1 && Math.abs(behind) <= .6 && above >= 0 && above <= 1)) throw RangeError('Expected carrying as { share: 0 to 1 of the body mass, behind: up to .6 m, above: 0 to 1 m }');
    turning += share * behind;
    upright += share * above;
  }
  return Math.atan2(turning, upright);
}

const longest = (preferred, { stride, maxStep }) => Math.min(preferred * stride, maxStep);

// Even steps in a measure where the longest step allowed is always 1.
function cappedStrides(distance, preferred, load, pace) {
  const n = Math.max(1, Math.ceil(distance / .05)), ds = distance / n, count = [0];
  for (let i = 0; i < n; ++i) count.push(count[i] + ds / longest(preferred, load((i + .5) * ds)));
  let i = 0, at = 0, before = 0;
  return strides(count[n], 1, pace, 1).map((length, k, all) => {
    at += length;
    while (i < n - 1 && count[i + 1] < at) ++i;
    const s = k === all.length - 1 ? distance : (i + (at - count[i]) / (count[i + 1] - count[i])) * ds;
    const advance = s - before;
    before = s;
    return advance;
  });
}

// A straight stroke suffices for most swings. If the chord enters the
// opposite ankle's exclusion disc, take the shorter polar arc around it.
// A radial interpolation stays outside the disc even through a half-turn.
// `close` keeps the foot near the chord, for steps beside something it could
// kick: only as far out as the other ankle needs.
function swingPath(from, to, support, side, passingWidth, close) {
  const a = from.position.clone().sub(support.position);
  const b = to.position.clone().sub(support.position);
  const line = b.clone().sub(a);
  const nearest = a.clone().addScaledVector(line, clamp(-line.dot(a) / (line.lengthSq() || 1)));
  if (Math.min(a.length(), b.length()) < Math.min(.09, .55 * passingWidth) - 1e-8) throw RangeError('Overlapping foot plants');
  const straight = t => from.position.clone().lerp(to.position, t);
  const axis = line.clone().normalize();
  const start = -a.dot(axis), end = b.dot(axis);
  if (start > .2 && end > .2) {
    // When cutting a bend the straight chord can cross the wrong side
    // of the stance leg. Bow it out only near the pass, retaining both
    // longitudinal speed and the correct anatomical side of the support.
    const normal = new Vector3(axis.z, 0, -axis.x);
    if (normal.dot(left(support.yaw)) * sign(side) < 0) normal.negate();
    const offset = passingWidth - a.dot(normal);
    if (offset <= 0) return straight;
    return t => {
      const along = t * (start + end);
      const weight = smooth(along / (start - .15)) * smooth((start + end - along) / (end - .15));
      return straight(t).addScaledVector(normal, weight * offset);
    };
  }
  if (nearest.length() > .135) return straight;
  const angle = direction(a), across = new Vector3(line.z, 0, -line.x).normalize(), room = .15;
  if (across.dot(left(support.yaw)) * sign(side) < 0) across.negate();
  if (close && nearest.dot(across) > .02) return t => {
    const p = a.clone().lerp(b, t), r = p.length();
    return support.position.clone().addScaledVector(p, 1 + Math.max(0, room - r) / r * Math.min(1, 8 * t * (1 - t)));
  };
  let turn = delta(direction(b) - angle);
  if (Math.abs(Math.abs(turn) - Math.PI) < 1e-6) turn = -sign(side) * Math.PI;
  return t => {
    const r = a.length() * (1 - t) + b.length() * t + .035 * Math.sin(Math.PI * t);
    return support.position.clone().addScaledVector(left(angle + t * turn + Math.PI / 2), r);
  };
}

// Human timing laws, fitted at a hip-to-ankle length of 0.82 m. Froude scaling
// carries them to other legs: distance by L, time and speed by sqrt(L).
// Sources, refits and their limits are summarised in docs/solvers.md.
const REFERENCE_LEG = .82;
// Step time on stairs, in level steps at the same person's own pace. With both
// feet on every tread: for the foot that leads and the one that joins it.
const BEAT = { up: 1.24, down: 1.16, lead: 1.6, join: 1.3 }, PAUSE = .06;
const DEFAULT_APA = { walk: .72, adjust: .58, turn: .58 };

// Rest to rest, including a 0.72 s initiation: steady travel plus a start and
// stop cost that saturates after about two metres.
export function walkDuration(distance, legLength, speed, { gravity } = {}) {
  const scale = Math.sqrt(floorGravity(resolveGravity(gravity).vector) / EARTH_GRAVITY);
  if (!scale) return distance ? Infinity : 0;
  return distance / speed + 1.32 * (1 - Math.exp(-distance * REFERENCE_LEG / legLength / .79))
    * Math.sqrt(legLength / REFERENCE_LEG) / scale;
}

// Ceiling on the body speed of a short walk: there is no room to build up
// to the full pace and brake again. 66% at 1 m, 89% at 2 m, 99.6% at 5 m.
export function plateauSpeed(distance, legLength, speed) {
  return speed * (1 - Math.exp(-distance / (1.12 * legLength)));
}

// One-third power law of path curvature (1/m), v ~ k^(-1/3), with a C-infinity
// shoulder so that a gentle bend never exceeds the straight walking speed.
export function curvatureSpeed(curvature, legLength = REFERENCE_LEG) {
  const k = Math.abs(curvature) * legLength / REFERENCE_LEG / .42;
  return Math.max(.45, (1 + k ** 4) ** (-1 / 12));
}

// Mean speed factor between two arc lengths. Integrating time (1/v) over the
// interval keeps a short tight bend from vanishing between two footfalls.
function bend(path, legLength) {
  if (path.straight) return () => 1;
  const n = Math.max(16, Math.ceil(path.length / .025)), ds = path.length / n;
  const heading = [path.heading(0)];
  for (let i = 1; i <= n; ++i) heading.push(heading[i - 1] + delta(path.heading(i / n) - heading[i - 1]));
  const reach = Math.max(1, Math.round(.2 * legLength / ds));
  const elapsed = [0];
  for (let i = 0; i < n; ++i) {
    const a = Math.max(0, i - reach), b = Math.min(n, i + 1 + reach);
    elapsed.push(elapsed[i] + ds / curvatureSpeed((heading[b] - heading[a]) / ((b - a) * ds), legLength));
  }
  const at = s => {
    const x = clamp(s / ds, 0, n), i = Math.min(n - 1, Math.floor(x));
    return elapsed[i] + (elapsed[i + 1] - elapsed[i]) * (x - i);
  };
  return (a, b) => b - a > 1e-9 ? (b - a) / (at(b) - at(a)) : 1;
}

const burdened = (slow, load) => (a, b) => {
  // Mean over time, as for a bend.
  const paces = [1, 3, 5].map(i => load(a + (b - a) * i / 6).pace);
  return slow(a, b) * 3 / paces.reduce((sum, v) => sum + 1 / v, 0);
};

// Pour the available time over the steps of one walk. Every step has a
// comfortable minimum set by how far its foot must swing. The body then
// shares one plateau speed, which is the level that uses up the remainder.
// A short walk therefore peaks low, and a long one fills up to `speed`.
function pace(walk, { transfer, distance, legLength, preferred, speed, slow, advance }) {
  let landed = 0, centre = advance;
  const last = walk.length - 1;
  const ramp = smooth((distance * REFERENCE_LEG / legLength - 2) / 5);
  const items = walk.map((step, i) => {
    const before = landed;
    landed += step.even ?? step.advance;
    const next = (before + landed) / 2, span = [centre, i === last ? distance : next];
    centre = span[1];
    const usual = preferred * (step.stride ?? 1), swing = step.from.position.distanceTo(step.to.position) / usual;
    const edge = Math.min(1 - .12 / Math.max(1, i) ** 2, 1 - .10 / Math.max(1, last - i) ** 2);
    return { step, length: Math.max(0, span[1] - span[0]), slow: slow(Math.max(0, i ? span[0] : 0), span[1]),
      least: usual / speed * ((i && i < last ? .62 : .74) + .16 * Math.min(2, swing)), ease: 1 + (edge - 1) * ramp };
  });
  const seconds = (item, v) => Math.max(item.least, item.length / (v * item.ease));
  const budget = walkDuration(distance, legLength, speed) - DEFAULT_APA.walk;
  // The initiation already contains the first 11% of the opening step.
  const total = v => items.reduce((sum, item, i) => sum + seconds(item, v) * (i ? 1 : 1 - transfer), 0);
  let lo = .05 * speed, hi = plateauSpeed(distance, legLength, speed);
  if (total(hi) < budget) for (let i = 0; i < 48; ++i) {
    const mid = (lo + hi) / 2;
    if (total(mid) > budget) lo = mid; else hi = mid;
  }
  for (const item of items) {
    item.step.slow = item.slow;
    item.step.duration = seconds(item, hi) / item.slow;
  }
  return hi;
}

function route(points) {
  if (points.length === 1) return { length: 0 };
  const path = new CatmullRomCurve3(points);
  path.arcLengthDivisions = 100 * points.length;
  const length = path.getLength();
  return { length, straight: points.length === 2, at: u => path.getPointAt(u), heading: u => direction(path.getTangentAt(u)) };
}

// A small outward foot progression angle during travel. Heading and
// gathering use the route tangents, independently of toe orientation.
function turnOut(step, next) {
  if (step.kind === 'walk' && next?.kind === 'walk')
    step.to.yaw -= (sign(step.side) * 4 + (step.vary?.yaw ?? 0)) * degree * step.roll;
}
const outwards = ({ side, vary, roll }) => (4 + sign(side) * (vary?.yaw ?? 0)) * degree * roll;
// The most one foot turns in towards the other, in walking and in a turn.
const INWARDS = 10 * degree;
// The most a foot opens beside the one that carries, in a bend.
const OPEN = 88 * degree;

// How the ground changes one step. `ledge` is the part of the climb that is a
// real step up or down, and not a slope under the foot.
function meetGround(step, survey, legLength) {
  const { from, to, support } = step, rise = to.rest.height - support.rest.height;
  const reach = support.position.distanceTo(to.position), tilt = (to.rest.along + support.rest.along) / 2;
  step.rise = rise;
  step.ledge = rise - tilt * reach * Math.sign(step.advance || 1);
  step.grade = reach > .1 ? rise / reach : 0;
  step.slip = survey ? survey.slip(step.at) : 0;
  step.sink = to.rest.sink;
  // What the swinging foot itself has to get over, slope aside.
  const own = to.rest.height - from.rest.height - (to.rest.along + from.rest.along) / 2 * from.position.distanceTo(to.position);
  step.edge = clamp(Math.max(Math.abs(step.ledge), Math.abs(own) / 1.7) / (.2 * legLength));
  step.up = smooth(own / (.17 * legLength));
  step.down = smooth(-own / (.17 * legLength));
}

// Each step carries its own gait, so that a walk can turn careful on ice and
// put the ball of the foot down first on stairs.
function gaits({ steps, knots, gait, manner, legLength, speed, caution, distance, preferred, walker, bearing }) {
  knots.forEach(k => { k.gait = gait; });
  steps.forEach((step, i) => {
    const next = steps[i + 1], care = Math.max(caution, step.slip ?? 0, .5 * (step.after ?? 0));
    // Whoever takes shorter steps because they walk slower also moves like it.
    const slower = step.stride < 1 ? step.load.pace : 1;
    let own = care > caution + .01 || slower < 1 ? manner(speed * slower * (1 - .35 * (care - caution)), care) : gait;
    // The hip over a leg that also holds up a load on the other side drops less.
    if (bearing?.drop) own = { ...own, obliquity: own.obliquity * (bearing.drop[step.side] ?? 1) };
    if (step.load) {
      const { both, turn, swing, ahead, stiff } = step.load;
      own = { ...own, transfer: own.transfer + both, pelvis: own.pelvis * turn, thorax: own.thorax * turn, shoulder: own.shoulder * swing, elbow: swing };
      // Arms that carry weight spare the knee as the foot lands. It leaves the
      // floor straighter too, so the heel rises less and the toes still clear.
      if (stiff) own = { ...own, loading: own.loading - .6 * stiff, preSwing: own.preSwing - .45 * stiff, swing: own.swing - stiff, toeOff: own.toeOff - .2 * stiff };
      if (i < steps.length - 1) knots[i + 1].press = ahead;
      if (!i) knots[0].press = ahead;
    }
    if (step.paired) own = { ...own, transfer: own.transfer + PAUSE, soft: own.soft + 8 };
    // Short opening and gathering steps carry less momentum. A full push
    // there would straighten the landing knee as it accepts weight.
    const drive = clamp(Math.min(step.roll / (.95 - .36 * (step.slip ?? 0)), distance / (1.25 * preferred))) ** 4;
    step.gait = own;
    if (walker.weaker?.side === step.side && step.kind === 'walk') {
      const spared = 1 - walker.weaker.strength;
      step.gait = { ...own, loading: own.loading - (own.loading - 7 - own.soft) * .8 * spared, limp: .09 * spared };
    }
    step.strike = own.heelStrike * step.roll;
    // In the middle of a walk a short step still rolls over the ball, and so
    // does the step that opens a turn, as the other foot has to come round.
    const settled = next?.kind === 'walk' && (steps[0].opens || i > 0 && distance > 2.2 * preferred);
    step.push = own.toeOff * (settled ? Math.min(1, .42 + .61 * step.roll) : step.roll * drive);
    if (step.rise !== undefined) {
      const down = smooth(-step.ledge / (.17 * legLength)), up = smooth(step.ledge / (.17 * legLength));
      const steep = clamp(step.grade, -.4, .4);
      // The foot that joins the other on a lower tread comes down on its ball too.
      const ball = step.paired ? step.down : down;
      step.strike = step.strike * (1 - (steep > 0 ? 1.6 : .4) * Math.abs(steep)) * (1 - up) * (1 - ball) + 2 * up - 17 * ball;
      // A leg that climbs from close by needs little push, one from a full step
      // behind more, as far as its toes have room before the riser.
      const leave = smooth(Math.max(0, next?.ledge ?? 0) / (.17 * legLength)), far = smooth((Math.abs(step.advance) / preferred - .6) / .4);
      step.push += (Math.min(step.push, 34 + 14 * far) - step.push) * leave;
      // The foot that only joins the other has no way to make and leaves lower.
      step.push += ((step.paired ? 36 : 46) - step.push) * down;
      // While the body goes down its heel leaves early, or the ankle folds.
      if (down > 0) step.gait = { ...step.gait, pushExponent: step.gait.pushExponent * (1 - .45 * down) };
      // Uphill the heel leaves early and high.
      const uphill = clamp((step.rise - Math.max(0, step.ledge)) / (.12 * legLength)) * step.roll;
      step.push *= 1 + .22 * uphill;
      if (uphill > .01) step.gait = { ...step.gait, pushExponent: step.gait.pushExponent * (1 - .3 * uphill) };
      const edge = Math.max(step.edge, next?.edge ?? 0, steps[i - 1]?.edge ?? 0);
      if (edge > 0) step.gait = { ...step.gait, level: 1 - edge };
      if (step.kind === 'close') step.strike = step.push = 0;
    }
    const k = knots[i + 1];
    k.gait = step.gait;
    if (step.rise === undefined) return;
    // The body follows the middle of the two feet that carry it, stays lower
    // over real steps, leans into a climb, and looks where the feet will go.
    const S = step.grade * step.roll ** .5 || 0, edge = clamp(Math.abs(step.ledge) / (.2 * legLength));
    k.level = (step.to.rest.height + step.support.rest.height) / 2;
    k.dip = .25 * Math.min(Math.abs(step.ledge), .3 * legLength);
    k.lean = S > 0 ? (1 - edge) * Math.min(20, 64 * S) + 15 * edge * Math.min(1, 2 * step.grade) : Math.max(-3, 5 * S);
    k.look = Math.min(20, (step.ledge < 0 ? 18 : 14) * edge + 10 * (step.slip ?? 0) + 60 * Math.abs(step.sink) + 25 * (1 - step.to.rest.support));
    k.edge = Math.max(edge, step.edge);
    // Uphill the hips trail a little, downhill they stay over the lower foot.
    k.ahead = legLength * ((step.ledge > 0 ? -.02 : .06) * edge + (1 - edge) * (S > 0 ? -.5 * S : .1 * Math.tanh(-S / .07)));
    // A ramp asks for the same pull as a stair, over a higher share of its rise.
    k.up = Math.max(0, step.ledge) + 1.1 * Math.max(0, step.rise - Math.max(0, step.ledge));
    k.down = Math.max(0, -step.ledge);
  });
  // The eyes are on what comes a step or two later, and leave it as early.
  const own = knots.map(k => k.look ?? 0);
  if (steps[0]?.rise !== undefined) knots.forEach((k, i) => { k.look = Math.max(...[.55, 1, .95, .6].map((share, n) => share * (own[i + n] ?? 0))); });
  if (steps[0]?.rise !== undefined) knots[0].level = (steps[0].from.rest.height + steps[0].support.rest.height) / 2;
  knots.forEach((k, i) => {
    const a = knots[i - 1], b = knots[i + 1];
    k.climb = a && b && k.level !== undefined ? (b.level - a.level) / (b.time - a.time) : 0;
  });
  // The first and the last knots stand still in the everyday gait.
  if (steps.length) knots[0].gait = steps[0].gait;
}
// A step starts at the landing of the leading foot. The trunk takes another
// two steps to pitch fully into a climb, and stays back onto the lower floor.
// The same foot may lead on every tread. Count the joining steps too, so the
// trunk does not straighten up each time the feet come together.
function stairPosture(steps, knots, seed, variability) {
  const risers = steps.map(s => Math.sign(s.ledge) * smooth((Math.abs(s.ledge) - .06) / .11));
  // A single kerb has no following tread to lean into.
  const flight = risers.map((r, i) => {
    const gap = steps[i].paired ? 2 : 1;
    return r * risers[i - gap] > 0 || r * risers[i + gap] > 0 ? r : 0;
  });
  const noise = (i, channel) => clamp(variability * sampleMotorNoise(i, { seed, channel, slowest: 1 }).value, -2, 2);
  const phase = .1 * noise(0, 75), amplitude = 1 + .26 * noise(0, 76);
  let drift = 0, last = 0, before = 0;
  for (const [i, step] of steps.entries()) {
    const k = knots[i + 1], rise = flight[i];
    const stair = rise || (step.paired ? last : 0);
    if (stair || last || before) {
      const up = (stair || last || before) > 0;
      const share = Math.max(Math.abs(stair), Math.abs(last), Math.abs(before));
      const pitch = up ? .54 * last + (stair ? .46 : .06) * before
        : .8 * last + (stair ? .2 : .65) * before;
      // Slow changes from one step to the next, independent of the nod
      // within a step. Keep quiet standing and the end of a stop at rest.
      drift = .55 * drift + noise(i, 77);
      if (i + 1 < steps.length && step.kind === 'walk') {
        k.lean = (1 - share) * k.lean + (up ? 10 : 4) * pitch + (up ? 2 : 1.65) * Math.abs(pitch) * drift;
        k.nod = pitch * amplitude;
        k.phase = phase;
      }
      if (rise) {
        k.stair = Math.abs(rise);
        k.list = sign(step.side) * rise * (up ? 6.2 : 4.3);
        k.turn = -sign(step.side) * k.stair * (up ? 7 : 3.9) * (step.load?.turn ?? 1);
      }
    } else drift = 0;
    before = last;
    last = stair;
  }
}
// The two feet of a stance in the world, at the end of a walk.
function lastFeet({ legs, feet, plants, mark }, goal, facing, ground) {
  if (plants ? Math.hypot(mark.x - goal.x, mark.z - goal.z) > .02 || Math.abs(delta(mark.yaw + facing)) > .02 : ground)
    throw new RangeError('Plan the stance where the walk ends: planStanding with the same ground and mark { root: { x, z, yaw: -targetYaw } }');
  return Object.fromEntries(['left', 'right'].map(side => {
    if (plants) return [side, { position: point(plants[side].position), yaw: plants[side].yaw }];
    const { x, z, turn } = feet[side], [hipX] = legs.hips[side[0]];
    return [side, { position: goal.clone().addScaledVector(left(facing), hipX + x).add(new Vector3(-Math.sin(facing), 0, Math.cos(facing)).multiplyScalar(z)), yaw: facing - turn * degree }];
  }));
}

// A gait with the shares and amounts by which a load or a heel changes it.
const altered = (gait, by) => by ? Object.fromEntries(Object.entries(gait).map(([key, value]) => [key, value * (by.scale[key] ?? 1) + (by.add[key] ?? 0)])) : gait;

// How to take stairs: as the legs allow, or with both feet on every step. Then
// one foot goes first all the way: `lead`, or else the stronger one up and the
// weaker one down, as physiotherapists teach it.
function readStairs(stairs, weaker) {
  if (stairs === undefined) return null;
  const { pattern, lead, ...rest } = typeof stairs === 'string' ? { pattern: stairs } : stairs ?? {}, [unknown] = Object.keys(rest);
  if (unknown) throw new TypeError(`Unknown ${unknown} in stairs. Use pattern, lead`);
  if (pattern !== 'step-to' || !(lead === undefined || lead === 'left' || lead === 'right')) throw new RangeError("Expected stairs 'step-to' or { pattern: 'step-to', lead: 'left' or 'right' }");
  return up => lead ?? (weaker ? up ? other(weaker.side) : weaker.side : 'right');
}

// Least widths of an adult stance shrink with the legs of a child.
const girth = (legLength, profile) => {
  const grown = grownShare(profile), small = Math.min(1, legLength / REFERENCE_LEG);
  return grown === 1 ? 1 : small + (1 - small) * grown;
};

export function buildPlan({
  legLength, targetPos, startPos = { x: 0, z: 0 }, startYaw = 0, targetYaw,
  leftFoot, rightFoot, weightBias = 0, waypoints = [], armSwing = true,
  profile = 'adult', stanceWidth, pregnancy = 0, stepRoom = 0, enableApa = true, apaDuration,
  headLead = true, speed, stepWidth, walker: abilities, mood: feeling,
  variability: varied, seed = 0, ground: surface, soles, load: burden, carrying, short = 0, standing, toeOut, onward = false, leaves: leaving = onward, gathers = 1, gravity, heels, stairs,
}) {
  const small = girth(legLength, profile), carried = pregnancyAmounts(pregnancy)?.gait;
  // A pregnancy widens and slows what the caller leaves open.
  stanceWidth ??= Math.max(.15 * small, Math.min(legLength * .55, clamp(.25 * legLength, .18 * small, .24) + (carried?.stanceWidthAdd ?? 0)));
  if (!(legLength > 0 && Number.isFinite(legLength)) || !Number.isFinite(startYaw)
    || !(Math.abs(weightBias) <= 1) || !(stanceWidth >= .15 * small && stanceWidth <= legLength * .55))
    throw RangeError('Invalid leg length, yaw, weight bias or stance width');
  const mood = readMood(feeling), variability = varied ?? Math.min(3, mood?.uneven ?? 1);
  // What `carriedLoad` knows of a load beyond its weight. See carried-load.mjs.
  const { loads = carrying, gait: bearing } = carrying ?? {}, raised = heelGait(heels);
  let borne = carriedLean(loads, legLength);
  if (mood) {
    const share = sharedLean(mood.lean, SPINE * borne / degree);
    mood.lean *= share;
    borne *= share;
  }
  if (!(variability >= 0 && variability <= 3)) throw RangeError('Expected variability from 0 to 3');
  if (apaDuration !== undefined && !Number.isFinite(apaDuration)) throw RangeError('Invalid APA duration');
  const field = resolveGravity(gravity);
  const paceScale = Math.sqrt(floorGravity(field.vector) / EARTH_GRAVITY);
  if (paceScale < 1e-3) throw RangeError('Grounded walking requires gravity into the floor');
  // The plan sets the gravity for an age-derived speed.
  const typical = typicalWalker({ legLength, seed, ...profile !== 'adult' && { speed: naturalSpeed(legLength, profile) }, ...abilities, gravity: undefined });
  const walker = paceScale !== 1 && abilities?.speed == null ? { ...typical, speed: typical.speed * paceScale } : typical;
  // The calibrated shape and timing laws use Earth-equivalent speed. Measure
  // the route in metres and scale its clock after building the step geometry.
  speed = speed == null ? walker.speed / paceScale * (mood?.speed ?? 1) * (carried?.speedFactor ?? 1) * (bearing?.pace ?? 1) * (raised?.pace ?? 1) : speed / paceScale;
  if (!(Number.isFinite(speed) && speed > 0)) throw RangeError('Expected positive walking speed');
  const load = readLoad(burden), ground = readGround(surface), caution = 1 - walker.balance;
  soles ??= ground && { left: plainSole(legLength), right: plainSole(legLength) };
  // Step length and cadence both increase with dimensionless speed. Bound
  // the length so the ankle spheres still overlap in double support.
  const manner = (speed, caution) => [bearing, raised].reduce(altered, moodyGait(walkingProfile(legLength, speed, { caution, profile, pregnancy }), mood)), gait = manner(speed, caution);
  const { transfer } = gait, preferred = gait.stepLength * (1 - .18 * caution);
  stepWidth ??= Math.min(stanceWidth, Math.max(.092 * small, clamp(.118 * legLength, .092 * small, .13) * (1 + .5 * caution) * (bearing?.width ?? 1) * (raised?.width ?? 1)) + (carried?.stepWidthAdd ?? 0) + stepRoom * Math.min(1, legLength / REFERENCE_LEG));
  if (!(stepWidth >= .09 * small && stepWidth <= .55 * legLength)) throw RangeError('Invalid step width');
  const walkRadius = (s, variation = 0) => Math.max(.045 * small, stepWidth / 2 * (load?.(s).width ?? 1) * (1 + variation));
  const sideShift = s => load?.(s).lateral ?? 0;
  const passingWidth = Math.max(.135 * small, .17 * legLength);
  const half = stanceWidth / 2;
  const plant = (center, yaw, side, radius = half) =>
    ({ position: center.clone().addScaledVector(left(yaw), sign(side) * radius), yaw });
  const initial = (foot, side) => {
    if (!foot) return plant(point(startPos), startYaw, side);
    const yaw = foot.yaw ?? startYaw;
    if (!Number.isFinite(yaw)) throw RangeError('Invalid foot yaw');
    // Feet that stand turned out say nothing about where the body faces.
    return { position: point(foot.position ?? foot), yaw: startYaw + delta(yaw + sign(side) * (foot.out ?? 0) - startYaw), ...foot.out && { out: foot.out } };
  };
  const feet = { left: initial(leftFoot, 'left'), right: initial(rightFoot, 'right') };
  if (feet.left.position.distanceTo(feet.right.position) < .09 * small) throw RangeError('Overlapping initial stance');
  const origin = midpoint(feet.left.position, feet.right.position);
  const goal = point(targetPos), away = goal.distanceTo(origin) > 1e-8;
  // On real ground the walk starts and stops where both shoes have a foothold.
  const moved = { start: 0, stop: 0 };
  const shift = (stand, along, places) => {
    const by = standingShift({ ground, soles, feet: stand, yaw: along, legLength });
    for (const p of new Set(places)) p.addScaledVector(new Vector3(-Math.sin(along), 0, Math.cos(along)), by);
    return by;
  };
  if (ground && !leftFoot && !rightFoot) moved.start = shift(feet, startYaw, [origin, feet.left.position, feet.right.position]);
  if (ground && !away) goal.copy(origin);
  else if (ground && !standing) {
    const before = waypoints.length ? point(waypoints.at(-1)) : origin, along = Math.atan2(before.x - goal.x, goal.z - before.z);
    const yaw = targetYaw ?? (goal.distanceTo(before) > .55 ? along : startYaw);
    moved.stop = shift({ left: plant(goal, yaw, 'left'), right: plant(goal, yaw, 'right') }, along, [goal]);
  }
  const points = [origin];
  for (const p of [...waypoints.map(point), goal])
    if (p.distanceTo(points.at(-1)) > 1e-8) points.push(p);
  const path = route(points);
  const distance = path.length;
  const heading = distance ? startYaw + delta(path.heading(0) - startYaw) : startYaw;
  // Which foot takes the edges on this way, if the other one has to join it.
  const leader = readStairs(stairs, walker.weaker);
  const rises = leader && ground && distance > 0 && Array.from({ length: 12 }, (_, i) => path.at((i + 1) / 12)).some(p => Math.abs(ground.height(p.x, p.z) - ground.height(origin.x, origin.z)) > EDGE);
  // A small way is one step to any side, or two if a load keeps steps ahead shorter.
  const micro = distance <= .55 + 1e-8 && points.length <= 2 && !(load && distance > 1.15 * load(distance / 2).maxStep && Math.abs(heading - startYaw) < 35 * degree) && !(rises && Math.abs(heading - startYaw) < 35 * degree);
  const finish = targetYaw ?? (distance && !micro ? path.heading(1) : startYaw);
  if (!Number.isFinite(finish)) throw RangeError('Invalid target yaw');
  const turn = delta(finish - startYaw);
  const lateral = goal.clone().sub(origin).dot(left(startYaw));
  const steer = Math.abs(heading - startYaw) > 5 * degree && !micro ? heading - startYaw
    : Math.abs(lateral) > .005 ? -lateral : 0;
  // An opposite final facing is an arrival pivot, not a reason to cross
  // the legs on takeoff. With no steering cue unload the lighter foot.
  const opening = Math.abs(turn) > 20 * degree && turn * steer >= 0 ? turn : steer;
  // Whoever settles into a stance of their own puts the last two feet there. The
  // leg that will carry closes the walk.
  const ends = standing && lastFeet(standing, goal, finish, ground), carries = standing?.habit > 0 ? 'left' : 'right';
  const end = which => ({ position: ends[which].position.clone(), yaw: yaw + delta(ends[which].yaw - yaw) });
  // How far the walk goes until the braking foot is down, which often stands a
  // little ahead of the hips.
  const reach = distance + (ends && distance && !micro ? ends[other(carries)].position.clone().sub(goal).dot(new Vector3(-Math.sin(path.heading(1)), 0, Math.cos(path.heading(1)))) : 0);
  // Nobody is quite symmetric. One arm swings further, one leg steps longer.
  const habit = channel => variability * sampleMotorNoise(0, { seed, channel }).value;
  const uneven = { swing: variability && clamp(.04 + .11 * habit(70), -.25, .25), length: clamp(.011 * habit(71), -.03, .03), time: clamp(.009 * habit(72), -.025, .025) };
  // A weaker leg is spared: less time on it, a shorter step past it, and the
  // trunk over it.
  const spared = walker.weaker && 1 - walker.weaker.strength, unsure = Math.max(0, caution - .12);
  let side = opening ? open(opening) : weightBias < 0 ? 'left' : 'right';
  let wide = Math.abs(heading - startYaw) > 65 * degree;
  // On the way ahead the foot behind goes first, or the first step gets too long.
  if (onward && distance && Math.abs(heading - startYaw) <= (micro ? 30 : 65) * degree) {
    const ahead = feet.left.position.clone().sub(feet.right.position).dot(new Vector3(-Math.sin(heading), 0, Math.cos(heading)));
    const behind = ahead > 0 ? 'right' : 'left';
    if (Math.abs(ahead) > .06 * legLength) {
      // Unless it would have to turn in a lot, as the outer foot of a turn does.
      if (sign(behind) * (micro ? turn : heading - startYaw) > INWARDS + 6 * degree + (feet[other(behind)].out ?? 0)) wide = !micro;
      else side = behind;
    }
  }
  let yaw = startYaw;
  const steps = [];
  // Geometry first. Timing needs the whole route.
  const place = (to, kind, advance = 0, roll = 0, vary = null) => {
    const from = feet[side], support = feet[other(side)];
    const arc = swingPath(from, to, support, side, passingWidth, load);
    const duration = .36 + .14 * Math.min(1, from.position.distanceTo(to.position) / preferred)
      + .08 * Math.abs(to.yaw - from.yaw);
    feet[side] = to;
    yaw = (feet.left.yaw + feet.right.yaw) / 2;
    steps.push({ side, from, to, support, arc, kind, advance, roll, vary, slow: 1, duration,
      knot: { center: midpoint(to.position, support.position), yaw, twist: -sign(side) * roll, swing: 1 + (vary?.swing ?? 0) } });
    side = other(side);
  };
  // The body faces where it is going to, whichever way the feet turn out.
  const stand = kind => {
    place(end(side), kind);
    steps.at(-1).knot.yaw = yaw = finish;
  };
  let track = 0, survey = null, apart = 0;
  const footAt = (s, which, aside = 0) => {
    const u = clamp(s / distance), angle = path.heading(u), at = s >= distance ? goal : path.at(u);
    if (ends && s >= reach) return { x: ends[which].position.x, z: ends[which].position.z, yaw: ends[which].yaw };
    const toes = angle - (s >= distance ? 0 : sign(which) * 4 * degree);
    const p = at.clone().addScaledVector(left(angle), sign(which) * (s >= distance ? half : walkRadius(s)) + aside + (s >= distance ? 0 : sideShift(s)));
    return { x: p.x, z: p.z, yaw: toes };
  };
  // Every foothold of the route on the real surface.
  const able = which => {
    const { strength, knee, ankle } = legOf(walker, which);
    return { strength: clamp(strength / 1.7, .3, 1.15), knee, ankle };
  };
  const arriving = distance => load ? gait.pace * load(distance).pace : gait.pace;
  // How much of the care of a stair someone takes along on to the level.
  const wary = Math.max(.3, clamp(1.3 * (spared || 0) + 1.2 * caution + clamp((1.3 - walker.strength) / .6)));
  const choose = () => {
    survey = surveyRoute(ground, { distance, legLength, at: s => path.at(clamp(s / distance)) });
    return findFootholds({ ground, soles, survey, distance: reach, side, preferred, legLength, caution, wary, pace: arriving(distance), maxStep: load && (s => load(s).maxStep), foot: footAt, leader,
      start: ground.height(origin.x, origin.z),
      legs: { left: able('left'), right: able('right') } });
  };
  const worth = (s, hold, yaw) => {
    const p = footAt(s, hold.side, hold.aside), rest = restSole(soles[hold.side], ground, p.x, p.z, yaw ?? p.yaw, { grow: .012 * legLength / .82 });
    return rest.held && rest.support > hold.rest.support - .03 && Math.abs(rest.height - hold.rest.height) < .03
      && Math.abs(rest.along - hold.rest.along) < .05 && Math.abs(rest.across - hold.rest.across) < .05;
  };
  // How far a foot turns in against the one that carries. Feet that point at
  // each other look like a stumble, so they stop at INWARDS. What turns either
  // foot out later leaves more.
  const inwards = (yaw, which) => sign(which) * (yaw - feet[other(which)].yaw);
  const most = (which, own) => INWARDS + (feet[other(which)].out ?? (steps.at(-1)?.kind === 'walk' ? outwards(steps.at(-1)) : 0)) + own;
  // How far out a foot points where the walk ends.
  const stands = which => ends ? sign(which) * delta(finish - ends[which].yaw) : toeOut?.[which] ?? 0;
  const pivot = (center, facing, stop) => {
    const change = delta(facing - yaw);
    if (Math.abs(change) < 1e-7) return;
    side = open(change);
    const end = yaw + change;
    // The foot on the side of the turn opens and the other one follows round
    // it. No hip opens much past a right angle, so a wide turn takes two goes.
    // Somebody who stands less surely takes smaller ones.
    const from = yaw, goes = Math.ceil(Math.abs(change) / (Math.max(45, 90 - 120 * unsure) * degree) - 1e-9);
    for (let k = 1; k < goes; k++) for (let foot = 0; foot < 2; foot++) place(plant(center, from + k * change / goes, side), 'pivot');
    if (stop && ends) {
      stand('pivot');
      stand('close');
      return;
    }
    place(plant(center, end, side), 'pivot');
    place(plant(center, end, side), 'close');
  };
  if (!distance) pivot(origin, finish, true);
  else {
    // When the goal is behind us, reorient before advancing. Preserve a
    // lateral adjustment as a single opening move and a gather.
    // With `onward` the turn is part of the walk: the foot on that side opens it
    // with a step along the way, and the other one goes past it. In a wider turn
    // that one first comes round beside it, once or twice, and the first foot
    // opens again. The hips never turn far over the foot that carries. From a
    // stand a step gets as long as the body already faces the way, or it is a
    // lunge aside. In queues and groups people make room at once and step out.
    let begun = 0;
    const round = step => { step.comes = Math.min(1, Math.abs(step.to.yaw - step.from.yaw) / (90 * degree)); };
    if (!micro && wide) {
      const angle = Math.abs(heading - yaw) / degree, rounds = angle > 72 ? Math.ceil(angle / Math.max(45, 64 - 90 * unsure)) - 1 : 0;
      if ((onward || leaving && angle > 65) && !ground && distance > (rounds > 1 ? 1.9 : 1.4) * legLength) {
        const from = yaw, change = heading - yaw, way = Math.sign(change) * degree;
        const opens = (to, which, advance, radius) => {
          side = which;
          begun += advance;
          const yaw = from + to * way;
          place(plant(path.at(begun / distance).addScaledVector(left(yaw), sideShift(begun)), yaw, side, radius ?? walkRadius(begun)), 'walk', advance, .2);
          if (steps.length > 1) round(steps.at(-1));
        };
        const first = open(change);
        for (let k = 1; k <= rounds; k++) {
          const there = k * angle / (rounds + 1);
          opens(there - 3, first, (k > 1 ? .5 : .34) * (onward ? 1 : Math.max(.2, Math.cos((angle - there + angle / (rounds + 1) / 2) * degree))) * legLength);
          opens(there + 3, other(first), 0, passingWidth + .02 * small - walkRadius(begun));
        }
        if (!rounds) opens(angle - 10, first, .34 * legLength);
        steps[0].opens = true;
      } else if (angle > 65) pivot(origin, heading);
    }
    let holds = ground && !micro ? choose() : null;
    if (holds) side = holds[0].side;
    const lengths = micro ? Array.from({ length: gathers }, () => distance / gathers) : holds ? holds.map(h => h.advance) : load ? cappedStrides(distance - begun, preferred, s => load(s + begun), arriving(distance)) : strides(reach - begun, preferred, gait.pace);
    // Where nothing else decides it, start with the foot that brings the other
    // one, which will carry, home last.
    if (ends && !opening && !weightBias && !steps.length && (side === carries) === (lengths.length % 2 === 1)) {
      side = other(side);
      const again = holds && choose();
      if (again && again.length === holds.length && again[0].side === side) holds = again;
      else if (holds) side = holds[0].side;
      if (holds) lengths.splice(0, lengths.length, ...holds.map(h => h.advance));
    }
    // No two steps alike. What one step gains the others give back, so the
    // walk still ends on its mark.
    const vary = lengths.map((_, i) => variability && !micro && i && i < lengths.length - 1 ? sampleGait(i, { seed, amount: variability }) : null);
    const odd = i => sign(i & 1 ? other(side) : side);
    const inner = i => i > 0 && i < lengths.length - 1;
    const extra = lengths.map((length, i) => micro ? 0 : length * ((vary[i] ? vary[i].length + odd(i) * uneven.length : 0)
      + (spared && inner(i) ? .12 * spared * ((i & 1 ? other(side) : side) === walker.weaker.side ? 1 : -1) : 0)));
    vary.forEach((v, i) => { if (v) v.duration += odd(i) * uneven.time; });
    const spare = extra.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length - 2);
    const even = [...lengths];
    lengths.forEach((_, i) => { if (extra[i]) lengths[i] += extra[i] - spare; });
    let s = begun;
    for (let i = 0; i < lengths.length; ++i) {
      const hold = holds?.[i];
      if (hold) {
        // Vary the step only where the ground takes it as well.
        const wish = hold.s + (extra[i] ? lengths[i] - hold.advance : 0);
        s = Math.abs(wish - hold.s) < 1e-9 || worth(wish, hold) ? wish : hold.s;
        lengths[i] = s - (i ? track : 0);
      } else s += lengths[i];
      track = s;
      const last = i === lengths.length - 1;
      const u = last ? 1 : clamp(s / distance);
      const tangent = path.heading(u);
      let angle = last && (micro || Math.abs(delta(finish - tangent)) <= 40 * degree) ? finish : micro ? startYaw + turn * u : tangent + (load?.(s).face ?? 0);
      // Toes in only as far as a hip lets them.
      if (micro && Math.abs(turn) > (turn * steer >= 0 ? 65 : onward ? 12 : 45) * degree) angle = startYaw;
      angle = yaw + delta(angle - yaw);
      const turns = to => { if (!hold || worth(s, hold, to)) angle = to; };
      // A foot that would turn in too far goes as far as it may, and the next
      // one opens. Before the last step the inner foot opens for it.
      const wish = angle, leaves = i === lengths.length - 2 && !micro ? delta(finish - path.heading(1)) : 0;
      const rolls = turned => outwards({ side, vary: vary[i], roll: clamp(lengths[i] / (preferred * (load?.(s - lengths[i] / 2).stride ?? 1))) * clamp(Math.cos(turned)) });
      // The foot that ends the walk may go two degrees further, or it would step
      // again for a hair.
      const closes = Math.abs(delta(finish - wish)) < 1e-9;
      const later = turned => last ? closes ? stands(side) + 2 * degree : 0 : micro ? 0 : rolls(turned);
      const eased = INWARDS + stands(other(side)) + rolls(0);
      if (Math.abs(leaves) > eased && Math.abs(leaves) <= 40 * degree && side === open(leaves)) turns(yaw + delta(finish - Math.sign(leaves) * eased - yaw));
      if (inwards(angle, side) > most(side, later(0))) {
        const nearly = feet[other(side)].yaw + sign(side) * most(side, 0);
        turns(feet[other(side)].yaw + sign(side) * most(side, last ? 0 : later(nearly - tangent)));
      }
      if (!micro && inwards(angle, side) < -OPEN) turns(feet[other(side)].yaw - sign(side) * OPEN);
      const held = last && Math.abs(angle - wish) > 1e-9;
      const center = last ? goal.clone() : path.at(u);
      // Gather to the standing width at either end of the route.
      let radius = last || micro ? half : walkRadius(s, vary[i]?.width);
      if (hold) center.addScaledVector(left(tangent), hold.aside);
      if (!last && !micro) center.addScaledVector(left(tangent), sideShift(s));
      const clear = (which, r) => plant(center, angle, which, r).position.distanceTo(feet[other(which)].position) >= .14 * small;
      // A sharp bend or a combined side-step and contrary turn can put the
      // requested landing on the support. Defer that rotation until gathered.
      const settles = last && ends && Math.abs(delta(finish - angle)) < 1e-9 && ends[side].position.distanceTo(feet[other(side)].position) > .09 * small;
      if (!settles && !clear(side, radius)) {
        angle = yaw;
        if (!steps.length) side = center.clone().sub(feet[other(side)].position).dot(left(yaw)) > 0 ? 'left' : 'right';
        // The feet keep taking turns. Land wider, beside the support.
        while (!clear(side, radius) && radius < .6 * legLength) radius += .01;
      }
      const { stride = 1 } = load?.(s - lengths[i] / 2) ?? {}, amplitude = micro ? 0 : clamp(lengths[i] / (preferred * stride))
        * clamp(Math.cos(delta(angle - tangent)));
      // The foot that closes may stop a little behind the other one.
      const gap = last && short && !settles && Math.abs(delta(finish - angle)) < 1e-7 ? new Vector3(-Math.sin(angle), 0, Math.cos(angle)).multiplyScalar(short / 2) : null;
      if (gap) {
        apart = sign(side) * short;
        center.add(gap);
      }
      place(settles ? end(side) : plant(center, angle, side, radius), micro ? 'adjust' : 'walk', lengths[i], amplitude, vary[i]);
      if (begun && i < 2) round(steps.at(-1));
      if (stride !== 1) steps.at(-1).stride = stride;
      // In a small move aside the feet close after every step.
      if (micro && !last) place(plant(center, angle, side, half), 'close');
      if (hold) steps.at(-1).foothold = true;
      // The rhythm comes from the even walk, so a longer step is a faster one
      // and the timing keeps its own measured variation.
      if (extra[i]) steps.at(-1).even = even[i];
      if (last) {
        if (settles) {
          steps.at(-1).knot.yaw = finish;
          stand('close');
        } else if (held) {
          // The next foot opens to where this one could not turn yet, and this
          // one follows. After a hairpin the feet come together first.
          const opens = inwards(wish, side);
          if (opens <= 0 && opens >= -OPEN) for (let k = 0; k < 2; k++) if (ends) stand('close'); else place(plant(goal, wish, side), 'close');
          else place(plant(goal, angle, side), 'close');
          pivot(goal, finish, true);
        } else {
          place(plant(gap ? goal.clone().sub(gap) : goal, angle, side), 'close');
          pivot(goal, finish, true);
        }
      }
    }
  }
  // Where a person stands from the start, one foot can be a little ahead.
  if (!steps.length && !leftFoot && !rightFoot && toeOut && short) {
    apart = short;
    const ahead = new Vector3(-Math.sin(startYaw), 0, Math.cos(startYaw));
    for (const side of ['left', 'right']) feet[side].position.addScaledVector(ahead, sign(side) * short / 2);
  }
  // `toeOut` turns each foot out by its own angle where the walk ends. Heading
  // and gathering have used the feet as if they were straight.
  if (toeOut && !ends) for (const side of ['left', 'right']) if (steps.some(({ to }) => to === feet[side]) || !(side === 'left' ? leftFoot : rightFoot)) feet[side].out = toeOut[side];
  for (const side of ['left', 'right']) for (const foot of new Set([...steps.flatMap(step => step.side === side ? [step.from, step.to] : [step.support]), feet[side]]))
    if (foot.out) foot.yaw -= sign(side) * foot.out;
  if (ground) {
    // Every plant rests on what is really under it. The feet turn out a little
    // before that, so do it here and not at the end.
    for (const [i, step] of steps.entries()) turnOut(step, steps[i + 1]);
    const seen = new Map();
    const settle = (foot, which) => {
      if (!seen.has(foot)) seen.set(foot, Object.assign(foot, { rest: restSole(soles[which], ground, foot.position.x, foot.position.z, foot.yaw) }));
      return foot;
    };
    for (const step of steps) for (const [foot, which] of [[step.from, step.side], [step.to, step.side], [step.support, other(step.side)]]) settle(foot, which);
    for (const which of ['left', 'right']) settle(feet[which], which);
  }
  const kind = !distance ? steps.length ? 'turn' : 'rest' : micro ? 'adjust' : 'walk';
  const rest = { time: 0, center: origin, yaw: startYaw, twist: 0, velocity: new Vector3(), yawRate: 0 };
  // The body falls forward during initiation, never towards a target beside
  // or behind it. A pivot has nowhere to fall and only changes legs.
  const apa = enableApa && steps.length ? { start: 0, rest, side: steps[0].side,
    end: apaDuration === undefined ? DEFAULT_APA[kind] / paceScale : clamp(apaDuration, .55, .85) } : null;
  const ahead = steps[0]?.kind === 'pivot' || !distance ? 0
    : Math.max(0, Math.cos(heading - startYaw)) * Math.min(1, distance / .55);
  // At a very slow pace the first step can last several seconds.
  // Limit the initial lean and its outgoing tangent to that pace.
  const lean = apa ? Math.min(.055 * legLength, .125 * speed) * ahead : 0;
  const first = steps.findIndex(step => step.kind === 'walk');
  let cruise = speed;
  if (first >= 0) {
    const last = steps.findLastIndex(step => step.kind === 'walk');
    cruise = pace(steps.slice(first, last + 2), { transfer, distance, legLength, preferred, speed,
      slow: load ? burdened(bend(path, legLength), load) : bend(path, legLength), advance: first ? 0 : lean });
  }
  // Lifting or lowering the body takes time, whatever the length of the step.
  // Between a low riser and a high one people keep the same beat, and step
  // down a little faster than up.
  if (ground) {
    let at = 0;
    for (const step of steps) {
      step.at = at += step.advance;
      meetGround(step, survey, legLength);
    }
    // Both feet on every tread: whoever needs that also takes the time for it.
    const real = step => Math.abs(step?.ledge ?? 0) > EDGE;
    steps.forEach((step, i) => {
      if (!real(step) && step.edge > .1 && real(steps[i - 1]) && real(steps[i + 1])) steps[i - 1].paired = step.paired = steps[i + 1].paired = true;
    });
    // The manner of a stair lasts for two or three steps beyond it.
    steps.forEach((step, i) => {
      const back = real(step) ? 0 : [1, 2, 3].find(k => real(steps[i - k])) ?? 0;
      step.after = back ? wary * [1, .6, .25][back - 1] : 0;
    });
    const slower = steps.map(step => {
      const S = Math.abs(step.grade), body = Math.abs(step.ledge);
      const stair = smooth(body / .06);
      const steep = (1 - stair) * Math.max(0, S - body / Math.max(.2, step.advance));
      return step.duration * ((1 + 2.6 * steep * steep) * (1 + .18 * step.slip) * (1 + 1.4 * Math.min(.2, step.sink / legLength)) - 1)
        + (step.paired ? 1 : stair) * Math.max(0, preferred / speed * (step.paired ? (stair ? BEAT.lead : BEAT.join) : step.ledge > 0 ? BEAT.up : BEAT.down) - step.duration) + 1.5 * Math.max(0, body - .2);
    });
    // Nobody is back at full pace on the first step after a stair.
    steps.forEach((step, i) => { step.duration += Math.max(slower[i], .55 * (slower[i - 1] ?? 0), .3 * (slower[i - 2] ?? 0), .35 * (slower[i + 1] ?? 0)); step.duration *= 1 + .2 * step.after; });
  }
  // No two treads take the same time. Whoever brings both feet on to each also
  // rests a little longer now and then.
  steps.forEach((step, i) => {
    if (!(step.edge > .1)) return;
    const [beat, rest] = [73, 74].map(channel => clamp(variability * sampleMotorNoise(i, { seed, channel, slowest: 1 }).value, -2, 2));
    step.duration *= 1 + (step.paired ? .045 : .02) * beat + (step.paired && Math.abs(step.ledge) < .06 ? .3 * smooth(rest - .3) : 0);
  });
  for (const step of steps) {
    // A foot that comes round takes longer.
    if (step.comes) step.duration *= 1 + .3 * step.comes;
    if (step.comes || step.kind === 'pivot') step.duration *= 1 + unsure;
    if (step.vary) step.duration *= 1 + step.vary.duration;
    if (spared && step.kind === 'walk') step.duration *= 1 + (step.side === walker.weaker.side ? .15 : -.15) * spared * step.roll;
    step.duration /= paceScale;
    delete step.even;
  }
  // `settle` is where the first step takes over. Its own double support is
  // the tail of the initiation, so that toe-off falls exactly on apa.end.
  // Keep the preparatory shift ahead of the first swing even if an
  // entire double-support interval would outlast the preparation.
  let time = apa ? apa.end - Math.min(transfer * steps[0].duration, .38 * apa.end) : 0;
  if (apa) {
    apa.settle = time;
    // Shift over the standing foot, 42% of the way out from the midline.
    apa.shift = clamp(.21 * steps[0].from.position.distanceTo(steps[0].support.position), .030, .055);
  }
  const forward = new Vector3(-Math.sin(startYaw), 0, Math.cos(startYaw));
  const knots = [apa ? { ...rest, time, center: origin.clone().addScaledVector(forward, lean) } : rest];
  if (ground && !steps.length) knots[0].level = (feet.left.rest.height + feet.right.rest.height) / 2;
  let walked = 0;
  for (const step of steps) {
    const { duration, knot } = step;
    if (load) step.load = load(clamp(walked += step.advance, 0, distance));
    step.start = time;
    step.end = time + duration;
    const both = transfer + .05 * Math.max(0, (step.slip ?? 0) - caution) + (step.load?.both ?? 0) + (step.paired ? PAUSE : 0);
    step.lift = time + both * duration;
    step.land = step.end - both * duration;
    time = step.end;
    knots.push({ ...knot, time });
    delete step.knot;
  }
  if (apa) steps[0].lift = apa.end; // exact, whatever the rounding above
  // Body path through the centres of double support. Share derivatives
  // between adjacent cubic segments, with zero speed at the two rests.
  knots.forEach((k, i) => {
    const a = knots[i - 1], b = knots[i + 1];
    k.velocity = a && b ? b.center.clone().sub(a.center).divideScalar(b.time - a.time) : new Vector3();
    k.yawRate = a && b ? (b.yaw - a.yaw) / (b.time - a.time) : 0;
  });
  // t^3 of travel: still for the first instants, then 0.2 m/s at toe-off.
  if (apa) knots[0].velocity = forward.clone().multiplyScalar(3 * lean / apa.settle);
  if (!ground) for (const [i, step] of steps.entries()) turnOut(step, steps[i + 1]);
  gaits({ steps, knots, gait, manner, legLength, speed, caution, distance, preferred, walker, bearing });
  if (ground && steps.some(s => Math.abs(s.ledge) > .06)) stairPosture(steps, knots, seed, variability);
  const arrival = steps.length ? planArrival({ steps, knots, legLength, paceScale, goal: ends ? undefined : goal }) : null;
  const beat = steps.reduce((sum, s) => sum + s.duration, 0) / Math.max(1, steps.length);
  return { kind, apa, cruise: cruise * paceScale, beat, headLead, walker, ground, soles, gait, arrival, uneven, carriedLean: borne, ...bearing && { bearing },
    ...!field.earth && { gravity: field.vector, tempo: 1 / paceScale }, ...loads && { carrying: loads },
    startFoot: steps[0]?.side ?? null, ...leader && { stairs: 'step-to' }, legLength, preferred, speed: speed * paceScale, stanceWidth, stepWidth, weightBias,
    armSwing, distance, standing, steps, knots, duration: arrival?.end ?? time, startPos: origin, targetPos: goal, moved, targetYaw: finish, feet, apart };
}
