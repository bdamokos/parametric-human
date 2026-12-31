// Somebody who can't get the balance back goes down: the hands look for the floor, the knees give, and the body comes to rest.
// Goes on from the recovery that was lost, and can be read at any time in any order. Method and sources: docs/recovery.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { adultParents } from '../shared/grown.mjs';
import { fittedPoints } from '../shared/hand-contact.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { expectOptions } from '../shared/options.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { solveFingerGrasp } from './hand-ik.mjs';
import { floorGravity, resolveGravity } from './gravity.mjs';
import { lend } from './loan.mjs';
import { carryArm, rigFor, setWorld, sides } from './locomotion-rig.mjs';
import { readPusher } from './push-force.mjs';
import { evaluateBalanceRecovery } from './recovery.mjs';
import { lost } from './recovery-plan.mjs';
import { add, angles, createBodies, cross, dot, inverse, length, times, turn } from './rigid-bodies.mjs';

const HZ = 120, SUB = 12, X = 0, Y = 1, Z = 2;
const about = (axis, angle) => { const q = [0, 0, 0, Math.cos(angle / 2)]; q[axis] = Math.sin(angle / 2); return q; };
const deg = list => list.map(x => x * degree), unit = v => { const l = length(v) || 1; return v.map(x => x / l); };
const other = side => side === 'left' ? 'right' : 'left', sign = side => side === 'left' ? 1 : -1;

// The parts, each with the bone it follows, the part it hangs on, its share of the mass (Winter, table 4.1), where its centre lies on the way to
// the next joint, how thick it is, how far its joint goes about x, y and z round its middle, and the muscles there, all for 70 kg: how strong they are, in
// newton metres, how firm, for each radian, and how much they damp.
const PARTS = [
  { name: 'pelvis', bone: 'pelvis', mass: .142, size: [.15, .1, .1] },
  { name: 'loin', bone: 'spine_01', on: 'pelvis', next: 'waist', mass: .069, size: [.14, .06, .1], centre: about(X, 4 * degree), wide: deg([22, 10, 12]), muscle: [160, 700, 30] },
  { name: 'waist', bone: 'spine_02', on: 'loin', next: 'chest', mass: .07, size: [.14, .07, .1], centre: about(X, 4 * degree), wide: deg([20, 12, 12]), muscle: [160, 700, 30] },
  { name: 'chest', bone: 'spine_03', on: 'waist', next: 'neck', mass: .216, size: [.16, .15, .11], centre: about(X, 4 * degree), wide: deg([16, 16, 12]), muscle: [150, 700, 30] },
  { name: 'neck', bone: 'neck_01', on: 'chest', next: 'head', mass: .016, size: [.06, .06, .06], centre: about(X, 0), wide: deg([28, 35, 20]), muscle: [30, 90, 3] },
  { name: 'head', bone: 'head', on: 'neck', mass: .065, size: [.08, .12, .1], centre: about(X, 0), wide: deg([24, 35, 18]), muscle: [25, 70, 2] },
  ...sides.flatMap(side => { const s = side[0], k = sign(side), own = name => name + '_' + s; return [
    { name: own('upper'), side, bone: own('upperarm'), on: 'chest', next: own('fore'), mass: .028, at: .436, size: [.045, 0, .045], centre: times(about(Z, k * 40 * degree), about(X, -45 * degree)), wide: deg([105, 80, 80]), muscle: [60, 160, 7] },
    { name: own('fore'), side, bone: own('lowerarm'), on: own('upper'), next: own('hand'), mass: .016, at: .43, size: [.035, 0, .035], centre: about(X, -72 * degree), wide: deg([74, 95, 1.5]), muscle: [50, 120, 3] },
    { name: own('hand'), side, bone: own('hand'), on: own('fore'), mass: .006, size: [.04, .09, .02], centre: about(X, 0), wide: deg([74, 6, 28]), muscle: [12, 25, .6] },
    { name: own('thigh'), side, bone: own('thigh'), on: 'pelvis', next: own('shin'), mass: .1, at: .433, size: [.075, 0, .075], centre: times(about(Z, k * 12 * degree), about(X, -50 * degree)), wide: deg([72, 40, 32]), muscle: [170, 450, 22] },
    { name: own('shin'), side, bone: own('calf'), on: own('thigh'), next: own('foot'), mass: .0465, at: .433, size: [.05, 0, .05], centre: about(X, 72 * degree), wide: deg([73, 8, 1.5]), muscle: [160, 400, 14] },
    { name: own('foot'), side, bone: own('foot'), on: own('shin'), mass: .0145, size: [.045, .04, .12], centre: about(X, 14 * degree), wide: deg([38, 14, 14]), muscle: [70, 160, 3] },
  ]; }),
];
// Limbs that don't pass through each other, and how thick each is there.
const THICK = { upper: .04, fore: .036, hand: .03, thigh: .066, shin: .046, foot: .04, trunk: .1, head: .09 };
// How far a body has to lean from the foot it stands on, for each metre of its height, before nothing holds it any more.
// And how fast a foot can be, in metres a second.
const LOST = { lean: .36, foot: 10 };
// How somebody goes down who falls ahead, back and to a side, in radians: hips and knees that bend, the spine, the neck. Ahead the knees come first
// and then the hands, back the body sits down over bent legs with the chin on the chest. `soon` seconds pass until the legs give in to it.
const WAYS = { ahead: { hip: .35, knee: 1.1, foot: .5, spine: -.15, neck: -.4 }, back: { hip: 1.5, knee: 1.35, foot: 0, spine: .3, neck: .45 }, side: { hip: .85, knee: 1.2, foot: .2, spine: .1, neck: .1 }, soon: .3, away: .25 };
// The hands go to the floor `lead` metres beyond the shoulders the way the body falls and `wide` out from them, on arms that are straight up to `long`
// of their length, after `late` seconds.
// Once on the floor a hand stays where it is and brakes: for `brakes` seconds it pushes as if it wanted to be up to `push` metres further away than it has been so far. It gives in when
// the shoulder is `past` metres beyond it.
const HANDS = { lead: .24, wide: .1, long: .94, late: .06, ease: .12, push: .14, brakes: .4, past: .2 };
// Once the body is `slow` for `sure` seconds it holds itself where it is, on the hands and knees that carry it. Limbs that carry nothing sink to the floor with a muscle `tone` this
// low, bent as somebody lies: hips, knees and elbows, in radians, and hips beyond `tuck` hold against it. It is still after `still` seconds. The legs of somebody who comes against a wall give in after `stands` seconds. Somebody who still rolls down a stair or a slope stops `rolls` seconds after coming down. Whoever is not down after
// `late` seconds, over a rail for example, stays there.
const REST = { slow: .5, sure: .2, tone: .02, hip: .45, tuck: 1.2, knee: .7, elbow: 1, still: 1.8, stands: .15, rolls: 3, late: 4.5 };
// Whoever comes down on the front turns the face aside, until it looks less than `floor` into the floor, with 1 straight into it, and holds it `up`. How far neck and head
// turn together, in radians, and how fast. The face changes sides when the body rolls `over` to the other shoulder, looked `ahead` seconds.
const FACE = { floor: .15, up: .35, aside: 1.15, soon: .08, over: .2, ahead: .15 };
// From the last joint of a finger to its tip, and half its thickness, in metres.
const TIP = { long: .02, thick: .009 };
// Steps in which the wall of a stair is looked for, and how far, in metres.
const STAIR = { least: .01, most: .25 }, UP = [0, 1, 0], ROUND = Array.from({ length: 16 }, (_, i) => [Math.sin(i * Math.PI / 8), Math.cos(i * Math.PI / 8)]);
// How thick clothes and shoes are over the skin, in metres.
const WORN = { cloth: .008, shoe: .014 };
const RUB = { shoe: .5, cloth: .45, hand: .5 };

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
    const until = before(), rig = rigFor(skeleton), from = beginning(skeleton, until), parts = build(skeleton, rig, until, from);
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
    const { feet, pelvis } = evaluateBalanceRecovery(skeleton, plan, t), now = sides.map(side => feet[side].ankle.clone()), off = Math.min(...sides.filter(side => feet[side].planted).map(side => Math.hypot(pelvis.x - feet[side].ankle.x, pelvis.z - feet[side].ankle.z)));
    if (old?.some((p, i) => p.distanceTo(now[i]) * 60 > LOST.foot)) { from = Math.min(from, t - 4 / 60); break; }
    old = now;
    if (low.some(b => { b.getWorldPosition(at); return at.y < (ground ? ground.height(at.x, at.z) : 0) - .01; })) { from = Math.min(from, t - 1 / 60); break; }
    if (off < LOST.lean * plan.height) from = t;
  }
  return Math.max(from, last - .1);
}

const vec = v => [v.x, v.y, v.z], quat = q => [q.x, q.y, q.z, q.w];
const frameOf = ({ b, q }) => b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert());
const linkOf = (rig, { name, side }) => side ? rig[side][{ upper: 'arm', fore: 'forearm', hand: 'hand', thigh: 'hip', shin: 'knee', foot: 'foot' }[name.slice(0, -2)]] : { pelvis: rig.pelvis, loin: rig.spine[0], waist: rig.spine[1], chest: rig.spine[2], neck: rig.neck, head: rig.head }[name];

// The body in the pose and with the speed that it has as it begins to fall.
function build(skeleton, rig, plan, from) {
  const step = 1 / 60, state = t => { evaluateBalanceRecovery(skeleton, plan, t); skeleton.bones[0].updateWorldMatrix(true, true); return new Map(PARTS.map(part => { const link = linkOf(rig, part); return [part.name, { at: vec(link.b.getWorldPosition(new Vector3())), q: quat(frameOf(link)) }]; })); };
  const early = state(from - step), now = state(from), scale = readPusher(rig.legLength).mass / 70, skin = outline(skeleton, rig, plan.route.ground ? SLICES : 1), list = [];
  const open = Object.fromEntries(sides.map(side => ['hand_' + side[0], fingers(skeleton, rig, side, now)]));
  for (const part of PARTS) {
    const { name, next, mass: share, at: along, size, side } = part, { at, q } = now.get(name), own = p => turn(inverse(q), add(p, at, -1)), end = next && own(now.get(next).at);
    // The centre of each part: on the way to the next joint, or in the middle of what it carries.
    const com = along ? end.map(x => along * x) : end ? end.map(x => .5 * x) : name === 'pelvis' ? [0, .02, 0] : name === 'head' ? [0, .07, .02] : name.startsWith('hand') ? [0, -.07, 0] : [0, -.03, .05];
    const m = 70 * scale * share, half = [size[0], along ? length(end) / 2 : size[1], size[2]], inertia = [0, 1, 2].map(i => m / 3.6 * half.reduce((sum, x, k) => k === i ? sum : sum + x * x, 0) + 4e-4);
    const old = early.get(name), p = add(at, turn(q, com)), was = add(old.at, turn(old.q, com));
    const points = (name.startsWith('foot') ? shoe(rig[side]).concat(dressed(skin?.get(name) ?? [], com, WORN.shoe)) : name.startsWith('hand') ? (skin?.get(name) ?? plain(half, com)).concat(open[name]) : dressed(skin?.get(name) ?? plain(half, com), com, name === 'head' ? 0 : WORN.cloth)).map(x => add(x, com, -1));
    list.push({ name, side, com, end, mass: m, inertia, p, q, v: add(p, was, -1).map(x => x / step), w: angles(times(q, inverse(old.q))).map(x => x / step), points, rub: points.map(() => name.startsWith('foot') ? RUB.shoe : name.startsWith('hand') ? RUB.hand : RUB.cloth) });
  }
  const of = new Map(list.map(b => [b.name, b]));
  const joints = PARTS.filter(part => part.on).map(({ name, on, centre, wide, muscle: [strong, firm, damp] }) => {
    const a = of.get(on), b = of.get(name), at = now.get(name).at;
    // The wrist bends about the axes of the palm, and the forearm turns as far to either side of a palm that lies along the axis of the elbow.
    const palm = /fore|hand/.test(name) && palmOf(skeleton, rig, b.side), own = palm && name.startsWith('hand') ? about(1, palm.across) : palm ? about(1, -palm.rolls) : undefined;
    return { name, a, b, own, at: [turn(inverse(a.q), add(at, a.p, -1)), turn(inverse(b.q), add(at, b.p, -1))], centre: palm && name.startsWith('hand') ? own : centre, wide, strong: strong * scale, firm: firm * scale, damp: damp * scale };
  });
  return { list, of, joints, scale };
}

// Where a shoe meets the floor, from the ankle: the heel, the ball and the tip of the toes, on both edges.
const shoe = ({ height, ball, heel }) => [[heel.z, 0], [ball.z, 0], [ball.z + .055, .012]].flatMap(([z, up]) => [-.032, .032].map(x => [x, up - height, z])).concat([[0, .02, heel.z], [0, -.02, ball.z]]);
const WAYS_OUT = [-1, 0, 1].flatMap(x => [-1, 0, 1].flatMap(y => [-1, 0, 1].map(z => [x, y, z]))).filter(d => d.some(x => x)).map(unit);
const dressed = (points, com, thick) => points.map(p => add(p, unit(add(p, com, -1)), thick));
const plain = ([x, y, z], com) => WAYS_OUT.map(d => add(com, [x * d[0], y * d[1], z * d[2]]));
// An open hand: the last joint and the tip of each finger, on the side of the palm and of the back.
function fingers(skeleton, rig, side, now) {
  const s = side[0], own = now.get('hand_' + s), { b } = rig[side].hand, { palm, digits } = handModel(skeleton, side), normal = turn(inverse(own.q), vec(palm.normal.clone().applyQuaternion(b.getWorldQuaternion(new Quaternion()))));
  solveFingerGrasp(skeleton, side, 'flat_palm');
  return Object.values(digits).flatMap(chain => {
    const [from, last] = chain.slice(-2).map(({ bone }) => turn(inverse(own.q), add(vec(bone.getWorldPosition(new Vector3())), vec(b.getWorldPosition(new Vector3())), -1))), tip = add(last, unit(add(last, from, -1)), TIP.long);
    return [last, tip].flatMap(p => [TIP.thick, -TIP.thick].map(x => add(p, normal, x)));
  });
}
// The furthest points of the skin round each part, in its own axes. Limbs that can come to lie across the edge of a step are measured in so many `slices`.
const SLICES = 4;
function outline(skeleton, rig, slices) {
  const mesh = contactSurfaces.get(skeleton)?.find(m => m.material.name === 'Human_skin');
  if (!mesh) return null;
  const { skinIndex, skinWeight } = mesh.geometry.attributes, points = fittedPoints(mesh), number = new Map(skeleton.bones.map((b, i) => [b, i])), own = new Map(PARTS.map(part => [linkOf(rig, part).b, part])), found = new Map(PARTS.map(({ name }) => [name, Array.from({ length: /upper|fore|thigh|shin/.test(name) ? slices : 1 }, () => WAYS_OUT.map(() => [-Infinity, null]))]));
  const long = Object.fromEntries(sides.flatMap(side => [['upper', 'arm', 'forearm'], ['fore', 'forearm', 'hand'], ['thigh', 'hip', 'knee'], ['shin', 'knee', 'foot']].map(([name, a, b]) => [`${name}_${side[0]}`, rig[side][a].b.getWorldPosition(new Vector3()).distanceTo(rig[side][b].b.getWorldPosition(new Vector3()))])));
  // The fingers give way: they are left out.
  const of = skeleton.bones.map(bone => { let b = bone; while (b && !own.has(b)) b = b.parent; return /_0[23]_[lr]$/.test(bone.name) && !/spine|neck|twist/.test(bone.name) ? null : b ? own.get(b) : null; });
  const into = new Map(PARTS.map(part => { const { b, q } = linkOf(rig, part); return [part, new Matrix4().makeRotationFromQuaternion(q).scale(new Vector3(rig.scale, rig.scale, rig.scale)).multiply(skeleton.boneInverses[number.get(b)]).multiply(mesh.bindMatrix)]; })), v = new Vector3();
  for (let i = 0; i < skinIndex.count; i++) {
    let most = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
    const part = of[skinIndex.getComponent(i, most)];
    if (!part) continue;
    const p = vec(v.fromArray(points, 3 * i).applyMatrix4(into.get(part))), all = found.get(part.name), best = all.length > 1 ? all[clamp(Math.floor(-p[1] / long[part.name] * slices), 0, slices - 1)] : all[0];
    for (const [k, d] of WAYS_OUT.entries()) { const far = dot(p, d); if (far > best[k][0]) best[k] = [far, p]; }
  }
  return new Map([...found].map(([name, best]) => [name, [...new Set(best.flat().map(([, p]) => p).filter(Boolean))]]).filter(([, list]) => list.length));
}

// What passes by what.
function pairsOf({ of }) {
  const line = (name, thick, from, to) => ({ body: of.get(name), thick, from, to }), limb = (name, s, thick) => { const b = of.get(`${name}_${s}`), start = b.com.map(x => -x); return line(`${name}_${s}`, thick, start, b.end ? add(b.end, b.com, -1) : start.map((x, i) => i === (name === 'foot' ? 2 : 1) ? -1.2 * x : x)); };
  const list = [], pair = (a, b) => list.push({ a: a.body, b: b.body, from: [a.from, b.from], to: [a.to, b.to], radius: a.thick + b.thick });
  const middle = [line('pelvis', THICK.trunk, [-.05, 0, 0], [.05, 0, 0]), line('waist', THICK.trunk, [-.04, 0, 0], [.04, 0, 0]), line('chest', THICK.trunk + .01, [-.05, .02, .01], [.05, .02, .01])], head = line('head', THICK.head, [0, -.02, 0], [0, .03, .01]);
  const [l, r] = ['l', 'r'].map(s => Object.fromEntries(['upper', 'fore', 'hand', 'thigh', 'shin', 'foot'].map(name => [name, limb(name, s, THICK[name])])));
  for (const [a, b] of [['shin', 'shin'], ['foot', 'foot'], ['shin', 'foot'], ['foot', 'shin'], ['thigh', 'shin'], ['shin', 'thigh'], ['fore', 'fore'], ['hand', 'hand'], ['fore', 'hand'], ['hand', 'fore']]) pair(l[a], r[b]);
  for (const s of [l, r]) { for (const a of ['fore', 'hand']) { for (const b of middle) pair(s[a], b); pair(s[a], head); for (const t of [l, r]) for (const b of ['thigh', 'shin']) pair(s[a], t[b]); } pair(s.upper, head); }
  return list;
}

// Lets the body go, and tells where every part is in each frame, and what touches the floor when.
function drop(parts, { skeleton, rig, route, room, seed }) {
  const { list, of, joints, scale } = parts, pairs = pairsOf(parts), key = keyOf(seed, 131), own = (i, much) => 1 + much * (2 * draw(key, i) - 1), ground = route.ground;
  const height = (x, z) => ground ? ground.height(x, z) : 0;
  const start = [of.get('pelvis').p[0], of.get('pelvis').p[2]];
  const floor = ([x, y, z]) => {
    const top = height(x, z), under = top - y, stuck = room?.wayOut([x, -under, z], start);
    if (stuck && stuck.deep > under) return stuck;
    if (under <= 0 || !ground) return { deep: under, normal: UP };
    // Out of a stair the way ahead of its wall can be shorter than up to the tread.
    if (under > STAIR.least) for (let far = STAIR.least; far < Math.min(under, STAIR.most); far += STAIR.least) for (const [a, b] of ROUND) if (height(x + far * a, z + far * b) <= y) return { deep: far, normal: [a, 0, b] };
    const e = .02, slope = [(height(x + e, z) - height(x - e, z)) / (2 * e), (height(x, z + e) - height(x, z - e)) / (2 * e)];
    // Over the edge of a stair the tread counts, and not the wall below it.
    const normal = Math.hypot(...slope) > .8 ? UP : unit([-slope[0], 1, -slope[1]]);
    return { deep: under * normal[1], normal };
  };
  const world = createBodies({ bodies: list, joints, pairs, floor, gravity: floorGravity(resolveGravity(route.gravity).vector), rub: RUB.cloth });
  const { joint, aims } = { joint: Object.fromEntries(joints.map(j => [j.name, j])), aims: joints.map(j => times(inverse(j.a.q), j.b.q)) };
  const pelvis = of.get('pelvis'), chest = of.get('chest'), feet = sides.map(side => of.get('foot_' + side[0])), frames = [], touches = [], seen = new Set(), arms = Object.fromEntries(sides.map(side => [side, armOf(skeleton, rig, side, of)]));
  // The way it falls: where the body is over the feet, and how it moves.
  const leans = add(pelvis.p, feet.reduce((sum, b) => add(sum, b.p, .5), [0, 0, 0]), -1), way = unit([leans[0] + .3 * pelvis.v[0], 0, leans[2] + .3 * pelvis.v[2]]);
  let down = null, leant = null, rest = null, slow = null, held = null, to = 0, aside = 0, prone = 0;
  const plant = {}, carries = {};
  const h = 1 / HZ / SUB, strength = joints.map(({ strong, firm, damp }) => ({ strong, firm, damp }));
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

  // The muscles draw every joint towards the way to go down.
  function steer(t) {
    const flat = turn(pelvis.q, [0, 0, 1]), ahead = unit([flat[0], 0, flat[2]]), left = [ahead[2], 0, -ahead[0]], along = dot(way, ahead), across = dot(way, left);
    const share = { ahead: Math.max(0, along) ** 2, back: Math.max(0, -along) ** 2, side: across ** 2 }, like = key => share.ahead * WAYS.ahead[key] + share.back * WAYS.back[key] + share.side * WAYS.side[key], give = smooth(t / WAYS.soon);
    const go = (name, goal) => { const j = joint[name], from = aims[joints.indexOf(j)]; j.goal = slerp(from, goal, give); };
    for (const name of ['loin', 'waist', 'chest']) go(name, times(about(X, like('spine') / 3), about(Z, across * WAYS.away / 3)));
    for (const name of ['neck', 'head']) go(name, times(about(X, like('neck') / 2), about(Z, across * WAYS.away)));
    for (const [i, side] of sides.entries()) {
      const s = side[0], k = sign(side), near = Math.max(0, k * across), much = own(i, .15) * (1 + .2 * near);
      go('thigh_' + s, times(about(Z, k * .12), about(X, -like('hip') * much)));
      go('shin_' + s, about(X, like('knee') * own(2 + i, .12) * (1 + .15 * near)));
      go('foot_' + s, about(X, like('foot')));
    }
    if (t < HANDS.late) return;
    const front = turn(chest.q, [0, 0, 1]), facing = unit([front[0], 0, front[2]]), beside = [facing[2], 0, -facing[0]], reach = smooth((t - HANDS.late) / HANDS.ease);
    for (const side of sides) {
      const { a, b, palm, rolls } = arms[side], s = side[0], k = sign(side), upper = joint['upper_' + s], shoulder = add(chest.p, turn(chest.q, upper.at[0]));
      const at = add(add(shoulder, way, HANDS.lead), beside, k * HANDS.wide), stands = plant[side], goal = stands?.at ?? [at[0], height(at[0], at[2]) + .035, at[2]], off = add(goal, shoulder, -1), line = unit(off);
      let far = HANDS.long * (a + b);
      if (stands) { stands.least = Math.min(stands.least, length(off)); far = Math.min(far, stands.least + HANDS.push * (1 - smooth((t - stands.since) / HANDS.brakes)) - .5 * (a + b) * smooth(-dot(off, way) / HANDS.past)); }
      far = Math.max(far, .3 * (a + b));
      // The elbow points out and back from the chest.
      const out = add(add(turn(chest.q, [k * .6, 0, -.7]), [0, 1, 0], .2), line, -dot(add(turn(chest.q, [k * .6, 0, -.7]), [0, 1, 0], .2), line)), pole = unit(out), u = (far * far + a * a - b * b) / (2 * far), elbow = add(line.map(x => x * u), pole, Math.sqrt(Math.max(0, a * a - u * u))), hand = line.map(x => x * far), fore = unit(add(hand, elbow, -1));
      const y = unit(elbow).map(x => -x), z = unit(add(fore, y, -dot(fore, y))), arm = turned([cross(y, z), y, z]), bent = Math.acos(clamp(dot(fore, unit(elbow)), -1, 1));
      const fingers = unit(add(facing, beside, k * .6)), lies = times(turned(basis(fingers, [0, -1, 0])), inverse(palm)), lower = times(arm, about(X, -bent)), wrist = times(inverse(lower), lies);
      // The forearm turns the hand over, and the wrist does the rest.
      const l = Math.hypot(wrist[1], wrist[3]) || 1, over = angles([0, wrist[1] / l, 0, wrist[3] / l])[1], twist = rolls + clamp(Math.atan2(Math.sin(over - rolls), Math.cos(over - rolls)), -85 * degree, 85 * degree), roll = about(1, twist);
      const goals = [['upper_', times(inverse(chest.q), arm)], ['fore_', times(about(X, -bent), roll)], ['hand_', times(inverse(roll), wrist)]];
      for (const [name, turnTo] of goals) { const j = joint[name + s]; j.goal = slerp(aims[joints.indexOf(j)], turnTo, reach); }
    }
  }
}
const slerp = (a, b, u) => { const d = angles(times(b, inverse(a))), l = length(d); if (l < 1e-9) return b; const s = Math.sin(l * u / 2) / l; return times([d[0] * s, d[1] * s, d[2] * s, Math.cos(l * u / 2)], a); };
// The turn that takes the three axes to these.
const turned = ([x, y, z]) => quat(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(...x), new Vector3(...y), new Vector3(...z))));
// Axes with z along the fingers and y out of the palm.
const basis = (along, normal) => { const z = unit(along), y = unit(add(normal, z, -dot(normal, z))); return [cross(y, z), y, z]; };
// How the palm lies in the axes of the hand: `turns`, how it is turned, `across`, how far the axis about which the wrist flexes is from x, and `rolls`, how far the
// forearm has to turn until the palm lies along the axis of the elbow.
function palmOf(skeleton, rig, side) {
  const { b, q } = rig[side].hand, { palm } = handModel(skeleton, side), [along, normal, radial] = [palm.along, palm.normal, palm.radial].map(v => vec(v.clone().applyQuaternion(q)));
  return { turns: turned(basis(along, normal)), across: Math.atan2(-radial[2], radial[0]), rolls: sign(side) * Math.atan2(-normal[2], Math.abs(normal[0])) };
}
const armOf = (skeleton, rig, side, of) => { const { turns, rolls } = palmOf(skeleton, rig, side); return { a: length(of.get('upper_' + side[0]).end), b: length(of.get('fore_' + side[0]).end), palm: turns, rolls }; };

/** Where the fall is at time t, without a pose: `alarm`, 1 until the body lies, and `lies`, whether it does. */
export function sampleFall(plan, t) {
  return { time: clamp(t, 0, plan.duration), falls: t > plan.from, lies: t >= plan.rest, alarm: t < plan.from ? undefined : 1 - .6 * smooth((t - plan.rest) / 1.5) };
}

/** Poses the skeleton at time t: the walk, the steps that don't save it, the fall, and how it lies from then on. */
export function evaluateFall(skeleton, plan, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  adultParents(skeleton.bones[0], 'Falling');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw new RangeError('Replan for this skeleton scale');
  if (t <= plan.from) return { ...evaluateBalanceRecovery(skeleton, plan.until, t), falls: false, lies: false };
  // Joints that nothing here turns go on from where they were.
  evaluateBalanceRecovery(skeleton, plan.until, plan.from);
  const time = Math.min(t, plan.duration), u = (time - plan.from) * HZ, i = Math.min(plan.frames.length - 2, Math.floor(u)), f = u - i, [a, b] = [plan.frames[i], plan.frames[i + 1]], since = time - plan.from;
  const now = new Map(plan.parts.map(({ name, com }, k) => { const q = new Quaternion(...a[k].slice(3)).slerp(new Quaternion(...b[k].slice(3)), f), p = new Vector3(...a[k]).lerp(new Vector3(...b[k]), f); return [name, { q, at: new Vector3(...com).negate().applyQuaternion(q).add(p) }]; }));
  const pelvis = now.get('pelvis');
  rig.pelvis.b.position.copy(pelvis.at).applyMatrix4(new Matrix4().copy(rig.pelvis.b.parent.matrixWorld).invert());
  for (const part of PARTS) if (!part.side || /thigh|shin|foot/.test(part.name)) setWorld(linkOf(rig, part), now.get(part.name).q);
  const free = 1 - smooth(since / .25), first = smooth(since / .12);
  for (const side of sides) {
    const s = side[0], { arm, forearm, hand, toe } = rig[side], at = name => now.get(`${name}_${s}`);
    toe.b.quaternion.slerp(toeOf(rig[side]), 1 - free);
    const bones = skeleton.bones.filter(b => b.name.endsWith('_' + s) && /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/.test(b.name)), was = bones.map(b => b.quaternion.clone());
    // The collarbone goes with the arm. That moves the shoulder a little, and the elbow gives so that the hand stays where it is.
    carryArm(skeleton, side, arm, at('upper').q);
    const [shoulder, elbow, wrist] = ['upper', 'fore', 'hand'].map(name => at(name).at), from = arm.b.getWorldPosition(new Vector3()), [a, b] = [elbow.distanceTo(shoulder), wrist.distanceTo(elbow)], axis = wrist.clone().sub(from), d = clamp(axis.length(), Math.abs(a - b) + 1e-4, a + b - 1e-4), u = (d * d + a * a - b * b) / (2 * d);
    axis.normalize();
    const bent = elbow.clone().sub(from).projectOnPlane(axis).setLength(Math.sqrt(Math.max(0, a * a - u * u))).addScaledVector(axis, u).add(from), end = from.clone().addScaledVector(axis, d);
    const aim = (link, name, [p, q], [to, on]) => setWorld(link, new Quaternion().setFromUnitVectors(q.clone().sub(p).normalize(), on.clone().sub(to).normalize()).multiply(at(name).q));
    aim(arm, 'upper', [shoulder, elbow], [from, bent]); aim(forearm, 'fore', [elbow, wrist], [bent, end]); setWorld(hand, at('hand').q);
    const down = -handModel(skeleton, side).palm.normal.clone().applyQuaternion(hand.b.getWorldQuaternion(new Quaternion())).y;
    solveFingerGrasp(skeleton, side, 'flat_palm');
    // The hands open on the way down. One that lies with the palm up closes a little again.
    const open = Math.min(1 - free, 1 - smooth((t - plan.rest) / .6) * (1 - smooth((down + .9) / .4)));
    bones.forEach((b, i) => { const much = /^(clavicle|scapula|upperarm|lowerarm|hand)/.test(b.name) ? first : open; if (much < 1) b.quaternion.copy(was[i].clone().slerp(b.quaternion, much)); });
    // The next pose gets back what the walk leaves alone, such as the fingers.
    lend(skeleton, bones, was);
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { ...sampleFall(plan, t), pelvis: pelvis.at };
}
// Toes that lie as the foot does.
const toeOf = ({ foot, toe }) => foot.q.clone().invert().multiply(toe.q);
