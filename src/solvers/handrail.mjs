// A hand on a rail beside the route. A loose hand slides along with the body. A
// hand that holds stays where it is while the body passes, lets go and takes
// the next hold. See docs/walking.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { poseWalk } from './footstep-pose.mjs';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';
import { giveBack, lend } from './loan.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { needsSupport, railTreads, railUse } from './handrail-habits.mjs';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = x => { const t = clamp(x); return t * t * (3 - 2 * t); };
const Y = new Vector3(0, 1, 0), STEP = 1 / 30;
const DEG = 180 / Math.PI, AHEAD = .3, CURL = 8, SLANTS = [30, 45, 60, 80].map(a => a / DEG), WINGS = [0, .5, 1], ROLLS = [-50, -25, 0, 25, 50].map(a => a / DEG);
// Joints to skin, as shares of the length of the palm.
const PALM = .275, THUMB = .15;
// How far out the elbow of a folded arm turns. Further, it would meet a wall
// 5 cm behind the rail. Beside a body that a hand keeps up with it stays close.
const WIDE = .55, CLOSE = .25;
// Shoulder to wrist, as a share of the arm: at the start of a hold with the
// elbow bent by some 50 degrees, at arm's length, and folded as far as an elbow
// goes with ease.
const EASY = .88, FAR = .98, FOLD = .36;
// The same as the hand first comes to a rail that climbs: near the body, where
// the rail is still low.
const NEAR = .84;
// How far back the upper arm goes in a hold up a stair.
const BACK = 40 / DEG;
// How far ahead of the shoulder the last hold up a stair ends, in arm lengths.
const LEAVE = .55;
// Joint-space release from the last hold: back-angle limit at release, forward
// lift-off and inward-lowering via poses, blend into swing, and coast decay.
const RELEASE_BACK = 37 / DEG, RELEASE_LIFT = .15, RELEASE_CLEAR_AT = .13, RELEASE_CLEAR = .21, RELEASE_FREE_AT = .26, RELEASE_OUT = .58, RELEASE_DECAY = .06;
// How far the grip opens while the hand slides to the next hold.
const GIVE = .4;
// How open a sliding hand is where no step loads it, and the time in seconds in
// which it slows down on a slope.
const LOOSE = .5, SLOW = .18;
// How much of its speed a loaded hand gives up on a descent, and the cap on its
// advance between loads (in metres a second).
const STAND = .42, LINGER = .28, FASTEST = 1.05;
// The least drop from the shoulder to the rail, in arm lengths: beside the body
// and half an arm further on.
const DROP = { beside: .33, ahead: .12 };
// A loosened hand keeps its fingers bent, the little finger most.
const TRAIL = [.85, .8, .72, .62];
// Degrees in the two outer joints of fingers that lie loosely over the rail, and
// in all three of a hand that hangs, from the forefinger to the little finger.
const DRAPE = [[14, 6], [17, 7], [20, 8], [23, 9]], HANG = [[14, 20, 9], [19, 25, 11], [23, 29, 13], [27, 32, 14]];
// The little finger closes first and the forefinger last, in seconds.
const WAVE = [.06, .02, -.02, -.06];
// What it costs a loaded hand to lie along the rail and not across it.
const ACROSS = .5;
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];

// A rail as straight pieces, measured along its length.
function measure(points) {
  if (!Array.isArray(points)) throw new TypeError('Expected points, the centre line of the rail');
  const list = points.map(p => p.isVector3 ? p.clone() : Array.isArray(p) ? new Vector3(...p) : new Vector3(p.x, p.y, p.z));
  if (list.length < 2 || !list.every(p => Number.isFinite(p.lengthSq()))) throw new TypeError('Expected two or more rail points');
  const at = [0];
  for (let i = 1; i < list.length; i++) at.push(at[i - 1] + list[i].distanceTo(list[i - 1]));
  if (!(at.at(-1) > .1)) throw new RangeError('Expected a rail longer than 0.1 m');
  return { list, at, length: at.at(-1) };
}
function pointAt({ list, at }, s) {
  let i = 1;
  while (i < at.length - 1 && at[i] < s) i++;
  return list[i - 1].clone().lerp(list[i], (s - at[i - 1]) / (at[i] - at[i - 1]));
}
// Corners are rounded for the wrist, which cannot turn at once.
const along = (rail, s) => pointAt(rail, Math.min(rail.length, s + .06)).sub(pointAt(rail, Math.max(0, s - .06))).normalize();
function nearest({ list, at }, p) {
  let best = Infinity, where = 0;
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], d = list[i].clone().sub(a), flat = d.x * d.x + d.z * d.z;
    const u = flat > 1e-9 ? clamp(((p.x - a.x) * d.x + (p.z - a.z) * d.z) / flat) : 0;
    const gap = Math.hypot(a.x + u * d.x - p.x, a.z + u * d.z - p.z);
    if (gap < best - 1e-9) { best = gap; where = at[i - 1] + u * (at[i] - at[i - 1]); }
  }
  return { s: where, gap: best };
}

const line = new Vector3(), toward = new Vector3();
// How far a point is from the centre line, corners included.
function clear({ list }, p) {
  let best = Infinity;
  for (let i = 1; i < list.length; i++) {
    line.subVectors(list[i], list[i - 1]); toward.subVectors(p, list[i - 1]);
    // The ends count as if the rail went on.
    const u = toward.dot(line) / line.lengthSq();
    best = Math.min(best, toward.addScaledVector(line, -clamp(u, i > 1 ? 0 : -9, i < list.length - 1 ? 1 : 9)).length());
  }
  return best;
}
// Between two entries of a list of numbers.
function read(list, x) {
  const at = clamp(x, 0, list.length - 1), i = Math.max(0, Math.min(list.length - 2, Math.floor(at)));
  return list[i] + ((list[i + 1] ?? list[i]) - list[i]) * (at - i);
}

// Everything the rail poses: collarbone, upper arm, forearm and hand, then all
// other joints that hang on them, from the blade to the fingertips.
const linksOf = (skeleton, key) => {
  const links = arm(skeleton, key);
  links[0].traverse(b => { if (b.isBone && !links.includes(b)) links.push(b); });
  return links;
};
const arm = (skeleton, side) => ['clavicle', 'upperarm', 'lowerarm', 'hand'].map(n => skeleton.getBoneByName(n + '_' + side));

export function planHandrail({ skeleton, route, points, radius = .02, side, grip: style, rail: policy = 'hold', body, seed = 0, variability = 1 } = {}) {
  if (!skeleton || !route?.steps) throw new TypeError('Expected a skeleton and a planned route');
  if (!(radius >= .01 && radius <= .04)) throw new RangeError('Expected a rail radius from 0.01 to 0.04 m');
  if (side !== undefined && side !== 'left' && side !== 'right') throw new RangeError('Expected the left or right hand');
  if (style !== undefined && style !== 'slide' && style !== 'hold') throw new RangeError("Expected the grip 'slide' or 'hold'");
  if (!(variability >= 0 && variability <= 3)) throw new RangeError('Expected variability from 0 to 3');
  const rail = measure(points), flight = railTreads(route, rail);
  const use = railUse({ steps: flight, walker: route.walker, stairs: route.stairs }, policy, seed);
  const pickup = use.from > 1 ? Math.ceil(flight[use.from - 1].lift / STEP) : 0;
  const finish = use.to < flight.length ? Math.ceil(flight[use.to - 1].land / STEP) : Infinity;
  giveBack(skeleton);
  const saved = skeleton.bones.map(b => [b, b.position.clone(), b.quaternion.clone()]);
  const n = Math.ceil(route.duration / STEP) + 1, walks = body ? time => body(time) : (time, arms) => poseWalk(skeleton, route, time, { arms }), pose = i => walks(Math.min(route.duration, i * STEP), false);
  const shoulders = { l: [], r: [] }, hips = [];
  for (let i = 0; i < n; i++) {
    pose(i);
    hips.push(skeleton.getBoneByName('thigh_l').getWorldPosition(new Vector3()).lerp(skeleton.getBoneByName('thigh_r').getWorldPosition(new Vector3()), .5));
    for (const k of ['l', 'r']) shoulders[k].push(skeleton.getBoneByName('upperarm_' + k).getWorldPosition(new Vector3()));
  }
  const near = k => shoulders[k].reduce((sum, p) => sum + nearest(rail, p).gap, 0);
  const key = side ? side[0] : near('l') < near('r') ? 'l' : 'r', path = shoulders[key];
  const [, , lower, wrist] = arm(skeleton, key), scale = lower.getWorldScale(new Vector3()).x;
  const size = scale * (skeleton.getBoneByName('middle_01_' + key)?.position.length() ?? .09);
  const length = scale * (lower.position.length() + wrist.position.length());
  const forward = nearest(rail, path.at(-1)).s >= nearest(rail, path[0]).s ? 1 : -1;
  const plan = { side: key === 'l' ? 'left' : 'right', key, rail, radius, size, length, forward, use, holds: [] };
  const sure = !needsSupport(route.walker, policy === 'auto' && flight.some(s => s.ledge < 0), route.stairs);
  const support = policy === 'auto' && !sure;
  const lastRiser = flight.at(-1);
  // The foot behind may still be a tread below or above the landing.
  const joined = lastRiser && (route.steps[route.steps.indexOf(lastRiser) + 1] ?? lastRiser);
  const landed = support && joined ? Math.ceil(joined.land / STEP) * STEP : 0;
  // No two holds are alike: from -1 to 1.
  const vary = (count, channel) => variability * clamp(.6 * sampleMotorNoise(count, { seed, channel, slowest: 1 }).value, -1, 1);
  plan.loads = loads(route, hips.map(p => p.y), sure, vary);
  const last = i => Math.min(n - 1, i), middle = i => shoulders.l[last(i)].clone().lerp(shoulders.r[last(i)], .5);
  const beside = i => nearest(rail, path[last(i)]).s;
  const reach = (i, s) => grip(plan, s, middle(i)).wrist.distanceTo(path[last(i)]) / length;
  const climbs = forward * (rail.list.at(-1).y - rail.list[0].y) > .2 * rail.length;
  const descends = forward * (rail.list.at(-1).y - rail.list[0].y) < -.2 * rail.length;
  plan.descends = descends;
  // Slide through a limited span, or when the walker needs continuous
  // support. A fixed grip needs time to let go and reach ahead again.
  const slides = (style ?? (climbs && !support && !pickup && finish === Infinity ? 'hold' : 'slide')) === 'slide';
  // Only a hand that holds on the way down needs a folded elbow so far out.
  plan.wide = climbs || slides ? CLOSE : WIDE;
  // The way up leaves time for a hold taken with the elbow well bent. On the way
  // down the arm has to stretch for it.
  const far = () => climbs ? EASY + .05 * vary(plan.holds.length, 90) : FAR;
  const ahead = i => {
    const s = beside(i), body = middle(i), easy = far();
    let d = (climbs ? 1 : .8) * length;
    while (d > -.2 * length && !(reach(i, s + forward * d) < easy)) d -= .04 * length;
    const to = clamp(s + forward * d, .05, rail.length - .05);
    // Not across the body.
    if (pointAt(rail, to).sub(body).dot(path[last(i)].clone().sub(body).setY(0)) < 0) return null;
    return reach(i, to) < easy + .01 ? to : null;
  };
  // Up a stair the hand stays until the elbow is well behind the body.
  // Down a stair and on the level it lets go before the elbow goes far back.
  const passed = (i, s, part = sure ? .04 : .17) => forward * (s - beside(i)) < part * length;
  const backEst = (i, s) => {
    const { wrist, run } = grip(plan, s, middle(i)), to = wrist.clone().sub(path[last(i)]);
    const horiz = run.setY(0);
    if (horiz.lengthSq() > 1e-9) horiz.normalize(); else horiz.set(0, 0, 1);
    return Math.acos(Math.min(1, to.length() / length)) - Math.atan2(to.dot(horiz), -to.y);
  };
  const pulled = (i, s) => backEst(i, s) > BACK + .08 * vary(plan.holds.length, 91);
  const spent = (i, s) => climbs ? pulled(i, s) : passed(i, s), tired = (i, s) => spent(i, s) || reach(i, s) > FAR + .01 || reach(i, s) < FOLD;
  // How the hand lies on the rail: the slant and roll a wrist can keep longest.
  const ways = SLANTS.flatMap(slant => ROLLS.flatMap(roll => WINGS.map(wing => ({ slant, roll, wing }))));
  const settle = (from, s) => {
    let end = from;
    while (end < n - 1 && !tired(end, s)) end++;
    const options = ways.map(way => ({ ...way, end, worst: 0 }));
    for (let i = from; i <= end; i = i < end ? Math.min(end, i + 3) : end + 1) {
      pose(i);
      for (const o of options) {
        if (o.end < i) continue;
        const held = hold(skeleton, plan, grip(plan, s, middle(i), o), o.wing), error = held.orientationError;
        if (error > .05 || held.positionError > .001) o.end = Math.max(from, i - 3);
        else o.worst = Math.max(o.worst, error);
      }
    }
    const cost = o => (end - o.end) * STEP * 4 + o.worst * 4 + 1.5 * Math.abs(o.slant - SLANTS[2]) + .6 * Math.abs(o.roll) + .3 * o.wing;
    return options.reduce((a, b) => cost(b) < cost(a) ? b : a);
  };
  // A hold at arm's length may end as soon as the body sways. Then take a nearer one.
  const take = (i, s) => {
    let best;
    for (let near = 0; near < 4; near++) {
      const at = s - forward * .05 * near;
      if (near && spent(i, at)) break;
      const way = settle(i, at);
      if (!best || way.end > best.end + 2) best = { ...way, s: at };
      if (best.end >= n - 1 || spent(best.end, best.s)) break;
    }
    return best;
  };
  // How a sliding hand turns on its way, so that the wrist never runs out: the
  // cheapest path through what is comfortable at each moment and near to the last.
  const stroll = (from, at) => {
    const keys = [], turned = (a, b) => Math.abs(a.slant - b.slant) + Math.abs(a.roll - b.roll) + .5 * Math.abs(a.wing - b.wing);
    const farEnd = forward > 0 ? rail.length - .08 : .08;
    for (let i = from; i < n && i <= finish + 3; i += 4) {
      const s = at(i);
      // On a descent keep going until the hand reaches the bottom end of the rail,
      // even if a low rail made it stay beside the shoulder.
      const done = descends
        ? forward * (s - farEnd) >= 0 && passed(i, s, .08)
        : passed(i, s, 0);
      // Stopping here would end the slide at the *previous* sample.
      if (done && (i - 4) * STEP >= landed) break;
      pose(i);
      const last = keys.at(-1);
      keys.push(ways.map(o => {
        const { orientationError: error, positionError: miss } = hold(skeleton, plan, grip(plan, s, middle(i), o), o.wing);
        const own = 8 * Math.max(0, error - .02) + 400 * miss + (plan.loads.length ? ACROSS : .1) * Math.abs(o.slant - SLANTS[2]) + .12 * Math.abs(o.roll) + .06 * o.wing;
        const prev = last?.reduce((a, b) => a.sum + turned(a.o, o) < b.sum + turned(b.o, o) ? a : b);
        return { o, prev, bad: error > .26 || miss > .005, sum: own + (prev ? prev.sum + turned(prev.o, o) : 0) };
      }));
    }
    const path = [];
    for (let k = keys.at(-1)?.reduce((a, b) => a.sum < b.sum ? a : b); k; k = k.prev) path.unshift(k);
    const start = path.findIndex(k => !k.bad);
    if (start < 0) return null;
    // Do not drop the rest of a descent over a single tight sample; require two
    // consecutive bad samples before ending the slide early.
    let stop = -1;
    for (let k = start + 1; k < path.length; k++) {
      if (path[k].bad && (k + 1 >= path.length || path[k + 1].bad || !descends)) { stop = k; break; }
    }
    const mean = key => (_, i) => { let sum = 0; for (let k = -2; k <= 2; k++) sum += path[clamp(i + k, 0, path.length - 1)].o[key]; return sum / 5; };
    const [slant, roll, wing] = ['slant', 'roll', 'wing'].map(key => path.map(mean(key)));
    return { from: from + 4 * start, end: from + 4 * (stop < 0 ? path.length - 1 : stop - 1), way: time => { const x = (time / STEP - from) / 4; return { slant: read(slant, x), roll: read(roll, x), wing: read(wing, x) }; } };
  };
  const MOVE = Math.round(.55 / STEP), REACH = Math.round(.8 / STEP), COME = Math.round(.65 / STEP), HOLD = Math.round(.4 / STEP);
  const shortestHold = Math.ceil(.25 / STEP), shortestMove = Math.ceil((climbs ? .4 : .25) / STEP);
  // A hand moves on while both feet carry the body, and holds while one does.
  // Someone sure of foot who climbs uses the whole reach of the arm instead.
  const both = route.steps.map((step, i) => [i ? route.steps[i - 1].land : 0, step.lift]);
  // A short way takes it less time than a long one. Up a stair there is time, on
  // the way down the rail drops out of reach.
  const [least, more, most] = climbs ? [.3, .4, sure ? .6 : .5] : [.2, .7, sure ? .6 : .4];
  const moving = (s, on) => clamp(least + more * Math.abs((ahead(Math.round(on / STEP)) ?? s) - s), climbs ? .4 : .25, most);
  const span = ([a, b], s) => {
    const middle = (a + b) / 2, half = moving(s, middle + (climbs ? .28 : .2)) / 2;
    return [middle - half, middle + half].map(t => Math.round(t / STEP));
  };
  const onwards = (i, end, s) => {
    if (climbs && sure) return [end, end + Math.round(moving(s, end * STEP + .5) / STEP)];
    const all = both.filter(([a, b]) => (a + b) / 2 / STEP > i && a / STEP < end + 10).map(pair => span(pair, s)).filter(([out, on]) => out <= end && forward * ((ahead(on) ?? s) - s) > .05);
    return all.findLast(([out]) => out >= i + HOLD && (climbs || !passed(out, s, .25))) ?? all.findLast(([out]) => out >= i + HOLD) ?? all.findLast(([out]) => out >= i + 8);
  };
  // The last hold ends beside the body, where the arm hangs down, and with both
  // feet down for someone who needs it. Up a stair the shoulder is close above
  // the rail, and the hand leaves while the elbow is still beside the body.
  const leaving = (i, end, s) => {
    for (let j = climbs ? i + HOLD : i; j < end; j++) if (passed(j, s, climbs ? LEAVE : .25)) end = j;
    const pair = !sure && both.findLast(([a]) => a / STEP <= end && a / STEP >= i + 5);
    return pair ? Math.min(end, Math.round((pair[0] + pair[1]) / 2 / STEP)) : end;
  };
  let i = use === 'off' ? n : Math.max(MOVE, pickup), s = null;
  // Take hold as soon as the body has come close enough.
  for (; i < n; i++) if ((s = ahead(i)) !== null && !passed(i, s)) break;
  const bounded = finish < Infinity, partial = bounded || pickup > 0, reachable = i < n && i < finish;
  let free = 0;
  // Up a stair a hand reaches ahead and holds while the body comes after it.
  // Elsewhere a loose hand runs along, pausing inside the reachable, low-elbow
  // band whenever a step down loads the rail.
  if (slides && i < n) {
    const avg = (list, half) => list.map((_, j) => { let sum = 0; for (let k = -half; k <= half; k++) sum += list[clamp(j + k, 0, n - 1)]; return sum / (2 * half + 1); });
    // It slows down towards an end of the rail and does not stop dead.
    const ease = d => (d + Math.hypot(d, .1)) / 2, within = s => clamp(rail.length - .05 - ease(rail.length - .05 - (.05 + ease(s - .05))), .05, rail.length - .05);
    const even = avg(avg(path.map((_, j) => beside(j)), 8), 8);
    // Safe reach and elbow-height envelope along the signed travel direction.
    const uHi = [], uLo = [];
    for (let j = 0; j < n; j++) {
      const sNom = within(even[j] + forward * AHEAD * length);
      const uMin = forward * clamp(beside(j) - forward * (descends ? .14 : .04) * length, .05, rail.length - .05);
      let uTop = forward * sNom;
      if (reach(j, forward * uTop) > .93) {
        let bestU = uTop, bestR = reach(j, forward * uTop);
        for (let u = uTop; u >= uMin - 1e-6; u -= .02 * length) {
          const r = reach(j, clamp(forward * u, .05, rail.length - .05));
          if (r < bestR) { bestR = r; bestU = u; }
          if (r <= .93) { bestU = u; break; }
        }
        uTop = bestU;
      }
      let uBot = uTop;
      const runH = along(rail, clamp(forward * uTop, .05, rail.length - .05)).multiplyScalar(forward).setY(0);
      if (runH.lengthSq() > 1e-9) runH.normalize(); else runH.set(0, 0, 1);
      // Keep the hand leading the hip so the elbow stays calm beside the trunk.
      const uBackFloor = forward * clamp(even[j] + forward * .06 * length, .05, rail.length - .05);
      for (let u = uTop; u >= uBackFloor - 1e-6; u -= .02 * length) {
        const sCand = clamp(forward * u, .05, rail.length - .05);
        const r = reach(j, sCand);
        if (r > .94 || r < FOLD + .08) break;
        if (backEst(j, sCand) > 18 / DEG) break;
        const behindHip = hips[j].clone().sub(pointAt(rail, sCand)).dot(runH);
        if (behindHip > -.02) break;
        uBot = u;
      }
      uHi.push(uTop);
      uLo.push(Math.min(uTop, uBot));
    }
    const hi = avg(uHi, 4), lo = avg(uLo, 4).map((v, j) => Math.min(v, hi[j]));
    // On a slope without steps, slow gently as a foot lets the body down.
    const slows = plan.loads.length ? [] : route.steps.flatMap(({ lift, land }, j) => {
      const [a, b] = [lift, land].map(t => last(Math.round(t / STEP))), k = last(Math.round((lift + .7 * (land - lift)) / STEP));
      const by = path[a].y - path[b].y < .05 ? 0 : clamp((sure ? .3 : .75) + (sure ? .6 : .25) * vary(j, 92));
      return by > .1 ? [{ at: k * STEP, by, brake: .7 * by * SLOW * (even[last(k + 1)] - even[Math.max(0, k - 1)]) / 2 / STEP }] : [];
    });
    let line;
    if (plan.loads.length) {
      // Pause during each load while staying strictly inside [lo, hi], then
      // glide forward smoothly between loads without outrunning reach.
      const share = sure ? LINGER : STAND, u = new Array(n);
      u[0] = hi[0];
      for (let j = 0; j < n - 1; j++) {
        const lw = loadAt(plan.loads, (j + .5) * STEP);
        const bodyStep = Math.max(0, hi[j + 1] - hi[j]);
        const room = smooth((u[j] - lo[j]) / .07);
        const slowStep = bodyStep * (1 - share * lw * room);
        const catchStep = Math.min(FASTEST * STEP, Math.max(0, hi[j + 1] - u[j]) * .35);
        const step = slowStep * lw + Math.max(bodyStep, catchStep) * (1 - lw);
        u[j + 1] = clamp(u[j] + step, lo[j + 1], hi[j + 1]);
      }
      const sm = avg(avg(u, 2), 2);
      line = sm.map((v, j) => clamp(forward * clamp(v, lo[j], hi[j]), .05, rail.length - .05));
    } else {
      const lag = j => slows.reduce((sum, { at, brake }) => { const x = (j * STEP - at) / SLOW; return sum - brake * x * Math.exp(-x * x / 2); }, 0);
      line = even.map((s, j) => clamp(forward * clamp(forward * within(s + forward * AHEAD * length + lag(j)), lo[j], hi[j]), .05, rail.length - .05));
    }
    const at = j => line[last(j)];
    i = Math.max(i, REACH);
    while (i < n && (reach(i, at(i)) > .965 || (!descends && passed(i, at(i), 0)))) i++;
    const slide = stroll(i, at);
    if (slide && slide.end - slide.from >= 10) {
      const { from, end, way } = slide;
      plan.holds.push({ s: at(from), line, way,
        firm: time => plan.loads.length ? loadAt(plan.loads, time) : Math.max(0, ...slows.map(({ at, by }) => by * smooth(1.5 - Math.abs(time - at) / SLOW / 1.6))),
        touch: from * STEP, from: from * STEP, move: Math.min(from, REACH) * STEP, until: end < n - 1 ? end * STEP : Infinity });
    }
    i = n;
  }
  // The hand comes to the rail beside the walking body, glides on with it and
  // stops where the first hold can last longest.
  const glide = (first, near = NEAR) => {
    const ways = [];
    const even = path.map((_, j) => beside(j)).map((_, j, list) => { let sum = 0; for (let k = -6; k <= 6; k++) sum += list[clamp(j + k, 0, n - 1)]; return sum / 13; });
    for (let on = first + 9; on < Math.min(n - 1, first + 36) && on + shortestHold <= finish; on += 3) {
      const most = ahead(on), shift = [0];
      if (most === null) continue;
      for (let j = on; j > Math.max(MOVE, pickup, first - 6); j--) shift.push(shift.at(-1) + (even[j] - even[j - 1]) * (1 - smooth((j - 1 - on) * STEP / .5 + 1)));
      for (let to = most, touch = on; forward * (to - beside(on)) > .1 * length && touch > first; to -= forward * .03) {
        touch = on - Math.max(0, shift.findIndex((by, j) => { const s = to - by; return j + 1 === shift.length || s < .05 || s > rail.length - .05 || reach(on - j - 1, s - (shift[j + 1] - by)) > near; }));
        let end = on;
        while (end < n - 1 && end < finish && !tired(end, to)) end++;
        if (on - touch > 6) ways.push({ on, to, touch, stay: end - on, late: Math.max(0, touch - first - 6), shift });
      }
    }
    // The wrist may tire before the arm does.
    const worth = ({ stay, late }) => stay - 2 * late - 3 * Math.max(0, HOLD - stay);
    const best = ways.sort((a, b) => worth(b) - worth(a)).slice(0, 6).find(({ on, to, stay }) => take(on, to).end - on > .75 * stay);
    if (!best) return near < far() ? glide(first, near + .06) : null;
    return { ...best, line: Array.from({ length: n }, (_, j) => -best.shift[clamp(best.on - j, 0, best.on - best.touch)]) };
  };
  const lead = climbs && i < n && glide(i);
  if (lead) { i = lead.on; s = lead.to; }
  while (i < n && i + shortestHold <= finish) {
    if (plan.holds.length && i - free > 2 * MOVE) break;
    if (s === null) { s = ahead(++i); continue; }
    const { slant, roll, wing, end, s: at } = take(i, s);
    // A hold too short to be one: reach again a little later.
    if (end < n - 1 && end - i < (partial ? shortestHold : 5)) { s = ahead(i += 2); continue; }
    const span = onwards(i, end, at);
    let [out, on] = span ?? [end, end + Math.round(moving(at, end * STEP + .4) / STEP)];
    // Work back from the requested last tread if the usual regrip would
    // leave too little time to close the hand. Keep room for both holds
    // and a reach between them.
    if (on + shortestHold > finish && finish - i >= 2 * shortestHold + shortestMove) {
      on = finish - shortestHold;
      out = Math.max(i + shortestHold, Math.min(end, on - Math.round(moving(at, on * STEP) / STEP)));
    }
    const next = end < n - 1 && on + shortestHold <= finish ? ahead(on) : null, stays = next === null || forward * (next - at) < .05;
    const glides = lead && !plan.holds.length, touch = glides ? lead.touch : i, from = i * STEP;
    // Only make room for a regrip once the next hold has proved viable.
    // If every candidate is too brief, keep the current hold to its limit.
    if (plan.holds.length) plan.holds.at(-1).until = free * STEP;
    plan.holds.push({ s: at, slant, roll, wing, touch: touch * STEP, from, move: (plan.holds.length ? i - free : Math.min(touch, glides ? COME : REACH)) * STEP,
      ...glides && { line: lead.line.map(by => at + by), way: () => ({ slant, roll, wing }), firm: time => smooth((time - from + .25) / .3) },
      until: end < n - 1 ? end * STEP : Infinity });
    if (stays) break;
    free = out; i = on; s = next;
  }
  // Skip a brief extra hold on the landing unless it still helps with
  // the last riser. Keep that tread covered when the hand can reach it.
  for (let final; (final = plan.holds.at(-1)) && final.slant !== undefined && final.until < Infinity; plan.holds.pop()) {
    // A fixed grip after a late pickup can be the only reachable contact.
    // Use its reach limit and let the requested end cut it short if needed.
    if (partial) break;
    final.until = STEP * leaving(Math.round(final.from / STEP), Math.round(final.until / STEP), final.s);
    if (lastRiser && final.from < lastRiser.land && plan.holds.at(-2)?.until < lastRiser.lift) break;
    if (!climbs || !sure || plan.holds.length < 2 || final.s < rail.length - .1 || final.until - final.from > (HOLD + .5) * STEP) break;
  }
  // No first or last touch that would end as soon as it began.
  if (plan.holds.length > 1 && plan.holds[0].until - plan.holds[0].from < (partial ? .25 : lead ? .26 : .3)) {
    plan.holds.shift();
    plan.holds[0].move = Math.min(plan.holds[0].touch, REACH * STEP);
  }
  if (plan.holds.length > 1 && Math.min(plan.holds.at(-1).until, route.duration) - plan.holds.at(-1).from < (partial ? .25 : .3)) plan.holds.pop();
  if (bounded && plan.holds.length) {
    const end = plan.holds.at(-1);
    end.until = Math.min(end.until, finish * STEP);
    if (end.until - end.touch < .25) plan.holds.pop();
  }
  if (plan.holds.length) {
    // The hand comes to the first hold and leaves the last one with the body.
    const first = plan.holds[0], end = plan.holds.at(-1), when = t => path[last(Math.round(t / STEP))].clone();
    first.shoulder = when(first.touch);
    end.shoulderAfter = when(Math.min(end.until, route.duration));
    // The fingers close round the rail until they touch it.
    const curl = (h, j, s, way) => {
      pose(j);
      const target = grip(plan, s, middle(j), way);
      hold(skeleton, plan, target, way.wing);
      return close(skeleton, plan, target);
    };
    for (const h of plan.holds) {
      const j = last(Math.round(h.touch / STEP));
      if (!h.line) { h.curl = curl(h, j, h.s, h); continue; }
      h.curls = [];
      for (let k = j; k < last(Math.round((h.slant === undefined ? h.until : h.from) / STEP)) + CURL; k += CURL) h.curls.push(curl(h, last(k), h.line[last(k)], h.way(last(k) * STEP)));
    }
    const transition = entering => {
      // The free swing starts from the caller's arm, including the fingers
      // and, when arm swing is disabled, the caller's resting shoulder.
      for (const [b, , q] of saved) b.quaternion.copy(q);
      planTransition(skeleton, route, walks, plan, beside, climbs, descends, entering, landed);
    };
    if (end.until < Infinity) transition(false);
    if (pickup) transition(true);
  }
  for (const [b, p, q] of saved) { b.position.copy(p); b.quaternion.copy(q); }
  skeleton.bones[0].updateWorldMatrix(true, true);
  // A reachable window can still be too short to close a hand. Its
  // duration says nothing about the height of the rest of the rail.
  const tooBrief = (pickup || bounded) && reachable && !plan.holds.length;
  const wrong = use !== 'off' && !tooBrief && misfit(plan, path);
  if (wrong) throw new RangeError(wrong);
  return plan;
}

function armBack(skeleton, key, run) {
  const arm = skeleton.getBoneByName('lowerarm_' + key).getWorldPosition(new Vector3())
    .sub(skeleton.getBoneByName('upperarm_' + key).getWorldPosition(new Vector3())).normalize();
  const horiz = run.clone().setY(0);
  if (horiz.lengthSq() > 1e-9) horiz.normalize(); else horiz.set(0, 0, 1);
  return Math.atan2(-arm.dot(horiz), -arm.y);
}

function releaseGap(skeleton, { key, rail, radius, size }) {
  const at = b => new Vector3().setFromMatrixPosition(b.matrixWorld);
  const wrist = at(skeleton.getBoneByName('hand_' + key)), elbow = at(skeleton.getBoneByName('lowerarm_' + key));
  const p = new Vector3();
  let seg = Infinity, tip = Infinity, flesh = Infinity;
  // The sleeve widens just above the wrist. Sample down the forearm at
  // intervals narrower than the rail, and across the fan of metacarpals.
  for (let i = 0; i <= 16; i++) {
    const girth = size * (.35 + .16 * smooth(i / 4));
    flesh = Math.min(flesh, clear(rail, p.copy(wrist).lerp(elbow, i / 16)) - radius - girth);
  }
  for (const f of FINGERS) {
    const b2 = skeleton.getBoneByName(f + '_02_' + key), b3 = skeleton.getBoneByName(f + '_03_' + key);
    if (!b2 || !b3) continue;
    const p2 = at(b2), p3 = at(b3);
    if (f !== 'thumb') {
      const knuckle = at(skeleton.getBoneByName(f + '_01_' + key));
      for (const u of [.25, .5, .75, 1]) {
        const girth = size * (.30 - .09 * u);
        flesh = Math.min(flesh, clear(rail, p.copy(wrist).lerp(knuckle, u)) - radius - girth);
      }
    }
    for (const p of [p2, p2.clone().lerp(p3, .5), p3]) seg = Math.min(seg, clear(rail, p) - radius);
    tip = Math.min(tip, clear(rail, p.copy(b3.position).multiplyScalar(.8).applyMatrix4(b3.matrixWorld)) - radius);
  }
  return { seg, tip, flesh };
}

// Use exactly the same joint path for clearance checks and playback.
function releasePose(links, free, { held, vel, lift, clear }, dt) {
  const tau = RELEASE_DECAY * Math.tanh(dt / RELEASE_DECAY);
  // Match the velocity of the hold before the new arc accelerates.
  const u = clamp(dt / RELEASE_LIFT), wLift = u ** 3 * (10 + u * (6 * u - 15));
  const wClear = smooth((dt - RELEASE_CLEAR_AT) / RELEASE_CLEAR);
  const wFree = smooth((dt - RELEASE_FREE_AT) / (RELEASE_OUT - RELEASE_FREE_AT));
  const turn = new Quaternion();
  links.forEach((b, j) => {
    b.quaternion.copy(held[j]).multiply(turn.setFromAxisAngle(vel[j].axis, vel[j].rate * tau))
      .slerp(lift[j], wLift).slerp(clear[j], wClear).slerp(free[j], wFree);
  });
  links[0].updateWorldMatrix(true, true);
}

function realElbowFlex(links) {
  const sh = links[1].getWorldPosition(new Vector3()), el = links[2].getWorldPosition(new Vector3()), wr = links[3].getWorldPosition(new Vector3());
  return Math.acos(clamp(el.clone().sub(sh).normalize().dot(wr.clone().sub(el).normalize()), -1, 1));
}

// Work outwards from contact. Letting go, the hand lifts and rolls in
// towards the body before falling into the swing. For a pickup on the
// stairs solve the same motion backwards, against the earlier walking poses.
function planTransition(skeleton, route, walks, plan, beside, climbs, descends, entering, landed) {
  const { key, rail, radius, size, forward } = plan, links = linksOf(skeleton, key);
  const idx = entering ? 0 : plan.holds.length - 1, end = plan.holds[idx], direction = entering ? -1 : 1;
  const works = plan.loads.length > 0, still = end.slant !== undefined;
  const rest = links.map(b => b.quaternion.clone());
  const pose = (t, arms = false) => {
    links.forEach((b, j) => b.quaternion.copy(rest[j]));
    walks(t, arms);
  };
  const at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3());
  const besideAt = t => beside(Math.round(clamp(t, 0, route.duration) / STEP));
  const poseHeld = (t, until) => {
    const prevUntil = end.until;
    end.until = until;
    pose(clamp(t, 0, route.duration));
    skeleton.bones[0].updateWorldMatrix(true, true);
    const from = at('upperarm_l').lerp(at('upperarm_r'), .5), shoulder = at('upperarm_' + key);
    const sRel = end.line ? read(end.line, clamp(t, end.touch, until) / STEP) : end.s;
    const way = end.way ? end.way(clamp(t, end.touch, until)) : end;
    const target = grip(plan, sRel, from, way);
    const open = works ? WAVE.map(late => opening(plan, idx, t, late)) : new Array(4).fill(ease(plan, idx, t));
    const result = hold(skeleton, plan, target, way.wing);
    const curl = curlOf(end, t);
    const { preThumb, preFinger } = unroll(plan, idx, t);
    const apart = Math.max(open[1], preThumb);
    bend(skeleton, plan, curl, result, open, apart, 0, .55 * preFinger);
    if (preThumb > 0) spare(skeleton, plan, preThumb);
    links[0].updateWorldMatrix(false, true);
    end.until = prevUntil;
    return { s: sRel, target, shoulder, curl, back: armBack(skeleton, key, target.run), qs: links.map(b => b.quaternion.clone()) };
  };
  const velOf = (tRel, held) => {
    const eps = entering ? .01 : Math.min(.01, Math.max(1e-4, tRel - end.touch));
    const prev = poseHeld(tRel - direction * eps, entering ? end.until : tRel);
    return held.qs.map((q1, j) => {
      const dq = prev.qs[j].clone().invert().multiply(q1).normalize();
      if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
      const half = Math.acos(clamp(dq.w, -1, 1)), sin = Math.sin(half);
      const axis = sin > 1e-8 ? new Vector3(dq.x / sin, dq.y / sin, dq.z / sin) : new Vector3(1, 0, 0);
      return { axis, rate: Math.min(8, 2 * half / eps) };
    });
  };
  const findPair = (tRel, held, vel) => {
    const timeAt = dt => clamp(tRel + direction * dt, 0, route.duration);
    const tLift = timeAt(.12), tClear = timeAt(.24);
    // 1. Forward lift-off: just high enough to clear the rail and open digits,
    // advancing forward with a loose wrist (no stiff flat hover).
    pose(tLift);
    skeleton.bones[0].updateWorldMatrix(true, true);
    const freeLift = links.map(b => b.quaternion.clone()), lifts = [];
    const sCatchLift = clamp(besideAt(tLift) + forward * .08, 0, rail.length);
    const uLiftBase = entering ? forward * held.s - .09 : Math.max(forward * held.s + .03, Math.min(forward * held.s + .38, forward * sCatchLift));
    // Keep the wrist on the body's side of the rail as the palm rolls
    // off it. Moving the wrist directly over it sweeps the cuff through it.
    for (const h of [.02, .035, .05, .08, .12]) for (const aside of [-.5 * size, -size]) {
      const sAt = clamp(forward * uLiftBase, 0, rail.length);
      const runAt = along(rail, sAt).multiplyScalar(forward);
      const upAt = Y.clone().addScaledVector(runAt, -Y.dot(runAt)).normalize();
      const wrist = pointAt(rail, sAt)
        .addScaledVector(upAt, radius + PALM * size + h)
        .addScaledVector(held.target.out, aside);
      const fDir = runAt.clone().addScaledVector(upAt, .06).addScaledVector(held.target.out, .18).normalize();
      const pNorm = upAt.clone().negate().addScaledVector(held.target.out, -.2).normalize();
      const cand = { ...held.target, wrist, fingerDir: fDir, palmNormal: pNorm };
      links.forEach((b, j) => b.quaternion.copy(freeLift[j]));
      links[0].updateWorldMatrix(false, true);
      const res = hold(skeleton, plan, cand, 0);
      if (res.positionError > .018) continue;
      bend(skeleton, plan, held.curl, res, [1, 1, 1, 1], 1, .7, .23);
      spare(skeleton, plan, 1);
      links[0].updateWorldMatrix(false, true);
      lifts.push({ qs: links.map(b => b.quaternion.clone()), back: armBack(skeleton, key, held.target.run), h, aside });
    }
    // 2. Forward & down clearing pose: a hand's width inside the rail, dropping
    // straight into a relaxed hanging arc without hovering over the rail.
    pose(tClear);
    skeleton.bones[0].updateWorldMatrix(true, true);
    const freeClear = links.map(b => b.quaternion.clone()), clears = [];
    const shClear = at('upperarm_' + key);
    const sCatchClear = clamp(besideAt(tClear) + forward * .10, 0, rail.length);
    const uClearBase = entering ? forward * held.s - .20 : Math.max(forward * held.s + .08, Math.min(forward * held.s + .44, forward * sCatchClear));
    for (const h of [-.05, -.01, .02, .07, .12]) for (const ahead of [0, .09]) for (const inward of [1.45, 1.9]) {
      const sAt = clamp(forward * (uClearBase + ahead), 0, rail.length);
      const runAt = along(rail, sAt).multiplyScalar(forward);
      const upAt = Y.clone().addScaledVector(runAt, -Y.dot(runAt)).normalize();
      const basePt = pointAt(rail, sAt);
      // If the shoulder has walked past the end of the rail, let the clearing
      // hand glide forward alongside it instead of pinning behind at the post.
      const past = Math.max(0, shClear.clone().sub(basePt).dot(runAt) + .04);
      const wrist = basePt.addScaledVector(runAt, Math.min(.35, past))
        .addScaledVector(upAt, radius + PALM * size + h)
        .addScaledVector(held.target.out, -(radius + inward * size));
      const slack = runAt.clone().addScaledVector(held.target.out, -.2).addScaledVector(Y, -.32).normalize();
      // Keep the palm flat enough while crossing inward so the pinky edge clears the rail.
      const besideF = frame(slack, held.target.out.clone().multiplyScalar(-.38).addScaledVector(upAt, -.92));
      const cand = { ...held.target, wrist, fingerDir: new Vector3(1, 0, 0).applyQuaternion(besideF), palmNormal: new Vector3(0, 1, 0).applyQuaternion(besideF) };
      links.forEach((b, j) => b.quaternion.copy(freeClear[j]));
      links[0].updateWorldMatrix(false, true);
      const res = hold(skeleton, plan, cand, 0);
      if (res.positionError > .018) continue;
      bend(skeleton, plan, held.curl, res, [1, 1, 1, 1], 1, 1);
      spare(skeleton, plan, 1);
      links[0].updateWorldMatrix(false, true);
      clears.push({ qs: links.map(b => b.quaternion.clone()), back: armBack(skeleton, key, held.target.run), h, ahead, inward });
    }
    const checks = [.02, .04, .06, .09, .12, .16, .20, .24, .28, .33, .39, .46].filter(dt => entering || tRel + dt <= route.duration + 1e-6);
    const checkPoses = checks.map(dt => {
      pose(timeAt(dt), dt > RELEASE_FREE_AT);
      skeleton.bones[0].updateWorldMatrix(true, true);
      return { dt, free: links.map(b => b.quaternion.clone()), pos: skeleton.bones.map(b => b.position.clone()), bones: skeleton.bones.map(b => b.quaternion.clone()) };
    });
    let best = null, fallback = null;
    for (const lf of lifts) for (const cl of clears) {
      let minSeg = Infinity, minTip = Infinity, minFlesh = Infinity, maxBack = Math.max(lf.back, cl.back);
      const release = { held: held.qs, vel, lift: lf.qs, clear: cl.qs };
      for (const cp of checkPoses) {
        skeleton.bones.forEach((b, k) => { b.position.copy(cp.pos[k]); b.quaternion.copy(cp.bones[k]); });
        releasePose(links, cp.free, release, cp.dt);
        const g = releaseGap(skeleton, plan);
        minSeg = Math.min(minSeg, g.seg);
        minTip = Math.min(minTip, g.tip);
        minFlesh = Math.min(minFlesh, g.flesh);
        maxBack = Math.max(maxBack, armBack(skeleton, key, held.target.run));
        if (best && (minSeg <= .004 || minTip <= 0 || minFlesh < 0 || maxBack > 48 / DEG)) break;
      }
      const penCost = 900 * Math.max(0, .004 - minSeg) + 450 * Math.max(0, .002 - minTip) + 750 * Math.max(0, -minFlesh);
      const item = { lift: lf.qs, clear: cl.qs, minSeg, minTip, maxBack, score: Math.max(0, maxBack - 32 / DEG) * 5 + 150 * Math.max(0, .005 - minTip) + 2.5 * lf.h + 1.5 * (cl.h + .08) + .5 * cl.ahead + .45 * lf.aside, penCost };
      if (!fallback || item.penCost + 30 * Math.max(0, item.maxBack - 49 / DEG) + item.maxBack < fallback.penCost + 30 * Math.max(0, fallback.maxBack - 49 / DEG) + fallback.maxBack) fallback = item;
      if (minFlesh >= 0 && minSeg > .004 && minTip > 0 && maxBack <= 48 / DEG && (!best || item.score < best.score)) best = item;
    }
    return { best, fallback };
  };
  if (entering) {
    const held = poseHeld(end.touch, end.until), vel = velOf(end.touch, held);
    const { best, fallback } = findPair(end.touch, held, vel), pair = best ?? fallback;
    if (pair) {
      end.approach = { held: held.qs, vel, lift: pair.lift, clear: pair.clear, spot: held.target.spot };
      end.move = RELEASE_OUT;
    }
    return;
  }
  // Keep every hold long enough to close cleanly; on a descending slide only
  // trim after the last loaded step ends and once the body is near the rail end.
  const nearEndT = () => {
    const endS = forward > 0 ? rail.length : 0;
    let t = end.until;
    while (t - STEP >= end.from + .4 && Math.abs(besideAt(t - STEP) - endS) <= .26) t -= STEP;
    return t;
  };
  // On a climb the elbow can already be trailing the shoulder when
  // both feet arrive. Release then if the next slide sample is too late.
  const tMin = still ? Math.min(end.until, end.from + (climbs ? .28 : .38))
    : climbs && landed ? Math.min(landed, end.until)
    : descends && plan.loads.length ? Math.min(end.until, Math.max(nearEndT(), plan.loads.at(-1).to))
    : end.until;
  const tEarliest = Math.max(tMin, end.until - .55, Math.min(landed, end.until));
  let tStart = end.until, heldStart = poseHeld(tStart, tStart);
  while (heldStart.back > RELEASE_BACK && tStart - STEP >= tEarliest - 1e-6) {
    tStart = Math.max(tEarliest, tStart - STEP);
    heldStart = poseHeld(tStart, tStart);
  }
  let chosen = null, chosenHeld = null, chosenVel = null, chosenT = tStart;
  for (let tRel = tStart; tRel >= tEarliest - 1e-6; tRel = Math.max(tEarliest, tRel - STEP)) {
    const held = tRel === tStart ? heldStart : poseHeld(tRel, tRel);
    const vel = velOf(tRel, held);
    const { best, fallback } = findPair(tRel, held, vel);
    if (!chosen || (best && (!chosen.ok || best.score < chosen.score)) || (!chosen.ok && fallback && (fallback.penCost + 30 * Math.max(0, fallback.maxBack - 49 / DEG) < chosen.penCost + 30 * Math.max(0, chosen.maxBack - 49 / DEG)))) {
      chosen = best ? { ...best, ok: true } : fallback ? { ...fallback, ok: false } : null;
      chosenHeld = held; chosenVel = vel; chosenT = tRel;
    }
    if (best) break;
    if (tRel <= tEarliest + 1e-6) break;
  }
  end.until = chosenT;
  end.release = { held: chosenHeld.qs, vel: chosenVel, lift: chosen ? chosen.lift : chosenHeld.qs, clear: chosen ? chosen.clear : chosenHeld.qs, spot: chosenHeld.target.spot.clone() };
}

// When the hand carries a part of the body: it takes hold before the hips begin
// to sink or rise over a step and gives way once the next foot has the weight.
function loads({ steps }, hips, sure, vary) {
  const list = [];
  for (let j = 0; j < steps.length; j++) {
    const { lift, land } = steps[j], next = steps[j + 1];
    const [a, b] = [lift, land].map(t => clamp(Math.round(t / STEP), 0, hips.length - 1));
    const drop = hips[a] - hips[b];
    if (Math.abs(drop) < .05) continue;
    const peak = clamp((sure ? (drop > 0 ? .65 : .8) : .92) + (sure ? .12 : .07) * vary(j, 93), .35, 1);
    const from = Math.max(0, lift - .12), to = Math.min(next ? next.lift : land + .25, land + .12);
    if (list.length && from < list.at(-1).to + .1) list.at(-1).to = Math.max(list.at(-1).to, to);
    else list.push({ from, to, peak });
  }
  return list;
}
const press = ({ from, to }, time) => smooth((time - from + .12) / .24) * (1 - smooth((time - to + .06) / .24));
const loadAt = (list, time) => list.reduce((most, load) => Math.max(most, load.peak * press(load, time)), 0);

// Says so when a rail beside the body is at the wrong height for it. `shoulder`
// is the path of its shoulder in steps of STEP.
function misfit({ rail, holds, length, forward }, shoulder) {
  const at = shoulder.map(p => nearest(rail, p)), metres = x => x.toFixed(2) + ' m';
  if (!holds.length) {
    // Close enough sideways, but no arm hangs down or reaches up that far.
    const drops = shoulder.map((p, j) => p.y - pointAt(rail, at[j].s).y).filter((_, j) => at[j].gap < .6 * length);
    const low = Math.max(...drops), high = -Math.min(...drops);
    if (low > .95 * length) return `Expected a rail this hand can reach. It is up to ${metres(low)} below the shoulder and the arm is ${metres(length)} long. Raise it or bring it closer`;
    return high > .5 * length ? `Expected a lower rail. It is up to ${metres(high)} above the shoulder` : null;
  }
  // An arm that has to reach up for the rail puts its elbow through it.
  const room = at.map(({ s }, j) => Math.min(...Object.entries(DROP).map(([where, least]) =>
    shoulder[j].y - pointAt(rail, clamp(s + (where === 'ahead' ? forward * .5 * length : 0), 0, rail.length)).y - least * length)));
  let over = -Infinity;
  for (const { from, until } of holds) for (let j = Math.round(from / STEP); j < shoulder.length && j * STEP <= until; j++) {
    // The shoulder rises and falls with every step: take a mean over two.
    let sum = 0;
    for (let k = -16; k <= 16; k++) sum += room[clamp(j + k, 0, room.length - 1)];
    over = Math.max(over, -sum / 33);
  }
  return over > 0 ? `Expected a lower rail. For this body and route it is ${metres(Math.max(.01, over))} too high and the forearm would pass through it` : null;
}

// Where the wrist and palm go to hold the rail at s, for a body at `from`.
// `slant` turns the fingers away from the rail, `roll` turns the hand round it.
function grip({ rail, radius, size, forward, descends }, s, from, { slant = SLANTS[2], roll = 0 } = {}) {
  const spot = pointAt(rail, s), run = along(rail, s).multiplyScalar(forward);
  const out = spot.clone().sub(from).setY(0);
  out.addScaledVector(run, -out.dot(run) / (run.x ** 2 + run.z ** 2 || 1)).setY(0).normalize();
  const up = Y.clone().addScaledVector(run, -Y.dot(run)).normalize();
  // After the bottom bend the palm rests on the horizontal top. Unwind
  // the wrist as the tangent levels, keeping the hollow under the heel
  // of the hand supported by the slope until it has passed.
  const level = descends ? smooth(1 - Math.abs(run.y) / .32) * smooth(forward * (s - rail.length / 2) / size) : 0;
  roll *= 1 - level;
  const top = up.clone().multiplyScalar(Math.cos(roll)).addScaledVector(out, Math.sin(roll));
  const over = out.clone().multiplyScalar(Math.cos(roll)).addScaledVector(up, -Math.sin(roll));
  const fingerDir = run.clone().multiplyScalar(Math.cos(slant)).addScaledVector(over, Math.sin(slant)).normalize();
  const palmNormal = top.clone().multiplyScalar(-1);
  // In a hollow of the rail the hand rests on both sides of it.
  spot.addScaledVector(up, Math.max(0, ...[-.045, -.03, .03, .045].map(d => pointAt(rail, clamp(s + d, 0, rail.length)).sub(spot).dot(up))));
  const wrist = spot.clone().addScaledVector(top, radius + (PALM - .017 * level) * size).addScaledVector(fingerDir, -.8 * size);
  return { spot, run, out, up, wrist, fingerDir, palmNormal, slant };
}
function hold(skeleton, plan, target, wing) {
  return solveHandChain(skeleton, plan.key, { position: target.wrist, fingerDir: target.fingerDir, palmNormal: target.palmNormal, elbowPole: elbow(skeleton, plan, target, wing), elbowFixed: true }, { spine: false });
}
// The elbow hangs below an arm that points ahead, behind one that hangs down
// and above one that trails, so it never has to cross the line to the hand.
// Beside an arm that points sideways it hangs down and back. `wing` turns it
// outwards.
function elbow(skeleton, { key, length, wide }, { run, out, wrist }, held) {
  const shoulder = skeleton.getBoneByName('upperarm_' + key).getWorldPosition(new Vector3());
  // As the arm folds up beside the body the elbow goes out as well as back,
  // unless it hangs so low that the forearm would lie across the rail.
  const wing = held + Math.max(0, wide - held) * smooth((.9 - wrist.distanceTo(shoulder) / length) / .35) * smooth(((shoulder.y - wrist.y) / length - .35) / .2);
  const reach = wrist.clone().sub(shoulder).normalize(), across = Y.clone().cross(run).normalize();
  const rest = Y.clone().add(run).multiplyScalar(-.25), bent = across.clone().cross(reach).add(rest.addScaledVector(reach, -rest.dot(reach))).normalize(), outward = reach.cross(bent).multiplyScalar(Math.sign(across.dot(out)));
  bent.multiplyScalar(Math.cos(wing)).addScaledVector(outward, Math.sin(wing));
  return shoulder.addScaledVector(bent, length);
}
const digits = (skeleton, key) => FINGERS.slice(1).map(f => [1, 2, 3].map(j => skeleton.getBoneByName(f + '_0' + j + '_' + key))).filter(chain => chain.every(Boolean));

// Straight fingers, bent joint by joint until the skin meets the rail.
function close(skeleton, { key, radius, size, rail }, target) {
  const { up, fingerDir, palmNormal, slant } = target;
  const p = new Vector3();
  const depth = at => clear(rail, p.copy(at));
  // The thumb swings about the length of the hand until its skin meets the rail.
  solveFingerGrasp(skeleton, key, { type: 'cylinder', radius });
  const joints = thumbs(skeleton, key), thumb = joints.map(b => b.getWorldPosition(new Vector3()));
  // `open` clears the rail while the hand lifts off.
  let swing = new Quaternion(), open = swing;
  if (thumb.length === 3) {
    // Every segment runs along the same local axis of its own joint.
    thumb.push(joints[2].localToWorld(joints[2].position.clone().multiplyScalar(.8)));
    const turn = new Quaternion(), other = new Quaternion(), at = new Vector3();
    const { out } = target;
    const gap = (q, lift, aside = 0) => Math.min(...[1, 1.5, 2, 2.5, 3].map(u => depth(at.copy(thumb[Math.floor(u)]).lerp(thumb[Math.ceil(u)], u % 1).sub(thumb[0]).applyQuaternion(q).add(thumb[0]).addScaledVector(up, lift).addScaledVector(out, aside)))) - radius - THUMB * size;
    const search = (most, cost) => {
      let best = Infinity, found;
      for (let a = -most; a <= most; a++) for (let b = -most; b <= most; b++) {
        turn.setFromAxisAngle(fingerDir, a / 10).multiply(other.setFromAxisAngle(palmNormal, b / 10));
        const c = cost(turn) + .03 * (a * a + b * b) / 25;
        if (c < best) { best = c; found = turn.clone(); }
      }
      return found;
    };
    swing = search(8, q => { const d = gap(q, 0) / size; return Math.abs(d) * (d < 0 ? 3 : 1); });
    const way = new Quaternion(), short = (q, share, lift, room, aside) => Math.max(0, room - gap(way.copy(swing).slerp(q, share), lift, aside) / size);
    open = search(12, q => 20 * (short(q, .3, .002, 0) + short(q, .6, .01, .03) + short(q, 1, .035, .1) + short(q, 1, .055, .1, .04) + short(q, 1, .055, .1, .08)));
  }
  const axis = flat(skeleton, key, fingerDir, palmNormal, slant);
  const fingers = digits(skeleton, key).map(chain => {
    const at = chain.map(b => b.getWorldPosition(new Vector3()));
    const bones = [at[1].clone().sub(at[0]), at[2].clone().sub(at[1])];
    bones.push(bones[1].clone().multiplyScalar(.85));
    const wrap = (knuckle = Infinity) => {
      const joint = at[0].clone(), turned = new Vector3();
      let sum = 0, widest = 0;
      const angles = bones.map((bone, j) => {
        const touch = radius + (j ? .15 : .155) * size, most = [80, 95, 60][j] / DEG;
        const near = angle => Math.min(...[.45, .75, 1].map(u => depth(turned.copy(bone).applyAxisAngle(axis, sum + angle).multiplyScalar(u).add(joint))));
        let angle = 0;
        while (angle < most && near(angle) >= touch) angle += .03;
        // A finger that passes beside the rail stops where it is closest to it.
        if (angle >= most) {
          let least = touch + .03;
          angle = [40, 50, 30][j] / DEG;
          for (let a = 0; a <= most; a += .06) { const d = near(a); if (d < least) { least = d; angle = a; } }
        }
        if (!j) angle = Math.min(angle, knuckle);
        sum += angle;
        joint.add(turned.copy(bone).applyAxisAngle(axis, sum));
        widest = Math.max(widest, depth(joint) - radius);
        return angle;
      });
      return { angles, widest };
    };
    // At a shallow angle to the rail the first joint can touch so soon
    // that the fingertip points away. Give the knuckle a little room and
    // let the next two joints take up the bend, keeping the same palm.
    let best = wrap();
    const first = best.angles[0];
    for (let give = .03; best.widest > .21 * size && give <= Math.min(first, .18); give += .03) {
      const next = wrap(first - give);
      if (next.widest < best.widest) best = next;
    }
    return best.angles;
  });
  const hand = frame(fingerDir, palmNormal);
  const kept = q => hand.clone().invert().multiply(q).multiply(hand);
  return { fingers, slant, thumb: kept(swing), open: kept(open) };
}
const thumbs = (skeleton, key) => [1, 2, 3].map(j => skeleton.getBoneByName('thumb_0' + j + '_' + key)).filter(Boolean);
function bend(skeleton, { key, radius, loads }, curl, { fingerDir, palmNormal }, open, apart, hang = 0, straight = 0) {
  const thumb = thumbs(skeleton, key);
  solveFingerGrasp(skeleton, key, { type: 'cylinder', radius });
  const kept = thumb.map(b => b.quaternion.clone());
  const axis = flat(skeleton, key, fingerDir, palmNormal, curl.slant);
  thumb.forEach((b, j) => b.quaternion.copy(kept[j]));
  const parent = new Quaternion(), turn = new Quaternion();
  if (thumb[0]) {
    thumb[0].parent.updateWorldMatrix(true, false);
    thumb[0].parent.getWorldQuaternion(parent);
    // Stored in the frame of the hand, so that it can be mixed between holds.
    const hand = frame(fingerDir, palmNormal);
    turn.copy(hand).multiply(curl.thumb.clone().slerp(curl.open, apart)).multiply(hand.invert());
    thumb[0].quaternion.premultiply(parent).premultiply(turn).premultiply(parent.invert());
  }
  digits(skeleton, key).forEach((chain, f) => chain.forEach((b, j) => {
    const round = curl.fingers[f][j], by = open[f];
    const trail = round * (1 - (TRAIL[f] + (.92 - TRAIL[f]) * smooth((by - GIVE) / (1 - GIVE))) * by);
    // Fingers unroll from the tips and close from the knuckles.
    const loose = j ? Math.min(round, DRAPE[f][j - 1] / DEG) : .92 * round, on = !loads.length ? trail : round + (loose - round) * [by ** 1.3, by, 1 - (1 - by) ** 1.3][j];
    spin(b, axis, (on + (HANG[f][j] / DEG - on) * hang) * (1 - straight));
  }));
}
// Turns the thumb away from the rail by what its real length and thickness lack.
function spare(skeleton, { key, rail, radius, size }, share) {
  const joints = thumbs(skeleton, key), away = new Vector3();
  if (joints.length < 3) return;
  for (let turn = 0; turn < 3; turn++) {
    const [root, b, c] = joints.map(j => j.getWorldPosition(new Vector3())), tip = joints[2].localToWorld(joints[2].position.clone().multiplyScalar(.8));
    const points = [b, b.clone().lerp(c, .5), c, c.clone().lerp(tip, .5), tip], gaps = points.map(p => clear(rail, p)), near = Math.min(...gaps);
    const lack = radius + THUMB * size - near;
    if (lack <= 0) return;
    const at = points[gaps.indexOf(near)], arm = at.clone().sub(root), d = .001;
    away.set(...[[d, 0, 0], [0, d, 0], [0, 0, d]].map(e => clear(rail, new Vector3(...e).add(at)) - near));
    const axis = arm.clone().cross(away);
    if (axis.lengthSq() < 1e-12) return;
    spin(joints[0], axis.normalize(), share * Math.min(.6, lack / arm.length()));
    joints[0].updateWorldMatrix(false, true);
  }
}
// Turns a bone about an axis of the world.
function spin(b, about, angle) {
  const parent = b.parent.updateWorldMatrix(true, false) ?? b.parent.getWorldQuaternion(new Quaternion());
  b.quaternion.premultiply(parent).premultiply(new Quaternion().setFromAxisAngle(about, angle)).premultiply(parent.invert());
}
// A wrist pointing along the rail leaves the fingers room to turn across
// it. Bring them together at the knuckles and curl more nearly around the
// rail's axis, so the tips tuck under the rail instead of hooking sideways.
function flat(skeleton, key, fingerDir, palmNormal, slant) {
  solveFingerGrasp(skeleton, key, 'flat_palm');
  const chains = digits(skeleton, key), point = ([a, , b]) => {
    const d = b.getWorldPosition(new Vector3()).sub(a.getWorldPosition(new Vector3()));
    return d.addScaledVector(palmNormal, -d.dot(palmNormal)).normalize();
  };
  const turn = (Math.PI / 2 - slant) * (key === 'l' ? -1 : 1);
  const across = fingerDir.clone().applyAxisAngle(palmNormal, .4 * turn);
  chains.forEach(chain => spin(chain[0], palmNormal, Math.asin(clamp(point(chain).cross(across).dot(palmNormal), -1, 1))));
  chains.forEach(([b]) => b.updateWorldMatrix(true, true));
  return fingerDir.clone().applyAxisAngle(palmNormal, .65 * turn).cross(palmNormal).normalize();
}
function frame(finger, palm) {
  const up = palm.clone().addScaledVector(finger, -palm.dot(finger)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(finger, up, finger.clone().cross(up)));
}

// The bend of the fingers between two moments.
const blend = (a, b, u) => ({ slant: a.slant + (b.slant - a.slant) * u,
  thumb: a.thumb.clone().slerp(b.thumb, u), open: a.open.clone().slerp(b.open, u),
  fingers: b.fingers.map((chain, f) => chain.map((to, j) => a.fingers[f][j] + (to - a.fingers[f][j]) * u)) });

function curlOf({ curl, curls, touch, until }, time) {
  if (curl) return curl;
  const x = clamp((Math.min(time, until) - touch) / STEP / CURL, 0, curls.length - 1), k = Math.floor(x);
  return blend(curls[k], curls[k + 1] ?? curls[k], x - k);
}

// How open the hand is on a route without steps. The fingers loosen before the
// hand moves and close as the weight comes on it, after they have touched.
function ease({ holds }, i, time) {
  const now = holds[i], loosen = (at, over) => smooth((time - at) / over + .5);
  const slack = j => j ? GIVE * loosen(holds[j - 1].until + .05, .2) * (1 - smooth((time - holds[j].from + .2) / .25)) : 1 - smooth((time - holds[0].touch + .2) / .4);
  return Math.max(now.line ? LOOSE * (1 - now.firm(time)) : 0, slack(i), i ? slack(i - 1) : 0, holds[i + 1] ? slack(i + 1) : .8 * loosen(now.until, .3));
}
// How open one finger is on a stair: from 0 closed to 1 resting loosely. It
// closes when the palm is down and ahead of the load, and opens before a move.
function opening({ holds, loads }, i, time, late) {
  const now = holds[i], still = h => h.slant !== undefined, soon = h => holds.at(-1) === h ? .22 : clamp(.28 * (h.until - h.from), .15, .2);
  const gone = h => smooth((time - h.until) / soon(h) + 1), shut = h => {
    // On a brief hold let the index finger catch up. Closing takes 50 ms
    // past touchdown, and the fingers need a moment together before release.
    const delay = Math.min(late, Math.max(0, h.until - h.from - soon(h) - .07));
    return smooth((time - h.from + .1 - delay) / .15);
  };
  // Only loosen a resting grip if the hold still has time before its release.
  const rest = h => still(h) ? .15 * smooth((h.until - h.from - soon(h) - .4) / .2) : 1;
  const slack = loads.reduce((free, load) => free * (1 - press(load, time - late)), 1);
  let closed = 1 - rest(now) * slack;
  if (still(now)) closed *= now.line ? now.firm(time - late) : shut(now);
  const before = holds[i - 1];
  if (before) closed += (1 - closed) * (1 - gone(before)) * (1 - rest(before) * slack);
  return 1 - closed * (1 - gone(now));
}

// The pads close just after a travelling hand touches down, and the thumb
// moves out of the way before the fingers unroll at the last contact.
function unroll({ holds, use }, i, time) {
  const h = holds[i], release = holds[i + 1] ? Infinity : h.until - time;
  const arrival = !i && use.from > 1 ? time - h.touch : Infinity;
  const dt = Math.min(arrival, release);
  return { preThumb: smooth(1 - dt / .18), preFinger: smooth(1 - dt / .12) };
}

// Call after evaluateLocomotionPose for the same second.
export function evaluateHandrail(skeleton, plan, seconds) {
  if (!Number.isFinite(seconds)) throw new TypeError('Expected time in seconds');
  const { holds, key, rail } = plan, time = Math.max(0, seconds);
  let i = holds.findLastIndex(h => time >= h.touch - h.move);
  if (i < 0) return { side: plan.side, hold: null, weight: 0, load: 0, position: null };
  const now = holds[i], before = holds[i - 1], OUT = .85, LIFT = .035, ROUND = .07;
  const approaching = time < now.touch && now.approach;
  const transition = approaching || (!holds[i + 1] && time > now.until && now.release);
  if (transition) {
    const dt = approaching ? now.touch - time : time - now.until;
    const leave = smooth(dt / RELEASE_OUT), weight = 1 - leave;
    if (weight <= 0) return { side: plan.side, hold: null, weight: 0, load: 0, position: null };
    skeleton.bones[0].updateWorldMatrix(true, true);
    const links = linksOf(skeleton, key), free = links.map(b => b.quaternion.clone());
    const { spot } = transition;
    releasePose(links, free, transition, dt);
    lend(skeleton, links, free);
    return { side: plan.side, hold: null, weight, load: 0, position: spot, wrist: links[3].getWorldPosition(new Vector3()), miss: 0, turned: 0, wristFlex: 0, wristDeviation: 0, elbowFlex: realElbowFlex(links) };
  }
  const enter = i ? 1 : smooth((time - now.touch) / now.move + 1);
  const leave = holds[i + 1] ? 0 : smooth((time - now.until) / OUT);
  const weight = enter * (1 - leave);
  if (weight <= 0) return { side: plan.side, hold: null, weight: 0, load: 0, position: null };
  skeleton.bones[0].updateWorldMatrix(true, true);
  const at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3());
  const from = at('upperarm_l').lerp(at('upperarm_r'), .5), shoulder = at('upperarm_' + key);
  // Between two holds the grip loosens and the hand slides along the rail.
  const u = before ? clamp((time - now.from) / now.move + 1) : 1, s = now.line ? read(now.line, clamp(time, now.touch, now.until) / STEP) : before ? before.s + (now.s - before.s) * smooth(u) : now.s;
  // From 0 on the rail to 1 back in the swinging arm.
  const away = before && u < 1 ? 0 : Math.max(clamp((now.touch - time) / now.move), holds[i + 1] ? 0 : clamp((time - now.until) / OUT));
  const lifted = Math.min(u, 1 - u), risen = smooth((lifted - .06) / .3);
  const limp = smooth((lifted - .14) / .3) * smooth((now.move - .3) / .3);
  const works = plan.loads.length > 0, still = now.slant !== undefined;
  const carries = weight * (still ? smooth((time - now.from) / .16) * smooth((now.until - time) / .12) : 1);
  const load = carries > 0 ? loadAt(plan.loads, time) * carries : 0;
  const open = works ? WAVE.map(late => opening(plan, i, time, late)) : new Array(4).fill(ease(plan, i, time));
  const { preThumb, preFinger } = unroll(plan, i, time);
  const mix = (a, b) => a + (b - a) * smooth(u);
  const way = now.way ? now.way(clamp(time, now.touch, now.until)) : before ? { slant: mix(before.slant, now.slant), roll: mix(before.roll, now.roll), wing: mix(before.wing, now.wing) } : now;
  const target = grip(plan, s, from, way);
  const above = p => p.y - pointAt(rail, nearest(rail, p).s).y, start = above(target.wrist);
  target.wrist.addScaledVector(target.up, .03 * risen);
  // It comes to the rail with the body, and slows down there if it is to stay.
  if (enter < 1) target.wrist.addScaledVector(shoulder.clone().sub(now.shoulder), now.line ? 1 : 1 - ((time - now.touch) / now.move + 1) ** 3);
  // A hand that has let go keeps up with the body. One that held still first gathers speed.
  if (leave > 0) target.wrist.addScaledVector(shoulder.clone().sub(now.shoulderAfter), now.slant === undefined ? 1 : smooth((time - now.until) / .35));
  // A travelling hand keeps clear of its own shoulder, by going round and not down.
  const goRound = share => {
    const arch = target.wrist.clone().sub(shoulder), close = .47 * plan.length - arch.length();
    const round = arch.clone().addScaledVector(target.up, -arch.dot(target.up)), need = (close + Math.hypot(close, .06 * plan.length)) / 2;
    const push = need * Math.min(2, arch.length() / Math.max(.01, arch.dot(round.normalize())));
    target.wrist.addScaledVector(round, share * push / (1 + push / ROUND));
  };
  if (lifted > 0) goRound(risen);
  const links = linksOf(skeleton, key), free = links.map(b => b.quaternion.clone());
  // Always from the arm's own pose: the collar bone adds to what it finds.
  const solve = () => {
    links.forEach((b, j) => b.quaternion.copy(free[j]));
    links[0].updateWorldMatrix(false, true);
    return hold(skeleton, plan, target, way.wing);
  };
  if (weight < 1) {
    // Reach from the swinging arm's own pose, and return to it.
    const loose = links.find(b => b.name === 'middle_01_' + key), palm = links[3].getWorldPosition(new Vector3());
    const point = loose.getWorldPosition(new Vector3()).sub(palm).normalize(), across = at('pinky_01_' + key).sub(at('index_01_' + key));
    const face = across.cross(point).multiplyScalar(key === 'l' ? 1 : -1).normalize();
    // Up and on, in beside the rail with the fingers along it, and only then down.
    const inward = smooth((away - .06) / .34), down = smooth((away - .15) / .6), rise = Math.max(0, start - above(target.wrist)), back = palm.sub(target.wrist);
    // A hand's width inside the rail while it passes.
    const past = plan.radius + 1.05 * plan.size + target.wrist.clone().sub(target.spot).dot(target.out), aside = Math.max(0, past + back.dot(target.out)) * (1 - smooth((away - .6) / .4));
    const shift = target.out.clone().multiplyScalar((back.dot(target.out) - aside) * inward)
      .addScaledVector(target.run, back.dot(target.run) * smooth(away)).addScaledVector(target.up, back.dot(target.up) * down);
    target.wrist.add(shift).addScaledVector(target.up, (LIFT * smooth(away / .3) + rise) * (1 - down));
    goRound(smooth(away / .3));
    // The wrist gives way: the hand falls in line with the forearm.
    solve();
    const slack = links[3].getWorldPosition(new Vector3()).sub(links[2].getWorldPosition(new Vector3())).normalize().addScaledVector(Y, -.3).normalize();
    const beside = frame(slack, target.out.clone().multiplyScalar(-.6).addScaledVector(target.up, -.8));
    const turn = frame(target.fingerDir, target.palmNormal).slerp(beside, inward).slerp(frame(point, face), down);
    target.fingerDir.set(1, 0, 0).applyQuaternion(turn); target.palmNormal.set(0, 1, 0).applyQuaternion(turn);
  }
  let result = solve();
  const curl = blend(curlOf(before ?? now, time), curlOf(now, time), smooth(u)), wrap = () => {
    const apart = Math.max(open[1], preThumb);
    bend(skeleton, plan, curl, result, open, apart + (1 - apart) * risen, 0, Math.max(smooth(away / .25), .55 * preFinger, .35 * risen));
  };
  wrap();
  const spareShare = Math.max(risen, preThumb, smooth(away / .2));
  if (spareShare > 0) spare(skeleton, plan, spareShare);
  // A wrist at the end of its range lets the fingers hang: lift them over.
  const over = smooth((away - .06) / .14) * Math.max(0, ...digits(skeleton, key).map(chain => {
    const tip = chain[2].getWorldPosition(new Vector3()), beyond = tip.clone().sub(target.spot).dot(target.out), short = Math.max(0, plan.radius + .055 - above(tip));
    return smooth((beyond + plan.radius + .14) / .16) * short * short / (short + .015);
  }));
  if (over > 0) {
    target.wrist.addScaledVector(target.up, over);
    result = solve();
    wrap();
    if (spareShare > 0) spare(skeleton, plan, spareShare);
  }
  // Away from the rail the fingers hang as loosely as in the swing.
  const calm = smooth((away - .12) / .3);
  if (calm > 0) links[3].traverse(b => { if (b.isBone && b !== links[3]) b.quaternion.slerp(free[links.indexOf(b)], calm); });
  if (weight < 1 / 3) links.forEach((b, j) => { const held = b.quaternion.clone(); b.quaternion.copy(free[j]).slerp(held, smooth(3 * weight)); });
  lend(skeleton, links, free);
  links[0].updateWorldMatrix(false, true);
  return { side: plan.side, hold: u === 1 && weight === 1 && time >= now.from ? i : null, weight, load, position: target.spot, wrist: links[3].getWorldPosition(new Vector3()), miss: result.positionError, turned: result.orientationError, wristFlex: result.wristFlex, wristDeviation: result.wristDeviation, elbowFlex: result.elbowFlex };
}
