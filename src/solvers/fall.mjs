// Somebody who can't get the balance back goes down: the hands look for the floor, the knees give, and the body comes to rest.
// Goes on from the recovery that was lost, and can be read at any time in any order. Method and sources: docs/recovery.md.
import { Vector3 } from 'three';
import { wornLevels } from '../shared/cloth.mjs';
import { adultParents } from '../shared/grown.mjs';
import { expectOptions } from '../shared/options.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { about, armOf, build, drawBody, floorOf, pairsOf, palmDown, reachArm, RUB, slerp, unit, UP, X, Y, Z } from './fall-body.mjs';
import { clamp, sign, smooth } from './footstep-plan.mjs';
import { floorGravity, resolveGravity } from './gravity.mjs';
import { rigFor, sides } from './locomotion-rig.mjs';
import { evaluateBalanceRecovery, sampleBalanceRecovery } from './recovery.mjs';
import { lost } from './recovery-plan.mjs';
import { add, createBodies, cross, dot, inverse, length, times, turn } from './rigid-bodies.mjs';

const HZ = 120, SUB = 12;
// How far a body has to lean from the foot it stands on, for each metre of its height, before nothing holds it any more.
// And how fast a foot can be, in metres a second.
const LOST = { lean: .36, foot: 10 };
// How somebody goes down who falls ahead, back and to a side, in radians: hips and knees that bend, the spine, the neck. Ahead the knees come first
// and then the hands, back the body sits down over bent legs with the chin on the chest. Who falls `flat` to a side bends hips and
// knees more, bends trunk and head `away` and `aside` from the floor and turns the back to it by `turn`. `soon` seconds pass until the legs give in to it.
const WAYS = { ahead: { hip: .35, knee: 1.1, foot: .5, spine: -.15, neck: -.4 }, back: { hip: 1.5, knee: 1.35, foot: 0, spine: .3, neck: .45 }, side: { hip: .85, knee: 1.2, foot: .2, spine: .1, neck: .1 }, flat: { hip: .15, knee: .3, away: .55, aside: .25, turn: .3 }, soon: .3, away: .25 };
// The hands go to the floor `lead` metres beyond the shoulders the way the body falls and `wide` out from them, on arms that are straight up to `long`
// of their length, after `late` seconds.
// Once on the floor a hand stays where it is and brakes: for `brakes` seconds it pushes as if it wanted to be up to `push` metres further away than it has been so far. It gives in when
// the shoulder is `past` metres beyond it. Flat to a side, where one arm has to stop the body, it holds up to `firm` times what it lifts.
const HANDS = { firm: 1.6, lead: .24, wide: .1, long: .94, late: .06, ease: .12, push: .14, brakes: .4, past: .2 };
// Once the body is `slow` for `sure` seconds it holds itself where it is, on the hands and knees that carry it. Limbs that carry nothing sink to the floor with a muscle `tone` this
// low, bent as somebody lies: hips, knees and elbows, in radians, and hips beyond `tuck` hold against it. It is still after `still` seconds. The legs of somebody who comes against a wall give in after `stands` seconds. Somebody who still rolls down a stair or a slope stops `rolls` seconds after coming down. Whoever is not down after
// `late` seconds, over a rail for example, stays there.
const REST = { slow: .5, sure: .2, tone: .02, hip: .45, tuck: 1.2, knee: .7, elbow: 1, still: 1.8, stands: .15, rolls: 3, late: 4.5 };
// Whoever comes down on the front turns the face aside, until it looks less than `floor` into the floor, with 1 straight into it, and holds it `up`. How far neck and head
// turn together, in radians, and how fast. The face changes sides when the body rolls `over` to the other shoulder, looked `ahead` seconds.
const FACE = { floor: .15, up: .35, aside: 1.15, soon: .08, over: .2, ahead: .15 };

/**
 * Plans how the person goes down whom nobody could catch: `fall` is that of the error which `planBalanceRecovery()` raised.
 * `seed` gives other small differences.
 */
export function planFall(options) {
  expectOptions(options, ['skeleton', 'fall', 'seed'], 'option for a fall');
  const { skeleton, fall, seed = 0 } = options, before = lost.get(fall);
  adultParents(skeleton.bones[0], 'Falling');
  if (!before) throw new TypeError('Expected fall, the one of an error that planBalanceRecovery() raised. Falls in a vehicle are not covered');
  const kept = skeleton.bones.map(b => [b, b.position.clone(), b.quaternion.clone()]);
  try {
    const until = before(), rig = rigFor(skeleton), from = beginning(skeleton, until), pose = t => () => evaluateBalanceRecovery(skeleton, until, t, { bags: false }), parts = build(skeleton, rig, { early: pose(from - 1 / 60), now: pose(from), step: 1 / 60, uneven: until.route.ground });
    const { frames, touches, rest } = drop(parts, { skeleton, rig, route: until.route, room: until.room, seed });
    return { until, from, legLength: rig.legLength, parts: parts.list.map(({ name, com }) => ({ name, com })), frames, touches: touches.map(({ t, ...touch }) => ({ at: from + t, ...touch })), rest: from + rest, duration: from + (frames.length - 1) / HZ };
  } finally {
    for (const [b, p, q] of kept) { b.position.copy(p); b.quaternion.copy(q); }
    skeleton.bones[0].updateWorldMatrix(true, true);
  }
}

// The last moment at which the body still leaned little enough for the feet to do something about it, no foot had to be faster than feet are,
// and no knee or hand had gone into the floor.
function beginning(skeleton, plan) {
  const last = Math.max(...plan.events.map(e => e.at)) + .1, end = plan.duration - 1 / HZ;
  const ground = plan.route.ground, low = sides.flatMap(side => ['knee', 'hand'].map(name => rigFor(skeleton)[side][name].b)), at = new Vector3();
  let from = Math.min(last, end), old = null;
  for (let t = from; t < end; t += 1 / 60) {
    const { feet, pelvis } = evaluateBalanceRecovery(skeleton, plan, t, { bags: false }), now = sides.map(side => feet[side].ankle.clone()), off = Math.min(...sides.filter(side => feet[side].planted).map(side => Math.hypot(pelvis.x - feet[side].ankle.x, pelvis.z - feet[side].ankle.z)));
    if (old?.some((p, i) => p.distanceTo(now[i]) * 60 > LOST.foot)) { from = Math.min(from, t - 4 / 60); break; }
    old = now;
    if (low.some(b => { b.getWorldPosition(at); return at.y < (ground ? ground.height(at.x, at.z) : 0) - .01; })) { from = Math.min(from, t - 1 / 60); break; }
    if (off < LOST.lean * plan.height) from = t;
  }
  return Math.max(from, last - .1);
}

// Lets the body go, and tells where every part is in each frame, and what touches the floor when.
function drop(parts, { skeleton, rig, route, room, seed }) {
  const { list, of, joints, scale } = parts, pairs = pairsOf(parts), key = keyOf(seed, 131), own = (i, much) => 1 + much * (2 * draw(key, i) - 1), ground = route.ground;
  const { height, floor } = floorOf(ground, room, of.get('pelvis').p);
  const world = createBodies({ bodies: list, joints, pairs, floor, gravity: floorGravity(resolveGravity(route.gravity).vector), rub: RUB.cloth });
  const { joint, aims } = { joint: Object.fromEntries(joints.map(j => [j.name, j])), aims: joints.map(j => times(inverse(j.a.q), j.b.q)) };
  const pelvis = of.get('pelvis'), chest = of.get('chest'), feet = sides.map(side => of.get('foot_' + side[0])), frames = [], touches = [], seen = new Set(), arms = Object.fromEntries(sides.map(side => [side, armOf(skeleton, rig, side, of)]));
  // The way it falls: where the body is over the feet, and how it moves.
  const leans = add(pelvis.p, feet.reduce((sum, b) => add(sum, b.p, .5), [0, 0, 0]), -1), way = unit([leans[0] + .3 * pelvis.v[0], 0, leans[2] + .3 * pelvis.v[2]]);
  let down = null, leant = null, rest = null, slow = null, held = null, to = 0, aside = 0, prone = 0;
  const plant = {}, carries = {};
  const h = 1 / HZ / SUB, strength = joints.map(({ name, strong, firm, damp }) => { const holds = /upper|fore|hand/.test(name) ? 1 + (HANDS.firm - 1) * bearing().flat : 1; return { strong: strong * holds, firm: firm * holds, damp }; });
  // Nobody lets the legs go over the head: from 0 to .5 as the hip bends that far.
  const tucked = ({ a, b }) => { const down = turn(inverse(a.q), turn(b.q, [0, -1, 0])); return .5 * smooth((Math.atan2(down[2], -down[1]) - REST.tuck) / .6); };
  // How a limb lies that carries nothing, or null for one that does. The arms of somebody on the back lie beside the body.
  const works = names => names.some(name => carries[name] > .3);
  function limp({ name }, lies) {
    const s = name.at(-1), part = name.slice(0, -2), k = s === 'l' ? 1 : -1;
    if (/upper|fore|hand/.test(part)) { if (!lies && works([`hand_${s}`, `fore_${s}`])) return null; const front = turn(chest.q, [0, 0, 1])[1], up = smooth(.5 + 2 * front), flat = smooth(-2 * front - .4); return part === 'upper' ? times(times(about(Z, k * (.5 + .6 * flat)), about(X, .7 * up - .6 + .25 * flat)), about(Y, k * flat)) : part === 'fore' ? about(X, -REST.elbow * (1 - .7 * up)) : about(X, 0); }
    if (/thigh|shin|foot/.test(part)) { if (!lies && !carries.pelvis && works([`shin_${s}`, `foot_${s}`])) return null; return part === 'thigh' ? times(about(Z, k * .12), about(X, -REST.hip)) : about(X, part === 'shin' ? REST.knee : .35); }
    return null;
  }
  for (let n = 0; n <= (REST.late + REST.still) * HZ + 2; n++) {
    const t = n / HZ;
    frames.push(list.map(({ p, q }) => [...p, ...q]));
    if (rest !== null && t > rest + REST.still) break;
    const calm = rest === null ? 0 : smooth((t - rest) / .5), sinks = down === null ? 0 : smooth((t - down - .15) / .4), lies = carries.chest || carries.waist || carries.head, tires = leant === null ? 0 : smooth((t - leant - REST.stands) / .5);
    if (rest === null) steer(t); else held ??= joints.map(j => times(inverse(j.a.q), j.b.q));
    // The face turns away from the shoulder that is lower, or as the seed has it.
    const faces = -turn(chest.q, [0, 0, 1])[1], left = turn(chest.q, [1, 0, 0]), tilt = left[1], rolls = tilt + FACE.ahead * cross(chest.w, left)[1];
    if (!to ? faces > .2 : rest === null && to * (carries.head > .1 ? .6 * tilt : rolls) < -FACE.over) to = Math.sign(rolls + own(9, .05) - 1) || 1;
    aside += (to * clamp(Math.acos(Math.min(1, FACE.floor / Math.hypot(faces, tilt))) - Math.atan2(to * tilt, faces), 0, FACE.aside) - aside) * FACE.soon;
    prone += (smooth((faces - .2) / .4) - prone) * FACE.soon;
    joints.forEach((j, i) => {
      if (held) j.goal = held[i];
      const face = /neck|head/.test(j.name);
      if (face) j.goal = slerp(j.goal, times(about(Y, aside / 2), about(X, -FACE.up / 2)), prone);
      // A limb gives in, and takes hold again, within a few hundredths of a second.
      const own = strength[i], loose = sinks && limp(j, lies);
      j.limp = (j.limp ?? 0) + (sinks * (loose ? 1 : 0) - (j.limp ?? 0)) * .12;
      if (loose) j.goal = slerp(j.goal, loose, j.limp);
      const tone = (1 - (1 - REST.tone * (/upper/.test(j.name) ? 1 + 3 * prone : 1) - (/thigh/.test(j.name) ? tucked(j) : 0)) * j.limp) * (lies ? 1 - .7 * calm * (face ? 1 - prone : 1) : 1) * (/thigh|shin/.test(j.name) ? 1 - .85 * tires : 1);
      j.strong = own.strong * tone; j.firm = own.firm * tone; j.damp = own.damp * (1 - .8 * j.limp) * (1 + calm);
    });
    for (const name in carries) carries[name] *= .9;
    for (let k = 0; k < SUB; k++) {
      for (const { body, hit, press, normal } of world.step(h)) { carries[body.name] = Math.min(1, (carries[body.name] ?? 0) + press * h / 2); if (body.name.startsWith('hand') && normal[1] > .5) plant[body.side] ??= { at: [...body.p], since: t, least: Infinity }; if (!seen.has(body.name) && !body.name.startsWith('foot')) { seen.add(body.name); touches.push({ part: body.name.replace(/_[lr]$/, ''), ...body.side && { side: body.side }, t: t + k * h, speed: hit }); }
        // Whoever hits a wall or hangs over a rail is not down yet.
        if (down === null && normal[1] < .1) leant ??= t;
        if (down === null && normal[1] > .5 && !/hand|fore|foot/.test(body.name)) down = t; }
      // What lies still stays still.
      if (rest !== null) { const stops = Math.exp(-h * (1 + 2 * calm + 40 * smooth((t - rest - .6 * REST.still) / (.4 * REST.still)))); for (const b of list) { b.v = b.v.map(x => x * stops); b.w = b.w.map(x => x * stops); } }
    }
    if (rest === null && t > REST.late) rest = t;
    slow = length(pelvis.v) < REST.slow && length(chest.v) < REST.slow ? slow ?? t : null;
    if (rest === null && down !== null && t > down + .25 && (slow !== null && t > slow + REST.sure || t > down + REST.rolls)) rest = t;
  }
  return { frames, touches, rest: rest ?? (frames.length - 1) / HZ };

  // How much of the fall goes ahead, back and to a side of the hips as they are turned now. From 30 degrees aslant on it turns `flat` to a side.
  function bearing() {
    const flat = turn(pelvis.q, [0, 0, 1]), ahead = unit([flat[0], 0, flat[2]]), left = [ahead[2], 0, -ahead[0]], along = dot(way, ahead), across = dot(way, left);
    return { across, flat: smooth((across ** 2 - .25) / .5), share: { ahead: Math.max(0, along) ** 2, back: Math.max(0, -along) ** 2, side: across ** 2 } };
  }
  // The muscles draw every joint towards the way to go down.
  function steer(t) {
    const { across, flat, share } = bearing(), more = key => flat * (WAYS.flat[key] ?? 0), like = key => share.ahead * WAYS.ahead[key] + share.back * WAYS.back[key] + share.side * (WAYS.side[key] + more(key)), give = smooth(t / WAYS.soon);
    const go = (name, goal) => { const j = joint[name], from = aims[joints.indexOf(j)]; j.goal = slerp(from, goal, give); };
    for (const name of ['loin', 'waist', 'chest']) go(name, times(times(about(Y, -across * more('turn') * own(10, .3) / 3), about(X, like('spine') / 3)), about(Z, across * (WAYS.away + more('away')) / 3)));
    for (const name of ['neck', 'head']) go(name, times(about(X, like('neck') / 2), about(Z, across * (WAYS.away + more('aside')))));
    for (const [i, side] of sides.entries()) {
      const s = side[0], k = sign(side), near = Math.max(0, k * across), much = own(i, .15) * (1 + .2 * near);
      go('thigh_' + s, times(about(Z, k * .12), about(X, -like('hip') * much)));
      go('shin_' + s, about(X, like('knee') * own(2 + i, .12) * (1 + .15 * near)));
      go('foot_' + s, about(X, like('foot')));
    }
    if (t < HANDS.late) return;
    const front = turn(chest.q, [0, 0, 1]), facing = unit([front[0], 0, front[2]]), beside = [facing[2], 0, -facing[0]], reach = smooth((t - HANDS.late) / HANDS.ease);
    for (const side of sides) {
      const { a, b } = arms[side], s = side[0], k = sign(side), upper = joint['upper_' + s], shoulder = add(chest.p, turn(chest.q, upper.at[0]));
      const at = add(add(shoulder, way, HANDS.lead), beside, k * HANDS.wide), stands = plant[side], goal = stands?.at ?? [at[0], height(at[0], at[2]) + .035, at[2]], off = add(goal, shoulder, -1), line = unit(off);
      let far = HANDS.long * (a + b);
      if (stands) { stands.least = Math.min(stands.least, length(off)); far = Math.min(far, stands.least + HANDS.push * (1 - smooth((t - stands.since) / HANDS.brakes)) - .5 * (a + b) * smooth(-dot(off, way) / HANDS.past)); }
      far = Math.max(far, .3 * (a + b));
      // The elbow points out and back from the chest.
      const back = add(turn(chest.q, [k * .6, 0, -.7]), UP, .2), lies = palmDown(arms[side], add(facing, beside, k * .6)), { arm, bend, twist, wrist } = reachArm(arms[side], line, far, unit(add(back, line, -dot(back, line))), lies);
      const goals = [['upper_', times(inverse(chest.q), arm)], ['fore_', times(bend, about(Y, twist))], ['hand_', times(about(Y, -twist), wrist)]];
      for (const [name, turnTo] of goals) { const j = joint[name + s]; j.goal = slerp(aims[joints.indexOf(j)], turnTo, reach); }
    }
  }
}
/** Where the fall is at time t, without a pose: `alarm`, that of the steps before it and then 1 until the body lies, and `lies`, whether it does. */
export function sampleFall(plan, t) {
  return { time: clamp(t, 0, plan.duration), falls: t > plan.from, lies: t >= plan.rest, alarm: t < plan.from ? sampleBalanceRecovery(plan.until, t).alarm : 1 - .6 * smooth((t - plan.rest) / 1.5) };
}

/** Poses the skeleton at time t: the walk, the steps that don't save it, the fall, and how it lies from then on. What goes on to move the figure leaves its `bags` for later. */
export function evaluateFall(skeleton, plan, t, { bags = true } = {}) {
  const frame = poseFall(skeleton, plan, t);
  if (bags) wornLevels.get(skeleton)?.afterWalk?.(frame.striding, true);
  return frame;
}

function poseFall(skeleton, plan, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  adultParents(skeleton.bones[0], 'Falling');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw new RangeError('Replan for this skeleton scale');
  if (t <= plan.from) return { ...evaluateBalanceRecovery(skeleton, plan.until, t, { bags: false }), falls: false, lies: false };
  // Joints that nothing here turns go on from where they were.
  evaluateBalanceRecovery(skeleton, plan.until, plan.from, { bags: false });
  const time = Math.min(t, plan.duration), since = time - plan.from, free = 1 - smooth(since / .25);
  // The hands open on the way down. One that lies with the palm up closes a little again.
  const pelvis = drawBody(skeleton, rig, plan, since * HZ, { arms: smooth(since / .12), toes: 1 - free, open: down => Math.min(1 - free, 1 - smooth((t - plan.rest) / .6) * (1 - smooth((down + .9) / .4))) });
  return { ...sampleFall(plan, t), pelvis };
}
