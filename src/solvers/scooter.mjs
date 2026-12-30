// A person on an electric scooter: one foot ahead of the other on the deck, knees
// that take up the road, the lean into a bend, kicks along the ground and a stop
// with one foot down. A function of time. Metres, seconds; radians, but degrees in
// options and pose entries. Method and sources: docs/vehicles.md.
import { Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { EARTH_GRAVITY, weightOf } from '../shared/gravity.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { barFrame, leverAt, readEScooter } from '../shared/vehicle.mjs';
import { barTurn, fitBar, onBar } from './bar-grip.mjs';
import { elbowAt } from './car-hands.mjs';
import { X, Y, Z, at, clamp, degree, dressUp, hipsAt, legsTo, mix, placeFeet, rotation, shoe, sides, sign, smooth, takeAlong, vec } from './car-seat.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { rigFor } from './locomotion-rig.mjs';
import { blur, above } from './push-plan.mjs';
import { table } from './rolling.mjs';

const HZ = 120;
const ramp = (t, a, b) => b > a ? smooth((t - a) / (b - a)) : Number(t >= b);
// Where the middle of each foot is on the deck, and how far its toes turn out.
const STAND = { front: { z: .115, yaw: 16 }, rear: { z: -.155, yaw: 40 } };
// Bend of the knees at rest.
const KNEES = 17;
// How far the pelvis drops on the side of the foot on the ground.
const LIST = 9;
// How far the hips go back over a bent knee, so that the arms have room.
const SET = .055;
// A kick: the foot lands so far ahead of the middle of the deck, and so far to its
// side. It drives for `drive` seconds at most, along `reach` of ground.
const KICK = { ahead: .14, aside: .062, drive: .44, reach: .66, lift: .075, swing: .52 };
// How hard the motor pulls and the brakes hold, and what rolling costs, in m/s²
// on Earth. With less weight on it a tyre or a shoe grips the road less.
const PULL = 1.1, BRAKE = 1.7, ROLL = .12;
// The pelvis on its knees, for bumps: cycles per second and damping.
const KNEE = { rate: 2 * Math.PI * 1.5, damping: .55 };

// Measures an adult for a scooter and fits both hands to its grips. `front` is the
// foot that stands ahead; the other one kicks.
export function fitScooterRider(human, options = {}, { front = 'left' } = {}) {
  if (!sides.includes(front)) throw RangeError('Expected left or right as the foot in front');
  const scooter = readEScooter(options);
  adultsOnly(human, 'Riding an e-scooter');
  const rig = rigFor(human.skeleton), { bones, skeleton } = human, rear = front === 'left' ? 'right' : 'left';
  human.setPose({});
  const middle = () => at(bones.thigh_l).add(at(bones.thigh_r)).multiplyScalar(.5), rider = { human, scooter, rig, scale: rig.scale, front, rear, k: sign(rear), high: middle().y, soles: Object.fromEntries(sides.map(s => [s, shoe(rig[s])])) };
  // Each foot stands with the middle of its sole over the middle of the deck.
  rider.deck = {};
  for (const [side, { z, yaw }] of [[front, STAND.front], [rear, STAND.rear]]) {
    const { heel, ball } = rider.soles[side], out = -sign(side) * yaw * degree, half = heel.clone().add(ball).multiplyScalar(.5).applyQuaternion(rotation(Y, -out)), long = clamp(rider.scale, .9, 1.1);
    rider.deck[side] = { ankle: new Vector3(-half.x, scooter.deck.top - Math.min(heel.y, ball.y), z * long - half.z), pitch: 0, yaw: out, toeBend: 0 };
  }
  const leg = rig[front], bent = Math.sqrt(leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(KNEES * degree));
  rider.reach = Object.fromEntries(sides.map(s => [s, rig[s].a + rig[s].b]));
  rider.hip = new Vector3(0, 0, -.045);
  rider.hip.y = Math.min(...sides.map(s => { const a = rider.deck[s].ankle; return a.y + Math.sqrt(bent ** 2 - (a.z - rider.hip.z) ** 2 - .008); }));
  // The hands on the grips, with the wrist as straight as the arm lets it be.
  const { bar, grip } = { bar: barFrame(scooter), grip: scooter.bar };
  rider.grips = {};
  for (const side of sides) {
    const own = rider.grips[side] = { ...fitBar(skeleton, side, grip.grip), k: sign(side), x: sign(side) * (grip.half - grip.length / 2) };
    own.brakes = (grip.lever === side);
    poseRider(rider, still(rider));
    const shoulder = at(bones['upperarm_' + side[0]]);
    let best = Infinity;
    for (let tip = -45; tip <= 50; tip += 5) for (const swing of [20, 35, 50]) {
      const goal = gripAt(rider, own, 0, tip * degree), arm = solveHandChain(skeleton, side, { ...goal, elbowPole: elbowAt(shoulder, goal.position, swing * degree, own.k), elbowFixed: true }, { spine: false }), cost = 6 * arm.orientationError + 40 * arm.positionError + arm.wristFlex ** 2 + 2 * arm.wristDeviation ** 2 + .3 * (swing / 57 - .6) ** 2;
      if (cost < best) { best = cost; own.tip = tip * degree; own.swing = swing * degree; }
    }
    if (own.brakes) own.pull = leverGrip(rider, own);
  }
  rider.bar = bar;
  human.setPose({});
  return rider;
}

// Where a hand is on its grip with the bar turned by `steer`, in the frame of the
// scooter. `tip` turns the hand round the grip, with the wrist up for a positive one.
function gripAt({ scooter }, own, steer, tip = own.tip, held = own.held) {
  const { at: foot, axis, bar } = barFrame(scooter), turn = new Quaternion().setFromAxisAngle(vec(axis), -steer), spot = vec(bar).add(new Vector3(own.x, 0, 0)).sub(vec(foot)).applyQuaternion(turn).add(vec(foot));
  return onBar({ held }, spot, turn.multiply(barTurn(X, new Vector3(0, -Math.cos(tip), Math.sin(tip)))));
}

// Two fingers on the lever, with the wrist a little higher, while the others hold on.
const LEVER = { pull: .7, tip: 14 * degree };
function leverGrip({ human, scooter }, own) {
  const { a, b, radius } = leverAt(scooter, LEVER.pull), into = barTurn(X, new Vector3(0, -Math.cos(LEVER.tip), Math.sin(LEVER.tip))).invert(), local = p => vec(p).sub(new Vector3(own.x, 0, 0)).applyQuaternion(into).toArray();
  return fitBar(human.skeleton, own.side, scooter.bar.grip, { lever: { a: local(a), b: local(b), radius } }).lever;
}

const still = rider => ({ hips: rider.hip.clone(), yaw: 17 * rider.k, lean: 5, side: 0, twist: 0, head: {}, feet: rider.deck });
// The body over the deck, in the frame of the scooter.
function poseRider(rider, { hips, yaw, lean, side, twist, head, feet, list = 0, gaze }) {
  hipsAt(rider, hips, { root: { yaw: yaw * degree }, ...gaze && { gaze: { target: gaze, headWeight: 0 } }, joints: { pelvis: { lean: .55 * lean + 2, side: list }, spine: { lean, side, twist }, head: { pitch: -lean + (head.pitch ?? 0), yaw: head.yaw ?? 0, tilt: head.tilt ?? 0 }, ...legsTo(rider, hips, yaw, feet),
    ...Object.fromEntries(['l', 'r'].flatMap(s => [['shoulder_' + s, { raise: 38, abduct: 12 }], ['elbow_' + s, { flex: 55 }]])) } });
}

// Plans a ride. `speed` is the speed at the start and `cruise` the one the motor
// goes up to from `throttle` on. `pushes` are the times at which the foot meets the
// ground, `turns` { time, seconds, radius } with a positive radius to the right,
// `bumps` { time, height, length } and `brake` { time, to } with the speed to come
// down to. A foot stands on the ground while the scooter does.
export function planScooterRide(rider, options = {}) {
  expectOptions(options, ['duration', 'speed', 'cruise', 'throttle', 'pushes', 'turns', 'bumps', 'brake', 'position', 'yaw'], 'option for a ride');
  const { duration = 6, speed = 4.5, cruise = speed || 4.5, pushes = [], throttle = speed ? 0 : (pushes.at(-1) ?? .2) + .5, turns = [], bumps = [], brake, position = {}, yaw = 0 } = options, { scooter, k, scale } = rider;
  const g = weightOf(rider.human), heavy = g / EARTH_GRAVITY, grip = Math.min(1, heavy);
  if (!g) throw RangeError('A scooter needs gravity that holds it on the road');
  expectNumbers({ duration, speed, cruise, throttle, yaw }, 'the ride');
  if (!(duration > 0 && duration <= 600) || speed < 0 || speed > 8.5 || cruise < 0 || cruise > 8.5) throw RangeError('Expected a duration of up to 600 s and a speed from 0 to 8.5 m/s');
  for (const p of pushes) if (!(p >= .3 || !speed && p >= 0)) throw RangeError('The first push needs .3 s before it');
  for (let i = 1; i < pushes.length; i++) if (pushes[i] - pushes[i - 1] < .85) throw RangeError('Leave .85 s from one push to the next');
  // Along the road: the speed, the way, the bend and where all that leads.
  const n = Math.ceil(duration * HZ) + 1, dt = 1 / HZ, v = [], s = [], kicks = pushes.map(time => ({ time }));
  let now = speed, gone = 0;
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    v.push(now); s.push(gone);
    let a = now > .02 ? -ROLL * heavy : 0;
    for (const kick of kicks) if (t >= kick.time && kick.end === undefined) {
      kick.way ??= gone;
      if (t - kick.time >= KICK.drive || gone - kick.way >= KICK.reach * scale) { kick.end = t; kick.far = gone - kick.way; } else a += grip * (now < .4 ? 2.6 : 3) * Math.sin(Math.PI * clamp((t - kick.time) / KICK.drive, 0, 1));
    }
    if (t >= throttle && !(brake && t >= brake.time) && now < cruise) a = Math.min(grip * PULL * ramp(t, throttle, throttle + .5), 3 * (cruise - now));
    if (brake && t >= brake.time && now > (brake.to ?? 0)) a = -grip * BRAKE * ramp(t, brake.time, brake.time + .3) * Math.min(1, .25 + (now - (brake.to ?? 0)) / .8);
    now = Math.max(brake && t >= brake.time ? brake.to ?? 0 : 0, now + a * dt);
    if (brake && t >= brake.time && now < .03 && !brake.to) now = 0;
    gone += now * dt;
  }
  for (const kick of kicks) if (kick.end === undefined) throw RangeError(`The push at ${kick.time} s does not end within the ride`);
  const bend = t => turns.reduce((sum, { time, seconds = 2, radius }) => sum + ramp(t, time, time + .7) * (1 - ramp(t, time + seconds, time + seconds + .7)) / radius, 0);
  for (const { radius } of turns) if (!(Math.abs(radius) >= 1.2)) throw RangeError('Expected a radius of at least 1.2 m');
  const curve = v.map((_, i) => bend(i * dt)), fall = curve.map((c, i) => Math.atan(v[i] ** 2 * c / g));
  if (Math.max(...fall.map(Math.abs)) > 27 * degree) throw RangeError('This bend is too tight for this speed: the scooter would lean by more than 27°');
  const x = [], z = [], turn = [];
  let [px, pz, angle] = [position.x ?? 0, position.z ?? 0, yaw];
  for (let i = 0; i < n; i++) { x.push(px); z.push(pz); turn.push(angle); const next = v[i] * dt; angle += curve[i] * next / 2; px -= Math.sin(angle) * next; pz += Math.cos(angle) * next; angle += curve[i] * next / 2; }
  // The road under each wheel, and the pelvis that the knees keep level.
  const bump = bumps.map(({ time, height = .02, length = .35 }) => ({ from: s[Math.min(n - 1, Math.round(time * HZ))], height, length })), road = way => bump.reduce((sum, { from, height, length }) => sum + (way > from && way < from + length ? height * Math.sin(Math.PI * (way - from) / length) ** 2 : 0), 0);
  const base = scooter.wheels.front - scooter.wheels.rear, front = s.map(way => road(way + scooter.wheels.front)), rear = s.map(way => road(way + scooter.wheels.rear)), heave = front.map((f, i) => mix(rear[i], f, -scooter.wheels.rear / base)), tilt = front.map((f, i) => Math.atan2(f - rear[i], base)), ride = [], push = [];
  let y = 0, vy = 0, lean = 0, vl = 0;
  for (let i = 0; i < n; i++) {
    ride.push(y - heave[i]); push.push(lean);
    const was = heave[Math.max(0, i - 1)], a = -(KNEE.rate ** 2) * (y - heave[i]) - 2 * KNEE.damping * KNEE.rate * (vy - (heave[i] - was) / dt);
    vy += a * dt; y += vy * dt;
    // The trunk leans into the pull of the motor and back against the brake.
    const pull = i && i < n - 1 ? (v[i + 1] - v[i - 1]) / (2 * dt) : 0;
    vl += (-81 * (lean - clamp(pull, -2.4, 2.4) / g) - 2 * .8 * 9 * vl) * dt; lean += vl * dt;
  }
  const read = Object.fromEntries(Object.entries({ x, z, turn, fall: blur(fall, 14), curve: blur(curve, 8), way: s, speed: v, heave, tilt, ride, push }).map(([key, list]) => [key, table(list, dt)]));
  const plan = { rider, duration, options, read, kicks, brake, rest: [] };
  // A foot is on the ground while the scooter stands, and for the last bit of way.
  const stop = brake && !brake.to ? v.findIndex((u, i) => i * dt > brake.time && u < .35) : -1;
  if (!speed) plan.rest.push({ from: -1, to: kicks.length ? kicks[0].time : throttle + .15 });
  if (stop >= 0) plan.rest.push({ from: stop * dt, to: Infinity });
  plan.steps = stepsOf(plan);
  // How low the hips have to be for the foot on the ground, looked at ahead of time.
  const down = [], m = Math.ceil(duration * 30) + 1;
  for (let i = 0; i < m; i++) down.push(lowering(plan, i / 30));
  plan.low = table(above(down, 3), 1 / 30);
  return plan;
}

// Where the scooter stands in the world at a moment, with its lean.
function placeAt({ read, rider: { scooter } }, t) {
  const roll = read.fall(t), q = new Quaternion().setFromAxisAngle(Y, -read.turn(t)).multiply(new Quaternion().setFromAxisAngle(X, -read.tilt(t))).multiply(new Quaternion().setFromAxisAngle(Z, roll));
  return { position: new Vector3(read.x(t), read.heave(t) + scooter.wheels.width * .5 * Math.abs(Math.sin(roll)) * .5, read.z(t)), quaternion: q };
}
const within = ({ position, quaternion }, p) => p.clone().sub(position).applyQuaternion(quaternion.clone().invert());

// The contacts of the foot that kicks: each a place in the world, from and to.
function stepsOf(plan) {
  const { rider, kicks, rest } = plan, { scooter, rear, k, soles, scale } = rider, aside = scooter.deck.width / 2 + KICK.aside + Math.abs(soles[rear].ball.x), steps = [];
  const spot = (t, ahead, wide) => { const p = placeAt(plan, t); return new Vector3(k * (aside + wide), 0, ahead).applyQuaternion(p.quaternion).add(p.position).setY(0); };
  const yaw = t => plan.read.turn(t);
  for (const { from, to } of rest) steps.push({ from, to, ball: spot(Math.max(0, from), from < 0 ? .1 * scale : .16 * scale, .075), yaw: yaw(Math.max(0, from)), stands: true });
  for (const [i, kick] of kicks.entries()) {
    const first = !i && steps[0]?.from < 0 ? steps[0] : null;
    // The first push goes off from where the foot already stands.
    if (first) { first.to = kick.end; first.stands = false; first.push = kick.time; } else steps.push({ from: kick.time, to: kick.end, push: kick.time, ball: spot(kick.time, KICK.ahead * scale + soles[rear].ball.z * .5, 0), yaw: yaw(kick.time) });
  }
  return steps.sort((a, b) => a.from - b.from);
}

// The foot that kicks, in the frame of the scooter: on the ground, on the deck or
// between them. `down` is 1 while it bears on the ground.
function kickFoot(plan, t) {
  const { rider: { rig, rear, k, soles, deck }, steps, read } = plan, on = deck[rear];
  const ground = (step, t) => {
    const place = placeAt(plan, t), up = mix(step.stands || step.from < 0 ? -24 : -9, -48, ramp(t, step.push === undefined ? Infinity : mix(step.push, step.to, .3), step.to + .02)), pitch = up * degree, yaw = (step.stands || step.from < 0 ? 12 : 5) * k * -degree;
    // The toes lie on the road, and the heel comes up round the joint behind them.
    const { ball } = rig[rear], out = yaw + step.yaw - read.turn(t), ankle = within(place, step.ball.clone()).add(new Vector3(0, ball.y - soles[rear].ball.y, 0)).sub(ball.clone().applyQuaternion(rotation(Y, -out).multiply(rotation(X, -pitch))));
    // The road stays level under a scooter that leans.
    const foot = { ankle, pitch, yaw: out, toeBend: -pitch };
    foot.lay = place.quaternion.clone().invert().multiply(new Quaternion().setFromAxisAngle(Y, -read.turn(t)));
    return foot;
  };
  const now = steps.find(s => t >= s.from && t <= s.to);
  if (now) return { ...ground(now, t), down: 1 };
  const before = steps.findLast(s => s.to < t), after = steps.find(s => s.from > t), blend = (a, b, u, high, wide) => {
    const w = smooth(u), arc = Math.sin(Math.PI * clamp(u, 0, 1));
    return { ankle: a.ankle.clone().lerp(b.ankle, w).add(new Vector3(k * wide * arc, high * arc, 0)), pitch: mix(a.pitch, b.pitch, w) - .25 * arc * (a.pitch < -.2 ? 1 : 0), yaw: mix(a.yaw, b.yaw, w), toeBend: mix(a.toeBend, b.toeBend, smooth(3 * u)), down: 0 };
  };
  // Follow through behind the supporting hip. A push from rest covers less
  // ground than a running kick. Let the knee fold on the return to the deck.
  const thrown = (a, u) => {
    const back = Math.sin(Math.PI * clamp(u / .8, 0, 1)) ** 2;
    const reach = plan.rider.reach[rear], stride = mix(.29, .52, ramp(read.speed(before.to), .6, 1.6));
    a.ankle.z = mix(a.ankle.z, Math.min(a.ankle.z, plan.rider.hip.z - stride * reach), back);
    a.ankle.y += .045 * back;
    a.pitch -= .3 * back;
    return a;
  };
  // From one kick straight to the next, or by way of the deck.
  if (before && after && after.from - before.to < 1.15) { const u = (t - before.to) / (after.from - before.to); return thrown(blend(ground(before, before.to), ground(after, after.from), u, KICK.lift, .015), u); }
  if (before && t < before.to + KICK.swing) { const u = (t - before.to) / KICK.swing, a = ground(before, before.to); return thrown(blend(a, on, u, .07, .03), u); }
  if (after && t > after.from - KICK.swing) { const u = (t - after.from + KICK.swing) / KICK.swing; return blend(on, ground(after, after.from), u, .05, .05); }
  return { ...on, down: 0 };
}

// How far the hips go down so that a foot reaches the ground.
function lowering(plan, t) {
  const { rider } = plan, { rear, rig, hip, reach, k } = rider, foot = kickFoot(plan, t), leg = rig[rear], from = hip.x + k * .02 + leg.offset.x;
  const flat = Math.hypot(foot.ankle.x - from, foot.ankle.z - hip.z + SET - .12 * plan.read.push(t)), high = foot.ankle.y + Math.sqrt(Math.max(.05, (.98 * reach[rear]) ** 2 - flat ** 2));
  return Math.max(0, hip.y - high - Math.abs(leg.offset.x) * Math.sin(LIST * degree));
}

// Poses the rider at a moment. Returns the state for `moveEScooter`, with `feet`,
// `hands`, `speed` and `lean`.
export function evaluateScooterRide(rider, plan, seconds) {
  if (!Number.isFinite(seconds)) throw TypeError('Expected time in seconds');
  if (plan.rider !== rider) throw RangeError('This plan was made for another rider');
  adultsOnly(rider.human, 'Riding an e-scooter');
  const { human, scooter, front, rear, k, deck, hip } = rider, { bones, skeleton } = human, { read, options: { brake } } = plan, t = clamp(seconds, 0, plan.duration), place = placeAt(plan, t), roll = read.fall(t), base = scooter.wheels.front - scooter.wheels.rear, curve = read.curve(t), speed = read.speed(t);
  // The bar turns by what the bend asks for, and never holds quite still.
  const steer = Math.atan(base * curve) / Math.cos(scooter.stem.rake * degree) + .012 * Math.sin(2.1 * t) * Math.exp(-speed / 3) * ramp(speed, 0, .8);
  const foot = kickFoot(plan, t), feet = { [front]: { ...deck[front] }, [rear]: foot }, low = plan.low(t), away = clamp(low / .12, 0, 1), pull = read.push(t), braking = brake ? ramp(t, brake.time - .25, brake.time + .1) * ramp(speed, 0, .6) : 0;
  const hips = hip.clone().add(new Vector3(k * .02 * away - Math.sin(roll) * .02, read.ride(t) - low - .035 * braking, -SET * away + .12 * pull - .085 * braking)), leg = rider.rig[front], span = hips.distanceTo(deck[front].ankle);
  if (span > .985 * (leg.a + leg.b)) hips.y -= span - .985 * (leg.a + leg.b);
  // The pelvis opens to the side of the foot behind and squares up for a kick.
  const yaw = mix(17, 3, away) * k, lean = 5 + 4 * away + mix(55, 27, away) * pull + 4 * braking, ahead = -clamp(150 * curve, -26, 26);
  poseRider(rider, { hips, yaw, lean, side: k * away, list: LIST * k * away, twist: -.75 * yaw, feet, head: { yaw: ahead - .25 * yaw, pitch: 2, tilt: .6 * roll / degree }, gaze: hips.clone().add(new Vector3(9 * Math.sin(ahead * degree), .1, 9 * Math.cos(ahead * degree))) });
  placeFeet(rider, null, feet, { [front]: mix(9, 5, away), [rear]: mix(20, 6, away) });
  const hands = {};
  for (const side of sides) {
    const own = rider.grips[side], press = own.brakes ? braking : 0, goal = gripAt(rider, own, steer, mix(own.tip, LEVER.tip, press)), shoulder = at(bones['upperarm_' + side[0]]);
    hands[side] = { ...solveHandChain(skeleton, side, { ...goal, elbowPole: elbowAt(shoulder, goal.position, own.swing, own.k), elbowFixed: true }, { spine: false }), held: 1 };
    own.model.apply(press && own.pull ? own.held.values.map((v, i) => mix(v, own.pull.values[i], press)) : own.held.values);
  }
  human.root.updateMatrixWorld(true);
  dressUp(rider);
  takeAlong(human, place);
  const spin = read.way(t) / scooter.wheels.radius;
  return { time: t, ...place, steer, spin: { front: spin, rear: spin }, brake: LEVER.pull * braking, feet, hands, speed, lean: roll, down: foot.down };
}
