// Walls, furniture and rails beside somebody who loses the balance: where no foot and no body can be, and what a hand finds
// there to push on or to hold. No Three.js. Metres, newtons and seconds on the floor, { x, z }, or [x, z] inside.
// Method and sources: docs/recovery.md.
import { expectNumbers, expectOptions } from '../shared/options.mjs';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = x => { const u = clamp(x); return u * u * (3 - 2 * u); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const plus = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1]];
const unit = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l]; };

// The ankle stays so far from a wall beside the shoe, `toe` ahead of it and `heel` behind it.
const SHOE = { side: .08, toe: .23, heel: .09 };
// Newtons that one hand brings up at `most`, and rests with when it has nothing to do. An arm that is folded up to `near` of its
// length gives way like a spring, in newtons for each metre and for each metre a second, and it is straight at `long`. It lets go when the body is `behind` metres past it.
export const HAND = { most: 300, idle: 8, stiff: 1300, damped: 330, near: .32, long: .97, rub: .4, behind: { holds: .3, rests: .2, pushes: .2 } };
// From what a hand touches to the joint of the wrist, up and towards the body: round a rail, flat on a table, flat on a wall.
const WRIST = { holds: [.05, .05], rests: [.034, .05], pushes: [-.05, .034] };
// The shoulder or the back that hits the wall itself.
const BUMP = { stiff: 9000, damped: 700, most: 1600 };
// The hand is there after `least` seconds and what it needs for the way, at `speed` metres a second. It takes hold of what is as high as a
// table or a rail, between `low` and `high`, and lies flat on a wall `below` the shoulder.
// It goes there when the body falls towards it by `falls` metres or more and would come to rest closer than `soon`, for each
// metre of arm.
const REACH = { least: .08, speed: 2.8, low: .65, high: 1.25, below: .12, ahead: { holds: .22, rests: .22, pushes: .3 }, soon: .8, falls: .1, wait: .7 };

// `obstacles` as the scene gives them: walls and rails { from, to }, round things { x, z, radius } and square ones
// { x, z, size: [w, d], yaw }. `height` is that of the top, `rail: true` something that a hand can close on.
export function readRoom(obstacles) {
  if (!Array.isArray(obstacles)) throw new TypeError('Expected obstacles, a list of walls, rails and furniture');
  return obstacles.map(thing => {
    expectOptions(thing, ['from', 'to', 'x', 'z', 'radius', 'size', 'yaw', 'height', 'rail'], 'part of an obstacle');
    const { from, to, x, z, radius, size, yaw = 0, height, rail = false } = thing;
    if (height !== undefined && !(height > 0)) throw new RangeError('Expected the height of an obstacle in metres');
    if (typeof rail !== 'boolean') throw new TypeError('Expected `rail`, true or false');
    if (rail && !(from && to)) throw new TypeError('Expected a rail { from, to }');
    const top = height ?? (rail ? .92 : Infinity), own = { top, rail };
    if (from && to) {
      expectNumbers({ 'from.x': from.x, 'from.z': from.z, 'to.x': to.x, 'to.z': to.z, radius: radius ?? 0 }, 'a wall');
      if (Math.hypot(to.x - from.x, to.z - from.z) < .05) throw new RangeError('Expected a wall or a rail with some length');
      return { ...own, shape: 'wall', a: [from.x, from.z], b: [to.x, to.z], radius: radius ?? (rail ? .02 : 0) };
    }
    if (size) {
      expectNumbers({ x, z, w: size[0], d: size[1], yaw }, 'a piece of furniture');
      return { ...own, shape: 'box', at: [x, z], half: [size[0] / 2, size[1] / 2], axes: [[Math.cos(yaw), Math.sin(yaw)], [-Math.sin(yaw), Math.cos(yaw)]] };
    }
    if (radius === undefined) throw new TypeError('Expected an obstacle: a wall { from, to }, or something { x, z, radius } or { x, z, size }');
    expectNumbers({ x, z, radius }, 'something round');
    return { ...own, shape: 'round', at: [x, z], radius };
  });
}

// How far a point is from a thing, negative inside, which way leads `out`, and the nearest place `at` on its surface.
// A wall has its room where the body, `from`, is.
export function near(thing, p, from = p) {
  if (thing.shape === 'round') { const out = unit(plus(p, thing.at, -1)), gap = Math.hypot(...plus(p, thing.at, -1)) - thing.radius; return { gap, out, at: plus(p, out, -gap) }; }
  if (thing.shape === 'box') {
    const d = plus(p, thing.at, -1), local = thing.axes.map(axis => dot(d, axis)), over = local.map((x, i) => Math.abs(x) - thing.half[i]), way = local.map(x => Math.sign(x) || 1);
    let out, gap;
    if (over[0] <= 0 && over[1] <= 0) { const i = over[0] > over[1] ? 0 : 1; gap = over[i]; out = thing.axes[i].map(x => way[i] * x); }
    else { const far = over.map(x => Math.max(0, x)); gap = Math.hypot(...far); out = [0, 1].map(k => (thing.axes[0][k] * way[0] * far[0] + thing.axes[1][k] * way[1] * far[1]) / gap); }
    return { gap, out, at: plus(p, out, -gap) };
  }
  const { a, b, radius } = thing, along = plus(b, a, -1), long = Math.hypot(...along), way = unit(along), u = dot(plus(p, a, -1), way), normal = [-way[1], way[0]], side = Math.sign(dot(plus(from, a, -1), normal)) || 1, n = normal.map(x => x * side);
  if (u >= 0 && u <= long) { const gap = dot(plus(p, a, -1), n) - radius; return { gap, out: n, at: plus(p, n, -gap), along: way, inside: true }; }
  const end = u < 0 ? a : b, d = plus(p, end, -1), gap = Math.hypot(...d) - radius, out = unit(d);
  return { gap, out, at: plus(p, out, -gap), along: way };
}

// The way out for a point `[x, y, z]`, y above the floor, that is inside of something: how `deep` it is, and which way. Null for one that is free.
// Whatever is lower than a person can be fallen over: what lies behind a low wall is free again.
const THIN = .25;
export function wayOut(room, [x, y, z], from) {
  let found = null;
  for (const thing of room) {
    if (y >= thing.top) continue;
    const { gap, out } = near(thing, [x, z], from), up = thing.top - y;
    if (gap >= 0 || thing.shape === 'wall' && up < Infinity && -gap > THIN + thing.radius) continue;
    if (Math.min(up, -gap) > (found?.deep ?? 0)) found = up < -gap ? { deep: up, normal: [0, 1, 0] } : { deep: -gap, normal: [out[0], 0, out[1]] };
  }
  return found;
}

// Where a way through the points `path`, each [x, z], first leads into something, or null.
export function blocked(room, path) {
  for (const [i, p] of path.entries()) for (const { shape, a, b, ...thing } of room) {
    if (shape !== 'wall') { if (near({ shape, ...thing }, p).gap < 0) return p; continue; }
    if (!i) continue;
    // A wall lies across the way when each of the two has its ends on both sides of the other.
    const q = path[i - 1], aside = (from, to, x) => (to[0] - from[0]) * (x[1] - from[1]) - (to[1] - from[1]) * (x[0] - from[0]);
    if (aside(a, b, p) * aside(a, b, q) < 0 && aside(q, p, a) * aside(q, p, b) < 0) return p;
  }
  return null;
}

// Where an ankle can be, as close as possible to `p`, with a shoe that points `ahead`. Null when there is no place within reach.
export function clearFoot(room, p, ahead, from) {
  let at = p;
  for (let k = 0; k < 4; k++) {
    let moved = false;
    for (const thing of room) {
      const { gap, out } = near(thing, at, from), along = -dot(out, ahead), need = SHOE.side + (along > 0 ? (SHOE.toe - SHOE.side) * along ** 2 : (SHOE.heel - SHOE.side) * along ** 2);
      if (gap < need - 1e-6) { at = plus(at, out, need - gap); moved = true; }
    }
    if (!moved) return at;
  }
  return Math.hypot(...plus(at, p, -1)) < .6 && room.every(thing => near(thing, at, from).gap > SHOE.side - .01) ? at : null;
}

// What a hand can find when the body, at `c`, would come to rest at `rest` and `goes(t)` is where the shoulders are then: { side, thing, at, out, y,
// way, wrist, high, touch }, `wrist` and `high` for the joint of the hand, and seconds from now. `arms` is { half, reach, height } of the shoulders, `ahead` and `left` how the body stands, and
// `busy` hands can't go.
export function handsFor(room, { c, goes, rest, ahead, left, arms, busy = [], since = 0 }) {
  const found = [];
  for (const thing of room) {
    const grips = thing.top >= REACH.low && thing.top <= REACH.high, y = grips ? thing.top : arms.height * (1 - REACH.below);
    if (thing.top < REACH.low || !grips && thing.top < y + .1) continue;
    const { gap: last } = near(thing, rest, c), { out } = near(thing, c, c), side = -dot(out, left), front = -dot(out, ahead);
    const kind = thing.rail ? 'holds' : grips ? 'rests' : 'pushes', [up, short] = WRIST[kind];
    // A fall towards it, or away from a rail that a hand can hold.
    const { gap: now } = near(thing, c, c), falls = last - arms.half * Math.abs(side) < REACH.soon * arms.reach && now - last > REACH.falls;
    if (!falls && !thing.rail) continue;
    // The hands don't find what is behind the back.
    const hands = Math.abs(side) > .35 ? (front > -.8 ? [side > 0 ? 'left' : 'right'] : []) : front > 0 ? ['left', 'right'] : [];
    for (const hand of hands) {
      if (busy.includes(hand) || found.some(h => h.side === hand)) continue;
      const k = hand === 'left' ? 1 : -1, shoulder = t => plus(goes(t), left, k * arms.half), hangs = near(thing, plus(c, left, k * (arms.half + .05)), c).gap;
      for (let t = REACH.least; t <= REACH.wait; t += .04) {
        const top = shoulder(t), { gap, at, out: n, inside } = near(thing, plus(top, ahead, REACH.ahead[kind] * Math.abs(side)), c), wrist = plus(at, n, short), high = Math.hypot(...plus(top, wrist, -1), arms.height - y - up), way = Math.hypot(hangs, y + up - arms.height + arms.reach);
        if (gap < 0 && !falls || thing.shape === 'wall' && !inside || high > HAND.long * .97 * arms.reach || t < REACH.least + way / REACH.speed) continue;
        found.push({ side: hand, thing, at, out: n, y, way: kind, wrist, high: y + up, touch: since + t });
        break;
      }
    }
  }
  return found;
}

// What the hands and a wall do to the body, in newtons at the height of the shoulders: [x, z, how much of it hurts].
// A hand on something is one more place to press on, and gives what the shoes lack, `want`, as far as an arm can: flat on a wall or a
// table it only pushes, and rubs by as much as it presses. Closed on a rail it also pulls. The shoulders are where the
// lean `turn` takes them, `lever` metres for each radian.
export function contact(room, hands, { t, c, v, turn = [0, 0], spin = [0, 0], left, arms, lever, want = [0, 0] }) {
  const force = [0, 0, 0], top = plus(c, turn, lever), fast = plus(v, spin, lever), helps = hands.filter(h => t >= h.touch && t < (h.leave ?? Infinity) && holds(h, { top, left, arms }));
  for (const hand of helps) {
    const { side, wrist, out, high, way, touch } = hand, gap = dot(plus(plus(top, left, (side === 'left' ? 1 : -1) * arms.half), wrist, -1), out), on = smooth((t - touch) / .08) / helps.length, wish = dot(want, out);
    const long = Math.sqrt(Math.max(.01, arms.reach ** 2 - (arms.height - high) ** 2)), folds = HAND.near * long - gap;
    const push = clamp(wish + (folds > 0 ? HAND.stiff * folds + HAND.damped * Math.max(0, -dot(fast, out)) : 0), way === 'holds' ? -HAND.most : folds > 0 ? 0 : HAND.idle, HAND.most);
    const aside = plus(want, out, -wish), much = Math.hypot(...aside), rubs = Math.min(much, way === 'holds' ? HAND.most / 2 : HAND.rub * push);
    for (const i of [0, 1]) force[i] += on * (push * out[i] + (much > 1e-6 ? rubs * aside[i] / much : 0));
    force[2] += on * Math.max(0, Math.abs(push) - HAND.idle);
  }
  for (const thing of room) if (thing.top > .5) {
    // The hips meet what is low, the shoulders what is high.
    const high = thing.top > arms.height - .2, p = high ? top : c, { gap, out } = near(thing, p, c), half = high ? arms.half * (.55 + .45 * Math.abs(dot(out, left))) + .05 : .17, deep = half - gap;
    if (deep > 0) { const push = clamp(BUMP.stiff * deep - BUMP.damped * dot(high ? fast : v, out), 0, BUMP.most); for (const i of [0, 1]) force[i] += push * out[i]; force[2] += 4 * push; }
  }
  return force;
}
// Whether a hand can stay where it is, with the middle of the shoulders at `top`.
export function holds({ side, at, wrist, high, way }, { top, left, arms }) {
  const k = (side === 'left' ? 1 : -1) * arms.half, far = Math.hypot(top[0] + k * left[0] - wrist[0], top[1] + k * left[1] - wrist[1], arms.height - high);
  return far < HAND.long * arms.reach && (top[1] - at[1]) * left[0] - (top[0] - at[0]) * left[1] < HAND.behind[way];
}

// A hand that has found something stays there for `least` seconds, and as long as it has more than `idle` newtons to give or the
// body is still off its balance, unless the arm is too short by then. An arm that lets go is free for the next
// hold after `again` seconds, and until `after` seconds later it only `swings` by this share.
const HOLD = { least: .3, idle: 12, calm: .22, again: .1, swings: .35, after: .6 };
const XZ = [0, 1];
// The hands and the walls through one recovery. `arms` is { half, reach, height, gives } of the shoulders, which come down by `gives` as the knees give, `mass` and `height`
// are those of the body, `firm` how hard it falls, in 1/s², and `lever` how far the shoulders go for each radian of the trunk. Hands
// that are `full` don't let go of what they have. `see()` tells { t, low, alarm, frightened }, and a tick takes `dt` seconds.
export function beside(room, { arms, mass, height, firm, lever, full = [], dt, see }) {
  const hands = [], share = arms.height / height / mass;
  let looked = -1;
  const shoulders = (more = 0) => ({ ...arms, height: arms.height - arms.gives * Math.min(1, see().low + more) });
  // The push at the shoulders, in newtons, that would do what the shoes can't.
  const wanted = ([f, l], ahead, left) => XZ.map(i => -firm / share * (f * ahead[i] + l * left[i]));
  return {
    // What hands and walls do to the body: `push`, in m/s², `tilt`, the same for the trunk, and `hurts`, how much of it is hard work.
    gives({ ahead, left, lacks, ...state }) {
      const f = contact(room, hands, { ...state, left, arms: shoulders(), lever, want: wanted(lacks, ahead, left) });
      return { push: XZ.map(i => f[i] * share), tilt: XZ.map(i => .36 * clamp(arms.height / height - .9, -.1, .4) * f[i] / mass), hurts: f[2] / mass };
    },
    // Hands go to what they can push on or hold, once the arms answer. `rest` is where the body would come to rest, and `course()` takes it one tick
    // further and gives where the shoulders are.
    reach({ c, rest, ahead, left, course }) {
      const { t, alarm, frightened } = see(), way = [];
      if (!frightened || alarm < HOLD.calm || t - looked < .015) return;
      looked = t;
      const goes = t => { const n = Math.round(t / dt); while (way.length <= n) way.push(course()); return way[n]; }, busy = [...full, ...hands.filter(h => !(h.leave < t - HOLD.again)).map(h => h.side)];
      for (const hand of handsFor(room, { c, goes, rest, ahead, left, arms: shoulders(.3), busy, since: t })) hands.push({ ...hand, from: t, leave: Infinity });
    },
    // A hand lets go when it has nothing left to do, or the body has gone on too far.
    letGo({ c, turn, ahead, left, lacks = [0, 0] }) {
      const { t, alarm } = see(), top = plus(c, turn, lever), want = wanted(lacks, ahead, left);
      for (const h of hands) if (h.leave === Infinity) {
        const works = contact([], [h], { t, c, v: [0, 0], turn, left, arms: shoulders(), lever, want })[2], gone = !holds(h, { top, left, arms: shoulders() });
        if (gone && t > h.touch || alarm < HOLD.calm && t > h.touch + HOLD.least && works < HOLD.idle) h.leave = t; else if (gone && t < h.touch - .02 && t > h.touch - .06) h.leave = h.touch = t;
      }
    },
    // How freely an arm swings.
    frees: side => hands.some(h => h.side === side && see().t < h.leave + HOLD.after) ? HOLD.swings : 1,
    held: () => hands.filter(h => h.leave > h.touch).map(h => ({ ...h, leave: Math.min(h.leave, see().t) })),
  };
}
