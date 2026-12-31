// The body as solid parts with joints, for falls and for getting up: what it is made of, where it touches things, and how a frame of it is drawn.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { fittedPoints } from '../shared/hand-contact.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { clamp, degree, other, sign } from './footstep-plan.mjs';
import { solveFingerGrasp } from './hand-ik.mjs';
import { lend } from './loan.mjs';
import { carryArm, setWorld, sides } from './locomotion-rig.mjs';
import { readPusher } from './push-force.mjs';
import { add, angles, cross, dot, inverse, length, times, turn } from './rigid-bodies.mjs';

export const X = 0, Y = 1, Z = 2, UP = [0, 1, 0];
export const about = (axis, angle) => { const q = [0, 0, 0, Math.cos(angle / 2)]; q[axis] = Math.sin(angle / 2); return q; };
const deg = list => list.map(x => x * degree);
export const unit = v => { const l = length(v) || 1; return v.map(x => x / l); };

// The parts, each with the bone it follows, the part it hangs on, its share of the mass (Winter, table 4.1), where its centre lies on the way to
// the next joint, how thick it is, how far its joint goes about x, y and z round its middle, and the muscles there, all for 70 kg: how strong they are, in
// newton metres, how firm, for each radian, and how much they damp.
export const PARTS = [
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
// From the last joint of a finger to its tip, and half its thickness, in metres.
const TIP = { long: .02, thick: .009 };
// Steps in which the wall of a stair is looked for, and how far, in metres.
const STAIR = { least: .01, most: .25 }, ROUND = Array.from({ length: 16 }, (_, i) => [Math.sin(i * Math.PI / 8), Math.cos(i * Math.PI / 8)]);
// How thick clothes and shoes are over the skin, in metres.
const WORN = { cloth: .008, shoe: .014 };
export const RUB = { shoe: .5, cloth: .45, hand: .5 };

export const vec = v => [v.x, v.y, v.z], quat = q => [q.x, q.y, q.z, q.w];
const frameOf = ({ b, q }) => b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert());
const linkOf = (rig, { name, side }) => side ? rig[side][{ upper: 'arm', fore: 'forearm', hand: 'hand', thigh: 'hip', shin: 'knee', foot: 'foot' }[name.slice(0, -2)]] : { pelvis: rig.pelvis, loin: rig.spine[0], waist: rig.spine[1], chest: rig.spine[2], neck: rig.neck, head: rig.head }[name];

// The body in the pose that `now()` gives it, and with the speed since the one of `early()`, `step` seconds before. `uneven` is for a floor with steps.
export function build(skeleton, rig, { early, now, step, uneven }) {
  const state = pose => { pose(); skeleton.bones[0].updateWorldMatrix(true, true); return new Map(PARTS.map(part => { const link = linkOf(rig, part); return [part.name, { at: vec(link.b.getWorldPosition(new Vector3())), q: quat(frameOf(link)) }]; })); };
  const before = state(early), places = state(now), scale = readPusher(rig.legLength).mass / 70, skin = outline(skeleton, rig, uneven ? SLICES : 1), list = [];
  const open = Object.fromEntries(sides.map(side => ['hand_' + side[0], fingers(skeleton, rig, side, places)]));
  for (const part of PARTS) {
    const { name, next, mass: share, at: along, size, side } = part, { at, q } = places.get(name), own = p => turn(inverse(q), add(p, at, -1)), end = next && own(places.get(next).at);
    // The centre of each part: on the way to the next joint, or in the middle of what it carries.
    const com = along ? end.map(x => along * x) : end ? end.map(x => .5 * x) : name === 'pelvis' ? [0, .02, 0] : name === 'head' ? [0, .07, .02] : name.startsWith('hand') ? [0, -.07, 0] : [0, -.03, .05];
    const m = 70 * scale * share, half = [size[0], along ? length(end) / 2 : size[1], size[2]], inertia = [0, 1, 2].map(i => m / 3.6 * half.reduce((sum, x, k) => k === i ? sum : sum + x * x, 0) + 4e-4);
    const old = before.get(name), p = add(at, turn(q, com)), was = add(old.at, turn(old.q, com));
    const points = (name.startsWith('foot') ? shoe(rig[side]).concat(dressed(skin?.get(name) ?? [], com, WORN.shoe)) : name.startsWith('hand') ? (skin?.get(name) ?? plain(half, com)).concat(open[name]) : dressed(skin?.get(name) ?? plain(half, com), com, name === 'head' ? 0 : WORN.cloth)).map(x => add(x, com, -1));
    list.push({ name, side, com, end, mass: m, inertia, p, q, v: add(p, was, -1).map(x => x / step), w: angles(times(q, inverse(old.q))).map(x => x / step), points, rub: points.map(() => name.startsWith('foot') ? RUB.shoe : name.startsWith('hand') ? RUB.hand : RUB.cloth) });
  }
  const of = new Map(list.map(b => [b.name, b]));
  const joints = PARTS.filter(part => part.on).map(({ name, on, centre, wide, muscle: [strong, firm, damp] }) => {
    const a = of.get(on), b = of.get(name), at = places.get(name).at;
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
export function pairsOf({ of }) {
  const line = (name, thick, from, to) => ({ body: of.get(name), thick, from, to }), limb = (name, s, thick) => { const b = of.get(`${name}_${s}`), start = b.com.map(x => -x); return line(`${name}_${s}`, thick, start, b.end ? add(b.end, b.com, -1) : start.map((x, i) => i === (name === 'foot' ? 2 : 1) ? -1.2 * x : x)); };
  const list = [], pair = (a, b) => list.push({ a: a.body, b: b.body, from: [a.from, b.from], to: [a.to, b.to], radius: a.thick + b.thick });
  const middle = [line('pelvis', THICK.trunk, [-.05, 0, 0], [.05, 0, 0]), line('waist', THICK.trunk, [-.04, 0, 0], [.04, 0, 0]), line('chest', THICK.trunk + .01, [-.05, .02, .01], [.05, .02, .01])], head = line('head', THICK.head, [0, -.02, 0], [0, .03, .01]);
  const [l, r] = ['l', 'r'].map(s => Object.fromEntries(['upper', 'fore', 'hand', 'thigh', 'shin', 'foot'].map(name => [name, limb(name, s, THICK[name])])));
  for (const [a, b] of [['shin', 'shin'], ['foot', 'foot'], ['shin', 'foot'], ['foot', 'shin'], ['thigh', 'shin'], ['shin', 'thigh'], ['fore', 'fore'], ['hand', 'hand'], ['fore', 'hand'], ['hand', 'fore']]) pair(l[a], r[b]);
  for (const s of [l, r]) { for (const a of ['fore', 'hand']) { for (const b of middle) pair(s[a], b); pair(s[a], head); for (const t of [l, r]) for (const b of ['thigh', 'shin']) pair(s[a], t[b]); } pair(s.upper, head); }
  return list;
}

// The floor, walls and stairs for the points of a body that was at `start` before.
export function floorOf(ground, room, [x, , z]) {
  const height = (x, z) => ground ? ground.height(x, z) : 0;
  const start = [x, z];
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
  return { height, floor };
}

export const slerp = (a, b, u) => { const d = angles(times(b, inverse(a))), l = length(d); if (l < 1e-9) return b; const s = Math.sin(l * u / 2) / l; return times([d[0] * s, d[1] * s, d[2] * s, Math.cos(l * u / 2)], a); };
// The turn that takes the three axes to these.
export const turned = ([x, y, z]) => quat(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(...x), new Vector3(...y), new Vector3(...z))));
// Axes with z along the fingers and y out of the palm.
const basis = (along, normal) => { const z = unit(along), y = unit(add(normal, z, -dot(normal, z))); return [cross(y, z), y, z]; };
// How the palm lies in the axes of the hand: `turns`, how it is turned, `across`, how far the axis about which the wrist flexes is from x, and `rolls`, how far the
// forearm has to turn until the palm lies along the axis of the elbow.
function palmOf(skeleton, rig, side) {
  const { b, q } = rig[side].hand, { palm } = handModel(skeleton, side), [along, normal, radial] = [palm.along, palm.normal, palm.radial].map(v => vec(v.clone().applyQuaternion(q)));
  return { turns: turned(basis(along, normal)), across: Math.atan2(-radial[2], radial[0]), rolls: sign(side) * Math.atan2(-normal[2], Math.abs(normal[0])) };
}
export const armOf = (skeleton, rig, side, of) => { const { turns, rolls } = palmOf(skeleton, rig, side); return { a: length(of.get('upper_' + side[0]).end), b: length(of.get('fore_' + side[0]).end), palm: turns, rolls }; };
// The turn of a hand that lies with the palm the way of `normal`, by default on the floor, and points with its fingers along `fingers`.
export const palmDown = ({ palm }, fingers, normal = [0, -1, 0]) => times(turned(basis(unit(fingers), normal)), inverse(palm));
// An arm that takes a hand turned as `lies` `far` along `line` from the shoulder, with the elbow towards `pole`: how the upper arm is turned in the world, how the elbow bends, how the
// forearm rolls and how the wrist is turned to it.
export function reachArm({ a, b, rolls }, line, far, pole, lies) {
  const u = (far * far + a * a - b * b) / (2 * far), elbow = add(line.map(x => x * u), pole, Math.sqrt(Math.max(0, a * a - u * u))), hand = line.map(x => x * far), fore = unit(add(hand, elbow, -1));
  const y = unit(elbow).map(x => -x), z = unit(add(fore, y, -dot(fore, y))), arm = turned([cross(y, z), y, z]), bent = Math.acos(clamp(dot(fore, unit(elbow)), -1, 1)), bend = about(X, -bent), wrist = times(inverse(times(arm, bend)), lies);
  // The forearm turns the hand over, and the wrist does the rest.
  const l = Math.hypot(wrist[1], wrist[3]) || 1, over = angles([0, wrist[1] / l, 0, wrist[3] / l])[1], twist = rolls + clamp(Math.atan2(Math.sin(over - rolls), Math.cos(over - rolls)), -85 * degree, 85 * degree);
  return { arm, bend, twist, wrist };
}
// A leg from the hip over `off` to the ankle, with the knee towards `pole`: how the thigh and the shin are turned.
export function reachLeg({ thigh, shin }, off, pole) {
  const [a, b] = [length(thigh), length(shin)], far = clamp(length(off), Math.abs(a - b) + .01, .999 * (a + b)), line = unit(off), out = unit(add(pole, line, -dot(pole, line))), u = (far * far + a * a - b * b) / (2 * far), knee = add(line.map(x => x * u), out, Math.sqrt(Math.max(0, a * a - u * u)));
  // Both turn about the hinge of the knee, however far it is bent.
  const hinge = cross(out, line), along = (way, end) => { const y = unit(way).map(x => -x); return times(turned([hinge, y, cross(hinge, y)]), inverse(quat(new Quaternion().setFromUnitVectors(new Vector3(0, -1, 0), new Vector3(...unit(end)))))); };
  return { thigh: along(knee, thigh), shin: along(add(line.map(x => x * far), knee, -1), shin) };
}
// Poses the skeleton as the parts are in the frame `u` of `frames`. The arms go over to it by `arms`, the toes by `toes`, both from 0 to 1, and the hands open by `open(down)`, where
// `down` is how far the palm looks down, from -1 to 1. Joints that nothing here turns stay as they are.
export function drawBody(skeleton, rig, { parts, frames }, u, { arms: first, toes, open: opens }) {
  const i = Math.min(frames.length - 2, Math.floor(u)), f = u - i, [a, b] = [frames[i], frames[i + 1]];
  const now = new Map(parts.map(({ name, com }, k) => { const q = new Quaternion(...a[k].slice(3)).slerp(new Quaternion(...b[k].slice(3)), f), p = new Vector3(...a[k]).lerp(new Vector3(...b[k]), f); return [name, { q, at: new Vector3(...com).negate().applyQuaternion(q).add(p) }]; }));
  const pelvis = now.get('pelvis');
  rig.pelvis.b.position.copy(pelvis.at).applyMatrix4(new Matrix4().copy(rig.pelvis.b.parent.matrixWorld).invert());
  for (const part of PARTS) if (!part.side || /thigh|shin|foot/.test(part.name)) setWorld(linkOf(rig, part), now.get(part.name).q);
  for (const side of sides) {
    const s = side[0], { arm, forearm, hand, toe } = rig[side], at = name => now.get(`${name}_${s}`);
    toe.b.quaternion.slerp(toeOf(rig[side]), toes);
    const bones = skeleton.bones.filter(b => b.name.endsWith('_' + s) && /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/.test(b.name)), was = bones.map(b => b.quaternion.clone());
    // The collarbone goes with the arm. That moves the shoulder a little, and the elbow gives so that the hand stays where it is.
    carryArm(skeleton, side, arm, at('upper').q);
    const [shoulder, elbow, wrist] = ['upper', 'fore', 'hand'].map(name => at(name).at), from = arm.b.getWorldPosition(new Vector3()), [a, b] = [elbow.distanceTo(shoulder), wrist.distanceTo(elbow)], axis = wrist.clone().sub(from), d = Math.max(Math.abs(a - b) + 1e-4, nearly(axis.length(), a + b)), u = (d * d + a * a - b * b) / (2 * d);
    axis.normalize();
    // The elbow points where it does in the body, and where the upper arm has its back when the arm is straight.
    const bent = elbow.clone().sub(from).add(new Vector3(0, 0, -.03).applyQuaternion(at('upper').q)).projectOnPlane(axis).setLength(Math.sqrt(Math.max(0, a * a - u * u))).addScaledVector(axis, u).add(from), end = from.clone().addScaledVector(axis, d);
    const aim = (link, name, [p, q], [to, on]) => setWorld(link, new Quaternion().setFromUnitVectors(q.clone().sub(p).normalize(), on.clone().sub(to).normalize()).multiply(at(name).q));
    aim(arm, 'upper', [shoulder, elbow], [from, bent]); aim(forearm, 'fore', [elbow, wrist], [bent, end]); setWorld(hand, at('hand').q);
    const down = -handModel(skeleton, side).palm.normal.clone().applyQuaternion(hand.b.getWorldQuaternion(new Quaternion())).y;
    solveFingerGrasp(skeleton, side, 'flat_palm');
    const open = opens(down, side);
    bones.forEach((b, i) => { const much = /^(clavicle|scapula|upperarm|lowerarm|hand)/.test(b.name) ? first : open; if (much < 1) b.quaternion.copy(was[i].clone().slerp(b.quaternion, much)); });
    // The next pose gets back what the walk leaves alone, such as the fingers.
    lend(skeleton, bones, was);
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return pelvis.at;
}
// An arm gets straight little by little, or its elbow would shoot out as it bends again: close to its whole length it stays up to a few millimetres short.
const nearly = (far, long, soft = .025 * long) => far < long - soft ? far : long - soft * Math.exp((long - soft - far) / soft);
// Toes that lie as the foot does.
const toeOf = ({ foot, toe }) => foot.q.clone().invert().multiply(toe.q);
