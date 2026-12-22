// The person who drives: hands on the joystick or the tiller, a trunk that
// follows the bar and gives with the ride, a head that turns to where the way
// goes. Metres, seconds, radians, degrees in pose entries. Method: docs/driving.md.
import { Quaternion, Vector3 } from 'three';
import { handModel } from '../shared/hand-model.mjs';
import { gripBar, gripStick, handTurn } from './control-grip.mjs';
import { readVehicle, sampleDrive } from './drive.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { handSkin } from './hand-contact.mjs';
import { solveFingerGrasp } from './hand-ik.mjs';
import { X, Y, Z, rotation } from './locomotion-rig.mjs';
import { carryRider, fitRider, planRide } from './ride.mjs';

const sides = [['left', 1], ['right', -1]];
const at = b => b.getWorldPosition(new Vector3());
// Share of an arm that a hand on the bar may use before the trunk comes along,
// and the most that it can.
const REACH = { easy: .9, most: .985 };
// The palm turns back on the grip as the bar comes round, by half as much.
const SWIVEL = 26 * degree;
// Trunk and head on the way round, in degrees.
const TURN = { trunk: 30, head: 66 };

// A seated driver for one figure. `seat` is a drive plan, or { aid, roles } of
// one. `limits` are the furthest that this person leans forward and twists.
export function fitDriver(human, { aid, roles }, { slouch = .35, back = 8, forward = aid.tiller ? .06 : 0, limits: { lean = 24, twist = 32 } = {} } = {}) {
  const vehicle = readVehicle(aid), { joystick, tiller, seat, contacts } = aid, rest = seat.arms ? 'armrests' : 'lap';
  const fit = fitRider(human, forward ? { ...aid, contacts: { ...contacts, back: [contacts.back[0], contacts.back[1], contacts.back[2] + forward] } } : aid, { slouch, back, hands: { left: rest, right: rest } }), { bones, skeleton } = human;
  const scale = bones.hand_l.getWorldScale(new Vector3()).x, hands = {};
  for (const [side, k] of sides) {
    const target = fit.rests[side][fit.hold[side]], model = handModel(skeleton, side), skin = handSkin(skeleton, side), { role, grip } = roles[side];
    solveFingerGrasp(skeleton, side, target.grasp);
    const own = { k, model, role, arm: (bones['lowerarm_' + side[0]].position.length() + bones['hand_' + side[0]].position.length()) * scale,
      rest: { position: target.position, turn: handTurn(model, target.fingerDir, target.palmNormal), values: model.measure(), pole: target.elbowPole } };
    hands[side] = own;
    if (role === 'rests') continue;
    if (!skin) throw RangeError('This figure has no hands that can hold a control');
    if (joystick) {
      own.grip = gripStick(skin, joystick, grip, scale);
      own.hold = control => { const g = own.grip.at(control); return { ...g, position: g.position.add(new Vector3(...joystick.at)) }; };
    } else {
      const { x, y, z } = tiller.grips, { lever } = tiller, middle = new Vector3(k * x, y, z), axle = new Vector3(...tiller.at), axis = new Vector3(0, Math.cos(tiller.rake * degree), -Math.sin(tiller.rake * degree));
      own.grip = gripBar(skin, tiller.grips, lever && { pivot: [k * (lever.at[0] - x), lever.at[1] - y, lever.at[2] - z], pad: [k * (lever.at[0] + lever.pad[0] - x), lever.at[1] + lever.pad[1] - y, lever.at[2] + lever.pad[2] - z], turn: lever.turn }, scale);
      own.hold = control => {
        const g = own.grip.at(control, -clamp(.5 * control.tiller, -SWIVEL, SWIVEL)), q = rotation(axis, -control.tiller);
        return { position: g.position.add(middle).sub(axle).applyQuaternion(q).add(axle), turn: q.multiply(g.turn), values: g.values };
      };
    }
  }
  const driver = { human, aid, roles, vehicle, fit, hands, scale, limits: { lean, twist } };
  driver.trunk = reachWith(driver);
  return driver;
}

// How far the trunk leans and twists for every angle of the control, so that
// both arms reach, and where one of them has to let go.
function reachWith({ human, aid, fit, hands, limits }) {
  const { bones } = human, active = sides.map(([side]) => side).filter(side => hands[side].hold), names = ['lean', 'twist', 'side'], step = 8, { tiller } = aid;
  const measure = add => {
    const { joints } = fit.pose, spine = { ...joints.spine };
    for (const k in add) spine[k] = (spine[k] ?? 0) + add[k];
    human.setPose({ ...fit.pose, joints: { ...joints, spine } });
    return Object.fromEntries(active.map(side => [side, at(bones['upperarm_' + side[0]])]));
  };
  const zero = measure({}), slopes = names.map(name => { const p = measure({ [name]: step }); return Object.fromEntries(active.map(side => [side, p[side].sub(zero[side]).divideScalar(step)])); });
  human.setPose(fit.pose);
  // The least movement of the trunk that brings the shoulders near enough.
  const solve = angle => {
    const goals = active.map(side => ({ side, wrist: hands[side].hold({ tiller: angle, lever: 0, forward: 0, right: 0 }).position })), wish = [0, -.22 * angle / degree, 0], x = wish.slice(), give = [9, 9, 4];
    const gap = ({ side, wrist }) => { const p = zero[side].clone(); names.forEach((_, i) => p.addScaledVector(slopes[i][side], x[i])); const d = wrist.clone().sub(p); return { d, over: d.length() - REACH.easy * hands[side].arm }; };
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
    return { x, short: Object.fromEntries(goals.map(goal => [goal.side, gap(goal).d.length() / hands[goal.side].arm - REACH.most])) };
  };
  const n = tiller ? 24 : 0, most = tiller ? tiller.turn * degree : 1, list = Array.from({ length: n + 1 }, (_, i) => solve(n ? most * (2 * i / n - 1) : 0)), middle = list[n / 2];
  for (const side of active) if (middle.short[side] > 0) throw Object.assign(RangeError(`The ${side} arm does not reach the ${tiller ? 'bar' : 'joystick'}: it is ${Math.ceil(middle.short[side] * hands[side].arm * 100)} cm short`), { reason: 'reach', side });
  const read = f => angle => { const u = clamp((angle / most + 1) / 2, 0, 1) * n, i = Math.min(n - 1, Math.floor(u)); return n ? f(list[i]) + (f(list[i + 1]) - f(list[i])) * smooth(u - i) : f(middle); };
  return { lean: read(s => s.x[0]), twist: read(s => s.x[1]), side: read(s => s.x[2]),
    // 1 where the hand reaches its grip, 0 where it has let go.
    keeps: Object.fromEntries(active.map(side => [side, read(s => smooth(-s.short[side] / .03 + 1))])) };
}

const nothing = { lean: 0, side: 0, nod: 0, loll: 0 };
const more = (a = {}, b) => { const out = { ...a }; for (const k in b) out[k] = (out[k] ?? 0) + b[k]; return out; };

// The seated pose entry for a state, before the vehicle carries it along.
export function driverPose({ fit, trunk, aid }, { control, held, sway = nothing, look }) {
  const j = fit.pose.joints, hold = Math.max(held.left, held.right), angle = control.tiller ?? 0, s = Object.fromEntries(Object.entries(sway).map(([k, v]) => [k, v / degree]));
  // Right positive. Beyond an easy turn of the head the trunk takes a share.
  const yaw = (look?.yaw ?? 0) / degree, over = Math.sign(yaw) * Math.min(TURN.trunk, .1 * Math.abs(yaw) + .42 * Math.max(0, Math.abs(yaw) - 45));
  const steer = { lean: hold * trunk.lean(angle), twist: hold * trunk.twist(angle), side: hold * trunk.side(angle) }, round = smooth((Math.abs(yaw) - 50) / 60);
  // Two hands on a bar leave the trunk little room to look round.
  const twist = steer.twist - over * (1 - (aid.tiller ? .75 * hold : 0)), lean = steer.lean + s.lean;
  const down = clamp((look?.pitch ?? 0) / degree, -10, 45);
  return { ...fit.pose, joints: { ...j,
    spine: more(j.spine, { lean, side: steer.side - s.side, twist }),
    head: { pitch: -(j.spine.lean + lean) * .9 + s.nod + .55 * down * (1 - .6 * round), yaw: clamp(-.8 * yaw - twist, -TURN.head, TURN.head), tilt: .8 * s.side - s.loll } } };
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

// Poses the figure for one state: { control, held, thing } and, if you like,
// `sway` and `look`. Without a drive this is a still picture: a bar at 30°, a
// lever pushed forward. `thing` is where the vehicle stands. Returns for both
// hands how far they are on their control and how well the arm reaches.
export function poseDriver(human, driver, { control = {}, held = {}, thing, sway, look, life, time = 0 }) {
  const { fit, hands, trunk, aid } = driver, state = { control: { forward: 0, right: 0, tiller: 0, lever: 0, ...control }, held: Object.fromEntries(sides.map(([side]) => [side, hands[side].hold ? held[side] ?? 1 : 0])), sway, look };
  const place = thing ? { position: new Vector3().copy(thing.position), quaternion: new Quaternion().copy(thing.quaternion) } : { position: new Vector3(), quaternion: new Quaternion() };
  const shares = Object.fromEntries(sides.map(([side]) => [side, hands[side].hold && aid.tiller ? Math.min(state.held[side], trunk.keeps[side](state.control.tiller)) : state.held[side]]));
  let entry = driverPose(driver, state);
  if (look?.point) entry.gaze = { target: new Vector3().copy(look.point).sub(place.position).applyQuaternion(place.quaternion.clone().invert()), headWeight: 0 };
  if (life) entry = life.sample(time, { pose: entry, stance: false }).pose;
  const wanted = {};
  const reached = carryRider(human, fit, entry, place, ({ bones }) => Object.fromEntries(sides.map(([side, k]) => {
    const hand = hands[side], share = shares[side], goal = wanted[side] = between({ ...hand, scale: fit.scale }, state.control, share, aid), shoulder = at(bones['upperarm_' + side[0]]);
    // An arm on the armrest keeps its elbow there. One on a bar lets it hang.
    const free = aid.tiller ? shoulder.clone().add(new Vector3(.45 * k, -.45, -.1)) : hand.rest.pole;
    return [side, { position: goal.position, quaternion: goal.turn, elbowPole: hand.rest.pole.clone().lerp(free, smooth(share)) }];
  })));
  const out = {};
  for (const [side] of sides) {
    hands[side].model.apply(wanted[side].values);
    out[side] = { ...reached[side], held: shares[side], role: hands[side].role };
  }
  human.root.updateMatrixWorld(true);
  return { hands: out, pose: entry };
}

// How the seat moves the driver, who feels every push of the hand coming.
function swayOf(plan) {
  if (plan.sway) return plan.sway;
  const e = .05, { motion } = plan, sample = t => sampleDrive(plan, t), pitch = t => plan.ground ? sample(t).pitch : 0;
  return plan.sway = planRide({ duration: plan.duration + .5, restless: 0, tilt: () => 0,
    motion: t => ({ along: .8 * (motion.speed(t + e) - motion.speed(t - e)) / (2 * e) + 4.9 * Math.sin(pitch(t)), across: .8 * motion.speed(t) * motion.turning(t) }) });
}

// The whole drive at time t: the vehicle as `sampleDrive` gives it, with the
// figure posed on its seat. `life` is an idle life to breathe and blink with.
export function evaluateDrive(human, driver, plan, time, { life } = {}) {
  const thing = sampleDrive(plan, time), ride = swayOf(plan), sway = Object.fromEntries(['lean', 'side', 'nod', 'loll'].map(k => [k, ride[k](thing.time)]));
  return { ...thing, ...poseDriver(human, driver, { control: thing.control, held: thing.held, thing, sway, look: thing.look, life, time: thing.time }) };
}
