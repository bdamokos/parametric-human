// Over-ear headphones in both hands: off the ears and round the neck, off into
// the hands, on again, or shifted where they sit. Each hand spans the rim of its cup,
// thumb on one side and three fingers across. The band gives while they move.
import { Quaternion } from 'three';
import { anglesOf } from '../shared/hand-model.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { handSkin, patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';
import { found, nearest, surfaceOf } from '../shared/worn-surface.mjs';
import { DEG, ease, vec } from './habit-body.mjs';
import { basis, reachFor } from './habit-carry.mjs';
import { inPieces } from './handling-pieces.mjs';
import { about, keyed, parts as split, planHandling, rigid, seek } from './handling.mjs';
import { settle } from './touch-settle.mjs';

const signs = { l: 1, r: -1 }, both = ['l', 'r'], ahead = vec(0, 0, 1);
const halves = (P, order) => {
  const out = { main: [], l: [], r: [] };
  for (let k = 0; k < order.length; k += 3) { const face = [order[k], order[k + 1], order[k + 2]]; out[face.reduce((x, i) => x + P[i].x, 0) > 0 ? 'l' : 'r'].push(...face); }
  return out;
};
// The headphones that a figure wears. Angles tell how far each half is spread.
export function bandedHeadphones(human) {
  const meshes = human.socket('head').children.filter(mesh => mesh.isMesh && /^Accessory_headphones_/.test(mesh.material.name));
  human.root.traverse(o => { if (o.isMesh && o.parent === human.socket('head') && /^Accessory_headphones_/.test(o.material.name) && !meshes.includes(o)) meshes.push(o); });
  if (!meshes.length) throw new RangeError('The figure wears no headphones');
  return inPieces(human, meshes, 'head', halves, ({ points }) => {
    const all = [...points.l, ...points.r], top = Math.max(...all.map(p => p.y)), crown = all.filter(p => p.y > top - .004), hinge = vec(0, top, crown.reduce((sum, p) => sum + p.z, 0) / crown.length);
    return (s, angles) => about(hinge, ahead, signs[s] * angles.spread);
  });
}

// The cup of one side: its middle, its outer face and its rim.
function cupOf(things, side) {
  const s = signs[side], points = things.points[side], low = Math.min(...points.map(p => p.y)), own = points.filter(p => p.y < low + .09), out = Math.max(...own.map(p => s * p.x));
  const [back, front] = [Math.min, Math.max].map(f => f(...own.map(p => p.z))), centre = vec(s * (out - .015), low + .047, (back + front) / 2), band = own.filter(p => s * p.x > out - .024 && s * p.x < out - .006);
  const rim = angle => { const d = vec(0, Math.sin(angle * DEG), Math.cos(angle * DEG)), aside = vec(0, -d.z, d.y); let far = 0; for (const p of band) { const q = p.clone().sub(centre); if (Math.abs(q.dot(aside)) < .007) far = Math.max(far, q.dot(d)); } return { point: centre.clone().addScaledVector(d, far), normal: d }; };
  const near = new Set(points.flatMap((p, i) => p.y < low + .115 ? [i] : [])), faces = things.faces[side], list = [];
  for (let k = 0; k < faces.length; k += 3) if (near.has(faces[k]) && near.has(faces[k + 1]) && near.has(faces[k + 2])) list.push(faces[k], faces[k + 1], faces[k + 2]);
  return { s, centre, out, rim, surface: Object.assign([surfaceOf(Float64Array.from(points.flatMap(p => p.toArray())), list)], { closed: true }) };
}

const spanned = { index: { mcp: 24, pip: 38, dip: 18, spread: 6 }, middle: { mcp: 24, pip: 40, dip: 18, spread: 0 }, ring: { mcp: 26, pip: 42, dip: 18, spread: -6 }, pinky: { mcp: 32, pip: 48, dip: 20, spread: -12 }, thumb: { abduct: 34, flex: -4, roll: 40, mcp: 6, ip: 14 } };
// A hand over the cup with its fingers towards `angle` on the rim, from ahead over the top,
// and the wrist `lean` degrees out from it. `lay` closes the fingers on the rim.
function cupHold(human, side, cup, angle, lean) {
  const { s, centre, rim, surface } = cup, skin = handSkin(human.skeleton, side === 'l' ? 'left' : 'right'), { model } = skin, wish = anglesOf(model, spanned, anglesOf(model, HANDSHAPES.relaxed.angles));
  poseSkin(skin, wish);
  const pad = name => patchPoint(skin, patch(skin, name), vec()), middle = pad('thumb.pad').lerp(pad('middle.pad'), .5), line = pad('middle.pad').sub(pad('thumb.pad'));
  // The line from thumb to middle finger lies across the cup, the palm faces it.
  const own = basis(model.palm.normal.clone().addScaledVector(line, -model.palm.normal.dot(line) / line.lengthSq()), line).invert(), d = vec(0, Math.sin(angle * DEG), Math.cos(angle * DEG));
  const into = vec(-s, 0, 0), q = basis(into.clone().multiplyScalar(Math.cos(lean * DEG)).addScaledVector(d, -Math.sin(lean * DEG)), d.clone().multiplyScalar(Math.cos(lean * DEG)).addScaledVector(into, Math.sin(lean * DEG))).multiply(own), start = { values: wish, q, p: centre.clone().sub(middle.applyQuaternion(q)).add(vec(s * .012, 0, 0)) };
  const lay = () => {
  const goals = [['thumb.pad', 176], ['index.pad', 24], ['middle.pad', 0], ['ring.pad', -24]].map(([name, by]) => ({ patch: name, gap: -.0005, slide: .35, face: .6, ...rim(angle + by) }));
  let state = start;
  for (const steps of [14, 20]) state = settle(skin, surface, state, start, goals, { steps, loose: 2.5, wrist: { shift: .04, turn: 25 }, allow: () => .001 });
  poseSkin(skin, state.values);
  const off = goals.map(({ patch: name, point, normal }) => patchPoint(skin, patch(skin, name), vec()).applyQuaternion(state.q).add(state.p).sub(point).dot(normal));
  return { hand: rigid(state.p, state.q), digits: Array.from(state.values), off, depth: state.depth };
  };
  return { hand: rigid(start.p, start.q), angle, lean, lay };
}

export function planHeadphones(scene, { from, to, start, reach = .8, leave = .8 }) {
  const { human, touch, under } = scene, { bones } = human;
  human.setPose(under(start));
  const things = bandedHeadphones(human);
  things.wear();
  human.root.updateMatrixWorld(true);
  const cups = Object.fromEntries(both.map(side => [side, cupOf(things, side)])), ears = cups.l.centre.clone().lerp(cups.r.centre, .5), few = things.worn.filter((_, i) => i % Math.ceil(things.worn.length / 420) === 0), p = vec();
  const contact = start + reach, at = t => t - contact, centred = m => m.clone().multiply(rigid(ears.clone().negate(), new Quaternion()));
  const spreadBy = (points, spread) => points.map(q => q.clone().applyMatrix4(things.joint(q.x > 0 ? 'l' : 'r', { spread })));

  // Round the neck: they slide down until the band meets the nape and the cups lie on the collarbones.
  const chest = bones.spine_03, worn = touch.resolve(touch.anchor('nape', 'l'), 'l', {}, .3).parts, around = touch.resolve(touch.anchor('sternum', 'l'), 'l', {}, .36).parts.filter(part => part.kind !== 'hair' && part.kind !== 'hard');
  const base = chest.worldToLocal(vec().setFromMatrixPosition(bones.neck_01.matrixWorld)), sunk = (points, m, room = 0) => { let sum = 0, most = 0; for (const q of points) { p.copy(q).applyMatrix4(m); for (const part of around) if (nearest(part, p.x, p.y, p.z, .05) && found.gap < room) { sum += (room - found.gap) ** 2; most = Math.max(most, room - found.gap); } } return { sum, most }; };
  const mean = (points, { elements: e }) => points.reduce((sum, q) => sum + e[1] * q.x + e[5] * q.y + e[9] * q.z + e[13], 0) / points.length;
  let neck = null;
  if (from === 'neck' || to === 'neck') for (const spread of [0, 4, 8].map(x => x * DEG)) {
    const points = spreadBy(few, spread), best = seek(human, 'spine_03', [0, base.y + .05, base.z + .06, -100, 0, 0], (m, x) => 4e5 * sunk(points, centred(m)).sum + 60 * mean(points, centred(m)) + ((x[3] + 78) / 22) ** 2 + ((x[2] - base.z - .07) / .05) ** 2 + (spread / DEG / 8) ** 2, { steps: [0, .03, .03, 10, 0, 0], rounds: 6 });
    if (!neck || best.cost < neck.cost) neck = { ...best, at: centred(best.at), spread, ...sunk(points, centred(best.at)) };
  }

  // Before the chest, upright, a little below the chin.
  const front = centred(seek(human, 'spine_03', [0, -.02, .3, 12, 0, 0], () => 0, { rounds: 0 }).at);
  const places = { neck: neck?.at, hands: front };

  // How the hands lie on the cups: at ease at both ends of the way.
  const goal = to === 'ears' ? from : to, holds = {};
  for (const side of both) {
    const ease = hand => [['head', null], ...(places[goal] ? [['spine_03', places[goal].clone().multiply(things.joint(side, { spread: goal === 'neck' ? neck.spread : 0 }))]] : [])].reduce((sum, [frame, at]) => { const { p, q } = split(at ? at.multiply(hand) : hand); return sum + Math.min(300, reachFor(human, side, frame, p, q).cost); }, 0);
    const tries = [10, 30, 50, 70, 90, 110, 130].flatMap(angle => [0, 20, 40, 55].map(lean => cupHold(human, side, cups[side], angle, lean))).map(one => ({ ...one, cost: ease(one.hand) + (one.lean / 40) ** 2 })).sort((a, b) => a.cost - b.cost);
    let best = null;
    for (const { angle, lean, lay } of tries.slice(0, 4)) {
      const hold = lay(), whole = ease(hold.hand) + hold.off.reduce((sum, x) => sum + (x / .003) ** 2, 0) + (hold.depth / .002) ** 2;
      if (!best || whole < best.whole) best = { ...hold, whole, angle, lean };
    }
    holds[side] = best;
  }

  // Off: the band gives, they rise or turn back over the head, and go on to their place.
  const adjust = from === to, away = from === 'ears', T = adjust ? { off: .1, there: 1.2, free: 1.3 } : goal === 'neck' ? { off: .1, there: 1.6, free: 1.75 } : { off: .1, there: 1.7, free: 1.7 };
  const wide = 9 * DEG, give = goal === 'neck' ? neck.spread : 0, spread = adjust ? keyed([[0, 0], [.4, 2.5 * DEG, .3], [1.1, 0, .3]]) : keyed([[0, 0], [.42, wide, .32], [T.there, give, .45]]);
  const turn = adjust ? keyed([[0, 0], [.5, -5, .35], [.8, 3, .3], [1.15, 0, .35]]) : keyed([[0, 0], [1.15, goal === 'neck' ? -85 : -14, .95]]), rise = keyed([[0, 0], [1.1, goal === 'neck' ? .012 : adjust ? 0 : .17, .85]]);
  const legs = [{ frame: 'head', loose: contact + T.off, from: -Infinity, to: contact + (adjust ? Infinity : T.there), at: t => about(ears, vec(1, 0, 0), turn(at(t)) * DEG).premultiply(rigid(vec(0, rise(at(t)), .25 * rise(at(t))), new Quaternion())) }];
  if (!adjust) legs.push({ frame: 'spine_03', from: contact + (goal === 'neck' ? .7 : .75), to: Infinity, at: () => places[goal].clone() });
  const nod = keyed([[-reach, 0], [0, 7, reach], [T.there, goal === 'hands' ? 14 : 6, .9], ...(goal === 'hands' ? [] : [[T.free + leave, 0, leave]])]);
  const body = (t, entry) => nod(at(t)) ? { ...entry, joints: { ...entry.joints, head: { ...entry.joints?.head, pitch: (entry.joints?.head?.pitch ?? 0) + nod(at(t)) } } } : entry;

  // The head with its hair as distances from its middle, by direction.
  const skull = ears.clone(), key = q => `${Math.round(Math.atan2(q.x, q.z) * 8)},${Math.round(Math.asin(q.y / q.length()) * 8)}`, shell = new Map();
  for (const part of worn.concat(touch.resolve(touch.anchor('temple', 'l'), 'l', {}, .3).parts)) if (part.kind === 'skin' || part.kind === 'hair') {
    const into = bones.head.matrixWorld.clone().invert().multiply(bones[worn.includes(part) ? touch.anchor('nape', 'l').bone : 'head'].matrixWorld);
    for (const i of part.vertices) { const q = vec().fromArray(part.points, 3 * i).applyMatrix4(into).sub(skull); if (q.y > -.1 && q.length() < .22) shell.set(key(q), Math.max(shell.get(key(q)) ?? 0, q.length())); }
  }
  const some = few.filter((_, i) => i % 3 === 0), towards = vec(), q = vec();
  const push = ({ head, spine_03: chestwise }) => {
    let most = 0;
    const by = vec(), turned = split(chestwise.clone().multiply(head.clone().invert())).q;
    for (const point of spreadBy(some, wide)) {
      q.copy(point).applyMatrix4(head).sub(skull);
      const deep = (shell.get(key(q)) ?? 0) + .004 - q.length();
      if (deep > 0) { by.addScaledVector(towards.copy(q).normalize().applyQuaternion(turned), deep * deep); most = Math.max(most, deep); }
      p.copy(point).applyMatrix4(chestwise);
      for (const part of around) if (nearest(part, p.x, p.y, p.z, .02) && found.gap < 0) { by.add(towards.set(found.nx, found.ny, found.nz).multiplyScalar(found.gap ** 2)); most = Math.max(most, -found.gap); }
    }
    return most > .001 && by.lengthSq() ? by.setLength(.6 * most) : null;
  };
  const end = goal === 'hands' ? Infinity : contact + T.free;
  const plan = planHandling(scene, {
    legs, body, push: adjust ? null : push, from: contact, to: contact + T.free, thing: { wear() { things.wear(); }, show(matrix, t) { things.show(matrix, { spread: spread(at(t)) }); } },
    holds: both.map(side => ({
      side, from: contact, to: end, reach, leave: end === Infinity ? 0 : leave, digits: holds[side].digits, way: vec(signs[side], 0, 0).applyQuaternion(split(holds[side].hand).q.invert()).toArray(), firm: .4, wide: 22,
      grip: (t, by) => things.joint(side, { spread: spread(at(t)) }).multiply(about(cups[side].centre, vec(1, 0, 0), by * DEG)).multiply(holds[side].hand),
    })),
  });
  const total = contact + T.free + (goal === 'hands' ? 0 : leave), back = t => away ? t : start + total - t;
  return { ...plan, duration: total, marks: { contact, T, neck: neck?.x, grips: both.map(side => [holds[side].angle, holds[side].lean, holds[side].whole]) }, pose: (t, entry = under(t)) => plan.pose(back(t), entry), carry: t => plan.carry(back(t)) };
}
