// Somebody who lies on the floor gets up: over onto a side, up on the hands and knees, one foot ahead, a hand on that knee, and to a stand.
// Goes on from a fall, or from the pose the figure lies in, and can be read at any time in any order. Method and sources: docs/get-up.md.
import { adultParents } from '../shared/grown.mjs';
import { expectOptions } from '../shared/options.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { about, armOf, build, drawBody, floorOf, pairsOf, palmDown, reachArm, reachLeg, RUB, slerp, turned, unit, UP, X, Y } from './fall-body.mjs';
import { evaluateFall } from './fall.mjs';
import { clamp, degree, sign } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { rigFor, sides } from './locomotion-rig.mjs';
import { add, angles, createBodies, dot, inverse, length, times, turn } from './rigid-bodies.mjs';

const HZ = 120, SUB = 4;
const ease = u => { u = clamp(u, 0, 1); return u ** 3 * (10 + u * (6 * u - 15)); }, mix = (a, b, u) => a.map((x, i) => x + u * (b[i] - x));
// When what is done, in seconds after the wait, for somebody of 35. From the back or a side the body rolls first.
const TIMES = { over: 1.2, hands: .55, fours: 1.25, step: .95, kneel: .75, push: .65, stand: .95 };
// Heights over the floor of a joint that lies or stands on it, in metres, and how far the thighs, the hands and the front foot are from the middle.
const HIGH = { lies: .15, knee: .06, ankle: .075, tucked: .15, wrist: .05 }, WIDE = { knee: .1, hand: .2, foot: .1 };
// How fast a part that was held up comes back to its way, a second.
const FIRM = 25;

/**
 * Plans how the person gets up who lies on the floor: after the fall `from`, a plan of `planFall()`, or without it from the pose that the figure is in.
 * `side` is the one to roll over, `age` and `strength` set the pace, `wait` is how long the body lies before.
 */
export function planGetUp(options) {
  expectOptions(options, ['skeleton', 'from', 'side', 'seed', 'age', 'strength', 'wait'], 'option for getting up');
  const { skeleton, from, side, seed = 0, age = 35, strength, wait = from ? 1.2 : .3 } = options;
  adultParents(skeleton.bones[0], 'Getting up from the floor');
  if (from && !(from.frames && from.until)) throw new TypeError('Expected from, a plan of planFall()');
  if (side !== undefined && !sides.includes(side)) throw new RangeError("Expected side 'left' or 'right'");
  if (!(age >= 18 && age <= 110)) throw new RangeError('Expected an age from 18 to 110');
  if (strength !== undefined && !(strength >= 0 && strength <= 1)) throw new RangeError('Expected strength from 0 to 1');
  if (!(wait >= 0)) throw new RangeError('Expected seconds to wait');
  const old = clamp((age - 35) / 50, 0, 1), slow = 1 + .75 * old + .5 * (1 - (strength ?? 1 - .7 * old)) * (1 - old);
  const rig = rigFor(skeleton), kept = snapshot(skeleton), lies = () => from ? evaluateFall(skeleton, from, from.duration) : pose(skeleton, kept);
  try {
    const { ground, gravity } = from?.until.route ?? {}, body = build(skeleton, rig, { early: lies, now: lies, step: 1, uneven: ground }), start = snapshot(skeleton);
    if (!from && Math.min(...body.list.flatMap(b => b.points.map(p => add(b.p, turn(b.q, p))[1]))) > .1) throw new RangeError('Expected a figure that lies on the floor at y 0');
    const way = draft(body, { skeleton, rig, side, seed, slow, wait, ground, gravity }), frames = follow(body, way, floorOf(ground, from?.until.room, body.of.get('pelvis').p));
    evaluateLocomotionPose(skeleton, way.walk, 0);
    return { before: from, from: from?.duration ?? 0, legLength: rig.legLength, start, end: snapshot(skeleton), parts: body.list.map(({ name, com }) => ({ name, com })), frames, opens: way.opens, times: Object.fromEntries(Object.entries(way.times).map(([key, t]) => [key, t + (from?.duration ?? 0)])),
      stand: way.stand, duration: (from?.duration ?? 0) + way.duration };
  } finally { pose(skeleton, kept); }
}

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

// Where every part is when the body lies or stands like that.
function place({ list, of, joints }, arms, now) {
  const joint = Object.fromEntries(joints.map(j => [j.name, j])), out = new Map(), hang = (name, q) => { const { a, at } = joint[name], on = out.get(a.name); out.set(name, { q, p: add(add(on.p, turn(on.q, at[0])), turn(q, at[1]), -1) }); };
  out.set('pelvis', { q: now.pelvis, p: add(now.hips, turn(now.pelvis, add(joint.thigh_l.at[0], joint.thigh_r.at[0]).map(x => x / 2)), -1) });
  hang('loin', slerp(now.pelvis, now.chest, 1 / 3)); hang('waist', slerp(now.pelvis, now.chest, 2 / 3)); hang('chest', now.chest); hang('neck', slerp(now.chest, now.head, .5)); hang('head', now.head);
  for (const side of sides) {
    const s = side[0], top = name => { const { a, at } = joint[name], on = out.get(a.name); return add(on.p, turn(on.q, at[0])); };
    const leg = now['leg_' + s], arm = now['arm_' + s], { thigh, shin } = reachLeg({ thigh: of.get('thigh_' + s).end, shin: of.get('shin_' + s).end }, add(leg.p, top('thigh_' + s), -1), leg.pole);
    hang('thigh_' + s, thigh); hang('shin_' + s, shin); hang('foot_' + s, leg.q);
    const off = add(arm.p, top('upper_' + s), -1), line = unit(off), { a, b } = arms[side], bent = reachArm(arms[side], line, clamp(length(off), .3 * (a + b), .98 * (a + b)), unit(add(arm.pole, line, -dot(arm.pole, line))), arm.q), lower = times(times(bent.arm, bent.bend), bent.roll);
    hang('upper_' + s, bent.arm); hang('fore_' + s, lower); hang('hand_' + s, times(lower, bent.wrist));
  }
  return list.map(b => out.get(b.name));
}

// The way up: where the body wants to be at each moment.
function draft(body, { skeleton, rig, side, seed, slow, wait, ground, gravity }) {
  const { of } = body, first = read(body), arms = Object.fromEntries(sides.map(side => [side, armOf(skeleton, rig, side, of)])), key = keyOf(seed, 977);
  const a = length(of.get('thigh_l').end), b = length(of.get('shin_l').end), size = (a + b) / .84, height = ([x, , z]) => ground ? ground.height(x, z) : 0;
  // Everything points the way the head lies.
  const along = turn(first.chest, UP), flat = turn(first.pelvis, UP), f = unit([along[0] + flat[0], 0, along[2] + flat[2]]), l = [f[2], 0, -f[0]], yaw = Math.atan2(-f[0], f[2]), upright = turned([l, UP, f]);
  // How far the body is rolled from lying on the front: up to 90 degrees on the left side, -90 on the right one, 180 on the back.
  const front = add(turn(first.chest, [0, 0, 1]), turn(first.pelvis, [0, 0, 1])), lain = Math.atan2(-dot(front, l), -front[1]), rolls = Math.abs(lain) > 60 * degree;
  const turns = side && Math.abs(lain) > 100 * degree ? sign(side) : Math.abs(lain) > 160 * degree ? draw(key, 0) < .5 ? 1 : -1 : Math.sign(lain) || 1, d = l.map(x => -x * turns);
  const lead = rolls ? turns > 0 ? 'r' : 'l' : draw(key, 1) < .5 ? 'l' : 'r', stays = lead === 'l' ? 'r' : 'l', k = { l: 1, r: -1 };
  const trunk = (pitch, roll = 0) => times(times(upright, about(X, pitch * degree)), about(Y, -roll * degree)), sole = pitch => times(upright, about(X, pitch * degree));
  // A place on the floor: so far ahead and to the left of another one, and so high.
  const spot = (p, ahead, left, high) => { const q = add(add(p, f, ahead), l, left); return [q[0], height(q) + high, q[2]]; };

  const at = {}; let t = wait;
  at.start = t;
  if (rolls) at.over = t += TIMES.over * slow;
  at.fours = t += TIMES.fours * slow; at.step = t += TIMES.step * slow; at.kneel = t += TIMES.kneel * slow; at.push = t += TIMES.push * slow; at.stand = t += TIMES.stand * slow;
  const hands = rolls ? at.start + .75 * (at.over - at.start) : at.start + TIMES.hands * slow, up = a + HIGH.knee;

  // On the side with hips and knees bent, then over the knees.
  const hip = 75 * degree, over = spot(add(first.hips, d, rolls ? .05 * size : 0), 0, 0, HIGH.lies * size), knees = add(over, d, a * Math.sin(hip));
  const fours = rolls ? spot(knees, -a * Math.cos(hip), 0, up) : spot(first.hips, -.1 * size, 0, up), chestAt = spot(fours, .5 * size, 0, 0);
  const knee = s => spot(fours, 0, k[s] * WIDE.knee * size, HIGH.knee), kneel = spot(knee(stays), .03 * size, k[lead] * WIDE.knee * size, .985 * a + HIGH.knee);

  // The stand: the front foot stays where it was put.
  const stood = startPos => { const walk = planFootsteps({ skeleton, startPos, startYaw: yaw, targetPos: startPos, ...ground && { ground }, ...gravity && { gravity } }); evaluateLocomotionPose(skeleton, walk, 0); return { walk, startPos, ...read(build(skeleton, rig, { early() {}, now() {}, step: 1 })) }; };
  const foot = spot(knee(stays), .4 * size, k[lead] * (WIDE.knee + WIDE.foot) * size, 0), guess = stood({ x: foot[0], z: foot[2] }), stand = stood({ x: 2 * foot[0] - guess['leg_' + lead].p[0], z: 2 * foot[2] - guess['leg_' + lead].p[2] });

  const keys = [[0, first], [at.start, first]], add_ = (t, hips, pelvis, chest, head) => keys.push([t, { hips, pelvis, chest, head }]);
  if (rolls) add_(at.over, over, trunk(90, 80 * turns), trunk(84, 72 * turns), trunk(70, 60 * turns));
  else add_(hands, first.hips, first.pelvis, slerp(first.chest, trunk(78), .8), slerp(first.head, trunk(60), .8));
  add_(at.fours, fours, trunk(82), trunk(76), trunk(58));
  add_(at.step - .1, spot(fours, -.13 * size, k[stays] * .03, Math.sqrt(a * a - .0169 * size * size) + HIGH.knee), trunk(62), trunk(56), trunk(36));
  add_(at.kneel, kneel, trunk(10), trunk(24), trunk(12));
  add_(at.push, spot(kneel, .23 * size, 0, .71 * size), trunk(34), trunk(46), trunk(20));
  add_(at.stand, stand.hips, stand.pelvis, stand.chest, stand.head);

  // Each limb goes from place to place, and stays there in between.
  const track = place => ({ first: place, moves: [] }), limbs = Object.fromEntries(['l', 'r'].flatMap(s => ['leg_' + s, 'arm_' + s]).map(name => [name, track(first[name])])), go = (name, from, to, place, lift = 0) => limbs[name].moves.push({ from, to, place, lift });
  const kneels = s => ({ p: spot(knee(s), -b, 0, HIGH.ankle), q: sole(168), pole: unit(add(f.map(x => .7 * x), UP, -.7)) });
  for (const s of ['l', 'r']) {
    if (rolls) go('leg_' + s, at.start + (s === lead ? 0 : .1) * (at.over - at.start), at.over, { p: spot(over, -(a * Math.cos(hip) + b * Math.sin(hip)), -turns * (a * Math.sin(hip) - b * Math.cos(hip)), s === lead ? .2 * size : .07), q: trunk(130, 80 * turns), pole: unit(add(d.map(x => .26 * x), f, .15)) }, .02);
    const late = rolls ? 0 : s === lead ? .1 : .3;
    go('leg_' + s, (rolls ? at.over : hands) + late * (at.fours - at.over || at.fours - hands), at.fours - (s === lead ? .1 : 0), kneels(s), rolls ? 0 : .04);
    // The hands go straight to where the shoulders will be over them.
    go('arm_' + s, at.start + (s === lead ? .1 : 0), hands, { p: spot(chestAt, 0, k[s] * WIDE.hand * size, HIGH.wrist), q: palmDown(arms[s === 'l' ? 'left' : 'right'], add(f, l, k[s] * .25)), pole: unit(add(add(f.map(x => -x), l, k[s] * .5), UP, .3)), floor: true }, .08);
  }
  const front_ = { p: [foot[0], stand['leg_' + lead].p[1] - height(stand['leg_' + lead].p) + height(foot), foot[2]], q: stand['leg_' + lead].q, pole: unit(add(f, UP, .2)) };
  front_.p = stand['leg_' + lead].p;
  go('leg_' + lead, at.fours, at.step, front_, .07);
  go('leg_' + stays, at.fours + .3 * (at.step - at.fours), at.step, { p: spot(knee(stays), -.96 * b, 0, HIGH.tucked), q: sole(78), pole: unit(add(f, UP, -.5)) });
  go('leg_' + stays, at.kneel + .3 * (at.push - at.kneel), at.push, { p: spot(knee(stays), -.8 * b, 0, .2), q: sole(62), pole: unit(add(f, UP, -.3)) });
  go('leg_' + stays, at.push, at.stand - .12 * (at.stand - at.push), stand['leg_' + stays], .05);
  go('leg_' + lead, at.push, at.stand, stand['leg_' + lead]);
  // One hand goes to the front knee, the other one stays down until the foot stands.
  go('arm_' + lead, at.step - .25 * (at.step - at.fours), at.kneel, { thigh: lead }, .03);
  go('arm_' + stays, at.step, at.kneel, { hangs: stays }, 0);
  go('arm_' + lead, at.push + .15 * (at.stand - at.push), at.stand, { hangs: lead });

  const count = Math.ceil((at.stand + .25) * HZ) + 1, even = smoothed(count, keys);
  const inside = { l: null, r: null }; for (const s of ['l', 'r']) inside[s] = { p: turn(inverse(stand.chest), add(stand['arm_' + s].p, stand.hips, -1)), q: times(inverse(stand.chest), stand['arm_' + s].q), pole: turn(inverse(stand.chest), stand['arm_' + s].pole) };
  function now(n) {
    const t = n / HZ, body = { ...even(n) };
    const put = (name, place) => {
      if (place.hangs) { const { p, q, pole } = inside[place.hangs]; return { p: add(body.hips, turn(body.chest, p)), q: times(body.chest, q), pole: turn(body.chest, pole) }; }
      if (place.thigh) {
        const s = place.thigh, leg = body['leg_' + s], hip = add(body.hips, turn(body.pelvis, [k[s] * .09 * size, 0, 0])), { thigh } = reachLeg({ thigh: of.get('thigh_' + s).end, shin: of.get('shin_' + s).end }, add(leg.p, hip, -1), leg.pole);
        const knee = add(hip, turn(thigh, of.get('thigh_' + s).end)), out = turn(thigh, [0, 0, 1]), down = turn(thigh, [0, -1, 0]);
        return { p: add(add(knee, down, -.15 * size), out, .1 * size), q: palmDown(arms[s === 'l' ? 'left' : 'right'], add(down, l, -k[s] * .35), out.map(x => -x)), pole: unit(add(add(l.map(x => k[s] * x), f, -.6), UP, .2)) };
      }
      return place;
    };
    for (const name of ['leg_l', 'leg_r', 'arm_l', 'arm_r']) {
      const { first, moves } = limbs[name]; let from = first, out = null;
      for (const move of moves) {
        if (t < move.from) break;
        if (t < move.to) { const u = ease((t - move.from) / (move.to - move.from)), [A, B] = [put(name, from), put(name, move.place)]; out = { p: add(mix(A.p, B.p, u), UP, move.lift * 16 * (u * (1 - u)) ** 2), q: slerp(A.q, B.q, u), pole: unit(mix(A.pole, B.pole, u)) }; break; }
        from = move.place;
      }
      body[name] = out ?? put(name, from);
    }
    return body;
  }
  // The hands open for the floor and the knee.
  const opens = Object.fromEntries(sides.map(side => { const { moves } = limbs['arm_' + side[0]], [open] = moves, close = moves.findLast(m => m.place.hangs); return [side, [open.from, open.to, close.from, close.to]]; }));
  return { place: n => place(body, arms, now(n)), count, opens, times: at, stand: { position: stand.startPos, yaw }, walk: stand.walk, duration: (count - 1) / HZ, settle: at.start };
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

// The parts of the body follow the draft as far as the floor, the joints and the other limbs let them.
function follow({ list, of, joints, ...rest }, way, { floor }) {
  const start = way.place(0).map(({ p, q }, i) => ({ p: add(list[i].p, p, -1), q: times(list[i].q, inverse(q)) }));
  // Where the draft of the lying body is a little off, that goes as it sets off.
  const at = n => { const off = 1 - ease((n / HZ - way.settle) / 1); return way.place(n).map(({ p, q }, i) => off ? { p: add(p, start[i].p, off), q: times(slerp([0, 0, 0, 1], start[i].q, off), q) } : { p, q }); };
  for (const b of list) { b.v = [0, 0, 0]; b.w = [0, 0, 0]; }
  const guides = list.map(body => ({ body, firm: FIRM })), world = createBodies({ bodies: list, joints: joints.map(({ goal, strong, firm, damp, ...j }) => j), pairs: pairsOf({ of, ...rest }), floor, guides, gravity: 0, rub: RUB.cloth }), frames = [], h = 1 / HZ / SUB;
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
  return frames;
}

/** Where somebody who gets up is at time t, without a pose: `phase`, one of 'lies', 'rolls', 'rises', 'steps', 'kneels', 'pushes' and 'stands'. */
export function sampleGetUp(plan, t) {
  const { start, over = start, fours, step, kneel, push, stand } = plan.times;
  return { time: clamp(t, 0, plan.duration), phase: t < start ? 'lies' : t < over ? 'rolls' : t < fours ? 'rises' : t < step ? 'steps' : t < kneel ? 'kneels' : t < push ? 'pushes' : t < stand ? 'rises' : 'stands' };
}

/** Poses the skeleton at time t: the fall, if there is one, how the body lies, and how it gets up to the first moment of a walk from `plan.stand`. */
export function evaluateGetUp(skeleton, plan, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  adultParents(skeleton.bones[0], 'Getting up from the floor');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw new RangeError('Replan for this skeleton scale');
  if (plan.before && t < plan.from) return { ...evaluateFall(skeleton, plan.before, t), phase: 'lies' };
  const time = clamp(t, plan.from, plan.duration) - plan.from, { start, stand } = plan.times, sets = ease((time - start + plan.from) / .6), last = ease((time + plan.from - stand + .55) / .75);
  // Joints that no part moves, such as those of the toes and fingers, go from how they lay to how they stand.
  const ends = clamp((time + plan.from - start) / (stand - start), 0, 1);
  skeleton.bones.forEach((b, i) => { b.position.fromArray(plan.start[i].p); b.quaternion.fromArray(slerp(plan.start[i].q, plan.end[i].q, ends)); });
  skeleton.bones[0].updateWorldMatrix(true, true);
  const pelvis = drawBody(skeleton, rig, plan, time * HZ, { arms: sets, toes: 0, open: (down, side) => { const [a, b, c, d] = plan.opens[side]; return ease((time - a) / (b - a)) * (1 - ease((time - c) / (d - c))); } });
  if (last > 0) skeleton.bones.forEach((b, i) => { b.position.fromArray(mix(b.position.toArray(), plan.end[i].p, last)); b.quaternion.fromArray(slerp(b.quaternion.toArray(), plan.end[i].q, last)); });
  skeleton.bones[0].updateWorldMatrix(true, true);
  return { ...sampleGetUp(plan, t), pelvis };
}
