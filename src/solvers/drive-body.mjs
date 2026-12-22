// The person who drives: hands on the joystick or the tiller, a trunk that
// follows the bar and gives with the ride, a head that turns to where the way
// goes. Metres, seconds, radians, degrees in pose entries. Method: docs/driving.md.
import { Quaternion, Vector3 } from 'three';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { SWIVEL, gripBar, gripStick, handTurn } from './control-grip.mjs';
import { readVehicle, sampleDrive } from './drive.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { handSkin, patch, patchPoint, poseSkin } from './hand-contact.mjs';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';
import { X, Y, Z, rotation } from './locomotion-rig.mjs';
import { blur } from './push-plan.mjs';
import { carryRider, fitRider, planRide } from './ride.mjs';
import { table } from './rolling.mjs';

const sides = [['left', 1], ['right', -1]];
const at = b => b.getWorldPosition(new Vector3());
// Share of an arm that a hand on the bar may use before the trunk comes along,
// and the most that it can.
const REACH = { easy: .9, most: .985 };
// The palm turns back on the grip as the bar comes round, by half as much.
const swivelFor = (k, tiller) => k * clamp(-.5 * k * tiller, 0, SWIVEL * degree);
// So much further than asked a hand has to be able to follow the bar, because
// the trunk sways and turns to look.
const SPARE = 3 * degree;
// Trunk and head on the way round, in degrees.
const TURN = { trunk: 32, head: 60 };

// A seated driver for one figure. `seat` is a drive plan, or { aid, roles } of
// one. `limits` are the furthest that this person leans forward and twists.
export function fitDriver(human, { aid, roles }, { slouch = aid.joystick ? .6 : .35, back = 8, forward = aid.tiller ? .06 : 0, limits: { lean = 24, twist = 32 } = {} } = {}) {
  const vehicle = readVehicle(aid), { joystick, tiller, seat, contacts } = aid, rest = seat.arms ? 'armrests' : 'lap';
  const fit = fitRider(human, forward ? { ...aid, contacts: { ...contacts, back: [contacts.back[0], contacts.back[1], contacts.back[2] + forward] } } : aid, { slouch, back, hands: { left: rest, right: rest } }), { bones, skeleton } = human;
  const scale = bones.hand_l.getWorldScale(new Vector3()).x, hands = {};
  for (const [side, k] of sides) {
    const target = fit.rests[side][fit.hold[side]], model = handModel(skeleton, side), skin = handSkin(skeleton, side), { role, grip } = roles[side];
    solveFingerGrasp(skeleton, side, target.grasp);
    const own = { k, model, skin, role, shoulder: at(bones['upperarm_' + side[0]]), arm: (bones['lowerarm_' + side[0]].position.length() + bones['hand_' + side[0]].position.length()) * scale,
      rest: { position: target.position, turn: handTurn(model, target.fingerDir, target.palmNormal), values: model.measure(), pole: target.elbowPole } };
    hands[side] = own;
    if (role === 'rests') continue;
    if (!skin) throw RangeError('This figure has no hands that can hold a control');
    if (joystick) {
      own.grip = gripStick(skin, joystick, grip, scale);
      // A knob is round, so the whole hand may stand at any angle to it.
      own.hold = (control, yaw = own.yaw ?? 0) => {
        const c = Math.cos(yaw), s = Math.sin(yaw), g = own.grip.at({ forward: control.forward * c + control.right * s, right: control.right * c - control.forward * s }), q = rotation(Y, -yaw);
        return { position: g.position.applyQuaternion(q).add(new Vector3(...joystick.at)), turn: q.multiply(g.turn), values: g.values };
      };
    } else {
      const { x, y, z } = tiller.grips, { lever } = tiller, middle = new Vector3(k * x, y, z), axle = new Vector3(...tiller.at), axis = new Vector3(0, Math.cos(tiller.rake * degree), -Math.sin(tiller.rake * degree));
      own.grip = gripBar(skin, tiller.grips, lever && { pivot: [k * (lever.at[0] - x), lever.at[1] - y, lever.at[2] - z], pad: [k * (lever.at[0] + lever.pad[0] - x), lever.at[1] + lever.pad[1] - y, lever.at[2] + lever.pad[2] - z], turn: lever.turn }, scale);
      own.hold = (control, swivel = own.swivel?.(control.tiller) ?? swivelFor(k, control.tiller)) => {
        const g = own.grip.at(control, swivel), q = rotation(axis, -control.tiller);
        return { position: g.position.add(middle).sub(axle).applyQuaternion(q).add(axle), turn: q.multiply(g.turn), values: g.values };
      };
    }
  }
  const driver = { human, aid, roles, vehicle, fit, hands, scale, limits: { lean, twist } };
  driver.trunk = reachWith(driver);
  easeWrists(driver);
  if (joystick && seat.arms) layForearm(driver);
  human.setPose(fit.pose);
  return driver;
}

// An arm on the armrest keeps its elbow there. One on a bar lets it hang.
const poleFor = ({ aid, hands }, side, shoulder, share = 1) => hands[side].rest.pole.clone().lerp(aid.tiller ? shoulder.clone().add(new Vector3(.3 * hands[side].k, -.55, -.1)) : hands[side].rest.pole, smooth(share));

// How the hand stands on its control where the wrist has the easiest time: one
// angle round a knob, and for a bar one for every angle of it.
function easeWrists(driver) {
  const { human, aid, hands } = driver, { bones, skeleton } = human, none = { left: 1, right: 1 };
  let miss = 0;
  const effort = (side, control, angle) => {
    const goal = hands[side].hold(control, angle), arm = solveHandChain(skeleton, side, { position: goal.position, quaternion: goal.turn, elbowPole: poleFor(driver, side, at(bones['upperarm_' + side[0]])) }, { spine: false });
    miss = arm.orientationError;
    return 60 * miss + arm.wristDeviation ** 2 + .3 * arm.wristFlex ** 2;
  };
  const active = sides.filter(([side]) => hands[side].hold);
  if (aid.joystick) for (const [side] of active) {
    human.setPose(driverPose(driver, { control: {}, held: none }));
    const tilts = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([forward, right]) => ({ forward, right })), angles = Array.from({ length: 19 }, (_, i) => (5 * i - 45) * degree);
    const costs = angles.map(a => tilts.reduce((sum, c) => sum + effort(side, c, a), 0) + a * a);
    hands[side].yaw = angles[costs.indexOf(Math.min(...costs))];
  } else {
    const n = 24, most = aid.tiller.turn * degree, angles = Array.from({ length: 9 }, (_, i) => i / 8 * SWIVEL * degree), [found, near] = [0, 1].map(() => Object.fromEntries(active.map(([side]) => [side, []])));
    for (let i = 0; i <= n; i++) {
      const tiller = most * (2 * i / n - 1);
      human.setPose(driverPose(driver, { control: { tiller }, held: none }));
      for (const [side, k] of active) {
        const wish = swivelFor(k, tiller), costs = angles.map(a => effort(side, { tiller, lever: 0 }, k * a) + .3 * (k * a - wish) ** 2), best = k * angles[costs.indexOf(Math.min(...costs))];
        effort(side, { tiller, lever: 0 }, best);
        found[side].push(best); near[side].push(miss);
      }
    }
    for (const [side] of active) { const read = table(blur(found[side], 2), 2 * most / n); hands[side].swivel = tiller => read(tiller + most);
      // Where the wrist cannot follow either, this hand lets go and the other steers.
      const wrist = table(near[side], 2 * most / n, { smooth: false }), arm = driver.trunk.keeps[side]; driver.trunk.keeps[side] = tiller => arm(tiller) && wrist(tiller + most + Math.sign(tiller) * SPARE) < 1.5 * degree; }
  }
}

// People lean on the armrest they drive from, until the forearm lies on it.
function layForearm(driver) {
  const { human, aid, roles, hands, trunk } = driver, [side, k] = sides.find(([name]) => roles[name].role === 'drives'), { bones, skeleton } = human, plain = trunk.side;
  let lean = 0;
  for (let round = 0; round < 4; round++) {
    human.setPose(driverPose(driver, { control: {}, held: { left: 1, right: 1 } }));
    const goal = hands[side].hold({ forward: 0, right: 0 });
    solveHandChain(skeleton, side, { position: goal.position, quaternion: goal.turn, elbowPole: poleFor(driver, side, at(bones['upperarm_' + side[0]])) }, { spine: false });
    lean = clamp(lean + 220 * (at(bones['lowerarm_' + side[0]]).y - aid.seat.arms.y - FOREARM * driver.scale), 0, 6);
    trunk.side = angle => plain(angle) + k * lean;
  }
}
// From the armrest up to the middle of the elbow.
const FOREARM = .045;

// How far the trunk leans and twists for every angle of the control, so that
// both arms reach, and where one of them has to let go.
function reachWith({ human, aid, fit, hands, limits }) {
  const { bones } = human, both = sides.map(([side]) => side), active = both.filter(side => hands[side].hold), names = ['lean', 'twist', 'side'], step = 8, { tiller } = aid;
  const measure = add => {
    const { joints } = fit.pose, spine = { ...joints.spine };
    for (const k in add) spine[k] = (spine[k] ?? 0) + add[k];
    human.setPose({ ...fit.pose, joints: { ...joints, spine } });
    return Object.fromEntries(both.map(side => [side, at(bones['upperarm_' + side[0]])]));
  };
  const zero = measure({}), slopes = names.map(name => { const p = measure({ [name]: step }); return Object.fromEntries(both.map(side => [side, p[side].sub(zero[side]).divideScalar(step)])); });
  human.setPose(fit.pose);
  // The least movement of the trunk that brings the shoulders near enough.
  const steer = angle => find(active.map(side => ({ side, wrist: hands[side].hold({ tiller: angle, lever: 0, forward: 0, right: 0 }).position })), [0, 0, 0]);
  const find = (goals, wish) => {
    const x = wish.slice(), give = [9, 9, 4];
    const gap = ({ side, wrist }, twist = 0) => { const p = zero[side].clone().addScaledVector(slopes[1][side], twist); names.forEach((_, i) => p.addScaledVector(slopes[i][side], x[i])); const d = wrist.clone().sub(p); return { d, over: d.length() - REACH.easy * hands[side].arm }; };
    for (let round = 0; round < 60; round++) {
      const g = names.map((_, i) => (x[i] - wish[i]) / give[i] ** 2), h = names.map((_, i) => 1 / give[i] ** 2);
      for (const goal of goals) {
        const { d, over } = gap(goal);
        if (over <= 0) continue;
        const u = d.normalize(), w = 1 / .008 ** 2;
        names.forEach((_, i) => { const j = -u.dot(slopes[i][goal.side]); g[i] += w * over * j; h[i] += w * j * j * 1.8; });
      }
      names.forEach((_, i) => { x[i] = clamp(x[i] - .7 * g[i] / h[i], ...[[0, limits.lean], [-limits.twist, limits.twist], [-9, 9]][i]); });
    }
    // How far the trunk can still turn each way with both hands where they are.
    const room = [-1, 1].map(way => { let turn = 0; while (turn < TURN.trunk && goals.every(goal => gap(goal, way * (turn + 2)).d.length() < REACH.most * hands[goal.side].arm - .01)) turn += 2; return turn; });
    return { x, room, short: Object.fromEntries(goals.map(goal => [goal.side, gap(goal).d.length() / hands[goal.side].arm - REACH.most])) };
  };
  const n = tiller ? 24 : 0, most = tiller ? tiller.turn * degree : 1, list = Array.from({ length: n + 1 }, (_, i) => steer(n ? most * (2 * i / n - 1) : 0)), middle = list[n / 2];
  for (const side of active) if (middle.short[side] > 0) throw Object.assign(RangeError(`The ${side} arm does not reach the ${tiller ? 'bar' : 'joystick'}: it is ${Math.ceil(middle.short[side] * hands[side].arm * 100)} cm short`), { reason: 'reach', side });
  const read = f => angle => { const u = clamp((angle / most + 1) / 2, 0, 1) * n, i = Math.min(n - 1, Math.floor(u)); return n ? f(list[i]) + (f(list[i + 1]) - f(list[i])) * smooth(u - i) : f(middle); };
  return { find, lean: read(s => s.x[0]), twist: read(s => s.x[1]), side: read(s => s.x[2]), room: [0, 1].map(i => read(s => s.room[i])),
    // Whether the hand reaches its grip at this angle.
    keeps: Object.fromEntries(active.map(side => { const short = read(s => s.short[side]); return [side, angle => short(angle) < 0]; })) };
}

const nothing = { lean: 0, side: 0, nod: 0, loll: 0 };
const more = (a = {}, b) => { const out = { ...a }; for (const k in b) out[k] = (out[k] ?? 0) + b[k]; return out; };

// The seated pose entry for a state, before the vehicle carries it along.
export function driverPose({ fit, trunk, aid }, { control, held, sway = nothing, look, climb = 0, bend = [0, 0, 0] }) {
  const j = fit.pose.joints, hold = Math.max(held.left, held.right), angle = control.tiller ?? 0, s = Object.fromEntries(Object.entries(sway).map(([k, v]) => [k, v / degree]));
  // Right positive. Beyond an easy turn of the head the trunk takes a share.
  const yaw = (look?.yaw ?? 0) / degree, over = Math.sign(yaw) * Math.min(TURN.trunk, .1 * Math.abs(yaw) + .42 * Math.max(0, Math.abs(yaw) - 45));
  const steer = { lean: hold * trunk.lean(angle), twist: hold * trunk.twist(angle), side: hold * trunk.side(angle) }, round = smooth((Math.abs(yaw) - 50) / 60);
  // Two hands on a bar leave the trunk less room to look round.
  const free = aid.tiller ? TURN.trunk + (Math.min(.6 * TURN.trunk, trunk.room[over > 0 ? 0 : 1](angle)) - TURN.trunk) * hold : TURN.trunk;
  const twist = steer.twist + bend[1] - clamp(over, -free, free), lean = steer.lean + bend[0] + s.lean + .5 * climb / degree;
  const down = clamp((look?.pitch ?? 0) / degree, -10, 45);
  return { ...fit.pose, joints: { ...j,
    spine: more(j.spine, { lean, side: steer.side + bend[2] - s.side, twist }),
    head: { pitch: -(j.spine.lean + lean) * .9 + .8 * climb / degree + s.nod + .55 * down * (1 - .6 * round), yaw: clamp(-.8 * yaw - twist, -TURN.head, TURN.head), tilt: .8 * s.side - .7 * steer.side - s.loll } } };
}

// A hand between its rest and its control. It lifts off, opens on the way and
// comes down on the control from above.
function between(hand, control, share, aid) {
  const { rest, model } = hand;
  if (!hand.hold || share <= 0) return { position: rest.position.clone(), turn: rest.turn.clone(), values: rest.values };
  const goal = hand.hold(control);
  if (share >= 1) return goal;
  const u = smooth(share), lift = .045 * hand.scale, near = goal.position.clone().add(new Vector3(0, 1, -.35).multiplyScalar(lift)), up = rest.position.clone().add(new Vector3(0, 1.1, .2).multiplyScalar(lift));
  const b = [(1 - u) ** 3, 3 * u * (1 - u) ** 2, 3 * u * u * (1 - u), u ** 3], open = Math.sin(Math.PI * smooth(share * share)) ** 2;
  const position = new Vector3().addScaledVector(rest.position, b[0]).addScaledVector(up, b[1]).addScaledVector(near, b[2]).addScaledVector(goal.position, b[3]);
  const values = Float64Array.from(goal.values, (v, i) => rest.values[i] + (v - rest.values[i]) * u);
  for (const { control: c, digit, index, low } of model.angles) if (digit !== 'thumb' && (c === 'mcp' || c === 'pip')) values[index] = Math.max(low, values[index] - open * (c === 'mcp' ? 16 : 14) * degree);
  return { position, turn: rest.turn.clone().slerp(goal.turn, u), values };
}

// The hand with its index finger on a switch, in the frame of the seat.
const POINT = { index: { mcp: 8, pip: 10, dip: 6 }, middle: { mcp: 52, pip: 66, dip: 34 }, ring: { mcp: 58, pip: 72, dip: 38 }, pinky: { mcp: 58, pip: 70, dip: 36 }, thumb: { abduct: 4, flex: 8, roll: 14, mcp: 22, ip: 26 } };
function pressing({ model, k, skin, shoulder }, { point, normal }, place, scale) {
  const inverse = place.quaternion.clone().invert(), spot = new Vector3(...point).sub(place.position).applyQuaternion(inverse), values = anglesOf(model, POINT), from = shoulder.clone();
  const fingers = normal ? new Vector3(...normal).applyQuaternion(inverse).negate().normalize() : spot.clone().sub(from).normalize();
  // Straight at it, as far as the wrist likes, with the palm down and inwards.
  fingers.addScaledVector(spot.clone().sub(from).normalize(), .8).normalize();
  const turn = handTurn(model, fingers, new Vector3(-.5 * k, -1, 0));
  poseSkin(skin, values);
  return { position: spot.sub(patchPoint(skin, patch(skin, 'index.tip')).multiplyScalar(scale).applyQuaternion(turn)), turn, values };
}

// On the way to a switch the hand rises first and points early.
function towards(press, from) {
  if (!press) return from;
  const u = press.share, early = smooth(u / .6);
  return { position: from.position.clone().lerp(press.position, u).add(new Vector3(0, .05 * Math.sin(Math.PI * u) ** 2, 0)), turn: from.turn.clone().slerp(press.turn, u), values: Float64Array.from(from.values, (v, i) => v + (press.values[i] - v) * early) };
}

// Poses the figure for one state: { control, held, thing } and, if you like,
// `sway`, `look` and `press`. Without a drive this is a still picture: a bar at 30°, a
// lever pushed forward. `thing` is where the vehicle stands. Returns for both
// hands how far they are on their control and how well the arm reaches.
export function poseDriver(human, driver, { control = {}, held = {}, thing, sway, look, climb, press, life, time = 0 }) {
  const { fit, hands, trunk, aid } = driver, state = { control: { forward: 0, right: 0, tiller: 0, lever: 0, ...control }, held: Object.fromEntries(sides.map(([side]) => [side, hands[side].hold ? held[side] ?? (aid.tiller && !trunk.keeps[side](control.tiller ?? 0) ? 0 : 1) : 0])), sway, look, climb };
  const place = thing ? { position: new Vector3().copy(thing.position), quaternion: new Quaternion().copy(thing.quaternion) } : { position: new Vector3(), quaternion: new Quaternion() };
  const shares = Object.fromEntries(sides.map(([side]) => [side, state.held[side]]));
  let busy = null;
  if (press) {
    const hand = hands[press.side];
    busy = { ...press, ...pressing(hand, press, place, driver.scale) };
    state.bend = trunk.find([{ side: press.side, wrist: busy.position }], [0, 0, 0]).x.map(v => v * press.share);
  }
  let entry = driverPose(driver, state);
  if (look?.point) entry.gaze = { target: new Vector3().copy(look.point).sub(place.position).applyQuaternion(place.quaternion.clone().invert()), headWeight: 0 };
  if (life) entry = life.sample(time, { pose: entry, stance: false }).pose;
  const wanted = {};
  const reached = carryRider(human, fit, entry, place, ({ bones }) => Object.fromEntries(sides.map(([side]) => {
    const hand = hands[side], share = shares[side], goal = wanted[side] = towards(busy?.side === side && busy, between({ ...hand, scale: fit.scale }, state.control, share, aid)), shoulder = at(bones['upperarm_' + side[0]]);
    return [side, { position: goal.position, quaternion: goal.turn, elbowPole: poleFor(driver, side, shoulder, share) }];
  })));
  const out = {};
  for (const [side] of sides) {
    hands[side].model.apply(wanted[side].values);
    out[side] = { ...reached[side], held: shares[side], role: hands[side].role, ...busy?.side === side && { press: press.share } };
  }
  human.root.updateMatrixWorld(true);
  return { hands: out, pose: entry };
}

// How the seat moves the driver, who feels every push of the hand coming.
function swayOf(plan) {
  if (plan.sway) return plan.sway;
  const e = .05, { motion } = plan, sample = t => sampleDrive(plan, t), pitch = t => plan.ground ? sample(t).pitch : 0;
  return plan.sway = planRide({ duration: plan.duration + .5, restless: 0, tilt: () => 0,
    motion: t => ({ along: .8 * (motion.speed(t + e) - motion.speed(t - e)) / (2 * e) + 4.9 * Math.sin(pitch(t)), across: .45 * motion.speed(t) * motion.turning(t) }) });
}

// Where the bar turns further than a hand can follow, that hand leaves before
// and comes back after.
function awayOf(driver, plan) {
  const all = driver.away ??= new WeakMap();
  if (all.has(plan)) return all.get(plan);
  const step = 1 / 30, out = {};
  if (plan.aid.tiller) for (const [side] of sides) {
    const list = out[side] = [], keeps = driver.hands[side].hold && driver.trunk.keeps[side];
    if (keeps) for (let t = plan.moving.from; t < plan.moving.to; t += step) if (!keeps(plan.motion.control(t).tiller)) { if (list.length && t - list.at(-1).to < 2.2) list.at(-1).to = t; else list.push({ from: t, to: t }); }
  }
  all.set(plan, out);
  return out;
}
const LEAVE = .8;
function heldAt(driver, plan, { held, time }) {
  const away = awayOf(driver, plan), out = { ...held };
  for (const side in away) for (const { from, to } of away[side]) out[side] = Math.min(out[side], Math.max(clamp((from + .5 * LEAVE - time) / LEAVE, 0, 1), clamp((time - to + .5 * LEAVE) / LEAVE, 0, 1)));
  return out;
}

// The whole drive at time t: the vehicle as `sampleDrive` gives it, with the
// figure posed on its seat. `life` is an idle life to breathe and blink with.
export function evaluateDrive(human, driver, plan, time, { life } = {}) {
  const thing = sampleDrive(plan, time), ride = swayOf(plan), sway = Object.fromEntries(['lean', 'side', 'nod', 'loll'].map(k => [k, ride[k](thing.time)]));
  const held = heldAt(driver, plan, thing);
  return { ...thing, held, ...poseDriver(human, driver, { control: thing.control, held, thing, sway, look: thing.look, climb: thing.pitch, press: thing.press, life, time: thing.time }) };
}

// Goes through a drive and lists every moment at which a hand is not where the
// drive needs it: { time, side, reason, by } with `by` in metres. An empty list
// means that this person can drive it as shown.
export function checkDriver(human, driver, plan, { step = .1 } = {}) {
  const misses = [];
  for (let t = 0; t <= plan.duration; t += step) {
    const { hands } = evaluateDrive(human, driver, plan, t), { held } = sampleDrive(plan, t), alone = !sides.some(([side]) => hands[side].held === 1);
    for (const [side] of sides) {
      const hand = hands[side];
      if (held[side] === 1 && alone) misses.push({ time: t, side, reason: 'no hand can follow the bar this far', by: null });
      else if ((hand.held === 1 || hand.press === 1) && hand.positionError > .002) misses.push({ time: t, side, reason: hand.press ? 'the switch is out of reach' : 'the hand does not reach the control', by: hand.positionError });
    }
  }
  return misses;
}
