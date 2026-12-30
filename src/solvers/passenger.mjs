// A person who stands in a vehicle, alone or with a pram or a rollator, at any
// time of a ride. The feet stay where they are until the body would fall past
// them, a hand has hold of a pole, a rail, a strap or the handles, and the other
// one is free. Who sits on wheels: passenger-seat.mjs. Metres, seconds, radians.
// Method and sources: docs/passengers.md.
import { resolveGravity } from './gravity.mjs';
import { Line3, Matrix4, Quaternion, Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { evened, mannerOf, planBalance } from './balance.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { X, Y, Z, carryArm, face, poseLeg, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';
import { ASIDE, RADIUS, followArm, holdTarget, shoulderHeight, standHold } from './hand-holds.mjs';
import { parkThing } from './parked.mjs';
import { blendArm, graspAt, planElbow, readArm, swingStrap } from './passenger-arm.mjs';
import { planLife } from './passenger-life.mjs';
import { evaluateSeated, planSeated } from './passenger-seat.mjs';
import { readPusher } from './push-force.mjs';
import { handleTargets } from './push.mjs';
import { measureArms, takeHold } from './push-plan.mjs';
import { table } from './rolling.mjs';
import { keyOf } from '../shared/seeded.mjs';

const sign = side => side === 'left' ? 1 : -1;
const at = b => b.getWorldPosition(new Vector3());
const aim = ({ b, q }) => b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert());
// Height of the centre of the body, share of the arm that a hold may take, and
// how far a shoulder sinks when the body leans or steps. `GIVE` is how
// far the knees let it down to a low handle, and `BENT` the reach to it at rest.
// The eyes lie `EYES` above the joint of the head.
const CENTRE = 1.13, REACH = .97, SINK = .04, GIVE = .1, BENT = .8, EYES = .08;
// A foot in the air may be off the floor by this share of the leg more than its
// path says. The heel of a foot comes up when the hips would sink below the share `from` of
// the leg, all the way, in radians, when they would sink by the share `over` more,
// `within` so many seconds after it has landed.
const SWING = .3, HEEL = { from: .93, over: .3, most: .75, within: .2 };
// Feet further off than `from` of the leg draw the hips towards them by up to `most` of it,
// evened out over so many frames before and after.
const LUNGE = { from: .33, most: .45, near: 12 };
// How far a shin leans over its shoe, in radians, before the heel comes up, and over how
// much more of it that sets in: about 30 degrees in all. Evened out over `near` frames.
const ANKLE = { from: 24 * degree, soft: .1, near: 5 };
// Who takes hold again looks for the hold first: the eyes go there so many seconds before
// the hand, then the head, by `share` of the way and up to so many degrees to the side and
// up. The eyes do the rest, and both stay for `after` seconds.
const SEEK = { eyes: .6, head: .5, turn: .4, share: .78, yaw: 52, up: 33, side: 24, roll: 24, after: .05, back: .55 };
// Share of its length at which an arm takes the trunk along.
const STRETCH = .9;
// How far the knees let the body down while the hands take load, as a share of the
// leg. An arm that hangs on a strap straightens with it, all the way at the
// share `soon` of its force.
// Once the push is steady the knees keep the share `stays` of it.
// All of this together stays under the share `soft` of the leg, and it is gone where a step
// or the hips behind the feet take the body down by the share `sunk` already.
const BRACE = .035, HANG = { down: .06, soon: .5 }, STAYS = .05, LOW = { soft: .065, sunk: .04 };
// In a push that is hard to stand through people crouch, by these shares of the leg,
// and bend the hips by so many radians, of which a share `stays` after the step.
const CROUCH = { down: .025, bend: .28, stays: .25 };
// Who has a pram or a rollator draws up to it for a push, by this share of the leg.
const DRAWN = .035;
// Radians by which the trunk leans into a push that is about to come, for each m/s².
const READY = .022;
// The hips answer a push at once, and the trunk follows with this share of the lean.
const TRUNK = .8;
// What a catching step does to the rest of the body: degrees that the arms go out
// and forward and bend, that the head nods and the eyes drop, and the share of the
// lean that the neck and the head take back, less by `loose`. The arm on the side of
// the step moves by the share `same` of the other one. A hard push alone takes the arms
// out by the share `push`.
const START = { out: 38, ahead: 24, bend: 34, push: .35, nod: 9, eyes: 14, neck: .5, head: .88, loose: .45, same: .35 };
// Degrees by which a free arm lifts, bends, goes in and turns the palm down, when the hand
// comes up in front of the body for a moment.
const HANDY = { ahead: 9, bend: 46, in: 26, turn: 30 };
// What an arm does with each hold: newtons per metre, newton seconds per metre,
// the most it gives, and the share of a push that it takes. A strap only pulls
// back once it hangs aslant: `pull` is the weight that the hand puts on it.
const HOLDS = { pole: { stiffness: 420, damping: 60, most: 75, share: .55 }, rail: { stiffness: 380, damping: 55, most: 48, share: .5 }, strap: { pull: 65, damping: 22, most: 45, share: .3 },
  // Each hand on the handles of a thing that stands with its brakes on.
  handle: { stiffness: 300, damping: 60, most: 70, share: .35 } };
// Where that is not enough people grip harder and keep the arm bent: so many
// times the force.
const FIRM = 1.7;
// An arm is tight from this share of its length on, and lets go up to so many seconds
// before it is straight, which is when the hand would miss its hold by STRAIGHT metres.
const TIGHT = { from: .955, within: .2 }, STRAIGHT = .0003;
// How deep an arm may brush past the head or the trunk, in metres.
const BRUSH = .03;

// `motion` is the result of `vehicleMotion`, or { duration, at(t) } of your own
// with the acceleration of the floor in the frame of the vehicle. `place` is
// where the person stands or sits in it: { x, z, yaw }, in degrees to the left. `stance` sets the feet:
// `width` between them, `stagger`, how far the left foot is ahead, and `out`, the
// turn of the toes in degrees. `hold` is a type, a hold of `standHold` or your own, or null.
// `thing` is what stands in front with its brakes on, and `hands` are those on
// its handles. `seat` is what the person sits in, against a `board` or not.
export function planPassenger(options) {
  const { human, motion, hand = 'right', place = {}, stance = {}, person, steps = true, letGo = true, thing, load, hands, seat, board, seed = 0, gravity = human?.gravity ?? motion?.gravity } = options;
  let { hold } = options;
  expectOptions(options, ['human', 'motion', 'hold', 'hand', 'place', 'stance', 'person', 'steps', 'letGo', 'thing', 'load', 'hands', 'seat', 'board', 'seed', 'gravity'], 'option for a passenger');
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
      // How far the body can go down before a raised arm gets straight.
      spare: type === 'handle' || up < .2 ? Infinity : Math.max(.008, long - Math.hypot(x - sign(side) * arms.half, up, z)),
      arm: { height: shoulder, x: x - sign(side) * arms.half, z: z - (shoe.heel + shoe.toe) / 2, reach: Math.sqrt(Math.max(.01, long ** 2 - (up + (type === 'handle' ? GIVE : SINK)) ** 2)), near: type === 'handle' ? Math.sqrt(Math.max(0, (.45 * (arms.upper + arms.fore)) ** 2 - up * up)) : { pole: .54, rail: .22, strap: 0 }[type] * (arms.upper + arms.fore), slack: type === 'handle' ? .02 : .07 } };
  };
  const holds = held ? [grip(held.type, held.hand, held.at, held.length)] : [], firm = () => [grip(held.type, held.hand, held.at, held.length, FIRM), ...holds.slice(1)];
  const post = held?.type === 'pole' ? { x: held.at[0], z: held.at[2], radius: held.radius ?? RADIUS.pole } : null;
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
  const life = planLife({ motion: own, duration, seed: keyOf([seed, height.toFixed(3)]), legLength: L, free: !holds.length });
  const ride = (motion, duration, holds, torn, near) => {
    const balance = planBalance({ motion: t => motion(clamp(t - manner.late, 0, duration)), duration, feet, shoe, height, mass, holds, manner, steps, room, post, letGo: torn, near, gravity: field });
    if (balance.steps.length) adultsOnly(human, 'A step that catches the balance');
    const plan = { ...base, duration, balance, manner, life, shoe, hold: held, holds, arms, mass, steps: balance.steps, releases: balance.releases, ...stood && { thing: stood.thing, stood, margins: stood.parked.margins } };
    plan.drawn = draw(plan, rig);
    plan.low = settle(plan, rig);
    return { ...plan, heel: heels(plan, rig) };
  };
  if (!held) return ride(own, duration, holds);
  const still = stillFigure(human), calm = ride(() => ({}), .1, holds);
  checkHold(human, { ...calm, ...arrange(still, calm, () => ({})) });
  let refused;
  // The hand holds on as it likes, then harder, and in the end it is torn off.
  const attempt = (holds, torn, near) => {
    const plan = ride(own, duration, holds, torn, near), whole = { ...plan, ...arrange(still, plan, own) }, off = tornAt(still, whole);
    return { plan: whole, off };
  };
  const tell = t => RangeError(`This tears the hand off its hold, after ${t.toFixed(1)} s: ask less of the floor`);
  for (const holding of [holds, firm()]) {
    try {
      const { plan, off } = attempt(holding);
      if (off === null) return plan;
      refused = tell(off);
    } catch (error) { if (!(error instanceof RangeError)) throw error; refused = error; }
  }
  if (!letGo || !steps) throw refused;
  let torn = [], near = 0;
  for (let round = 0; round < 10; round++) {
    const { plan, off } = attempt(firm(), torn, near);
    if (off === null) return plan;
    const known = plan.releases.map(r => r.lift).filter(t => t < off), last = plan.releases.findLast(r => r.hold && r.hold < off);
    // Too far away just after the hand came back: it goes back later.
    if (last && off < last.hold + .6 && near < .25) { near += .06; torn = known; } else torn = [...known, Math.max(off - .04, (known.at(-1) ?? 0) + .1)];
    refused = tell(off);
  }
  throw refused;
}

// The figure as it stands before the ride does anything to it. Planning poses its
// joints many times over, and the skin not at all.
function stillFigure(human) {
  const { skeleton, root } = human;
  human.setPose({ surfaceY: 0 });
  root.position.set(0, 0, 0); root.quaternion.identity(); root.updateMatrixWorld(true);
  const rest = skeleton.bones.map(b => [b, b.quaternion.clone(), b.position.clone()]);
  return { human, skeleton, rig: rigFor(skeleton), pose(plan, t) {
    for (const [b, q, p] of rest) { b.quaternion.copy(q); b.position.copy(p); }
    root.updateMatrixWorld(true);
    return poseBody(this, plan, t);
  } };
}

// The path of the arm on its hold, how the arm is when it comes off, and how a strap
// swings that nobody holds.
function arrange(still, plan, motion) {
  const { hold, duration, releases, arms } = plan;
  let body;
  const elbow = planElbow({ human: still.human, hold, duration, radius: .062 * (arms.upper + arms.fore), held: t => { const { held, arm } = graspAt(releases, t); return held || arm > .02; }, busy: t => busy(plan, t) ? 1 : plan.life.brace(t) > .35 ? .3 : .1,
    pose: t => { body = still.pose(plan, t); pullTrunk(still.rig, plan, body.now, 1); },
    target: out => aimHand(still.rig, plan, body.now, out).target });
  const whole = { ...plan, elbow };
  for (const r of releases) {
    const { swing, bends } = holdOn(still, whole, still.pose(whole, r.lift).now, r.lift);
    r.bends = bends;
    const lost = readArm(still.skeleton, hold.hand), step = 1 / 120;
    holdOn(still, whole, still.pose(whole, r.lift - step).now, r.lift - step);
    r.arm = { lost, before: readArm(still.skeleton, hold.hand), step };
    if (swing) r.from = new Vector3(0, -hold.length, 0).applyQuaternion(swing);
    if (r.reach !== null) r.look = [r.reach, r.hold].map(t => {
      still.pose(whole, t);
      const way = new Vector3(...hold.at).sub(at(still.rig.head.b)).setY(hold.at[1] - at(still.rig.head.b).y - EYES * plan.legLength);
      return { yaw: Math.atan2(way.x, way.z) / degree, pitch: -Math.atan2(way.y, Math.hypot(way.x, way.z)) / degree };
    });
  }
  return { elbow, swing: hold.type === 'strap' && releases.length ? swingStrap(hold, motion, duration, releases) : null };
}

// Where the head goes at time t, and the eyes in it, in degrees: about as they like, and to
// the hold before the hand takes it again.
function lookAt({ life, releases }, t) {
  const own = life.head(t), look = { tilt: own.tilt, yaw: own.yaw / degree, pitch: own.pitch / degree, eyes: { ...own.eyes } };
  for (const { reach, hold, look: to } of releases) if (to && t > reach - SEEK.eyes && t < hold + SEEK.after + SEEK.back) {
    const u = smooth((t - reach) / (hold - reach)), leave = 1 - smooth((t - hold - SEEK.after) / SEEK.back), [yaw, pitch] = ['yaw', 'pitch'].map(key => to[0][key] + (to[1][key] - to[0][key]) * u);
    const turned = leave * smooth((t - reach + SEEK.head) / SEEK.turn), seen = leave * smooth((t - reach + SEEK.eyes) / .12);
    look.yaw += turned * (clamp(SEEK.share * yaw, -SEEK.yaw, SEEK.yaw) - look.yaw); look.pitch += turned * (clamp(SEEK.share * pitch, -SEEK.up, SEEK.up) - look.pitch);
    look.eyes.yaw += seen * (clamp(yaw - look.yaw, -SEEK.side, SEEK.side) - look.eyes.yaw); look.eyes.pitch += seen * (clamp(pitch - look.pitch, -SEEK.roll, SEEK.roll) - look.eyes.pitch);
  }
  return look;
}

// When the arm has to be looked at closely.
const busy = ({ balance, steps, releases }, t) => { const { lean, x, z } = balance.sample(t); return Math.hypot(lean.x, lean.z) > .12 || Math.hypot(x, z) > .06 || steps.some(({ lift, land }) => t > lift - .2 && t < land + .6) || releases.some(({ lift, hold }) => t > lift - .2 && !(t > hold + .3 && hold)); };

// When the hand comes off its hold, because the body steps, leans far or moves away,
// or keeps it only where the arm would go through the head. Null when it stays on.
// A hand comes off before the arm is quite straight, where the elbow would jump.
function tornAt(still, plan) {
  const arm = plan.arms.upper + plan.arms.fore;
  let tight = 0;
  for (let t = 0, on = true; t < plan.duration; t += 1 / 60) {
    const { held } = graspAt(plan.releases, t);
    if (on && !held && tight) return t - tight;
    on = held;
    if (!held || !busy(plan, t)) { tight = 0; continue; }
    const { positionError, clearance, position, shoulder } = holdOn(still, plan, still.pose(plan, t).now, t).hand;
    tight = position.distanceTo(shoulder) > TIGHT.from * arm ? Math.min(tight + 1 / 60, TIGHT.within) : 0;
    if (positionError > STRAIGHT || clearance < -BRUSH) return t - tight;
  }
  return null;
}

// Refuses a hold that goes through the person at rest, that lies behind, or that
// takes the arm through the chest.
function checkHold(human, plan) {
  const { hold, arms } = plan, { capsules, positionError, shoulder, elbow } = evaluatePassenger(human, { ...plan, place: { x: 0, z: 0, yaw: 0 } }, 0).hands[hold.hand], [x, y, z] = hold.at;
  const gap = p => Math.min(...capsules.map(c => new Line3(c.a, c.end).closestPointToPoint(p, true, new Vector3()).distanceTo(p) - c.radius));
  const wrong = (hold.type === 'pole' ? [-.4, -.2, 0, .2, .4] : [0]).some(up => gap(new Vector3(x, y + up, z)) < hold.radius) ? 'goes through the body' : z < -.05 ? 'is behind it' : positionError > .002 ? "is not where this person's hand gets to"
    : [.5, .75, 1].some(u => gap(shoulder.clone().lerp(elbow, u)) < .085 * (arms.upper + arms.fore)) ? `takes the ${hold.hand} arm through the chest` : null;
  if (wrong) throw RangeError(`Expected a hold ahead of the body or beside it: this ${hold.type} ${wrong}`);
}

// The body at time t in the frame of its first stance: the pelvis over the feet,
// and how high the legs let it stand.
function legs(plan, rig, t) {
  const now = { ...plan.balance.sample(t), busy: stepping(plan.steps, t) }, feet = plan.balance.feet(t);
  const { height } = plan.balance, L = rig.legLength, own = plan.life.stand(t), wide = 1 + smooth((Math.hypot(feet.left.x - feet.right.x, feet.left.z - feet.right.z) / L - .4) / .35), idle = { x: wide * own.x, z: own.z + (plan.stood ? DRAWN * L * plan.life.brace(t) : 0) };
  const { base: under } = now, into = readyAt(plan, t), lean = { x: now.lean.x + into.x, z: now.lean.z + into.z + bentAt(plan, t) };
  // The hips go the other way when the trunk bends, and keep the centre where
  // the balance has it.
  const shift = key => idle[key] + under[key] + (now[key] - under[key] - .244 * height * lean[key]) / .84, orient = tip(lean, plan.manner.pelvis).multiply(rotation(Z, own.drop)), pelvis = new Vector3(shift('x'), 0, shift('z')), body = {};
  const middle = rig.left.offset.clone().lerp(rig.right.offset, .5), first = plan.balance.start;
  const drawn = plan.drawn, base = new Vector3(first[0] + pelvis.x + (drawn ? drawn.x(t) : 0), 0, first[1] + pelvis.z + (drawn ? drawn.z(t) : 0));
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
    const up = () => ankle.y - hip.y + Math.sqrt(Math.max(.05, most * most - (hip.x - ankle.x) ** 2 - (hip.z - ankle.z) ** 2));
    // The heel of a foot that stays far behind comes up, and the ball keeps its place.
    // Evenly so, from the landing on and into the next step.
    const rise = HEEL.most * smooth((HEEL.from * most + leg.height - up()) / (HEEL.over * most)) * smooth(f.since / HEEL.within) * (f.planted ? 1 : 1 - smooth(f.swing / .6));
    if (rise > 1e-4) {
      const { ball } = leg;
      ankle.add(ball.clone().sub(ball.clone().applyQuaternion(rotation(X, rise))).applyQuaternion(face(f.yaw)));
      Object.assign(body[side], { pitch: body[side].pitch - rise, toeBend: rise, planted: false });
    }
    // A foot in the air can come up while it is far from the body, but not when it lands.
    return up() + (f.planted || f.back ? 0 : SWING * L * Math.sin(Math.PI * clamp(f.swing / .9)) ** 2);
  });
  // Soft knees, softer round a step.
  const w = .004 + .03 * now.busy;
  return { now, feet: body, orient, base, middle, low: -w * Math.log(heights.reduce((sum, h) => sum + Math.exp(-h / w), 0)) };
}

// The hips go some way towards a foot that is far off. Else they would sink to the
// floor between the feet.
function draw(plan, rig) {
  const step = 1 / 60, count = Math.ceil(plan.duration / step) + 1, most = LUNGE.most * rig.legLength, lists = { x: [], z: [] };
  for (let i = 0; i < count; i++) {
    const t = Math.min(plan.duration, i * step), feet = plan.balance.feet(t), { feet: body } = legs(plan, rig, t), sum = { x: 0, z: 0 };
    for (const side of sides) {
      const { hip, ankle } = body[side], { planted, swing } = feet[side], far = Math.hypot(ankle.x - hip.x, ankle.z - hip.z), over = Math.max(0, far - LUNGE.from * rig.legLength);
      // A foot in the air counts less.
      const pull = (planted ? 1 : Math.max(1 - smooth(swing / .4), smooth((swing - .5) / .5))) * most * Math.tanh(over * over / (over + .05) / most) / (far || 1);
      sum.x += pull * (ankle.x - hip.x); sum.z += pull * (ankle.z - hip.z);
    }
    for (const key of ['x', 'z']) lists[key].push(sum[key]);
  }
  return Object.fromEntries(Object.entries(lists).map(([key, list]) => [key, table(evened(list, LUNGE.near), step)]));
}

// The body comes down in good time for a long step: it is as low as it has to be
// within a fifth of a second, and that changes evenly.
function settle(plan, rig) {
  const step = 1 / 60, near = 12, count = Math.ceil(plan.duration / step) + 1, lows = Array.from({ length: count }, (_, i) => legs(plan, rig, Math.min(plan.duration, i * step)).low);
  // Who holds on goes down against the push, by the share that the hands take of
  // what they can.
  const hangs = plan.hold?.type === 'strap', most = plan.holds.reduce((sum, h) => sum + h.most.x, 0) * (hangs ? HANG.soon : 1), down = lows.map((_, i) => !most ? 0 : (hangs ? HANG.down : BRACE) * rig.legLength * smooth(plan.balance.sample(Math.min(plan.duration, i * step)).forces.reduce((sum, f) => sum + Math.hypot(...Object.values(f)), 0) / most) * (STAYS + (1 - STAYS) * plan.life.give(Math.min(plan.duration, i * step))));
  const around = (list, i, each) => { for (let k = -near; k <= near; k++) each(list[clamp(i + k, 0, count - 1)], k); };
  const least = lows.map((_, i) => { let low = Infinity; around(lows, i, x => { low = Math.min(low, x); }); return low; });
  const { life, releases, stood } = plan, spare = Math.min(...plan.holds.map(h => h.spare)), depth = LOW.soft * rig.legLength, own = lows.map((_, i) => {
    const t = Math.min(plan.duration, i * step), crouch = CROUCH.down * rig.legLength * life.crouch(t) * (STAYS + (1 - STAYS) * life.give(t));
    const all = down[i] + life.stand(t).down * (stood ? 1.6 : 1) + crouch, soft = all / (1 + (all / depth) ** 4) ** .25;
    // Hips that sink anyway go no further down for the push, or the person would sit down.
    const wish = soft * (1 - smooth((least[0] - least[i]) / (LOW.sunk * rig.legLength)));
    // A hand on a raised hold keeps the body up.
    if (spare === Infinity) return wish;
    const held = spare * Math.tanh(wish / spare), now = graspAt(releases, t);
    return held + (wish - held) * (now.held ? 0 : smooth((t - now.from.lift) / .3) * (1 - now.trunk));
  });
  return table(least.map((_, i) => { let sum = 0, all = 0; around(least, i, (x, k) => { const w = (1 - (k / (near + 1)) ** 2) ** 2; sum += w * (x - own[clamp(i + k, 0, count - 1)]); all += w; }); return sum / all; }), step);
}

function stand(plan, rig, t) {
  const feet = plan.balance.feet(t);
  const { now, feet: body, orient, base, middle } = legs(plan, rig, t), L = rig.legLength, low = plan.low(t);
  const y = low - .002 * L - .015 * L * smooth(Math.hypot(now.turn.x, now.turn.z) / .3) + clamp(now.dip, -.03, .002);
  for (const side of sides) {
    const { hip, ankle, planted } = body[side], most = .998 * (rig[side].a + rig[side].b);
    hip.y += y;
    const far = ankle.distanceTo(hip), over = far - most;
    // A leg that is nearly straight in the air takes its foot up a little, but not where the foot leaves the floor or lands.
    if (!feet[side].planted && !planted && over > -.01) ankle.lerp(hip, smooth(feet[side].swing / .2) * smooth((1 - feet[side].swing) / .2) * (.5 * (over + .01) ** 2 / Math.max(.02, over + .01) / far + Math.max(0, .5 * over / far)));
  }
  return { now, feet: body, orient, lean: backAt(plan, t), pelvis: base.setY(y).sub(middle.clone().applyQuaternion(orient)) };
}

// How far the trunk leans at time t: with the balance, against the shaking floor,
// into a push that comes, and forward in a crouch.
function backAt(plan, t) {
  const { x, z } = trunkAt(plan, t), shaken = plan.life.trunk(t), into = readyAt(plan, Math.max(0, t - plan.manner.trunk));
  return { x: x + shaken.x + into.x, z: z + shaken.z + into.z + bentAt(plan, t) };
}
const readyAt = ({ life }, t) => { const { x, z } = life.coming(t), ready = READY * life.brace(t), into = a => .09 * Math.tanh(ready * a / .09); return { x: into(x), z: into(z) }; };
const bentAt = ({ life, steps }, t) => CROUCH.bend * life.crouch(t) * (CROUCH.stays + (1 - CROUCH.stays) * stepping(steps, t));

// How far the balance alone bends it.
const trunkAt = ({ balance, manner }, t) => { const { x, z } = balance.sample(Math.max(0, t - manner.trunk)).lean; return { x: TRUNK * x, z: TRUNK * z }; };

// 1 while a foot catches the body, and soon before and after. It begins as the person
// decides on the step.
const stepping = (steps, t) => steps.reduce((most, { told, lift, land, back }) => back ? most : Math.max(most, smooth((t - told) / Math.max(.18, lift - told)) * (1 - smooth((t - land) / .4))), 0);

// How far the arms or the head answer the catching steps, `late` by so many
// seconds and back in `rest`. They go before the foot does.
const answer = (steps, t, late, rest, size = () => 1) => 1 - steps.filter(s => !s.back).reduce((left, { side, told, land }) => left * (1 - size(side) * smooth((t - late - told) / .3) * (1 - smooth((t - late - land) / rest))), 1);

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

// Legs, trunk, free arms and head at time t, on the joints of a figure that stands
// upright in the origin.
function poseBody({ skeleton, rig }, plan, time, pose = {}) {
  const { arms, stood, life } = plan, { spine, neck, head, pelvis } = rig, links = [...spine, neck, head].filter(Boolean), before = links.map(aim), free = aim(pelvis);
  const start = answer(plan.steps, time, 0, .8), low = life.crouch(time);
  // The balance counts from the middle of the shoes, which lies ahead of the
  // ankles. An upright body stands over it.
  const body = stand(plan, rig, time), lag = backAt(plan, Math.max(0, time - .1)), look = lookAt(plan, time), wander = pose.gaze ? 0 : 1;
  pelvis.b.position.copy(body.pelvis).applyMatrix4(new Matrix4().copy(pelvis.b.parent.matrixWorld).invert());
  setWorld(pelvis, body.orient.clone().multiply(free));
  const feet = body.feet;
  body.feet = poseLegs(rig, plan, feet, time);
  spine.forEach((link, i) => setWorld(link, body.orient.clone().slerp(tip(body.lean, 1), (i + 1) / spine.length).multiply(before[i])));
  // Free arms hang down from a trunk that leans, the one on the lower side away
  // from it, swing with the floor, and one goes out when the person steps.
  for (const side of sides) if (!pose.joints?.['shoulder_' + side[0]] && (side === plan.hold?.hand ? !graspAt(plan.releases, time).held : !plan.holds.some(h => h.side === side))) {
    const late = side === 'left' ? .08 : .02, thrown = answer(plan.steps, time, late, .65, foot => foot === side ? START.same : 1), up = thrown + START.push * low * (1 - thrown), lean = trunkAt(plan, Math.max(0, time - late)), hang = life.arm(side, time), busy = life.hand(side, time) * (1 - up);
    const out = sign(side) * (START.out * degree * up + Math.max(0, sign(side) * lean.x) + Math.max(-.05, sign(side) * hang.x) + hang.out);
    carryArm(skeleton, side, rig[side].arm, rotation(Z, out).multiply(rotation(X, -1.15 * lean.z - hang.z - (START.ahead * up + HANDY.ahead * busy) * degree)).multiply(aim(rig[side].arm)));
    const fore = rotation(Y, -sign(side) * HANDY.in * degree * busy).multiply(rotation(X, -(START.bend * up + HANDY.bend * busy + hang.bend) * degree - .5 * Math.max(0, hang.z)));
    if (busy > 0) fore.premultiply(new Quaternion().setFromAxisAngle(Y.clone().negate().applyQuaternion(fore), sign(side) * HANDY.turn * degree * busy));
    setWorld(rig[side].forearm, fore.multiply(aim(rig[side].forearm)));
  }
  // The head stays level, a little late, and looks around. In a step it goes along
  // with the trunk and looks for the floor.
  if (neck && head) [[neck, START.neck, .4], [head, START.head, 1]].forEach(([link, share, nod], i) => {
    const back = share * (1 - START.loose * start), turned = rotation(Y, wander * nod * look.yaw * degree).multiply(rotation(X, wander * nod * look.pitch * degree));
    setWorld(link, tip({ x: body.lean.x - back * lag.x + nod * look.tilt.x, z: body.lean.z - back * lag.z + nod * (look.tilt.z + START.nod * degree * start) }, 1).multiply(turned).multiply(before[3 + i]));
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
    for (const side of sides) feet[side].hip.y -= down;
    body.feet = poseLegs(rig, plan, feet, time);
    pelvis.b.updateWorldMatrix(false, true);
  }
  return body;
}

// The foot with its heel `by` radians higher over the ball, which keeps its place. A `shod`
// one stands on the bent sole.
function onBall({ ball, sole }, foot, by, shod) {
  if (by < 1e-5) return { ...foot };
  const flat = face(foot.yaw), turned = pitch => ball.clone().applyQuaternion(rotation(X, -pitch)).applyQuaternion(flat), pitch = foot.pitch - by, toeBend = foot.toeBend + by;
  const ankle = turned(foot.pitch).sub(turned(pitch)).add(foot.ankle);
  if (shod && sole) ankle.y = foot.ankle.y + sole(pitch, toeBend).height - sole(foot.pitch, foot.toeBend).height;
  return { ...foot, ankle, pitch, toeBend, planted: false };
}
const poseLegs = (rig, plan, feet, t) => Object.fromEntries(sides.map(side => { const foot = onBall(rig[side], feet[side], plan.heel[side](t), true); poseLeg(rig[side], foot, 0); return [side, foot]; }));

// An ankle bends only so far under a shin that leans ahead. Beyond that the heel comes up.
function heels(plan, rig) {
  const step = 1 / 60, count = Math.ceil(plan.duration / step) + 1, lists = { left: [], right: [] };
  for (let i = 0; i < count; i++) { const { feet } = stand(plan, rig, Math.min(plan.duration, i * step)); for (const side of sides) lists[side].push(bentAnkle(rig[side], feet[side])); }
  return Object.fromEntries(sides.map(side => [side, table(evened(lists[side], ANKLE.near), step)]));
}
function bentAnkle(leg, foot) {
  const flat = face(foot.yaw), pole = Z.clone().applyQuaternion(face(.55 * foot.yaw)), rest = Math.atan2(leg.ball.z, -leg.ball.y);
  // How much of `by` is needed, when the heel is that much higher.
  const more = by => {
    const { ankle, pitch } = onBall(leg, foot, by), axis = ankle.clone().sub(foot.hip), far = axis.length(), along = (far * far + leg.a ** 2 - leg.b ** 2) / (2 * far);
    axis.divideScalar(far);
    const knee = foot.hip.clone().addScaledVector(axis, along).addScaledVector(pole.clone().projectOnPlane(axis).normalize(), Math.sqrt(Math.max(0, leg.a ** 2 - along ** 2)));
    const over = knee.negate().add(ankle).angleTo(leg.ball.clone().applyQuaternion(rotation(X, -pitch)).applyQuaternion(flat)) - rest + by - ANKLE.from;
    return over > 0 ? over * over / (over + ANKLE.soft) : 0;
  };
  if (!more(0)) return 0;
  // A heel that is higher takes the knee further ahead, so the angle has to be looked for.
  let low = 0, high = 1;
  for (let i = 0; i < 16; i++) { const by = (low + high) / 2; if (more(by) > by) low = by; else high = by; }
  return low;
}

// The trunk goes along with an arm that is stretched out, by the `share` of it.
// Returns how it bent.
function pullTrunk(rig, plan, now, share) {
  const { hold, arms } = plan, { spine } = rig, { b } = rig[hold.hand].arm, arm = arms.upper + arms.fore, bends = [];
  for (let pass = 0; pass < 4; pass++) {
    const shoulder = at(b), { point, axis } = holdNow(plan, now.forces[0], shoulder, ASIDE), way = holdTarget(hold, point, axis, shoulder, arms).position.sub(shoulder), far = way.length(), short = far / arm - STRETCH, over = share * (short > 0 ? short * short / (short + .035) : 0);
    if (over < 1e-4) break;
    const angle = Math.min(.3, over * arm / (shoulder.y - at(spine[0].b).y));
    bends.push({ x: angle * way.x / far, z: angle * way.z / far });
    bendTrunk(rig, bends.at(-1), 1);
  }
  return bends;
}
function bendTrunk({ spine }, bend, share) {
  const turned = spine.map(aim);
  spine.forEach((link, i) => setWorld(link, tip(bend, share * (i + 1) / spine.length).multiply(turned[i])));
  spine[0].b.updateWorldMatrix(false, true);
}

// Where the hand goes with its hold so far `out`, as a share of the arm.
function aimHand(rig, plan, now, out) {
  const shoulder = at(rig[plan.hold.hand].arm.b), { point, axis, swing } = holdNow(plan, now.forces[0], shoulder, ASIDE - out);
  return { point, swing, target: holdTarget(plan.hold, point, axis, shoulder, plan.arms) };
}

// The hand on its hold at time t, or on the way from it and back.
function holdOn({ skeleton, rig }, plan, now, t) {
  const { hold, arms, elbow, releases } = plan, side = hold.hand, grasp = graspAt(releases, t);
  if (!elbow) { pullTrunk(rig, plan, now, 1); const { point, swing, target } = aimHand(rig, plan, now, 0); return { point, swing, held: true, hand: solveHandChain(skeleton, side, target, { spine: false, forearmRadius: .062 * (arms.upper + arms.fore) }) }; }
  const free = !grasp.held && readArm(skeleton, side);
  let point, swing, target, hand, bends;
  // Without the hold the trunk goes back to its own way.
  if (!grasp.held) for (const bend of grasp.from.bends) bendTrunk(rig, bend, 1 - smooth(grasp.gone / .35));
  if (grasp.arm > 0) {
    bends = pullTrunk(rig, plan, now, grasp.trunk);
    ({ point, swing, target } = aimHand(rig, plan, now, elbow.out(t)));
    // The hand comes to the bar from its near side.
    if (grasp.way > 0) target.position.addScaledVector(target.palmNormal, -.07 * (1 - grasp.way));
    // The shoulder goes up with the pull.
    const { x, z } = now.forces[0], pull = Math.hypot(x, z);
    hand = solveHandChain(skeleton, side, { ...target, elbowPole: elbow.way(t).multiplyScalar(100), elbowFixed: true, force: new Vector3(x, hold.type === 'pole' ? 0 : 1.6 * pull, z) }, { spine: false, forearmRadius: .062 * (arms.upper + arms.fore) });
  }
  if (free) blendArm(skeleton, side, free, grasp.from.arm, grasp);
  if (!grasp.held && hold.type === 'strap') {
    // The strap swings by itself until the hand is there.
    const top = new Vector3(...hold.at).add(new Vector3(0, hold.length, 0)), hang = plan.swing(t), down = hang.setY(-Math.sqrt(hold.length ** 2 - hang.x ** 2 - hang.z ** 2)).normalize();
    if (point) down.lerp(point.clone().sub(top).normalize(), smooth((grasp.way - .7) / .3)).normalize();
    point = top.addScaledVector(down, hold.length); swing = new Quaternion().setFromUnitVectors(new Vector3(0, -1, 0), down);
  }
  return { point: point ?? new Vector3(...hold.at), swing, hand, held: grasp.held, bends };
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
  const { skeleton, root } = human, { hold, stood } = plan, time = clamp(t, 0, plan.duration);
  // Eyes that look at a point in the world need the person in their place.
  const ahead = Z.clone().applyQuaternion(quaternion), entry = { ...pose, surfaceY: 0, root: { x: position.x, z: position.z, yaw: Math.atan2(ahead.x, ahead.z) } };
  const start = answer(plan.steps, time, 0, .8);
  if (!pose.gaze) { const { eyes } = lookAt(plan, time); entry.eyes = { ...pose.eyes, yaw: (pose.eyes?.yaw ?? 0) + eyes.yaw, pitch: (pose.eyes?.pitch ?? 0) + eyes.pitch + START.eyes * start }; }
  human.setPose(life ? life.sample(t, { pose: entry, stance: false }).pose : entry);
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  root.position.set(0, 0, 0); root.quaternion.identity(); root.updateMatrixWorld(true);
  const still = { skeleton, rig }, body = poseBody(still, plan, time, pose), { now } = body;
  const hands = {}, result = { time, hands, lean: { x: body.lean.x / degree, z: body.lean.z / degree }, force: Object.fromEntries(plan.holds.map((h, i) => [h.side, now.forces[i]])), margin: now.margin, pressure: now.pressure, planted: Object.fromEntries(sides.map(side => [side, body.feet[side].planted])), step: plan.steps.find(s => time > s.lift && time < s.land)?.side ?? null };
  const into = p => p.applyQuaternion(quaternion).add(position);
  if (hold) {
    const { point, swing, hand, held } = holdOn(still, plan, now, time);
    // A free hand misses nothing.
    hands[hold.hand] = held ? { ...hand, held } : { held, positionError: 0, wristDeviation: 0, shoulder: at(rig[hold.hand].arm.b), elbow: at(rig[hold.hand].forearm.b) };
    result.hold = { point: into(point), position, quaternion, swing, held };
  }
  if (stood) {
    const { arms } = plan, object = { position: new Vector3(0, 0, stood.at), quaternion: tip(stood.parked.lean(time), 1) }, targets = handleTargets(rig, { ...stood, arms }, object);
    for (const side of stood.holding) hands[side] = solveHandChain(skeleton, side, targets[side], { spine: false, forearmRadius: .062 * (arms.upper + arms.fore) });
    result.thing = { position: into(object.position), quaternion: quaternion.clone().multiply(object.quaternion), ...stood.parked.parts && { parts: stood.parked.parts(time) } };
  }
  // Into the vehicle, and along with it.
  root.quaternion.copy(quaternion); root.position.copy(position); root.updateMatrixWorld(true);
  return result;
}
