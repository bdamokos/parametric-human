// Where the next feet must land so that a body which falls comes to rest, or that
// nothing can save it. No Three.js. Metres and seconds on the floor, [ahead, left].
//
// The body is a pendulum of constant height. Its capture point, the place over which
// it would come to rest, runs away from the pressure under the feet (Hof 2008, Pratt
// and others 2006). Somebody is in balance once a foot can get there. Otherwise a step
// shortens the way for the next one, and so on: capturability (Koolen and others 2012).
// Wide and crossed steps, quick small ones, a hand on the wall and a fall all come out
// of the same search. Method and sources: docs/recovery.md.
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = x => { const u = clamp(x); return u * u * (3 - 2 * u); };
const mix = (a, b, t) => a + (b - a) * t;

// What legs can do at the edge of a fall, as young adults did when they were let go from the
// greatest lean that one step could save (Telonio and others 2005). `apart`, how far one ankle gets from the other
// for each metre of leg. `speed`, that of the foot from lift-off to
// landing, on a mean, against the body, which itself moved at 0.6 to 0.9 m/s then. `least`, seconds in the
// air. `both`, seconds with both feet on the floor before the next one can go. A foot in the air can
// come down `drop` seconds after the leg answers. A leg that carries the weight takes `unload` seconds more. No
// foot lands further than `hips` from under the hips, for each metre of leg: they are down to two thirds of it then.
export const LEGS = { apart: { ahead: 1.2, back: .85, side: 1.04 }, speed: { ahead: 3.4, other: 3.2 }, least: .17, both: .035, drop: .07, unload: .07, hips: { ahead: .7, back: .52, side: .66 } };
// Side by side the ankles keep `beside`. One goes past the other by up to `cross`, when it lands `front`
// ahead of it or `behind` it, so that the shoes and the shins have room.
export const CROSS = { beside: .1, cross: .3, front: .46, behind: .46 };
// Seconds in which the weight can go from one foot to the other.
const LOAD = .07;
// How far the pressure gets from under the ankle, and how firmly it is put beyond the capture point.
const SOLE = { ahead: .07, back: .05, across: .022, firm: .9, both: .8 };
// Metres ahead that a foot could go in the time in which it gets a metre up.
const CLIMB = 3;
// How far the capture point may be from under the foot that has landed when it is over.
export const CALM = { ahead: .04, across: .02 };
// What a plan costs: each step, haste and delay, feet far from where the walk has them, legs that cross, a
// stride near the longest, a foot that races, each second on one foot that slides, what is left over, and each m/s that
// hands or a wall have to take.
const COST = { step: .1, haste: .5, slow: .9, far: .9, cross: .55, stretch: 9, race: .5, left: 3, slick: 1.2, leans: .12 };
// Share of the nominal time that a step may take, tried in turn, and how far beyond the capture point it lands.
const TIMES = [.42, .52, .64, .78, .9, 1, 1.15, 1.35], BEYOND = [.75, 1, 1.18, 1.4];
const LONGER = [.05, .1, .16];
const DEPTH = 6, BEAM = 40, TICK = .02;

// Furthest that one ankle gets from the other in a direction, for each metre of leg.
export function reachOf(along, across, { ahead, back, side } = LEGS.apart) {
  const far = Math.hypot(along, across) || 1;
  return 1 / Math.hypot(along / far / (along < 0 ? back : ahead), across / far / side);
}
const paceOf = (along, across) => { const far = Math.hypot(along, across) || 1; return mix(LEGS.speed.other, LEGS.speed.ahead, Math.max(0, along / far) ** 2); };

// A landing `along` and `across`, outwards from the foot that stands, as legs of this length allow it.
// Whoever would tread on the other foot goes past it in `front`, `behind` it, or comes down `beside` it.
export function legalStep(along, across, leg, way, normal = Infinity, cross = CROSS.cross) {
  const beside = Math.min(CROSS.beside, normal);
  if (across < beside) {
    if (way === 'beside') across = beside;
    else {
      const need = smooth((beside - across) / .1);
      across = Math.max(across, -cross);
      along = way === 'front' ? Math.max(along, CROSS.front * need) : Math.min(along, -CROSS.behind * need);
    }
  }
  const far = Math.hypot(along, across), most = leg * reachOf(along, across);
  if (far > most) {
    along *= most / far; across *= most / far;
    if (across < beside && Math.abs(along) < (way === 'front' ? CROSS.front : CROSS.behind) * smooth((beside - across) / .1)) return null;
  }
  return [along, across];
}

// What is short of the way must not end up on the other shoe.
const treads = ([along, across], normal) => across < Math.min(CROSS.beside, normal) - .01 && Math.abs(along) < CROSS.front * smooth((CROSS.beside - across) / .1) - .02;

// How much of the weight goes to the foot that has just landed, `since` so many seconds, when the other one leaves
// the floor in `until`: as much as brings the pressure closest to the `goal`.
export function shift(goal, from, to, since, until) {
  const way = [to[0] - from[0], to[1] - from[1]], far = way[0] ** 2 + way[1] ** 2, wish = far < 1e-6 ? 1 : ((goal[0] - from[0]) * way[0] + (goal[1] - from[1]) * way[1]) / far;
  return clamp(wish, clamp(1 - until / LOAD), clamp(since / LOAD));
}

// The way to a place from the line between two others.
export function outside(p, a, b) {
  const way = [b[0] - a[0], b[1] - a[1]], u = clamp(((p[0] - a[0]) * way[0] + (p[1] - a[1]) * way[1]) / (way[0] ** 2 + way[1] ** 2 || 1));
  return [0, 1].map(i => p[i] - a[i] - u * way[i]);
}

// The pressure under feet `from` the one place `to` the other pulls the capture point on for some seconds.
// `lead` is how much faster than the walk the steps go. `push(t)` speeds the body up.
function roll(node, seconds, { w, from, to, wide, since = 0, rate, run, push }) {
  let { t, held = 0 } = node, [d0, d1] = node.d, [c0, c1] = node.c;
  const n = Math.max(1, Math.round(seconds / TICK)), h = seconds / n, grow = Math.exp(w * h), ease = 1 - Math.exp(-w * h), more = 1 + SOLE.both * wide, on = 1 + SOLE.firm;
  for (let i = 0; i < n; i++) {
    const u = wide ? shift([to[0] + on * (d0 - to[0]), to[1] + on * (d1 - to[1])], from, to, since + (i + .5) * h, (n - i - .5) * h) : 1;
    const p0 = mix(from[0], to[0], u), p1 = mix(from[1], to[1], u), wish0 = on * (d0 - p0), wish1 = on * (d1 - p1);
    const sole0 = clamp(wish0, -SOLE.back * more, SOLE.ahead * more), sole1 = clamp(wish1, -SOLE.across * more, SOLE.across * more), a = push?.(t, [d0, d1], [c0, c1], [wish0 - sole0, wish1 - sole1]);
    const under0 = p0 + sole0, under1 = p1 + sole1, extra0 = (1 - rate) * run[0] + (a ? a[0] / w : 0), extra1 = (1 - rate) * run[1] + (a ? a[1] / w : 0);
    c0 += (d0 - c0) * ease - (rate - 1) * run[0] * h * .5; c1 += (d1 - c1) * ease - (rate - 1) * run[1] * h * .5;
    d0 = under0 + (d0 - under0) * grow + extra0 * (grow - 1) / w; d1 = under1 + (d1 - under1) * grow + extra1 * (grow - 1) / w;
    if (a?.[2]) held += a[2] * h;
    t += h;
  }
  return { d: [d0, d1], c: [c0, c1], t, held };
}

// `d`, the capture point, and `c`, the centre of the body, are how far they are from where the walk, or somebody
// who stands, has them, and so are the `feet`, { left, right }. `beats(k, side)` tells of the k-th step from now:
// { side, base, way, air, both, run, hips }, where the walk lands from the foot that stands, and from the `hips`, the way the foot still has
// to it, seconds in the air and with both feet down before, and the speed of the walk. A runner's foot has been in the air for
// `early` seconds more, and the body flies on by `leap` before it lands. `cross` is how far the foot may cross over, in place of the usual. `sides(k, last)` lists whose
// turn it is. `now` is what the leg in the air is doing: { flies, deaf, least, since, whole }, seconds until it answers and until it can
// land, since the other one has landed, and between two landings of the walk. `legal(k, side, to, at, old)` moves a
// landing that the floor doesn't allow, or gives null. With a third number it tells how far up the foot has to go from `old`. `push(t, d, c, lacks)` is what pushes the body from outside, in m/s²,
// with a third number for how much of it comes from hands and walls, and `lacks` is how much further the pressure
// would have to be than the shoes reach.
// `soon(t, d, c)` is the push that the feet have to stand up to once a foot has landed.
// For somebody who stands with the feet `wide` apart, all places are on the floor itself, a beat has no `base` or
// `way`, and the balance is back once the body comes to rest between the feet.
//
// Gives { steps: [{ side, both, air, to, way }], falls, left, cost }: the best way to stop the fall.
export function capture({ w, leg, d, c = d, feet, beats, sides, now = {}, legal, push, soon, wide: apart = 0, times = TIMES, depth = DEPTH, beam = BEAM, room = CALM }) {
  let live = [{ d, c, t: 0, feet, cost: 0, steps: [], last: null }], best = null, nearest = null;
  for (let k = 0; k < depth && live.length; k++) {
    const next = [];
    for (const node of live) for (const side of sides(k, node.last, node)) {
      const beat = beats(k, side, node), sign = side === 'left' ? 1 : -1, stands = side === 'left' ? 'right' : 'left', flying = k === 0 && now.flies;
      if (!beat) continue;
      const seen = new Set(), { early = 0, leap = [0, 0] } = beat, usual = beat.air + beat.both, normal = apart || sign * beat.base[1];
      // A foot that is about to land can stay in the air for a moment to go further.
      for (const share of flying && !early && !leap[0] ? [...times, ...LONGER.map(more => 1 + more / beat.air)] : times) {
        const both = flying ? 0 : Math.max(Math.min(beat.both, LEGS.both), beat.both * Math.min(1, share * share)) + (beat.loaded ? LEGS.unload : 0);
        const deaf = k ? 0 : now.deaf ?? 0, air = Math.max(flying ? Math.max(now.least ?? 0, Math.min(beat.air, deaf + LEGS.drop)) : Math.min(beat.air, LEGS.least), beat.air * share), key = Math.round(200 * (both + air));
        if (seen.has(key)) continue; seen.add(key);
        const whole = both + air, rate = beat.run[0] || beat.run[1] ? usual / whole : 1, old = node.feet[side], at = node.feet[stands];
        let then = both > .001 ? roll(node, both, { w, from: old, to: at, wide: 1, since: k ? 0 : now.since, rate, run: beat.run, push }) : node;
        const lifts = then.c;
        then = roll(then, air, { w, from: at, to: at, wide: 0, rate, run: beat.run, push });
        const more = soon?.(then.t, then.d, then.c), goal = more ? then.d.map((x, i) => x + more[i] / (w * w)) : then.d, tried = new Set();
        for (const beyond of BEYOND) {
          // From the foot that stands, as the legs see it.
          const want = [0, 1].map(i => beat.base[i] + beyond * (goal[i] - at[i])), across = sign * want[1];
          for (const way of across < Math.min(CROSS.beside, normal) ? ['front', 'behind', 'beside'] : ['beside']) {
            const put = legalStep(want[0] - leap[0], across - sign * leap[1], leg, way, normal, beat.cross);
            if (!put) continue;
            put[0] += leap[0]; put[1] += sign * leap[1];
            let to = [put[0] - beat.base[0] + at[0], sign * put[1] - beat.base[1] + at[1]];
            // No faster than a leg swings.
            const go = [0, 1].map(i => beat.way[i] + to[i] - old[i] - beat.run[i] * (beat.air + early) - then.c[i] + lifts[i]), far = Math.hypot(...go), swing = Math.max(.02, air + early - (flying ? .3 * deaf : 0)), most = paceOf(...go) * swing;
            let race = far / most;
            if (race > 1) {
              to = to.map((x, i) => x - (1 - 1 / race) * go[i]);
              if (treads([beat.base[0] + to[0] - at[0], sign * (beat.base[1] + to[1] - at[1])], normal)) continue;
              race = 1;
            }
            // Nor further from the hips than a leg gets.
            const under = beat.hips && [0, 1].map(i => beat.hips[i] + to[i] - then.c[i]), long = under ? Math.hypot(...under) / (leg * reachOf(...under, LEGS.hips)) : 0;
            if (long > 1) {
              to = to.map((x, i) => x - (1 - 1 / long) * under[i]);
              if (treads([beat.base[0] + to[0] - at[0], sign * (beat.base[1] + to[1] - at[1])], normal)) continue;
            }
            if (legal) {
              const found = legal(k, side, to, at, old);
              if (!found) continue;
              to = found.slice(0, 2);
              // A foothold further away, or higher, takes longer.
              const climb = found[2] ?? 0, all = Math.hypot(...go.map((_, i) => beat.way[i] + to[i] - old[i] - beat.run[i] * (beat.air + early) - then.c[i] + lifts[i]), CLIMB * climb) / most;
              if (all > 1.1) continue;
              race = Math.max(race, all);
            }
            const mark = Math.round(100 * to[0]) + ',' + Math.round(100 * to[1]);
            if (tried.has(mark)) continue; tried.add(mark);
            const left = apart ? outside(goal, at, to) : [0, 1].map(i => goal[i] - to[i]), off = Math.max(0, Math.hypot(Math.abs(left[0]) / room.ahead, Math.abs(left[1]) / room.across) - 1) * .04, step = [beat.base[0] + to[0] - at[0], beat.base[1] + to[1] - at[1]], reach = step.map((x, i) => x - leap[i]), wide = Math.hypot(...reach) / (leg * reachOf(...reach)), moved = Math.hypot(to[0] - at[0], to[1] - at[1] - sign * apart) / leg;
            const speed = k || !now.whole ? Math.log(whole / usual) : Math.log(Math.max(.1, now.since + whole) / now.whole), over = Math.max(0, Math.min(CROSS.beside, normal) - sign * step[1]);
            const cost = node.cost + COST.step + (speed < 0 ? COST.haste : COST.slow) * speed * speed + COST.far * moved * moved + COST.cross * over / CROSS.cross + COST.stretch * (Math.max(0, wide - .72) ** 2 + Math.max(0, Math.min(long, 1) - .74) ** 2) + (beat.slick ? COST.slick * whole : 0) + COST.race * Math.max(0, race - .6) ** 2 + COST.leans * ((then.held ?? 0) - (node.held ?? 0));
            const made = { d: then.d, c: then.c, t: then.t, held: then.held, feet: { ...node.feet, [side]: to }, cost, steps: [...node.steps, { side, both, air, to, way, at: then.t }], last: side, left: off };
            if (off <= 0) { if (!best || cost < best.cost) best = made; } else if (!best || cost < best.cost) next.push(made);
          }
        }
      }
    }
    for (const node of next) { node.rank = node.cost + COST.left * node.left; if (!nearest || node.left + .02 * node.steps.length < nearest.left + .02 * nearest.steps.length) nearest = node; }
    live = next.sort((a, b) => a.rank - b.rank).slice(0, beam);
  }
  const found = best ?? nearest;
  return found && { steps: found.steps, cost: found.cost, falls: !best, left: best ? 0 : found.left, time: found.t };
}
