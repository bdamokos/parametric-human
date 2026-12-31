// How a standing body keeps its balance on a floor that speeds up, brakes and
// sways. No Three.js. Metres, newtons, seconds, radians, in the frame of the
// body: +X left, +Z forward, the origin between the feet at the start.
// Method and sources: docs/passengers.md.
import { floorGravity, resolveGravity } from './gravity.mjs';
import { table } from './rolling.mjs';
import { draw } from '../shared/seeded.mjs';
import { capture } from './capture.mjs';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = x => { const u = clamp(x); return u * u * (3 - 2 * u); };
const soft = (x, most) => most * Math.tanh(x / most);

const HZ = 60, SUB = 4, QUIET = 24;
// Ankles answer a push after this many seconds, and feel it build up over FELT.
const DELAY = .1, FELT = .16;
// A push that changes by more than this, in m/s³, surprises: from none of it to all of it.
const SUDDEN = [6, 12];
// How firmly the ankles bring the body back: cycles per second and damping. When
// the push is over and the shoes leave room, the body is `loose` and swings once
// past the place where it comes to rest, more so with a `hold`, which damps it too.
const ANKLE = { rate: 2 * Math.PI * .5, damping: .75, loose: .5, hold: .45 };
// The trunk swings about the hips when the feet can't do any more. Head, arms
// and trunk: share of the body mass, height of its centre over the hips as a
// share of the height of the body's centre, and its inertia about it as a share
// of its mass times that height squared. It bends by `most` ahead, by `side`
// and by `back`, where the spine soon stops it.
const TRUNK = { mass: .678, height: .36, spread: .55, rate: 2 * Math.PI * .75, damping: .7, most: .5, side: .35, back: .16, pull: 2.2 };
// Newtons per metre in a straight arm, newton seconds per metre, and the most
// that a hand holds on to.
const ROPE = { stiffness: 5000, damping: 300 }, GRIP = 300;
// An arm that is folded up braces: it gives way softly and doesn't throw the body back.
const BRACE = { stiffness: 1100, damping: 700 };
// Knees and ankles under a shaking floor.
const KNEES = { rate: 2 * Math.PI * 2.2, damping: .45 };
// The pressure under a shoe stays this far inside its edge, and people lean into
// a push by so much at most.
// Who has a hold leans less, or sways in their own manner, back by up to `HANG`, as
// long as that takes no step. Who has none leans further into a push that lasts,
// by the share FULL of what it takes, in about SETTLE seconds, and stops at once
// when it ends.
const EDGE = .035, LEAN = .07, HELD = .4, HANG = .12, FULL = .5, SETTLE = 1.5;
// The most of a push that the hands take together.
const MOST = .7;
// A step comes when the body, as far as the person can feel it by now, would come to rest
// `late` metres beyond the shoes, or without a hold as soon as the trunk is `bent`. While
// nothing pushes, a hand on its hold steadies the body up to `held` beyond them. Seconds
// from the decision to lift-off, `soon` at least, and in the air, with so much more for each
// metre. The foot lands
// `past` the place where the body would come to rest, and never leaves the feet
// further apart than `apart`. In a push beyond `pushed` it does not come closer to
// the other one. After `rest` quiet seconds people keep their feet where they
// are, unless they are `wide` or `long` apart, or `still` metres further from each
// other than at first when nothing pushes, or only `least` when they hardly stand
// on them. While a push up to `lasting` goes on evenly, one foot comes closer by the
// share `closer` of the way.
const STEP = { ready: .28, soon: .08, air: .2, quick: .035, longer: .08, rest: 1, late: .02, held: .05, bent: .15, most: .6, least: .08, past: .04, apart: .72, pushed: .4, wide: .42, long: .45, still: .24, lasting: 1.4, closer: .6, strong: [2, 3.2], fast: [.9, 1.4], stretch: [.1, .3, .3, .3], widen: .14, under: .38, trail: .44, loaded: .2, eased: .04, wait: .14, lunge: [4, 1.2, .25] };
// Seconds in which the body goes over to where it stands from then on.
const OVER = { step: .12, back: .5 };
// Seconds in which an arm on a hold gets used to a new place.
const USED = { rest: 1, back: .3, along: .1 };
// Nobody without a hold stands through a push beyond this, in m/s².
const WILD = 4.5;
// Seconds by which a step can come later, metres by which it can go further, and whether
// the other foot takes it.
const CHANGES = [[-.06, 0], [-.12, 0], [.06, 0], [0, .12], [-.08, .12], [0, 0, true], [-.12, 0, true], [0, .24], [.06, .12]];
// Who takes more than FEW steps one after the other, two with the same foot or two SMALL ones,
// tries this many other ways to get by with less. AGAIN is what a second step with one foot costs.
const FEW = 2, WAYS = 28, AGAIN = 1.1, SMALL = .22;
// Who holds on to a pole braces against it, and keeps face and trunk clear of it: the trunk bends
// no further than `bend`, nobody settles nearer than `room` beyond what the arm likes, and a
// foot stops `before` it, or `clear` of it if that takes no more steps, unless it goes past
// more than `aside` from it. The hold takes `damping` times the speed out, the ankles more by
// `ankles`, and the arm gets used to a new place in `rest` seconds. A push of the hand that will
// fade counts for the feet only in part: `fades` of it is left out.
const POST = { bend: .25, room: .03, before: .1, clear: .2, aside: .34, damping: 2, ankles: .15, rest: .3, fades: .7 };
// With a hand on something firm, a foot that has caught the body stands for so many seconds, if it can.
const STAND = .35;
// Feet that are further than this share of the height of the body's centre from below it
// take the hips down low, and beyond DEEP into a lunge that few get out of easily.
const SUNK = .42, DEEP = .6;
// How much further a step goes in a hard push, tried one after the other.
const STRIDES = [0, .1, .2, .3];
// Seconds by which a hand may let go before it would be torn off, and what a second of
// that costs, in steps.
const EARLIER = [.02, .12, .25, .4], SOONER = 3;
// A hand that was torn off its hold loses its force in `off` seconds. It goes back
// `steady` seconds after the last step, once the body is quiet and the hold is
// `near`er than the arm can get, in `reach` seconds, and pulls again after `on`
// more, unless a push beyond `calm` comes meanwhile. Out of reach the person walks there first, but not
// in a push beyond `shy`: a foot goes half of `walk` metres past the other one, in `stride` seconds and
// with a `pause` in between. Before the first step both feet `push` for about so many seconds, up to `shift`,
// until the body falls the right way. It gets up to `fall` metres beyond the shoes on the way, and a foot
// lands up to `miss` metres from its place to catch it. The feet are `much` apart from this many metres on.
const HAND = { off: .08, on: .35, steady: .35, near: .06, reach: .65, walk: .6, stride: .42, pause: .07, push: .15, fall: .1, miss: .1, much: .2, shift: 1, calm: 1.6, shy: .6 };

// An arm that is nearly straight pulls like a rope, and one that is folded up
// pushes back. False when the hand would be torn off.
function taut({ x, z, reach, near, slack }, moved, speed, force) {
  const dx = x - moved[0], dz = z - moved[1], far = Math.hypot(dx, dz) || 1e-6, off = far > reach ? far - reach : Math.min(0, far - near);
  // Positive when the hold gets nearer.
  const closing = (speed[0] * dx + speed[1] * dz) / far, { stiffness, damping } = off < 0 ? BRACE : ROPE, tight = GRIP * Math.tanh((stiffness * off - damping * closing * Math.min(1, Math.abs(off) / (off < 0 ? .03 : .01))) / GRIP), pull = off < 0 ? Math.min(0, tight) : tight;
  force[0] += pull * dx / far;
  force[1] += pull * dz / far;
  return off < slack;
}

// An arm that comes tight pulls within a few milliseconds. The hand and the strap show
// it over a tenth of a second.
export const evened = (list, near = 6) => list.map((_, i) => { let sum = 0, all = 0; for (let k = -near; k <= near; k++) { const w = (1 - (k / (near + 1)) ** 2) ** 2; sum += w * list[clamp(i + k, 0, list.length - 1)]; all += w; } return sum / all; });

// How one person rides: how many seconds the push takes to get to the body through
// soft or stiff legs, what share of the lean the `pelvis` takes, and how much later
// the `trunk` goes along. As long as no step is needed,
// people with a hold have their own `pace` in the ankles and pull more or less with
// the `hands`. With one hand they `lean` into the push, with two they `hang` back
// from it.
export function mannerOf(key) {
  const between = (slot, a, b) => a + (b - a) * draw(key, slot);
  return { late: Math.max(0, between(0, -.05, .2)), pelvis: between(2, .3, .6), trunk: between(3, .09, .17), pace: between(4, .5, 1.05), lean: between(5, .3, 1.2), hang: between(5, .15, .7), hands: between(6, .75, 1.25) };
}

// Corners of the ground that a set of shoes covers, counterclockwise.
function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = list => {
    const out = [];
    for (const c of list) {
      while (out.length > 1 && (out.at(-1)[0] - out.at(-2)[0]) * (c[1] - out.at(-2)[1]) <= (out.at(-1)[1] - out.at(-2)[1]) * (c[0] - out.at(-2)[0])) out.pop();
      out.push(c);
    }
    return out.slice(0, -1);
  };
  const ring = [...half(p), ...half(p.reverse())];
  // Each edge as its first corner, its way and its length.
  return ring.map(([ax, az], i) => { const [bx, bz] = ring[(i + 1) % ring.length], dx = bx - ax, dz = bz - az; return { ax, az, dx, dz, long: Math.hypot(dx, dz) }; });
}

const corners = ({ x, z, yaw }, { heel, toe, half }) => [[-half, heel], [half, heel], [half, toe], [-half, toe]].map(([a, b]) =>
  [x + a * Math.cos(yaw) - b * Math.sin(yaw), z + a * Math.sin(yaw) + b * Math.cos(yaw)]);

// How far a point lies outside a hull (negative inside), and the nearest place
// on or in it.
function against(outline, x, z) {
  let gap = -Infinity, best = Infinity, px = x, pz = z;
  for (let i = 0; i < outline.length; i++) { const e = outline[i]; gap = Math.max(gap, ((x - e.ax) * e.dz - (z - e.az) * e.dx) / e.long); }
  if (gap <= 0) return { gap, x, z };
  for (let i = 0; i < outline.length; i++) {
    const { ax, az, dx, dz, long: l } = outline[i];
    const u = clamp(((x - ax) * dx + (z - az) * dz) / (l * l)), qx = ax + u * dx, qz = az + u * dz, d = Math.hypot(x - qx, z - qz);
    if (d < best) { best = d; px = qx; pz = qz; }
  }
  return { gap: best, x: px, z: pz };
}

// `motion(t)` gives the acceleration of the floor { x, y, z } in m/s². `feet` is
// { left, right } as { x, z, yaw } under the ankles. `holds` are what the hands
// have, each { height, above, share, stiffness, damping, most, arm }: its height
// over the floor and over the body's centre, the share of a push that it takes,
// the stiffness and the greatest force as { x, z }, and { height, x, z, reach, near,
// slack } of the shoulder: the way from there to the hold, how far off it can be
// along the floor at most and at least, and how much further tears the hand off.
// `manner` comes from `mannerOf`. Feet go ahead as far as `room`. The
// result can be read at any time in any order.
export function planBalance(options) {
  const field = resolveGravity(options.gravity).vector, down = floorGravity(field);
  if (down < 1e-5) throw new RangeError('Ground balance requires gravity into the floor. Use a free-float locomotion plan for weightlessness.');
  if (field.x || field.z) {
    const { motion } = options;
    options = { ...options, motion: t => {
      const { x = 0, z = 0, ...rest } = motion(t);
      return { ...rest, x: x - field.x, z: z - field.z };
    } };
  }
  const { motion, duration, holds, letGo } = options, times = Array.from({ length: Math.ceil(duration * 10) }, (_, i) => motion(i / 10));
  // Every attempt goes over the same floor.
  const floors = [], floorAt = (i, t) => floors[i] ??= motion(t);
  // Attempts share all that comes before the first step they take differently: `starts` has the last
  // quiet moment before each step. A change to a step that nobody gets to changes nothing, and who
  // is past `most`, in what the steps cost, need not go on.
  const tried = new Map(), starts = new Map();
  let longest = 0;
  const attempt = (changes, way, most = Infinity) => {
    // The search for the next feet knows nothing of lunges and strides.
    const { free, deep, stretch, ...rest } = way, own = JSON.stringify([rest, free ? [] : [deep, stretch]]), names = [own];
    for (let k = 0; k < longest; k++) names.push(names[k] + (changes[k] ?? [0, 0]) + ';');
    for (const name of names) { const known = tried.get(name); if (known && !(known.most < most)) return { ...known, changes, way }; }
    let next;
    const start = starts.get(names.findLast(name => starts.has(name)));
    let made = start?.made ?? 0;
    const name = k => own + Array.from({ length: k }, (_, j) => (changes[j] ?? [0, 0]) + ';').join('');
    const keep = (k, at) => { made = k + 1; longest = Math.max(longest, made); if (at) starts.set(name(k), at); };
    try { const plan = balance({ ...options, floorAt, down }, changes, way, { start, most, keep }); next = plan ? { plan } : { most }; } catch (error) { if (!error.fall) throw error; next = { error, ...error.fall }; }
    tried.set(name(made), next);
    return { ...next, changes, way };
  };
  // Who has both hands on something is taken along by the push, or less so if that would
  // take a step.
  if (holds?.length && !letGo?.length) for (const easy of holds.length > 1 ? [1, .6, .3] : [1]) { const { plan } = attempt([], { easy }); if (plan && !plan.steps.length) return plan; }
  const wild = times.some(({ x = 0, z = 0 }) => Math.hypot(x, z) > WILD);
  // Who would fall changes one of the last steps, up to a push that throws
  // everybody, and goes on from the change that helps longest.
  const mend = first => {
    let best = first;
    for (let round = 0; !best.plan && !(wild && (!holds?.length || first.free)) && round < 15; round++) {
      // Down into a lunge, if nothing else helps, and into a deeper one.
      if (round && round % 5 === 0) { const { changes, way } = first; best = attempt(changes, { ...way, deep: round / 5 }); if (best.plan) break; }
      const { changes, steps, way } = best;
      search: for (let k = steps - 1; k >= Math.max(0, steps - 5); k--) for (const change of CHANGES) {
        const next = attempt(Object.assign(changes.slice(0, k), { [k]: change }), { ...way, hurry: true });
        if (next.plan || next.t > best.t) best = next;
        if (next.plan) break search;
      }
    }
    return best;
  };
  let best = attempt([], { letGo });
  if (letGo) {
    // Who can't keep the hold lets go of it, at the last moment or somewhat earlier.
    for (let round = 0; !best.plan && !best.free && round < 6; round++) {
      const known = best.way.letGo, ways = EARLIER.map(early => best.t - early).filter(t => t > (known.at(-1) ?? 0)).map(t => attempt([], { letGo: [...known, t], hurry: true }));
      const next = ways.find(way => way.plan) ?? ways.sort((a, b) => b.t - a.t)[0];
      if (!next) break;
      best = next;
    }
    // Or before a step that the hand would spoil.
    const last = best.way.letGo.at(-1), sooner = () => EARLIER.map(early => last - early - .05).filter(t => t > (best.way.letGo.at(-2) ?? 0)).map(t => attempt([], { letGo: [...best.way.letGo.slice(0, -1), t], hurry: true }));
    if (last !== undefined && best.plan && bursts(best.plan).some(clumsy)) for (const next of sooner()) if (next.plan && cost(next.plan) + SOONER * (last - next.way.letGo.at(-1)) < cost(best.plan) - .4) best = next;
    if (last !== undefined && !best.plan) for (const next of [best, ...sooner().sort((a, b) => b.t - a.t)].slice(0, 4)) { const mended = next.plan ? next : mend(next); if (mended.plan) { best = mended; break; } }
  }
  if (!best.plan && !holds?.length) best = attempt([], { hurry: true });
  best = mend(best);
  if (best.error) throw best.error;
  const plan = fewer(best, attempt);
  if (!options.post || !plan.steps.length) return plan;
  const next = mend(attempt([], { letGo, clear: true })), clear = next.plan && fewer(next, attempt);
  return clear && cost(clear) < cost(plan) + .1 ? clear : plan;
}

// Catching steps that come one soon after the other.
const bursts = ({ steps }) => {
  const out = [];
  for (const { back, lift, land, made, side, from, to } of steps) if (!back) {
    let now = out.at(-1);
    if (!(lift - now?.end < 1)) out.push(now = { first: made, count: 0, twice: 0, small: 0 });
    now.count++; now.twice += now.side === side; now.side = side; now.end = land;
    if (Math.hypot(to.x - from.x, to.z - from.z) < SMALL) now.small++;
  }
  return out;
};
const clumsy = ({ count, twice, small }) => count > FEW || twice > 0 || small > 1;
// What the steps of a plan and hips that sink far cost, and more so many steps in a row.
const cost = plan => bursts(plan).reduce((sum, { count, twice }) => sum + .7 * Math.max(0, count - FEW) + AGAIN * twice, 0) + plan.steps.reduce((sum, { back, walk, from, to }) => sum + (walk ? .7 * Math.hypot(to.x - from.x, to.z - from.z) : back ? .3 : 1 + .5 * Math.hypot(to.x - from.x, to.z - from.z)), 18 * Math.max(0, plan.sunk - SUNK * plan.height) + 30 * Math.max(0, plan.sunk - DEEP * plan.height));

// One long step rather than many small ones, but not so long that the hips sink
// between the feet.
function fewer(best, attempt) {
  let tries = 0;
  const within = less => cost(best.plan) - less;
  // The search for the next feet looks several steps ahead, and always takes one foot after the other.
  if (bursts(best.plan).some(clumsy)) for (const change of [[], [[-.06, 0]], [[0, .1]], [[-.12, .06]], [[0, 0, true]]]) {
    const next = attempt(change, { ...best.way, free: true }, within(0));
    if (next.plan && cost(next.plan) < cost(best.plan)) best = next;
    if (!bursts(best.plan).some(clumsy)) break;
  }
  if (bursts(best.plan).some(clumsy) || best.plan.sunk > SUNK * best.plan.height) for (const changes of best.changes.length ? [[], best.changes] : [[]]) for (const stretch of STRIDES) {
    const next = attempt(changes, { ...best.way, stretch }, within(.4));
    if (next.plan && cost(next.plan) < cost(best.plan) - .4) best = next;
  }
  const look = (ks, changes) => {
    const from = best;
    for (const k of ks) for (const change of changes) if (k >= 0 && tries++ < WAYS) {
      const next = attempt(Object.assign(from.changes.slice(0, k), { [k]: change }), from.way, within(.4));
      if (next.plan && cost(next.plan) < cost(best.plan) - .4) best = next;
    }
    return best !== from;
  };
  for (const burst of bursts(best.plan)) if (clumsy(burst)) look([burst.first, burst.first + 1, burst.first + 2], [[0, 0, true], [0, .12], [-.06, .06], [.06, .12], [-.12, .12], [0, .2], [.06, 0]]);
  // Out of a deep lunge into anything that keeps the hips higher.
  if (best.plan.sunk > DEEP * best.plan.height) { const { way, changes, plan } = best; for (const stretch of STRIDES) for (const change of [[0, 0], [-.12, 0], [-.12, 0, true], [0, .12], [0, 0, true]]) { const next = attempt(Object.assign([...changes], { [plan.lowest]: change }), { ...way, stretch }, within(0)); if (next.plan && cost(next.plan) < cost(best.plan)) best = next; } }
  // Another place for the step that takes the hips lowest, or for one before it.
  tries = 0;
  while (best.plan.sunk > SUNK * best.plan.height && look([1, 0, 2].map(back => best.plan.lowest - back), [[-.06, 0], [.06, 0], [0, -.1], [0, .12], [-.1, .1]]));
  return best.plan;
}

function balance({ motion, floorAt, down, duration, feet, shoe, height, mass, holds = [], manner, steps: stepping = true, room = Infinity, post, near = 0 }, changes, { hurry, easy, free, deep = 0, stretch = STEP.stretch[deep], clear, letGo = [] } = {}, { start: from, most, keep }) {
  // The hand on a hold comes off at the times `letGo`. Hands on handles stay.
  let releases = [], ease = holds.map(() => [0, 0]);
  let off = null, grasp = 1, sunk = 0, lowest = 0;
  const n = Math.ceil(duration * HZ) + 1, dt = 1 / (HZ * SUB), w2 = down / height, rate = Math.sqrt(w2), names = ['x', 'z', 'turnX', 'turnZ', 'dip', 'px', 'pz', 'gap'];
  let lists = names.map(() => []), pulls = holds.map(() => [[], []]), steps = [], quietly, moving = true, base = null;
  const lag = Math.round(DELAY / dt), pushAt = i => { const { x = 0, z = 0 } = floorAt(i, i * dt); return [x, z]; };
  // Two hands share the work.
  const total = holds.reduce((sum, h) => sum + h.share, 0), taken = Math.min(MOST, total) * (easy ? manner.hands : 1), part = holds.map(h => h.share * taken / total);
  // An arm on a pole or a rail braces and pulls. One on a strap only pulls.
  const firm = /pole|rail/.test(holds[0]?.type) ? 1 : 0;
  // What the hands give more, as an acceleration, when the body goes on by some metres.
  const give = moved => !firm ? [0, 0] : [0, 1].map(k => holds.reduce((sum, h, j) => sum - (j || !off ? soft(moved[k] * h.stiffness[k ? 'z' : 'x'] * h.height / height, h.most[k ? 'z' : 'x']) * h.height / (mass * height) : 0), 0));
  const inertia = TRUNK.mass * TRUNK.height ** 2 * height * TRUNK.spread;
  const inside = { heel: shoe.heel + EDGE, toe: shoe.toe - EDGE, half: shoe.half - EDGE / 2 }, middle = f => [(f.left.x + f.right.x) / 2, (f.left.z + f.right.z) / 2 + (shoe.heel + shoe.toe) / 2];
  let now = { left: { ...feet.left }, right: { ...feet.right } }, stand = hull([...corners(now.left, inside), ...corners(now.right, inside)]), home = middle(now), goal = home, over = OVER.step, move = null, calm = Infinity, partial = false, made = 0, inner = 0;
  let c = [...home = [...home]], v = [0, 0], turn = [0, 0], spin = [0, 0], felt = [0, 0], settled = [0, 0], dip = [0, 0];
  const start = [...home];
  if (from) {
    ({ now, stand, goal, over, calm, partial, made, inner, grasp, sunk, lowest } = from);
    [home, c, v, turn, spin, felt, settled, dip, steps] = from.own.map(list => [...list]);
    ease = from.ease.map(e => [...e]); releases = from.releases.map(r => ({ ...r })); off = from.off ? releases.at(-1) : null;
    const read = list => list.slice(0, Math.ceil(from.i / SUB));
    lists = from.lists.map(read); pulls = from.pulls.map(pair => pair.map(read));
  }
  // How far the feet have gone from their first places, in the middle of both.
  // The body leans from there.
  const gone = t => { const [l, r] = ['left', 'right'].map(side => footAt(steps, side, feet[side], t)); return ['x', 'z'].map(key => (l[key] + r[key] - feet.left[key] - feet.right[key]) / 2); };
  // The strongest push until the hand would be back and has a firm hold.
  const ahead = t => { let most = 0; for (let s = 0; s < 1; s += .1) { const { x = 0, z = 0 } = motion(Math.min(duration, t + s)); most = Math.max(most, Math.hypot(x, z)); } return most; };
  // Where a body has to be heading when a step of a walk lands: over the last ones to rest, and
  // before that far enough past the foot to fall on over it.
  const heading = (now, move) => { const next = { ...now, [move.side]: move.to }, then = walkBack(next, feet, 0, move); if (!then) return middle(next); const end = heading(next, then); return [move.to.x, move.to.z + (shoe.heel + shoe.toe) / 2].map((q, k) => q + (end[k] - q) * Math.exp(-rate * (HAND.pause + HAND.stride))); };
  // Where the weight has to be on the floor to get there in so many seconds.
  const footing = (to, seconds) => { const e = Math.exp(rate * seconds); return [0, 1].map(k => (e * (c[k] + v[k] / rate) - to[k]) / (e - 1)); };
  // A step that carries the body `to` a place, and where it has to be heading as the foot leaves the floor.
  const aimed = (move, to) => { const { x, z } = now[move.side === 'left' ? 'right' : 'left'], s = move.land - move.lift; return Object.assign(move, { heading: to, stride: s, begin: [x, z + (shoe.heel + shoe.toe) / 2].map((q, k) => q + (to[k] - q) * Math.exp(-rate * s)) }); };
  const away = side => Math.hypot(c[0] - now[side].x, c[1] - now[side].z - (shoe.heel + shoe.toe) / 2);
  for (let i = from?.i ?? 0; i < n * SUB; i++) {
    if (!move && (moving || i % QUIET === 0)) {
      if (cost({ steps, sunk, height }) > most) return null;
      quietly = { i, now, stand, goal, over, calm, partial, made, inner, grasp, sunk, lowest, off, own: [home, c, v, turn, spin, felt, settled, dip, steps].map(list => [...list]), ease: ease.map(e => [...e]), releases: releases.map(r => ({ ...r })), lists, pulls };
    }
    const moved = moving; moving = !!move;
    const t = i * dt, floor = floorAt(i, t), a = pushAt(i), known = pushAt(Math.max(0, i - lag)), wish = [0, 0], lean = [0, 0];
    if (!off && letGo[releases.length] <= t) releases.push(off = { lift: t, reach: null, hold: null });
    if (off?.hold <= t && off.hold) off = null;
    grasp = clamp(grasp + (off ? -dt / HAND.off : dt / HAND.on));
    const held = holds.length > (off ? 1 : 0);
    for (const k of [0, 1]) {
      felt[k] += (known[k] - felt[k]) * dt / FELT;
      // Lean into what the hands leave to do, and pull towards that place.
      lean[k] = easy && holds.length > 1 ? soft(-easy * manner.hang * felt[k] / w2, HANG) : clamp((held ? (easy ? manner.lean : HELD) * (1 - taken) : 1) * felt[k] / w2, -LEAN, LEAN);
      const more = held ? -settled[k] : FULL * felt[k] / w2 - lean[k] - settled[k];
      if (!held || releases.length) lean[k] += settled[k] += more * dt / (more * settled[k] < 0 ? FELT : SETTLE);
    }
    if (holds.length && (move || moved)) base = gone(t);
    let holding = true;
    const shoulder = (h, from, turned, foot = [0, 0]) => [0, 1].map(k => foot[k] + (from[k] - foot[k]) * h.arm.height / height + turned[k] * (h.arm.height - height));
    const forces = holds.map((h, j) => {
      const share = j || !releases.length ? 1 : grasp, force = ['x', 'z'].map((key, k) => share * soft(part[j] * felt[k] * mass * height / h.height - h.stiffness[key] * (base[k] + (c[k] - start[k] - lean[k] - base[k]) * h.height / height + turn[k] * h.above - ease[j][k]) - h.damping * (h.type === 'pole' ? POST.damping : 1) * v[k], h.most[key]));
      if ((j || !off) && !taut(h.arm, shoulder(h, [c[0] - start[0], c[1] - start[1]], turn, base), shoulder(h, v, spin), force)) holding = false;
      return force;
    });
    // In a quiet vehicle an arm gets used to where the person stands, and goes along
    // when the weight goes over for a step back.
    const quiet = 1 - smooth(Math.hypot(...felt) / .4);
    if (quiet) holds.forEach((h, j) => { if (j || !off) for (const k of [0, 1]) ease[j][k] += (base[k] + (c[k] - start[k] - lean[k] - base[k]) * h.height / height + turn[k] * h.above - ease[j][k]) * quiet * dt / (move?.heading ? USED.along : move?.back ? USED.back : post ? POST.rest : USED.rest); });
    // What the hands do to the body's centre.
    const pushed = [0, 1].map(k => forces.reduce((sum, f, j) => sum + f[k] * holds[j].height, 0) / (mass * height));
    // Nobody settles closer to a pole than the arm likes.
    let to = goal;
    if (post && !off) { const { x, z, near } = holds[0].arm, d = [x + start[0] - goal[0], z + start[1] - goal[1]], far = Math.hypot(...d) || 1e-6, more = near + POST.room - far; if (more > 0) to = goal.map((g, k) => g - more * d[k] / far); }
    for (const k of [0, 1]) home[k] += (to[k] - home[k]) * dt / over;
    const least = !held ? ANKLE.loose : easy ? ANKLE.hold : ANKLE.damping, damping = (post && !off ? POST.ankles : 0) + least + (ANKLE.damping - least) * Math.max(smooth(Math.hypot(...felt) / .6), smooth((inner + .07) / .05));
    const ankle = ANKLE.rate * (easy ? manner.pace : 1);
    for (const k of [0, 1]) wish[k] = -(ankle ** 2) * (c[k] - home[k] - lean[k]) - 2 * damping * ankle * v[k] + felt[k] - pushed[k];
    // Who walks, or closes the feet, presses on the floor where that makes the body fall to its next place in time.
    const place = !move?.heading ? null : move.up ? footing(move.heading, Math.max(.08, move.land - t)) : footing(move.begin, HAND.push);
    if (place) for (const k of [0, 1]) { home[k] = c[k]; wish[k] = w2 * (c[k] - place[k]) + felt[k] - pushed[k]; }
    // The ankles do what the shoes allow, the hips a part of the rest. Steps back to a
    // hold need no hips, and the trunk stays upright.
    const p = against(stand, ...[0, 1].map(k => c[k] - wish[k] / w2));
    [0, 1].forEach(k => {
      const under = [p.x, p.z][k], ankles = w2 * (c[k] - under), short = wish[k] - ankles;
      const most = !k ? TRUNK.side : turn[k] < 0 ? TRUNK.back : (post && !off ? POST.bend : TRUNK.most), swing = move?.heading ? 0 : soft(short, TRUNK.pull) * (1 - smooth(Math.abs(turn[k]) / most) * (short * -turn[k] > 0 ? 1 : 0));
      const back = TRUNK.rate ** 2 * turn[k] + 2 * TRUNK.damping * TRUNK.rate * spin[k];
      // Turning the trunk one way takes the body the other way.
      const hips = swing + back * inertia;
      spin[k] -= dt * hips / inertia;
      turn[k] += dt * spin[k];
      v[k] += dt * (ankles - a[k] + hips + pushed[k]);
      c[k] += dt * v[k];
    });
    dip[1] += dt * (-(KNEES.rate ** 2) * dip[0] - 2 * KNEES.damping * KNEES.rate * dip[1] - (floor.y ?? 0));
    dip[0] += dt * dip[1];

    // Where the body would come to rest: beyond the shoes it takes a step.
    const aim = [0, 1].map(k => c[k] + v[k] / rate - (a[k] - pushed[k] + (firm ? eased(pushed[k], a[k]) : 0)) / w2), out = against(stand, ...aim);
    // What somebody can know of it: a push that changes fast is felt a little late.
    const news = [0, 1].map(k => a[k] - known[k]), sudden = smooth((Math.hypot(...news) / DELAY - SUDDEN[0]) / (SUDDEN[1] - SUDDEN[0]));
    const told = move ? out.gap : against(stand, ...aim.map((q, k) => q + sudden * news[k] / w2)).gap;
    inner = out.gap;
    const still = Math.hypot(...felt) < .5, firmly = held && !off && still;
    // Who still hangs on the arm beside the shoes when it is quiet puts a foot under the body.
    const hangs = firmly && t - calm > HAND.steady && against(stand, ...c).gap > .02;
    if (off) {
      const { arm } = holds[0], [x, z] = shoulder(holds[0], [c[0] - start[0], c[1] - start[1]], turn, base), far = Math.hypot(arm.x - x, arm.z - z);
      const steady = !move && t - calm > HAND.steady && out.gap < -.015 && Math.hypot(...v) < .15 && far < arm.reach - HAND.near - near && far > arm.near;
      if (!steady && off.reach && out.gap > -.005) off.reach = off.hold = null;
      // From now on the hand pulls when the body goes away from here.
      else if (steady && !off.reach && t < duration - HAND.reach && ahead(t) < HAND.calm) { off.reach = t; off.hold = t + HAND.reach; }
      if (off.reach) for (const k of [0, 1]) ease[0][k] = base[k] + (c[k] - start[k] - lean[k] - base[k]) * holds[0].height / height + turn[k] * holds[0].above;
    }
    if (move) {
      if (t >= move.land) {
        now = { ...now, [move.side]: move.to };
        stand = hull([...corners(now.left, inside), ...corners(now.right, inside)]);
        goal = middle(now); over = move.back ? OVER.back : OVER.step;
        // More of the weight stays on the foot that caught it.
        if (!move.back && !held) goal[0] += .3 * (move.to.x - goal[0]);
        partial = !held && move.back && !partial && Math.hypot(...felt) >= .5;
        move = null; calm = t;
      }
      // A new push puts off the way back.
      else if (move.back && !move.walk && !move.up && (move.heading ? !still || out.gap > HAND.fall : out.gap > (firmly ? STEP.held : -.03))) { steps.pop(); move = null; goal = middle(now); calm = t; }
      // Who has caught the balance meanwhile stays put.
      else if (t >= move.lift && !move.to && out.gap < -STEP.late) { steps.pop(); move = null; }
      else if (t >= move.lift && !move.to) {
        // The foot goes where the body will be caught when it lands.
        const way = side => catching(now, side, { x: c, v, floor: s => { const { x = 0, z = 0 } = motion(Math.min(duration, t + s)); return [x, z]; }, pushed, give, rate, inside, shoe, room, post, down, before: clear ? POST.clear : POST.before, further: move.further, hangs: move.hangs, long: !held || deep, deep, stretch, again: steps.at(-2)?.side === side && t - steps.at(-2).land < 1 ? 1 + 3 * firm * (1 - smooth((t - steps.at(-2).land - .1) / STAND)) : 0 });
        const best = !free ? [way('left'), way('right')].sort((a, b) => a.cost - b.cost)[move.other ? 1 : 0] : searched(now, { x: c, v, floor: s => { const j = Math.min(n * SUB - 1, i + Math.round(s / dt)), { x = 0, z = 0 } = floorAt(j, j * dt); return [x, z]; }, pushed, give, rate, shoe, room, post, before: clear ? POST.clear : POST.before, further: move.further, other: move.other, hangs: move.hangs, height, wide: Math.abs(feet.left.x - feet.right.x), last: steps.at(-2) && t - steps.at(-2).land < 1 ? steps.at(-2) : null, t });
        // Nobody lifts a foot to put it down on the same spot.
        if (best.far < STEP.least && best.lacks < STEP.late) { steps.pop(); move = null; } else {
          Object.assign(move, best.move);
          move.land = move.lift + move.air;
          stand = hull(corners(now[move.side === 'left' ? 'right' : 'left'], inside));
        }
      } else if (move.heading && t >= move.lift && !move.up) {
        const one = hull(corners(now[move.side === 'left' ? 'right' : 'left'], inside));
        // Both feet push the body off until one of them is enough. Who walks and falls on already
        // steps at once, and puts the foot down where the body will come.
        const place = footing(move.heading, move.stride), can = against(one, ...place);
        if (can.gap > .005 && (out.gap < 0 || !move.walk) && t < move.told + HAND.shift) { move.lift += dt; move.land += dt; } else {
          const miss = [place[0] - can.x, place[1] - can.z].map(d => clamp(d * (Math.exp(rate * move.stride) - 1), -HAND.miss, HAND.miss));
          move.to = { ...move.to, x: move.to.x + miss[0], z: move.to.z + miss[1] }; move.heading = move.heading.map((q, k) => q + miss[k]);
          move.up = true; stand = one;
        }
      } else if (move.back && t >= move.lift && !move.up) {
        const one = hull(corners(now[move.side === 'left' ? 'right' : 'left'], inside));
        // The foot leaves the floor once the other one has the weight, or the body is over it
        // and the arm holds the rest.
        if (Math.min(against(one, p.x, p.z).gap, firmly ? against(one, ...c).gap : Infinity) > (move.trail ? STEP.loaded : STEP.eased)) { move.lift += dt; move.land += dt; } else { move.up = true; stand = one; }
      }
    } else if (stepping && t < duration - STEP.ready - STEP.air) {
      // Who walks falls from foot to foot, a little beyond the shoes each time.
      const walks = off && !off.reach && steps.at(-1)?.walk && t - calm < .1 && Math.hypot(...felt) < HAND.shy;
      if (hangs || told > (walks ? HAND.fall : firmly ? STEP.held : !held && Math.hypot(...turn) > STEP.bent ? 0 : STEP.late)) {
        keep(made, quietly.made === made && quietly);
        const [later, further, other] = changes[made++] ?? [0, 0], lift = t + Math.max(STEP.soon, (t - calm < .5 && told > (hurry ? 0 : .1) ? .12 : STEP.ready) + later);
        move = { side: null, from: null, to: null, told: t, lift, land: lift + STEP.air, further, other, hangs, made: made - 1 };
      }
      // The next step follows at once.
      else if (off && !off.reach && Math.hypot(...felt) < HAND.shy && (walks || t - calm > HAND.steady && Math.hypot(...v) < .25) && (move = walkBack(now, feet, t, steps.at(-1), [c[0], c[1] - (shoe.heel + shoe.toe) / 2]))) aimed(move, heading(now, move));
      // The foot that a long step left behind comes after the body.
      else if (Math.max(away('left'), away('right')) > STEP.trail * height && out.gap < -.03 && against(hull(corners(now[away('left') > away('right') ? 'right' : 'left'], inside)), p.x, p.z).gap < STEP.loaded && (move = follow(now, feet, t, away('left') > away('right') ? 'left' : 'right', STEP.long * smooth(Math.hypot(...felt) / 1.5)))) {
        const other = now[move.side === 'left' ? 'right' : 'left'];
        goal = [other.x, other.z + (shoe.heel + shoe.toe) / 2]; over = OVER.step;
      }
      else if (t - calm > STEP.rest && out.gap < (firmly ? .03 : still ? .01 : -.01) && Math.hypot(...v) < (still ? .2 : .1) && Math.hypot(...felt) < STEP.lasting && Math.hypot(known[0] - felt[0], known[1] - felt[1]) < .3 && (move = giveBack(now, feet, t, still ? null : p, partial && t < duration - 1.5 && steady(motion, t, a), firmly ? holds[0].arm : null, out.gap > -.02 ? STEP.least : STEP.still))) {
        // In a quiet vehicle both feet push the body off first, so that it comes to rest between them.
        if (still) aimed(move, middle({ ...now, [move.side]: move.to }));
        else {
          // Over that foot, but so that it can still hold against the push.
          const other = now[move.side === 'left' ? 'right' : 'left'];
          goal = [other.x, other.z + (shoe.heel + shoe.toe) / 2].map((q, k) => q + (felt[k] - pushed[k]) / w2 - lean[k]); over = OVER.back / 2;
        }
      }
      if (move) steps.push(move);
    }
    if (!holding || against(stand, ...c).gap > .6 || Math.hypot(...v) > 2.6) throw Object.assign(RangeError(`This ${!holds.length ? 'throws a person over without a hold' : holding || !held ? 'throws a person over even with a hold' : 'tears the hand off its hold'}, after ${t.toFixed(1)} s, and falls in a vehicle are not covered: ask less of the floor${holds.length ? '' : ', or give a `hold`'}`), { fall: { t, steps: made, free: !held } });
    if (!move?.up && !(move?.to && t >= move.lift)) {
      // The hips go the other way when the trunk swings.
      const [hx, hz] = [0, 1].map(k => .9 * c[k] + .1 * middle(now)[k] - .29 * height * turn[k]);
      for (const side of ['left', 'right']) { const off = Math.hypot(hx - now[side].x, hz - now[side].z - (shoe.heel + shoe.toe) / 2); if (off > sunk) { sunk = off; lowest = made - 1; } }
    }
    if (i % SUB === 0) [c[0], c[1], turn[0], turn[1], dip[0], p.x, p.z, out.gap].forEach((value, k) => lists[k].push(value)), forces.forEach((f, j) => f.forEach((value, k) => pulls[j][k].push(value)));
  }
  const read = Object.fromEntries(names.map((name, k) => [name, table(lists[k], 1 / HZ)])), pull = pulls.map(list => list.map(l => table(evened(l), 1 / HZ)));
  return { duration, height, mass, start, steps, releases, sunk, lowest, read,
    feet: t => Object.fromEntries(['left', 'right'].map(side => [side, footAt(steps, side, feet[side], t)])),
    sample: t => { const u = clamp(t, 0, duration), x = read.x(u) - start[0], z = read.z(u) - start[1], turn = { x: read.turnX(u), z: read.turnZ(u) }, [dx, dz] = gone(u); return { x, z, base: { x: dx, z: dz }, turn, lean: { x: (x - dx) / height + turn.x, z: (z - dz) / height + turn.z }, dip: read.dip(u), pressure: { x: read.px(u), z: read.pz(u) }, forces: pull.map(([x, z]) => ({ x: x(u), z: z(u) })), margin: -read.gap(u) }; } };
}

const across = ({ left, right }) => Math.hypot(left.x - right.x, left.z - right.z);

// A step of one foot that catches the body, and what it costs. The body falls on
// over the other foot while this one is in the air, and the floor goes on as it
// will. The body would sink too low if the foot landed far from under it, or, with a
// hand on a raised hold, if it went `long` in a hard push. Of somebody who `hangs` on an
// arm the foot gets the whole weight.
const eased = (hand, push) => POST.fades * (hand - clamp(hand, Math.min(0, push), Math.max(0, push)));
function catching(now, side, { x, v, floor, pushed, give, rate, inside, shoe, room, post, before, further, hangs, long, deep, stretch, again, down }) {
  const k = side === 'left' ? 1 : -1, from = now[side], other = now[k > 0 ? 'right' : 'left'], one = hull(corners(other, inside)), rest = [0, 1].map(i => x[i] + v[i] / rate), step = .02;
  const brisk = STEP.air - STEP.quick * smooth((Math.hypot(...floor(0)) - 2) / 1.2);
  let to, air = brisk, lacks = 0, ahead = 0, wait = 0, push = [0, 0];
  for (let pass = 0; pass < 5; pass++) {
    const at = [...rest], body = [...x];
    let hands = pushed;
    for (let s = 0; s < air; s += step) {
      push = floor(s);
      const a = [0, 1].map(i => push[i] - hands[i]), p = against(one, ...at.map((q, i) => q - a[i] / rate ** 2));
      at.forEach((q, i) => { at[i] += step * (rate * (q - [p.x, p.z][i]) - a[i] / rate); body[i] += step * rate * (q - body[i]); });
      hands = give(body.map((q, i) => q - x[i])).map((g, i) => g + pushed[i]);
    }
    // The strongest push that comes soon after it.
    push = floor(air);
    for (let s = step; s < .3; s += 2 * step) { const next = floor(air + s); if (Math.hypot(...next) > Math.hypot(...push)) push = next; }
    const aim = at.map((q, i) => q - (push[i] - (hangs ? 0 : hands[i])) / rate ** 2), near = against(one, ...aim), fall = Math.hypot(aim[0] - near.x, aim[1] - near.z) || 1e-6, way = [(aim[0] - near.x) / fall, (aim[1] - near.z) / fall];
    const hard = long && smooth(Math.max((Math.hypot(...push) - STEP.strong[0]) / (STEP.strong[1] - STEP.strong[0]), (rate * Math.hypot(...at.map((q, i) => q - body[i])) - STEP.fast[0]) / (STEP.fast[1] - STEP.fast[0]))), most = STEP.most + stretch * hard, apart = STEP.apart + (deep ? 1.8 : 1) * STEP.widen * hard;
    const least = Math.hypot(...push) > STEP.pushed ? Math.min(across(now) - .02, STEP.apart) : 0;
    // Along the fall, so that the body is caught and the feet are neither close nor
    // far apart.
    lacks = Infinity; let best = Infinity;
    for (let more = further - .2; more < further + .6; more += .03) {
      const x = aim[0] + way[0] * more, z = aim[1] + way[1] * more - (shoe.heel + shoe.toe) / 2, far = Math.hypot(x - from.x, z - from.z), part = Math.min(1, most / far);
      const next = { x: k * Math.max(k * (from.x + (x - from.x) * part), k * other.x + 2 * shoe.half + .05), z: Math.min(room, from.z + (z - from.z) * part), yaw: from.yaw };
      if (post) short(post, shoe, from, next, before);
      const wide = Math.hypot(next.x - other.x, next.z - other.z), gap = against(hull([...corners(next, inside), ...corners(other, inside)]), ...aim).gap + STEP.past + further;
      const off = Math.hypot(next.x - body[0], next.z + (shoe.heel + shoe.toe) / 2 - body[1]);
      const missing = Math.max(0, gap) + STEP.lunge[deep] * Math.max(0, off - STEP.under / rate ** 2 * down) + Math.max(0, least - wide) + Math.max(0, wide - apart), cost = missing + .1 * Math.hypot(next.x - from.x, next.z - from.z);
      if (cost < best) { best = cost; to = next; lacks = missing; ahead = off; }
    }
    // It stays in the air until the body gets there.
    wait = deep ? 0 : clamp(wait + .5 * (ahead - (STEP.under - .03) / rate ** 2 * down), 0, STEP.wait);
    air = brisk + STEP.longer * Math.hypot(to.x - from.x, to.z - from.z) + wait;
  }
  // Rather the foot that does not carry the body.
  const loaded = Math.hypot(x[0] - from.x, x[1] - from.z - (shoe.heel + shoe.toe) / 2) < Math.hypot(x[0] - other.x, x[1] - other.z - (shoe.heel + shoe.toe) / 2);
  const far = Math.hypot(to.x - from.x, to.z - from.z);
  return { move: { side, from, to, air }, far, lacks, cost: far + 5 * lacks + .1 * loaded + .3 * again };
}

// The step that the search for the next feet finds, as for somebody who is shoved: see capture.mjs.
// Its foot lands at least BESIDE from the middle of the other one.
const BESIDE = .105;
function searched(now, { x, v, floor, pushed, give, rate, shoe, room, post, before, further, other, hangs, height, wide, last, t }) {
  const mid = (shoe.heel + shoe.toe) / 2, rel = f => [f.z + mid - x[1], f.x - x[0]], hands = d => give([d[1], d[0]]).map((g, i) => g + pushed[i]);
  const push = (s, d, c) => { const a = floor(s), h = hands(c); return [h[1] - a[1], h[0] - a[0], 0]; };
  const soon = (s, d, c) => { let most = floor(s); for (let u = .02; u < .3; u += .04) { const next = floor(s + u); if (Math.hypot(...next) > Math.hypot(...most)) most = next; } const h = hangs ? [0, 0] : hands(c); return [h[1] - most[1], h[0] - most[0]]; };
  const legal = (k, side, to, at) => { const sign = side === 'left' ? 1 : -1, next = { x: at[1] + sign * Math.max(BESIDE, sign * (to[1] - at[1])) + x[0], z: Math.min(room, to[0] + x[1] - mid) }; if (post) short(post, shoe, now[side], next, before); return [next.z + mid - x[1], next.x - x[0]]; };
  const look = sides => capture({ w: rate, leg: .8 * height, depth: 3, beam: 14, times: [.75, .87, 1, 1.2, 1.45], d: [v[1] / rate, v[0] / rate], c: [0, 0], feet: { left: rel(now.left), right: rel(now.right) }, wide, push, soon, legal,
    beats: k => ({ base: [0, 0], way: [0, 0], air: .24, both: k ? .1 : 0, run: [0, 0] }), sides: (k, side) => k ? [side === 'left' ? 'right' : 'left'] : sides });
  let found = look(last ? [last.side === 'left' ? 'right' : 'left'] : ['left', 'right']);
  if (other || !found) found = look([found?.steps[0].side === 'left' ? 'right' : 'left']) ?? found;
  const [{ side, to, air }] = found.steps, from = now[side], way = [to[1] + x[0] - from.x, to[0] + x[1] - mid - from.z], far = Math.hypot(...way) || 1e-6, more = 1 + further / far;
  const next = { x: from.x + more * way[0], z: Math.min(room, from.z + more * way[1]), yaw: from.yaw };
  return { move: { side, from, to: next, air }, far: Math.hypot(next.x - from.x, next.z - from.z), lacks: found.left };
}

// A foot stops short of a pole that the body can't pass, or beside it.
function short({ x, z, radius }, shoe, from, to, before) {
  const wide = shoe.half + radius + .02, back = z - shoe.toe - radius - before, past = z - shoe.heel + radius + .02, near = Math.min(Math.abs(from.x - x), Math.abs(to.x - x), (from.x - x) * (to.x - x) < 0 ? 0 : Infinity);
  if (near > POST.aside || Math.max(from.z, to.z) < back || Math.min(from.z, to.z) > past) return;
  if (from.z <= back) to.z = Math.min(to.z, back);
  else if (from.z >= past) to.z = Math.max(to.z, past);
  else if (near < wide) to.x = from.x > x ? Math.max(to.x, x + wide) : Math.min(to.x, x - wide);
}

// Only take a second step inwards when there is time to put weight on
// it before the motion of the floor changes again.
function steady(motion, t, [x, z]) {
  for (let i = 1; i <= 6; i++) {
    const next = motion(t + i / 4);
    if (Math.hypot((next.x ?? 0) - x, (next.z ?? 0) - z) > .12) return false;
  }
  return true;
}

// Feet that stay too far apart when it is quiet again: one goes to the other, the
// one that brings the body nearer to its first place. In a push that lasts the
// one with less weight comes a part of the way. `p` is where the weight is then,
// and such a step is quicker. Where the `arm` on a hold does not reach the place of the
// other foot, both go back to where they stood, one after the other.
function giveBack(now, feet, t, p, partial, arm, least) {
  const apart = key => now.left[key] - now.right[key], more = key => apart(key) - feet.left[key] + feet.right[key];
  // If the push stays even for a second settling period, shorten the
  // stance once more, leaving some extra width for the next change.
  const follow = partial && p && Math.hypot(more('x'), more('z')) > .09;
  if (!follow && (p ? Math.abs(apart('x')) < STEP.wide && Math.abs(apart('z')) < STEP.long : Math.hypot(more('x'), more('z')) < least)) return null;
  const ways = ['left', 'right'].map(side => {
    const other = side === 'left' ? 'right' : 'left', back = p ? STEP.closer : 1, to = { yaw: feet[side].yaw };
    for (const key of ['x', 'z']) to[key] = now[side][key] + back * (now[other][key] + feet[side][key] - feet[other][key] - now[side][key]);
    if (!p && arm && Math.hypot(arm.x + feet[side].x - to.x, arm.z + feet[side].z - to.z) > arm.reach - 2 * HAND.near) Object.assign(to, { x: feet[side].x, z: feet[side].z });
    return { side, from: now[side], to, off: p ? -Math.hypot(now[side].x - p.x, now[side].z - p.z) : Math.hypot(...['x', 'z'].map(key => to[key] + now[other][key] - feet.left[key] - feet.right[key])) };
  });
  const { side, from, to } = ways[0].off < ways[1].off ? ways[0] : ways[1], lift = t + (p ? .3 : HAND.pause);
  return { side, from, to, told: t, lift, land: lift + (p ? 1.6 : 2.1) * STEP.air, back: true };
}

// The foot on `side` comes most of the way to the other one, at once, and no closer
// than `keep` while a push goes on.
function follow(now, feet, t, side, keep) {
  const other = side === 'left' ? 'right' : 'left', to = { yaw: now[side].yaw }, part = Math.min(STEP.closer, 1 - keep / across(now));
  if (part < .2) return null;
  for (const key of ['x', 'z']) to[key] = now[side][key] + part * (now[other][key] + feet[side][key] - feet[other][key] - now[side][key]);
  return { side, from: now[side], to, lift: t + .06, land: t + .06 + 1.15 * STEP.air, back: true, trail: true };
}

// A step on the way back to a hold that is out of reach, past the other foot. The foot that is further
// from its first place goes first, or if that is much the same, the one with less of the `weight`.
function walkBack(now, feet, t, before, weight) {
  const from = side => Math.hypot(now[side].x - feet[side].x, now[side].z - feet[side].z), next = before?.walk && ['left', 'right'].find(side => side !== before.side);
  const off = side => weight ? Math.hypot(now[side].x - weight[0], now[side].z - weight[1]) : 0, ahead = from('left') - from('right');
  const side = next && from(next) > .06 ? next : (weight && Math.abs(ahead) < HAND.much && Math.min(from('left'), from('right')) > .06 ? off('left') - off('right') : ahead) > 0 ? 'left' : 'right', other = side === 'left' ? 'right' : 'left', far = from(side);
  if (far < .06) return null;
  const to = { yaw: feet[side].yaw }, way = ['x', 'z'].map(key => feet[side][key] - now[side][key]), beside = [now[other].x + feet[side].x - feet[other].x - now[side].x, now[other].z - now[side].z];
  const along = (beside[0] * way[0] + beside[1] * way[1]) / far, step = Math.max(.12, Math.min(along + .5 * HAND.walk, 1.6 * HAND.walk)), part = far - step < .1 ? 1 : step / far;
  ['x', 'z'].forEach((key, k) => { to[key] = now[side][key] + part * way[k]; });
  return { side, from: now[side], to, told: t, lift: t + HAND.pause, land: t + HAND.pause + HAND.stride, back: true, walk: true };
}

function footAt(steps, side, first, t) {
  let at = { ...first, up: 0, planted: true, swing: 0, since: Infinity };
  for (const s of steps) {
    if (s.side !== side || !s.to || t <= s.lift) continue;
    if (t >= s.land) { at = { ...s.to, up: 0, planted: true, swing: 0, since: t - s.land }; continue; }
    const u = (t - s.lift) / (s.land - s.lift), w = u * u * u * (10 + u * (6 * u - 15)), mix = key => s.from[key] + (s.to[key] - s.from[key]) * w;
    at = { x: mix('x'), z: mix('z'), yaw: mix('yaw'), up: (.03 + .06 * Math.hypot(s.to.x - s.from.x, s.to.z - s.from.z)) * Math.sin(Math.PI * u) ** 2, planted: false, swing: u, back: s.back, since: at.since - t + s.lift };
  }
  return at;
}
