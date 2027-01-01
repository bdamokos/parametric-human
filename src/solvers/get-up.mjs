// Somebody who lies on the floor gets up: over onto a side, up on the hands and knees, one foot ahead, a hand on that knee, and to a stand.
// Goes on from a fall, or from the pose the figure lies in, and can be read at any time in any order. Method and sources: docs/get-up.md.
import { Quaternion } from 'three';
import { wornLevels } from '../shared/cloth.mjs';
import { adultParents } from '../shared/grown.mjs';
import { expectOptions } from '../shared/options.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { about, armOf, build, drawBody, floorOf, pairsOf, palmDown, reachArm, reachLeg, RUB, slerp, turned, unit, UP, X, Y } from './fall-body.mjs';
import { evaluateFall, sampleFall } from './fall.mjs';
import { clamp, degree, sign } from './footstep-plan.mjs';
import { planFootsteps, poseWalk } from './footstep-pose.mjs';
import { sitUp } from './get-up-sit.mjs';
import { giveBack, lend } from './loan.mjs';
import { rigFor, sides } from './locomotion-rig.mjs';
import { add, angles, createBodies, cross, dot, inverse, length, times, turn } from './rigid-bodies.mjs';

const HZ = 120, SUB = 4;
const ease = u => { u = clamp(u, 0, 1); return u ** 3 * (10 + u * (6 * u - 15)); }, mix = (a, b, u) => a.map((x, i) => x + u * (b[i] - x));
// When what is done, in seconds after the wait, at a pace of 1. From the back or a side the body rolls first.
const TIMES = { over: 1.4, hands: 1.1, fours: 1.7, step: .95, kneel: .75, push: .65, stand: .95 };
// Heights over the floor of a joint that lies or stands on it, in metres, and how far the thighs, the hands and the front foot are from the middle.
const HIGH = { lies: .15, tucked: .15 }, WIDE = { knee: .1, hand: .25, foot: .1 };
// How fast a part that was held up comes back to its way, a second.
const FIRM = 25;
// Nothing goes or turns faster than this, in metres and radians a second at a pace of 1: an arm that comes free from under the body doesn't shoot out.
const MOST = { goes: 4, turns: 14 };
// The mean over so many seconds to each side, of the draft and of the way that the body then takes.
const EVEN = .045, SOFT = .03;
// Seconds in which the eyes of somebody who slept open, and in which the fright of a fall goes.
const WAKES = .8;
// Metres a second at which it hurts to land on them.
const HARD = { head: 2.5, pelvis: 3.2, chest: 3.5 };
// The steepest floor that somebody gets up on.
const STEEP = .25;
// How far somebody has to be turned from lying on the front to count as lying on the back, in degrees.
const BACK = 120;
const ENDS = ['l', 'r'].flatMap(s => [['arm_' + s, ['fore_' + s, 'hand_' + s]], ['leg_' + s, ['foot_' + s]]]);

/**
 * Plans how the person gets up who lies on the floor: after the fall `from`, a plan of `planFall()`, or without it from the pose that the figure is in.
 * `side` is the one to roll over, `age` and `strength` set the pace, `wait` is how long the body lies before.
 */
export function planGetUp(options) {
  expectOptions(options, ['skeleton', 'from', 'way', 'side', 'seed', 'age', 'strength', 'wait'], 'option for getting up');
  const { skeleton, from, way: wants, side, seed = 0, age = 35, strength, wait = from ? 1.2 : .3 } = options;
  adultParents(skeleton.bones[0], 'Getting up from the floor');
  if (from && !(from.frames && from.until)) throw new TypeError('Expected from, a plan of planFall()');
  if (wants !== undefined && wants !== 'crouch' && wants !== 'knees') throw new RangeError("Expected way 'crouch' or 'knees'");
  if (side !== undefined && !sides.includes(side)) throw new RangeError("Expected side 'left' or 'right'");
  if (!(age >= 18 && age <= 110)) throw new RangeError('Expected an age from 18 to 110');
  if (strength !== undefined && !(strength >= 0 && strength <= 1)) throw new RangeError('Expected strength from 0 to 1');
  if (!(wait >= 0)) throw new RangeError('Expected seconds to wait');
  // The whole way is planned at a pace of 1 and takes `pace` times as long as it is shown, so that hands, knees and feet keep their places however fast it goes.
  const old = clamp((age - 35) / 50, 0, 1), fit = strength ?? 1 - .7 * old, pace = .75 + .25 * old + .5 * (1 - fit) * (1 - old);
  if (from) giveBack(skeleton);
  const rig = rigFor(skeleton), kept = snapshot(skeleton), lies = () => from ? evaluateFall(skeleton, from, from.duration, { bags: false }) : pose(skeleton, kept);
  try {
    const { ground, gravity } = from?.until.route ?? {}, body = build(skeleton, rig, { early: lies, now: lies, step: 1, uneven: ground }), start = snapshot(skeleton);
    if (!from && (low(body) > .1 || body.of.get('pelvis').p[1] > .4 * rig.legLength)) throw new RangeError('Expected a figure that lies on the floor, at the height 0');
    const room = from?.until.room, way = draft(body, { skeleton, rig, crouches: wants ? wants === 'crouch' : crouches({ seed, age, fit, from }), wants, side, seed, wait: wait / pace, ground, gravity, room }), frames = follow(body, way, floorOf(ground, room, body.of.get('pelvis').p));
    return { before: from, from: from?.duration ?? 0, legLength: rig.legLength, pace, ...!from && { start }, walk: way.walk, parts: body.list.map(({ name, com }) => ({ name, com })), frames, opens: way.opens, times: Object.fromEntries(Object.entries(way.times).map(([key, t]) => [key, t * pace + (from?.duration ?? 0)])),
      stand: way.stand, duration: (from?.duration ?? 0) + way.duration * pace };
  } finally { pose(skeleton, kept); }
}

const low = ({ list }) => Math.min(...list.flatMap(b => b.points.map(p => add(b.p, turn(b.q, p))[1])));
const snapshot = skeleton => skeleton.bones.map(b => ({ p: b.position.toArray(), q: b.quaternion.toArray() }));
function pose(skeleton, kept) {
  kept.forEach(({ p, q }, i) => { skeleton.bones[i].position.fromArray(p); skeleton.bones[i].quaternion.fromArray(q); });
  skeleton.bones[0].updateWorldMatrix(true, true);
}

// How the body lies or stands: the middle between the hips, how pelvis, chest and head are turned, and for each limb where its end is, how that is turned and where its knee or elbow points.
function read({ of, joints }) {
  const at = Object.fromEntries(joints.map(j => [j.name, add(j.a.p, turn(j.a.q, j.at[0]))])), q = name => of.get(name).q;
  const limb = ([top, middle, end], front) => { const line = unit(add(at[end], at[top], -1)), off = add(at[middle], at[top], -1), out = add(off, line, -dot(off, line)); return { p: at[end], q: q(end), pole: unit(add(out, add(front, line, -dot(front, line)), .06)) }; };
  return { hips: add(at.thigh_l, at.thigh_r).map(x => x / 2), pelvis: q('pelvis'), chest: q('chest'), head: q('head'),
    ...Object.fromEntries(['l', 'r'].flatMap(s => [['leg_' + s, limb(['thigh_' + s, 'shin_' + s, 'foot_' + s], turn(q('thigh_' + s), [0, 0, 1]))], ['arm_' + s, limb(['upper_' + s, 'fore_' + s, 'hand_' + s], turn(q('upper_' + s), [0, 0, -1]))]])) };
}

// An arm gets straight little by little.
const reaches = (far, long) => long * (far < .94 * long ? Math.max(.3, far / long) : .98 - .04 * Math.exp(-(far / long - .94) / .04));
// Where the elbow points: an angle about the line from the shoulder to the hand, from the way it points when the arm is held ahead and then brought there without a turn.
function swivelOf(chest, side, line, { pole, bends }) {
  const middle = turn(chest, unit([sign(side) * .4, -.5, .75])), over = shortest(middle, line), across = turn(over, turn(chest, unit(cross([1, 0, 0], unit([sign(side) * .4, -.5, .75]))))), beside = cross(line, across);
  const angle = bends?.swivel ?? Math.atan2(dot(pole, beside), dot(pole, across));
  return { angle, pole: add(across.map(x => x * Math.cos(angle)), beside, Math.sin(angle)) };
}
const around = x => Math.atan2(Math.sin(x), Math.cos(x));
// The shortest turn from one direction to another.
const shortest = (a, b) => { const c = cross(a, b), w = 1 + dot(a, b), l = Math.hypot(...c, w) || 1; return [...c, w].map(x => x / l); };
// Where every part is when the body lies or stands like that. `ends` takes how ankles, forearms and wrists are bent there.
function place({ list, of, joints }, arms, now, ends) {
  const joint = Object.fromEntries(joints.map(j => [j.name, j])), out = new Map(), hang = (name, q) => { const { a, at } = joint[name], on = out.get(a.name); out.set(name, { q, p: add(add(on.p, turn(on.q, at[0])), turn(q, at[1]), -1) }); };
  out.set('pelvis', { q: now.pelvis, p: add(now.hips, turn(now.pelvis, add(joint.thigh_l.at[0], joint.thigh_r.at[0]).map(x => x / 2)), -1) });
  hang('loin', slerp(now.pelvis, now.chest, 1 / 3)); hang('waist', slerp(now.pelvis, now.chest, 2 / 3)); hang('chest', now.chest); hang('neck', slerp(now.chest, now.head, .5)); hang('head', now.head);
  for (const side of sides) {
    const s = side[0], top = name => { const { a, at } = joint[name], on = out.get(a.name); return add(on.p, turn(on.q, at[0])); };
    const leg = now['leg_' + s], arm = now['arm_' + s], { thigh, shin } = reachLeg({ thigh: of.get('thigh_' + s).end, shin: of.get('shin_' + s).end }, add(leg.p, top('thigh_' + s), -1), leg.pole);
    hang('thigh_' + s, thigh); hang('shin_' + s, shin); hang('foot_' + s, leg.bends ? times(shin, leg.bends) : leg.q);
    const off = add(arm.p, top('upper_' + s), -1), line = unit(off), { a, b } = arms[side], swivel = swivelOf(now.chest, side, line, arm), bent = reachArm(arms[side], line, reaches(length(off), a + b), swivel.pole, arm.q ?? [0, 0, 0, 1]), { twist, wrist } = arm.bends ?? { twist: bent.twist, wrist: times(about(Y, -bent.twist), bent.wrist) }, lower = times(times(bent.arm, bent.bend), about(Y, twist));
    hang('upper_' + s, bent.arm); hang('fore_' + s, lower); hang('hand_' + s, times(lower, wrist));
    if (ends) ends['arm_' + s] = { twist, wrist, swivel: swivel.angle }, ends['leg_' + s] = leg.bends ?? times(inverse(shin), leg.q);
  }
  return list.map(b => out.get(b.name));
}

// How far the person has to move from walls and furniture on the way to the knees: the hips go from `a` to `b`, and the head is ahead by `f`.
function clearOf(room, start, a, b, f, size) {
  const from = [start[0], start[2]], side = [f[2], 0, -f[0]], places = [a, b].flatMap(p => [-.6, -.2, .2, .6, .95].flatMap(x => [-.3, .3].map(y => add(add(p, f, x * size), side, y * size))));
  let away = [0, 0, 0];
  for (let k = 0; k < 6; k++) {
    const stuck = places.map(p => room.wayOut([p[0] + away[0], .5 * size, p[2] + away[2]], from)).filter(Boolean).reduce((most, way) => way.deep > (most?.deep ?? .001) ? way : most, null);
    if (!stuck) return away;
    away = add(away, stuck.normal[1] ? side : stuck.normal, stuck.deep + .01);
    if (length(away) > size) break;
  }
  throw new RangeError('Expected room to get up: walls or furniture stand too close to where the person lies');
}

// Whether somebody on the back sits up and rises out of a crouch: most of the young do, and nobody who is frail or has just hit the floor hard. Sources: docs/get-up.md.
const crouches = ({ seed, age, fit, from }) => !from?.until.room && !(from?.touches.some(({ part, speed }) => speed > HARD[part])) && fit > .4 && draw(keyOf(seed, 983), 0) < .85 - .6 * ease((age - 40) / 35);

// The way up: where the body wants to be at each moment.
function draft(body, { skeleton, rig, crouches, wants, side, seed, wait, ground, gravity, room }) {
  const { of } = body, first = read(body), arms = Object.fromEntries(sides.map(side => [side, armOf(skeleton, rig, side, of)])), key = keyOf(seed, 977);
  const a = length(of.get('thigh_l').end), b = length(of.get('shin_l').end), size = (a + b) / .84, height = ([x, , z]) => ground ? ground.height(x, z) : 0;
  // How far the body is rolled from lying on the front: up to 90 degrees on the left side, -90 on the right one, 180 on the back.
  const along = turn(first.chest, UP), flat = turn(first.pelvis, UP), head = unit([along[0] + flat[0], 0, along[2] + flat[2]]), front = add(turn(first.chest, [0, 0, 1]), turn(first.pelvis, [0, 0, 1])), lain = Math.atan2(-dot(front, [head[2], 0, -head[0]]), -front[1]), feet = head.map(x => -x), back = Math.abs(lain) > BACK * degree;
  const sits = crouches && back && !(room && length(clearOf(room, first.hips, first.hips, add(first.hips, feet, .4 * size), feet, size)) > .01);
  if (wants === 'crouch' && !sits) throw new RangeError(back ? "Expected room ahead of the feet for way 'crouch'" : "Expected somebody on the back for way 'crouch': from the front or a side one gets up over the knees");
  // Everything points the way the head lies, and for somebody who sits up the way the feet do.
  const f = sits ? feet : head, l = [f[2], 0, -f[0]], yaw = Math.atan2(-f[0], f[2]), upright = turned([l, UP, f]);
  const rolls = Math.abs(lain) > 60 * degree;
  const turns = side && Math.abs(lain) > 100 * degree ? sign(side) : Math.abs(lain) > 160 * degree ? draw(key, 0) < .5 ? 1 : -1 : Math.sign(lain) || 1, d = l.map(x => -x * turns);
  const lead = rolls ? turns > 0 ? 'r' : 'l' : draw(key, 1) < .5 ? 'l' : 'r', stays = lead === 'l' ? 'r' : 'l', k = { l: 1, r: -1 };
  const trunk = (pitch, roll = 0) => times(times(upright, about(X, pitch * degree)), about(Y, -roll * degree)), sole = pitch => times(upright, about(X, pitch * degree));
  // A place on the floor: so far ahead and to the left of another one, and so high.
  const spot = (p, ahead, left, high) => { const q = add(add(p, f, ahead), l, left); return [q[0], height(q) + high, q[2]]; };

  // How high a joint is over the floor when the part behind it lies there turned like that, and a knee when the thigh stands on it.
  const least = (b, from, q) => -Math.min(...b.points.map(p => turn(q, add(p, from, -1))[1])), rests = (name, q) => { const { b, at } = body.joints.find(j => j.name === name); return least(b, at[1], q); };
  const knelt = Math.max(...['l', 'r'].flatMap(s => { const { a, at } = body.joints.find(j => j.name === 'shin_' + s); return [least(a, at[0], upright), rests('shin_' + s, sole(90))]; }));

  const level = (from, ahead) => {
    if (ground) for (const x of ahead) for (const y of [-.25, 0, .25]) {
      const p = spot(from, x, y * size, 0), leans = way => { const e = add(p, way, .15), o = add(p, way, -.15); return Math.abs(height(e) - height(o)) / .3; };
      if (Math.max(leans(f), leans(l)) > STEEP) throw new RangeError('Expected a level floor or a gentle slope where the person lies: getting up on a stair or over a step is not covered');
    }
  };
  // A walk keeps how the arms hang as it is first drawn. The one to end in is a new one, so that it is not weighed on a body that lies.
  const walkFrom = startPos => planFootsteps({ skeleton, startPos, startYaw: yaw, targetPos: startPos, ...ground && { ground }, ...gravity && { gravity } }), stood = startPos => { poseWalk(skeleton, walkFrom(startPos), 0); return { startPos, ...read(build(skeleton, rig, { early() {}, now() {}, step: 1 })) }; };
  const hipAt = Object.fromEntries(['l', 'r'].map(s => { const at = name => body.joints.find(j => j.name === name).at[0]; return [s, add(at('thigh_' + s), at('thigh_' + (s === 'l' ? 'r' : 'l')), -1).map(x => x / 2)]; }));
  // Each limb goes from place to place, and stays there in between.
  const track = place => ({ first: place, moves: [] }), limbs = Object.fromEntries(['l', 'r'].flatMap(s => ['leg_' + s, 'arm_' + s]).map(name => [name, track(first[name])])), go = (name, from, to, place, lift = 0, out = 0) => limbs[name].moves.push({ from, to, place, lift, out });
  const shared = { body, arms, first, a, b, size, f, l, k, trunk, spot, rests, least, level, stood, wait, limbs, go, height, hipAt, walkFrom, yaw, key };
  if (sits) return played(shared, sitUp(shared));

  const at = {}; let t = wait;
  at.start = t;
  if (rolls) at.over = t += TIMES.over;
  at.fours = t += TIMES.fours; at.step = t += TIMES.step; at.kneel = t += TIMES.kneel; at.push = t += TIMES.push; at.stand = t += TIMES.stand;
  const hands = rolls ? at.start + .85 * (at.over - at.start) : at.start + TIMES.hands, lands = at.over + .62 * (at.fours - at.over), up = a + knelt;

  // On the side with hips and knees bent, then over the knees.
  const hip = 75 * degree, away = room ? clearOf(room, first.hips, rolls ? spot(first.hips, -.25 * size, 0, 0) : first.hips, rolls ? add(first.hips, d, .7 * size) : first.hips, f, size) : [0, 0, 0], over = spot(add(add(first.hips, away), d, rolls ? .05 * size : 0), 0, 0, HIGH.lies * size), knees = add(over, d, a * Math.sin(hip));
  const fours = rolls ? spot(knees, -a * Math.cos(hip), 0, up) : spot(add(first.hips, away), -.1 * size, 0, up), chestAt = spot(fours, .5 * size, 0, 0);
  const knee = s => spot(fours, 0, k[s] * WIDE.knee * size, knelt), kneel = spot(knee(stays), .03 * size, k[lead] * WIDE.knee * size, .985 * a + knelt);

  level(fours, [-b, 0, .25 * size, .5 * size, .75 * size]);
  // The stand: the front foot stays where it was put.
  const foot = spot(knee(stays), .4 * size, k[lead] * (WIDE.knee + WIDE.foot) * size, 0), guess = stood({ x: foot[0], z: foot[2] }), stand = stood({ x: 2 * foot[0] - guess['leg_' + lead].p[0], z: 2 * foot[2] - guess['leg_' + lead].p[2] });

  const keys = [[0, first], [at.start, first]], add_ = (t, hips, pelvis, chest, head) => keys.push([t, { hips, pelvis, chest, head }]);
  if (rolls) add_(at.over, over, trunk(90, 80 * turns), trunk(84, 72 * turns), trunk(70, 60 * turns));
  else add_(hands, first.hips, first.pelvis, slerp(first.chest, trunk(78), .8), slerp(first.head, trunk(60), .8));
  for (const t of [at.fours - .05, at.fours + .15]) add_(t, fours, trunk(90), trunk(84), trunk(62));
  add_(at.fours + .5 * (at.step - at.fours), spot(fours, -.06 * size, k[stays] * .04 * size, Math.sqrt(a * a - .0036 * size * size) + knelt), trunk(36, 5 * k[stays]), trunk(52, 10 * k[stays]), trunk(36, 4 * k[stays]));
  add_(at.step - .1, spot(fours, -.13 * size, k[stays] * .05 * size, Math.sqrt(a * a - .0169 * size * size) + knelt), trunk(32, 5 * k[stays]), trunk(48, 12 * k[stays]), trunk(28, 4 * k[stays]));
  add_(at.kneel, kneel, trunk(10), trunk(24), trunk(12));
  add_(at.push, spot(kneel, .23 * size, 0, .71 * size), trunk(34), trunk(46), trunk(20));
  add_(at.stand, stand.hips, stand.pelvis, stand.chest, stand.head);

  const kneels = s => ({ p: spot(knee(s), -b, 0, rests('foot_' + s, sole(143))), q: sole(143), pole: unit(add(f.map(x => .7 * x), UP, -.7)) });
  // Legs that lie crossed go side by side while the hands are set down, the upper one first.
  const beside = s => dot(add(first['leg_' + s].p, first.hips, -1), l), upper = first.leg_l.p[1] - height(first.leg_l.p) > first.leg_r.p[1] - height(first.leg_r.p) ? 'l' : 'r';
  if (!rolls && beside('l') < beside('r')) for (const s of ['l', 'r']) {
    const from = first['leg_' + s], [t0, t1] = s === upper ? [0, .75] : [.3, 1];
    go('leg_' + s, at.start + t0 * (hands - at.start), at.start + t1 * (hands - at.start), { ...from, p: add(from.p, l, k[s] * .16 * size - beside(s)) }, s === upper ? .1 : .02);
  }
  for (const s of ['l', 'r']) {
    if (rolls) go('leg_' + s, at.start + (s === lead ? 0 : .1) * (at.over - at.start), at.over, { p: spot(over, -(a * Math.cos(hip) + b * Math.sin(hip)), -turns * (a * Math.sin(hip) - b * Math.cos(hip)), s === lead ? .2 * size : .07), bends: about(X, 35 * degree), pole: unit(add(d.map(x => .26 * x), f, .15)) }, .02);
    const late = rolls ? 0 : s === lead ? .1 : .3;
    go('leg_' + s, (rolls ? at.over : hands) + late * (at.fours - at.over || at.fours - hands), at.fours - (s === lead ? .1 : 0), kneels(s), rolls ? 0 : .04);
    // The hands go straight to where the shoulders will be over them. From the side one lies in front of the chest and the other one over it, until the shoulders come near.
    const palm = palmDown(arms[s === 'l' ? 'left' : 'right'], f), pole = unit(add(add(f.map(x => -x), l, k[s] * .3), UP, .4)), under = s === stays;
    if (rolls) go('arm_' + s, at.start, at.over, { p: under ? spot(add(over, d, .25 * size), .3 * size, 0, .05) : spot(add(over, d, .3 * size), .3 * size, 0, .3 * size), bends: { twist: arms[s === 'l' ? 'left' : 'right'].rolls - k[s] * 45 * degree, wrist: [0, 0, 0, 1] }, pole: unit(add(add(f.map(x => -x), d, -.5), UP, under ? .1 : .3)) }, under ? .04 : .2);
    go('arm_' + s, rolls ? at.over : at.start + (s === lead ? .1 : 0), rolls ? lands : hands, { p: spot(chestAt, 0, k[s] * WIDE.hand * size, rests('hand_' + s, palm)), q: palm, pole }, .1, rolls ? 0 : .2);
  }
  const front_ = { p: [foot[0], stand['leg_' + lead].p[1] - height(stand['leg_' + lead].p) + height(foot), foot[2]], q: stand['leg_' + lead].q, pole: unit(add(add(f, UP, .2), l, k[lead] * .2)) };
  // Until it stands on it, the front foot is pressed no deeper than it is hard.
  front_.p = add(front_.p, UP, Math.max(0, rests('foot_' + lead, front_.q) + height(front_.p) - front_.p[1]));
  go('leg_' + lead, at.fours, at.step, front_, .03);
  go('leg_' + stays, at.fours + .3 * (at.step - at.fours), at.step, { p: spot(knee(stays), -Math.sqrt(b * b - (HIGH.tucked - knelt) ** 2), 0, HIGH.tucked), q: sole(78), pole: unit(add(f, UP, -.5)) });
  go('leg_' + stays, at.kneel + .3 * (at.push - at.kneel), at.push, { p: spot(knee(stays), -.8 * b, 0, .2), q: sole(62), pole: unit(add(f, UP, -.3)) });
  go('leg_' + stays, at.push, at.stand - .12 * (at.stand - at.push), stand['leg_' + stays], .05);
  go('leg_' + lead, at.push, at.stand, stand['leg_' + lead]);
  // One hand goes to the front knee, the other one stays down until the foot stands.
  go('arm_' + lead, at.fours + .05 * (at.step - at.fours), at.step + .4 * (at.kneel - at.step), { thigh: lead }, .2);
  go('arm_' + stays, at.fours + .15 * (at.step - at.fours), at.step + .5 * (at.kneel - at.step), { hangs: stays });
  go('arm_' + lead, at.push + .15 * (at.stand - at.push), at.stand, { hangs: lead });

  // The knee that stays down carries the hips.
  return played(shared, { at, keys, stand, held(now, t) {
    const share = ease((t - at.fours + .25) / .25) * (1 - ease((t - at.kneel) / (.5 * (at.push - at.kneel)))), joint = add(now.hips, turn(now.pelvis, hipAt[stays])), off = add(joint, knee(stays), -1);
    now.hips = add(now.hips, off, share * (a / length(off) - 1));
  } });
}

// The draft at any moment, from the stations of the trunk and the places of the hands and feet.
function played({ body, arms, limbs, size, f, l, k, height, hipAt, walkFrom, yaw }, { at, keys, stand, loose, held = () => {} }) {
  const { of } = body;
  const count = Math.ceil((at.stand + .25) * HZ) + 1, even = smoothed(count, keys);
  const inside = { l: null, r: null }; for (const s of ['l', 'r']) inside[s] = { p: turn(inverse(stand.chest), add(stand['arm_' + s].p, stand.hips, -1)), q: times(inverse(stand.chest), stand['arm_' + s].q), pole: turn(inverse(stand.chest), stand['arm_' + s].pole) };
  // On its way a foot goes along with the shin and a hand with the forearm, from how they are bent at the start to how they are at the end. The hand is turned before it comes down.
  const bendsAt = (name, move) => move.bends ??= [move.from, move.to].map(t => { const ends = {}; place(body, arms, now(Math.round(t * HZ), true), ends); return ends[name]; });
  function now(n, still) {
    const t = n / HZ, now = { ...even(n) }; held(now, t);
    const put = (name, place) => {
      if (place.hangs) { const { p, q, pole } = inside[place.hangs]; return { p: add(now.hips, turn(now.chest, p)), q: times(now.chest, q), pole: turn(now.chest, pole) }; }
      if (place.thigh) {
        const s = place.thigh, leg = now['leg_' + s], hip = add(now.hips, turn(now.pelvis, hipAt[s])), { thigh } = reachLeg({ thigh: of.get('thigh_' + s).end, shin: of.get('shin_' + s).end }, add(leg.p, hip, -1), leg.pole);
        const knee = add(hip, turn(thigh, of.get('thigh_' + s).end)), out = turn(thigh, [0, 0, 1]), down = turn(thigh, [0, -1, 0]);
        return { p: add(add(knee, down, -.15 * size), out, .1 * size), q: palmDown(arms[s === 'l' ? 'left' : 'right'], add(down, l, -k[s] * .6), out.map(x => -x)), pole: unit(add(add(l.map(x => k[s] * x), f, -.6), UP, .2)) };
      }
      return place;
    };
    for (const name of ['leg_l', 'leg_r', 'arm_l', 'arm_r']) {
      const { first, moves } = limbs[name]; let from = first, out = null;
      for (const move of moves) {
        if (t < move.from) break;
        if (t < move.to || still && t < move.to + 1 / HZ) {
          const way = (t - move.from) / (move.to - move.from), u = ease(way), early = ease(1.6 * way), bump = 16 * (u * (1 - u)) ** 2, [A, B] = [put(name, from), put(name, move.place)];
          out = { lifts: move.lift && Math.min(1, 12 * u * (1 - u)), p: add(add(mix(A.p, B.p, u), UP, move.lift * bump), turn(now.chest, [name.endsWith('l') ? 1 : -1, 0, 0]), move.out * bump), q: slerp(A.q ?? B.q, B.q ?? A.q, u), bends: u < .5 ? A.bends : B.bends, pole: unit(mix(A.pole, B.pole, u)) };
          if (!still) { const [from, to] = bendsAt(name, move); out.bends = name.startsWith('leg') ? slerp(from, to, early) : { swivel: from.swivel + u * around(to.swivel - from.swivel), twist: from.twist + early * (to.twist - from.twist), wrist: slerp(from.wrist, to.wrist, early) }; }
          break;
        }
        from = move.place;
      }
      now[name] = out ?? put(name, from);
    }
    return now;
  }
  // The hands open for the floor and the knee. One that only reaches ahead stays as it hangs.
  const opens = Object.fromEntries(sides.map(side => { const { moves } = limbs['arm_' + side[0]], [open] = moves, close = moves.findLast(m => m.place.hangs); return [side, side[0] === loose ? [1e6, 1e6 + 1, 1e6 + 2, 1e6 + 3] : [open.from, open.to, close.from, close.to]]; }));
  // A hand or a foot on its way stays over the floor, however it turns.
  const over_ = n => {
    const pose = now(n), parts = place(body, arms, pose); let low = false;
    for (const [name, ends] of ENDS) if (pose[name].lifts) {
      const deep = Math.max(...ends.flatMap(end => { const i = body.list.indexOf(of.get(end)), { p, q } = parts[i]; return body.list[i].points.map(x => { const at = add(p, turn(q, x)); return height(at) - at[1]; }); })), up = (deep + .03) * pose[name].lifts;
      if (up > 0) pose[name].p = add(pose[name].p, UP, up), low = true;
    }
    return low ? place(body, arms, pose) : parts;
  };
  return { place: over_, count, opens, times: at, stand: { position: stand.startPos, yaw }, walk: walkFrom(stand.startPos), duration: (count - 1) / HZ, settle: at.start };
}

// The trunk on one even way through its keys: straight from one to the next, and then the mean over a moment.
function smoothed(count, keys) {
  const wide = Math.round(.13 * HZ), raw = Array.from({ length: count }, (_, n) => {
    const t = n / HZ, i = Math.max(0, keys.findLastIndex(([at]) => at <= t)), [from, A] = keys[i], [to, B] = keys[i + 1] ?? [from + 1, A], u = clamp((t - from) / (to - from), 0, 1), s = .5 * u + .5 * u * u * (3 - 2 * u);
    return [...mix(A.hips, B.hips, s), ...slerp(A.pelvis, B.pelvis, s), ...slerp(A.chest, B.chest, s), ...slerp(A.head, B.head, s)];
  });
  // The same turn can be told by two quaternions.
  for (let n = 1; n < count; n++) for (const i of [3, 7, 11]) if (raw[n].slice(i, i + 4).reduce((sum, x, k) => sum + x * raw[n - 1][i + k], 0) < 0) for (let k = 0; k < 4; k++) raw[n][i + k] *= -1;
  let list = raw;
  for (let pass = 0; pass < 2; pass++) list = list.map((_, n) => { const sum = Array(15).fill(0), room = Math.min(wide, n, count - 1 - n); for (let i = n - room; i <= n + room; i++) for (let k = 0; k < 15; k++) sum[k] += list[i][k]; return sum.map(x => x / (2 * room + 1)); });
  const turnOf = q => { const l = Math.hypot(...q); return q.map(x => x / l); };
  return n => { const x = list[Math.min(n, count - 1)]; return { hips: x.slice(0, 3), pelvis: turnOf(x.slice(3, 7)), chest: turnOf(x.slice(7, 11)), head: turnOf(x.slice(11, 15)) }; };
}

// Every part of the draft over the mean of a moment, twice: an elbow that has to go round the shoulder in no time gets a little longer for it.
function evened(frames, wide) {
  for (let n = 1; n < frames.length; n++) for (const [i, x] of frames[n].entries()) if (x.slice(3).reduce((sum, y, k) => sum + y * frames[n - 1][i][3 + k], 0) < 0) for (let k = 3; k < 7; k++) x[k] *= -1;
  for (let pass = 0; pass < 2; pass++) frames = frames.map((now, n) => { const room = Math.min(Math.round(wide), n, frames.length - 1 - n); return now.map((_, i) => { const sum = Array(7).fill(0); for (let k = n - room; k <= n + room; k++) for (let j = 0; j < 7; j++) sum[j] += frames[k][i][j]; return sum.map(x => x / (2 * room + 1)); }); });
  return frames.map(now => now.map(x => { const l = Math.hypot(...x.slice(3)); return x.map((y, k) => k < 3 ? y : y / l); }));
}

// The parts of the body follow the draft as far as the floor, the joints and the other limbs let them.
function follow({ list, of, joints, ...rest }, way, { floor }) {
  const start = way.place(0).map(({ p, q }, i) => ({ p: add(list[i].p, p, -1), q: times(list[i].q, inverse(q)) }));
  // Where the draft of the lying body is a little off, that goes as it sets off.
  const smooth = evened(Array.from({ length: way.count + 1 }, (_, n) => way.place(n).map(({ p, q }) => [...p, ...q])), EVEN * HZ);
  const at = n => { const off = 1 - ease((n / HZ - way.settle) / 1); return smooth[n].map(x => ({ p: x.slice(0, 3), q: x.slice(3) })).map(({ p, q }, i) => off ? { p: add(p, start[i].p, off), q: times(slerp([0, 0, 0, 1], start[i].q, off), q) } : { p, q }); };
  for (const b of list) { b.v = [0, 0, 0]; b.w = [0, 0, 0]; }
  const guides = list.map(body => ({ body, firm: FIRM })), world = createBodies({ bodies: list, joints: joints.map(({ goal, strong, firm, damp, ...j }) => j), pairs: pairsOf({ of, ...rest }), floor, guides, gravity: 0, rub: RUB.cloth, most: MOST }), frames = [], h = 1 / HZ / SUB;
  let now = at(0);
  for (let n = 0; n < way.count; n++) {
    frames.push(list.map(({ p, q }) => [...p, ...q]));
    const next = at(n + 1), speeds = next.map(({ p, q }, i) => ({ v: add(p, now[i].p, -1).map(x => x * HZ), w: angles(times(q, inverse(now[i].q))).map(x => x * HZ) }));
    for (let s = 1; s <= SUB; s++) {
      guides.forEach((g, i) => { g.p = mix(now[i].p, next[i].p, s / SUB); g.q = slerp(now[i].q, next[i].q, s / SUB); Object.assign(g, speeds[i]); });
      world.step(h);
    }
    now = next;
  }
  // An elbow that comes off a thigh takes a moment to get going.
  return evened(frames, SOFT * HZ);
}

/** Where somebody who gets up is at time t, without a pose: `phase`, one of 'lies', 'sits up', 'crouches', 'rolls', 'rises', 'steps', 'kneels', 'pushes' and 'stands',
 * the `alarm` of the fall as it fades, and `blink`, 1 to 0, how far the eyes of somebody who slept are still shut. */
export function sampleGetUp(plan, t) {
  const { start, over = start, fours, step, kneel, push, sit, crouch, stand } = plan.times;
  const { before, from } = plan, woken = Math.min(1, ease((t - from) / WAKES));
  return { time: clamp(t, 0, plan.duration), alarm: before ? sampleFall(before, Math.min(t, from)).alarm * (1 - woken) : 0, blink: before ? 0 : 1 - woken, phase: t < start ? 'lies' : t < sit ? 'sits up' : t < crouch ? 'crouches' : t < over ? 'rolls' : t < fours ? 'rises' : t < step ? 'steps' : t < kneel ? 'kneels' : t < push ? 'pushes' : t < stand ? 'rises' : 'stands' };
}

/** Poses the skeleton at time t: the fall, if there is one, how the body lies, and how it gets up to the first moment of a walk from `plan.stand`. */
export function evaluateGetUp(skeleton, plan, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  adultParents(skeleton.bones[0], 'Getting up from the floor');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw new RangeError('Replan for this skeleton scale');
  if (plan.before && t < plan.from) return { ...evaluateFall(skeleton, plan.before, t), ...sampleGetUp(plan, t) };
  // The arms are the solver's by the time the trunk moves: hanging on the chest as they lay, they would dip into the floor.
  const [time, start, stand] = [clamp(t, plan.from, plan.duration), plan.times.start, plan.times.stand].map(t => (t - plan.from) / plan.pace), rests = Math.min(.6, start), sets = ease((time - start + rests) / Math.max(.3, rests)), last = ease((time - stand + .55) / .75);
  giveBack(skeleton);
  // Joints that no part moves, such as those of the toes and fingers, go from how they lay to how they stand.
  const free = snapshot(skeleton).map(b => new Quaternion(...b.q));
  poseWalk(skeleton, plan.walk, 0);
  const end = snapshot(skeleton);
  if (plan.before) evaluateFall(skeleton, plan.before, plan.from, { bags: false });
  const lay = plan.start ?? snapshot(skeleton);
  const ends = clamp((time - start) / (stand - start), 0, 1);
  skeleton.bones.forEach((b, i) => { b.position.fromArray(lay[i].p); b.quaternion.fromArray(slerp(lay[i].q, end[i].q, ends)); });
  skeleton.bones[0].updateWorldMatrix(true, true);
  const pelvis = drawBody(skeleton, rig, plan, time * HZ, { arms: sets, toes: 0, open: (down, side) => { const [a, b, c, d] = plan.opens[side]; return ease((time - a) / (b - a)) * (1 - ease((time - c) / (d - c))); } });
  if (last > 0) skeleton.bones.forEach((b, i) => { b.position.fromArray(mix(b.position.toArray(), end[i].p, last)); b.quaternion.fromArray(slerp(b.quaternion.toArray(), end[i].q, last)); });
  skeleton.bones[0].updateWorldMatrix(true, true);
  // Whatever poses the figure next finds the joints that it leaves alone as they were before all this.
  lend(skeleton, skeleton.bones, free);
  wornLevels.get(skeleton)?.afterWalk?.(0, true);
  return { ...sampleGetUp(plan, t), pelvis };
}
