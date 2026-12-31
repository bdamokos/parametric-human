// One continuous movement through some stances. Hips and trunk run on smooth
// curves through all of them. A foot, a knee or a hand that bears weight stays
// where it is, and between two places it travels through the air. The heights at
// which the clothed body touches the floor are measured along the way, once.
import { Quaternion } from 'three';
import { finish } from '../shared/pose-grid.mjs';
import { holdKnees } from './floor-stances.mjs';
import { V, mix } from './floor-body.mjs';
import { X, Z, rotation } from './locomotion-rig.mjs';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = x => { const u = clamp(x); return u * u * u * (10 + u * (6 * u - 15)); };
const LEGS = ['near', 'far'], CLEAR = .03, POINT = .79, ASIDE = .21, GIVES = .1, SOFT = .93, FURTHEST = .15, UPWARDS = .5, bump = u => Math.sin(Math.PI * u) ** 2;

// A curve through values at given times that never overshoots them.
function curve(times, values) {
  const n = times.length, slope = Array(n - 1), rate = Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) slope[i] = (values[i + 1] - values[i]) / (times[i + 1] - times[i]);
  for (let i = 1; i < n - 1; i++) if (slope[i - 1] * slope[i] > 0) {
    const a = times[i] - times[i - 1], b = times[i + 1] - times[i];
    rate[i] = 3 * (a + b) / ((2 * b + a) / slope[i - 1] + (b + 2 * a) / slope[i]);
  }
  return t => {
    let i = 0;
    while (i < n - 2 && t > times[i + 1]) i++;
    const h = times[i + 1] - times[i], u = clamp((t - times[i]) / h), v = 1 - u;
    return values[i] * v * v * (1 + 2 * u) + values[i + 1] * u * u * (3 - 2 * u) + h * u * v * (rate[i] * v - rate[i + 1] * u);
  };
}

// The side on which a knee stands out from the line between hip and ankle, as
// an angle from ahead of a leg that hangs down, which is up for one stretched
// out in front. A straight leg has none, and there the foot tells.
const DOWN = V(0, -1, 0), swing = new Quaternion();
function around(axis) {
  const x = V(0, 0, 1).applyQuaternion(swing.setFromUnitVectors(DOWN, axis));
  return [x, V().crossVectors(axis, x)];
}
function sideOf(hip, { knee, ankle, ahead }) {
  const axis = ankle.clone().sub(hip).normalize(), [x, y] = around(axis), out = knee.clone().sub(hip).projectOnPlane(axis), bent = clamp((out.length() - .02) / .08);
  out.addScaledVector(ahead.clone().projectOnPlane(axis), .3 * (1 - bent * bent * (3 - 2 * bent)));
  return Math.atan2(out.dot(y), out.dot(x));
}

// A foot in the air points no further down and tips no further out than an
// ankle lets it.
const most = (angle, limit, soft) => angle > limit ? limit + soft * Math.tanh((angle - limit) / soft) : angle;
function hung(foot, k, outside, { x, y, z }) {
  const shin = V(k * x, y, z), up = V(0, 1, 0).applyQuaternion(foot), toes = V(0, 0, 1).applyQuaternion(foot), bend = Math.atan2(shin.dot(toes), shin.dot(up));
  foot.multiply(rotation(X, most(-bend, POINT, .08) + bend));
  const out = outside * shin.normalize().dot(V(1, 0, 0).applyQuaternion(foot)), high = shin.dot(V(0, 1, 0).applyQuaternion(foot)), least = most(Math.asin(clamp(out, -1, 1)), ASIDE, GIVES);
  return Math.sin(least) < out - 1e-9 ? foot.multiply(rotation(Z, outside * (Math.asin(clamp(Math.sin(least) / Math.hypot(out, high), -1, 1)) - Math.atan2(out, high)))) : foot;
}

// Where an ankle lies on the floor beside its knee: the shin keeps its length as
// its ends rise and sink.
function shinOn(knee, ankle, length) {
  const flat = ankle.clone().sub(knee), run = Math.sqrt(Math.max(0, length * length - flat.y ** 2)) / Math.hypot(flat.x, flat.z);
  return V(knee.x + flat.x * run, ankle.y, knee.z + flat.z * run);
}

// `stops` are { at, trunk } in seconds. A track of a leg starts with a `first`
// place, then has `moves` as { to, start, end, lift, ahead, lands }. A leg whose
// knee or foot stays down through a move has `stays`. `sits` is a list of spans in
// which the seat bears weight. A `rough` movement is not measured on the floor.
export const createStanceMotion = (...given) => finish(measured(...given));
// The same in short steps.
export function* measured(body, { stops, near, far, sits = [], hands, duration, rough = false }) {
  const tracks = { near, far }, times = stops.map(s => s.at);
  const axes = Object.keys(stops[0].trunk), curves = Object.fromEntries(axes.map(axis => [axis, curve(times, stops.map(s => s.trunk[axis]))]));

  // Where a track is at a moment: between which places, and how far along.
  function on({ first, moves }, t) {
    let from = first;
    for (const move of moves) {
      if (t < move.start) break;
      if (t < move.end) {
        const time = (t - move.start) / (move.end - move.start);
        // A foot that `lands` comes up first, and is over its place before it comes down.
        return { from, to: move.to, move, u: ease(move.lands ? (time - .04) / .84 : time), over: move.lands ? .016 * ease(3 * time) * ease((1 - time) / .2) : 0, air: ease(2 * Math.min(time, 1 - time)) };
      }
      from = move.to;
    }
    return { from, to: from, u: 0 };
  }
  const seated = t => sits.some(([a, b]) => t >= a && t <= b);

  function stanceAt(t, fix) {
    const place = Object.fromEntries(axes.map(axis => [axis, curves[axis](t)])), pins = [], legs = {};
    place.y += fix.seat;
    const hips = body.hipsOf(place);
    for (const leg of LEGS) {
      const { from, to, move, u, over = 0, air } = on(tracks[leg], t), { a, b } = body.legs[leg], raise = fix[leg];
      const own = legs[leg] = { from, to, move, u, air, rolls: from.on && to.on && Math.hypot(from.on.x - to.on.x, from.on.z - to.on.z) < 1e-4 };
      if (own.rolls) {
        // The ball of the foot stays while the heel comes up or goes down.
        const { ankle, foot, toe } = body.sole(leg, { ...from.on, lift: mix(from.on.lift, to.on.lift, u) });
        Object.assign(own, { ankle, foot, toe });
      } else {
        const lift = move && !move.stays ? (move.lift ?? .08) * bump(u) + over : 0;
        own.ankle = from.ankle.clone().lerp(to.ankle, u);
        // A sole comes off the floor and meets it at the floor.
        own.ankle.y += lift + raise.ankle * (from.on ? ease(40 * u) : 1) * (to.on ? ease(40 - 40 * u) : 1);
        own.ankle.z += (move?.ahead ?? 0) * Math.sin(Math.PI * u);
        own.foot = from.foot.clone().slerp(to.foot, u);
        own.toe = mix(from.toe, to.toe, u);
      }
      const down = (from.down ? 1 - u : 0) + (to.down ? u : 0), stays = !move || move.stays;
      const knee = from.knee.clone().lerp(to.knee, u);
      if (from.down && to.down && stays) {
        knee.y += raise.knee;
        own.ankle.copy(shinOn(knee, own.ankle, b));
        pins.push({ leg, to: knee, length: a });
        own.knee = knee;
      } else {
        // Where the knee leaves the floor and meets it, at the height measured there, and the foot with it.
        own.ends = [from, to].map((end, i) => {
          if (!end.down) return end;
          const knee = end.knee.clone().setY(end.knee.y + raise.knee), lain = end.ankle.clone().setY(end.ankle.y + (end.on ? 0 : raise.ankle)), ankle = shinOn(knee, lain, b);
          own.ankle.addScaledVector(lain.sub(ankle), i ? -u : u - 1);
          return { ...end, knee, ankle };
        });
        const last = own.ends[u < .5 ? 0 : 1].knee, far = hips[leg].distanceTo(last), grip = clamp(1 - 2 * u) * (from.down ? 1 : 0) + clamp(2 * u - 1) * (to.down ? 1 : 0);
        if (down && grip) pins.push({ leg, to: last, length: mix(far, a, ease(grip)), slack: .3 * (1 - Math.sqrt(grip)) });
        // A straight leg holds the hips back, less and less once its foot is in the air.
        const long = .9985 * (a + b);
        pins.push({ leg, to: own.ankle, length: mix(long, Math.max(long, hips[leg].distanceTo(own.ankle)), stays || own.rolls ? 0 : air), most: true });
        own.free = true;
      }
    }
    const trunk = holdKnees(body, place, pins), at = body.hipsOf(trunk), stance = { trunk };
    for (const leg of LEGS) {
      const { ends, u, air, rolls, ankle, foot, toe, knee, free } = legs[leg], hip = at[leg], { a, b } = body.legs[leg];
      stance[leg] = { ankle, foot, toe, knee };
      if (!free) continue;
      // A foot in the air comes along when the hips take it out of reach.
      const far = ankle.clone().sub(hip), most = .9985 * (a + b), length = far.length(), over = length / most - SOFT;
      if (length > most) far.setLength(most);
      // Its knee does not lock, so it bends again without a snap.
      if (over > 0 && air && !rolls) far.setLength(most * mix(Math.min(1, SOFT + over), SOFT + (1 - SOFT) * (1 - Math.exp(-over / (1 - SOFT))), air));
      ankle.copy(hip).add(far);
      const axis = ankle.clone().sub(hip).normalize(), [x, y] = around(axis), [start, end] = ends.map(own => {
        const angle = sideOf(own.down ? hip : own.hip, own);
        return own.on ? angle + body.overSole(body.legs[leg], hip, ankle, x.clone().multiplyScalar(Math.cos(angle)).addScaledVector(y, Math.sin(angle)), own.on.turn) : angle;
      }), angle = mix(start, end, u); // Always by way of up and ahead.
      stance[leg].knee = body.kneeOf(body.legs[leg], hip, ankle, x.multiplyScalar(Math.cos(angle)).addScaledVector(y, Math.sin(angle)));
      if (!rolls) stance[leg].foot = hung(foot, body.k, body.names[leg] === 'left' ? 1 : -1, stance[leg].knee.clone().sub(ankle));
    }
    return { stance, legs };
  }

  // The trunk is on its way up before the seat lets go of the floor. The hips
  // leave from rest and have caught up with it well before the next stop.
  const [end] = sits.map(([, end]) => end).filter(end => end < duration);
  let held = 0;
  function trails(t) {
    if (!(t > end)) return 0;
    const over = times.find(time => time > end + .1) ?? duration;
    return (1 - ease((t - end) / (.6 * (over - end)))) * (curves.y(end) + held - curves.y(t));
  }

  // Heights measured at even steps, and as the seat lets go. What bears weight
  // touches, and nothing else goes below the floor.
  const count = Math.max(2, Math.ceil(24 * duration)), at = Array.from({ length: count + 1 }, (_, n) => n / count * duration);
  if (end) at.splice(at.findIndex(t => t > end - .01), at.some(t => Math.abs(t - end) < .01) ? 1 : 0, end);
  const fixes = [];
  for (const t of at) {
    const fix = structuredClone(fixes.at(-1) ?? { seat: 0, near: { knee: 0, ankle: 0 }, far: { knee: 0, ankle: 0 } }), least = trails(t);
    if (t > end) fix.seat = least;
    for (let pass = 0; pass < (rough ? 0 : 5); pass++) {
      const { stance, legs } = stanceAt(t, fix);
      body.pose(stance);
      let worst = 0;
      const set = (part, key, gap, bears, least = 0, room = .002) => {
        if (!Number.isFinite(gap)) return;
        const before = part[key];
        part[key] = bears ? before - gap : Math.max(least, before - gap + room);
        worst = Math.max(worst, Math.abs(part[key] - before));
      };
      set(fix, 'seat', body.low('seat'), seated(t), least, .002 * ease(4 * (t - (end ?? -1))));
      for (const leg of LEGS) {
        const own = legs[leg], stays = !own.move || own.move.stays, low = body.low('leg', leg, { at: stance[leg].knee, within: .24 });
        if (own.rolls) continue;
        const foot = body.low('foot', leg);
        if (own.knee) set(fix[leg], 'knee', low, true);
        set(fix[leg], 'ankle', own.knee ? foot : Math.min(foot - (stays ? 0 : CLEAR * bump(own.u)), low + .002), stays && !(own.from.on || own.to.on));
      }
      if (worst < 1e-4) break;
    }
    if (t === end) held = fix.seat;
    fixes.push(fix);
    if (!rough) yield;
  }
  const course = (part, from = 0) => curve(at.slice(from), fixes.slice(from).map(part));
  const lets = at.indexOf(end), seat = course(({ seat }) => seat), after = lets > 0 && course(({ seat }, n) => seat - (n ? trails(at[lets + n]) : held), lets);
  const parts = LEGS.map(leg => [leg, course(fix => fix[leg].knee), course(fix => fix[leg].ankle)]);
  const fixAt = t => ({ seat: t > end ? trails(t) + after(t) : seat(t), ...Object.fromEntries(parts.map(([leg, knee, ankle]) => [leg, { knee: knee(t), ankle: ankle(t) }])) });

  // A hand surely reaches the floor in the stance in which it was put there, at
  // the time `sure`. It comes down no sooner before and lets go no later after
  // than the arm is long enough and the wrist bends far enough. In short steps.
  function* settle(solver, { wayOut, bed } = {}) {
    if (bed) yield* lieOn(solver, bed);
    const step = 1 / 60;
    for (const hand of LEGS) {
      const { first, moves } = hands[hand];
      const holdsAt = (hold, t) => { pose(t); return solver.holds(hand, hold); };
      for (const [i, move] of [{ to: first, end: 0, sure: 0 }, ...moves].entries()) {
        yield;
        if (!move.to.rests) continue;
        const next = moves[i];
        let t = move.sure;
        if (i) {
          while (t > move.end && holdsAt(move.to, t - step)) t -= step;
          move.end = Math.max(move.end, t);
        }
        if (!next) continue;
        t = move.sure;
        while (t < next.start && holdsAt(move.to, t + step)) t += step;
        next.start = Math.min(next.start, t);
      }
    }
    yield* clear(solver);
    if (wayOut) { yield* avoid(solver, wayOut); yield* clear(solver); }
  }
  // A hand that rests on the floor may have cloth over and under it.
  function* lieOn(solver, bed) {
    for (const hand of LEGS) {
      const { first, moves } = hands[hand], done = new Set();
      let last = null;
      for (const { to: hold, sure = duration, roll } of [{ to: first, sure: 0 }, ...moves]) {
        if (hold.rests && !done.has(hold)) {
          done.add(hold);
          yield;
          // A hand that only rolls on stays where its fingertips are.
          if (roll && last) solver.tip(hand, last, hold);
          else {
            pose(sure);
            solver.go(hand, hold, hold, 1);
            solver.shift(hand, hold, bed(sure / duration)(solver.skinOf(hand)));
          }
        }
        last = hold.rests ? hold : null;
      }
    }
  }
  // How far a hand has to come up on its way to keep clear of the floor.
  function* clear(solver) {
    for (const hand of LEGS) for (const move of hands[hand].moves) {
      const span = move.end - move.start, count = Math.max(4, Math.ceil(30 * span)), need = Array(count + 1).fill(0);
      for (let n = 1; n < count; n++) {
        const t = move.start + n / count * span;
        if (t > duration) break;
        yield;
        pose(t);
        const { from, to, u } = on(hands[hand], t);
        for (let pass = 0; pass < 9; pass++) {
          if (move.roll) {
            solver.roll(hand, from, to, u, need[n]);
            const low = solver.low(hand);
            if (Math.abs(low) < 1e-5) break;
            need[n] -= low;
            continue;
          }
          solver.go(hand, from, to, u, (move.lift ?? .05) * bump(u) + need[n], move.free, move.off?.(t));
          const short = CLEAR * bump(u) - solver.low(hand);
          if (!(short > 1e-4)) break;
          need[n] += 1.4 * short;
        }
      }
      if (!need.some(Boolean)) continue;
      if (move.roll) { move.raise = curve(need.map((_, n) => n / count), need); continue; }
      // An even course over the highest of its neighbours.
      const near = (list, n, wide) => Array.from({ length: 2 * wide + 1 }, (_, i) => list[clamp(n + i - wide, 0, count)]), mean = wide => (_, n, list) => near(list, n, wide).reduce((a, b) => a + b) / (2 * wide + 1);
      const high = need.map((_, n) => Math.max(...near(need, n, 4))).map(mean(2)).map(mean(2));
      move.raise = curve(high.map((_, n) => n / count), high.map((v, n) => n && n < count ? Math.max(need[n], v * ease(Math.min(n, count - n) / 5)) : 0));
    }
  }
  // How far a hand has to go aside on its way to keep out of the cloth, always in
  // one direction. One that comes to lie on the thigh may press the cloth down there.
  function* avoid(solver, wayOut) {
    for (const hand of LEGS) for (const move of hands[hand].moves) {
      if (move.roll) continue;
      // From one place on a thigh to the next a hand goes with the leg.
      if (on(hands[hand], move.start + 1e-6).from.thigh && move.to.thigh) continue;
      const span = Math.min(move.end, duration) - move.start, count = Math.max(4, Math.ceil(30 * span)), need = Array(count + 1).fill(0), way = V();
      const each = function* (visit) {
        for (let n = 1; n < count; n++) {
          const t = move.start + n / count * span;
          yield;
          pose(t);
          const out = wayOut(t / duration), { from, to, u } = on(hands[hand], t), lands = Math.min(from.thigh ? ease(5 * u) : 1, to.thigh ? ease(5 - 5 * u) : 1);
          if (lands) visit(n, lands, out, by => { solver.go(hand, from, to, u, (move.lift ?? .05) * bump(u) + raised(move, t), move.free, by); return out(solver.skinOf(hand), body.names[hand], way); });
        }
      };
      const ways = V(), own = V();
      yield* each((n, lands, cloth, out) => { ways.addScaledVector(out(null), lands); own.addScaledVector(cloth.own(body.names[hand]), lands); });
      if (!(ways.length() > 0)) continue;
      // The short way, but never down or across the body: a fold may face either way.
      way.copy(ways).setY(Math.abs(ways.y)).normalize();
      if (way.dot(own.normalize()) < 0) way.copy(own).setY(UPWARDS).normalize();
      yield* each((n, lands, cloth, out) => {
        for (let pass = 0; pass < 8 && need[n] < FURTHEST; pass++) {
          const far = out(way.clone().multiplyScalar(need[n])).length();
          if (far < .001) break;
          need[n] = Math.min(FURTHEST, need[n] + far * lands);
        }
      });
      // An even course as far out as the furthest of its neighbours.
      const wide = Math.min(6, count >> 2), near = (list, n, wide) => Array.from({ length: 2 * wide + 1 }, (_, i) => list[clamp(n + i - wide, 0, count)]), mean = wide => (_, n, list) => near(list, n, wide).reduce((a, b) => a + b) / (2 * wide + 1);
      const high = need.map((_, n) => Math.max(...near(need, n, wide))).map(mean(wide >> 1)).map(mean(wide - (wide >> 1))).map((v, n) => v * ease(Math.min(n, count - n) / Math.max(1, wide)));
      const course = curve(high.map((_, n) => n / count), high);
      move.off = t => way.clone().multiplyScalar(course(clamp((t - move.start) / span)));
    }
  }
  const raised = ({ raise, start, end }, t) => raise ? raise(clamp((t - start) / (end - start))) : 0;
  // Legs and trunk at a moment.
  function pose(t) {
    const { stance, legs } = stanceAt(t, fixAt(t));
    return { ...body.pose(stance), stance, legs };
  }
  // Both hands at a moment, over the clothes as they lie.
  function reach(solver, t) {
    return Object.fromEntries(LEGS.map(hand => {
      const { from, to, move, u } = on(hands[hand], t);
      if (move?.roll) return [hand, { ...solver.roll(hand, from, to, u, raised(move, t)), on: 'floor' }];
      return [hand, { ...solver.go(hand, from, to, u, move ? (move.lift ?? .05) * bump(u) + raised(move, t) : 0, move?.free, move?.off?.(t)), on: move ? null : from.rests ? 'floor' : from.thigh ? 'thigh' : null }];
    }));
  }
  return { duration, pose, reach, settle, lieOn, seated };
}
