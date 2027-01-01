// Somebody who walks trips, slips or is pushed, catches the balance and walks
// on. Lies over a plan of planFootsteps() and can be read at any time in any
// order. The physics: recovery-plan.mjs. Method and sources: docs/recovery.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { wornLevels } from '../shared/cloth.mjs';
import { adultParents } from '../shared/grown.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { evaluateCarrying } from './carrying.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { poseWalk } from './footstep-pose.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { solveFingerGrasp } from './hand-ik.mjs';
import { lend } from './loan.mjs';
import { X, Y, Z, carryArm, face, legGeometry, poseLeg, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';
import { readPusher } from './push-force.mjs';
import { HZ, lost, planCatch } from './recovery-plan.mjs';
import { frameOf, readRun } from './recovery-run.mjs';
import { table } from './rolling.mjs';
import { samplePosturalSway, sampleStance } from './motor-variability.mjs';
import { lookAround } from './waiting.mjs';

const sign = side => side === 'left' ? 1 : -1;
const aim = ({ b, q }) => b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert());
// Lean of { x, z } to the left and ahead, in world axes.
const tip = ({ x, z }, share) => rotation(X, z * share).multiply(rotation(Z, -x * share));
// Height of the centre of the body for each metre of leg. How much of the lean of
// the trunk the hips take, how far they go the other way for each radian and
// metre of height, how much the knees give at most, as a share of the leg, and
// how much of the lean the neck and the head take back.
const CENTRE = 1.13, HIPS = .35, AWAY = .19, GIVE = .055, NECK = .3, HEAD = .72;
// Seconds that the head is late in steadying itself.
const LATE = .09;
// Furthest that the heel of the foot behind comes up further than in the walk, in
// radians, before the hips have to come down.
const HEEL = 24 * degree;
// And no foot stands steeper on its toes than this.
const STEEP = 76 * degree;
// Seconds in which it goes back once the toes have left the floor.
const FADE = .15;
// How far the shin goes ahead over a flat foot before the heel has to come up.
const ANKLE = 27 * degree;
// How far apart the middles of two legs stay when one goes past the other, for each metre of leg, the ways that a knee
// can turn out for it, in radians, what a metre too little weighs against a turn, how many of these ways it goes on by
// in a frame, what that costs, and in how many frames it gets ready.
const PASS = { clear: .135, turns: [-24, -16, -8, 0, 8, 16, 24, 32, 40, 48].map(x => x * degree), far: 60, fast: 1, turn: 3, start: .5, lead: 14 };
// Who waits for longer puts the weight on one leg and then on the other, `changes` times
// as often as once in 20 seconds. The hips go there by `shift` of the leg, the free side of them drops by
// `drop` and turns ahead by `turn`, and the shoulders tilt the other way by the share `back`. The eyes go
// to a side about `every` so many seconds, the head after them by the share `head`, and they turn no further
// in it than `eyes`.
const WAITS = { changes: 5, shift: .05, drop: 6 * degree, turn: 3 * degree, back: .35, every: 3.6, head: .72, eyes: 26 * degree };

const TYPES = { trip: ['type', 'at', 'way'], slip: ['type', 'at', 'friction'], push: ['type', 'at', 'force', 'seconds', 'height'], wait: ['type', 'at', 'seconds', 'looks'] };
function readEvent(event, L) {
  const legal = TYPES[event?.type];
  if (!legal) throw new RangeError('Expected an event of type ' + Object.keys(TYPES).join(', '));
  expectOptions(event, legal, 'part of a ' + event.type);
  if (!(event.at >= 0 && Number.isFinite(event.at))) throw new TypeError(`Expected the second \`at\` which the ${event.type} comes`);
  if (event.type === 'trip' && ![undefined, 'over', 'down'].includes(event.way)) throw new RangeError("Expected the way of a trip 'over' or 'down'");
  if (event.type === 'slip') {
    const { friction = .05 } = event;
    if (!(friction >= 0 && friction <= .25)) throw new RangeError('Expected a friction from 0 to 0.25: on more the heel holds');
    return { ...event, friction };
  }
  if (event.type === 'wait') {
    const { seconds = 2, looks = true } = event;
    if (!(seconds >= .2 && Number.isFinite(seconds))) throw new RangeError('Expected a wait of 0.2 seconds or more');
    if (typeof looks !== 'boolean') throw new TypeError('Expected `looks`, true or false');
    return { ...event, seconds };
  }
  if (event.type === 'push') {
    const { force = {}, seconds = .25, height = 1.45 * L } = event;
    expectOptions(force, ['x', 'z'], 'part of a force');
    expectNumbers({ ...force, seconds, height }, 'a push');
    if (!(seconds >= .05 && seconds <= 1)) throw new RangeError('Expected a push of 0.05 to 1 seconds');
    return { ...event, force: { x: 0, z: 0, ...force }, seconds, height };
  }
  return event;
}

// Only adults lose their balance here. Anybody may wait.
const grownUp = (skeleton, events) => { if (events.some(e => e?.type !== 'wait')) adultParents(skeleton.bones[0], 'Losing the balance'); };

// `route` is the result of planFootsteps() for this skeleton, or of planCarrying(). `events` happen at
// the second `at`: { type: 'trip', way }, a toe catches, { type: 'slip', friction },
// the next heel slides, and { type: 'push', force, seconds, height } with newtons
// to the left (x) and ahead (z) of the walker. `person` is { mass, strength }. `obstacles` are walls, rails and
// furniture close by, from readObstacles() in obstacles.mjs.
export function planBalanceRecovery(options) {
  const { skeleton, events, person, obstacles: room, seed = 0 } = options, carries = options.route?.held && options.route, route = carries ? carries.walk : options.route;
  expectOptions(options, ['skeleton', 'route', 'events', 'person', 'obstacles', 'seed'], 'option for a recovery');
  if (!route?.steps?.length || !route.knots && !(route.kind === 'run' && typeof route.gait === 'function')) throw new TypeError('Expected the route of somebody who walks, such as planFootsteps() returns');
  if (room !== undefined && typeof room?.clearFoot !== 'function') throw new TypeError("Expected obstacles as readObstacles([...]) gives them: import it from 'parametric-human/solvers/obstacles'");
  if (!Array.isArray(events) || !events.length) throw new TypeError('Expected events, a list with a trip, a slip or a push, or a wait');
  grownUp(skeleton, events);
  const runs = route.kind === 'run';
  if (runs && events.some(e => e.type === 'wait')) throw new RangeError('Nobody stops to wait out of a run: plan a walk');
  const rig = rigFor(skeleton), before = runs && skeleton.bones.map(b => [b, b.position.clone(), b.quaternion.clone()]), L = rig.legLength, height = CENTRE * L + rig.left.height, flat = v => ({ x: v.x, z: v.z });
  const walk = runs ? readRun(skeleton, route) : { gravity: route.gravity, duration: route.duration, steps: route.steps.map((step, i) => ({ side: step.side, kind: step.kind, lift: step.lift, land: step.land, to: flat(step.to.position), support: flat(step.support.position), yaw: route.knots[i + 1].yaw })),
    body: t => { const { center, p } = frameOf(skeleton, route, t); return { x: center.x, z: center.z, yaw: p.yaw }; },
    foot: (side, t) => { const { ankle, pitch } = frameOf(skeleton, route, t).feet[side]; return { ...flat(ankle), pitch }; } };
  // How this person stands at the end of the walk.
  const last = walk.steps.at(-1), way = face(last.yaw).invert(), between = new Vector3(last.to.x - last.support.x, 0, last.to.z - last.support.z).applyQuaternion(way), stops = walk.body(route.duration);
  walk.rest = { wide: Math.abs(between.x), ahead: new Vector3(stops.x - (last.to.x + last.support.x) / 2, 0, stops.z - (last.to.z + last.support.z) / 2).applyQuaternion(way).z };
  // An arm that the walk leaves alone holds something, and keeps it. So does one with a case.
  const busy = sides.filter(side => !swings(route, side) || carries?.held.some(own => own.side === side));
  const asked = { walk, events: events.map(event => readEvent(event, L)), height, leg: L, mass: person || (room || events.some(e => e.type === 'push')) ? readPusher(L, person).mass : 1, balance: route.walker?.balance, seed, room, floor: route.ground && (([x, z]) => route.ground.height(x, z)), arms: room?.arms(skeleton, rig, GIVE * L), busy, loads: [route.carrying ?? []].flat().map(({ share = 0, above = .3 }) => ({ share, above })) };
  // Reading a run poses the figure.
  const restore = () => { if (before) { for (const [b, p, q] of before) { b.position.copy(p); b.quaternion.copy(q); } skeleton.bones[0].updateWorldMatrix(true, true); } };
  try {
    const into = room?.blocked(Array.from({ length: Math.ceil(route.duration * 10) + 1 }, (_, i) => { const { x, z } = walk.body(Math.min(i / 10, route.duration)); return [x, z]; }));
    if (into) throw new RangeError(`Expected a route clear of the obstacles: it leads into one at x ${into[0].toFixed(1)}, z ${into[1].toFixed(1)}`);
    return drawUp(planCatch(asked));
  } catch (error) {
    // A fall can be shown up to where the balance is lost: see fall.mjs.
    if (error.fall) { const { sofar } = error; delete error.sofar; lost.set(error.fall, () => drawUp(sofar())); }
    throw error;
  } finally { restore(); }

  function drawUp({ out, ...found }) {
    const read = list => table(list, 1 / HZ), nest = o => Object.fromEntries(Object.entries(o).map(([key, v]) => [key, Array.isArray(v) ? read(v) : nest(v)]));
    const plan = { route, carries, busy, legLength: L, height, duration: found.duration, read: nest(out), worst: found.worst, room, hands: room?.tell(found.hands, route.ground) ?? [], end: { x: found.end[0], z: found.end[1] } };
    plan.from = Math.min(...found.events.map(e => e.from ?? e.t));
    plan.waits = found.events.filter(e => e.quiet).flatMap(({ i, quiet }) => quiet.map((stands, k) => ({ stands, looks: events[i].looks !== false, seed: seed + i + 100 * k })));
    if (route.ground) climbs(plan, skeleton, rig);
    settle(plan, skeleton, rig, found.slips);
    // Where each one happened, for a kerb, a puddle or somebody who pushes.
    plan.events = found.events.map(({ i, type, t, side, way, stands }) => {
      const foot = side && placeOf(plan, skeleton, rig, t).feet[side], slid = found.slips.find(s => type === 'slip' && Math.abs(s.from - t) < .05)?.gone;
      return { ...events[i], type, at: t, ...side && { side, place: { x: foot.ankle.x, z: foot.ankle.z } }, ...way && { way }, ...stands && { stands }, ...slid !== undefined && { slid } };
    });
    return plan;
  }
}

// How the sole carries the ankle at a pitch: up, and ahead over its plant.
function rolled(leg, pitch, bend) {
  if (leg.sole) return leg.sole(pitch, bend);
  const pivot = pitch < 0 ? leg.ball : leg.heel, offset = pivot.clone().sub(pivot.clone().applyQuaternion(rotation(X, -pitch)));
  return { height: leg.height + offset.y, forward: offset.z };
}

// How somebody who waits stands at time t: `x` and `z`, how far the hips are from the middle, `load`,
// from the right leg (-1) to the left one (1), and where the head and the eyes in it look,
// in radians to the left and down. Even again before the walk goes on.
function waitAt({ waits, legLength }, t) {
  const wait = waits.find(({ stands: [from, until] }) => t > from && t < until);
  if (!wait) return null;
  const { stands: [from, until], looks, seed } = wait, u = t - from, share = smooth(u / 1.2) * smooth(until - t), long = smooth((until - from - 1) / 2), load = share * long * sampleStance(u, { seed, restlessness: WAITS.changes, stays: 0 }).load;
  const sway = samplePosturalSway(t, { seed, fastest: 1 }), look = looks && lookAround({ person: { seed }, attention: { every: WAITS.every, chance: .9 } }, u), seen = long * smooth(u / .6) * smooth((until - t) / .6), turned = seen * WAITS.head * look?.weight;
  const eyes = angle => clamp(-(seen * look.eyes - turned) * angle, -WAITS.eyes, WAITS.eyes);
  return { load, x: share * sway.x + WAITS.shift * legLength * load, z: share * sway.z, ...look && { head: { yaw: -turned * look.yaw, pitch: -turned * look.pitch }, eyes: { yaw: eyes(look.yaw), pitch: eyes(look.pitch) } } };
}
// The hips over one leg: the free side drops and comes ahead a little.
const hipshot = (waits, yaw, share) => { const load = share * (waits?.load ?? 0); return face(yaw).multiply(rotation(Y, -WAITS.turn * load)).multiply(rotation(Z, WAITS.drop * load)).multiply(face(-yaw)); };

// The body and the feet at time t, before the hips come down for the legs.
function placeOf(plan, skeleton, rig, t) {
  const { read, route, height } = plan, clock = read.clock(t), { p, feet, center, orient } = frameOf(skeleton, route, clock), now = {};
  const e = { x: read.ex(t), z: read.ez(t) }, turn = { x: read.turnX(t), z: read.turnZ(t) }, moved = Object.fromEntries(sides.map(side => [side, { x: read[side].x(t), z: read[side].z(t) }]));
  const still = read.still(t);
  if (still > 0) {
    // Who waits stands as at the end of the walk, on straighter legs.
    const { center: at, orient: way, p: { yaw } } = plan.stand ??= frameOf(skeleton, route, route.duration), floor = ({ x, z }) => route.ground?.height(x, z) ?? 0;
    orient.slerp(face(p.yaw - yaw).multiply(way), still);
    center.y += still * (at.y - floor(at) + floor(center) - center.y);
  }
  // The body leans as it goes away from its feet, and the trunk beyond that.
  const lean = Object.fromEntries(['x', 'z'].map(key => [key, turn[key] + .3 * (e[key] - (moved.left[key] + moved.right[key]) / 2) / height]));
  const waits = waitAt(plan, t), tilted = tip(lean, HIPS).multiply(hipshot(waits, p.yaw, 1)).multiply(orient), middle = center.clone();
  for (const key of ['x', 'z']) middle[key] += e[key] - AWAY * height * turn[key];
  if (plan.climbs) middle.y += (1 - still) * plan.climbs(t);
  // The hip over the leg that stands gets no higher, so that this leg reaches the floor.
  if (waits) middle.add(new Vector3(waits.x, -.8 * Math.abs(waits.load * WAITS.drop * rig.left.offset.x), waits.z).applyQuaternion(face(p.yaw)));
  for (const side of sides) {
    const leg = rig[side], foot = feet[side];
    // A foot that comes down short or to the side lands flatter. The toes stay down
    // under a heel that comes up.
    const heel = plan.heel ? Math.min(plan.heel[side](t) * begun(plan, t) * smooth(1 - foot.pitch / .08), Math.max(0, STEEP + foot.pitch)) : 0;
    const roll = foot.pitch < 0 ? read[side].roll(t) : 1, pitch = foot.pitch * (foot.pitch > 0 ? read[side].flat(t) : roll) - heel, bend = roll * foot.toeBend + .9 * heel;
    const ankle = foot.ankle.clone(), planted = foot.planted && read[side].off(t) < .5;
    if (pitch !== foot.pitch) {
      const a = rolled(leg, foot.pitch, foot.toeBend), b = rolled(leg, pitch, bend);
      ankle.add(new Vector3(0, b.height - a.height, b.forward - a.forward).applyQuaternion(foot.lay ? face(foot.yaw).multiply(foot.lay) : face(foot.yaw)));
    }
    ankle.x += moved[side].x; ankle.z += moved[side].z; ankle.y += read[side].up(t);
    if (plan.rises) ankle.y += plan.rises[side](t);
    // The toes of a foot in the air hang down, and no longer so as it meets the ground.
    const free = planted || !plan.hang ? 0 : Math.max(0, ankle.y - (route.ground?.height(ankle.x, ankle.z) ?? 0) - rolled(leg, pitch, bend).height);
    now[side] = { ...foot, planted, flies: planted ? 0 : fliesAt(route, side, clock), pitch: pitch - (free && Math.min(plan.hang[side](t) * begun(plan, t), free / .18)), toeBend: bend, ankle, hip: leg.offset.clone().applyQuaternion(tilted).add(middle), before: { hip: foot.hip.clone().add(center), ankle: foot.ankle } };
  }
  return { clock, p, feet: now, center: middle, orient: tilted, e, turn, lean, still, waits, alarm: read.alarm(t) };
}

// How far a foot is from the floor in time: 0 as it leaves and lands, 1 in between.
function fliesAt({ steps }, side, clock) {
  const step = steps.find(s => s.side === side && clock > s.lift && clock < s.land), quarter = step && (step.land - step.lift) / 4;
  return step ? smooth((clock - step.lift) / quarter) * smooth((step.land - clock) / quarter) : 0;
}
// The hips come down by `down`. They do so for a foot that stands. One that is in the air stays within the reach of its leg, softly from `NEAR` of it on,
// and as far below the hips as a leg that is folded up to `FOLDED` of its length.
const NEAR = .95, FOLDED = .3;
function lower({ a, b }, foot, down) {
  foot.hip.y -= down;
  const { hip, ankle, before, flies } = foot, most = .9975 * (a + b), from = Math.min(most - .002, Math.max(NEAR * most, before.hip.distanceTo(before.ankle))), way = ankle.clone().sub(hip), far = way.length();
  if (flies && far > from) ankle.addScaledVector(way, flies * ((from + (most - from) * Math.tanh((far - from) / (most - from))) / far - 1));
  const flat = Math.hypot(way.x, way.z), over = flies && flat < FOLDED * most ? ankle.y - hip.y + Math.sqrt((FOLDED * most) ** 2 - flat ** 2) : 0;
  if (over > 0) ankle.y -= flies * over * smooth(over / .06);
}

// How much higher or lower than in the walk each foot is over time. In the air it
// goes from the one place to the next.
function climbs(plan, skeleton, rig) {
  const { read, route } = plan, step = 1 / 60, count = Math.ceil(plan.duration / step) + 1, lists = { left: [], right: [] };
  for (let i = 0; i < count; i++) {
    const t = i * step, { feet } = t > plan.from ? frameOf(skeleton, route, read.clock(t)) : {};
    for (const side of sides) lists[side].push(!feet ? 0 : feet[side].planted && read[side].off(t) < .5 ? rise(route, feet[side].plant.position, { x: read[side].x(t), z: read[side].z(t) }) : null);
  }
  for (const [side, list] of Object.entries(lists)) for (let i = 0; i < count; i++) if (list[i] === null) {
    let end = i; while (end < count && list[end] === null) end++;
    const from = list[i - 1] ?? 0, to = list[end] ?? from;
    // It is up early, and comes down late. What the walk climbs here in vain is left out as it comes.
    const high = k => frameOf(skeleton, route, read.clock(k * step)).feet[side].ankle.y, start = high(i - 1), climb = high(end) - start, vain = Math.abs(climb) > .05 && climb * (to - from) < 0;
    for (let k = i, went = 0; k < end; k++) {
      const u = (k - i + 1) / (end - i + 1);
      if (vain) went = Math.max(went, clamp((high(k) - start) / climb / 1.15), smooth(u) ** 2);
      list[k] = from + (to - from) * (vain ? went : smooth(to > from ? u / .75 : (u - .25) / .75));
    }
  }
  // The body goes up and down with its feet.
  plan.climbs = table(calmed(lists.left.map((x, i) => (x + lists.right[i]) / 2), 9), step);
  plan.rises = Object.fromEntries(sides.map(side => [side, table(lists[side], step)]));
  // A foot that takes another way than in the walk also clears the edges there.
  for (const side of sides) {
    const over = lists[side].map((_, i) => {
      if (i * step <= plan.from) return 0;
      const now = placeOf(plan, skeleton, rig, i * step).feet[side];
      if (now.planted || Math.hypot(read[side].x(i * step), read[side].z(i * step)) < .01) return 0;
      const lacks = ankle => Math.max(0, ...[rig[side].heel, rig[side].ball, rig[side].ball.clone().add(new Vector3(0, 0, .07))].map(v => { const p = v.clone().applyQuaternion(rotation(X, -now.pitch)).applyQuaternion(face(now.yaw)).add(ankle); return route.ground.height(p.x, p.z) + CLEARS - p.y; }));
      return Math.max(0, lacks(now.ankle) - lacks(now.before.ankle));
    });
    if (!over.some(x => x > .002)) continue;
    const wide = over.map((_, i) => { let most = 0; for (let k = -5; k <= 5; k++) most = Math.max(most, over[clamp(i + k, 0, count - 1)]); return most; }), lift = calmed(wide, 4);
    // Nothing is added where the foot stands.
    const air = i => { let k = 0; while (k < 6 && !frameOf(skeleton, route, read.clock((i - k) * step)).feet[side].planted && !frameOf(skeleton, route, read.clock((i + k) * step)).feet[side].planted) k++; return smooth(k / 5); };
    plan.rises[side] = table(lists[side].map((x, i) => lift[i] > 1e-4 ? x + lift[i] * air(i) : x), step);
  }
}
const CLEARS = .015, calmed = (list, spread) => list.map((_, i) => {
  let sum = 0, all = 0;
  for (let k = -spread; k <= spread; k++) { const w = (1 - (k / (spread + 1)) ** 2) ** 2; sum += w * list[clamp(i + k, 0, list.length - 1)]; all += w; }
  return sum / all;
});

// Ground that lies higher or lower where the foot comes down instead.
function rise({ ground }, at, by) {
  return ground.height(at.x + by.x, at.z + by.z) - ground.height(at.x, at.z);
}

// Works out once for the whole walk how far the heel behind comes up and how far
// the hips go down, so that both legs reach the floor, as calm curves.
function settle(plan, skeleton, rig, slips) {
  const step = 1 / 60, count = Math.ceil(plan.duration / step) + 1, near = 8, from = Math.floor((plan.from - .3) / step);
  const calm = (list, spread = near) => calmed(list, spread);
  const widest = (list, spread = near) => list.map((_, i) => { let most = 0; for (let k = -spread; k <= spread; k++) most = Math.max(most, list[clamp(i + k, 0, count - 1)]); return most; });
  const lacks = ({ a, b }, { hip, ankle }) => {
    const most = .9975 * (a + b), flat = Math.hypot(hip.x - ankle.x, hip.z - ankle.z);
    return hip.y - ankle.y - Math.sqrt(Math.max(.04, most * most - flat * flat));
  };
  // What a leg lacks here and did not lack in the walk itself.
  const more = (leg, foot) => Math.max(0, lacks(leg, foot) - Math.max(0, lacks(leg, foot.before)));
  const heels = { left: [], right: [] };
  // It does not go back at once as the toes leave the floor: the knee would snap straight.
  const fades = () => { let last = 0, air = 0; return (planted, up) => { air = planted ? 0 : air + step; if (planted) last = up; return last * (1 - smooth(air / FADE)); }; };
  const kept = { left: fades(), right: fades() };
  for (let i = 0; i < count; i++) {
    const now = i < from ? null : placeOf(plan, skeleton, rig, i * step);
    for (const side of sides) {
      const foot = now?.feet[side], behind = foot && (foot.hip.x - foot.ankle.x) * -Math.sin(foot.yaw) + (foot.hip.z - foot.ankle.z) * Math.cos(foot.yaw);
      heels[side].push(kept[side](!foot || foot.planted, foot?.planted && behind > 0 ? HEEL * Math.tanh(more(rig[side], foot) / (.16 * rig.legLength) / Math.tan(HEEL)) * smooth(behind / (.35 * rig.legLength)) : 0));
    }
  }
  plan.heel = Object.fromEntries(sides.map(side => [side, table(calm(heels[side], 4), step)]));
  const need = Array.from({ length: count }, (_, i) => { if (i < from) return 0; const { feet } = placeOf(plan, skeleton, rig, i * step); return Math.max(...sides.map(side => (1 - feet[side].flies) * more(rig[side], feet[side]))); });
  plan.drop = table(calm(widest(need)), step);
  // With the hips that low the shin leans further than an ankle bends, so the
  // heel comes up some more. The toes of a foot in the air hang down as far as
  // the ground lets them.
  const hang = {}, runs = plan.route.kind === 'run';
  for (const side of sides) {
    let flat = 0;
    const keep = fades();
    const { a, b } = rig[side], hangs = Array(count).fill(0), bent = Array.from({ length: count }, (_, i) => {
      if (i < from) return 0;
      const t = i * step, { hip, ankle, planted, pitch, yaw, toeBend, before } = placeOf(plan, skeleton, rig, t).feet[side];
      // A shoe that slides stays on its sole.
      flat = planted && pitch <= .02 && !slips.some(s => s.side === side && t > s.from && t < s.stop + .1) ? flat + step : 0;
      if (!flat && planted) return keep(true, 0);
      const ahead = (hip.x - ankle.x) * -Math.sin(yaw) + (hip.z - ankle.z) * Math.cos(yaw), leans = (up, ahead) => { const far = Math.min(a + b - 1e-4, Math.hypot(up, ahead)); return Math.atan2(ahead, up) + Math.acos(clamp((b * b + far * far - a * a) / (2 * b * far), -1, 1)); };
      const shin = leans(hip.y - ankle.y - plan.drop(t) - GIVE * rig.legLength * plan.read.low(t), ahead);
      if (!planted) {
        const free = ankle.y - (plan.route.ground?.height(ankle.x, ankle.z) ?? 0) - rolled(rig[side], pitch, toeBend).height;
        // The foot of a runner hangs by itself, behind a knee that is bent.
        const own = runs ? Math.max(0, leans(before.hip.y - before.ankle.y, (before.hip.x - before.ankle.x) * -Math.sin(yaw) + (before.hip.z - before.ankle.z) * Math.cos(yaw)) + pitch - ANKLE) : 0;
        hangs[i] = Math.min(1.2 * Math.max(0, shin + pitch - ANKLE - own), Math.max(0, free - .015) / .15);
        return keep(false);
      }
      return keep(true, heels[side][i] + 1.3 * Math.max(0, shin + pitch - ANKLE) * smooth(flat / .15) * smooth(ahead / (.15 * rig.legLength) + 1));
    });
    plan.heel[side] = table(calm(bent.map((x, i) => Math.max(x, heels[side][i])), 6), step);
    hang[side] = table(calm(hangs, 3), step);
  }
  plan.hang = hang;
  plan.knee = untangle(plan, skeleton, rig, from, count, step, calm);
}

// Which way the knees point while one leg goes past the other, so that no leg passes through the other one: of all
// ways through the whole recovery the one that turns them least. Radians outwards, for both sides over time.
function untangle(plan, skeleton, rig, from, count, step, calm) {
  const { turns, clear, far, fast } = PASS, n = turns.length, zero = turns.indexOf(0), room = clear * rig.legLength, lists = { left: Array(count).fill(0), right: Array(count).fill(0) }, frames = [];
  for (let i = Math.max(0, from); i < count; i++) {
    const t = i * step, { p, feet } = placeOf(plan, skeleton, rig, t), down = plan.drop(t) * begun(plan, t) + GIVE * rig.legLength * plan.read.low(t);
    for (const side of sides) lower(rig[side], feet[side], down);
    const [left, right] = sides.map(side => angle => legOf(rig[side], feet[side], p.yaw - sign(side) * angle)), gap = between(left(0), right(0));
    // The legs of a runner go by closer than that anyway.
    const near = gap > room + .02 ? room : Math.min(room, between(...sides.map(side => legOf(rig[side], { ...feet[side], ...feet[side].before }, p.yaw))) - .004);
    if (gap > near + .02) continue;
    const [l, r] = [left, right].map(leg => turns.map(leg));
    frames.push({ i, cost: l.flatMap((a, j) => r.map((b, k) => far * Math.max(0, near - between(a, b)) + turns[j] ** 2 + turns[k] ** 2)) });
  }
  // Runs of moments in which the legs are close, each on its own, from straight knees and back to them.
  for (let first = 0, end; first < frames.length; first = end) {
    end = first + 1; while (end < frames.length && frames[end].i - frames[end - 1].i < 8) end++;
    const run = frames.slice(first, end), ways = [];
    let sum = run[0].cost.map((x, k) => x + PASS.start * (turns[Math.floor(k / n)] ** 2 + turns[k % n] ** 2));
    for (const [j, { i, cost }] of run.entries()) if (j) {
      const reach = fast * (i - run[j - 1].i), next = Array(n * n), from = Array(n * n);
      for (let k = 0; k < n * n; k++) {
        let best = Infinity;
        const a = Math.floor(k / n), b = k % n;
        for (let x = Math.max(0, a - reach); x <= Math.min(n - 1, a + reach); x++) for (let y = Math.max(0, b - reach); y <= Math.min(n - 1, b + reach); y++) {
          const all = sum[x * n + y] + PASS.turn * ((turns[a] - turns[x]) ** 2 + (turns[b] - turns[y]) ** 2);
          if (all < best) { best = all; from[k] = x * n + y; }
        }
        next[k] = best + cost[k];
      }
      sum = next; ways.push(from);
    }
    for (let j = run.length - 1, k = sum.reduce((a, x, i) => x < sum[a] ? i : a, zero * n + zero); j >= 0; j--) { lists.left[run[j].i] = turns[Math.floor(k / n)]; lists.right[run[j].i] = turns[k % n]; if (j) k = ways[j - 1][k]; }
    // Between moments that need nothing the knees keep their way, and before and after they come from straight ahead.
    for (const side of sides) for (let j = 1; j < run.length; j++) for (let i = run[j - 1].i + 1; i < run[j].i; i++) lists[side][i] = lists[side][run[j - 1].i];
    for (const side of sides) for (const [at, way] of [[run[0].i, -1], [run.at(-1).i, 1]]) for (let j = 1; j <= PASS.lead; j++) { const i = at + way * j; if (i >= 0 && i < count && !lists[side][i]) lists[side][i] = lists[side][at] * (1 - smooth(j / PASS.lead)); }
  }
  return Object.fromEntries(sides.map(side => [side, table(frames.length ? calm(lists[side], 2) : lists[side], step)]));
}
// A leg as the lines through thigh, shin and shoe.
function legOf(leg, foot, yaw) {
  const { knee } = legGeometry(leg, foot, yaw), { hip, ankle } = foot, way = Z.clone().applyQuaternion(face(foot.yaw));
  return [[hip.clone().lerp(knee, .45), knee], [knee, ankle], [ankle.clone().addScaledVector(way, -.04), ankle.clone().addScaledVector(way, .16)]];
}
const between = (a, b) => { let least = Infinity; for (const [i, p] of a.entries()) for (const [k, q] of b.entries()) if (i + k > 0) least = Math.min(least, apart(p, q) + (i === 2 || k === 2 ? .015 : 0)); return least; };
// The least distance of two line segments.
function apart([a, b], [c, d]) {
  const u = b.clone().sub(a), v = d.clone().sub(c), w = a.clone().sub(c), uu = u.dot(u), uv = u.dot(v), vv = v.dot(v), uw = u.dot(w), vw = v.dot(w), det = uu * vv - uv * uv;
  let s = det > 1e-9 ? clamp((uv * vw - vv * uw) / det) : 0;
  const t = clamp((uv * s + vw) / vv);
  s = clamp((uv * t - uw) / uu);
  return a.clone().addScaledVector(u, s).distanceTo(c.clone().addScaledVector(v, t));
}

// Nothing gives way before it happens.
const begun = (plan, t) => smooth((t - plan.from) / .12);

const eyesOf = waits => ({ yaw: (waits?.eyes?.yaw ?? 0) / degree, pitch: (waits?.eyes?.pitch ?? 0) / degree });

// Where the walk is at time t, without posing anything: `clock`, the second of
// the route, `alarm`, 0 to 1, how badly the balance is lost, for a face or a cry,
// `eyes`, where somebody who waits looks beyond the turn of the head, for a pose,
// `away`, how far the hips are from the route, and `planted`.
export function sampleBalanceRecovery(plan, t) {
  const time = clamp(t, 0, plan.duration), { read, route } = plan, clock = read.clock(time);
  return { time, clock, still: clamp(read.still(time)), alarm: clamp(read.alarm(time)), eyes: eyesOf(waitAt(plan, time)), away: { x: read.ex(time), z: read.ez(time) }, turn: { x: read.turnX(time), z: read.turnZ(time) },
    planted: Object.fromEntries(sides.map(side => [side, read[side].off(time) < .5 && !route.steps.some(s => s.side === side && clock > s.lift && clock < s.land)])) };
}

// Poses the skeleton at time t, in place of evaluateLocomotionPose(). What goes on
// to move the figure leaves its `bags` for later.
export function evaluateBalanceRecovery(skeleton, plan, t, { bags = true } = {}) {
  const frame = poseRecovery(skeleton, plan, t);
  if (bags) wornLevels.get(skeleton)?.afterWalk?.(frame.striding);
  return frame;
}

function poseRecovery(skeleton, plan, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  grownUp(skeleton, plan.events);
  const pose = t => poseCatch(skeleton, plan, t);
  return plan.carries ? evaluateCarrying(skeleton, plan.carries, clamp(t, 0, plan.duration), { pose, duration: plan.duration, memo: plan.raises ??= [] }) : pose(t);
}

function poseCatch(skeleton, plan, t) {
  const rig = rigFor(skeleton), time = clamp(t, 0, plan.duration), { read, route } = plan;
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw new RangeError('Replan for this skeleton scale');
  const stands = time > plan.from && read.still(time) > 0 && standing(plan, skeleton, rig);
  const walked = poseWalk(skeleton, route, read.clock(time)), told = sampleBalanceRecovery(plan, time);
  if (time <= plan.from) return { ...walked, ...told };
  const now = placeOf(plan, skeleton, rig, time), { p, feet, center, lean, still, waits, alarm } = now, { pelvis, spine, neck, head } = rig, links = linksOf(rig), before = links.map(aim), rests = q => face(p.yaw).multiply(q);
  if (stands) before.forEach((q, i) => q.slerp(rests(stands.links[i]), still));
  const down = plan.drop(time) * begun(plan, time) + GIVE * rig.legLength * read.low(time);
  center.y -= down;
  pelvis.b.position.copy(center).applyMatrix4(new Matrix4().copy(pelvis.b.parent.matrixWorld).invert());
  setWorld(pelvis, tip(lean, HIPS).multiply(hipshot(waits, p.yaw, 1)).multiply(stands ? aim(pelvis).slerp(rests(stands.pelvis), still) : aim(pelvis)));
  for (const side of sides) { lower(rig[side], feet[side], down); poseLeg(rig[side], feet[side], p.yaw - sign(side) * plan.knee[side](time) * begun(plan, time)); }
  spine.forEach((link, i) => setWorld(link, tip(lean, HIPS + (1 - HIPS) * (i + 1) / spine.length).multiply(hipshot(waits, p.yaw, 1 - (1 + WAITS.back) * (i + 1) / spine.length)).multiply(before[i])));
  // The head steadies itself a little late, and bows to look for the floor.
  if (neck && head) {
    const old = Math.max(0, time - LATE), late = { x: read.turnX(old), z: read.turnZ(old) }, ahead = face(p.yaw), nod = rotation(Y, waits?.head?.yaw ?? 0).multiply(rotation(X, read.nod(time) + (waits?.head?.pitch ?? 0)));
    for (const [link, back, share, frame] of [[neck, NECK, .4, before[3]], [head, HEAD, 1, before[4]]]) {
      const left = { x: lean.x - back * late.x, z: lean.z - back * late.z }, bow = ahead.clone().multiply(new Quaternion().slerp(nod, share)).multiply(ahead.clone().invert());
      setWorld(link, tip(left, 1).multiply(bow).multiply(frame));
    }
  }
  const free = sides.filter(side => !plan.busy.includes(side));
  if (stands) for (const side of sides) if (swings(route, side)) {
    const { arm, forearm } = rig[side], [upper, lower] = [arm, forearm].map((link, i) => aim(link).slerp(rests(stands.arms[side][i]), still));
    carryArm(skeleton, side, arm, upper);
    setWorld(forearm, lower);
  }
  for (const side of free) throwArm(skeleton, rig, side, p.yaw, now, Object.fromEntries(['out', 'ahead', 'bend', 'held'].map(key => [key, read[side][key](time)])));
  if (alarm > .02) spreadHands(skeleton, free, .8 * smooth((alarm - .02) / .68));
  plan.room?.pose(skeleton, plan, time, p.yaw, center);
  pelvis.b.updateWorldMatrix(true, true);
  return { ...walked, ...told, feet, pelvis: center, lean: { x: lean.x / degree, z: lean.z / degree } };
}

const swings = ({ armSwing }, side) => armSwing !== false && armSwing?.[side] !== false;

const linksOf = ({ spine, neck, head }) => [...spine, neck, head].filter(Boolean);
// How trunk and arms are at the end of the walk, against the way the person faces.
function standing(plan, skeleton, rig) {
  if (plan.stands) return plan.stands;
  const { yaw } = poseWalk(skeleton, plan.route, plan.route.duration), own = link => face(-yaw).multiply(aim(link));
  return plan.stands = { pelvis: own(rig.pelvis), links: linksOf(rig).map(own), arms: Object.fromEntries(sides.map(side => [side, [rig[side].arm, rig[side].forearm].map(own)])) };
}

// An arm goes out, ahead and bends from where the walk has it. It hangs down
// from a trunk that leans, unless a push presses it to the ribs. Hands that come up in
// front stay `APART`, and an elbow keeps up to `BENT` of what it had, in radians.
const APART = .3, BENT = 40 * degree;
function throwArm(skeleton, rig, side, yaw, { lean, alarm }, { out, ahead, bend, held }) {
  const { arm, forearm } = rig[side], k = sign(side), way = face(yaw), own = way.clone().invert();
  const upper = aim(arm), lower = aim(forearm), local = upper.clone().invert().multiply(lower);
  // A frightened arm gives up the swing of the walk, and the bent elbow of a run.
  const swung = new Vector3(0, -1, 0).applyQuaternion(upper).applyQuaternion(own), gives = smooth(1.4 * alarm) * (1 - held);
  ahead -= .65 * gives * Math.atan2(swung.z, -swung.y);
  // On the high side the trunk is in the way of an arm that would hang straight down.
  const low = new Vector3(lean.x, 0, lean.z).applyQuaternion(own), hung = new Vector3(k * low.x > 0 ? low.x : 0, 0, low.z).applyQuaternion(way), raised = smooth(ahead / 1.2), hangs = tip(hung, -.55 * (1 - held) * (1 - raised)), turned = hangs.multiply(way).multiply(rotation(Y, k * APART * raised)).multiply(rotation(Z, k * out)).multiply(rotation(X, -ahead)).multiply(own).multiply(upper);
  carryArm(skeleton, side, arm, turned);
  setWorld(forearm, turned.clone().multiply(rotation(X, gives * Math.max(0, new Vector3(0, -1, 0).angleTo(new Vector3(0, -1, 0).applyQuaternion(local)) - BENT) - Math.max(-.15, bend))).multiply(local));
}

// How far a hand bends back at the wrist when somebody is frightened.
const WRIST = 32 * degree;

// Fingers open and spread with the fright, and the hands bend back.
function spreadHands(skeleton, free, share) {
  for (const side of free) {
    const fingers = skeleton.bones.filter(b => /^(thumb|index|middle|ring|pinky)_/.test(b.name) && b.name.endsWith('_' + side[0])), free = fingers.map(b => b.quaternion.clone());
    solveFingerGrasp(skeleton, side, 'open_support');
    fingers.forEach((b, i) => b.quaternion.slerpQuaternions(free[i], b.quaternion.clone(), share));
    const { hand: bone, palm: { along, normal } } = handModel(skeleton, side), hangs = bone.quaternion.clone();
    bone.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3().crossVectors(normal, along).normalize(), WRIST * share));
    lend(skeleton, [bone, ...fingers], [hangs, ...free]);
  }
}
