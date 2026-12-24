// A hand on a rail beside the route. A loose hand slides along with the body. A
// hand that holds stays where it is while the body passes, lets go and takes
// the next hold. See docs/walking.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { poseWalk } from './footstep-pose.mjs';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';
import { giveBack, lend } from './loan.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';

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
// How far the grip opens while the hand slides to the next hold.
const GIVE = .4;
// How open a sliding hand is, and the time in seconds in which it slows down.
const LOOSE = .5, SLOW = .18;
// The least drop from the shoulder to the rail, in arm lengths: beside the body
// and half an arm further on.
const DROP = { beside: .33, ahead: .12 };
// A loosened hand keeps its fingers bent, the little finger most.
const TRAIL = [.85, .8, .72, .62];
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

export function planHandrail({ skeleton, route, points, radius = .02, side, grip: style, seed = 0, variability = 1 } = {}) {
  if (!skeleton || !route?.steps) throw new TypeError('Expected a skeleton and a planned route');
  if (!(radius >= .01 && radius <= .04)) throw new RangeError('Expected a rail radius from 0.01 to 0.04 m');
  if (side !== undefined && side !== 'left' && side !== 'right') throw new RangeError('Expected the left or right hand');
  if (style !== undefined && style !== 'slide' && style !== 'hold') throw new RangeError("Expected the grip 'slide' or 'hold'");
  if (!(variability >= 0 && variability <= 3)) throw new RangeError('Expected variability from 0 to 3');
  giveBack(skeleton);
  const rail = measure(points), saved = skeleton.bones.map(b => [b, b.position.clone(), b.quaternion.clone()]);
  const n = Math.ceil(route.duration / STEP) + 1, pose = i => poseWalk(skeleton, route, Math.min(route.duration, i * STEP), { arms: false });
  const shoulders = { l: [], r: [] };
  for (let i = 0; i < n; i++) {
    pose(i);
    for (const k of ['l', 'r']) shoulders[k].push(skeleton.getBoneByName('upperarm_' + k).getWorldPosition(new Vector3()));
  }
  const near = k => shoulders[k].reduce((sum, p) => sum + nearest(rail, p).gap, 0);
  const key = side ? side[0] : near('l') < near('r') ? 'l' : 'r', path = shoulders[key];
  const [, , lower, wrist] = arm(skeleton, key), scale = lower.getWorldScale(new Vector3()).x;
  const size = scale * (skeleton.getBoneByName('middle_01_' + key)?.position.length() ?? .09);
  const length = scale * (lower.position.length() + wrist.position.length());
  const forward = nearest(rail, path.at(-1)).s >= nearest(rail, path[0]).s ? 1 : -1;
  const plan = { side: key === 'l' ? 'left' : 'right', key, rail, radius, size, length, forward, holds: [] };
  const last = i => Math.min(n - 1, i), middle = i => shoulders.l[last(i)].clone().lerp(shoulders.r[last(i)], .5);
  const beside = i => nearest(rail, path[last(i)]).s;
  const reach = (i, s) => grip(plan, s, middle(i)).wrist.distanceTo(path[last(i)]) / length;
  const { weaker, strength = 2, balance = 1 } = route.walker ?? {}, sure = !(weaker || strength < 1.1 || balance < .7);
  const climbs = forward * (rail.list.at(-1).y - rail.list[0].y) > .2 * rail.length;
  const slides = (style ?? (climbs ? 'hold' : 'slide')) === 'slide';
  // Only a hand that holds on the way down needs a folded elbow so far out.
  plan.wide = climbs || slides ? CLOSE : WIDE;
  // No two holds are alike: from -1 to 1.
  const vary = (count, channel) => variability * clamp(.6 * sampleMotorNoise(count, { seed, channel, slowest: 1 }).value, -1, 1);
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
  const pulled = (i, s) => {
    const { wrist, run } = grip(plan, s, middle(i)), to = wrist.clone().sub(path[last(i)]);
    return Math.acos(Math.min(1, to.length() / length)) - Math.atan2(to.dot(run.setY(0).normalize()), -to.y) > BACK + .15 * vary(plan.holds.length, 91);
  };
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
    for (let i = from; i < n && !passed(i, at(i), 0); i += 4) {
      pose(i);
      const last = keys.at(-1);
      keys.push(ways.map(o => {
        const { orientationError: error, positionError: miss } = hold(skeleton, plan, grip(plan, at(i), middle(i), o), o.wing);
        const own = 8 * Math.max(0, error - .02) + 400 * miss + .1 * Math.abs(o.slant - SLANTS[2]) + .12 * Math.abs(o.roll) + .06 * o.wing;
        const prev = last?.reduce((a, b) => a.sum + turned(a.o, o) < b.sum + turned(b.o, o) ? a : b);
        return { o, prev, bad: error > .2 || miss > .003, sum: own + (prev ? prev.sum + turned(prev.o, o) : 0) };
      }));
    }
    const path = [];
    for (let k = keys.at(-1)?.reduce((a, b) => a.sum < b.sum ? a : b); k; k = k.prev) path.unshift(k);
    const start = path.findIndex(k => !k.bad), stop = path.findIndex((k, i) => i > start && k.bad);
    if (start < 0) return null;
    const mean = key => (_, i) => { let sum = 0; for (let k = -2; k <= 2; k++) sum += path[clamp(i + k, 0, path.length - 1)].o[key]; return sum / 5; };
    const [slant, roll, wing] = ['slant', 'roll', 'wing'].map(key => path.map(mean(key)));
    return { from: from + 4 * start, end: from + 4 * (stop < 0 ? path.length - 1 : stop - 1), way: time => { const x = (time / STEP - from) / 4; return { slant: read(slant, x), roll: read(roll, x), wing: read(wing, x) }; } };
  };
  const MOVE = Math.round(.55 / STEP), REACH = Math.round(.8 / STEP), COME = Math.round(.65 / STEP), HOLD = Math.round(.4 / STEP);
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
  let i = MOVE, s = null;
  // Take hold as soon as the body has come close enough.
  for (; i < n; i++) if ((s = ahead(i)) !== null && !passed(i, s)) break;
  let free = 0;
  // Up a stair a hand reaches ahead and holds while the body comes after it.
  // Elsewhere a loose hand runs along.
  if (slides) {
    // The hand keeps a little ahead of the body and does not swing with the shoulder.
    const mean = list => list.map((_, j) => { let sum = 0; for (let k = -8; k <= 8; k++) sum += list[clamp(j + k, 0, n - 1)]; return sum / 17; });
    // It slows down towards an end of the rail and does not stop dead.
    const ease = d => (d + Math.hypot(d, .1)) / 2, within = s => clamp(rail.length - .05 - ease(rail.length - .05 - (.05 + ease(s - .05))), .05, rail.length - .05);
    const even = mean(mean(path.map((_, j) => beside(j))));
    // As a foot lets the body down the hand closes and slows, harder for someone
    // who needs the rail, and never twice the same.
    const slows = route.steps.flatMap(({ lift, land }, j) => {
      const [a, b] = [lift, land].map(t => last(Math.round(t / STEP))), k = last(Math.round((lift + .7 * (land - lift)) / STEP));
      const by = path[a].y - path[b].y < .05 ? 0 : clamp((sure ? .3 : .75) + (sure ? .6 : .25) * vary(j, 92));
      return by > .1 ? [{ at: k * STEP, by, brake: .7 * by * SLOW * (even[last(k + 1)] - even[Math.max(0, k - 1)]) / 2 / STEP }] : [];
    });
    const lag = j => slows.reduce((sum, { at, brake }) => { const x = (j * STEP - at) / SLOW; return sum - brake * x * Math.exp(-x * x / 2); }, 0);
    const line = even.map((s, j) => within(s + forward * AHEAD * length + lag(j))), at = j => line[last(j)];
    i = Math.max(i, REACH);
    while (i < n && (reach(i, at(i)) > .975 || passed(i, at(i), 0))) i++;
    const slide = stroll(i, at);
    if (slide && slide.end - slide.from >= 10) {
      const { from, end, way } = slide;
      plan.holds.push({ s: at(from), line, way, firm: time => Math.max(0, ...slows.map(({ at, by }) => by * smooth(1.5 - Math.abs(time - at) / SLOW / 1.6))), touch: from * STEP, from: from * STEP, move: Math.min(from, REACH) * STEP, until: end < n - 1 ? end * STEP : Infinity });
    }
    i = n;
  }
  // The hand comes to the rail beside the walking body, glides on with it and
  // stops where the first hold can last longest.
  const glide = (first, near = NEAR) => {
    const ways = [];
    const even = path.map((_, j) => beside(j)).map((_, j, list) => { let sum = 0; for (let k = -6; k <= 6; k++) sum += list[clamp(j + k, 0, n - 1)]; return sum / 13; });
    for (let on = first + 9; on < Math.min(n - 1, first + 36); on += 3) {
      const most = ahead(on), shift = [0];
      if (most === null) continue;
      for (let j = on; j > Math.max(MOVE, first - 6); j--) shift.push(shift.at(-1) + (even[j] - even[j - 1]) * (1 - smooth((j - 1 - on) * STEP / .5 + 1)));
      for (let to = most, touch = on; forward * (to - beside(on)) > .1 * length && touch > first; to -= forward * .03) {
        touch = on - Math.max(0, shift.findIndex((by, j) => { const s = to - by; return j + 1 === shift.length || s < .05 || s > rail.length - .05 || reach(on - j - 1, s - (shift[j + 1] - by)) > near; }));
        let end = on;
        while (end < n - 1 && !tired(end, to)) end++;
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
  while (i < n) {
    if (plan.holds.length && i - free > 2 * MOVE) break;
    if (s === null) { s = ahead(++i); continue; }
    const { slant, roll, wing, end, s: at } = take(i, s);
    // A hold too short to be one: reach again a little later.
    if (end < n - 1 && end - i < 5) { s = ahead(i += 2); continue; }
    const span = onwards(i, end, at);
    const [out, on] = span ?? [end, end + Math.round(moving(at, end * STEP + .4) / STEP)], next = end < n - 1 ? ahead(on) : null, stays = next === null || forward * (next - at) < .05;
    const glides = lead && !plan.holds.length, touch = glides ? lead.touch : i, from = i * STEP;
    plan.holds.push({ s: at, slant, roll, wing, touch: touch * STEP, from, move: (plan.holds.length ? i - free : Math.min(touch, glides ? COME : REACH)) * STEP,
      ...glides && { line: lead.line.map(by => at + by), way: () => ({ slant, roll, wing }), firm: time => smooth((time - from + .25) / .3) },
      until: end < n - 1 ? (stays ? end : out) * STEP : Infinity });
    if (stays) break;
    free = out; i = on; s = next;
  }
  // Someone sure of foot does not take hold once more at the top of a stair only to let go.
  for (let final; (final = plan.holds.at(-1)) && final.slant !== undefined && final.until < Infinity; plan.holds.pop()) {
    final.until = STEP * leaving(Math.round(final.from / STEP), Math.round(final.until / STEP), final.s);
    if (!climbs || !sure || plan.holds.length < 2 || final.s < rail.length - .1 || final.until - final.from > (HOLD + .5) * STEP) break;
  }
  // No first or last touch that would end as soon as it began.
  if (plan.holds.length > 1 && plan.holds[0].until - plan.holds[0].from < (lead ? .26 : .3)) {
    plan.holds.shift();
    plan.holds[0].move = Math.min(plan.holds[0].touch, REACH * STEP);
  }
  if (plan.holds.length > 1 && Math.min(plan.holds.at(-1).until, route.duration) - plan.holds.at(-1).from < .3) plan.holds.pop();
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
  }
  for (const [b, p, q] of saved) { b.position.copy(p); b.quaternion.copy(q); }
  skeleton.bones[0].updateWorldMatrix(true, true);
  const wrong = misfit(plan, path);
  if (wrong) throw new RangeError(wrong);
  return plan;
}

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
function grip({ rail, radius, size, forward }, s, from, { slant = SLANTS[2], roll = 0 } = {}) {
  const spot = pointAt(rail, s), run = along(rail, s).multiplyScalar(forward);
  const out = spot.clone().sub(from).setY(0);
  out.addScaledVector(run, -out.dot(run) / (run.x ** 2 + run.z ** 2 || 1)).setY(0).normalize();
  const up = Y.clone().addScaledVector(run, -Y.dot(run)).normalize();
  const top = up.clone().multiplyScalar(Math.cos(roll)).addScaledVector(out, Math.sin(roll));
  const over = out.clone().multiplyScalar(Math.cos(roll)).addScaledVector(up, -Math.sin(roll));
  const fingerDir = run.clone().multiplyScalar(Math.cos(slant)).addScaledVector(over, Math.sin(slant)).normalize();
  const palmNormal = top.clone().multiplyScalar(-1);
  // In a hollow of the rail the hand rests on both sides of it.
  spot.addScaledVector(up, Math.max(0, ...[-.045, -.03, .03, .045].map(d => pointAt(rail, clamp(s + d, 0, rail.length)).sub(spot).dot(up))));
  const wrist = spot.clone().addScaledVector(top, radius + PALM * size).addScaledVector(fingerDir, -.8 * size);
  return { spot, run, out, up, wrist, fingerDir, palmNormal };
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
  const { up, fingerDir, palmNormal } = target;
  const axis = fingerDir.clone().cross(palmNormal).normalize(), p = new Vector3();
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
  flat(skeleton, key, palmNormal);
  const fingers = digits(skeleton, key).map(chain => {
    const at = chain.map(b => b.getWorldPosition(new Vector3()));
    const bones = [at[1].clone().sub(at[0]), at[2].clone().sub(at[1])];
    bones.push(bones[1].clone().multiplyScalar(.85));
    const joint = at[0].clone();
    let sum = 0;
    return bones.map((bone, j) => {
      const touch = radius + (j ? .15 : .155) * size, most = [80, 95, 60][j] / DEG, turned = new Vector3();
      const near = angle => Math.min(...[.45, .75, 1].map(u => depth(turned.copy(bone).applyAxisAngle(axis, sum + angle).multiplyScalar(u).add(joint)))), meets = angle => near(angle) < touch;
      let angle = 0;
      while (angle < most && !meets(angle)) angle += .03;
      // A finger that passes beside the rail stops where it is closest to it.
      if (angle >= most) {
        let least = touch + .03;
        angle = [40, 50, 30][j] / DEG;
        for (let a = 0; a <= most; a += .06) { const d = near(a); if (d < least) { least = d; angle = a; } }
      }
      sum += angle;
      joint.add(turned.copy(bone).applyAxisAngle(axis, sum));
      return angle;
    });
  });
  const hand = frame(fingerDir, palmNormal);
  const kept = q => hand.clone().invert().multiply(q).multiply(hand);
  return { fingers, thumb: kept(swing), open: kept(open) };
}
const thumbs = (skeleton, key) => [1, 2, 3].map(j => skeleton.getBoneByName('thumb_0' + j + '_' + key)).filter(Boolean);
function bend(skeleton, { key, radius }, curl, { fingerDir, palmNormal }, open, apart = open) {
  const thumb = thumbs(skeleton, key);
  solveFingerGrasp(skeleton, key, { type: 'cylinder', radius });
  const kept = thumb.map(b => b.quaternion.clone());
  flat(skeleton, key, palmNormal);
  thumb.forEach((b, j) => b.quaternion.copy(kept[j]));
  const axis = fingerDir.clone().cross(palmNormal).normalize(), parent = new Quaternion(), turn = new Quaternion();
  if (thumb[0]) {
    thumb[0].parent.updateWorldMatrix(true, false);
    thumb[0].parent.getWorldQuaternion(parent);
    // Stored in the frame of the hand, so that it can be mixed between holds.
    const hand = frame(fingerDir, palmNormal);
    turn.copy(hand).multiply(curl.thumb.clone().slerp(curl.open, apart)).multiply(hand.invert());
    thumb[0].quaternion.premultiply(parent).premultiply(turn).premultiply(parent.invert());
  }
  digits(skeleton, key).forEach((chain, f) => chain.forEach((b, j) => spin(b, axis, curl.fingers[f][j] * (1 - (TRAIL[f] + (.92 - TRAIL[f]) * smooth((open - GIVE) / (1 - GIVE))) * open))));
}
// Turns the thumb of a sliding hand away from the rail by what it lacks.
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
    spin(joints[0], axis.normalize(), share * Math.min(.5, lack / arm.length()));
    joints[0].updateWorldMatrix(false, true);
  }
}
// Turns a bone about an axis of the world.
function spin(b, about, angle) {
  const parent = b.parent.updateWorldMatrix(true, false) ?? b.parent.getWorldQuaternion(new Quaternion());
  b.quaternion.premultiply(parent).premultiply(new Quaternion().setFromAxisAngle(about, angle)).premultiply(parent.invert());
}
// Straight fingers that lie closer together than in an open hand.
function flat(skeleton, key, palmNormal) {
  solveFingerGrasp(skeleton, key, 'flat_palm');
  const chains = digits(skeleton, key), point = ([a, , b]) => {
    const d = b.getWorldPosition(new Vector3()).sub(a.getWorldPosition(new Vector3()));
    return d.addScaledVector(palmNormal, -d.dot(palmNormal)).normalize();
  };
  const ways = chains.map(point), middle = ways[1];
  chains.forEach(([b], f) => { if (f !== 1 && middle) spin(b, palmNormal, .5 * Math.asin(clamp(ways[f].clone().cross(middle).dot(palmNormal), -1, 1))); });
  chains.forEach(([b]) => b.updateWorldMatrix(true, true));
}
function frame(finger, palm) {
  const up = palm.clone().addScaledVector(finger, -palm.dot(finger)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(finger, up, finger.clone().cross(up)));
}

// The bend of the fingers between two moments.
const blend = (a, b, u) => ({ thumb: a.thumb.clone().slerp(b.thumb, u), open: a.open.clone().slerp(b.open, u),
  fingers: b.fingers.map((chain, f) => chain.map((to, j) => a.fingers[f][j] + (to - a.fingers[f][j]) * u)) });

function curlOf({ curl, curls, touch, until }, time) {
  if (curl) return curl;
  const x = clamp((Math.min(time, until) - touch) / STEP / CURL, 0, curls.length - 1), k = Math.floor(x);
  return blend(curls[k], curls[k + 1] ?? curls[k], x - k);
}

// Call after evaluateLocomotionPose for the same second.
export function evaluateHandrail(skeleton, plan, seconds) {
  if (!Number.isFinite(seconds)) throw new TypeError('Expected time in seconds');
  const { holds, key, rail } = plan, time = Math.max(0, seconds);
  let i = holds.findLastIndex(h => time >= h.touch - h.move);
  if (i < 0) return { side: plan.side, hold: null, weight: 0, position: null };
  const now = holds[i], before = holds[i - 1], OUT = .85, LIFT = .035, ROUND = .07;
  const enter = i ? 1 : smooth((time - now.touch) / now.move + 1);
  const leave = holds[i + 1] ? 0 : smooth((time - now.until) / OUT);
  const weight = enter * (1 - leave);
  if (weight <= 0) return { side: plan.side, hold: null, weight: 0, position: null };
  skeleton.bones[0].updateWorldMatrix(true, true);
  const at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3());
  const from = at('upperarm_l').lerp(at('upperarm_r'), .5), shoulder = at('upperarm_' + key);
  // Between two holds the grip loosens and the hand slides along the rail.
  const u = before ? clamp((time - now.from) / now.move + 1) : 1, s = now.line ? read(now.line, clamp(time, now.touch, now.until) / STEP) : before ? before.s + (now.s - before.s) * smooth(u) : now.s;
  // From 0 on the rail to 1 back in the swinging arm.
  const away = before && u < 1 ? 0 : Math.max(clamp((now.touch - time) / now.move), holds[i + 1] ? 0 : clamp((time - now.until) / OUT));
  const lifted = Math.min(u, 1 - u), risen = smooth((lifted - .06) / .3);
  // The fingers loosen before the hand moves and close as the weight comes on
  // it, after they have touched.
  const loosen = (at, over) => smooth((time - at) / over + .5);
  const slack = j => j ? GIVE * loosen(holds[j - 1].until + .05, .2) * (1 - smooth((time - holds[j].from + .2) / .25)) : 1 - smooth((time - holds[0].touch + .2) / .4);
  const open = Math.max(now.line ? LOOSE * (1 - now.firm(time)) : 0, slack(i), before ? slack(i - 1) : 0, holds[i + 1] ? slack(i + 1) : .8 * loosen(now.until, .3));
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
  const curl = blend(curlOf(before ?? now, time), curlOf(now, time), smooth(u)), wrap = () => bend(skeleton, plan, curl, result, open, open + (1 - open) * risen);
  wrap();
  if (risen > 0) spare(skeleton, plan, risen);
  // A wrist at the end of its range lets the fingers hang: lift them over.
  const over = smooth((away - .1) / .15) * Math.max(0, ...digits(skeleton, key).map(chain => {
    const tip = chain[2].getWorldPosition(new Vector3()), beyond = tip.clone().sub(target.spot).dot(target.out), short = Math.max(0, plan.radius + .045 - above(tip));
    return smooth((beyond + plan.radius + .14) / .16) * short * short / (short + .015);
  }));
  if (over > 0) {
    target.wrist.addScaledVector(target.up, over);
    result = solve();
    wrap();
  }
  // Away from the rail the fingers hang as loosely as in the swing.
  const calm = smooth((away - .12) / .3);
  if (calm > 0) links[3].traverse(b => { if (b.isBone && b !== links[3]) b.quaternion.slerp(free[links.indexOf(b)], calm); });
  if (weight < 1 / 3) links.forEach((b, j) => { const held = b.quaternion.clone(); b.quaternion.copy(free[j]).slerp(held, smooth(3 * weight)); });
  lend(skeleton, links, free);
  links[0].updateWorldMatrix(false, true);
  return { side: plan.side, hold: u === 1 && weight === 1 && time >= now.from ? i : null, weight, position: target.spot, wrist: links[3].getWorldPosition(new Vector3()), miss: result.positionError, turned: result.orientationError, wristFlex: result.wristFlex, wristDeviation: result.wristDeviation, elbowFlex: result.elbowFlex };
}
