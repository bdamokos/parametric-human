// A person who stands in a vehicle, alone or with a pram or a rollator, at any
// time of a ride. The feet stay where they are until the body would fall past
// them, a hand has hold of a pole, a rail, a strap or the handles, and the other
// one is free. Who sits on wheels: passenger-seat.mjs. Metres, seconds, radians.
// Method and sources: docs/passengers.md.
import { resolveGravity } from './gravity.mjs';
import { Line3, Matrix4, Quaternion, Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { mannerOf, planBalance } from './balance.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { X, Z, carryArm, face, poseLeg, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';
import { ASIDE, RADIUS, followArm, holdTarget, shoulderHeight, standHold } from './hand-holds.mjs';
import { parkThing } from './parked.mjs';
import { evaluateSeated, planSeated } from './passenger-seat.mjs';
import { readPusher } from './push-force.mjs';
import { handleTargets } from './push.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { measureArms, takeHold } from './push-plan.mjs';
import { table } from './rolling.mjs';
import { keyOf } from '../shared/seeded.mjs';

const sign = side => side === 'left' ? 1 : -1;
const at = b => b.getWorldPosition(new Vector3());
const aim = ({ b, q }) => b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert());
// Height of the centre of the body, share of the arm that a hold may take, and
// how far a shoulder sinks when the body leans or steps. `GIVE` is how
// far the knees let it down to a low handle, and `BENT` the reach to it at rest.
const CENTRE = 1.13, REACH = .97, SINK = .04, GIVE = .1, BENT = .8;
// Share of its length at which an arm takes the trunk along.
const STRETCH = .92;
// Metres by which the weight goes from foot to foot and back, for each metre of
// leg. It goes up to three times as far between feet that are far apart.
const IDLE = { x: .016, z: .008 };
// How far the knees let the body down while the hands take load, as a share of the
// leg. An arm that hangs on a strap straightens with it.
const BRACE = .035;
// After bracing, a rider on a pole settles back onto the legs.
const POLE_SETTLE = { time: 1, keep: .25 };
// The hips answer a push at once, and the trunk follows with this share of the lean.
const TRUNK = .8;
// What a catching step does to the rest of the body: degrees that the arms go out
// and forward and bend, that the head nods and the eyes drop, and the share of the
// lean that the neck and the head take back, less by `loose`. The arm on the side of
// the step moves by the share `same` of the other one.
const START = { out: 34, ahead: 22, bend: 32, nod: 9, eyes: 14, neck: .5, head: .88, loose: .45, same: .3 };
// What an arm does with each hold: newtons per metre, newton seconds per metre,
// the most it gives, and the share of a push that it takes. A strap only pulls
// back once it hangs aslant: `pull` is the weight that the hand puts on it.
const HOLDS = { pole: { stiffness: 420, damping: 60, most: 75, share: .55 }, rail: { stiffness: 380, damping: 55, most: 48, share: .5 }, strap: { pull: 65, damping: 22, most: 45, share: .3 },
  // Each hand on the handles of a thing that stands with its brakes on.
  handle: { stiffness: 300, damping: 60, most: 70, share: .35 } };
// Where that is not enough people grip harder and keep the arm bent: so many
// times the force.
const FIRM = 1.7;

// `motion` is the result of `vehicleMotion`, or { duration, at(t) } of your own
// with the acceleration of the floor in the frame of the vehicle. `place` is
// where the person stands or sits in it: { x, z, yaw }, in degrees to the left. `stance` sets the feet:
// `width` between them, `stagger`, how far the left foot is ahead, and `out`, the
// turn of the toes in degrees. `hold` is a type, a hold of `standHold` or your own, or null.
// `thing` is what stands in front with its brakes on, and `hands` are those on
// its handles. `seat` is what the person sits in, against a `board` or not.
export function planPassenger(options) {
  const { human, motion, hand = 'right', place = {}, stance = {}, person, steps = true, thing, load, hands, seat, board, seed = 0, gravity = human?.gravity ?? motion?.gravity } = options;
  let { hold } = options;
  expectOptions(options, ['human', 'motion', 'hold', 'hand', 'place', 'stance', 'person', 'steps', 'thing', 'load', 'hands', 'seat', 'board', 'seed', 'gravity'], 'option for a passenger');
  expectOptions(place, ['x', 'z', 'yaw'], 'part of a place');
  expectOptions(stance, ['width', 'stagger', 'out'], 'part of a stance');
  expectNumbers(place, 'a place');
  expectNumbers(stance, 'a stance');
  if (hold && typeof hold !== 'string' && !(RADIUS[hold.type] && hold.at?.length === 3 && [...hold.at, ...hold.axis ?? []].every(Number.isFinite))) throw TypeError('Expected a hold with a type and a place `at`, such as standHold() returns');
  if (typeof motion?.at !== 'function' || !(motion.duration > 0)) throw TypeError('Expected a motion with at(t) and a duration, such as vehicleMotion() returns');
  const { skeleton } = human, rig = rigFor(skeleton), spot = { x: 0, z: 0, yaw: 0, ...place }, { duration } = motion;
  const c = Math.cos(spot.yaw * degree), s = -Math.sin(spot.yaw * degree), own = t => { const { x = 0, y = 0, z = 0 } = motion.at(t) ?? { x: NaN }; if (!Number.isFinite(x + y + z)) throw TypeError(`Expected numbers from the motion at ${t.toFixed(2)} s`); return { x: x * c + z * s, y, z: z * c - x * s }; };
  const field = gravity === undefined ? undefined : resolveGravity(gravity).vector;
  if (field) [field.x, field.z] = [field.x * c + field.z * s, field.z * c - field.x * s];
  const base = { place: spot, duration, legLength: rig.legLength };
  if (seat) return { ...base, ...planSeated({ human, own, duration, seat, hold, hand, hands, board, person, seed, gravity: field }) };
  const arms = measureArms(skeleton, rig), L = rig.legLength, aid = thing && readAid(thing, 'handles', 'wheels');
  hold = hold === undefined ? thing ? null : 'pole' : hold;
  const held = typeof hold === 'string' ? standHold(human, hold, { hand, aside: aid && hold === 'pole' ? aid.size[0] / 2 + .06 : 0 }) : hold && { hand, radius: RADIUS[hold.type], axis: hold.type === 'pole' ? [0, 1, 0] : [1, 0, 0], ...hold.type === 'strap' && { length: .32 }, ...hold };
  const { width = .33 * L, stagger = .2 * L, out = 9 } = stance, { mass } = readPusher(L, person), height = CENTRE * L + rig.left.height;
  const feet = Object.fromEntries(sides.map(side => [side, { x: sign(side) * width / 2, z: sign(side) * stagger / 2, yaw: -sign(side) * out * degree }]));
  const { ball } = rig.left, shoe = { heel: -.07 * L, toe: ball.z + .075 * L, half: .052 * L }, shoulder = shoulderHeight(rig, arms);
  // What a hand at a place gives the body.
  const grip = (type, side, [x, y, z], hang, firm = 1) => {
    const [stiffness, pull, damping, most, share] = ['stiffness', 'pull', 'damping', 'most', 'share'].map(key => firm * HOLDS[type][key]), short = Math.hypot(x - sign(side) * arms.half, Math.max(y - shoulder, shoulder - y - SINK), z) - arms.palm - REACH * (arms.upper + arms.fore);
    if (short > 0) throw RangeError(`Expected a hold within reach: the ${type} is ${Math.ceil(short * 100)} cm too far from this person's ${side} hand`);
    const k = stiffness || pull / hang, long = (type === 'handle' ? .89 : .93) * REACH * (arms.upper + arms.fore) + arms.palm + (hang ? .2 * hang : 0), up = y - shoulder;
    // A hand slides along its rail before it pulls hard that way.
    return { side, type, height: y, above: Math.max(0, y - height), share, damping, stiffness: { x: k, z: k }, most: { x: type === 'rail' ? .75 * most : most, z: most },
      arm: { height: shoulder, x: x - sign(side) * arms.half, z: z - (shoe.heel + shoe.toe) / 2, reach: Math.sqrt(Math.max(.01, long ** 2 - (up + (type === 'handle' ? GIVE : SINK)) ** 2)), near: type === 'handle' ? Math.sqrt(Math.max(0, (.45 * (arms.upper + arms.fore)) ** 2 - up * up)) : { pole: .54, rail: .22, strap: 0 }[type] * (arms.upper + arms.fore), slack: type === 'handle' ? .02 : .07 } };
  };
  const holds = held ? [grip(held.type, held.hand, held.at, held.length)] : [], firm = () => [grip(held.type, held.hand, held.at, held.length, FIRM), ...holds.slice(1)];
  let stood = null, room = Infinity;
  if (thing) {
    const taken = takeHold({ skeleton, thing: aid, load, pusher: person, gravity: field }), { handles, solid } = taken.thing;
    // Who stands comes closer than who pushes, and keeps the elbows bent.
    const far = Math.min(taken.stand.reach, Math.sqrt(Math.max(handles.inside ? .004 : .03, (BENT * (arms.upper + arms.fore) + arms.palm) ** 2 - (handles.x - arms.half) ** 2 - (handles.y - shoulder) ** 2))), z = far - handles.z;
    const holding = (hands ?? 'both') === 'both' ? sides.filter(side => side !== held?.hand) : [hands];
    if (!holding.every(side => sides.includes(side) && side !== held?.hand)) throw RangeError('Expected hands both, left or right, and one hand for each thing');
    const lean = holding.length * taken.pusher.weight * Math.max(.02, handles.lean) / 2;
    stood = { thing: taken.thing, holding, at: z, parked: parkThing(taken.thing, { load: taken.load, lean, motion: own, duration, gravity: field }) };
    for (const side of holding) holds.push(grip('handle', side, [sign(side) * handles.x, handles.y, far]));
    // Toes stay clear of the thing.
    for (const [a, b] of solid) if (a[1] < .25 && (!handles.inside || a[0] < .11 && b[0] > -.11)) room = Math.min(room, z + a[2] - shoe.toe - .02);
  }
  // Two people hardly ever sway alike, not even with the same seed.
  const manner = mannerOf(keyOf([seed, height.toFixed(3), ...Object.values(stance), ...holds.map(h => h.type + h.side)]));
  const ride = (motion, duration, holds) => {
    const balance = planBalance({ motion: t => motion(clamp(t - manner.late, 0, duration)), duration, feet, shoe, height, mass, holds, manner, steps, room, gravity: field });
    const plan = { ...base, duration, balance, manner, seed, shoe, hold: held, holds, arms, mass, steps: balance.steps, ...stood && { thing: stood.thing, stood, margins: stood.parked.margins } };
    return { ...plan, low: settle(plan, rig) };
  };
  if (held) checkHold(human, ride(() => ({}), .1, holds));
  if (!held) return ride(own, duration, holds);
  try { return checkRide(human, ride(own, duration, holds)); } catch (error) { if (!(error instanceof RangeError)) throw error; }
  try { return checkRide(human, ride(own, duration, firm())); } catch (error) {
    // When placing the hold ourselves, choose a spot within easier
    // reach before the ride starts. A fixed hold must stay where it is.
    if (!(error instanceof RangeError) || typeof hold !== 'string' || thing) throw error;
    const [x, y, z] = held.at, arm = arms.upper + arms.fore;
    const at = [x, y - (hold === 'pole' ? 0 : .10 * arm), z - (hold === 'strap' ? 0 : .12 * arm)];
    try {
      const alternate = planPassenger({ ...options, hold: { ...held, at } });
      // On the last attempt replay the whole ride. A hand may keep its
      // place by switching elbows abruptly, especially under a strap.
      const sample = handAt(human, alternate);
      let last;
      for (let i = 0; i <= Math.ceil(duration * 60); i++) {
        const { elbow, positionError } = sample(Math.min(i / 60, duration));
        if (positionError > .002 || last && elbow.distanceTo(last) > .06) throw error;
        last = elbow.clone();
      }
      return alternate;
    } catch (retry) { throw retry instanceof RangeError ? error : retry; }
  }
}

const handAt = (human, plan) => t => evaluatePassenger(human, { ...plan, place: { x: 0, z: 0, yaw: 0 } }, t).hands[plan.hold.hand];

// Refuses a hold that goes through the person at rest, that lies behind, or that
// takes the arm through the chest.
function checkHold(human, plan) {
  const { hold, arms } = plan, { capsules, positionError, shoulder, elbow } = handAt(human, plan)(0), [x, y, z] = hold.at;
  const gap = p => Math.min(...capsules.map(c => new Line3(c.a, c.end).closestPointToPoint(p, true, new Vector3()).distanceTo(p) - c.radius));
  const wrong = (hold.type === 'pole' ? [-.4, -.2, 0, .2, .4] : [0]).some(up => gap(new Vector3(x, y + up, z)) < hold.radius) ? 'goes through the body' : z < -.05 ? 'is behind it' : positionError > .002 ? "is not where this person's hand gets to"
    : [.5, .75, 1].some(u => gap(shoulder.clone().lerp(elbow, u)) < .085 * (arms.upper + arms.fore)) ? `takes the ${hold.hand} arm through the chest` : null;
  if (wrong) throw RangeError(`Expected a hold ahead of the body or beside it: this ${hold.type} ${wrong}`);
}

// Refuses a ride on which the hand comes off its hold when the body steps, leans
// far or moves away, or keeps it only where the arm would brush past the head.
function checkRide(human, plan) {
  const hand = handAt(human, { ...plan, strict: true }), far = ({ lean, x, z }) => Math.hypot(lean.x, lean.z) > .2 || Math.hypot(x, z) > .1;
  let last;
  for (let t = 0; t < plan.duration; t += 1 / 60) {
    const nearStep = plan.steps.some(({ lift, land, back }) => !back && t > lift - .15 && t < land + .6);
    if (!nearStep && !far(plan.balance.sample(t))) { last = null; continue; }
    const { elbow, positionError } = hand(t);
    if (positionError > .002 || last && elbow.distanceTo(last) > .06) throw RangeError(`This tears the hand off its hold, after ${t.toFixed(1)} s: ask less of the floor`);
    last = elbow.clone();
  }
  return plan;
}

// The body at time t in the frame of its first stance: the pelvis over the feet,
// and how high the legs let it stand.
function legs(plan, rig, t) {
  const now = { ...plan.balance.sample(t), busy: stepping(plan.steps, t) }, feet = plan.balance.feet(t);
  const { height } = plan.balance, L = rig.legLength, wide = 1 + 2 * smooth((Math.hypot(feet.left.x - feet.right.x, feet.left.z - feet.right.z) / L - .4) / .35), idle = Object.fromEntries(['x', 'z'].map((key, channel) => [key, wide * IDLE[key] * L * sampleMotorNoise(t, { seed: plan.seed, channel: 60 + channel, slowest: .07, fastest: .3 }).value]));
  const { lean, base: under } = now;
  // The hips go the other way when the trunk bends, and keep the centre where
  // the balance has it.
  const shift = key => idle[key] + under[key] + (now[key] - under[key] - .244 * height * lean[key]) / .84, orient = tip(lean, plan.manner.pelvis), pelvis = new Vector3(shift('x'), 0, shift('z')), body = {};
  const middle = rig.left.offset.clone().lerp(rig.right.offset, .5), first = plan.balance.start;
  const base = new Vector3(first[0] + pelvis.x, 0, first[1] + pelvis.z);
  const heights = sides.map(side => {
    const leg = rig[side], f = feet[side], hip = leg.offset.clone().sub(middle).applyQuaternion(orient).add(base), ankle = new Vector3(f.x, leg.height + f.up, f.z), most = .998 * (leg.a + leg.b);
    body[side] = { hip, ankle, yaw: f.yaw, pitch: 0, toeBend: 0, planted: f.planted };
    if (!f.planted) {
      // The heel leaves first, higher in an unhurried step, and the toes come up
      // before it lands.
      body[side].pitch = -(f.back ? .32 : .17) * Math.sin(Math.PI * Math.min(1, f.swing / .6)) ** 2 + .14 * Math.sin(Math.PI * clamp((f.swing - .4) / .6)) ** 2;
      // The ankle rises for the end of the shoe that is lower.
      const { heel, toe } = plan.shoe, down = Math.sin(body[side].pitch), across = (toe - heel) / 2 * down;
      ankle.y += leg.height * (Math.cos(body[side].pitch) - 1) - (toe + heel) / 2 * down + Math.hypot(across, .001) - .001;
    }
    return ankle.y - hip.y + Math.sqrt(Math.max(.05, most * most - (hip.x - ankle.x) ** 2 - (hip.z - ankle.z) ** 2));
  });
  // Soft knees, softer round a step.
  const w = .008 + .03 * now.busy;
  return { now, feet: body, orient, base, middle, low: -w * Math.log(heights.reduce((sum, h) => sum + Math.exp(-h / w), 0)) };
}

// The body comes down in good time for a long step: it is as low as it has to be
// within a sixth of a second, and that changes evenly.
function settle(plan, rig) {
  const step = 1 / 60, near = 10, count = Math.ceil(plan.duration / step) + 1, lows = Array.from({ length: count }, (_, i) => legs(plan, rig, Math.min(plan.duration, i * step)).low);
  // Who holds on goes down against the push, by the share that the hands take of
  // what they can.
  const most = plan.holds.reduce((sum, h) => sum + h.most.x, 0), pole = plan.holds.length === 1 && plan.holds[0].type === 'pole';
  let slow = { x: 0, z: 0 };
  const down = lows.map((_, i) => {
    if (!most) return 0;
    const forces = plan.balance.sample(Math.min(plan.duration, i * step)).forces;
    let load = forces.reduce((sum, { x, z }) => sum + Math.hypot(x, z), 0);
    if (pole) {
      const { x, z } = forces[0];
      slow.x += (x - slow.x) * step / POLE_SETTLE.time;
      slow.z += (z - slow.z) * step / POLE_SETTLE.time;
      load = POLE_SETTLE.keep * load + (1 - POLE_SETTLE.keep) * Math.min(load, Math.hypot(x - slow.x, z - slow.z));
    }
    return BRACE * rig.legLength * smooth(load / most);
  });
  const around = (list, i, each) => { for (let k = -near; k <= near; k++) each(list[clamp(i + k, 0, count - 1)], k); };
  const least = lows.map((_, i) => { let low = Infinity; around(lows, i, x => { low = Math.min(low, x); }); return low; });
  return table(least.map((_, i) => { let sum = 0, all = 0; around(least, i, (x, k) => { const w = (1 - (k / (near + 1)) ** 2) ** 2; sum += w * (x - down[clamp(i + k, 0, count - 1)]); all += w; }); return sum / all; }), step);
}

function stand(plan, rig, t) {
  const { now, feet: body, orient, base, middle } = legs(plan, rig, t), L = rig.legLength, low = plan.low(t);
  const y = low - .002 * L - .015 * L * smooth(Math.hypot(now.turn.x, now.turn.z) / .3) + clamp(now.dip, -.03, .002);
  for (const side of sides) body[side].hip.y += y;
  return { now, feet: body, orient, lean: trunkAt(plan, t), pelvis: base.setY(y).sub(middle.clone().applyQuaternion(orient)) };
}

// How far the trunk leans at time t.
const trunkAt = ({ balance, manner, steps }, t) => {
  const preparing = stepping(steps, t);
  const { x, z } = balance.sample(Math.max(0, t - manner.trunk * (1 - preparing))).lean;
  return { x: TRUNK * x, z: TRUNK * z };
};

// 1 while a foot catches the body, and soon before and after.
const stepping = (steps, t) => steps.reduce((most, { lift, land, back }) => back ? most : Math.max(most, smooth((t - lift + .28) / .28) * (1 - smooth((t - land) / .4))), 0);

// How far the arms or the head answer the catching steps, `late` by so many
// seconds and back in `rest`.
const answer = (steps, t, late, rest, size = () => 1) => 1 - steps.filter(s => !s.back).reduce((left, { side, lift, land }) => left * (1 - size(side) * smooth((t - late - lift + .2) / .3) * (1 - smooth((t - late - land) / rest))), 1);

const tip = ({ x, z }, share) => rotation(X, z * share).multiply(rotation(Z, -x * share));

// Where the hand has its hold at time t, and how a strap hangs.
function holdNow({ hold, holds: [grip], arms }, force, shoulder, aside) {
  const point = new Vector3(...hold.at), axis = new Vector3(...hold.axis).normalize();
  if (hold.type !== 'strap') return { point: followArm(hold, point, axis, shoulder, arms, aside), axis };
  const top = point.clone().add(new Vector3(0, hold.length, 0)), swing = new Vector3(-force.x / grip.stiffness.x, 0, -force.z / grip.stiffness.z), far = swing.length();
  // For more the hand pulls harder down, and the arm gives the rest.
  if (far > 0) swing.multiplyScalar(.4 * hold.length * Math.tanh(1.8 * far / hold.length) / far);
  const held = followArm(hold, top.clone().add(swing.setY(-Math.sqrt(hold.length ** 2 - swing.lengthSq()))), axis, shoulder, arms, aside, top);
  return { point: held, axis, swing: new Quaternion().setFromUnitVectors(new Vector3(0, -1, 0), held.clone().sub(top).normalize()) };
}

// Poses the figure at time t. `pose` is an entry for all that the ride leaves
// alone: the free arm, the head and the face. `life` breathes and blinks.
// `vehicle` is { position, quaternion } of a vehicle that moves.
export function evaluatePassenger(human, plan, t, options = {}) {
  const { pose = {}, life, vehicle } = options;
  expectOptions(options, ['pose', 'life', 'vehicle'], 'option for a passenger at a time');
  if (!Number.isFinite(t)) throw TypeError('Expected time in seconds');
  const quaternion = face(-plan.place.yaw * degree), position = new Vector3(plan.place.x, 0, plan.place.z);
  if (vehicle) { quaternion.premultiply(vehicle.quaternion); position.applyQuaternion(vehicle.quaternion).add(vehicle.position); }
  if (plan.fit) return evaluateSeated(human, plan, clamp(t, 0, plan.duration), { position, quaternion, pose, life, clock: t });
  const { skeleton, root } = human, { balance, arms, hold, stood } = plan, time = clamp(t, 0, plan.duration);
  // Eyes that look at a point in the world need the person in their place.
  const ahead = Z.clone().applyQuaternion(quaternion), entry = { ...pose, surfaceY: 0, root: { x: position.x, z: position.z, yaw: Math.atan2(ahead.x, ahead.z) } };
  const start = answer(plan.steps, time, 0, .8), arm = Object.fromEntries(sides.map(side => {
    const late = side === 'left' ? .16 : .08;
    return [side, { late, up: answer(plan.steps, time, late, .9, foot => foot === side ? START.same : 1) }];
  }));
  if (start && !pose.gaze) entry.eyes = { ...pose.eyes, pitch: (pose.eyes?.pitch ?? 0) + START.eyes * start };
  human.setPose(life ? life.sample(t, { pose: entry, stance: false }).pose : entry);
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  root.position.set(0, 0, 0); root.quaternion.identity(); root.updateMatrixWorld(true);
  const { spine, neck, head, pelvis } = rig, links = [...spine, neck, head].filter(Boolean), before = links.map(aim), free = aim(pelvis);
  // The balance counts from the middle of the shoes, which lies ahead of the
  // ankles. An upright body stands over it.
  const body = stand(plan, rig, time), { now } = body, lag = trunkAt(plan, time - .1);
  pelvis.b.position.copy(body.pelvis).applyMatrix4(new Matrix4().copy(pelvis.b.parent.matrixWorld).invert());
  setWorld(pelvis, body.orient.clone().multiply(free));
  for (const side of sides) poseLeg(rig[side], body.feet[side], 0);
  spine.forEach((link, i) => setWorld(link, body.orient.clone().slerp(tip(body.lean, 1), (i + 1) / spine.length).multiply(before[i])));
  // Free arms hang down from a trunk that leans, the one on the lower side away
  // from it, and one goes out when the person steps.
  for (const side of sides) if (!plan.holds.some(h => h.side === side) && !pose.joints?.['shoulder_' + side[0]]) {
    const { up, late } = arm[side], lean = trunkAt(plan, time - late), out = sign(side) * (START.out * degree * up + Math.max(0, sign(side) * lean.x));
    carryArm(skeleton, side, rig[side].arm, rotation(Z, out).multiply(rotation(X, -1.15 * lean.z - START.ahead * degree * up)).multiply(aim(rig[side].arm)));
    if (up) setWorld(rig[side].forearm, rotation(X, -START.bend * degree * up).multiply(aim(rig[side].forearm)));
  }
  // The head stays level, a little late. In a step it goes along with the trunk
  // and looks for the floor.
  if (neck && head) [[neck, START.neck, .4], [head, START.head, 1]].forEach(([link, share, nod], i) => {
    const back = share * (1 - START.loose * start);
    setWorld(link, tip({ x: body.lean.x - back * lag.x, z: body.lean.z - back * lag.z + nod * START.nod * degree * start }, 1).multiply(before[3 + i]));
  });
  pelvis.b.updateWorldMatrix(true, true);
  // The knees give to reach low handles.
  if (stood) {
    const object = { position: new Vector3(0, 0, stood.at), quaternion: tip(stood.parked.lean(time), 1) }, targets = handleTargets(rig, { ...stood, arms }, object);
    const length = .97 * (arms.upper + arms.fore), down = Math.max(...stood.holding.map(side => {
      const way = at(rig[side].arm.b).sub(targets[side].position), short = way.y - Math.sqrt(Math.max(0, length ** 2 - way.x ** 2 - way.z ** 2));
      return .006 * Math.log1p(Math.exp(Math.min(30, short / .006)));
    }));
    body.pelvis.y -= down;
    pelvis.b.position.copy(body.pelvis).applyMatrix4(new Matrix4().copy(pelvis.b.parent.matrixWorld).invert());
    pelvis.b.updateWorldMatrix(false, true);
    for (const side of sides) { body.feet[side].hip.y -= down; poseLeg(rig[side], body.feet[side], 0); }
    pelvis.b.updateWorldMatrix(false, true);
  }
  const hands = {}, result = { time, hands, lean: { x: body.lean.x / degree, z: body.lean.z / degree }, force: Object.fromEntries(plan.holds.map((h, i) => [h.side, now.forces[i]])), margin: now.margin, pressure: now.pressure, planted: Object.fromEntries(sides.map(side => [side, body.feet[side].planted])), step: plan.steps.find(s => time > s.lift && time < s.land)?.side ?? null };
  const grip = { spine: false, forearmRadius: .062 * (arms.upper + arms.fore) }, into = p => p.applyQuaternion(quaternion).add(position);
  if (hold) {
    const { b } = rig[hold.hand].arm, arm = arms.upper + arms.fore;
    let shoulder, point, axis, swing, target;
    // The trunk goes along with an arm that is stretched out.
    for (let pass = 0; pass < 5; pass++) {
      shoulder = at(b);
      ({ point, axis, swing } = holdNow(plan, now.forces[0], shoulder, ASIDE));
      target = holdTarget(hold, point, axis, shoulder, arms);
      const way = target.position.clone().sub(shoulder), far = way.length(), short = far / arm - STRETCH, over = short > 0 ? short * short / (short + .01) : 0;
      if (over < 1e-4 || pass === 4) break;
      const angle = over * arm / (shoulder.y - at(spine[0].b).y), bend = { x: angle * way.x / far, z: angle * way.z / far };
      const turned = spine.map(aim);
      spine.forEach((link, i) => setWorld(link, tip(bend, (i + 1) / spine.length).multiply(turned[i])));
      spine[0].b.updateWorldMatrix(false, true);
    }
    // Where the head is in the way, the hand holds on further out, and else the
    // arm brushes past it.
    let best;
    const solve = (out, slim) => {
      if (out) {
        ({ point, axis, swing } = holdNow(plan, now.forces[0], shoulder, ASIDE - out));
        target = holdTarget(hold, point, axis, shoulder, arms);
      }
      const { positionError } = hands[hold.hand] = solveHandChain(skeleton, hold.hand, target, { ...grip, forearmRadius: slim * grip.forearmRadius });
      if (!(positionError >= best?.positionError)) best = { positionError, out, slim };
      return positionError < .001;
    };
    if (![[0, 1], ...hold.type === 'pole' ? [] : [[.08, 1], [.16, 1], [.24, 1], ...plan.strict ? [] : [[.16, .5], [.16, 0]]]].some(way => solve(...way))) {
      ({ point, axis, swing } = holdNow(plan, now.forces[0], shoulder, ASIDE));
      target = holdTarget(hold, point, axis, shoulder, arms);
      solve(best.out, best.slim);
    }
    result.hold = { point: into(point), position, quaternion, swing };
  }
  if (stood) {
    const object = { position: new Vector3(0, 0, stood.at), quaternion: tip(stood.parked.lean(time), 1) }, targets = handleTargets(rig, { ...stood, arms }, object);
    for (const side of stood.holding) hands[side] = solveHandChain(skeleton, side, targets[side], grip);
    result.thing = { position: into(object.position), quaternion: quaternion.clone().multiply(object.quaternion), ...stood.parked.parts && { parts: stood.parked.parts(time) } };
  }
  // Into the vehicle, and along with it.
  root.quaternion.copy(quaternion); root.position.copy(position); root.updateMatrixWorld(true);
  return result;
}
