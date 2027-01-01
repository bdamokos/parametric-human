// Glasses with temples that fold: both hands take them off, fold one temple
// after the other before the chest, and one hand puts them away in a pocket.
// Out of the pocket and on again is the same way back.
import { Vector3 } from 'three';
import { createPocketHands } from './pocket-hands.mjs';
import { handSkin } from '../shared/hand-contact.mjs';
import { poseInSteps } from '../shared/pose-grid.mjs';
import { found, nearest } from '../shared/worn-surface.mjs';
import { DEG, ease, lookAt, turnOf, vec } from './habit-body.mjs';
import { basis, pinching } from './habit-carry.mjs';
import { findingGlasses, findingWayOff, holdingTemple } from './habit-glasses.mjs';
import { inPieces } from './handling-pieces.mjs';
import { about, easiest, keyed, parts as split, planningHandling, rigid, seeking } from './handling.mjs';

const up = vec(0, 1, 0), signs = { l: 1, r: -1 };
// The first temple lies on the back of the front, the second one on the first.
const FOLD = { l: 87.5 * DEG, r: 82 * DEG }, FLEX = 3.7 * DEG;

// Which triangles of a mesh belong to a temple: the pieces that start at the side
// of the front and run far back from there.
function temples(P, order) {
  const root = P.map((_, i) => i), of = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; }, same = new Map();
  P.forEach((p, i) => { const key = [p.x, p.y, p.z].map(x => Math.round(x * 1e5)).join(); if (same.has(key)) root[of(i)] = of(same.get(key)); else same.set(key, i); });
  for (let k = 0; k < order.length; k += 3) for (const n of [1, 2]) root[of(order[k])] = of(order[k + n]);
  const all = new Map();
  P.forEach((p, i) => { const now = all.get(of(i)) ?? { x: 0, back: Infinity, off: Infinity }; now.x += Math.sign(p.x); now.back = Math.min(now.back, p.z); now.off = Math.min(now.off, Math.abs(p.x)); all.set(of(i), now); });
  const front = Math.max(...P.map(p => p.z)), out = { main: [], l: [], r: [] };
  for (let k = 0; k < order.length; k += 3) { const { x, back, off } = all.get(of(order[k])); out[off > .045 && (back < front - .07 || front < .07) ? x > 0 ? 'l' : 'r' : 'main'].push(order[k], order[k + 1], order[k + 2]); }
  return out;
}
// The glasses that a figure wears, able to fold: angles by which each temple is turned in.
function* foldingGlasses(human, touch) {
  const meshes = yield* findingGlasses(human, touch);
  yield;
  return inPieces(human, meshes, 'head', temples, ({ points }) => {
    if (!points.l?.length || !points.r?.length) throw new RangeError('These glasses have no temples that fold');
    const hinges = Object.fromEntries(['l', 'r'].map(s => {
      const z = Math.max(...points[s].map(p => p.z)), near = points[s].filter(p => p.z > z - .008);
      return [s, vec(signs[s] * Math.min(...near.map(p => Math.abs(p.x))), 0, z - .002)];
    }));
    return (s, angles) => about(hinges[s], up, signs[s] * angles[s]);
  });
}

// A pinch across the folded glasses near one end, from the back to the front.
function* endHold(human, side, glasses, angles, from, shape) {
  const s = signs[side], points = glasses.turned(angles), wide = Math.max(...glasses.points.main.map(p => s * p.x)), x = s * (wide - from), slab = points.filter(p => Math.abs(p.x - x) < .007);
  const [low, high] = [Math.min, Math.max].map(f => f(...slab.map(p => p.y))), y = (low + high) / 2, near = slab.filter(p => Math.abs(p.y - y) < .008), [back, front] = [Math.min, Math.max].map(f => f(...(near.length ? near : slab).map(p => p.z)));
  const pinch = yield* pinching(human, side, front - back - .0004, shape), point = vec(x, y, (back + front) / 2), across = vec(0, 0, 1);
  const own = turn => { const q = basis(across, vec(-s, 0, 0).applyAxisAngle(across, turn * DEG)).multiply(pinch.frame.clone().invert()); return rigid(point.clone().sub(pinch.middle.clone().applyQuaternion(q)), q); };
  return { grip: own, digits: Array.from(pinch.values), point };
}

const range = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
// Back out of a grip, against the way the fingers point, as seen from the hand.
const backOut = (human, side) => { const { p } = split(human.bones['hand_' + side].matrixWorld.clone().invert().multiply(human.bones['middle_01_' + side].matrixWorld)); return p.normalize().multiplyScalar(-1).toArray(); };

// `away`: off, folded and into the pocket on the side of the hand. Else back again.
// In short steps, which leave the figure in any pose.
export function* planningFold(scene, { away, hand, start, reach = .8, leave = .8, to = 'pocket', pocket = 'auto' }) {
  const { human, touch, under } = scene, { bones } = human, main = hand[0], other = main === 'l' ? 'r' : 'l', both = [main, other];
  yield* poseInSteps(human, under(start));
  yield;
  const glasses = yield* foldingGlasses(human, touch);
  glasses.wear();
  yield;
  // Seconds from the moment that both hands have the glasses.
  const T = { off: .1, before: 1.4, first: 1.9, corner: 2.35, second: 2.85, flat: 3.35, free: 3.4, mouth: 4.3, in: 4.85, entry: 4.75, deep: 5.35, out: 5.45, end: 6.3 };
  const s = signs[main], contact = start + reach, at = t => t - contact;
  const chest = bones.spine_03, home = vec();
  const pitch = keyed([[-reach, 0], [0, 5, reach], [T.before, 17, .8], ...(to === 'pocket' ? [[T.mouth, 12, .9], [T.end, 0, .9]] : [])]), yaw = keyed([[0, 0], ...(to === 'pocket' ? [[T.mouth, 14 * s, .9], [T.end, 0, .9]] : [])]);
  const eyes = keyed([[0, 0], [T.before - .2, 1, .6], ...(to === 'pocket' ? [[T.mouth, 0, .5]] : [])]), down = keyed([[T.free, 0], [T.mouth, 22, .5], [T.out, 0, .4]]);
  const body = (t, entry) => {
    const u = at(t);
    if (u <= -reach || to === 'pocket' && u >= T.end) return entry;
    const head = { ...entry.joints?.head };
    head.pitch = (head.pitch ?? 0) + pitch(u);
    head.yaw = (head.yaw ?? 0) + yaw(u);
    const out = { ...entry, joints: { ...entry.joints, head } }, low = down(u);
    // The lids half close as the frame goes past the eyes.
    const shut = .75 * (ease(u, .04, .18) - ease(u, .3, .52));
    if (shut > 0) out.morphs = { ...entry.morphs, blink: Math.max(entry.morphs?.blink ?? 0, shut) };
    if (low && !entry.gaze) out.eyes = { ...entry.eyes, pitch: (entry.eyes?.pitch ?? 0) + low, yaw: (entry.eyes?.yaw ?? 0) + .6 * s * low };
    return eyes(u) > 0 ? lookAt(human, out, { frame: 'spine_03', point: home.toArray(), head: out.joints.head, headShare: 0, eyeShare: eyes(u) }) : out;
  };

  // Off the head, with a temple in each hand.
  yield* poseInSteps(human, body(contact, under(contact)));
  const { parts } = yield* touch.resolving(touch.anchor('temple', main), main), taken = {};
  for (const side of both) taken[side] = yield* holdingTemple(human, side, glasses.worn, parts);
  const bridge = vec(0, taken[main].point.y, Math.max(...glasses.worn.map(p => p.z))), { moved, opened, along, pace } = yield* findingWayOff(glasses.worn, parts, bridge), beyond = .03 / pace;
  const slid = u => ease(u, T.off, T.off + .5) * (1 + beyond);
  const flex = u => u > T.off && u < T.off + .6 ? -FLEX * opened(along(slid(u)).z) / .009 : 0;
  const folded = { [other]: keyed([[T.before, 0], [T.first, FOLD[other], T.first - T.before - .02]]), [main]: keyed([[T.corner, 0], [T.second, FOLD[main], T.second - T.corner]]) };
  const angles = u => ({ l: flex(u) + folded.l(u), r: flex(u) + folded.r(u) });
  const shut = { l: FOLD.l, r: FOLD.r };

  // How each hand holds them: by the temple, then by the end of the front.
  const pivot = (side, turn) => { const { taken: { hand: spec }, point, pinch } = taken[side], own = rigid(vec(spec.position), turnOf(bones.head).identity().set(...spec.quaternion)), axis = vec(1, 0, 0).applyQuaternion(pinch.frame).applyQuaternion(split(own).q); return about(point, axis, turn * DEG).multiply(own); };
  const temple = (side, angle, turn) => glasses.joint(side, { [side]: angle }).multiply(pivot(side, turn));
  const corner = yield* endHold(human, other, glasses, { ...shut, [main]: 0 }, .012), flat = yield* endHold(human, main, glasses, shut, .016);

  // Before the chest, where both arms are at ease all the while.
  yield;
  yield* poseInSteps(human, body(contact + T.before, under(contact + T.before)));
  const turns = range(-75, 75, 25), torso = (yield* touch.resolving(touch.anchor('sternum', main), main, {}, .4)).parts.filter(part => part.kind === 'cloth' || part.kind === 'skin'), few = glasses.worn.filter((_, i) => i % 23 === 0), p = new Vector3();
  const stages = [[[other, turn => temple(other, 0, turn)], [main, turn => temple(main, 0, turn)]], [[other, turn => temple(other, FOLD[other], turn)], [main, turn => temple(main, 0, turn)]], [[other, corner.grip], [main, turn => temple(main, 0, turn)]], [[other, corner.grip], [main, turn => temple(main, FOLD[main], turn)]], [[other, corner.grip], [main, flat.grip]]];
  const best = yield* seeking(human, 'spine_03', [0, -.02, .32, 20, 0, 0], function* (here, x, enough) {
    let near = 0;
    for (const point of few) { p.copy(point).applyMatrix4(here); for (const part of torso) if (nearest(part, p.x, p.y, p.z, .06)) near = Math.max(near, .04 - found.gap); }
    let cost = 40 * (near / .02) ** 2 + (x[0] / .05) ** 2 + ((x[1] + .02) / .08) ** 2 + (Math.max(0, .26 - x[2]) / .03) ** 2 + ((x[3] - 25) / 25) ** 2 + (x[4] / 15) ** 2 + (x[5] / 8) ** 2;
    for (const [side, grip] of stages.flat()) if (cost < enough) {
      yield;
      cost += easiest(human, { side, frame: 'spine_03', at: here, grip, turns, enough: enough - cost }).cost;
    }
    return cost;
  }, { rounds: 3 });
  const place = best.at;
  home.copy(bridge).applyMatrix4(place);

  const legs = [
    { frame: 'head', loose: contact + T.off, from: -Infinity, to: contact + T.before, at: t => { const { turn, shift } = moved(slid(at(t))); return rigid(shift, turn); } },
    { frame: 'spine_03', from: contact + T.off + .3, to: contact + T.mouth, at: () => place.clone() },
  ];
  const ways = Object.fromEntries(both.map(side => [side, backOut(human, side)])), end = to === 'pocket' ? T.entry + .25 : T.flat + .4;
  const holds = [
    { side: other, from: contact, to: contact + T.first + .03, reach, digits: taken[other].taken.hand.digits, way: ways[other], firm: T.off + .3, grip: (t, turn) => temple(other, angles(at(t))[other], turn) },
    { side: other, from: contact + T.corner - .03, to: contact + T.free, leave, digits: corner.digits, way: ways[other], grip: (_t, turn) => corner.grip(turn) },
    { side: main, from: contact, to: contact + T.second + .03, reach, digits: taken[main].taken.hand.digits, way: ways[main], firm: T.off + .3, grip: (t, turn) => temple(main, angles(at(t))[main], turn) },
    { side: main, from: contact + T.flat - .03, to: to === 'pocket' ? contact + end : Infinity, until: to === 'pocket' ? contact + T.deep : Infinity, digits: flat.digits, way: ways[main], grip: (_t, turn) => flat.grip(turn) },
  ];
  let pocketed = null;
  if (to === 'pocket') {
    // The arm that goes into the pocket, as it lies there without the glasses.
    yield;
    const hands = createPocketHands(human), name = main === 'l' ? 'left' : 'right', stood = body(contact + T.entry, under(contact + T.entry)), frame = 'pelvis';
    const [chosen] = pocket === 'auto' ? hands.pockets(name) : [pocket];
    if (!chosen) throw new RangeError(`These clothes have no pocket for the ${name} hand`);
    pocketed = (depth, aside = 0) => depth > 0 || aside > 0 ? { [name]: { pocket: chosen, depth: Math.max(1e-6, depth), aside } } : null;
    const see = function* (depth) { yield* poseInSteps(human, { ...stood, pockets: pocketed(depth) }); const into = bones[frame].matrixWorld.clone().invert(), hand = into.clone().multiply(bones['hand_' + main].matrixWorld), tips = ['index_03_', 'middle_03_'].map(n => vec().setFromMatrixPosition(bones[n + main].matrixWorld).applyMatrix4(into)); return { ...split(hand), tip: tips[0].lerp(tips[1], .5), elbow: bones.spine_03.worldToLocal(vec().setFromMatrixPosition(bones['lowerarm_' + main].matrixWorld)).toArray() }; };
    yield;
    const mouth = yield* see(.21);
    yield;
    const within = yield* see(.6);
    yield;
    yield* poseInSteps(human, stood);
    const d = within.p.clone().sub(mouth.p).normalize(), { model } = handSkin(human.skeleton, name), n = model.palm.normal.clone().applyQuaternion(mouth.q);
    n.addScaledVector(d, -n.dot(d)).normalize();
    const M = mouth.tip.clone().addScaledVector(n, .023), slope = 17 * DEG, along = d.clone().multiplyScalar(Math.cos(slope)).addScaledVector(n, Math.sin(slope)), backwards = n.clone().addScaledVector(along, -n.dot(along)).normalize();
    // Its free end goes first and the side with the temples faces the leg.
    const x = along.clone().multiplyScalar(-s), z = backwards.negate(), y = z.clone().cross(x), q = turnOf(bones.head).setFromRotationMatrix(rigid(vec(), turnOf(bones.head).identity()).makeBasis(x, y, z));
    const long = 2 * Math.max(...glasses.points.main.map(p => Math.abs(p.x))), centre = vec(0, flat.point.y, flat.point.z);
    // How far the free end is past the mouth.
    const slide = deep => rigid(M.clone().addScaledVector(along, deep - long / 2).sub(centre.clone().applyQuaternion(q)), q), gone = keyed([[T.free, -.02], [T.in, long - .04, T.in - T.mouth + .15]]);
    holds.at(-1).towards = { elbow: mouth.elbow, over: [contact + T.free + .2, contact + T.entry + .15] };
    legs.push({ frame, from: contact + T.free, to: Infinity, lost: contact + T.deep, at: t => slide(gone(at(t))) });
  }
  const depth = keyed([[T.entry - .1, 0], [T.deep, .62, T.deep - T.entry + .1], [T.end, 0, T.end - T.out]]);
  const aside = keyed([[T.free, 0], [T.mouth, 1, .4], [T.end - .25, 0, .5]]);
  const plan = yield* planningHandling(scene, { legs, holds, body, from: contact, to: contact + end, thing: {
    wear(t) { if (t > contact + T.before) glasses.hide(true); else glasses.wear(); },
    show(matrix, t) { glasses.show(matrix, angles(at(t))); },
  } });
  const total = contact + (to === 'pocket' ? T.end : end), pose = (t, entry = under(t)) => {
    const out = plan.pose(t, entry), pockets = to === 'pocket' && pocketed(depth(at(t)), aside(at(t)));
    return pockets ? { ...out, pockets: { ...entry.pockets, ...pockets } } : out;
  };
  const back = t => away ? t : start + total - t;
  return { ...plan, duration: total, tracks: plan.tracks, marks: { contact, T, cost: best.cost, place: best.x }, pose: (t, entry = under(t)) => pose(back(t), entry), carry: t => plan.carry(back(t)) };
}

