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
const TRUNK = { mass: .678, height: .36, spread: .55, rate: 2 * Math.PI * .75, damping: .72, ahead: .62, side: .42, back: .37, pull: 3.2, idle: .03 };
// A foot in the air can still be sent elsewhere at so many metres per second, as
// long as LEFT seconds remain. Two feet are never further apart than `long`, for
// each metre of leg. Side by side they keep `beside`, and one may cross over in
// front of the other by `cross` when it lands `clear` ahead of it. After a fright
// that is not from the side each one lands `wide` further out.
const STEP = { quick: 2.6, fast: 5.2, left: .07, long: 1.13, beside: .1, cross: .17, clear: .48, wide: .04 };
// What each step gives back of the way that the walk has been moved, ahead and
// across, in metres.
const BACK = { along: .03, across: .04 };
// A toe that catches is held for so long. In the first part of the swing the foot
// then goes over the thing, later it comes down before it.
const TRIP = { held: .09, over: .68, down: .07, spin: 1.5, short: .4, lift: .13, after: .11 };
// Grip that a heel asks for as it takes the weight, how fast it still moves as it
// lands, how hard the leg pulls it back once it answers, and how fast the trunk
// turns back over a foot that runs away, in radians a second without any grip.
const SLIP = { needs: .3, speed: .3, answer: .19, pull: 2.3, spin: 1.6, short: .3 };
// How much faster or slower still the first steps may be, tried in turn, and the
// metres that the ankles may lack before the next one is tried.
const HURRY = [1, 1.12, 1.25, 1.4, 1.55], LINGER = [1, .85, .7, .55], EASY = .45;
// What a plan is worth less for each metre per second that a foot goes faster.
const UNCROSS = .75;
const RUSH = { most: 7, price: .08 };
// And for each second that somebody is off balance for longer than this, or than
// 1.6 times this after a push that stops the walk.
const LONG = { most: 1, price: .5 };
// And for each leg's length that the feet land further apart than `most` of it, from
// `after` seconds on. A step that long takes the hips down a second time.
const LEAP = { most: .9, price: 3, after: .75 };
// Somebody who waits slows down to `slow` of the pace, and the first heel that then
// lands is the last one. The other foot leaves the floor `off` seconds later, takes
// `close` seconds to come beside it, `lift` metres high, and the walk goes on over
// that foot, at `go` of its pace when the first step lands and up to the rest of it
// as gently as `calm` says.
const WAIT = { slow: .82, off: .09, close: .48, lift: .035, go: .9, calm: 3 };
// How fast the walk runs in the steps that follow, against the free one.
const PACE = { over: [1.05, 1.14, .96, .92, .96], down: [1, 1.65, 1.6, 1.5, 1.2], slip: [1, 1.75, .95, .9, .95], push: [1.14, 1.16, 1, .95], back: [.85, .65, .82, .95] };

// `walk` gives the route, `rest`, how somebody who stands has the feet `wide` apart
// and the hips `ahead` of them, and `steps`, each { side, lift, land, to, support, yaw }, its
// `duration`, and `body(t)`, the hips as { x, z, yaw }. `height` is that of the
// centre of the body and `leg` the length of a leg.
//
// Somebody who would fall at the usual pace takes the next steps faster, or slower
// after a push that takes speed out of the walk.
export function planCatch(options) {
  let refused, best, least = Infinity;
  const aside = options.events.some(e => e.type === 'push' && Math.abs(e.force.x) > .5 * Math.abs(e.force.z)), slows = options.events.some(e => e.type === 'push' && e.force.z < 0), tries = slows ? [...LINGER, ...HURRY.slice(1)] : aside ? [...HURRY, ...LINGER.slice(1)] : HURRY;
  // Legs that cross take their time, if that holds the body, and a foot caught in
  // between goes over the thing where it would come down too short.
  for (const way of [{ uncross: UNCROSS, over: TRIP.over }, { uncross: 1, over: TRIP.over + .17 }]) for (const hurry of best ? [] : tries) {
    try {
      const plan = attempt(options, hurry, way), rush = goRound(plan.out, options.walk), bad = Math.max(plan.worst, EASY) + RUSH.price * Math.max(0, rush - RUSH.most) + LONG.price * Math.max(0, plan.lost - LONG.most * (slows ? 1.6 : 1)) + LEAP.price * Math.max(0, plan.leap - LEAP.most);
      if (bad <= EASY) return plan;
      if (bad < .85 * least || !best) { best = plan; least = bad; }
    } catch (error) { if (!(error instanceof RangeError)) throw error; refused = error; }
  }
  if (!best) throw refused;
  return best;
}

function attempt({ walk, events, height, leg, mass, balance = 1, seed = 0 }, hurry, { uncross, over }) {
  const { steps, duration, rest } = walk, gravity = floorGravity(resolveGravity(walk.gravity).vector), w2 = gravity / height, w = Math.sqrt(w2), dt = 1 / (HZ * SUB);
  const nominal = readBody(walk), key = keyOf(seed, 77), react = REACT + .06 * (1 - balance), long = STEP.long * leg * (.8 + .2 * balance);
  const inertia = TRUNK.mass * TRUNK.height ** 2 * height * TRUNK.spread;
  const paces = [], rates = steps.map(() => 1), flat = steps.map(() => 1), rolls = steps.map(() => 1), told = [], pushes = [], holds = [], slips = [], spins = [];
  const queue = events.map((event, i) => ({ ...event, i })).sort((a, b) => a.at - b.at);
  const now = { t: 0, clock: 0, rate: 1, turning: 0, e: [0, 0], v: [0, 0], turn: [0, 0], spin: [0, 0], feet: { left: [0, 0], right: [0, 0] }, home: [0, 0], k: 0, blind: -1, calm: -1, wide: 0, lean: 1, last: -1, slow: 1, sharp: 7, still: 0 };
  // A foot in the air: a curve from how it moves now to where it lands. `hops` lift
  // it higher than the walk does, from one time of the walk to the landing.
  let air = null, worst = 0, wait = null;
  const hops = [];
  const arms = { left: limb(), right: limb() }, out = { clock: [], ex: [], ez: [], turnX: [], turnZ: [], alarm: [], low: [], nod: [], still: [], left: track(), right: track() };
  const flatter = { left: 1, right: 1 }, rolling = { left: 1, right: 1 };
  let frightened = false, alarm = 0, lost = 0, leap = 0, low = 0, nod = 0, fall = [0, 0], startle = null;

  const axes = yaw => ({ ahead: [-Math.sin(yaw), Math.cos(yaw)], left: [Math.cos(yaw), Math.sin(yaw)] });
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

  // Where the walk's own pressure would have to move to, from the two feet.
  function support(s) {
    const { k, clock, feet } = s, prev = steps[k - 1], next = steps[k];
    if (next && clock >= next.lift) return { at: feet[other(next.side)], wide: 0 };
    if (!prev || !next) return { at: mid(feet.left, feet.right, .5), wide: next ? 1 : 2.5 };
    return { at: mid(feet[other(prev.side)], feet[prev.side], clamp((clock - prev.land) / (next.lift - prev.land))), wide: 1 };
  }

  // One tick of the body. The same rule works out where it will be when a foot
  // lands, so a step knows what it has to catch.
  function advance(s) {
    const wish = pace(s);
    // The clock of the walk speeds up and slows down as fast as a body can.
    const sharp = holding(s.t) ? 90 : s.t < s.calm ? 26 : s.sharp, jerk = sharp * sharp * (wish - s.rate) - 2 * sharp * s.turning;
    s.turning += dt * jerk; s.rate = Math.max(0, s.rate + dt * s.turning);
    const { speed, push, yaw } = nominal(s.clock), { at, wide } = support(s), { ahead, left } = axes(yaw), a = [0, 0];
    const short = XZ.map(i => s.e[i] + (s.v[i] + Math.max(0, s.rate - 1) * speed[i]) / w - s.home[i]), firm = s.t < s.blind ? 0 : 1 + ANKLE.firm;
    const goal = XZ.map(i => s.home[i] + firm * short[i] - at[i]), f = dot(goal, ahead), l = dot(goal, left), more = 1 + .8 * wide;
    const under = [clamp(f, -ANKLE.back * more, ANKLE.ahead * more), clamp(l, -ANKLE.across * more, ANKLE.across * more)];
    const lacks = s.t < s.blind ? [0, 0] : [f - under[0], l - under[1]];
    for (const i of XZ) a[i] = w2 * (s.e[i] - at[i] - under[0] * ahead[i] - under[1] * left[i]) + push[i] * (1 - s.rate * s.rate) - speed[i] * s.turning;
    // The trunk bends the way the body falls and holds the hips back.
    const bend = [dot(s.turn, ahead), dot(s.turn, left)], rate = [dot(s.spin, ahead), dot(s.spin, left)];
    const hips = [0, 1].map(j => {
      const most = j ? TRUNK.side : bend[0] < 0 ? TRUNK.back * s.lean : TRUNK.ahead, want = -w2 * soft(lacks[j]);
      const swing = TRUNK.pull * Math.tanh(want / TRUNK.pull / 2) * (want * -bend[j] > 0 ? 1 - smooth(Math.abs(bend[j]) / most) : 1);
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
      s.v[i] += dt * (a[i] + pull); s.e[i] += dt * s.v[i];
    }
    // Faster steps are shorter ones: the body does not run after them.
    if (s.rate > 1) s.home = s.home.map((x, i) => x - dt * (s.rate - 1) * speed[i]);
    s.clock = Math.min(duration, s.clock + dt * s.rate); s.t += dt;
    return lacks;
  }
  const holding = t => holds.some(([a, b]) => t >= a && t < b);
  const pace = s => holding(s.t) ? .04 : s.t < s.blind ? 1 : (rates[s.k] ?? 1) * s.slow;

  // Where the foot of step k goes, and when: past the point that the body will
  // come over, as far as a leg and the other foot let it.
  function aim(k, s = now) {
    const step = steps[k], ghost = { ...s, e: [...s.e], v: [...s.v], turn: [...s.turn], spin: [...s.spin] };
    while (ghost.clock < step.land && ghost.t < s.t + 2) advance(ghost);
    const { ahead, left } = axes(step.yaw), sign = step.side === 'left' ? 1 : -1, stands = s.feet[other(step.side)];
    const brisk = Math.max(0, ghost.rate - 1), { speed } = nominal(ghost.clock), reach = XZ.map(i => ghost.e[i] + (ghost.v[i] + brisk * speed[i]) / w), local = v => [dot(v, ahead), dot(v, left)];
    const [far, side] = local(reach), give = (x, by) => Math.sign(x) * Math.max(0, Math.abs(x) - Math.max(by, .2 * Math.abs(x)));
    const home = [give(far, BACK.along), give(side, BACK.across)], next = steps[k + 1], beat = next ? (next.land - step.land) / (rates[k + 1] ?? 1) : .5, gain = 1 / (1 - Math.exp(-w * beat));
    const world = v => XZ.map(i => v[0] * ahead[i] + v[1] * left[i]), base = local([step.to.x - step.support.x - stands[0], step.to.z - step.support.z - stands[1]]), normal = local([step.to.x - step.support.x, step.to.z - step.support.z]);
    // Within what the legs allow, between the two shoes in the frame of the step.
    const legal = wish => {
      let along = base[0] + wish[0], across = sign * (base[1] + wish[1]);
      // One foot only crosses well ahead of the other.
      along = Math.max(along, STEP.clear * smooth((STEP.beside - across) / .12));
      const over = Math.hypot(along, across);
      if (over > long) { along *= long / over; across *= long / over; }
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
    // The foot behind breaks its swing off when the other one slides, and comes down early.
    if (slips.some(s => s.k === k)) put[0] -= SLIP.short;
    return { to: world(put), aside: sign * (put[1] + base[1]), legal: to => world(legal(local(to))), at: ghost.t, home: world(home), along: (put[0] + base[0]) / Math.max(.2, normal[0]) };
  }
  function send(k, given) {
    const step = steps[k], foot = now.feet[step.side], goal = given ?? aim(k), left = goal.at - now.t, from = air ?? { p: [...foot], v: [0, 0], a: [0, 0] };
    if (left < STEP.left) return;
    // No faster than a leg swings.
    const way = XZ.map(i => goal.to[i] - from.p[i]), far = Math.hypot(...way), most = STEP.quick * left, part = given ? 1 : Math.min(1, most / (far || 1));
    let to = XZ.map(i => from.p[i] + part * way[i]);
    if (frightened) {
      // The way of the walk itself counts too.
      const at = walk.foot(step.side, now.clock), { ahead } = axes(step.yaw), all = (step.to.x - at.x + to[0] - from.p[0]) * ahead[0] + (step.to.z - at.z + to[1] - from.p[1]) * ahead[1], over = Math.max(0, all - STEP.fast * left);
      to = to.map((x, i) => x - over * ahead[i]);
      // What is short of the way must not end up on the other shoe.
      if (part < 1 && goal.legal) to = goal.legal(to);
    }
    air = { k, side: step.side, from: now.t, at: goal.at, start: from, to, home: goal.home, p: from.p, v: from.v, a: from.a };
    if (far > .04 && !hops.some(h => h.k === k)) hops.push({ k, side: step.side, from: now.clock, till: step.land, size: Math.min(.05, .12 * far) });
    flat[k] = clamp((goal.along - .15) / .6);
    // A foot that has the other one close ahead of it needs no push off its toes.
    if (frightened && k + 1 < rolls.length) rolls[k + 1] = mix(.25, 1, smooth(goal.along / .7));
    // Legs that cross take longer over it, and over the step that uncrosses them.
    if (frightened && goal.aside < STEP.beside) { const slow = mix(1, uncross, clamp((STEP.beside - goal.aside) / .2)); paces[k] ??= [rates[k], rates[k + 1]]; rates[k] = paces[k][0] * mix(1, slow, .5); if (k + 1 < rates.length) rates[k + 1] = paces[k][1] * slow; }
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
      set(force.z < -Math.abs(force.x) ? 'back' : 'push', now.k);
      // What pushes from the side keeps the arm there down.
      startle = { t: now.t, kind, held: kind === 'side' && { side: force.x > 0 ? 'right' : 'left', till: now.t + seconds }, lead: step && now.clock >= step.lift ? other(step.side) : step?.side };
      fall = [dot(unit(world), ahead), dot(unit(world), left)];
      return true;
    }
    if (type === 'trip') {
      if (!flying) return false;
      const u = (now.clock - step.lift) / (step.land - step.lift), way = event.way ?? (u < over ? 'over' : 'down');
      holds.push([now.t, now.t + (way === 'over' ? TRIP.held : .04)]);
      spins.push({ from: now.t, till: now.t + .12, by: ahead.map(x => x * TRIP.spin * (way === 'over' ? 1 : TRIP.short)) });
      note(event, { t: now.t, side: step.side, way, kind: 'trip', clock: now.clock });
      set(way, now.k);
      now.blind = now.t + react;
      if (way === 'over') hops.push({ k: now.k, side: step.side, from: now.clock, till: step.land, size: TRIP.lift * leg });
      else { rates[now.k] = clamp((step.land - now.clock) / TRIP.down, 1, 2.6); if (steps[now.k + 1]) hops.push({ k: now.k + 1, side: other(step.side), from: steps[now.k + 1].lift, till: steps[now.k + 1].land, size: .09 * leg });
        // The foot that was caught has the longest way then, and folds up first.
        if (steps[now.k + 2]) hops.push({ k: now.k + 2, side: step.side, from: steps[now.k + 2].lift, till: steps[now.k + 2].land, size: TRIP.after * leg, early: .66 });
        flat[now.k] = 0; Object.assign(told.at(-1), { down: now.k, here: walk.foot(step.side, now.clock) }); send(now.k, shorten(told.at(-1), step)); }
      startle = { t: now.t, kind: 'trip', lead: other(step.side) };
      fall = [1, 0];
      return true;
    }
    // A slip begins as the next heel takes the weight.
    const before = steps[now.k - 1];
    if (!before || before.kind !== 'walk' || now.last === now.k - 1 || now.clock > before.land + .3 * (step ? step.lift - before.land : .1)) return false;
    slips.push({ side: before.side, from: now.t + .015, v: SLIP.speed, way: ahead, grip: event.friction, answer: now.t + SLIP.answer + .08 * (1 - balance), k: now.k });
    spins.push({ from: now.t + .04, till: now.t + .22, by: ahead.map(x => -x * SLIP.spin * (1 - event.friction / SLIP.needs)) });
    note(event, { t: now.t, side: before.side, way: null, kind: 'slip', clock: now.clock });
    now.blind = now.t + react + .03;
    now.last = now.k - 1;
    // The toes of a heel that runs away slap down.
    flat[now.k - 1] *= .2;
    set('slip', now.k - 1);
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
    wait = { t, k, side: next.side, lead, from: [...now.feet[next.side]], to: XZ.map(j => place[j] - xz(before.support)[j]), shut, until, home: [...now.home], ahead, left, stand,
      clock: u => u < until ? bridge([clock, rate, turning], [stop, 0, 0], runs, u) : bridge([stop, 0, 0], [next.land, WAIT.go, 0], goes, u - until),
      body: XZ.map(j => u => bridge([at[j], v[j], a[j]], [stand[j], 0, 0], comes, u)), goes, land: next.land, lift: next.lift,
      along: u => bridge([dot(stand, ahead), 0, 0], [dot(end, ahead), WAIT.go * dot(land.speed, ahead), WAIT.go ** 2 * dot(land.push, ahead)], goes, u - until) };
    told.push({ i: event.i, type: 'wait', t, side: lead, way: null, kind: 'wait', from: event.from, stands: [t + closed, t + closed + event.seconds] });
    return true;
  }
  // One tick of somebody who comes to a halt, stands and sets off again.
  function standBy() {
    const w = wait, u = now.t + dt - w.t, clock = w.clock(u), body = xz(walk.body(clock));
    now.rate = Math.max(0, (clock - now.clock) / dt); now.clock = clock; now.t += dt;
    let at = w.body.map(f => f(u));
    const go = clamp((u - w.until) / w.goes);
    if (go > 0) {
      // Ahead the body picks up speed from rest. To the side it goes over the foot
      // that stands, as in the walk.
      const aside = mix(dot(w.stand, w.left) - dot(xz(walk.body(w.clock(w.until))), w.left), dot(w.home, w.left), smooth(go));
      at = XZ.map(j => w.along(u) * w.ahead[j] + (dot(body, w.left) + aside) * w.left[j]);
    }
    now.e = XZ.map(j => at[j] - body[j]);
    const shuts = clamp((u - WAIT.off) / WAIT.close), swings = clamp((clock - w.lift) / (w.land - w.lift)), part = shuts < 1 ? ease(shuts) : 1;
    now.feet[w.side] = XZ.map(j => mix(mix(w.from[j], w.to[j], part), w.home[j], ease(swings)));
    // The heel behind comes up for the step beside the other foot, and there the sole lies flat.
    rolling[w.side] = go > 0 ? .35 * smooth(go / .4) : (1 + .5 * Math.sin(Math.PI * Math.min(1, 1.6 * shuts))) * (1 - smooth(shuts / .85));
    flatter[w.lead] = 1 - smooth(u / .22);
    now.still = smooth((u - .05) / (w.shut + .1)) * (1 - smooth((u - w.until) / (.8 * w.goes)));
    w.up = shuts < 1 ? WAIT.lift * Math.sin(Math.PI * shuts) ** 2 : 0;
    if (u < w.until + w.goes) return;
    Object.assign(now, { clock: w.land, rate: WAIT.go, turning: 0, e: [...w.home], v: [0, 0], home: [...w.home], k: w.k + 1, slow: 1, sharp: WAIT.calm, still: 0 });
    now.feet[w.side] = [...w.home]; wait = null;
  }
  const soft = x => Math.sign(x) * Math.max(0, Math.abs(x) - TRUNK.idle) ** 2 / (Math.abs(x) || 1);
  const note = ({ i, type }, more) => { frightened = true; now.calm = now.t + 1.1; now.wide = STEP.wide * HOW[more.kind].wide; now.lean = HOW[more.kind].lean; told.push({ i, type, ...more }); };
  // The foot behind one that slides comes down at its own pace, and the steps after it hurry.
  const set = (kind, k) => PACE[kind].forEach((rate, j) => { if (k + j < rates.length) rates[k + j] = rate * (1 + (hurry - 1) * (kind === 'slip' && j < 2 ? 0 : j < 3 ? 1 : .5)); });

  const most = (duration + 6 + events.reduce((sum, e) => sum + (e.type === 'wait' ? e.seconds + 3 : 0), 0)) * HZ * SUB;
  for (let n = 0; now.clock < duration && n < most; n++) {
    if (n % SUB === 0) record();
    while (!wait && queue.length && queue[0].at <= now.t && begin(queue[0])) queue.shift();
    if (wait) {
      standBy();
      alarm -= dt * alarm / .28; low += dt * (0 - low) / .12; nod += dt * (0 - nod) / .09;
      swing(arms, { t: now.t, alarm, fall, startle, key });
      if (queue[0]?.type === 'push' && wait && queue[0].at < now.t) throw RangeError(`The push at ${queue[0].at} s meets somebody who stands and waits: give it a time before or after the wait`);
      continue;
    }
    const step = steps[now.k];
    // The foot in the air.
    if (step && now.clock >= step.lift && (!air || air.k !== now.k)) { air = null; send(now.k); air ??= still(now, step, now.k); }
    if (air && now.blind > 0 && now.t >= now.blind && air.told !== now.blind) {
      const down = told.find(e => e.down === now.k);
      send(now.k, down && shorten(down, step)); air.told = now.blind;
    } else if (air && now.t > now.blind && now.t - air.from > .06 && air.at - now.t > .12 && !told.some(e => e.down === now.k)) { const { told: seen } = air; send(now.k); air.told = seen; }
    const lacks = advance(now);
    if (air) {
      Object.assign(air, curve(air, now.t));
      now.feet[air.side] = [...air.p];
      if (now.clock >= steps[air.k].land) {
        const { to, support, side } = steps[air.k], stands = now.feet[other(side)];
        now.feet[side] = [...air.p]; now.k = air.k + 1; now.home = now.k < steps.length ? air.home : mid(now.feet.left, now.feet.right, .5); air = null;
        if (told.length && now.t - told.at(-1).t > LEAP.after) leap = Math.max(leap, Math.hypot(to.x - support.x + now.feet[side][0] - stands[0], to.z - support.z + now.feet[side][1] - stands[1]) / leg);
      }
    }
    for (const s of slips) if (s.v > 0 && now.t >= s.from) {
      // Before the leg answers the heel runs away, then it is drawn back and stops.
      const pull = now.t < s.answer ? gravity * (SLIP.needs - s.grip) * smooth((now.t - s.from) / .06) : -gravity * s.grip - SLIP.pull * (.6 + .4 * balance);
      s.v = Math.max(0, s.v + dt * pull); s.stop = now.t;
      now.feet[s.side] = XZ.map(i => now.feet[s.side][i] + dt * s.v * s.way[i]);
      s.gone = (s.gone ?? 0) + dt * s.v;
    }
    // How badly the body is off, and which way it falls.
    const off = Math.hypot(...lacks), { yaw } = nominal(now.clock), { ahead, left } = axes(yaw), wish = Math.max(smooth(off / .28), startle ? .5 * bump(now.t - startle.t, .04, .3, .3) : 0);
    alarm += dt * (wish - alarm) / (wish > alarm ? .05 : .28);
    if (alarm > .45) lost = now.t - told.at(-1).t;
    if (off > .02) fall = fall.map((x, j) => x + dt * (lacks[j] / off - x) / .08);
    const how = HOW[startle?.kind ?? 'side'];
    low += dt * (alarm * how.dip - low) / .12; nod += dt * (alarm * how.nod - nod) / .09;
    for (const side of ['left', 'right']) rolling[side] += dt * ((rolls[now.k + (step?.side !== side)] ?? 1) - rolling[side]) / .05;
    for (const side of ['left', 'right']) flatter[side] += dt * ((flat[steps[now.k]?.side === side && air ? now.k : now.k - 1 - (steps[now.k - 1]?.side !== side)] ?? 1) - flatter[side]) / .03;
    worst = Math.max(worst, off);
    swing(arms, { t: now.t, alarm, fall, startle, key });
    if (off > 1.1 || Math.hypot(...now.v) > 3.2) throw RangeError(`This throws the person down, after ${now.t.toFixed(1)} s: ask less of the ${told.at(-1)?.type ?? 'walk'}`);
  }
  if (queue.length) throw RangeError(`Nothing left to ${queue[0].type} on at ${queue[0].at} s: this walk ends after ${now.t.toFixed(1)} s`);
  if (Math.hypot(...XZ.map(i => now.e[i] + now.v[i] / w - (now.feet.left[i] + now.feet.right[i]) / 2)) > .12) throw RangeError(`The walk ends before the person is steady again: let the ${told.at(-1).type} come earlier, or walk further`);
  record();
  return { out, events: told, slips, duration: now.t, worst, lost, leap, end: now.home };

  function still(s, step, k) { return { k, side: step.side, from: s.t, at: s.t + 1, start: { p: [...s.feet[step.side]], v: [0, 0], a: [0, 0] }, to: [...s.feet[step.side]], home: s.home, p: [...s.feet[step.side]], v: [0, 0], a: [0, 0] }; }
  // The foot that comes down before the thing it has caught on.
  function shorten(event, step) {
    const { ahead } = axes(step.yaw), { here } = event, goal = aim(now.k);
    return { ...goal, to: [here.x - step.to.x + now.feet[step.side][0] - .02 * ahead[0], here.z - step.to.z + now.feet[step.side][1] - .02 * ahead[1]], along: .15 };
  }
  function record() {
    out.clock.push(now.clock); out.ex.push(now.e[0]); out.ez.push(now.e[1]); out.turnX.push(now.turn[0]); out.turnZ.push(now.turn[1]); out.alarm.push(alarm); out.low.push(low); out.nod.push(nod); out.still.push(now.still);
    for (const side of ['left', 'right']) {
      const o = out[side], a = arms[side], up = hops.reduce((sum, h) => h.side === side && now.k === h.k && now.clock > h.from && now.clock < h.till ? sum + h.size * Math.sin(Math.PI * ((now.clock - h.from) / (h.till - h.from)) ** (h.early ?? 1)) ** 2 : sum, 0);
      const closes = wait?.side === side && wait.up > 0;
      o.x.push(now.feet[side][0]); o.z.push(now.feet[side][1]); o.up.push(closes ? wait.up : up); o.off.push(closes ? 1 : 0); o.knee.push(0); o.flat.push(flatter[side]); o.roll.push(rolling[side]);
      for (const key of ['out', 'ahead', 'bend']) o[key].push(a[key][0]);
      o.held.push(a.held);
    }
  }
}
const track = () => ({ x: [], z: [], up: [], knee: [], flat: [], roll: [], off: [], out: [], ahead: [], bend: [], held: [] });
const limb = () => ({ out: [0, 0], ahead: [0, 0], bend: [0, 0], held: 0 });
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
function goRound(out, { steps, foot }) {
  let rush = 0;
  for (const { side, lift, land, yaw } of steps) {
    const from = out.clock.findIndex(c => c > lift), till = out.clock.findIndex(c => c >= land), n = till - from - 2, own = out[side], stands = out[other(side)];
    if (from < 0 || n < 6 || !XZ.some(i => { const key = 'xz'[i]; return Math.abs(own[key][till] - stands[key][till]) + Math.abs(own[key][from] - stands[key][from]) > .01; })) continue;
    const sign = side === 'left' ? 1 : -1, ahead = [-Math.sin(yaw), Math.cos(yaw)], left = [Math.cos(yaw), Math.sin(yaw)], way = [];
    for (let i = -2; i < n + 2; i++) {
      const j = from + 1 + i, a = foot(side, out.clock[j]), b = foot(other(side), out.clock[j]), x = a.x + own.x[j] - b.x - stands.x[j], z = a.z + own.z[j] - b.z - stands.z[j];
      way.push([sign * (x * left[0] + z * left[1]), x * ahead[0] + z * ahead[1], Math.cos(a.pitch)]);
    }
    const by = round(way);
    if (by) for (let i = 0; i < n; i++) for (const [a, key] of [[0, 'x'], [1, 'z']]) own[key][from + 1 + i] += sign * by[0][i] * left[a] + by[1][i] * ahead[a];
    // The foot comes up a little for it. The knee points out before the foot goes.
    if (by) for (let i = 0; i < n; i++) { const x = Math.max(0, by[0][i]); for (let k = -ROUND.early; k <= ROUND.early; k++) { const j = from + 1 + i + k - ROUND.lead; if (j < 0 || j >= own.knee.length) continue; const turn = ROUND.knee * x * (1 - Math.abs(k) / (ROUND.early + 1)) / (ROUND.early + 1); own.knee[j] += turn; stands.knee[j] += ROUND.both * turn; } own.up[from + 1 + i] += ROUND.lift * x; }
    const at = (i, a) => way[i][a] + (by && i > 1 && i < n + 2 ? by[a][i - 2] : 0);
    for (let i = 3; i < way.length; i++) rush = Math.max(rush, HZ / 3 * Math.hypot(at(i, 0) - at(i - 3, 0), at(i, 1) - at(i - 3, 1)));
  }
  return rush;
}

// How far a way [across, along] past a shoe has to move at each moment to keep
// clear of it, with as little haste as possible. A shoe goes from
// `heel` behind the ankle to `toe` ahead of it, less when it is tipped up.
const ROUND = { heel: .06, toe: .2, clear: .13, stiff: .03, tether: .002, knee: 6, both: .5, early: 14, lead: 12, lift: .25, tries: 14 };
function round(way) {
  const n = way.length - 4, by = [new Float64Array(n), new Float64Array(n)], hold = [new Map(), new Map()], { heel, toe, clear } = ROUND;
  for (let k = 0; k < ROUND.tries; k++) {
    let short = 0;
    for (let i = 0; i < n; i++) {
      const x = way[i + 2][0] + by[0][i], z = way[i + 2][1] + by[1][i], ahead = Math.sign(z) || 1, level = way[i + 2][2], shoe = z > 0 ? toe + heel * level : heel + toe * mix(.35, 1, level), past = Math.abs(z) - shoe, far = Math.hypot(x, past);
      const need = past <= 0 ? [clear, null] : x <= 0 ? clear - x < clear - past ? [clear, null] : [null, ahead * (shoe + clear)] : [x * clear / far, ahead * (shoe + past * clear / far)];
      if (past <= 0 ? x >= clear : past >= clear || x > 0 && far >= clear) continue;
      short = Math.max(short, Math.hypot((need[0] ?? x) - x, (need[1] ?? z) - z));
      for (const a of XZ) if (need[a] === null) hold[a].delete(i); else hold[a].set(i, need[a] - way[i + 2][a]);
    }
    if (short < .004) return k ? by : null;
    for (const a of XZ) by[a] = bend(way.map(p => p[a]), hold[a]);
  }
  return by;
}
// What to add to `way`, but for the two values at each end, so that it comes near
// the `points` with the least bending of the whole.
function bend(way, points) {
  const n = way.length - 4, m = Array.from({ length: n }, () => new Float64Array(n + 1)), last = i => Math.min(n - 1, i + 2);
  for (let i = -1; i <= n; i++) {
    const w = i + 2, bent = way[w - 1] - 2 * way[w] + way[w + 1], row = [[i - 1, 1], [i, -2], [i + 1, 1]].filter(([j]) => j >= 0 && j < n);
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

// What people do differently after each fright: how far they go down, how much
// further the feet land from each other, how far the trunk may bend back and how
// far the head bows, in radians. The arms, in radians away from how they hang:
// `out` to the side, `ahead` for the leading arm and the other one, `bend` of the
// elbow, and how wide they circle. A trip makes both hands reach for the floor
// ahead, a push on the chest brings them up in front of it, one in the back
// leaves them behind for a moment, and a slip throws one ahead and one out
// at once, by `fling`, before the balance is lost, and `quick`er.
const HOW = {
  trip: { dip: 1, wide: 1, lean: 1, nod: .4, out: [.4, .6], ahead: [.9, .85], bend: [.6, .8], circle: .5 },
  slip: { dip: 1.1, wide: 1.2, lean: .8, nod: .3, out: [.7, .95], ahead: [.6, -.15], bend: [1.15, .95], circle: .7, fling: .8, quick: 1.4 },
  front: { dip: 1.7, wide: 1.5, lean: .7, nod: .6, out: [.3, .4], ahead: [.85, .7], bend: [1.6, 1.5], circle: .35 },
  rear: { dip: 1, wide: 1, lean: 1, nod: .15, out: [.75, .85], ahead: [.4, -.1], bend: [.8, .7], circle: 1.7, behind: .3 },
  side: { dip: 1, wide: 0, lean: 1, nod: .26, out: [.95, .95], ahead: [0, 0], bend: [.8, .8], circle: 1 },
};
// The arm away from the fall goes up by `most` more and the one on its side by as
// much less. The arm that a push holds down is pressed to the ribs by `press`.
const ARM = { most: .4, press: .16, circle: [.42, .28], beat: 1.45, rate: 2 * Math.PI * 1.75, damping: .74, start: .07, stay: .45, back: .5, calm: .8 };
function swing(arms, { t, alarm, fall: [along, across], startle, key }) {
  if (!startle) return;
  const how = HOW[startle.kind], since = t - startle.t;
  for (const [side, k, slot] of [['left', 1, 0], ['right', -1, 1]]) {
    const own = j => draw(key, 10 * slot + j) - .5, big = 1 + .35 * own(1), first = startle.lead === side ? 0 : 1, held = startle.held?.side === side && startle.held.till - startle.t, late = held || first * (.05 + .05 * (own(2) + .5));
    const share = Math.max((how.fling ?? 0) * bump(since - late - ARM.start, .1, .14, .4), alarm * smooth((since - late) / .12)) * (1 - ARM.calm * smooth((since - ARM.stay) / ARM.back)), turn = 2 * Math.PI * (ARM.beat * since + .3 * own(3) + .35 * first), press = arms[side].held = held ? bump(since, .05, held - .05, .15) : 0;
    const goal = {
      out: share * (how.out[first] * big * (1 - ARM.most * k * across) + how.circle * ARM.circle[1] * Math.cos(turn)) - ARM.press * press,
      ahead: share * (how.ahead[first] * big + how.circle * ARM.circle[0] * Math.sin(turn)) - (how.behind ?? 0) * bump(since, .1, .06, .22),
      bend: share * how.bend[first] * (1 + .5 * own(4)),
    };
    for (const name in goal) {
      const x = arms[side][name];
      const rate = ARM.rate * (how.quick ?? 1);
      x[1] += (rate ** 2 * (goal[name] - x[0]) - 2 * ARM.damping * rate * x[1]) / (HZ * SUB);
      x[0] += x[1] / (HZ * SUB);
    }
  }
}
