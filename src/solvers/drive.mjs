// A drive in a power chair or on a scooter: the way, the speed, the wheels, and
// what the hands do to the joystick or the tiller to cause it. No Three.js, no
// figure. Metres, seconds, radians; positive yaw turns right.
// Method and sources: docs/driving.md.
import { readAid } from '../shared/aids.mjs';
import { readGround } from './ground.mjs';
import { DRIVER, MACHINE, planMotion } from './drive-motion.mjs';
import { along, findWay, sweepFits } from './drive-route.mjs';
import { table } from './rolling.mjs';

const degree = Math.PI / 180, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = x => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const SIDES = [['left', 1], ['right', -1]];
// Seconds that a hand takes to a control and back to its rest.
const REACH = { first: .5, take: .95, before: .3, after: .45, release: .95, rest: .4, apart: .12 };
// A pause this long is worth taking the hands off for.
const LONG = 4;
// Seconds of a finger on the way to a switch, on it, and between leaving a
// control and going there.
const PRESS = { go: .9, hold: .45, back: .85, first: .3 };
const pressTime = PRESS.first + PRESS.go + PRESS.hold + PRESS.back;
// Speeds in m/s up and down a ramp, and the slope that counts as one.
const RAMP = { up: .75, down: .55, slope: 2 * degree };

// What the vehicle can do: its wheelbase if a tiller steers it, its tightest
// turn and the limits of its motor.
export function readVehicle(given) {
  const aid = readAid(given, 'drive', 'seat', 'contacts'), { wheels: { fixed, steered }, drive, tiller, joystick } = aid;
  if (!tiller && !joystick) throw RangeError(`${aid.label} has no \`joystick\` and no \`tiller\`. Take an aid that has, or add one to the record`);
  const base = tiller ? steered.z - fixed.z : 0;
  const corners = [...aid.solid.flat().map(([x, , z]) => [x, z]), [aid.size[0] / 2, fixed.z], ...aid.contacts.feet ? [[aid.contacts.feet.left[0] + .06, aid.contacts.feet.left[2] + .14]] : []];
  return { aid, base, tightest: tiller ? base / Math.tan(tiller.turn * degree) : 0, sweep: Math.max(...corners.map(([x, z]) => Math.hypot(x, z - fixed.z))),
    machine: { up: Math.min(drive.acceleration, DRIVER.ease), down: Math.min(drive.braking, DRIVER.ease), base, omega: (drive.turning ?? 90) * degree, top: drive.speed } };
}

// Straights and bends through the points of a route. A corner is rounded to
// `radius`; a chair without the room for that turns on the spot.
function piecesThrough(points, { startYaw, finalYaw, radius, tightest, pivots }) {
  const legs = [], out = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]], length = Math.hypot(b.x - a.x, b.z - a.z), way = b.reverse ? -1 : 1;
    if (!(length > .03)) throw RangeError('Expected route points at least 3 cm apart');
    legs.push({ length, way, yaw: Math.atan2(way * (a.x - b.x), way * (b.z - a.z)), wait: b.press && i < points.length - 1 ? Math.max(b.wait ?? 0, pressTime + 1.25 * (REACH.take + REACH.release)) : b.wait, press: b.press, speed: b.speed, cut: [0, 0] });
  }
  const pivot = turn => {
    if (!pivots) throw RangeError('This vehicle cannot turn on the spot. Pass `start` and `goal` to have a way found');
    out.push({ length: 0, turn });
  };
  const begin = { x: points[0].x, z: points[0].z, yaw: startYaw ?? legs[0].yaw }, first = wrap(legs[0].yaw - begin.yaw);
  if (Math.abs(first) > .5 * degree) pivot(first);
  const bends = legs.slice(1).map((leg, i) => {
    const before = legs[i], turn = wrap(leg.yaw - before.yaw), half = Math.tan(Math.abs(turn) / 2);
    if (Math.abs(turn) < 1e-4) return null;
    // Half of a leg belongs to each of its corners. A little of it stays straight, to get going and to turn the bar.
    const room = Math.min(before.length / (i ? 2 : 1), leg.length / (i + 2 < legs.length ? 2 : 1)), r = Math.min(radius, Math.max(room - .09, Math.min(.98 * room, tightest * half)) / half);
    if (pivots && (r < .25 || before.wait !== undefined) || before.way !== leg.way) return { turn, pivot: true };
    if (r < tightest) throw RangeError(`Not enough room to turn at ${points[i + 1].x.toFixed(2)}, ${points[i + 1].z.toFixed(2)}: this vehicle needs a radius of ${tightest.toFixed(2)} m`);
    before.cut[1] = leg.cut[0] = r * half;
    return { turn, length: before.way * r * Math.abs(turn) };
  });
  legs.forEach((leg, i) => {
    const length = leg.way * (leg.length - leg.cut[0] - leg.cut[1]);
    if (Math.abs(length) > 1e-3) out.push({ length, turn: 0, ...leg.wait !== undefined && { wait: leg.wait }, ...leg.press && { press: leg.press }, ...leg.speed && { speed: leg.speed } });
    const b = bends[i];
    if (b?.pivot) pivot(b.turn); else if (b) out.push(b);
  });
  const last = finalYaw === undefined ? 0 : wrap(finalYaw - legs.at(-1).yaw);
  if (Math.abs(last) > .5 * degree) pivot(last);
  return { begin, pieces: out };
}

// People go slower on a ramp, so a straight ends where one begins.
function overRamps(pieces, begin, ground, cruise) {
  if (!ground) return pieces;
  let at = begin;
  return pieces.flatMap(piece => {
    const from = at, { length } = piece, n = Math.max(1, Math.round(Math.abs(length) / .1));
    at = along(from, piece);
    if (piece.turn || !length) return [piece];
    const height = u => { const p = along(from, piece, clamp(u, 0, 1)); return ground.height(p.x, p.z); }, parts = [];
    for (let i = 0; i < n; i++) {
      const [a, b] = [(i - .5) / n, (i + 1.5) / n], slope = Math.atan((height(b) - height(a)) / (Math.abs(length) * (Math.min(1, b) - Math.max(0, a))));
      const kind = Math.abs(slope) < RAMP.slope ? 'level' : slope > 0 ? 'up' : 'down';
      if (parts.at(-1)?.kind === kind) parts.at(-1).share += 1 / n; else parts.push({ kind, share: 1 / n });
    }
    // Shorter changes than a wheelbase are not worth another speed.
    for (let i = parts.length - 1; i > 0; i--) if (parts[i].share * Math.abs(length) < .4) parts[i - 1].share += parts.splice(i, 1)[0].share;
    if (parts.length > 1 && parts[0].share * Math.abs(length) < .4) parts[1].share += parts.shift().share;
    return parts.map(({ kind, share }, i) => {
      const limit = Math.min(piece.speed ?? cruise, RAMP[kind] ?? Infinity);
      const { wait, press, ...rest } = piece;
      return { ...rest, length: length * share, ...limit < cruise && { speed: limit }, ...i === parts.length - 1 && wait !== undefined && { wait }, ...i === parts.length - 1 && press && { press } };
    });
  });
}

// Which hand does what. `hands` says for each side 'full', 'push' for one that
// cannot close, or 'none'.
function assign(aid, { left = 'full', right = 'full' } = {}, grip) {
  const can = { left, right };
  for (const [side] of SIDES) if (!['full', 'push', 'none'].includes(can[side])) throw RangeError(`Unknown use of a hand: ${can[side]}. Expected full, push or none`);
  const fail = message => { throw Object.assign(RangeError(message), { reason: 'hands' }); };
  if (aid.joystick) {
    const side = aid.joystick.at[0] > 0 ? 'left' : 'right', other = side === 'left' ? 'right' : 'left';
    if (can[side] === 'none') fail(`The joystick is on the ${side}, and that hand is not used. Pass side: '${other}' to mount it on the other armrest`);
    if (grip && !['finger', 'pinch', 'palm'].includes(grip)) throw RangeError(`Unknown joystick grip ${grip}. Expected finger, pinch or palm`);
    if (can[side] === 'push' && grip && grip !== 'palm') fail(`A hand that cannot close moves the stick with the palm, not with a ${grip} grip`);
    return { [side]: { role: 'drives', grip: grip ?? (can[side] === 'push' ? 'palm' : 'pinch') }, [other]: { role: 'rests', why: 'the joystick takes one hand' } };
  }
  if (can.left !== 'full' && can.right !== 'full') fail('A tiller needs at least one hand that can hold its bar');
  return Object.fromEntries(SIDES.map(([side]) => {
    const alone = can[side === 'left' ? 'right' : 'left'] !== 'full';
    // The right thumb pushes the lever to go, the left one to reverse.
    return [side, can[side] === 'full' ? { role: alone ? 'drives' : side === 'right' ? 'forward' : 'reverse' } : { role: 'rests', why: can[side] === 'none' ? 'this hand is not used' : 'it cannot close round the bar' }];
  }));
}

// `vehicle` is an aid with a drive, by name or as a record. The way is either a
// `route` of points, [x, z] or { x, z, wait, speed, reverse }, with an optional
// `startYaw` and `finalYaw`, or it is found from `start` to `goal`, both
// { x, z, yaw } of the middle of the driven wheels. `goal` may be a list of
// them, each with a `penalty` in metres. docs/driving.md has all options.
export function planDrive({ vehicle: given, route, startYaw, finalYaw, start, goal, free, reverse = true, turnRadius, search = {},
  ground: surface, speed = .88, steadiness = 1, seed = 1, side, grip, hands, begin = 'resting', end = 'resting' }) {
  let source = readAid(given, 'drive');
  if (side && source.joystick) {
    if (side !== 'left' && side !== 'right') throw RangeError('Expected side to be left or right');
    const [x, y, z] = source.joystick.at;
    if (x > 0 !== (side === 'left')) source = { ...source, joystick: { ...source.joystick, at: [-x, y, z] } };
  }
  const vehicle = readVehicle(source), { aid, base, tightest, sweep, machine } = vehicle, roles = assign(aid, hands, grip), reach = reachOf(seed);
  if (!(speed >= .1 && speed <= 5)) throw RangeError('Expected a speed from 0.1 to 5 m/s');
  if (!(steadiness >= 0 && steadiness <= 4)) throw RangeError('Expected a steadiness from 0, no corrections at all, to 4');
  for (const [name, value] of Object.entries({ begin, end })) if (!['resting', 'holding'].includes(value)) throw RangeError(`Expected ${name} to be resting or holding`);
  // Both hands keep hold of a bar up to about this angle.
  const easy = Math.max(1.12 * tightest, base / Math.tan(33 * degree)), radius = turnRadius ?? (base ? easy : .5), pivots = !base, cruise = Math.min(speed, machine.top);
  if (!(radius >= (base ? tightest - 1e-9 : 0))) throw RangeError(`${aid.label} cannot turn tighter than ${tightest.toFixed(2)} m`);
  const ground = surface && readGround(surface), first = begin === 'resting' ? reach.first + reach.take + reach.before : reach.rest;
  const motion = (pieces, from, calm = 1) => planMotion({ pieces: overRamps(pieces, from, ground, cruise), begin: from, machine, cruise, seed, steadiness: steadiness * calm, start: first + MACHINE.delay });
  // The path that is checked is the one that is driven, corrections and all.
  const fits = (m, ask) => {
    const { path } = m, last = path.n - 1, moved = [0];
    for (let i = 1; i <= last; i++) moved.push(moved[i - 1] + Math.hypot(path.x[i] - path.x[i - 1], path.z[i] - path.z[i - 1]) + sweep * Math.abs(path.yaw[i] - path.yaw[i - 1]));
    const read = (list, u) => { const i = Math.min(last - 1, Math.floor(u * last)); return list[i] + (list[i + 1] - list[i]) * (u * last - i); };
    return sweepFits(u => ({ x: read(path.x, u), z: read(path.z, u), yaw: read(path.yaw, u) }), (a, b) => read(moved, b) - read(moved, a), ask);
  };
  // Close to a wall people steer with smaller corrections.
  const drive = (pieces, from, ask) => {
    for (const calm of [1, .3, 0]) {
      const m = motion(pieces, from, calm);
      if (m.miss < 1e-3 && (!ask || fits(m, ask))) return m;
      if (!(m.miss < 1e-3) || !m.sway.length) break;
    }
    return null;
  };
  let from, driven, way, drawn;
  if (route) {
    if (goal) throw TypeError('Pass a route or a goal, not both');
    const points = route.map(p => Array.isArray(p) ? { x: p[0], z: p.at(-1) } : p);
    if (points.length < 2 || !points.every(p => Number.isFinite(p.x) && Number.isFinite(p.z))) throw TypeError('Expected at least two finite route points');
    // Bends that follow each other closely need room to change over, so take
    // them tighter, and on the spot in the end if the vehicle can.
    const widest = turnRadius ?? (base ? Math.max(easy, .9) : .6);
    for (const share of turnRadius === undefined ? [1, .75, .55, 0] : [1]) {
      drawn = piecesThrough(points, { startYaw, finalYaw, radius: Math.max(share * widest, tightest), tightest, pivots });
      from = drawn.begin;
      driven = motion(drawn.pieces, from);
      if (driven.miss < 1e-3) break;
    }
    if (driven.miss > 1e-3) throw RangeError('The bends of this route follow each other too closely to steer. Move the points apart or pass another turnRadius');
    if (free) {
      let hit = null;
      driven = drive(drawn.pieces, from, (p, margin) => { const r = free(p.x, p.z, p.yaw, margin); if (r !== true && r) hit = r; return r === true; });
      if (!driven) throw Object.assign(RangeError('Something stands in the way of this route'), { reason: 'blocked', hit });
    }
  } else {
    const goals = [goal].flat();
    if (!start || ![start, ...goals].every(p => p && [p.x, p.z, p.yaw].every(Number.isFinite))) throw TypeError('Expected a route, or a start and a goal with x, z and yaw');
    from = { x: start.x, z: start.z, yaw: start.yaw };
    const find = radius => findWay({ start: from, goals, radius: Math.max(radius, .2), pivots, reverse, sweep, free, ...search, accept: (pieces, ask) => pieces.length ? drive(pieces, from, free && ask) : null });
    // Where easy bends do not fit, turn the bar nearly to its stops.
    const radii = base && turnRadius === undefined ? [easy, base / Math.tan(42 * degree), 1.05 * tightest].filter((r, i) => !i || r < easy && r >= 1.05 * tightest) : [radius];
    for (const [i, r] of radii.entries()) {
      try { way = find(r); break; } catch (error) { if (i === radii.length - 1 || error.reason === 'start' || error.reason === 'goal') throw error; }
    }
    driven = way.accepted;
  }
  const plan = { vehicle, aid, ground, start: from, motion: driven, roles, asked: way?.asked ?? 0, goal: way?.goal ?? null, reversals: 0, ...rollWheels(vehicle, driven, ground) };
  const ways = driven.marks.map(m => m.way).filter(Boolean);
  plan.reversals = ways.filter((w, i) => i && w !== ways[i - 1]).length;
  plan.moving = { from: first + MACHINE.delay, to: driven.duration };
  // The hands leave the control after the drive, and in a long pause.
  const busy = press => press && roles[press.side].role !== 'rests', presses = driven.stops.flatMap(({ from, press }) => press ? [{ ...press, from: from + PRESS.first + (busy(press) ? .1 : 0) }] : []);
  const holds = [{ from: begin === 'resting' ? reach.first + reach.take : -Infinity, to: Infinity }];
  for (const stop of driven.stops) if (stop.wait >= LONG && !stop.press || busy(stop.press)) {
    holds.at(-1).to = stop.from + (stop.press ? .15 : reach.after);
    holds.push({ from: stop.to - reach.before - MACHINE.delay, to: Infinity });
  }
  const last = route ? route.at(-1).press : [goal].flat().find(g => g.x === way.goal.x && g.z === way.goal.z && g.yaw === way.goal.yaw)?.press;
  for (const { side: which, point } of [...presses, ...last ? [last] : []]) if (!roles[which] || point?.length !== 3 || !point.every(Number.isFinite)) throw TypeError("Expected press: { side: 'left' or 'right', point: [x, y, z] }");
  if (last) presses.push({ ...last, from: driven.duration + PRESS.first });
  if (end === 'resting' || busy(last)) holds.at(-1).to = driven.duration + (busy(last) ? .15 : reach.after);
  Object.assign(plan, { holds, presses, reach });
  plan.duration = driven.duration + Math.max(end === 'resting' ? reach.after + reach.release + reach.apart + reach.rest : reach.rest, last ? pressTime + reach.rest : 0);
  plan.look = planLook(plan, seed);
  return plan;
}

const noise = (i, seed) => { const x = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); };
// Everyone takes their own time to look, reach and let go.
const reachOf = seed => { const own = (i, least, most) => least + (most - least) * noise(i, seed + 5); return { ...REACH, first: REACH.first * own(0, .7, 1.9), take: REACH.take * own(1, .9, 1.25), before: REACH.before * own(2, .7, 1.8), after: REACH.after * own(3, .7, 1.8), release: REACH.release * own(4, .9, 1.25), apart: REACH.apart * own(5, .4, 2.2), glance: own(6, .1, .45) }; };

// A hand that leaves for a switch: how far it is on its way at time t.
function pressAt(presses, t) {
  for (const { side, point, normal, from } of presses) {
    const share = Math.min(smooth((t - from) / PRESS.go), 1 - smooth((t - from - PRESS.go - PRESS.hold) / PRESS.back));
    if (share > 0) return { side, point, normal, share };
  }
  return null;
}

// Where the driver looks: a chain of fixations on the way ahead, a glance at
// the control before the hand goes there, and over a shoulder to reverse. The
// eyes jump, and `yaw` and `pitch` are where head and trunk follow them to.
function planLook({ motion, holds, presses, duration, aid, ground, reach, moving }, seed) {
  const early = reach.take + reach.glance, { marks, at } = motion, points = [], reversing = marks.filter(m => m.way < 0).map(m => { const halt = motion.stops.findLast(s => s.to <= m.from + .01); return { from: Math.max(halt ? halt.from - .15 : 0, m.from - DRIVER.look - (aid.tiller ? .7 : -.1)), to: m.to - .3, right: m.turn <= 0 }; }), floor = (x, z) => ground ? ground.height(x, z) : 0, place = (p, ahead, y) => { const x = p.x - ahead * Math.sin(p.yaw), z = p.z + ahead * Math.cos(p.yaw); return { x, y: y + floor(x, z), z }; };
  // Pieces that are driven backwards after each other are one look round.
  for (let i = reversing.length - 1; i > 0; i--) if (reversing[i].from < reversing[i - 1].to + .5) { const { to } = reversing.splice(i, 1)[0]; reversing[i - 1].to = to; }
  const back = t => reversing.find(r => t >= r.from && t < r.to), arrive = moving.to - 1.2, [cx, cy, cz] = aid.joystick ? aid.joystick.at : [0, aid.tiller.grips.y, aid.tiller.grips.z];
  for (let t = 0, i = 0; t < duration; i++) {
    const now = at(t), round = back(t), first = holds[0].from, glance = first > 0 && t < first && t + .2 >= first - early;
    const press = presses.find(q => t >= q.from - .3 && t < q.from + PRESS.go + PRESS.hold - .1), next = [presses.find(q => q.from - .3 > t)?.from - .3, press && press.from + PRESS.go + PRESS.hold - .1, reversing.find(r => r.from > t)?.from, round?.to, first > 0 && t < first - early ? first - early : undefined, t < arrive ? arrive : undefined].filter(v => v > t), length = glance ? .5 : .5 + .6 * noise(i, seed);
    const c = Math.cos(now.yaw), s = Math.sin(now.yaw), side = press || glance ? 0 : (t >= arrive ? .4 : .9) * (noise(i + 40, seed) - .5), high = t >= arrive ? .5 : noise(i + 80, seed);
    const spot = press ? { x: press.point[0], y: press.point[1], z: press.point[2] } : glance ? { x: now.x + cx * c - (cz - aid.wheels.fixed.z) * s, y: cy + floor(now.x, now.z), z: now.z + cx * s + (cz - aid.wheels.fixed.z) * c }
      : round ? place(at(Math.min(t + 1.5, round.to)), -2.4, .5) : place(at(t + 1.5), high < .3 ? 1.6 : 2.6, high < .3 ? .1 : .5 + .6 * high);
    points.push({ t, side: round ? round.right ? 1 : -1 : 0, x: spot.x + side * c, y: spot.y, z: spot.z + side * s });
    t = Math.min(t + length, ...next);
  }
  const point = t => {
    let i = points.length - 1;
    while (i && points[i].t > t) i--;
    const a = points[Math.max(0, i - 1)], b = points[i], w = smooth((t - b.t) / .06);
    return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w, z: a.z + (b.z - a.z) * w, side: b.side };
  };
  // Head and trunk come after the eyes like a damped spring.
  const n = Math.ceil(duration * 60) + 1, yaw = [], pitch = [], seat = -aid.wheels.fixed.z, swing = 7.5, most = 130 * degree;
  let y = null, p = 0, vy = 0, vp = 0;
  for (let i = 0; i < n; i++) {
    const now = at(i / 60), q = point(i / 60), dx = q.x - now.x + seat * Math.sin(now.yaw), dz = q.z - now.z - seat * Math.cos(now.yaw);
    let to = wrap(Math.atan2(-dx, dz) - now.yaw);
    if (q.side && Math.abs(to) > 1.2) to = q.side * Math.abs(to);
    const down = Math.atan2(1.2 + floor(now.x, now.z) - q.y, Math.max(.4, Math.hypot(dx, dz)));
    y ??= to; if (!i) p = down;
    vy = clamp(vy + ((to - y) * swing * swing - 2 * swing * vy) / 60, -most, most); y += vy / 60;
    vp += ((down - p) * swing * swing - 2 * swing * vp) / 60; p += vp / 60;
    yaw.push(y); pitch.push(p);
  }
  return { point, yaw: table(yaw, 1 / 60), pitch: table(pitch, 1 / 60), fixations: points };
}

// The casters trail behind their kingpins, the steered wheels follow the bar,
// and every wheel rolls as far as the floor passes under it.
function rollWheels({ aid, base }, { path, step, speed, turning, steering }, ground) {
  const { fixed, casters, rear, steered } = aid.wheels, { n } = path, tables = {}, add = (name, spin, steer) => { tables[name] = { spin: table(spin, step), ...steer && { steer: table(steer, step) } }; };
  const long = Float64Array.from({ length: n }, () => 1);
  if (ground) for (let i = 0; i < n; i++) {
    const e = .03, [sx, sz] = [-Math.sin(path.yaw[i]) * e, Math.cos(path.yaw[i]) * e];
    long[i] = Math.hypot(1, (ground.height(path.x[i] + sx, path.z[i] + sz) - ground.height(path.x[i] - sx, path.z[i] - sz)) / (2 * e));
  }
  const total = (rate, r) => { const out = [0]; let a = rate(0) * long[0]; for (let i = 1; i < n; i++) { const m = rate((i - .5) * step) * (long[i - 1] + long[i]) / 2, b = rate(i * step) * long[i]; out.push(out[i - 1] + step * (a + 4 * m + b) / 6 / r); a = b; } return out; };
  const pair = (wheel, name, make) => wheel && (wheel.x ? SIDES.forEach(([side, k]) => make(`${name}_${side}`, k * wheel.x, k)) : make(name, 0, 1));
  pair(fixed, 'fixed', (name, x) => add(name, total(t => speed(t) + turning(t) * x, fixed.r)));
  pair(steered, 'steered', (name, x) => {
    const bend = t => Math.tan(steering(t)) / base;
    add(name, total(t => speed(t) * Math.hypot(1 + bend(t) * x, bend(t) * base), steered.r), Array.from({ length: n }, (_, i) => { const k = bend(i * step); return Math.atan2(k * base, 1 + k * x); }));
  });
  for (const [wheel, name] of [[casters, 'caster'], [rear, 'rear']]) pair(wheel, name, (id, x, k) => {
    const { trail, r } = wheel, arm = wheel.z - fixed.z, sub = 4, h = step / sub, spin = [0], steer = [0];
    let angle = 0, rolled = 0;
    for (let i = 1; i < n; i++) {
      for (let j = 0; j < sub; j++) {
        const t = (i - 1) * step + (j + .5) * h, w = turning(t), vx = -w * arm, vz = speed(t) + w * x;
        // Pushed against its trail a caster stands on a knife's edge: the
        // smallest unevenness of the floor decides which way it swings round.
        const f = a => { const ahead = vz * Math.cos(a) - vx * Math.sin(a); return (-vz * Math.sin(a) - vx * Math.cos(a)) / trail - w + (ahead < 0 ? -.4 * k * ahead : 0); };
        const half = angle + h * f(angle) / 2;
        rolled += h * (vz * Math.cos(half) - vx * Math.sin(half)) * long[i];
        angle += h * f(half);
      }
      spin.push(rolled / r); steer.push(angle);
    }
    add(id, spin, steer);
  });
  return { rolls: tables };
}

// How high a wheel stands whose hub is over (x, z) and which rolls towards
// (ax, az): the first point of its tyre that meets the ground carries it.
function tyreOn(ground, x, z, ax, az, r) {
  const n = 9, at = i => r * Math.sin(1.55 * i / n), height = u => ground.height(x + ax * u, z + az * u), over = (u, h) => h + Math.sqrt(r * r - u * u) - r;
  let most = -Infinity, before = 0;
  for (let i = -n; i <= n; i++) {
    const u = at(i), h = height(u);
    most = Math.max(most, over(u, h));
    // The edge of a kerb lies between two points.
    if (i > -n && Math.abs(h - before) > .35 * (u - at(i - 1))) {
      let [low, high] = h > before ? [at(i - 1), u] : [u, at(i - 1)], top = Math.max(h, before);
      for (let k = 0; k < 10; k++) { const m = (low + high) / 2, y = height(m); if (y > (h + before) / 2) { high = m; top = y; } else low = m; }
      most = Math.max(most, over(high, top));
    }
    before = h;
  }
  return most;
}

// Where the vehicle stands with the middle of its driven wheels over (x, z).
// Every wheel stands on its own ground: the driven wheels carry the vehicle, the
// others are sprung. It settles between those ahead and those behind, and each
// of them moves up or down by what is left.
function standOn({ vehicle: { aid }, rolls, ground }, { x, z, yaw }, t) {
  const { fixed, casters, rear, steered } = aid.wheels, lifts = {};
  const place = (y, pitch, roll) => {
    const quaternion = product(product(about('y', -yaw), about('x', -pitch)), about('z', roll)), [ax, ay, az] = turned(quaternion, [0, fixed.r, fixed.z]);
    return { position: { x: x - ax, y: y + fixed.r - ay, z: z - az }, quaternion, yaw, pitch, roll, lifts };
  };
  if (!ground) return place(0, 0, 0);
  const on = (dx, dz, angle, r) => tyreOn(ground, x + dx, z + dz, -Math.sin(yaw + angle), Math.cos(yaw + angle), r), c = Math.cos(yaw), s = Math.sin(yaw);
  const left = on(fixed.x * c, fixed.x * s, 0, fixed.r), right = on(-fixed.x * c, -fixed.x * s, 0, fixed.r), y = (left + right) / 2, list = [];
  let turn = 0, arms = 0;
  for (const [wheel, kind] of [[casters, 'caster'], [rear, 'rear'], [steered, 'steered']]) if (wheel) for (const [side, k] of wheel.x ? SIDES : [['', 0]]) {
    const name = kind + (side && '_' + side), angle = rolls[name].steer(t), { r, trail = 0 } = wheel, a = (k * wheel.x || 0) + trail * Math.sin(angle), b = wheel.z - fixed.z - trail * Math.cos(angle);
    list.push({ name, a, b, r, angle });
    turn += b * (on(a * c - b * s, a * s + b * c, angle, r) - y); arms += b * b;
  }
  const stand = place(y, Math.atan(turn / arms), Math.atan2(left - right, 2 * fixed.x));
  // A tilted vehicle holds a hub a little ahead of or behind where it is on the
  // level, which counts at a kerb.
  for (const { name, a, b, r, angle } of list) {
    let lift = 0;
    for (let i = 0, more = 1; i < 8 && Math.abs(more) > 1e-4; i++) {
      const [dx, dy, dz] = turned(stand.quaternion, [a, r - fixed.r + lift, b]);
      lift += more = on(dx, dz, angle, r) + r - y - fixed.r - dy;
    }
    lifts[name] = lift;
  }
  return stand;
}

// How far each hand is on its control at time t, from 0 at rest to 1, and what
// is going on.
function handsAt({ holds, roles, moving, motion, duration, reach }, t) {
  const held = {};
  let phase = 'resting';
  SIDES.forEach(([side]) => {
    if (roles[side].role === 'rests') { held[side] = 0; return; }
    // One hand goes a moment before the other.
    const late = roles.left.role !== 'rests' && roles.right.role !== 'rests' && side === 'left' ? reach.apart : 0;
    held[side] = 0;
    for (const { from, to } of holds) {
      const take = clamp((t - from + reach.take + late) / reach.take, 0, 1), leave = clamp((t - to - late) / reach.release, 0, 1), u = Math.min(take, 1 - leave);
      if (u > held[side]) { held[side] = u; if (u < 1) phase = take < 1 ? 'taking' : 'releasing'; }
    }
  });
  if (SIDES.some(([side]) => held[side] === 1) && phase === 'resting') phase = t < moving.from - .3 || t > moving.to || motion.stops.some(s => t > s.from && t < s.to - .3) ? 'waiting' : 'driving';
  return { held, phase: t >= duration && phase !== 'waiting' ? 'resting' : phase };
}

const product = (a, b) => ({ x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z });
const about = (axis, angle) => ({ x: 0, y: 0, z: 0, w: Math.cos(angle / 2), [axis]: Math.sin(angle / 2) });
const turned = (q, [x, y, z]) => { const r = product(product(q, { x, y, z, w: 0 }), { x: -q.x, y: -q.y, z: -q.z, w: q.w }); return [r.x, r.y, r.z]; };

// How the parts of a control turn for a position of it: radians about their own
// axes. A tiller steers about its Y axis, which leans back by its rake.
export function controlParts({ joystick, tiller }, control) {
  if (joystick) {
    const size = Math.hypot(control.forward, control.right);
    return { joystick: { axis: size > 1e-9 ? [control.forward / size, 0, control.right / size] : [1, 0, 0], angle: size * joystick.tilt * degree } };
  }
  const lever = { axis: [0, 1, 0], angle: control.lever * (tiller.lever?.turn ?? 0) * degree };
  return { tiller: { axis: [0, 1, 0], angle: -control.tiller }, lever_left: lever, lever_right: lever };
}

// Everything but the body at time t. The result moves a model with `moveAid`.
export function sampleDrive(plan, time) {
  if (!Number.isFinite(time)) throw TypeError('Expected time in seconds');
  const { motion, aid, rolls } = plan, t = clamp(time, 0, plan.duration), at = motion.at(t), control = motion.control(t), { lifts, ...stand } = standOn(plan, at, t);
  const wheels = {};
  for (const name in rolls) wheels[name] = { spin: rolls[name].spin(t), ...rolls[name].steer && { steer: rolls[name].steer(t) }, ...name in lifts && { lift: lifts[name] } };
  return { time: t, ...stand, axle: { x: at.x, z: at.z }, distance: at.distance, speed: motion.speed(t), turning: motion.turning(t), wheels, control, parts: controlParts(aid, control), ...handsAt(plan, t), press: pressAt(plan.presses, t),
    look: { point: plan.look.point(t), yaw: plan.look.yaw(t), pitch: plan.look.pitch(t) } };
}

// The way by distance instead of time: the pose of the axle, how sharply the
// way bends there (1/m, right positive) and which way the vehicle goes, 1 or -1.
export function samplePath({ motion }, metres) {
  if (!Number.isFinite(metres)) throw TypeError('Expected a distance in metres');
  const { path, step } = motion, { n } = path;
  if (!motion.gone) { motion.gone = new Float64Array(n); for (let i = 1; i < n; i++) motion.gone[i] = motion.gone[i - 1] + Math.abs(path.distance[i] - path.distance[i - 1]); }
  const { gone } = motion, d = clamp(metres, 0, gone[n - 1]);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (gone[m] < d) lo = m; else hi = m; }
  const time = (lo + (gone[hi] > gone[lo] ? (d - gone[lo]) / (gone[hi] - gone[lo]) : 0)) * step, speed = motion.speed(time);
  const near = Math.abs(speed) > .01 ? time : time + (d < gone[n - 1] ? 1 : -1) * 4 * step, v = motion.speed(near);
  return { ...motion.at(time), time, distance: d, length: gone[n - 1], direction: Math.sign(v) || 1, curvature: Math.abs(v) > 1e-6 ? motion.turning(near) / v : 0 };
}
