// How somebody who walks catches a trip, a slip or a shove. No Three.js.
// Metres, seconds, radians, newtons, on the floor in world axes { x, z }.
//
// The walk goes on underneath. What is worked out here is how far the body and
// each foot are from where the walk has them, how fast the walk runs meanwhile,
// and how trunk and arms swing. A planted foot keeps its distance from the walk,
// so it never slides, but for the shoe that slips. Method and sources:
// docs/recovery.md.
import { floorGravity, resolveGravity } from './gravity.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { CALM, CROSS, capture, outside, shift } from './capture.mjs';
import { clearFoot, contact, footing, handsFor, holds as stays } from './recovery-room.mjs';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = x => { const u = clamp(x); return u * u * (3 - 2 * u); };
const mix = (a, b, t) => a + (b - a) * t;
const XZ = [0, 1];

export const HZ = 120;
const SUB = 2;
// Seconds until the legs answer.
const REACT = .12;
// How far the pressure under one shoe gets to either side of where the walk has
// it, ahead, back and across, and how firmly the ankles bring the body back.
const ANKLE = { ahead: .07, back: .05, across: .022, firm: .9 };
// The trunk about the hips, as in balance.mjs.
const TRUNK = { mass: .678, height: .36, spread: .55, rate: 2 * Math.PI * .75, damping: .72, ahead: .62, side: .42, back: .37, pull: 3.2, idle: .05 };
// A foot in the air can still be sent elsewhere at so many metres per second, as
// long as LEFT seconds remain. Two feet are never further apart than `long`, for
// each metre of leg. Side by side they keep `beside`, and one may cross over in
// front of the other by `cross` when it lands `clear` ahead of it. After a fright
// that is not from the side each one lands `wide` further out. One foot stands up to `climb` higher than the other, for each
// metre of leg.
const STEP = { quick: 2.6, fast: 5.2, climb: .42, left: .07, long: 1.13, beside: .1, cross: .17, clear: .48, wide: .04 };
// What each step gives back of the way that the walk has been moved, ahead and
// across: a share of it, in metres within these. The strides of a run are too long to make up any way ahead, and quick, so
// that each one gives back as little as it can.
const BACK = { share: .25, along: .03, across: .04, most: .115 };
// A toe that catches is held for so long, up to the `usual` speed of a walk. In the first part of the swing the foot
// then goes over the thing, later it comes down before it.
const TRIP = { held: .09, usual: 1.7, clear: .16, past: .12, spin: 1.5, short: .4, lift: .13, after: .11 };
// Leans of the body, for each metre of its height, from which nobody gets up again: about 53 degrees.
const DOWN = .8;
// How much further the knees give in a fall back, how far the head bows, and further in a fall back, in radians, and how
// much of its bend back a frightened trunk uses.
const BRACE = { dip: .5, nod: .27, chin: .25, lean: .8 };
// Somebody who runs can't stay in the air for much longer or shorter: shares of the time that a step takes. Nor is there time to cross one foot far over the other.
const RUN = { times: [.78, .85, .92, 1, 1.08, 1.16], again: [.95, 1, 1.05], pace: [.7, 1.45], cross: .12 };
// Seconds that the clock of the walk is late in speeding up.
const LAG = .02;
// Grip that a heel asks for as it takes the weight, how fast it still moves as it
// lands, how hard the leg pulls it back once it answers, and how fast the trunk
// turns back over a foot that runs away, in radians a second without any grip.
const SLIP = { needs: .3, speed: .3, answer: .19, pull: 2.3, spin: 1.6, behind: .05 };
// Somebody who waits slows down to `slow` of the pace, and the first heel that then
// lands is the last one. The other foot leaves the floor `off` seconds later, takes
// `close` seconds to come beside it, `lift` metres high, and the walk goes on over
// that foot, at `go` of its pace when the first step lands and up to the rest of it
// as gently as `calm` says.
const WAIT = { slow: .82, off: .09, close: .48, lift: .035, go: .9, calm: 3 };
// Somebody who is shoved while standing puts the weight from one foot on the other in `load` seconds. A foot goes as soon as
// the body would come to rest `beyond` metres further than the shoes can press, in about `air` seconds, `lift` metres high and
// more by the share `more` of the way. `calm` seconds after the last one, with the body nearly still, the feet close again unless they
// are `near` the way they stood.
const STAND = { load: .07, beyond: .015, air: .36, both: .1, lift: .035, more: .09, calm: .3, still: .12, near: .05, stays: .5 };
// A hand that has found something stays there for `least` seconds, and as long as it has more than `idle` newtons to give or the
// body is still off its balance, unless the arm is too short by then. An arm that lets go is free for the next
// hold after `again` seconds, and until `after` seconds later it only `swings` by this share.
const HOLD = { least: .3, idle: 12, calm: .22, again: .1, swings: .35, after: .6 };
// `walk` gives the route, `rest`, how somebody who stands has the feet `wide` apart
// and the hips `ahead` of them, and `steps`, each { side, lift, land, to, support, yaw }, its
// `duration`, and `body(t)`, the hips as { x, z, yaw }. `height` is that of the
// centre of the body and `leg` the length of a leg.
// `room` comes from readRoom(), and `arms` tells how long they are, { half, reach, height } of the shoulders,
// which come down by `gives` as the knees give.
// `floor(p)` gives its height where it isn't level.
// Hands that are `busy` don't let go of what they have. `loads` are [{ share, above }], of the mass of the body and metres above
// the hips, and they make the whole heavier, higher and slower to turn.
export function planCatch({ walk, events, height: own, leg, mass: bare, balance = 1, seed = 0, room = [], floor, arms: build, busy: full = [], loads = [] }) {
  const more = loads.reduce((sum, { share }) => sum + share, 0), mass = bare * (1 + more), height = (own + loads.reduce((sum, { share, above }) => sum + share * (leg + above), 0)) / (1 + more);
  const { steps, duration, rest } = walk, gravity = floorGravity(resolveGravity(walk.gravity).vector), w2 = gravity / height, w = Math.sqrt(w2), dt = 1 / (HZ * SUB);
  const nominal = readBody(walk), key = keyOf(seed, 77), react = REACT + .06 * (1 - balance), long = STEP.long * leg * (.8 + .2 * balance);
  const inertia = (TRUNK.mass * (TRUNK.height * own) ** 2 * TRUNK.spread + loads.reduce((sum, { share, above }) => sum + share * above ** 2, 0)) / (1 + more) / height, pull = TRUNK.pull / (1 + more);
  const dues = [], flat = steps.map(() => 1), rolls = steps.map(() => 1), told = [], standing = [], pushes = [], holds = [], slips = [], spins = [];
  const queue = events.map((event, i) => ({ ...event, i })).sort((a, b) => a.at - b.at);
  const now = { t: 0, clock: 0, rate: 1, turning: 0, e: [0, 0], v: [0, 0], turn: [0, 0], spin: [0, 0], feet: { left: [0, 0], right: [0, 0] }, home: [0, 0], k: 0, blind: -1, calm: -1, wide: 0, lean: 1, last: -1, down: 0, slow: 1, sharp: 7, still: 0 };
  // A foot in the air: a curve from how it moves now to where it lands. `hops` lift
  // it higher than the walk does, from one time of the walk to the landing.
  let air = null, worst = 0, wait = null, stumble = null;
  // How high each foot is while the clock of the walk stands still.
  const raised = { left: 0, right: 0 }, hands = [], lever = TRUNK.height * own * 1.3;
  const hops = [], bound = room.length > 0 || !!floor;
  let looked = -1;
  const arms = { left: limb(), right: limb() }, out = { clock: [], ex: [], ez: [], turnX: [], turnZ: [], alarm: [], low: [], nod: [], still: [], left: track(), right: track() };
  const flatter = { left: 1, right: 1 }, rolling = { left: 1, right: 1 };
  let frightened = false, chase = false, thought = -1, heard = -1, caught = null, alarm = 0, low = 0, nod = 0, fall = [0, 0], startle = null;

  const axes = yaw => ({ ahead: [-Math.sin(yaw), Math.cos(yaw)], left: [Math.cos(yaw), Math.sin(yaw)] });
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

  // Where the walk's own pressure would have to move to, from the two feet.
  function support(s, goal) {
    const { k, clock, feet } = s, prev = steps[k - 1], next = steps[k];
    if (next && clock >= next.lift) return { at: feet[other(next.side)], wide: 0 };
    if (!prev || !next) return { at: mid(feet.left, feet.right, .5), wide: next ? 1 : 2.5 };
    const from = feet[other(prev.side)], to = feet[prev.side], usual = clamp((clock - prev.land) / (next.lift - prev.land));
    // Whoever falls puts the weight at once where it holds the body best.
    return { at: mid(from, to, chase ? shift(goal, from, to, s.t - s.down, (dues[k]?.lift ?? s.t + (next.lift - clock)) - s.t) : usual), wide: 1 };
  }

  // One tick of the body. The same rule works out where it will be when a foot
  // lands, so a step knows what it has to catch.
  function advance(s) {
    const wish = pace(s);
    // The clock of the walk speeds up and slows down as fast as a body can.
    const sharp = holding(s.t) ? 90 : s.t < s.calm || dues[s.k] ? 40 : s.sharp, jerk = sharp * sharp * (wish - s.rate) - 2 * sharp * s.turning;
    s.turning += dt * jerk;
    let next = Math.max(0, s.rate + dt * s.turning);
    // A foot that stays in the air for longer doesn't land before its time.
    const due = s.t < s.blind ? null : dues[s.k];
    if (due && s.clock >= steps[s.k].lift && due.land - s.t > .02) { const even = (steps[s.k].land - s.clock) / (due.land - s.t); if (even < .7 && !walk.runs) next = Math.min(next, Math.max(2.5 * even, .02)); }
    s.turning = (next - s.rate) / dt; s.rate = next;
    const { speed, push, yaw } = nominal(s.clock), { ahead, left } = axes(yaw);
    const lacks = carry(s, { ahead, left, more: speed.map(x => (dues[s.k] ? s.rate - 1 : Math.max(0, s.rate - 1)) * x), also: XZ.map(i => push[i] * (1 - s.rate * s.rate) - speed[i] * s.turning), support, speed });
    // Faster steps are shorter ones: the body does not run after them.
    if (s.rate > 1) s.home = s.home.map((x, i) => x - dt * (s.rate - 1) * speed[i]);
    s.clock = Math.min(duration, s.clock + dt * s.rate); s.t += dt;
    return lacks;
  }
  // The body itself in this tick: ankles, hips and what pushes it. `more` is speed that it has beyond that of the
  // walk, `also` what else speeds it up, and `support(s, place)` tells where the feet can press.
  function carry(s, { ahead, left, more: beyond = [0, 0], also = [0, 0], support, speed = [0, 0] }) {
    const a = [0, 0], short = XZ.map(i => s.e[i] + (s.v[i] + beyond[i]) / w - s.home[i]), firm = s.t < s.blind ? 0 : 1 + ANKLE.firm;
    const place = XZ.map(i => s.home[i] + firm * short[i]), { at, wide } = support(s, place), goal = place.map((x, i) => x - at[i]), f = dot(goal, ahead), l = dot(goal, left), more = 1 + .8 * wide;
    const under = [clamp(f, -ANKLE.back * more, ANKLE.ahead * more), clamp(l, -ANKLE.across * more, ANKLE.across * more)];
    const lacks = s.t < s.blind ? [0, 0] : [f - under[0], l - under[1]];
    // In the air of a run nothing holds the body, and the trunk only turns against the legs.
    const weight = !s.free && walk.weight ? walk.weight(s.clock) : 1, firmly = Math.min(1, weight);
    // Hands and walls give what the shoes lack, and the hips what is left.
    if (room.length && frightened) {
      const free = s.free ?? false, body = free ? s.e : xz(walk.body(s.clock)).map((x, i) => x + s.e[i]), v = free ? s.v : XZ.map(i => s.v[i] + s.rate * speed[i]), f = contact(room, hands, { t: s.t, c: body, v, turn: s.turn, spin: s.spin, left, arms: shoulders(), lever, want: wanted(lacks, ahead, left) });
      for (const i of XZ) { a[i] += f[i] * build.height / height / mass; s.spin[i] += dt * .36 * clamp(build.height / height - .9, -.1, .4) * f[i] / mass / inertia; }
      s.lacks = [...lacks];
      for (const [i, way] of [ahead, left].entries()) { const help = dot(f, way) * build.height / height / mass / w2; if (help * lacks[i] < 0) lacks[i] = Math.sign(lacks[i]) * Math.max(0, Math.abs(lacks[i]) - Math.abs(help)); }
    }
    for (const i of XZ) a[i] += weight * w2 * (s.e[i] - at[i] - under[0] * ahead[i] - under[1] * left[i]) + also[i];
    // The trunk bends the way the body falls and holds the hips back.
    const bend = [dot(s.turn, ahead), dot(s.turn, left)], rate = [dot(s.spin, ahead), dot(s.spin, left)];
    const hips = [0, 1].map(j => {
      const most = j ? TRUNK.side : bend[0] < 0 ? TRUNK.back * s.lean : TRUNK.ahead, want = -w2 * soft(lacks[j]);
      const swing = pull * Math.tanh(want / pull / 2) * (want * -bend[j] > 0 ? 1 - smooth(Math.abs(bend[j]) / most) : 1);
      return swing + (TRUNK.rate ** 2 * bend[j] + 2 * TRUNK.damping * TRUNK.rate * rate[j]) * inertia;
    });
    for (const { from, till, force, twist } of pushes) if (s.t >= from && s.t < till) {
      const u = Math.PI / 2 * Math.sin(Math.PI * (s.t - from) / (till - from));
      for (const i of XZ) { a[i] += u * force[i] / mass; s.spin[i] += dt * u * twist * force[i] / mass / inertia; }
    }
    for (const { from, till, by } of spins) if (s.t >= from && s.t < till) for (const i of XZ) s.spin[i] += dt * by[i] / (till - from);
    for (const i of XZ) {
      const pull = hips[0] * ahead[i] + hips[1] * left[i];
      s.spin[i] -= dt * pull / inertia; s.turn[i] += dt * s.spin[i];
      s.v[i] += dt * (a[i] + firmly * pull); s.e[i] += dt * s.v[i];
    }
    return firmly < 1 ? lacks.map(x => x * firmly) : lacks;
  }
  const holding = t => holds.some(([a, b]) => t >= a && t < b);
  // A step that catches the balance is done when it has to be, any other goes at the pace of the walk.
  function pace(s) {
    if (holding(s.t)) return .04;
    const due = s.t < s.blind && !(caught?.way === 'down' && caught.k === s.k) ? null : dues[s.k], step = steps[s.k];
    if (!due) return s.slow;
    const [least, most] = walk.runs ? RUN.pace : [.3, 4];
    return s.clock < step.lift ? clamp((step.lift - s.clock) / Math.max(dt, due.lift - s.t - LAG), least, most) : clamp((step.land - s.clock) / Math.max(dt, due.land - s.t), least, most);
  }

  // Where the foot of step k goes, and when: past the point that the body will
  // come over, as far as a leg and the other foot let it.
  function aim(k, s = now) {
    const step = steps[k], ghost = { ...s, e: [...s.e], v: [...s.v], turn: [...s.turn], spin: [...s.spin] };
    while (ghost.clock < step.land && ghost.t < s.t + 2) advance(ghost);
    const { ahead, left } = axes(step.yaw), sign = step.side === 'left' ? 1 : -1, stands = s.feet[other(step.side)], leap = (step.leaps ?? 0) * Math.hypot(...nominal(step.land).speed);
    const brisk = Math.max(0, ghost.rate - 1), { speed } = nominal(ghost.clock), reach = XZ.map(i => ghost.e[i] + (ghost.v[i] + brisk * speed[i]) / w), local = v => [dot(v, ahead), dot(v, left)];
    const [far, side] = local(reach), give = (x, by) => k + 2 >= steps.length ? x : Math.sign(x) * Math.max(0, Math.abs(x) - clamp(BACK.share * Math.abs(x), by, walk.runs ? by : BACK.most));
    const home = [walk.runs ? far : give(far, BACK.along), give(side, BACK.across)], next = steps[k + 1], beat = next ? next.land - step.land : .5, gain = 1 / (1 - Math.exp(-w * beat));
    const world = v => XZ.map(i => v[0] * ahead[i] + v[1] * left[i]), base = local([step.to.x - step.support.x - stands[0], step.to.z - step.support.z - stands[1]]), normal = local([step.to.x - step.support.x, step.to.z - step.support.z]);
    // Within what the legs allow, between the two shoes in the frame of the step.
    const legal = wish => {
      let along = base[0] + wish[0], across = sign * (base[1] + wish[1]);
      // One foot only crosses well ahead of the other.
      along = Math.max(along, STEP.clear * smooth((STEP.beside - across) / .12));
      const over = Math.hypot(along - leap, across);
      if (over > long) { along = leap + (along - leap) * long / over; across *= long / over; }
      across = Math.max(across, Math.min(sign * normal[1], mix(STEP.beside, -STEP.cross, smooth((Math.abs(along) - .16) / (STEP.clear - .16)))));
      return [along - base[0], sign * across - base[1]];
    };
    let wish = [home[0] + gain * (far - home[0]), home[1] + gain * (side - home[1])], put = legal(wish);
    // The step after that shows how well it holds the body, both feet on the floor
    // included, and the foot goes further or less far by what is left over.
    if (next && Math.hypot(far, side) > .01) for (let i = 0; i < 2; i++) {
      const later = { ...ghost, e: [...ghost.e], v: [...ghost.v], turn: [...ghost.turn], spin: [...ghost.spin], home: world(home), k: k + 1, feet: { ...ghost.feet, [step.side]: world(put) } };
      while (later.clock < next.land && later.t < ghost.t + 1.5) advance(later);
      const quick = Math.max(0, later.rate - 1), then = nominal(later.clock).speed, rest = local(XZ.map(j => later.e[j] + (later.v[j] + quick * then[j]) / w - later.home[j])), much = 1.35 / (Math.exp(w * beat) - 1);
      wish = wish.map((x, j) => x + clamp(much * rest[j], -.3, .3)); put = legal(wish);
    }
    put[1] += sign * s.wide * clamp((s.calm - ghost.t) / .9);
    // On stairs the whole walk goes on from the tread where the foot has found its place.
    if (floor && Math.hypot(...put) > .012) {
      const place = xz(step.to), wish = world(put).map((x, i) => x + place[i]), found = footing(floor, wish, ahead) ?? place;
      if (found !== wish) { const moved = local(XZ.map(i => found[i] - wish[i])); for (const i of XZ) { put[i] += moved[i]; home[i] += moved[i]; } }
    }
    return { to: world(put), aside: sign * (put[1] + base[1]), legal: to => world(legal(local(to))), at: ghost.t, home: world(home), along: (put[0] + base[0]) / Math.max(.2, normal[0]) };
  }
  // Where the body would come to rest, with what it takes to bring the trunk back up.
  const falls = (s, speed) => XZ.map(i => s.e[i] + inertia * s.turn[i] + (s.v[i] + inertia * s.spin[i] + (s.rate - 1) * speed[i]) / w);
  // The search for the next feet, from what the body does now. `rules` for a foot that has caught on something:
  // { least, legal }, how long it is held up at least and where it can come down.
  function seek({ least = 0, legal, times } = {}, s = now) {
    const first = s.k, step = steps[first];
    if (!step) return null;
    const { ahead, left } = axes(step.yaw), local = v => [dot(v, ahead), dot(v, left)], { speed } = nominal(s.clock), flies = s.clock >= step.lift, deaf = Math.max(0, s.blind - s.t);
    const beat = steps.slice(first, first + 7).map((next, j) => {
      const from = j ? steps[first + j - 1].support : null, at = j ? null : walk.foot(next.side, Math.max(s.clock, next.lift)), before = steps[first + j - 1], { speed: run } = nominal((next.lift + next.land) / 2);
      return { base: local([next.to.x - next.support.x, next.to.z - next.support.z]), way: local(from ? [next.to.x - from.x, next.to.z - from.z] : [next.to.x - at.x, next.to.z - at.z]), air: Math.max(.03, next.land - Math.max(next.lift, j ? 0 : s.clock)), both: Math.max(0, next.lift - Math.max(j ? before.land : s.clock, before?.land ?? 0)), slick: slips.some(p => p.k === first + j), run: local(run), early: j || !flies ? next.early : 0, leap: local(run).map(x => x * (next.leaps ?? 0)), cross: walk.runs ? RUN.cross : undefined, hips: walk.runs ? undefined : local(XZ.map(i => xz(next.to)[i] - xz(walk.body(next.land))[i])) };
    });
    const at0 = bound ? xz(walk.body(s.clock)) : null;
    const found = capture({ w, leg: leg * (.85 + .15 * balance), d: local(falls(s, speed)), c: local(s.e), feet: { left: local(s.feet.left), right: local(s.feet.right) },
      beats: k => beat[k], sides: k => steps[first + k] ? [steps[first + k].side] : [], now: { flies, deaf, least, since: s.t - s.down, whole: step.land - (steps[first - 1]?.land ?? step.lift) }, times: times ?? (walk.runs ? RUN.times : undefined),
      legal: legal || bound ? (k, side, to, at, old) => { const own = legal ? legal(k, side, to, local) : to; return own && bound ? clears(own, at, side, { place: xz(steps[first + k].to), stands: xz(steps[first + k].support), was: XZ.map(i => !k && flies ? xz(step.to)[i] + (dues[first]?.to[i] ?? 0) : xz(steps[first + k - 2]?.to ?? walk.foot(side, 0))[i] + old[0] * ahead[i] + old[1] * left[i]), ahead, left, c: at0 }) : own; } : undefined,
      push: outer(s, { local, c: at0, run: speed.map(x => x * s.rate), ahead, left }) });
    if (!found) return null;
    let t = s.t;
    const plan = found.steps.map(({ both, air, to, way }, j) => { const lift = t + both; t = lift + air; return { k: first + j, lift, land: t, way, to: XZ.map(i => to[0] * ahead[i] + to[1] * left[i]), along: beat[j].base[0] + to[0] - local(s.feet[other(steps[first + j].side)])[0] }; });
    return { ...found, plan };
  }
  // The shoulders come down as the knees give.
  const shoulders = (more = 0) => ({ ...build, height: build.height - build.gives * Math.min(1, low + more) });
  // The push at the shoulders, in newtons, that would do what the shoes can't.
  const wanted = (lacks, ahead, left) => XZ.map(i => -mass * w2 * height / build.height * (lacks[0] * ahead[i] + lacks[1] * left[i]));
  // What pushes the body from outside after `t` seconds, as the search asks for it: the shove, hands on something, and a wall.
  // `c` is where the body would be without the fall, and `run` how it goes on from there.
  function outer(s, { local, c, run = [0, 0], ahead, left }) {
    const shoves = pushes.some(p => p.till > s.t);
    if (!shoves && !room.length) return undefined;
    return (t, d, e, lacks) => {
      const a = [0, 0];
      let held = 0;
      if (shoves) for (const p of pushes) if (s.t + t < p.till && s.t + t >= p.from) for (const i of XZ) a[i] += Math.PI / 2 * Math.sin(Math.PI * (s.t + t - p.from) / (p.till - p.from)) * p.force[i] / mass;
      if (room.length) {
        const world = v => XZ.map(i => v[0] * ahead[i] + v[1] * left[i]), off = world(e), v = world([w * (d[0] - e[0]), w * (d[1] - e[1])]), f = contact(room, hands, { t: s.t + t, c: XZ.map(i => c[i] + off[i] + run[i] * t), v: XZ.map(i => v[i] + run[i]), turn: s.turn.map(x => x * Math.exp(-3 * t)), left, arms: shoulders(), lever, want: wanted(lacks, ahead, left) });
        for (const i of XZ) a[i] += f[i] * build.height / height / mass;
        held = f[2] / mass;
      }
      return [...local(a), held];
    };
  }
  // A landing `to` beside the other foot `at` that keeps clear of what stands around, or null. All are how far the feet are from `place` and `stands`.
  function clears(to, at, side, { place, stands, was, old = [0, 0], ahead, left, c }) {
    const world = v => XZ.map(i => v[0] * ahead[i] + v[1] * left[i]), wish = world(to).map((x, i) => x + place[i]), aside = left.map(x => (side === 'left' ? -1 : 1) * CROSS.beside * x);
    // Beside it there has to be room for the other foot as well.
    let put = clearFoot(room, wish, ahead, c);
    if (put) { const next = XZ.map(i => put[i] + aside[i]), free = clearFoot(room, next, ahead, c); if (free && free !== next) put = clearFoot(room, XZ.map(i => free[i] - aside[i]), ahead, c); }
    if (put && floor) { put = footing(floor, put, ahead); if (put && Math.abs(floor(put) - floor(world(at).map((x, i) => x + stands[i]))) > STEP.climb * leg) put = null; }
    if (!put) return null;
    // How far up it is from where the foot stands, or where it would have come down.
    const climb = floor ? Math.max(0, floor(put) - floor(was ?? world(old).map((x, i) => x + place[i]))) : 0;
    if (put === wish) return [...to, climb];
    const other = world(at).map((x, i) => x + stands[i]), d = XZ.map(i => put[i] - other[i]), along = dot(d, ahead), across = (side === 'left' ? 1 : -1) * dot(d, left);
    if (across < CROSS.beside - .02 && Math.abs(along) < CROSS.front - .04) return null;
    const moved = XZ.map(i => put[i] - place[i]);
    return [dot(moved, ahead), dot(moved, left), climb];
  }
  // Hands go to what they can push on or hold, once the arms answer. `course(ghost)` takes the body one tick further and gives where it is.
  function reachOut(s, { c, v, ahead, left, omega = w, course }) {
    if (!room.length || !frightened || alarm < HOLD.calm || now.t - looked < .015) return;
    looked = now.t;
    const rest = XZ.map(i => c[i] + v[i] / omega + .3 * lever * s.turn[i]), busy = [...full, ...hands.filter(h => !(h.leave < s.t - HOLD.again)).map(h => h.side)], ghost = { ...s, e: [...s.e], v: [...s.v], turn: [...s.turn], spin: [...s.spin] }, way = [];
    const goes = t => { const n = Math.round(t / dt); while (way.length <= n) { const at = course(ghost); way.push(XZ.map(i => at[i] + lever * ghost.turn[i])); } return way[n]; };
    for (const hand of handsFor(room, { c, goes, rest, ahead, left, arms: shoulders(.3), busy, since: s.t })) hands.push({ ...hand, from: s.t, leave: Infinity });
  }
  // A hand lets go when it has nothing left to do, or the body has gone on too far.
  function letGo(c, turn, left, ahead, lacks = [0, 0]) {
    const top = XZ.map(i => c[i] + lever * turn[i]), want = wanted(lacks, ahead, left);
    for (const h of hands) if (h.leave === Infinity) {
      const works = contact([], [h], { t: now.t, c, v: [0, 0], turn, left, arms: shoulders(), lever, want })[2], gone = !stays(h, { top, left, arms: shoulders() });
      if (gone && now.t > h.touch || alarm < HOLD.calm && now.t > h.touch + HOLD.least && works < HOLD.idle) h.leave = now.t; else if (gone && now.t < h.touch - .02 && now.t > h.touch - .06) h.leave = h.touch = now.t;
    }
  }

  // Goes by the plan from here on.
  function follow(found) {
    if (!found) return;
    dues.length = Math.min(dues.length, now.k);
    for (const due of found.plan) dues[due.k] = due;
    chase = true; thought = now.t;
    if (steps[now.k] && now.clock >= steps[now.k].lift) land(now.k);
  }
  function land(k) { const { to, land, along } = dues[k]; send(k, { to, at: land, home: to, along: along / Math.max(.2, Math.hypot(steps[k].to.x - steps[k].support.x, steps[k].to.z - steps[k].support.z)) }); }
  function send(k, given) {
    const step = steps[k], foot = now.feet[step.side], goal = given ?? aim(k), left = goal.at - now.t, from = air ?? { p: [...foot], v: [0, 0], a: [0, 0] };
    if (left < (given ? .02 : STEP.left)) return;
    // No faster than a leg swings.
    const place = from.free ? from.p.map((x, i) => x - xz(walk.foot(step.side, now.clock))[i]) : from.p, way = XZ.map(i => goal.to[i] - place[i]), far = Math.hypot(...way), most = STEP.quick * left, part = given ? 1 : Math.min(1, most / (far || 1));
    let to = XZ.map(i => place[i] + part * way[i]);
    if (frightened && !given) {
      // The way of the walk itself counts too.
      const at = walk.foot(step.side, now.clock), { ahead } = axes(step.yaw), all = (step.to.x - at.x + to[0] - place[0]) * ahead[0] + (step.to.z - at.z + to[1] - place[1]) * ahead[1], over = Math.max(0, all - (STEP.fast + (walk.runs ? 2 * Math.hypot(...nominal(now.clock).speed) : 0)) * left);
      to = to.map((x, i) => x - over * ahead[i]);
      // What is short of the way must not end up on the other shoe.
      if (part < 1 && goal.legal) to = goal.legal(to);
    }
    // A foot that hurries goes straight through the room, however the clock of the walk runs meanwhile. That of a runner keeps to
    // the swing of the run, which draws it back again before it lands.
    const free = !!given && !walk.runs, was = free && !from.free ? strides(step.side) : null, start = was ? { p: from.p.map((x, i) => x + was.p[i]), v: from.v.map((x, i) => x + was.v[i]), a: from.a.map((x, i) => x + was.a[i]) } : from;
    const ends = free ? XZ.map(i => to[i] + xz(step.to)[i]) : to;
    // What speeds it up now must not carry it past the place where it lands.
    if (free) start.a = held(start, ends, goal.at - now.t);
    air = { k, side: step.side, free, from: now.t, at: goal.at, start, to: ends, home: goal.home, p: start.p, v: start.v, a: start.a };
    if (far > .04 && !hops.some(h => h.k === k)) hops.push({ k, side: step.side, from: now.clock, till: step.land, size: Math.min(.05, .12 * far) });
    flat[k] = clamp((goal.along - .15) / .6);
    // A foot that has the other one close ahead of it needs no push off its toes.
    if (frightened && k + 1 < rolls.length) rolls[k + 1] = mix(.25, 1, smooth(goal.along / .7));
  }

  // Where the walk has a foot now, with its speed and what speeds it up.
  function strides(side) {
    const h = 1 / 60, [a, b, c] = [-1, 0, 1].map(i => xz(walk.foot(side, Math.max(0, now.clock + i * h))));
    return { p: b, v: XZ.map(i => now.rate * (c[i] - a[i]) / (2 * h)), a: XZ.map(i => now.rate ** 2 * (c[i] - 2 * b[i] + a[i]) / (h * h) + now.turning * (c[i] - a[i]) / (2 * h)) };
  }

  function begin(event) {
    if (event.type === 'wait') return halt(event);
    const { type, i } = event, step = steps[now.k], flying = step && now.clock > step.lift + .12 * (step.land - step.lift) && now.clock < step.land - .06 * (step.land - step.lift);
    const { yaw } = nominal(now.clock), { ahead, left } = axes(yaw);
    if (type === 'push') {
      const { force, seconds, height: at } = event, world = XZ.map(j => force.x * left[j] + force.z * ahead[j]);
      // A push over the hips turns the trunk with it.
      pushes.push({ from: now.t, till: now.t + seconds, force: world, twist: .36 * clamp(at / height - .9, -.1, .4) });
      const kind = Math.abs(force.x) > Math.abs(force.z) ? 'side' : force.z < 0 ? 'front' : 'rear';
      note(event, { t: now.t, side: null, way: null, kind });
      now.blind = now.t + react;
      // What pushes from the side keeps the arm there down.
      startle = { t: now.t, kind, held: kind === 'side' && { side: force.x > 0 ? 'right' : 'left', till: now.t + seconds }, lead: step && now.clock >= step.lift ? other(step.side) : step?.side };
      fall = [dot(unit(world), ahead), dot(unit(world), left)];
      return true;
    }
    if (type === 'trip') {
      // A runner's toe catches while the other foot carries the weight.
      if (!flying || step.leaps && now.clock > step.land - step.leaps - .06) return false;
      // The foot goes over the thing or comes down before it, whichever costs the next steps less.
      // The faster somebody goes, the sooner the foot is torn loose.
      const held = TRIP.held * Math.min(1, TRIP.usual / Math.hypot(...nominal(now.clock).speed));
      const at = walk.foot(step.side, now.clock), here = [at.x + now.feet[step.side][0], at.z + now.feet[step.side][1]], choices = (event.way ? [event.way] : ['over', 'down']).map(way => { caught = { k: now.k, way, here, till: now.t + (way === 'over' ? held + TRIP.clear : held) }; const found = seek(rules()); return { caught, found, cost: found ? found.cost + 9 * found.left : Infinity }; });
      const { caught: chosen, found } = choices.reduce((a, b) => b.cost < a.cost ? b : a), { way } = chosen;
      caught = chosen;
      holds.push([now.t, now.t + (way === 'over' ? held : Math.min(held, .04))]);
      spins.push({ from: now.t, till: now.t + .12, by: ahead.map(x => x * TRIP.spin * (way === 'over' ? 1 : TRIP.short)) });
      note(event, { t: now.t, side: step.side, way, kind: 'trip', clock: now.clock });
      now.blind = now.t + react;
      if (way === 'over') hops.push({ k: now.k, side: step.side, from: now.clock, till: step.land, size: TRIP.lift * leg });
      else {
        if (steps[now.k + 1]) hops.push({ k: now.k + 1, side: other(step.side), from: steps[now.k + 1].lift, till: steps[now.k + 1].land, size: .09 * leg });
        // The foot that was caught has the longest way then, and folds up first.
        if (steps[now.k + 2]) hops.push({ k: now.k + 2, side: step.side, from: steps[now.k + 2].lift, till: steps[now.k + 2].land, size: TRIP.after * leg, early: .66 });
        follow(found); flat[now.k] = 0;
      }
      startle = { t: now.t, kind: 'trip', lead: other(step.side) };
      fall = [1, 0];
      return true;
    }
    // A slip begins as the next heel takes the weight.
    const before = steps[now.k - 1];
    if (!before || before.kind !== 'walk' || now.last === now.k - 1 || now.clock > before.land + (walk.runs ? .05 : .3 * (step ? step.lift - before.land : .1))) return false;
    slips.push({ side: before.side, from: now.t + .015, v: SLIP.speed, way: ahead, grip: event.friction, answer: now.t + SLIP.answer + .08 * (1 - balance), k: now.k });
    spins.push({ from: now.t + .04, till: now.t + .22, by: ahead.map(x => -x * SLIP.spin * (1 - event.friction / SLIP.needs)) });
    note(event, { t: now.t, side: before.side, way: null, kind: 'slip', clock: now.clock });
    now.blind = now.t + react + .03;
    now.last = now.k - 1;
    // The toes of a heel that runs away slap down.
    flat[now.k - 1] = 0;
    startle = { t: now.t, kind: 'slip', lead: other(before.side) };
    fall = [-1, 0];
    return true;
  }
  // The first heel that lands once somebody means to wait is the last one, as long
  // as the balance is not lost.
  function halt(event) {
    const { k, clock, rate, turning, t } = now, before = steps[k - 1], next = steps[k];
    event.from ??= t; now.slow = WAIT.slow; now.sharp = 7;
    if (!before || before.kind !== 'walk' || !next || k + 1 >= steps.length || clock > before.land + .3 * (next.lift - before.land) || alarm > .1 || t < now.calm) return false;
    const { ahead, left } = axes(next.yaw), sign = next.side === 'left' ? 1 : -1, lead = other(next.side), { speed, push } = nominal(clock);
    const place = XZ.map(j => xz(next.support)[j] + now.feet[lead][j] + sign * rest.wide * left[j]), stand = XZ.map(j => place[j] + sign * -rest.wide / 2 * left[j] + rest.ahead * ahead[j]);
    const at = xz(walk.body(clock)).map((x, j) => x + now.e[j]), v = XZ.map(j => rate * speed[j] + now.v[j]), a = XZ.map(j => rate ** 2 * push[j] + turning * speed[j]);
    const stop = mix(before.land, next.lift, .85), far = Math.hypot(...XZ.map(j => stand[j] - at[j])), fast = Math.hypot(...v) || 1;
    // How long the clock and the body take to come to rest without going past it.
    const runs = 2.2 * (stop - clock) / rate, comes = clamp(2.6 * far / fast, .55, 1.2), shut = WAIT.off + WAIT.close, closed = shut + 2 / HZ, until = closed + event.seconds + 2 / HZ;
    const land = nominal(next.land), end = xz(walk.body(next.land)).map((x, j) => x + now.home[j]), goes = clamp(2.3 * Math.abs(dot(XZ.map(j => end[j] - stand[j]), ahead)) / (WAIT.go * Math.hypot(...land.speed)), .6, 1.2);
    const to = XZ.map(j => place[j] - xz(before.support)[j]);
    wait = { event, t, k, side: next.side, lead, yaw: next.yaw, stop, closes: { side: next.side, from: [...now.feet[next.side]], to, off: WAIT.off, seconds: WAIT.close, lift: WAIT.lift }, steps: true, rests: to, places: { [next.side]: xz(before.support), [lead]: xz(next.support) }, normal: { [next.side]: to, [lead]: [...now.feet[lead]] }, shut, until, home: [...now.home], ahead, left, stand,
      clock: u => u < until ? bridge([clock, rate, turning], [stop, 0, 0], runs, u) : bridge([stop, 0, 0], [next.land, WAIT.go, 0], goes, u - until),
      body: XZ.map(j => u => bridge([at[j], v[j], a[j]], [stand[j], 0, 0], comes, u)), goes, land: next.land, lift: next.lift,
      along: u => bridge([dot(stand, ahead), 0, 0], [dot(end, ahead), WAIT.go * dot(land.speed, ahead), WAIT.go ** 2 * dot(land.push, ahead)], goes, u - until) };
    told.push(wait.told = { i: event.i, type: 'wait', t, side: lead, way: null, kind: 'wait', from: event.from, stands: [t + closed, t + closed + event.seconds], quiet: [[t + closed, t + closed + event.seconds]] });
    return true;
  }
  // One tick of somebody who comes to a halt, stands and sets off again.
  function standBy() {
    const w = wait, u = now.t + dt - w.t, clock = w.clock(u), body = xz(walk.body(clock));
    const rate = Math.max(0, (clock - now.clock) / dt), { e: from, feet: { [w.side]: foot } } = now;
    now.turning = (rate - now.rate) / dt; now.rate = rate; now.clock = clock; now.t += dt;
    let at = w.body.map(f => f(u));
    const go = clamp((u - w.until) / w.goes);
    if (go > 0) {
      // Ahead the body picks up speed from rest. To the side it goes over the foot
      // that stands, as in the walk.
      const aside = mix(dot(w.stand, w.left) - dot(xz(walk.body(w.clock(w.until))), w.left), dot(w.home, w.left), smooth(go));
      at = XZ.map(j => w.along(u) * w.ahead[j] + (dot(body, w.left) + aside) * w.left[j]);
    }
    now.e = XZ.map(j => at[j] - body[j]);
    const { closes } = w, shuts = closes ? clamp((u - closes.off) / closes.seconds) : 1, swings = clamp((clock - w.lift) / (w.land - w.lift));
    if (go > 0) now.feet[w.side] = XZ.map(j => mix(w.rests[j], w.home[j], ease(swings)));
    else if (closes) now.feet[closes.side] = XZ.map(j => mix(closes.from[j], closes.to[j], ease(shuts)));
    // The heel behind comes up for the step beside the other foot, and there the sole lies flat.
    if (w.steps || go > 0) rolling[w.side] = go > 0 ? .35 * smooth(go / .4) : (1 + .5 * Math.sin(Math.PI * Math.min(1, 1.6 * shuts))) * (1 - smooth(shuts / .85));
    if (w.steps) flatter[w.lead] = 1 - smooth(u / .22);
    now.still = (w.steps ? smooth((u - .05) / (w.shut + .1)) : 1 - (1 - w.still) * Math.exp(-u / .12)) * (1 - smooth((u - w.until) / (.8 * w.goes)));
    if (closes) raised[closes.side] = shuts > 0 && shuts < 1 ? closes.lift * Math.sin(Math.PI * shuts) ** 2 : 0;
    for (const j of XZ) { now.spin[j] -= dt * (TRUNK.rate ** 2 * now.turn[j] + 2 * TRUNK.rate * now.spin[j]); now.turn[j] += dt * now.spin[j]; }
    now.v = XZ.map(j => (now.e[j] - from[j]) / dt); w.drift = XZ.map(j => (now.feet[w.side][j] - foot[j]) / dt);
    if (u < w.until + w.goes) return;
    Object.assign(now, { clock: w.land, rate: WAIT.go, turning: 0, e: [...w.home], v: [0, 0], home: [...w.home], k: w.k + 1, slow: 1, sharp: WAIT.calm, still: 0 });
    now.feet[w.side] = [...w.home]; wait = null;
  }
  // Who has set off again and is shoved in the first step is somebody who walks.
  function setOff() {
    const { side, k, home, land, drift } = wait;
    Object.assign(now, { k, home: [...home], slow: 1, sharp: WAIT.calm });
    if (now.clock >= steps[k].lift) { const start = { p: [...now.feet[side]], v: drift, a: [0, 0] }; air = { k, side, from: now.t, at: now.t + (land - now.clock) / Math.max(.5, now.rate), start, to: [...home], home: [...home], ...start }; }
    raised.left = raised.right = 0; wait = null;
  }
  // Where somebody who waits is now and how fast, on the floor itself.
  function standsAt() {
    const u = now.t - wait.t, h = 1 / 120;
    return { e: wait.body.map(f => f(u)), v: wait.body.map(f => (f(u + h) - f(Math.max(0, u - h))) / (h + Math.min(h, u))) };
  }
  // A shove meets somebody who stands, comes to a halt or is about to set off: from here on the body is free to fall.
  function shoved() {
    const w = wait, u = now.t - w.t, { e, v } = standsAt(), { closes } = w, off = XZ.map(j => rest.ahead * w.ahead[j]), press = {};
    for (const side of ['left', 'right']) press[side] = XZ.map(j => w.places[side][j] + now.feet[side][j] + off[j]);
    stumble = { w, off, u0: u, s: { t: now.t, e, v, turn: [...now.turn], spin: [...now.spin], home: mid(press.left, press.right, .5), lean: BRACE.lean, blind: now.blind, free: true }, press, load: .5, fly: null, last: null, quiet: 0, thought: 0, flights: [] };
    const shuts = closes ? (u - closes.off) / closes.seconds : 1, cut = standing.findIndex(f => f.till > out.clock.length), begun = cut < 0 ? null : standing.splice(cut, 1)[0];
    if (shuts > 0 && shuts < 1) {
      const at = x => ease(clamp((x - closes.off) / closes.seconds)), h = 1 / 120, slope = (at(u + h) - at(u - h)) / (2 * h), bent = (at(u + h) - 2 * at(u) + at(u - h)) / (h * h), way = XZ.map(j => closes.to[j] - closes.from[j]);
      stumble.fly = { side: closes.side, from: now.t, at: now.t + (1 - shuts) * closes.seconds, start: { p: press[closes.side], v: way.map(x => x * slope), a: way.map(x => x * bent) }, to: XZ.map(j => w.places[closes.side][j] + closes.to[j] + off[j]), done: shuts, high: closes.lift };
      stumble.flights.push({ side: closes.side, from: begun?.from ?? out.clock.length, yaw: w.yaw });
    }
    heard = now.blind; chase = false; dues.length = 0;
    const { quiet } = w.told; quiet.at(-1)[1] = Math.min(quiet.at(-1)[1], now.t); if (quiet.at(-1)[1] <= quiet.at(-1)[0]) quiet.pop();
  }
  // One tick of it. The feet are free: whichever holds the body best goes first.
  function totter() {
    const omega = Math.sqrt(w2), { w, s, press, off } = stumble, { ahead, left } = w, local = v => [dot(v, ahead), dot(v, left)], world = v => XZ.map(i => v[0] * ahead[i] + v[1] * left[i]), { fly } = stumble;
    s.blind = now.blind;
    const falls = q => XZ.map(i => q.e[i] + inertia * q.turn[i] + (q.v[i] + inertia * q.spin[i]) / omega);
    // The weight goes over to the foot that holds the body better. A foot in the air holds nothing.
    const support = (q, place) => {
      if (stumble.fly) { q.load = stumble.fly.side === 'left' ? 0 : 1; return { at: press[other(stumble.fly.side)], wide: 0 }; }
      const wish = shift(place, press.right, press.left, 1, 1);
      q.load += clamp(wish - q.load, -dt / STAND.load, dt / STAND.load);
      return { at: mid(press.right, press.left, q.load), wide: 1 };
    };
    s.load ??= stumble.load;
    const step = q => { const lacks = carry(q, { ahead, left, support }); q.t += dt; return lacks; };
    if (room.length && now.t >= now.blind) { reachOut(s, { c: s.e, v: s.v, ahead, left, omega, course: q => { step(q); return q.e; } }); letGo(s.e, s.turn, left, ahead, s.lacks); }
    if (now.t >= now.blind) {
      const search = times => {
        const from = s.e, push = outer(s, { local, c: from, ahead, left }), rel = p => local(XZ.map(i => p[i] - from[i])), none = [0, 0], { fly } = stumble, all = fly && Math.max(.02, fly.at - s.t);
        return capture({ w: omega, leg: leg * (.85 + .15 * balance), d: rel(falls(s)), c: none, feet: { left: rel(press.left), right: rel(press.right) }, wide: rest.wide, times, push,
          legal: bound ? (k, side, to, at, old) => { const place = XZ.map(i => from[i] - off[i]); return clears(to, at, side, { place, stands: place, old, ahead, left, c: from }); } : undefined,
          beats: (k, side) => k === 0 && fly ? { base: none, way: none, hips: none, air: all, both: 0, run: none } : { base: none, way: none, hips: none, air: STAND.air, both: k ? STAND.both : STAND.both / 2, run: none, loaded: k === 0 && (side === 'left' ? s.load > .55 : s.load < .45) },
          sides: (k, last) => k ? [other(last)] : fly ? [fly.side] : stumble.last && now.t - stumble.last.t < .25 ? [other(stumble.last.side)] : ['left', 'right'], now: { flies: !!fly, deaf: 0, least: 0, since: 0 } });
      };
      const send = (found, first) => {
        const [{ side, both, air, to }] = found.steps, goal = world(to).map((x, i) => x + s.e[i]);
        if (first) { stumble.next = { side, lift: now.t + both, land: now.t + both + air, to: goal }; return; }
        const far = Math.hypot(...XZ.map(i => goal[i] - fly.p[i]));
        Object.assign(fly, { from: now.t, at: now.t + air, start: { p: fly.p, v: fly.v, a: fly.a }, to: goal, high: Math.max(fly.high, STAND.lift + STAND.more * far) });
      };
      if (fly?.p) { if (now.t - stumble.thought > .06 && fly.at - now.t > .1) { stumble.thought = now.t; const found = search([.85, 1, 1.18]); if (found) send(found); } }
      else if (!fly && !stumble.next && now.t - stumble.thought > .02) {
        // Whether ankles, hips and the weight on the other foot are enough shows in where the body would be a little later.
        stumble.thought = now.t;
        const ghost = { ...s, e: [...s.e], v: [...s.v], turn: [...s.turn], spin: [...s.spin] };
        let out = 0;
        while (ghost.t < s.t + .5) { step(ghost); const [f, l] = local(outside(falls(ghost), press.left, press.right)); out = Math.max(out, Math.max(f - ANKLE.ahead * 1.8, -ANKLE.back * 1.8 - f, Math.abs(l) - ANKLE.across * 1.8)); }
        if (out > STAND.beyond) { const found = search(); if (found) send(found, true); }
      }
    }
    const { next } = stumble;
    if (next && now.t >= next.lift) {
      const far = Math.hypot(...XZ.map(i => next.to[i] - press[next.side][i]));
      stumble.fly = { side: next.side, from: now.t, at: next.land, start: { p: [...press[next.side]], v: [0, 0], a: [0, 0] }, to: next.to, done: 0, high: STAND.lift + STAND.more * far };
      stumble.next = null; stumble.thought = now.t; stumble.flights.push({ side: next.side, from: out.clock.length, yaw: w.yaw });
    }
    const lacks = step(s), flies = stumble.fly;
    now.t = s.t;
    if (flies) {
      Object.assign(flies, curve(flies, now.t));
      flies.done += dt * (1 - flies.done) / Math.max(dt, flies.at - now.t + dt);
      press[flies.side] = [...flies.p]; raised[flies.side] = flies.high * Math.sin(Math.PI * Math.min(1, flies.done)) ** 2;
      if (now.t >= flies.at) { raised[flies.side] = 0; stumble.last = { side: flies.side, t: now.t }; stumble.flights.at(-1).till = out.clock.length; stumble.fly = null; s.load = flies.side === 'left' ? 0 : 1; stumble.thought = 0; }
    }
    s.home = mid(press.right, press.left, flies ? s.load : clamp(s.load, .15, .85));
    // The walk of before goes on coming to its halt underneath.
    const clock = w.clock(Math.min(now.t - w.t, w.until - 1e-6)), body = xz(walk.body(clock));
    now.rate = Math.max(0, (clock - now.clock) / dt); now.clock = clock;
    now.e = XZ.map(i => s.e[i] - body[i]); now.v = [...s.v]; now.turn = [...s.turn]; now.spin = [...s.spin];
    for (const side of ['left', 'right']) { now.feet[side] = XZ.map(i => press[side][i] - off[i] - w.places[side][i]); rolling[side] -= dt * rolling[side] / .06; }
    flatter[w.lead] -= dt * flatter[w.lead] / .06; now.still += dt * (1 - now.still) / .2;
    const down = ['left', 'right'].filter(side => side !== stumble.fly?.side);
    if (Math.min(...down.map(side => Math.hypot(...XZ.map(i => s.e[i] - press[side][i])))) / height > DOWN || Math.hypot(...s.v) > 3.2) throw thrown();
    stumble.quiet = stumble.fly || stumble.next || pushes.some(p => p.till > now.t) || now.t < now.blind || Math.hypot(...s.v) > STAND.still ? 0 : stumble.quiet + dt;
    if (stumble.quiet > STAND.calm) regroup();
    return lacks;
  }
  // The feet close again, and the wait goes on where the person stands now.
  function regroup() {
    const { w, s, press, off, flights } = stumble, dev = side => XZ.map(i => now.feet[side][i] - w.normal[side][i]), devs = { left: dev('left'), right: dev('right') }, apart = XZ.map(i => devs.left[i] - devs.right[i]), far = Math.hypot(...apart);
    // The foot with less weight goes to the other one.
    const side = s.load > .5 ? 'right' : 'left', stays = other(side), moves = far > STAND.near, by = moves ? devs[stays] : mid(devs.left, devs.right, .5), seconds = .42 + .25 * far, shut = moves ? .15 + seconds : 0;
    const stand = w.stand.map((x, i) => x + by[i]), u = now.t - w.t, until = Math.max(w.until - u, shut + STAND.stays), comes = moves ? .3 + seconds : .6, { e, v } = s, at = now.t;
    standing.push(...flights);
    const to = XZ.map(i => w.normal[side][i] + by[i]), home = XZ.map(i => w.home[i] + by[i]), end = xz(walk.body(w.land)).map((x, j) => x + home[j]), run = nominal(w.land), bodies = XZ.map(j => x => bridge([e[j], v[j], 0], [stand[j], 0, 0], comes, x));
    wait = { ...w, t: at, steps: false, still: now.still, closes: moves && { side, from: [...now.feet[side]], to, off: .15, seconds, lift: STAND.lift }, rests: side === w.side && moves ? to : [...now.feet[w.side]], shut, until, stand, home, body: bodies,
      normal: { ...w.normal }, clock: x => w.clock(x < until ? Math.min(u + x, w.until - 1e-6) : w.until + x - until),
      along: x => bridge([dot(stand, w.ahead), 0, 0], [dot(end, w.ahead), WAIT.go * dot(run.speed, w.ahead), WAIT.go ** 2 * dot(run.push, w.ahead)], w.goes, x - until) };
    if (moves) standing.push({ side, from: out.clock.length + Math.round(.15 * HZ), till: out.clock.length + Math.round((.15 + seconds) * HZ), yaw: w.yaw });
    w.told.stands[1] = at + until; w.told.quiet.push([at + shut + .1, at + until]);
    stumble = null;
  }
  // Nobody can catch this. `fall` tells when it is lost, which way the body goes over and how fast.
  const thrown = () => {
    const { speed } = nominal(now.clock), v = stumble ? stumble.s.v : XZ.map(i => now.v[i] + now.rate * speed[i]), lost = wait ? stumble.s.e : xz(walk.body(now.clock)).map((x, i) => x + now.e[i]);
    return Object.assign(new RangeError(`This throws the person down, after ${now.t.toFixed(1)} s: ask less of the ${told.at(-1)?.type ?? 'walk'}`), { fall: { at: now.t, event: told.at(-1)?.i, place: { x: lost[0], z: lost[1] }, velocity: { x: v[0], z: v[1] } } });
  };
  const soft = x => Math.sign(x) * Math.max(0, Math.abs(x) - TRUNK.idle) ** 2 / (Math.abs(x) || 1);
  const note = ({ i, type }, more) => { frightened = true; now.calm = now.t + 1.1; now.wide = more.kind === 'side' ? 0 : STEP.wide; now.lean = BRACE.lean; told.push({ i, type, ...more }); };
  const most = (duration + 6 + events.reduce((sum, e) => sum + (e.type === 'wait' ? e.seconds + 3 : 0), 0)) * HZ * SUB;
  for (let n = 0; now.clock < duration && n < most; n++) {
    if (n % SUB === 0) record();
    while (!wait && queue.length && queue[0].at <= now.t && begin(queue[0])) queue.shift();
    if (wait) {
      if (queue[0]?.type === 'push' && queue[0].at <= now.t) {
        if (!stumble && now.t - wait.t >= wait.until) { setOff(); continue; }
        // Who still has both feet as in a stride catches it like one, and waits afterwards.
        if (!stumble && wait.steps && now.t - wait.t <= wait.closes.off) { const { event, told: gone } = wait; setOff(); told.splice(told.indexOf(gone), 1); queue.splice(1, 0, event); continue; }
        begin(queue.shift()); if (!stumble) shoved();
      }
      if (stumble) frighten(totter()); else { standBy(); frighten([0, 0]); }
      continue;
    }
    const step = steps[now.k];
    // Once the legs answer, and again as each foot lands, the next feet are looked for anew. A foot on its way
    // is put right as the body goes on.
    if (room.length && now.t >= now.blind) { const { speed, yaw } = nominal(now.clock), c = xz(walk.body(now.clock)).map((x, i) => x + now.e[i]), way = axes(yaw); if (chase || now.blind !== heard) reachOut(now, { c, v: XZ.map(i => now.v[i] + now.rate * speed[i]), ...way, course: q => { advance(q); return xz(walk.body(q.clock)).map((x, i) => x + q.e[i]); } }); letGo(c, now.turn, way.left, way.ahead, now.lacks); }
    if (now.t >= now.blind && now.blind !== heard) { heard = now.blind; follow(seek(rules())); }
    else if (chase && !dues[now.k] && step) follow(seek(rules()));
    else if (chase && now.t - thought > .06 && dues[now.k]?.land - now.t > .12 && step.land - now.clock > .02) { const all = dues[now.k].land - now.t, from = step.land - now.clock; follow(seek({ ...rules(), times: (walk.runs ? RUN.again : [.85, 1, 1.18]).map(x => x * all / from) })); }
    // On an uneven floor the balance can go once more on the way back into the walk.
    else if (!chase && frightened && alarm > .5 && now.t > now.blind && now.t - thought > .1) { thought = now.t; follow(seek(rules())); }
    if (step && now.clock >= step.lift && (!air || air.k !== now.k)) { air = null; if (dues[now.k]) land(now.k); else send(now.k); air ??= still(now, step, now.k); }
    else if (!chase && air && now.t > now.blind && now.t - air.from > .06 && air.at - now.t > .12) send(now.k);
    const lacks = advance(now);
    if (now.still) now.still = now.still < .002 ? 0 : now.still * (1 - dt / .12);
    if (air) {
      Object.assign(air, curve(air, now.t));
      const walks = air.free && xz(walk.foot(air.side, now.clock));
      now.feet[air.side] = walks ? air.p.map((x, i) => x - walks[i]) : [...air.p];
      if (now.clock >= steps[air.k].land) {
        const { side } = steps[air.k];
        if (!air.free) now.feet[side] = [...air.p];
        now.k = air.k + 1; now.down = now.t; now.home = now.k < steps.length ? air.home : mid(now.feet.left, now.feet.right, .5); air = null;
        if (chase) {
          // The balance is back when the body comes to rest over the foot that has landed, and the other one is there too.
          const { speed, yaw } = nominal(now.clock), { ahead, left } = axes(yaw), rest = falls(now, speed).map((x, i) => x - now.feet[side][i]), near = alarm < .15 ? 2 : 1;
          dues.length = now.k;
          if (Math.hypot(...XZ.map(i => now.feet.left[i] - now.feet.right[i])) < .16 && Math.abs(dot(rest, ahead)) < near * CALM.ahead && Math.abs(dot(rest, left)) < near * CALM.across && !pushes.some(p => p.till > now.t)) { chase = false; now.calm = Math.max(now.calm, now.t + .5); } else follow(seek(rules()));
        }
      }
    }
    for (const s of slips) if (s.v > 0 && now.t >= s.from) {
      // Off the floor it slides no more.
      if (walk.runs && now.clock > steps[s.k + 1]?.off) { s.v = 0; s.stop = now.t; continue; }
      // Before the leg answers the heel runs away, then it is drawn back and stops.
      const pull = now.t < s.answer ? gravity * (SLIP.needs - s.grip) * smooth((now.t - s.from) / .06) : -gravity * s.grip - SLIP.pull * (.6 + .4 * balance);
      s.v = Math.max(0, s.v + dt * pull); s.stop = now.t;
      if (floor) {
        // The next stair stops the shoe. Off the edge of one nothing does.
        const at = xz(walk.foot(s.side, now.clock)).map((x, i) => x + now.feet[s.side][i]), up = floor(XZ.map(i => at[i] + .21 * s.way[i])) - floor(at);
        if (up > .05) s.v = 0;
        if (floor(XZ.map(i => at[i] + .05 * s.way[i])) - floor(XZ.map(i => at[i] - .03 * s.way[i])) < -.05) throw thrown();
      }
      now.feet[s.side] = XZ.map(i => now.feet[s.side][i] + dt * s.v * s.way[i]);
      s.gone = (s.gone ?? 0) + dt * s.v;
    }
    for (const side of ['left', 'right']) flatter[side] += dt * ((flat[steps[now.k]?.side === side && air ? now.k : now.k - 1 - (steps[now.k - 1]?.side !== side)] ?? 1) - flatter[side]) / .03;
    // A shoe that slides stays on its sole.
    for (const side of ['left', 'right']) rolling[side] += dt * ((slips.some(p => p.side === side && p.v > 0) ? 0 : rolls[now.k + (step?.side !== side)] ?? 1) - rolling[side]) / .05;
    frighten(lacks);
    // Further over the foot that stands than anybody gets up from, or faster than legs can follow.
    if (leans() > DOWN || Math.hypot(...XZ.map(i => now.v[i] + (now.rate - 1) * nominal(now.clock).speed[i])) > 3.2) throw thrown();
  }
  // How badly the body is off, and which way it falls: the alarm, the knees, the head and the arms.
  function frighten(lacks) {
    const off = Math.hypot(...lacks), wish = Math.max(smooth(off / .28), startle ? .5 * bump(now.t - startle.t, .04, .3, .3) : 0);
    alarm += dt * (wish - alarm) / (wish > alarm ? .05 : .28);
    if (off > .02) fall = fall.map((x, j) => x + dt * (lacks[j] / off - x) / .08);
    const back = Math.max(0, -fall[0]);
    low += dt * (alarm * (1 + BRACE.dip * back) - low) / .12; nod += dt * (alarm * (BRACE.nod + BRACE.chin * back) - nod) / .09;
    worst = Math.max(worst, off);
    for (const side of ['left', 'right']) { const near = hands.some(h => h.side === side && now.t < h.leave + HOLD.after); arms[side].free += dt * ((near ? HOLD.swings : 1) - arms[side].free) / .1; }
    swing(arms, { t: now.t, alarm, fall, startle, jolt: jolt(), key });
  }
  if (queue.length) throw RangeError(`Nothing left to ${queue[0].type} on at ${queue[0].at} s: this walk ends after ${now.t.toFixed(1)} s`);
  if (Math.hypot(...XZ.map(i => now.e[i] + now.v[i] / w - (now.feet.left[i] + now.feet.right[i]) / 2)) > .12) throw RangeError(`The walk ends before the person is steady again: let the ${told.at(-1).type} come earlier, or walk further`);
  record();
  goRound(out, walk, standing, Math.floor(Math.min(...told.map(e => e.from ?? e.t)) * HZ));
  return { out, events: told, slips, hands: hands.filter(h => h.leave > h.touch).map(h => ({ ...h, leave: Math.min(h.leave, now.t) })), duration: now.t, worst, end: now.home };

  function still(s, step, k) { return { k, side: step.side, from: s.t, at: s.t + 1, start: { p: [...s.feet[step.side]], v: [0, 0], a: [0, 0] }, to: [...s.feet[step.side]], home: s.home, p: [...s.feet[step.side]], v: [0, 0], a: [0, 0] }; }
  // A foot that has caught on something needs time to get over it, or comes down before it. The floor ahead of
  // a shoe that slides is not to be trusted, so the other foot of somebody who walks stays behind it.
  function rules() {
    const slid = !walk.runs && slips.find(p => p.k === now.k);
    if (slid) return { legal: (k, side, at, local) => k ? at : [Math.min(at[0], local([0, 1].map(i => xz(steps[now.k].support)[i] - xz(steps[now.k].to)[i] + now.feet[slid.side][i]))[0] - SLIP.behind), at[1]] };
    if (caught?.k !== now.k) return {};
    const { way, here, till } = caught, { to, yaw } = steps[now.k], { ahead } = axes(yaw);
    return { least: till - now.t, legal: (k, side, at, local) => {
      if (k) return at;
      const [far, aside] = local([here[0] - to.x, here[1] - to.z]);
      return way === 'over' ? [Math.max(at[0], far + TRIP.past), at[1]] : [far - .02, aside];
    } };
  }
  // How far the body leans away from the nearest foot on the floor, for each metre of its height.
  function leans() {
    const at = walk.body(now.clock), flies = steps[now.k] && now.clock >= steps[now.k].lift ? steps[now.k].side : null;
    // A runner is well ahead of the last foot anyway.
    return Math.min(...['left', 'right'].filter(side => side !== flies).map(side => { const foot = walk.foot(side, now.clock), off = [at.x - foot.x, at.z - foot.z]; return Math.hypot(...XZ.map(i => off[i] + now.e[i] - now.feet[side][i])) - (walk.runs ? Math.max(0, Math.hypot(...off) - .3 * height) : 0); })) / height;
  }
  // What a push does to the shoulders, in m/s², ahead and to the left.
  function jolt() {
    const { yaw } = nominal(now.clock), { ahead, left } = axes(yaw), a = [0, 0];
    for (const { from, till, force } of pushes) if (now.t >= from && now.t < till) for (const i of XZ) a[i] += Math.PI / 2 * Math.sin(Math.PI * (now.t - from) / (till - from)) * force[i] / mass;
    return [dot(a, ahead), dot(a, left)];
  }
  function record() {
    out.clock.push(now.clock); out.ex.push(now.e[0]); out.ez.push(now.e[1]); out.turnX.push(now.turn[0]); out.turnZ.push(now.turn[1]); out.alarm.push(alarm); out.low.push(low); out.nod.push(nod); out.still.push(now.still);
    for (const side of ['left', 'right']) {
      const o = out[side], a = arms[side], up = hops.reduce((sum, h) => h.side === side && now.k === h.k && now.clock > h.from && now.clock < h.till ? sum + h.size * Math.sin(Math.PI * ((now.clock - h.from) / (h.till - h.from)) ** (h.early ?? 1)) ** 2 : sum, 0);
      o.x.push(now.feet[side][0]); o.z.push(now.feet[side][1]); o.up.push(raised[side] || up); o.off.push(raised[side] > 0 ? 1 : 0); o.flat.push(flatter[side]); o.roll.push(rolling[side]);
      for (const key of ['out', 'ahead', 'bend']) o[key].push(a[key][0]);
      o.held.push(a.held);
    }
  }
}
const track = () => ({ x: [], z: [], up: [], flat: [], roll: [], off: [], out: [], ahead: [], bend: [], held: [] });
const limb = () => ({ out: [0, 0], ahead: [0, 0], bend: [0, 0], held: 0, turn: 0, firm: 1, free: 1 });
const other = side => side === 'left' ? 'right' : 'left';
const mid = (a, b, u) => [mix(a[0], b[0], u), mix(a[1], b[1], u)];
const xz = ({ x, z }) => [x, z];
const unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
const bump = (t, rise, stay, gone) => smooth(t / rise) * (1 - smooth((t - rise - stay) / gone));

// The hips of the walk at any time of its clock, with their speed and what
// speeds them up.
function readBody({ body, duration }) {
  const step = 1 / 100, n = Math.ceil(duration / step) + 1, list = Array.from({ length: n }, (_, i) => body(Math.min(duration, i * step)));
  // A mean over a few hundredths of a second takes out the seams between steps.
  const wide = 3, at = (i, key) => list[clamp(i, 0, n - 1)][key], calm = key => list.map((_, i) => { let sum = 0, all = 0; for (let k = -wide; k <= wide; k++) { const g = wide + 1 - Math.abs(k); sum += g * at(i + k, key); all += g; } return sum / all; });
  const p = [calm('x'), calm('z')], get = (l, i) => l[clamp(i, 0, n - 1)];
  return t => {
    const u = clamp(t / step, 0, n - 1), i = Math.min(n - 2, Math.floor(u)), f = u - i, near = g => mix(g(i), g(i + 1), f);
    return { yaw: near(k => at(k, 'yaw')), speed: p.map(l => near(k => (get(l, k + 1) - get(l, k - 1)) / (2 * step))), push: p.map(l => near(k => (get(l, k + 1) - 2 * get(l, k) + get(l, k - 1)) / (step * step))) };
  };
}

// The foot that swings goes round the one that stands. To cross over it passes
// the toes first and moves aside then; to come back it moves aside behind the
// heel first and goes ahead then. The way round begins and ends at nothing, so
// each foot lands where it holds the body.
function goRound(out, walk, standing, began) {
  const { steps, foot } = walk;
  const flights = steps.map(({ side, lift, land, yaw }) => ({ side, yaw, from: Math.max(began, out.clock.findIndex(c => c > lift)), till: out.clock.findIndex(c => c >= land) }));
  for (const [k, { side, from, till, yaw }] of [...flights, ...standing].entries()) {
    const n = till - from - 2, own = out[side], stands = out[other(side)];
    if (till < 0 || n < 6 || !XZ.some(i => { const key = 'xz'[i]; return Math.abs(own[key][till] - stands[key][till]) + Math.abs(own[key][from] - stands[key][from]) > .01; })) continue;
    const sign = side === 'left' ? 1 : -1, ahead = [-Math.sin(yaw), Math.cos(yaw)], left = [Math.cos(yaw), Math.sin(yaw)], way = [];
    for (let i = -2; i < n + 2; i++) {
      const j = from + 1 + i, a = foot(side, out.clock[j]), b = foot(other(side), out.clock[j]), x = a.x + own.x[j] - b.x - stands.x[j], z = a.z + own.z[j] - b.z - stands.z[j];
      way.push([sign * (x * left[0] + z * left[1]), x * ahead[0] + z * ahead[1], Math.cos(a.pitch), walk.runs ? smooth((Math.abs(a.y - b.y) - .03) / .08) : 0, walk.runs ? Math.cos(b.pitch) : 1]);
    }
    const by = round(way, walk.runs, k >= flights.length);
    if (by) for (let i = 0; i < n; i++) for (const [a, key] of [[0, 'x'], [1, 'z']]) own[key][from + 1 + i] += sign * by[0][i] * left[a] + by[1][i] * ahead[a];
    // The foot comes up a little for it.
    if (by) for (let i = 0; i < n; i++) own.up[from + 1 + i] += ROUND.lift * Math.max(0, by[0][i]);
  }
}

// How far a way [across, along] past a shoe has to move at each moment to keep
// clear of it, with as little haste as possible. A shoe goes from
// `heel` behind the ankle to `toe` ahead of it, less when it is tipped up. A runner's foot goes by over the shoe and has only
// the `leg` to pass. Where a foot of somebody who waits has `stood` is good enough, and any foot gets clear from there by `opens` metres a second.
const ROUND = { heel: .06, toe: .2, clear: .13, shin: .16, over: .09, leg: .05, stiff: 40, tether: .002, own: .3, opens: 2.5, lift: .25, tries: 40 };
function round(way, runs, stood) {
  const n = way.length - 4, by = [new Float64Array(n), new Float64Array(n)], hold = [new Map(), new Map()], { heel, toe } = ROUND, beside = Math.min(ROUND.clear, ...!stood ? [] : [way[1][0], way[n + 2][0]].filter(x => x > .09).map(x => x - .003));
  // The way out for a foot at [x, z], and how far that is.
  const out = (i, x, z) => {
    const ahead = Math.sign(z) || 1, [, , level, high, lies] = way[i], side = mix(beside, ROUND.over, runs ? 1 : high), clear = side + (runs ? 0 : (1 - high) * ROUND.shin * smooth(-x / .06)), shoe = z > 0 ? mix(toe * lies, ROUND.leg, high) + heel * level : mix(heel, ROUND.leg, high) + toe * mix(.35, 1, level), past = Math.abs(z) - shoe, far = Math.hypot(x, past);
    if (past <= 0 ? x >= clear : past >= clear || x > 0 && far >= clear) return null;
    const need = past <= 0 ? [side - x, 0] : x <= 0 ? side - x < clear - past ? [side - x, 0] : [0, ahead * (clear - past)] : [x * (clear / far - 1), ahead * past * (clear / far - 1)];
    return { need, deep: Math.hypot(...need) };
  };
  const [first, last] = [1, n + 2].map(i => out(i, way[i][0], way[i][1])?.deep ?? 0), step = ROUND.opens / HZ;
  for (let k = 0; k < ROUND.tries; k++) {
    let short = 0;
    for (let i = 0; i < n; i++) {
      const found = out(i + 2, way[i + 2][0] + by[0][i], way[i + 2][1] + by[1][i]), over = found ? found.deep - Math.max(0, first - step * (i + 1), last - step * (n - i)) : 0;
      if (over <= 0) continue;
      short = Math.max(short, over);
      // What is still missing adds up until the whole way gives in.
      for (const a of XZ) { const x = found.need[a] * over / found.deep; if (x) hold[a].set(i, (hold[a].get(i) ?? by[a][i]) + x); }
    }
    if (short < .008) return k ? by : null;
    for (const a of XZ) by[a] = bend(way.map(p => p[a]), hold[a]);
  }
  return by;
}
// What to add to `way`, but for the two values at each end, so that it comes near
// the `points` with the least bending.
function bend(way, points) {
  const n = way.length - 4, m = Array.from({ length: n }, () => new Float64Array(n + 1)), last = i => Math.min(n - 1, i + 2);
  for (let i = -1; i <= n; i++) {
    const w = i + 2, bent = ROUND.own * (way[w - 1] - 2 * way[w] + way[w + 1]), row = [[i - 1, 1], [i, -2], [i + 1, 1]].filter(([j]) => j >= 0 && j < n);
    for (const [j, x] of row) { m[j][n] -= ROUND.stiff * x * bent; for (const [k, y] of row) m[j][k] += ROUND.stiff * x * y; }
  }
  for (let i = 0; i < n; i++) m[i][i] += ROUND.tether;
  for (const [i, x] of points) { m[i][i] += 1; m[i][n] += x; }
  for (let i = 0; i < n; i++) for (let j = i + 1; j <= last(i); j++) { const f = m[j][i] / m[i][i]; for (let k = i; k <= last(i); k++) m[j][k] -= f * m[i][k]; m[j][n] -= f * m[i][n]; }
  const out = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) { let x = m[i][n]; for (let k = i + 1; k <= last(i); k++) x -= m[i][k] * out[k]; out[i] = x / m[i][i]; }
  return out;
}

const ease = u => u * u * u * (10 - u * (15 - 6 * u));
// Minimum jerk between two places, each with a speed and what speeds it up.
function bridge([p, v, a], [q, w, b], T, t) {
  const u = clamp(t / T), c1 = v * T, c2 = a * T * T / 2, d = q - p - c1 - c2, e = w * T - c1 - 2 * c2, f = (b * T * T - 2 * c2) / 2;
  return p + u * (c1 + u * (c2 + u * (10 * d - 4 * e + f + u * (-15 * d + 7 * e - 2 * f + u * (6 * d - 3 * e + f)))));
}
// What speeds something up at the start of such a way, but no more than a way from rest to rest over that length takes.
function held({ p, a }, to, T) {
  const most = 6 * Math.hypot(...XZ.map(i => to[i] - p[i])) / (T * T), much = Math.hypot(...a);
  return much > most ? a.map(x => x * most / much) : a;
}
// Minimum jerk from a place, a speed and a push to a place at rest.
function curve({ from, at, start: { p, v, a }, to }, t) {
  const T = Math.max(1e-3, at - from), u = clamp((t - from) / T), out = { p: [], v: [], a: [] };
  for (const i of XZ) {
    const b = v[i] * T, c = a[i] * T * T / 2, d = to[i] - p[i] - b - c, e = -b - 2 * c, f = -2 * c;
    const c3 = 10 * d - 4 * e + f / 2, c4 = -15 * d + 7 * e - f, c5 = 6 * d - 3 * e + f / 2;
    out.p.push(p[i] + u * (b + u * (c + u * (c3 + u * (c4 + u * c5)))));
    out.v.push((b + u * (2 * c + u * (3 * c3 + u * (4 * c4 + u * 5 * c5)))) / T);
    out.a.push((2 * c + u * (6 * c3 + u * (12 * c4 + u * 20 * c5))) / (T * T));
  }
  return out;
}

// The arms, in radians away from how they hang: `out` to the side, `ahead`, and `bend` of the elbow. One rule
// for every fright. A shoulder that is pushed leaves its arm behind (`lag`). Then the arms turn the way the body
// falls, which holds the body back: in a fall to the side the arm away from it goes up (`away`) and the other one
// little (`near`), and ahead or back both circle like those of a swimmer, `beat` times a second, as wide as
// `circle`. In a fall ahead the hands also reach for the floor (`reach`), in one back they come up in front (`up`).
// An arm that a push holds down is pressed to the ribs. While the shoulder is thrown about, and until the muscles
// answer, an arm swings `loose`, and it takes about `firm` seconds to get hold of it.
const ARM = { eager: 1.5, out: .55, away: .6, near: .28, reach: 1, up: .6, apart: .3, circle: [.5, .35], beat: 1.5, bend: [.55, .5, 1.1], lag: 8, press: .16, rate: 2 * Math.PI * 1.9, loose: 2 * Math.PI * .8, firm: .07, damping: .74, stay: .75, back: .6, calm: .8, limits: { out: [-.05, 1.9], ahead: [-.75, 1.9], bend: [0, 2.1] } };
function swing(arms, { t, alarm, fall: [along, across], startle, jolt = [0, 0], key }) {
  if (!startle) return;
  const since = t - startle.t, dt = 1 / (HZ * SUB);
  for (const [side, k, slot] of [['left', 1, 0], ['right', -1, 1]]) {
    const own = j => draw(key, 10 * slot + j) - .5, big = 1 + .35 * own(1), leads = startle.lead === side ? 1 : -1, held = startle.held?.side === side && startle.held.till - startle.t, late = held || (leads < 0 ? .04 + .05 * (own(2) + .5) : 0);
    const arm = arms[side], share = arm.free * big * Math.min(1, ARM.eager * alarm) * smooth((since - late) / .1) * (1 - ARM.calm * smooth((since - ARM.stay) / ARM.back)), press = arm.held = held ? bump(since, .05, held - .05, .15) : 0;
    arm.firm += dt * ((since > late && Math.hypot(...jolt) < 1 ? 1 : 0) - arm.firm) / ARM.firm;
    const rate = mix(ARM.loose, ARM.rate, arm.firm), ahead = Math.max(0, along), back = Math.max(0, -along), away = -k * across;
    arm.turn += dt * 2 * Math.PI * ARM.beat * arm.firm * share * along * (1 + .25 * own(3));
    const goal = {
      out: share * (ARM.out + (away > 0 ? ARM.away : ARM.near) * away + ARM.circle[1] * (1 - Math.cos(arm.turn)) / 2) - ARM.press * press,
      ahead: share * (ARM.reach * ahead + ARM.up * back + ARM.apart * leads * (.4 * ahead + back) - ARM.circle[0] * Math.sin(arm.turn)),
      bend: share * (ARM.bend[0] + ARM.bend[1] * back ** 2 + (ARM.bend[2] - ARM.bend[0]) * Math.max(0, -away) * .4) * (1 + .5 * own(4)),
    }, left = { out: -k * jolt[1], ahead: -jolt[0], bend: 0 };
    for (const name in goal) {
      const x = arm[name], [low, high] = ARM.limits[name];
      x[1] += dt * (rate ** 2 * (clamp(arm.firm * goal[name], low - (name === 'out' ? ARM.press : 0), high) - x[0]) - 2 * ARM.damping * rate * x[1] + (1 - press) * ARM.lag * left[name]);
      x[0] += dt * x[1];
      const least = low - (name === 'out' ? ARM.press : 0);
      if (x[0] < least) { x[0] = least; x[1] = Math.max(0, x[1]); }
    }
  }
}
