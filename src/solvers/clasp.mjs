// Two hands that hold each other, as capsules around the bones. World metres.
// The clasp is rigid: palm on palm, with the fingers of each hand closed around
// the other until they touch.
import { MathUtils, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { DIGITS, FINGERS, anglesOf, handModel } from '../shared/hand-model.mjs';
import { coverOf } from '../shared/own-geometry.mjs';

const { clamp, lerp } = MathUtils;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);

// Capsules around the bones of one hand, in the frame of its hand joint and at
// world scale. Radii come from the skin that follows each bone.
export function solid(figure, side) {
  const { skeleton } = figure, model = handModel(skeleton, side), s = side[0];
  const bones = new Map(skeleton.bones.map((bone, i) => [i, bone.name])), scale = model.hand.matrixWorld.getMaxScaleOnAxis();
  const { along, normal, radial } = model.palm, size = model.bind.middle_01.p.length();
  const links = {}, spread = [], flesh = [];
  for (const digit of DIGITS) model.digits[digit].forEach(({ name, bone }, i, chain) => {
    const next = chain[i + 1]?.bindP;
    links[name + '_' + s] = { from: model.bind[name].p, to: next ?? null, bone, reach: 0, radii: [] };
  });
  const p = v(), q = v();
  for (const mesh of figure.lod[0]) {
    if (mesh.material.name !== 'Human_skin') continue;
    const { skinIndex, skinWeight } = coverOf(mesh.geometry);
    for (let i = 0; i < skinIndex.count; i++) {
      let main = 0;
      for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, main)) main = j;
      const name = bones.get(skinIndex.getComponent(i, main))?.replace('_half_', '_');
      const link = links[name];
      if (!link && name !== 'hand_' + s) continue;
      // The build and age of a person are morphs, so read the skin with them but without the pose.
      Mesh.prototype.getVertexPosition.call(mesh, i, p).applyMatrix4(mesh.bindMatrix).applyMatrix4(model.toHand);
      const far = p.dot(along);
      if (far > .35 * size && far < .8 * size && Math.abs(p.dot(radial)) < .25 * size) spread.push(p.dot(normal));
      if (!link || /metacarpal/.test(name)) {
        flesh.push({ far: far / size, out: p.dot(radial), up: p.dot(normal) });
        continue;
      }
      const line = q.copy(link.to ?? p).sub(link.from), length = line.length();
      const t = clamp(v().subVectors(p, link.from).dot(line) / length ** 2, 0, 1);
      if (link.to) link.radii.push(v().subVectors(p, link.from).addScaledVector(line, -t).length());
      else link.reach = Math.max(link.reach, length);
    }
  }
  const missing = () => new Error('This figure has too little skin on its ' + side + ' hand to hold something');
  if (!spread.length) throw missing();
  spread.sort((a, b) => a - b);
  const back = spread[0], front = spread.at(-1);
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1];
  for (const digit of DIGITS) {
    let last = .008;
    for (const { name } of model.digits[digit]) {
      const link = links[name + '_' + s];
      last = link.radius = link.radii.length ? middle(link.radii) : .92 * last;
    }
  }
  // The palm is four bars from the heel to the knuckles, as thick as the flesh
  // there. The outer two reach to the edges of the hand.
  const bars = FINGERS.map(finger => {
    const knuckle = model.bind[finger + '_01'].p, line = knuckle.dot(radial);
    const ends = [.22, .8].map(share => {
      const near = flesh.filter(q => Math.abs(q.far - share) < .14), beside = near.filter(q => Math.abs(q.out - line) < .14 * size);
      if (!beside.length) throw missing();
      const [low, high] = [Math.min, Math.max].map(pick => pick(...beside.map(q => q.up))), r = .5 * (high - low);
      const edge = finger === 'pinky' ? Math.min(...near.map(q => q.out)) + r : finger === 'index' && share > .5 ? Math.max(...near.map(q => q.out)) - r : line;
      return { r, p: along.clone().multiplyScalar(share * size).addScaledVector(radial, edge).addScaledVector(normal, .5 * (low + high)) };
    });
    return { digit: 'palm', a: ends[0].p.multiplyScalar(scale), b: ends[1].p.multiplyScalar(scale), r: .5 * (ends[0].r + ends[1].r) * scale };
  });

  const [low, high] = [Math.min, Math.max].map(pick => pick(...flesh.filter(q => Math.abs(q.far - .8) < .14).map(q => q.out))), wide = high - low;

  // Finger and palm capsules for a set of joint angles.
  function shape(values) {
    model.solve(values);
    const list = [];
    for (const digit of DIGITS) model.digits[digit].forEach((hinge, i, chain) => {
      if (/metacarpal/.test(hinge.name)) return;
      const { radius, reach } = links[hinge.name + '_' + s], next = chain[i + 1];
      const end = next ? next.p.clone() : hinge.p.clone().add(v(0, Math.max(.004, reach - radius), 0).applyQuaternion(hinge.q));
      list.push({ digit, index: i, a: hinge.p.clone().multiplyScalar(scale), b: end.multiplyScalar(scale), r: radius * scale });
    });
    list.push(...bars);
    return list;
  }
  return { model, scale, along, normal, size: size * scale, front: front * scale, back: back * scale, wide: wide * scale, shape };
}

function segments(a, b) {
  const d = v().subVectors(a.b, a.a), f = v().subVectors(b.b, b.a), r = v().subVectors(a.a, b.a);
  const dd = d.lengthSq(), ff = f.lengthSq(), df = d.dot(f), dr = d.dot(r), fr = f.dot(r), den = dd * ff - df * df;
  let s = den > 1e-14 ? clamp((df * fr - dr * ff) / den, 0, 1) : 0, t = ff ? (df * s + fr) / ff : 0;
  if (t < 0 || t > 1) {
    t = clamp(t, 0, 1);
    s = dd ? clamp((df * t - dr) / dd, 0, 1) : 0;
  }
  return r.addScaledVector(d, s).addScaledVector(f, -t).length() - a.r - b.r;
}

const press = .0012;        // how far skin gives where two hands touch
const together = angles => Object.fromEntries(Object.entries(angles).map(([digit, a]) => [digit, 'spread' in a ? { ...a, spread: .3 * a.spread } : a]));
export const open = together(HANDSHAPES.open.angles);
export const fist = together(HANDSHAPES.fist.angles);
// The thumb of the larger hand stands off its palm and comes down over the back
// of the fingers in between. The other thumb lies along the palm it rests on.
const over = [{ abduct: 44, flex: -20, roll: 0, mcp: 0, ip: 0 }, { abduct: 6, flex: 30, roll: 24, mcp: 40, ip: 50 }];
const along = [{ abduct: -28, flex: -18, roll: 0, mcp: 0, ip: 4 }, { abduct: 10, flex: 10, roll: 12, mcp: 22, ip: 26 }];

const bends = { finger: [['mcp', 'pip', 'dip'], ['pip', 'dip'], ['dip']], thumb: [['abduct', 'flex', 'roll'], ['mcp', 'ip'], ['ip']] };

// Close one hand around the other. All joints of a digit bend together until
// it touches, then the ones past the contact go on.
export function close(hand, values, others, end, digits = [...FINGERS, 'thumb']) {
  const gap = (digit, first = 0) => {
    let least = Infinity;
    for (const link of hand.shape(values)) if (link.digit === digit && link.index >= first) {
      for (const other of others) least = Math.min(least, segments(link, other));
    }
    return least;
  };
  for (const digit of digits) {
    for (const [first, controls] of (bends[digit] ?? bends.finger).entries()) {
      const list = controls.map(c => hand.model.find[digit + '.' + c].index), from = list.map(i => values[i]);
      const set = t => list.forEach((i, k) => { values[i] = lerp(from[k], end[i], t); });
      // Only the bones past this joint move. Never press deeper than they lie now.
      const least = Math.min(-press, gap(digit, first) - .0003), free = () => gap(digit, first) >= least;
      let lo = 0, hi = 0;
      // Find the first contact on the way, not a free pose behind the other hand.
      while (hi < 1) {
        hi = Math.min(1, hi + .05);
        set(hi);
        if (!free()) break;
        lo = hi;
      }
      for (let k = 0; k < 6 && lo < hi; k++) {
        const mid = (lo + hi) / 2;
        set(mid);
        if (free()) lo = mid; else hi = mid;
      }
      set(lo);
    }
  }
}

// Hold hand B in hand A. `cross` is the angle between the two directions of the
// fingers. Returns the place of hand B in the frame of hand A and the joint
// angles of both.
export function claspHands(a, sideA, b, sideB, { cross = 70 * Math.PI / 180 } = {}) {
  const A = solid(a, sideA), B = solid(b, sideB), swap = A.size < B.size;
  const [large, small] = swap ? [B, A] : [A, B];
  // The smaller hand goes in below the thumb of the larger one. Try how far
  // below, how far it reaches across and at which angle near the one asked for,
  // and keep the firmest hold.
  const web = large.shape(anglesOf(large.model, { ...open, thumb: over[0] })).find(link => link.digit === 'thumb').b.dot(large.along);
  let best;
  for (const turn of [0, -.2, .2, -.4, .4]) for (const below of [0, .1, .2, .3, .4]) for (const across of [.3, .4, .5, .6, .7]) {
    const next = hold(large, small, cross + turn, below + (web + small.wide / 2) / large.size, across);
    next.grip -= 4 * Math.abs(turn);
    if (!best || next.grip > best.grip) best = next;
  }
  const { place, back, angles, grip } = best;
  const move = matrix => link => ({ ...link, a: link.a.clone().applyMatrix4(matrix), b: link.b.clone().applyMatrix4(matrix) });
  const seat = swap ? { place: back, back: place, angles: angles.toReversed() } : { place, back, angles };
  return { ...seat, grip, hands: [A, B], links: () => [A.shape(seat.angles[0]), B.shape(seat.angles[1]).map(move(seat.place))] };
}

// The place of palm B on palm A. `lift` moves it towards the thumb of A, as a
// share of the palm.
function lay(A, B, cross, out, across, lift = 0) {
  const palm = (hand, share) => hand.along.clone().multiplyScalar(share * hand.size).addScaledVector(hand.normal, hand.front);
  const turnOf = (along, normal) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(v().crossVectors(along, normal), along, normal));
  // B faces A, with its fingers turned towards the side of A's thumb.
  const facing = A.normal.clone().negate();
  const fingers = A.along.clone().multiplyScalar(Math.cos(cross)).addScaledVector(A.model.palm.radial, Math.sin(cross)).normalize();
  const q = turnOf(fingers, facing).multiply(turnOf(B.along, B.normal).invert());
  const p = palm(A, out).sub(palm(B, across).applyQuaternion(q)).addScaledVector(A.normal, -press).addScaledVector(A.model.palm.radial, lift * A.size);
  const place = new Matrix4().compose(p, q, v(1, 1, 1));
  return { place, back: place.clone().invert() };
}

// Lay the smaller hand B in the larger hand A and close both. `out` and
// `across` say how far from the wrists the palms meet, as shares of each palm.
function hold(A, B, cross, out, across) {
  const { place, back } = lay(A, B, cross, out, across);
  const move = (list, matrix) => list.map(link => ({ ...link, a: link.a.clone().applyMatrix4(matrix), b: link.b.clone().applyMatrix4(matrix) }));
  const angles = [anglesOf(A.model, { ...open, thumb: over[0] }), anglesOf(B.model, { ...open, thumb: along[0] })];
  // First the small fingers round the edge of the large hand, then the large ones round both.
  close(B, angles[1], move(A.shape(angles[0]), back), anglesOf(B.model, { ...fist, thumb: along[1] }));
  close(A, angles[0], move(B.shape(angles[1]), place), anglesOf(A.model, { ...fist, thumb: over[1] }));
  // A finger counts by how far its tip gets round to the back of the other hand,
  // less a point for every centimetre that it stands off and for every
  // millimetre that any finger lies too deep.
  let grip = 0, deep = 0;
  for (const [hand, values, others, into, other] of [[A, angles[0], move(B.shape(angles[1]), place), back, B], [B, angles[1], move(A.shape(angles[0]), back), place, A]]) {
    const links = hand.shape(values);
    for (const link of links) if (link.digit !== 'palm') for (const next of others) deep = Math.max(deep, -segments(link, next));
    for (const digit of hand === A ? DIGITS : FINGERS) {
      const tip = links.findLast(link => link.digit === digit), height = tip.b.clone().applyMatrix4(into).dot(other.normal);
      grip += clamp((other.front - height) / (other.front - other.back), -1, 1) - 100 * clamp(Math.min(...others.map(next => segments(tip, next))), 0, .03);
    }
  }
  // The small index finger goes in under the thumb with the others.
  const index = B.shape(angles[1]).findLast(link => link.digit === 'index').b.applyMatrix4(place), thumb = A.shape(angles[0]).findLast(link => link.digit === 'thumb' && link.index === 0).b;
  grip -= 100 * Math.max(0, thumb.dot(A.along) + .012 - index.dot(A.along));
  return { place, back, angles, deep, grip: grip - 1000 * Math.max(0, deep - .002) };
}

// Two right or two left hands that shake: thumbs up, web against web, and the
// fingers of each round the lower edge of the other. The hands point against
// each other and the fingers of both slope down from that line.
const shaken = { index: { mcp: 38, pip: 32, dip: 14 }, middle: { mcp: 50, pip: 40, dip: 18 }, ring: { mcp: 56, pip: 46, dip: 22 }, pinky: { mcp: 58, pip: 46, dip: 24 } };
const upright = { abduct: 40, flex: -14, roll: 0, mcp: 0, ip: 0 };
const moved = matrix => link => ({ ...link, a: link.a.clone().applyMatrix4(matrix), b: link.b.clone().applyMatrix4(matrix) });

export function claspToShake(a, b, side = 'right') {
  const A = solid(a, side), B = solid(b, side);
  let best;
  for (const down of [10, 18, 26, 34]) for (const share of [.62, .7, .78, .86]) for (const lift of [0, .08]) {
    const next = shake(A, B, Math.PI + down * Math.PI / 180, share, lift);
    if (!best || next.grip > best.grip) best = next;
  }
  const { place, back, angles } = best;
  // Then each thumb comes down over the back of the other hand, one after the other.
  for (let pass = 0; pass < 2; pass++) {
    angles[0] = thumbOver(A, angles[0], B.shape(angles[1]).map(moved(place)), B, back);
    angles[1] = thumbOver(B, angles[1], A.shape(angles[0]).map(moved(back)), A, place);
  }
  return { ...best, open: [A, B].map(hand => anglesOf(hand.model, { ...open, thumb: upright })), hands: [A, B], links: () => [A.shape(angles[0]), B.shape(angles[1]).map(moved(place))] };
}

function shake(A, B, cross, share, lift) {
  const { place, back } = lay(A, B, cross, share, share, lift), angles = [A, B].map(hand => anglesOf(hand.model, { ...open, thumb: upright }));
  // Each closes round a hand that is still open, then round the closed one.
  for (let pass = 0; pass < 2; pass++) for (const [hand, i, other, matrix] of [[A, 0, B, place], [B, 1, A, back]]) {
    close(hand, angles[i], other.shape(angles[1 - i]).map(moved(matrix)), anglesOf(hand.model, { ...shaken, thumb: upright }));
  }
  const first = A.shape(angles[0]), second = B.shape(angles[1]).map(moved(place));
  let deep = 0, grip = 0;
  for (const link of first) for (const next of second) deep = Math.max(deep, -segments(link, next));
  for (const [links, others, hand, into] of [[first, second, B, back], [second, first, A, new Matrix4()]]) for (const digit of FINGERS) grip += held(links, others, digit, hand, into);
  return { place, back, angles, deep, share, grip: grip - 400 * Math.max(0, deep - .003) };
}

// How well the tip of a digit lies on the back of the other hand: round it, and on it.
function held(links, others, digit, hand, into) {
  const tip = links.findLast(link => link.digit === digit), height = tip.b.clone().applyMatrix4(into).dot(hand.normal);
  return clamp((hand.front - height) / (hand.front - hand.back), -1, 1) - 60 * clamp(Math.min(...others.map(next => segments(tip, next))), 0, .03);
}

function thumbOver(hand, values, others, other, into) {
  let best, most = -Infinity;
  for (const abduct of [18, 32, 46]) for (const roll of [0, 22, 44]) for (const flex of [-14, 6]) {
    const next = anglesOf(hand.model, { thumb: { abduct, flex, roll, mcp: 0, ip: 0 } }, values);
    close(hand, next, others, anglesOf(hand.model, { thumb: { abduct: Math.min(abduct, 12), flex: 34, roll: roll + 8, mcp: 42, ip: 42 } }, values), ['thumb']);
    const links = hand.shape(next).filter(link => link.digit === 'thumb');
    let deep = 0;
    for (const link of links) for (const near of others) deep = Math.max(deep, -segments(link, near));
    const worth = held(links, others, 'thumb', other, into) - 400 * Math.max(0, deep - .003);
    if (worth > most) [most, best] = [worth, next];
  }
  return best;
}
