// Two people in everyday contact: a friendly hug, a closed dance hold, a hand
// up from a chair. Metres, seconds and degrees, +Y up. Any two adults, dressed.
//
// 1. A script says where the joints of two people of one height are at any
//    moment. 2. interaction-mesh.mjs takes that over to the limbs of the two real
//    ones, so that whoever is taller bends and whoever is shorter reaches up.
// 3. Feet, hips and trunks follow by closed forms over planted feet, the hands
//    by hand-ik.mjs. 4. The plan measures skin and clothes once, in the middle of
//    the contact: how near the trunks may come, where each palm lies flat, how
//    its fingers follow the cloth, and which elbow stays clear. Hands keep that
//    place on the bone below it, so they go along with every breath.
//
// Method: E. S. L. Ho, T. Komura and C.-L. Tai, "Spatial relationship preserving
// character motion adaptation", ACM Transactions on Graphics 29(4), 2010. What
// people do with arms, heads and feet, and all timings, are choices, looked at
// in pictures.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { bodyCapsules } from './body-capsules.mjs';
import { measureLegs } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { buildInteractionMesh, deformInteractionMesh } from './interaction-mesh.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { solveStanding } from './standing.mjs';
import { closeScripts } from './close-scripts.mjs';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { drapes } from '../shared/cloth.mjs';
import { handSkin, relax } from '../shared/hand-contact.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { createSurfaceReader, found, nearest } from '../shared/worn-surface.mjs';

const { clamp } = MathUtils, degree = Math.PI / 180, sides = ['left', 'right'], who = ['a', 'b'];
// Where a hand starts before its fingers follow the cloth. At ease: fingers side
// by side and a little bent, the thumb loosely beside them. Round an arm: bent.
const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, spread });
const SHAPES = {
  ease: { index: finger(10, 14, 7, -1), middle: finger(11, 15, 7, 0), ring: finger(13, 17, 8, 1), pinky: finger(15, 19, 9, 3), thumb: { abduct: -6, flex: 2, roll: 4, mcp: 8, ip: 12 } },
  round: { index: finger(34, 40, 22, -1), middle: finger(37, 42, 23, 0), ring: finger(40, 44, 24, 1), pinky: finger(42, 44, 24, 2), thumb: { abduct: 4, flex: 4, roll: 8, mcp: 10, ip: 16 } },
};
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z), Y = v(0, 1, 0);
const at = bone => v().setFromMatrixPosition(bone.matrixWorld);
const turned = (yaw, lean = 0, twist = 0, side = 0) => new Quaternion().setFromAxisAngle(Y, yaw * degree)
  .multiply(new Quaternion().setFromAxisAngle(v(1, 0, 0), lean * degree)).multiply(new Quaternion().setFromAxisAngle(Y, twist * degree)).multiply(new Quaternion().setFromAxisAngle(v(0, 0, 1), -side * degree));

// Joints of a standing adult as shares of the height: the average figure of the
// library, rounded.
const BODY = { hips: .5275, hip: .06, thigh: .234, shank: .2385, ankle: .055, waist: .092, neck: .3335, head: .4, shoulder: [.097, .289], upper: .158, fore: .15 };
const NAMES = ['pelvis', 'waist', 'neck', 'head', 'shoulder_l', 'shoulder_r', 'elbow_l', 'elbow_r', 'wrist_l', 'wrist_r', 'hip_l', 'hip_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r'];
const BONES = { pelvis: 'pelvis', waist: 'spine_02', neck: 'neck_01', head: 'head', shoulder: 'upperarm', elbow: 'lowerarm', wrist: 'hand', hip: 'thigh', knee: 'calf', ankle: 'foot' };
const LINKS = [['pelvis', 'waist'], ['waist', 'neck'], ['pelvis', 'neck'], ['neck', 'head'], ['hip_l', 'hip_r'],
  ...['l', 'r'].flatMap(s => [['neck', 'shoulder_' + s], ['waist', 'shoulder_' + s], ['pelvis', 'hip_' + s], ['waist', 'hip_' + s], ['shoulder_' + s, 'elbow_' + s], ['elbow_' + s, 'wrist_' + s], ['hip_' + s, 'knee_' + s], ['knee_' + s, 'ankle_' + s]])];
const id = (body, name) => body * NAMES.length + NAMES.indexOf(name);
const boneOf = name => { const [part, side] = name.split('_'); return BONES[part] + (side ? '_' + side : ''); };

// The middle joint of two links between two ends, on the side of `pole`.
function middle(from, to, a, b, pole) {
  const axis = to.clone().sub(from), d = clamp(axis.length(), Math.abs(a - b) + 1e-6, (a + b) * .9995);
  axis.normalize();
  const along = (a * a - b * b + d * d) / (2 * d), out = pole.clone().addScaledVector(axis, -pole.dot(axis)).normalize();
  return { joint: from.clone().addScaledVector(axis, along).addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along))), end: from.clone().addScaledVector(axis, d) };
}

// --- The two of the script ---------------------------------------------------

// Keys { t, own | on: [left, up, forward] } in shares of the height, in the frame
// of the own or of the partner's trunk. A smooth curve through all of them.
function through(keys, t, place) {
  const n = keys.length, last = n - 1;
  if (t <= keys[0].t) return place(keys[0]);
  if (t >= keys[last].t) return place(keys[last]);
  let i = 0;
  while (t > keys[i + 1].t) i++;
  const p = j => place(keys[j]), h = keys[i + 1].t - keys[i].t, u = (t - keys[i].t) / h;
  // It comes to rest at the ends and where it stays for two keys.
  const speed = j => j <= 0 || j >= last || keys[j].rest ? v() : p(j + 1).sub(p(j - 1)).divideScalar(keys[j + 1].t - keys[j - 1].t);
  const uu = u * u, uuu = uu * u;
  return p(i).multiplyScalar(2 * uuu - 3 * uu + 1).addScaledVector(speed(i), h * (uuu - 2 * uu + u)).addScaledVector(p(i + 1), 3 * uu - 2 * uuu).addScaledVector(speed(i + 1), h * (uuu - uu));
}

function reference(script, t, H) {
  const now = who.map(name => script[name].body(t)), trunks = now.map(({ x, z, yaw, lean = 0, twist = 0, side = 0, drop = 0 }) => {
    const pelvis = v(x, BODY.hips - drop, z), turn = turned(yaw, lean, twist, side);
    return { pelvis, turn, on: p => v(...p).applyQuaternion(turn).add(pelvis) };
  });
  const points = now.flatMap((body, i) => {
    const { pelvis, turn, on } = trunks[i], level = turned(body.yaw), out = {};
    Object.assign(out, { pelvis, waist: on([0, BODY.waist, 0]), neck: on([0, BODY.neck, 0]), head: on([0, BODY.head, .015]) });
    for (const side of sides) {
      const s = side[0], sign = s === 'l' ? 1 : -1, arm = script[who[i]].arms[side], foot = body.feet[side];
      out['shoulder_' + s] = on([sign * BODY.shoulder[0], BODY.shoulder[1], 0]);
      const wrist = through(arm.keys, t, key => (key.own ? trunks[i] : trunks[1 - i]).on(key.own ?? key.on));
      const pole = through(arm.keys, t, key => v(...(key.pole ?? [sign * .5, -1, -.2]))).applyQuaternion(turn);
      const bent = middle(out['shoulder_' + s], wrist, BODY.upper, BODY.fore, pole);
      out['elbow_' + s] = bent.joint;
      out['wrist_' + s] = bent.end;
      out['hip_' + s] = v(sign * BODY.hip, 0, 0).applyQuaternion(level).add(pelvis);
      const ankle = v(foot.x, BODY.ankle + (foot.lift ?? 0), foot.z), leg = middle(out['hip_' + s], ankle, BODY.thigh, BODY.shank, v(0, 0, 1).applyQuaternion(level));
      out['knee_' + s] = leg.joint;
      out['ankle_' + s] = ankle;
    }
    return NAMES.map(name => out[name].clone().multiplyScalar(H).toArray());
  });
  return { now, points };
}

// --- The real two ------------------------------------------------------------

function measure(human) {
  human.setPose({ surfaceY: 0 });
  const { bones, skeleton } = human, own = Object.fromEntries(NAMES.map(name => [name, at(bones[boneOf(name)])])), legs = measureLegs(skeleton);
  const hip = own.hip_l.clone().add(own.hip_r).multiplyScalar(.5), up = own.neck.clone().sub(hip);
  return { human, legs, height: own.head.y / (BODY.hips + BODY.head), ankle: own.ankle_l.y, lengths: LINKS.map(([a, b]) => own[a].distanceTo(own[b])),
    hip: hip.clone().sub(own.pelvis), rest: Math.atan2(up.z, up.y) / degree, trunk: up.length(), wide: own.shoulder_l.distanceTo(own.shoulder_r) / 2,
    feet: Object.fromEntries(sides.map(side => [side, own['ankle_' + side[0]].clone().sub(hip).setY(0)])),
    // The shoulders as the chest carries them, whatever the arms do.
    shoulder: Object.fromEntries(sides.map(side => [side, own['shoulder_' + side[0]].clone().applyMatrix4(bones.spine_03.matrixWorld.clone().invert())])),
    reader: createSurfaceReader(human), envelope: createBodyEnvelope(skeleton) };
}

// One moment in the numbers a pose needs, eighteen to a body: hip centre, lean,
// side and drop, both ankles, and wrists and elbows from the hip centre.
const WIDTH = 23;
function carry(script, people, t, H) {
  const { now, points } = reference(script, t, H), mesh = buildInteractionMesh(points);
  const lengths = people.flatMap(({ lengths }, i) => LINKS.map(([a, b], k) => ({ a: id(i, a), b: id(i, b), length: lengths[k] })));
  const pins = [0, 1].flatMap(i => ['ankle_l', 'ankle_r'].map(name => {
    const [x, y, z] = points[id(i, name)];
    return { point: id(i, name), target: [x, y - BODY.ankle * H + people[i].ankle, z], weight: 200 };
  }));
  // Trunks keep the room that they have in the script.
  const apart = script.room ? [{ a: [id(0, 'waist'), id(0, 'neck')], b: [id(1, 'waist'), id(1, 'neck')], distance: script.room * H }] : [];
  const { points: moved } = deformInteractionMesh(mesh, { lengths, pins, apart }), row = [];
  people.forEach((person, i) => {
    const p = name => v(...moved[id(i, name)]), { yaw } = now[i], hip = p('hip_l').add(p('hip_r')).multiplyScalar(.5), back = turned(-yaw);
    const up = p('neck').sub(hip).applyQuaternion(back), reach = person.legs.length + person.ankle - .004;
    // People rather bow than go down on their knees for each other.
    const low = now[i].drop * H, bow = Math.max(0, .7 * (reach - hip.y - low));
    row.push(hip.x, hip.z, Math.atan2(up.z, up.y) / degree - person.rest + Math.min(10, 70 * bow), Math.atan2(up.x, Math.hypot(up.y, up.z)) / degree, Math.max(.004, reach - hip.y - bow));
    for (const s of ['l', 'r']) { const [x, , z] = moved[id(i, 'ankle_' + s)]; row.push(x, z, (now[i].feet[s === 'l' ? 'left' : 'right'].lift ?? 0) * H); }
    for (const name of ['wrist_l', 'wrist_r', 'elbow_l', 'elbow_r']) row.push(...p(name).sub(hip).toArray());
  });
  return row;
}

// A smooth curve through rows at even times.
function sample({ rows, step }, t) {
  const last = rows.length - 1, x = clamp(t / step, 0, last), i = Math.min(last - 1, Math.floor(x)), f = x - i;
  const w = [f * (f * (2 - f) - 1) / 2, (f * f * (3 * f - 5) + 2) / 2, f * (f * (4 - 3 * f) + 1) / 2, f * f * (f - 1) / 2];
  return rows[0].map((_, k) => w.reduce((sum, share, j) => sum + share * rows[clamp(i - 1 + j, 0, last)][k], 0));
}

function read(plan, t) {
  const row = sample(plan.track, t), turn = new Quaternion().setFromAxisAngle(Y, plan.at.yaw * degree), out = p => p.applyQuaternion(turn);
  return who.map((name, i) => {
    const r = row.slice(i * WIDTH, (i + 1) * WIDTH), body = plan.script[name].body(t), shift = plan.shift[i], place = (x, z) => out(v(x + shift.x, 0, z + shift.z)).add(v(plan.at.x, 0, plan.at.z));
    const [x, z, lean, side, drop] = r, hip = place(x, z);
    return { hip, lean, side, drop, body, yaw: body.yaw + plan.at.yaw,
      feet: { left: { p: place(r[5], r[6]), lift: r[7] }, right: { p: place(r[8], r[9]), lift: r[10] } },
      wrist: { left: out(v(...r.slice(11, 14))), right: out(v(...r.slice(14, 17))) }, elbow: { left: out(v(...r.slice(17, 20))), right: out(v(...r.slice(20, 23))) } };
  });
}

// The body without its arms.
function stand(person, now, t) {
  if (now.body.instead) return now.body.instead(person, now, t);
  const { human, legs, feet: rest } = person, { hip, lean, side, drop, body, yaw, feet } = now, back = turned(-yaw);
  const pelvis = { lean: (body.hinge ?? .45) * lean, side: .35 * side };
  const placed = Object.fromEntries(sides.map(name => {
    const p = feet[name].p.clone().sub(hip).applyQuaternion(back).sub(rest[name]), { turn = 0 } = body.feet[name];
    return [name, { x: p.x, z: p.z, y: feet[name].lift, turn: turn }];
  }));
  const { joints } = solveStanding(legs, { pelvis, ease: drop, feet: placed });
  const { head = {}, morphs = {} } = body;
  human.setPose({ surfaceY: 0, root: { x: hip.x, z: hip.z, yaw: yaw * degree }, joints: { ...joints, pelvis,
    spine: { lean, side, twist: body.twist ?? 0 }, head: { pitch: -.75 * lean + (head.pitch ?? 0), yaw: head.yaw ?? 0, tilt: -.6 * side + (head.tilt ?? 0) } }, morphs });
}

const armBones = (human, side) => human.skeleton.bones.filter(({ name }) => new RegExp('^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_.*' + side[0] + '$').test(name));

// The hand of one arm from where it hangs over the path to its place.
function reach(plan, i, side, t, now, { pole: tried } = {}) {
  const { human } = plan.people[i], { skeleton, bones } = human, s = side[0], arm = plan.script[who[i]].arms[side], raise = arm.raise(t);
  if (raise <= 0) return;
  const list = armBones(human, side), hung = list.map(b => b.quaternion.clone()), anchor = plan.anchors[i]?.[side], lie = anchor || arm.held ? arm.lie(t) : 0;
  const base = now[i].hip.clone().setY(at(bones.thigh_l).add(at(bones.thigh_r)).multiplyScalar(.5).y), chest = turned(now[i].yaw, now[i].lean, 0, now[i].side);
  const position = base.clone().add(now[i].wrist[side]), pole = base.clone().add(now[i].elbow[side]);
  // The open hand on its way goes on from the forearm, neither bent nor turned.
  const solve = quaternion => solveHandChain(skeleton, side, { position, quaternion, elbowPole: pole, elbowFixed: true }, { spine: false });
  let answer = solve(), turn = answer.quaternion;
  if (lie > 0) {
    const held = arm.held ? arm.held(plan, i, side, t) : place(plan, i, side, t);
    position.lerp(held.position, lie);
    turn = turn.slerp(held.turn, lie);
    if (held.pole) pole.lerp(held.pole, lie);
    else pole.addScaledVector((tried ?? anchor.pole).clone().applyQuaternion(chest), lie);
    answer = solve(turn);
  }
  const model = handModel(skeleton, side), values = anchor?.values ?? arm.values ?? plan.values[i][side];
  // On its way a hand hangs as loose as it did beside the body.
  if (model.complete && values && lie > 0) {
    const from = model.hinges.map(h => hung[list.indexOf(h.bone)]);
    model.apply(values);
    model.hinges.forEach((h, k) => from[k] && h.bone.quaternion.copy(from[k].clone().slerp(h.bone.quaternion, lie)));
  }
  if (raise < 1) list.forEach((b, k) => { if (!/^(thumb|index|middle|ring|pinky)/.test(b.name)) b.quaternion.copy(hung[k].clone().slerp(b.quaternion, raise)); });
  bones['clavicle_' + s].updateWorldMatrix(true, true);
  return answer;
}

// The turn of a hand bone with its fingers along `dir` and its palm facing `palm`.
function handTurn({ human }, side, dir, palm) {
  const { along, normal } = handModel(human.skeleton, side).palm, basis = (a, n) => new Matrix4().makeBasis(v().crossVectors(a, n), a, n);
  return new Quaternion().setFromRotationMatrix(basis(dir, palm).multiply(basis(along, normal).transpose()));
}

// Where a hand lies now: on the bone of the partner that it was measured on.
function place(plan, i, side, t) {
  const { bone, matrix, normal } = plan.anchors[i][side], other = plan.people[1 - i].human, m = other.bones[bone].matrixWorld.clone().multiply(matrix), position = v(), turn = new Quaternion();
  m.decompose(position, turn, v());
  const lift = plan.script[who[i]].arms[side].pat?.(t) ?? 0;
  if (lift) position.addScaledVector(normal.clone().transformDirection(other.bones[bone].matrixWorld), lift);
  return { position, turn };
}

// --- Fitting to skin and clothes ---------------------------------------------

const armNames = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/, headNames = /^(neck|head|jaw|eye|tongue)/;
const named = (human, ...tests) => new Set(human.skeleton.bones.map(b => b.name).filter(name => tests.some(test => test.test(name))));

// How deep the spots of one trunk are in the other one after a move by `d`. Who
// was too far off to touch stays out of it until it has come that much closer.
function depth(parts, spots, d) {
  let gap = .012;
  const p = v();
  for (const spot of spots) {
    p.copy(spot.at).add(d);
    if (spot.seen && p.distanceTo(spot.seen) < spot.free) continue;
    let free = .025;
    for (const part of parts) {
      if (nearest(part, p.x, p.y, p.z, .025) && found.gap < gap) gap = found.gap;
      free = Math.min(free, found.far);
    }
    spot.seen = p.clone();
    spot.free = free - .012;
  }
  return -gap;
}

// Move both along the line between them until their trunks touch by `press`.
function bringTogether(plan, t, press) {
  const [a, b] = plan.people, inA = a.reader.space('pelvis'), centre = p => at(p.human.bones.spine_03).applyMatrix4(p.reader.space('pelvis'));
  const partsA = a.reader.around('pelvis', centre(a), .42, named(a.human, armNames, headNames)).filter(p => p.kind !== 'hair');
  const partsB = b.reader.around('pelvis', centre(b), .42, named(b.human, armNames, headNames)).filter(p => p.kind !== 'hair');
  const turn = new Quaternion().setFromAxisAngle(Y, plan.at.yaw * degree), line = v(0, 0, 1).applyQuaternion(turn), toA = b.human.bones.pelvis.matrixWorld.clone().premultiply(inA);
  const spots = [], towards = line.clone().transformDirection(inA), scale = a.human.root.scale.x;
  for (const { vertices, points } of partsB) for (let k = 0; k < vertices.length; k += 5) spots.push(v().fromArray(points, 3 * vertices[k]).applyMatrix4(toA));
  const c = centre(b).applyMatrix4(toA), near = spots.filter(p => p.clone().sub(c).dot(towards) < .02).map(at => ({ at }));
  const deep = s => depth(partsA, near, towards.clone().multiplyScalar(s / scale)) * scale;
  // From well apart to the first touch.
  let far = .1;
  while (far < .4 && deep(far) >= press) far += .1;
  while (far > -.3 && deep(far) < press) far -= .01;
  let lo = far, hi = far + .01;
  for (let k = 0; k < 7; k++) { const mid = (lo + hi) / 2; if (deep(mid) < press) hi = mid; else lo = mid; }
  return hi;
}

// Lay a palm on the partner. The spot is a ray from inside the partner's trunk.
function lay(plan, i, side, { bone, from, out, fingers, skip = [armNames, headNames], press = .003, wide = .19, fixed, shape = 'ease', draft }) {
  const me = plan.people[i], other = plan.people[1 - i], { skeleton } = me.human, model = handModel(skeleton, side), parts = other.reader.around(bone, from.clone().applyMatrix4(other.reader.space(bone)), wide, named(other.human, ...skip)).filter(p => p.kind !== 'hair');
  const into = other.reader.space(bone), back = into.clone().invert(), scale = v().setFromMatrixScale(back).x;
  // Nearest cloth or skin to a point of the world: how far off, where and which way out.
  const surface = (p, limit = .09) => {
    const q = p.clone().applyMatrix4(into);
    let best = null;
    for (const part of parts) if (nearest(part, q.x, q.y, q.z, limit) && (!best || found.gap < best.gap)) best = { gap: found.gap, point: v(found.x, found.y, found.z), normal: v(found.nx, found.ny, found.nz) };
    return best && { gap: best.gap * scale, point: best.point.applyMatrix4(back), normal: best.normal.transformDirection(back) };
  };
  // The same for one of many points that hardly move from one round to the next:
  // within 4 mm of where it was asked, its surface counts as flat.
  const known = new Map(), nearby = (k, p, limit) => {
    const last = known.get(k), moved = last ? p.distanceTo(last.p) : Infinity;
    if (last?.hit && moved < .004) return { gap: last.hit.gap + p.clone().sub(last.p).dot(last.hit.normal), normal: last.hit.normal.clone() };
    if (last && !last.hit && moved < last.limit - .008) return null;
    const hit = surface(p, limit);
    known.set(k, { p: p.clone(), hit, limit });
    return hit && { gap: hit.gap, normal: hit.normal.clone() };
  };
  // From outside inwards until the cloth is there.
  let spot = fixed && { point: from.clone(), normal: out.clone() };
  for (let far = .3; far > 0 && !spot; far -= .01) { const hit = surface(from.clone().addScaledVector(out, far), .025); if (hit) spot = hit; }
  if (!spot) return null;
  const dir = fingers.clone(), normal = spot.normal.clone(), across = v();
  for (let k = fixed ? 2 : 0; k < 2; k++) {
    dir.addScaledVector(normal, -dir.dot(normal)).normalize();
    across.crossVectors(normal, dir);
    const around = [[.05, 0], [-.05, 0], [0, .035], [0, -.035], [0, 0]].map(([u, w]) => surface(spot.point.clone().addScaledVector(dir, u).addScaledVector(across, w).addScaledVector(normal, .02), .06)).filter(Boolean);
    normal.set(0, 0, 0);
    around.forEach(hit => normal.add(hit.normal));
    normal.normalize();
  }
  dir.addScaledVector(normal, -dir.dot(normal)).normalize();
  const turn = handTurn(me, side, dir, normal.clone().negate()), size = v().setFromMatrixScale(me.human.bones['hand_' + side[0]].matrixWorld).x;
  const skin = handSkin(skeleton, side), long = model.bind.middle_01.p.length() * size;
  // The flat hand itself: skin of the palm in the frame of the hand bone.
  const own = me.reader.around('hand_' + side[0], v(), .14, named(me.human, /^(thumb|index|middle|ring|pinky)_/)).filter(p => p.kind === 'skin'), pads = [];
  for (const { vertices, points } of own) for (const k of vertices.filter((_, n) => n % 2)) {
    const p = v().fromArray(points, 3 * k), far = p.dot(model.palm.along) * size;
    if (p.dot(model.palm.normal) > 0 && far > .015 && far < long + .01) pads.push(p.multiplyScalar(size).applyQuaternion(turn));
  }
  const wrist = fixed ? fixed.position.clone() : spot.point.clone().addScaledVector(dir, -.75 * long).addScaledVector(normal, .06);
  if (fixed && Math.min(...pads.map(p => surface(p.clone().add(wrist), .02)?.gap ?? .02)) > .002) return null;
  for (let k = fixed ? 4 : 0; k < 4; k++) {
    let gap = k ? .03 : .07;
    for (const [n, p] of pads.entries()) { const hit = nearby('palm' + n, p.clone().add(wrist), Math.max(.012, gap)); if (hit) gap = Math.min(gap, hit.gap); }
    wrist.addScaledVector(normal, -gap - press);
  }
  let values = null;
  if (skin && model.complete && !draft) {
    const flat = anglesOf(model, SHAPES[shape]), inverse = turn.clone().invert(), p = v();
    values = Float64Array.from(flat);
    relax(skin, values, flat, [], { steps: 40, stride: .08, loose: .8, object: { held: [0, 1, 2, 3, 4], distance: (P, k) => {
      p.set(P[k], P[k + 1], P[k + 2]).multiplyScalar(size).applyQuaternion(turn).add(wrist);
      const hit = nearby(k, p, .022);
      return hit ? { gap: hit.gap / size, normal: hit.normal.applyQuaternion(inverse).toArray() } : { gap: .022 / size, normal: normal.clone().applyQuaternion(inverse).toArray() };
    } } });
    values = [...values];
  }
  return { bone, matrix: new Matrix4().compose(wrist, turn, v(1, 1, 1)).premultiply(into), normal: normal.clone().transformDirection(into), values, pole: v() };
}

// Swing the elbow round the line from shoulder to wrist until the arm is clear
// of the partner, as near as possible to where the mesh has it.
function clearElbow(plan, i, side, t, now, hung) {
  const me = plan.people[i], other = plan.people[1 - i], { bones } = me.human, s = side[0], list = armBones(me.human, side);
  const outline = other.envelope.read(), own = me.envelope.read([], 1, { legs: false }), { radii } = me.envelope, n = v(), chest = turned(now[i].yaw, now[i].lean, 0, now[i].side).invert();
  const arms = bodyCapsules(other.human).filter(c => ['upper_arm', 'forearm', 'head', 'neck'].includes(c.part)).map(c => ({ a: v(...c.a), end: v(...c.b), radius: c.radius + (c.part === 'head' ? 0 : .006) }));
  outline.solids = arms;
  const base = now[i].hip.clone().setY(at(bones.thigh_l).add(at(bones.thigh_r)).multiplyScalar(.5).y), from = base.add(now[i].elbow[side]);
  const goal = place(plan, i, side, t).position, start = at(bones['upperarm_' + s]), axis = goal.clone().sub(start).normalize(), foot = start.clone().addScaledVector(axis, from.clone().sub(start).dot(axis));
  // An arm over a shoulder rests on it and does not stand up beside the ear.
  const { over } = plan.script[who[i]].arms[side].on, ceiling = over === undefined ? Infinity : at(other.human.bones['upperarm_' + (s === 'l' ? 'r' : 'l')]).y + over;
  let best = null;
  for (let k = -9; k <= 9; k++) {
    const angle = 10 * k * degree, pole = from.clone().sub(foot).applyAxisAngle(axis, angle).multiplyScalar(1.5).add(foot).sub(from).applyQuaternion(chest);
    list.forEach((b, j) => b.quaternion.copy(hung[j]));
    bones['clavicle_' + s].updateWorldMatrix(true, true);
    const { pronation, wristFlex, wristDeviation, positionError, orientationError } = reach(plan, i, side, t, now, { pole });
    const [shoulder, elbow, wrist] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => at(bones[name + s]));
    let cost = .0002 * k * k + .02 * Math.max(0, Math.abs(pronation) - 1.2) + .15 * Math.max(0, Math.hypot(wristFlex, wristDeviation) - .35) + positionError + .3 * orientationError + .8 * Math.max(0, elbow.y - shoulder.y - .1) + 1.5 * Math.max(0, elbow.y - ceiling), deep = 0;
    for (const [a, b, r, list] of [[shoulder, elbow, radii[s].upper, [.45, .6, .8, 1]], [elbow, wrist, radii[s].lower, [.15, .3, .45, .6, .75, .9]]]) for (const u of list) {
      const p = a.clone().lerp(b, u), wide = r[Math.min(4, Math.floor(5 * u))], into = wide - other.envelope.distance(outline, p, n);
      if (into > 0) { cost += 2 * into; deep = Math.max(deep, into); }
      const self = u > .5 || r === radii[s].lower ? wide - me.envelope.distance(own, p, n) : 0;
      if (self > 0) cost += self;
    }
    if (!best || cost < best.cost) best = { cost, pole, deep, along: wrist.clone().sub(elbow).normalize() };
  }
  // The next arm finds this one where it will be.
  list.forEach((b, j) => b.quaternion.copy(hung[j]));
  bones['clavicle_' + s].updateWorldMatrix(true, true);
  reach(plan, i, side, t, now, { pole: best.pole });
  return best;
}

/**
 * Plan a contact of two assembled adults.
 * kind: 'embrace', 'dance_hold' or 'assisted_rise'
 * at: { x, z, yaw }, the middle between them, and where `a` faces, in degrees to the left
 * duration: seconds. seed: which small differences of timing the two have.
 * press: metres that chests give in a hug.
 */
export function planClosePose(a, b, options = {}) {
  const names = ['kind', 'at', 'duration', 'seed', 'press', 'seatHeight'];
  checkObjectOptions(options, names);
  for (const human of [a, b]) if (!human?.setPose || !human.skeleton) throw new TypeError('Expected two people of assembleHuman');
  if (a === b) throw new TypeError('Expected two different people');
  const { kind = 'embrace', at: spot = {}, seed = 0, press = .006, seatHeight } = options;
  if (!Object.hasOwn(closeScripts, kind)) throw new RangeError(`Unknown kind ${kind}. Expected ${Object.keys(closeScripts).join(', ')}`);
  checkObjectOptions(spot, ['x', 'z', 'yaw']);
  const { x = 0, z = 0, yaw = 0 } = spot, duration = options.duration ?? closeScripts[kind].duration;
  for (const [name, value] of Object.entries({ x, z, yaw, seed })) if (!Number.isFinite(value)) throw new TypeError(`Expected ${name} as a finite number`);
  const { least, most } = closeScripts[kind];
  if (!(duration >= least && duration <= most)) throw new RangeError(`Expected a duration from ${least} to ${most} seconds for ${kind}`);
  if (!(press >= 0 && press <= .02)) throw new RangeError('Expected press from 0 to .02 metres');
  const people = [a, b].map(measure), H = (people[0].height + people[1].height) / 2;
  const script = closeScripts[kind].write({ duration, seed, heights: people.map(p => p.height / H), H, people, seatHeight });
  const count = Math.ceil(duration / .1), track = { step: duration / count, rows: Array.from({ length: count + 1 }, (_, k) => carry(script, people, duration * k / count, H)) };
  const plan = { kind, duration, at: { x, z, yaw }, people, script, track, shift: [v(), v()], anchors: [{}, {}], values: [{}, {}], height: H };
  const t = script.contact, bodies = () => { const now = read(plan, t); people.forEach((person, i) => stand(person, now[i], t)); return now; };
  script.prepare?.(plan, handTurn);
  let now = bodies();
  if (script.touching || script.near !== undefined) {
    // Dancers only make room where they would touch.
    const free = bringTogether(plan, t, script.touching ? press : -script.near), closer = (script.touching ? free : Math.max(0, free)) / 2;
    plan.shift = [v(0, 0, -closer), v(0, 0, closer)];
    now = bodies();
  }

  // Each hand on its place, then each elbow.
  const settle = (i, side, { out = 1, spot, along, draft } = {}) => {
    const { on } = script[who[i]].arms[side];
    if (!on) return;
    if (on.world) {
      reach(plan, 1 - i, on.arm, t, now);
      people[1 - i].human.root.updateMatrixWorld(true);
      plan.anchors[i][side] = lay(plan, i, side, on.world(plan, i));
      return;
    }
    const other = people[1 - i], { bones } = other.human, turn = turned(now[1 - i].yaw, now[1 - i].lean, 0, now[1 - i].side), hip = at(bones.thigh_l).add(at(bones.thigh_r)).multiplyScalar(.5);
    const [left, up, front] = spot ?? on.from, from = v(out * left * other.wide, up * other.trunk, front * other.trunk).applyQuaternion(turn).add(hip);
    plan.anchors[i][side] = lay(plan, i, side, { bone: on.bone, from, out: v(...on.out).normalize().applyQuaternion(turn), fingers: along ?? v(...on.fingers).normalize().applyQuaternion(turn), press: on.press, draft });
  };
  who.forEach((_, i) => sides.forEach(side => settle(i, side)));
  now = bodies();
  const hung = people.map(({ human }) => Object.fromEntries(sides.map(side => [side, armBones(human, side).map(b => b.quaternion.clone())])));
  // How far a wrist is from the turn it was asked for, and how much it bends.
  script.settle?.(plan, (i, side) => {
    armBones(people[i].human, side).forEach((b, k) => b.quaternion.copy(hung[i][side][k]));
    people[i].human.bones['clavicle_' + side[0]].updateWorldMatrix(true, true);
    const { orientationError, positionError, wristFlex, wristDeviation, pronation } = reach(plan, i, side, t, now);
    return orientationError + 10 * positionError + .1 * (wristFlex ** 2 + 2 * wristDeviation ** 2) + .04 * pronation ** 2;
  });
  now = bodies();
  (script.order ?? [0, 1]).forEach(i => sides.forEach(side => reach(plan, i, side, t, now)));
  for (let pass = 0; pass < 2; pass++) who.forEach((_, i) => sides.forEach(side => {
    if (!plan.anchors[i][side]) return;
    const { spots } = script[who[i]].arms[side].on;
    // A hand lies where its arm ends by itself: each spot is tried with the
    // fingers going on from the forearm, and the easiest arm is kept.
    if (spots) {
      let kept = null;
      for (const spot of spots) {
        let along;
        for (let round = 0; round < 2; round++) {
          settle(i, side, { spot, along, draft: true });
          if (!plan.anchors[i][side]) break;
          const tried = clearElbow(plan, i, side, t, now, hung[i][side]);
          if (!kept || tried.cost < kept.cost) kept = { cost: tried.cost, spot, along };
          along = tried.along;
        }
      }
      if (kept) settle(i, side, kept);
    }
    let best = clearElbow(plan, i, side, t, now, hung[i][side]);
    // Round somebody stout an arm ends nearer to the flank it comes from.
    const { slide } = script[who[i]].arms[side].on;
    for (let k = 1; pass && slide && best.deep > .018 && k < 4; k++) {
      const before = plan.anchors[i][side];
      settle(i, side, { out: slide ** k });
      const next = plan.anchors[i][side] && clearElbow(plan, i, side, t, now, hung[i][side]);
      if (!next || next.cost > best.cost) { plan.anchors[i][side] = before; break; }
      best = next;
    }
    plan.anchors[i][side].pole = best.pole;
    plan.anchors[i][side].deep = best.deep;
  }));
  // Hands that hang over a forearm tip until the palm or a finger rests on it.
  who.forEach((_, i) => sides.forEach(side => {
    const arm = script[who[i]].arms[side];
    if (!arm.drape) return;
    const across = side === 'left' ? 'r' : 'l', { bones } = people[1 - i].human, middle = at(bones['lowerarm_' + across]).lerp(at(bones['hand_' + across]), .6);
    plan.tips ??= {};
    let rests = false;
    for (let tip = -48; tip <= 44; tip += 4) {
      plan.tips[side] = tip * degree;
      const { position, turn } = arm.held(plan, i, side, t), { palm } = handModel(people[i].human.skeleton, side), out = palm.normal.clone().negate().applyQuaternion(turn);
      const found = lay(plan, i, side, { bone: 'lowerarm_' + across, from: middle, out, fingers: palm.along.clone().applyQuaternion(turn), skip: [/^(hand|thumb|index|middle|ring|pinky)_/, headNames], fixed: { position }, wide: .22, shape: 'round' });
      if (!found) continue;
      plan.values[i][side] = found.values;
      rests = true;
      break;
    }
    if (!rests) plan.tips[side] = 0;
  }));

  return plan;
}

/** Pose both people of a plan at `t` seconds, in any order. Outside the plan its ends stay. */
export function evaluateClosePose(plan, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  if (!plan?.track) throw new TypeError('Expected a plan of planClosePose');
  const time = clamp(t, 0, plan.duration), now = read(plan, time), hands = [{}, {}];
  plan.people.forEach((person, i) => stand(person, now[i], time));
  (plan.script.order ?? [0, 1]).forEach(i => {
    const person = plan.people[i];
    for (const side of sides) hands[i][side] = reach(plan, i, side, time, now);
    drapes.get(person.human.skeleton)?.sleeves();
    person.human.root.updateMatrixWorld(true);
  });
  return { time, touching: plan.script.contactAt(time), a: { trunkLean: now[0].lean, hands: hands[0] }, b: { trunkLean: now[1].lean, hands: hands[1] } };
}
