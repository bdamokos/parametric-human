// Contact between the digits of one hand and its palm, measured on the figure's
// own skin. The solver bends the joints within their limits until the asked
// patches meet and nothing else overlaps. Lengths are in metres at bind scale.
import { Matrix4, Vector3 } from 'three';
import { plain } from '../geometry.mjs';
import { contactSurfaces } from './cloth.mjs';
import { onFingertip, split } from './fingertips.mjs';
import { nearestHand, ownRestingHands, restingAngles } from './hand-library.mjs';
import { DIGITS, FINGERS, fleshRise, handModel, knuckleRise, palmShare } from './hand-model.mjs';
import { anyLongNails, longNails } from './nail-reach.mjs';
import { finish } from './pose-grid.mjs';

const PALM = DIGITS.length;
const cache = new WeakMap();
// How far a nail keeps from everything it could scratch.
const NAIL = .0003;
// Digits that can touch, and the palm for the outer links.
const pairs = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3], [3, 4], [1, 3], [2, 4]];

export function fittedPoints({ geometry, morphTargetInfluences = [] }) {
  const out = Float64Array.from(plain(geometry.userData.fullPosition ?? geometry.attributes.position));
  (geometry.morphAttributes.position ?? []).forEach((target, m) => {
    const weight = morphTargetInfluences[m];
    if (!weight) return;
    const by = plain(target);
    for (let i = 0; i < out.length; i++) out[i] += weight * by[i];
  });
  return out;
}

// Each may take short steps to measure.
export const handSkin = (skeleton, side) => finish(measureHand(skeleton, side));
export const measureHand = (skeleton, side) => measured(skeleton, side);
// The same with every point that is drawn, for flesh that gives as you look at it.
export const drawnHandSkin = (skeleton, side) => finish(measureDrawn(skeleton, side));
export const measureDrawn = (skeleton, side) => measured(skeleton, side, side[0] + ' drawn');
function* measured(skeleton, side, s = side[0]) {
  let pair = cache.get(skeleton);
  if (!pair) cache.set(skeleton, pair = {});
  if (pair[s] === undefined) {
    const mesh = contactSurfaces.get(skeleton)?.find(m => m.material.name === 'Human_skin'), model = handModel(skeleton, side);
    pair[s] = mesh && model.complete ? yield* build(model, mesh, s === side[0]) : null;
  }
  return pair[s];
}

// Skin that is joined by a short way over the surface folds together in a web.
// It says nothing about two digits running into each other. Only points of digits
// that touch are ever asked about, so each looks over its surroundings then and
// keeps one bit for every point of the hand.
const web = .016;
function kindred(count, faces, rest) {
  const next = Array.from({ length: count }, () => []), rows = [];
  for (const f of faces) for (const a of f) for (const b of f) if (a !== b && !next[a].includes(b)) next[a].push(b);
  const steps = next.map((list, a) => Float64Array.from(list, b => Math.hypot(rest[3 * a] - rest[3 * b], rest[3 * a + 1] - rest[3 * b + 1], rest[3 * a + 2] - rest[3 * b + 2])));
  const way = new Float64Array(count).fill(Infinity), queue = new Int32Array(count), waiting = new Uint8Array(count);
  const around = i => {
    const near = [i], kin = new Uint8Array((count >> 3) + 1);
    let first = 0, length = 1;
    way[i] = 0;
    queue[0] = i;
    while (length) {
      const a = queue[first], list = next[a], step = steps[a];
      if (++first === count) first = 0;
      length--;
      waiting[a] = 0;
      for (let k = 0; k < list.length; k++) {
        const b = list[k], d = way[a] + step[k];
        if (d >= web || d >= way[b]) continue;
        if (way[b] === Infinity) near.push(b);
        way[b] = d;
        if (waiting[b]) continue;
        waiting[b] = 1;
        const last = first + length++;
        queue[last < count ? last : last - count] = b;
      }
    }
    for (const j of near) {
      kin[j >> 3] |= 1 << (j & 7);
      way[j] = Infinity;
    }
    return kin;
  };
  return (i, j) => (rows[i] ??= around(i))[j >> 3] >> (j & 7) & 1;
}

// Triangles of the skin as it was built, with the fingertips as they are drawn:
// a refined tip is rounder and stands up to a millimetre further out. Points
// added elsewhere only round the picture.
function* triangles(mesh) {
  const { userData, index } = mesh.geometry, { array } = userData.sourceFull ?? userData.sourceIndex ?? userData.fullIndex ?? index, n = userData.sourceVertexCount;
  const tip = userData.sourceEdges && onFingertip(mesh), between = new Map();
  // Later edges end on added points and only follow the nails.
  userData.sourceEdges?.forEach(([a, b], k) => { if (a < n && b < n && tip(a) && tip(b)) between.set(Math.min(a, b) * n + Math.max(a, b), n + k); });
  const middle = (a, b) => between.get(Math.min(a, b) * n + Math.max(a, b)) ?? -1;
  for (let k = 0; k < array.length; k += 3) yield* split(array[k], array[k + 1], array[k + 2], middle);
}

function* drawn({ geometry: { index, userData } }) {
  const { array } = userData.fullIndex ?? index;
  for (let k = 0; k < array.length; k += 3) yield [array[k], array[k + 1], array[k + 2]];
}

function* build(model, mesh, shared) {
  const { geometry } = mesh, { skinIndex, skinWeight } = geometry.attributes, points = fittedPoints(mesh);
  // Slots: the hand itself, then every joint, then every half-rotation
  // helper, then the flesh of every link.
  const slots = new Map([[model.skeleton.bones.indexOf(model.hand), 0]]), n = model.hinges.length;
  model.hinges.forEach((h, i) => {
    slots.set(h.index, 1 + i);
    if (h.helperIndex !== undefined) slots.set(h.helperIndex, 1 + n + i);
    if (h.padIndex !== undefined) slots.set(h.padIndex, 1 + 2 * n + i);
  });
  const lower = model.skeleton.bones.findIndex(b => b.name === 'lowerarm_' + model.side);
  slots.set(lower, 0);
  model.skeleton.bones.forEach((b, i) => { if (/^lowerarm_twist_/.test(b.name) && b.name.endsWith('_' + model.side)) slots.set(i, 0); });
  // Without the folds round the nails, which differ a little between levels.
  if (shared) for (const [i, way] of geometry.userData.reshaped ?? []) for (let k = 0; k < 3; k++) points[3 * i + k] -= way[k];
  const toHand = model.toHand.clone().multiply(mesh.bindMatrix), p = new Vector3();
  const weld = new Map(), heights = [], before = [], joint = plain(skinIndex), shares = plain(skinWeight), palm = model.skeleton.bones.map(({ name }) => palmShare(name, model.side)), ids = new Int32Array(points.length / 3).fill(-1);
  const shown = [];
  for (const corners of shared ? triangles(mesh) : drawn(mesh)) if (!(shown.push(corners) % 16384)) yield;
  const used = new Uint8Array(ids.length);
  yield;
  for (const f of shown) for (const i of f) used[i] = 1;
  const position = [], slot = [], weight = [], region = [], link = [], sources = [];
  for (let i = 0; i < ids.length; i++) {
    if (!used[i]) continue;
    if (!(i % 2048)) yield;
    let own = 0;
    for (let k = 4 * i; k < 4 * i + 4; k++) own += shares[k] * (slots.get(joint[k]) > 0 ? 1 : palm[joint[k]]);
    if (own < .5) continue;
    p.fromArray(points, 3 * i).applyMatrix4(toHand);
    // Points in one place, to a thousandth of a millimetre, are one.
    const column = Math.round(p.x * 1e6) * 0x200000 + Math.round(p.y * 1e6), height = Math.round(p.z * 1e6), id = region.length, above = weld.get(column) ?? -1;
    let known = above;
    while (known >= 0 && heights[known] !== height) known = before[known];
    ids[i] = known < 0 ? id : known;
    if (known >= 0) continue;
    weld.set(column, id);
    heights.push(height);
    before.push(above);
    sources.push(i);
    position.push(p.x, p.y, p.z);
    const share = new Float64Array(PALM), links = new Float64Array(n + 1);
    for (let k = 0; k < 4; k++) {
      const at = slots.get(joint[4 * i + k]) ?? 0, w = shares[4 * i + k];
      slot.push(at);
      weight.push(w);
      if (!at) continue;
      const helper = at > n && at <= 2 * n, hinge = model.hinges[(at - 1) % n];
      const root = hinge.parent < 0 || model.hinges[hinge.parent].name.endsWith('_metacarpal');
      if (hinge.name.endsWith('_metacarpal') || hinge.name === 'thumb_01') continue;
      share[DIGITS.indexOf(hinge.digit)] += helper && root ? .5 * w : w;
      links[(at - 1) % n] += helper ? .5 * w : w;
      if (helper && !root) links[hinge.parent] += .5 * w;
    }
    // Skin that turns half way with a knuckle is the fold between palm and finger.
    const digit = share.indexOf(Math.max(...share)), free = share[digit] > .55;
    region.push(free ? digit : PALM);
    link.push(free ? links.indexOf(Math.max(...links)) : -1);
  }
  const faces = [], seen = new Set();
  const count = region.length;
  yield;
  for (const corners of shown) {
    const f = corners.map(i => ids[i]), [a, b, c] = f, low = Math.min(a, b, c), high = Math.max(a, b, c);
    if (low < 0 || a === b || b === c || c === a) continue;
    const key = (low * count + a + b + c - low - high) * count + high;
    if (!seen.has(key)) faces.push(f);
    seen.add(key);
  }
  yield;
  const fans = Array.from({ length: count }, () => []);
  faces.forEach((f, i) => f.forEach(v => fans[v].push(i)));
  const noted = new Int32Array(faces.length).fill(-1), rings = fans.map((fan, i) => {
    const ring = [];
    for (const f of fan) for (const v of faces[f]) for (const other of fans[v]) if (noted[other] !== i) {
      noted[other] = i;
      ring.push(other);
    }
    return ring;
  });
  yield;
  const members = Array.from({ length: PALM + 1 }, (_, r) => region.flatMap((v, i) => v === r ? [i] : []));
  const rest = Float64Array.from(position);
  const outer = members.map((list, r) => r === PALM ? [] : list.filter(i => /_03$/.test(model.hinges[link[i]].name) || r && /_02$/.test(model.hinges[link[i]].name)));
  const kin = kindred(count, faces, rest);
  yield;
  // Neighbours in small groups, so that a search can skip most of them.
  const leaf = shared ? 14 : 40, surfaces = [];
  for (const list of members) {
    yield;
    const chunks = [], split = part => {
      if (part.length < leaf) return chunks.push(part);
      const spread = [0, 1, 2].map(k => {
        const values = part.map(i => rest[3 * i + k]);
        return Math.max(...values) - Math.min(...values);
      }), axis = spread.indexOf(Math.max(...spread));
      part.sort((a, b) => rest[3 * a + axis] - rest[3 * b + axis]);
      split(part.slice(0, part.length >> 1));
      split(part.slice(part.length >> 1));
    };
    if (list.length) split([...list]);
    surfaces.push({ list, chunks, boxes: new Float64Array(6 * chunks.length), whole: new Float64Array(6), pose: -1, last: new Int32Array(count).fill(-1) });
  }
  const chunk = new Uint16Array(count);
  for (const { chunks } of surfaces) chunks.forEach((list, c) => { for (const i of list) chunk[i] = c; });
  // Long nails come after the skin. They meet the other digits, the palm and
  // whatever the hand holds, and nothing leans on them.
  const nails = DIGITS.map((digit, d) => {
    const hinge = model.hinges.indexOf(model.digits[digit].at(-1)), points = longNails(model.skeleton, digit, model.side);
    return Array.from({ length: points.length / 3 }, (_, k) => {
      p.fromArray(points, 3 * k).applyQuaternion(model.hinges[hinge].bindQ).add(model.hinges[hinge].bindP);
      position.push(p.x, p.y, p.z);
      slot.push(1 + hinge, 0, 0, 0);
      weight.push(1, 0, 0, 0);
      link.push(hinge);
      fans.push([]);
      return region.push(d) - 1;
    });
  });
  const skin = { model, mesh, count, nails: nails.some(list => list.length) ? nails : null, rest: Float64Array.from(position), slot: Uint8Array.from(slot), weight: Float64Array.from(weight), region, link, faces, corners: Int32Array.from(faces.flat()), fans, rings, members, outer, surfaces, chunk, pose: 0,
    kin, sources, ids, posed: new Float64Array(position.length), matrices: Array.from({ length: 1 + 3 * n }, () => new Float64Array(12)),
    inverse: [], size: model.bind.middle_01.p.length() };
  // The hand itself never moves in its own frame.
  store(skin.matrices[0], identity);
  const m = new Matrix4(), one = new Vector3(1, 1, 1);
  for (const h of model.hinges) skin.inverse.push(m.compose(h.bindP, h.bindQ, one).invert().clone());
  yield;
  skin.patches = {};
  skin.cores = cores(skin);
  return skin;
}

// Every digit link as a line with a slim radius inside the flesh. Skin near a
// web can hide how deep two digits sit in each other, these lines cannot.
function cores({ model, members, link, rest }) {
  const list = [], y = new Vector3(), d = new Vector3();
  DIGITS.forEach((digit, r) => {
    const chain = model.digits[digit].slice(-3);
    chain.forEach((hinge, k) => {
      if (r === 0 && k === 0) return;
      const own = model.hinges.indexOf(hinge), inverse = hinge.bindQ.clone().invert();
      y.set(0, 1, 0).applyQuaternion(hinge.bindQ);
      const spots = members[r].filter(i => link[i] === own).map(i => d.fromArray(rest, 3 * i).sub(hinge.bindP).clone());
      const end = k < 2 ? chain[k + 1].bindP.clone().sub(hinge.bindP) : y.clone().multiplyScalar(.8 * Math.max(...spots.map(p => p.dot(y))));
      const length = end.length(), axis = end.clone().normalize();
      const radii = spots.filter(p => p.dot(axis) > .2 * length && p.dot(axis) < .9 * length)
        .map(p => Math.sqrt(Math.max(0, p.lengthSq() - p.dot(axis) ** 2))).sort((a, b) => a - b);
      list.push({ digit: r, hinge: own, end: end.applyQuaternion(inverse), radius: .8 * radii[Math.floor(radii.length / 4)] });
    });
  });
  return list;
}

const segment = { a: new Vector3(), b: new Vector3(), u: new Vector3(), v: new Vector3(), w: new Vector3(), n: new Vector3() };
export function crossCores({ cores, model }, reach, visit) {
  const { a, b, u, v, w, n } = segment, { hinges } = model;
  for (let i = 0; i < cores.length; i++) for (let j = i + 1; j < cores.length; j++) {
    const p = cores[i], q = cores[j];
    if (p.digit === q.digit) continue;
    const one = hinges[p.hinge], two = hinges[q.hinge];
    u.copy(p.end).applyQuaternion(one.q);
    v.copy(q.end).applyQuaternion(two.q);
    w.copy(one.p).sub(two.p);
    const A = u.dot(u), B = u.dot(v), C = v.dot(v), D = u.dot(w), E = v.dot(w), den = A * C - B * B;
    let s = den > 1e-14 ? Math.max(0, Math.min(1, (B * E - C * D) / den)) : .5;
    let t = (B * s + E) / C;
    if (t < 0 || t > 1) {
      t = Math.max(0, Math.min(1, t));
      s = Math.max(0, Math.min(1, (B * t - D) / A));
    }
    a.copy(one.p).addScaledVector(u, s);
    b.copy(two.p).addScaledVector(v, t);
    const gap = n.copy(a).sub(b).length() - p.radius - q.radius;
    if (gap < reach) visit(p.hinge, a, q.hinge, b, n.normalize(), gap);
  }
}

// How deep the cores of two digits sit in each other, as the hand is posed.
export function buried(skin) {
  let deep = 0;
  crossCores(skin, 0, (i, a, j, b, normal, gap) => { deep = Math.max(deep, -gap); });
  return deep;
}

// Joint matrices from the bind pose to the solved pose, as rows of three.
const work = new Matrix4(), one = new Vector3(1, 1, 1);
function store(target, matrix) {
  const e = matrix.elements;
  for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) target[4 * r + c] = e[4 * c + r];
}
const identity = new Matrix4(), knuckle = new Vector3(), dorsal = new Vector3();
export function poseSkin(skin, values) {
  const { model, matrices, inverse } = skin, n = model.hinges.length;
  model.solve(values);
  model.hinges.forEach((h, i) => {
    store(matrices[1 + i], work.compose(h.p, h.q, one).multiply(inverse[i]));
    const up = h.parent < 0 ? null : model.hinges[h.parent];
    if (up?.padIndex !== undefined) {
      knuckle.copy(up.p).addScaledVector(dorsal.set(0, 0, 1).applyQuaternion(up.q), fleshRise(h.rest, h.local));
      store(matrices[1 + 2 * n + h.parent], work.compose(knuckle, up.q, one).multiply(inverse[h.parent]));
    }
    if (h.helperIndex === undefined) return;
    const { half, rest: r, local } = h, s = r.dot(local) < 0 ? -1 : 1;
    half.set(r.x + s * local.x, r.y + s * local.y, r.z + s * local.z, r.w + s * local.w).normalize();
    if (up) half.premultiply(up.q);
    knuckle.copy(h.p);
    if (h.name.endsWith('_01')) knuckle.addScaledVector(dorsal.set(0, 0, -1).applyQuaternion(half), knuckleRise(r, local));
    store(matrices[1 + n + i], work.compose(knuckle, half, one).multiply(inverse[i]));
  });
  return placeSkin(skin);
}

// Carry the skin along with its joints.
export function placeSkin(skin) {
  const { matrices, posed, rest, slot, weight } = skin, count = posed.length / 3;
  skin.pose++;
  for (let i = 0; i < count; i++) {
    const x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
    let a = 0, b = 0, c = 0;
    for (let k = 4 * i; k < 4 * i + 4; k++) {
      const w = weight[k];
      if (!w) continue;
      const m = matrices[slot[k]];
      a += w * (m[0] * x + m[1] * y + m[2] * z + m[3]);
      b += w * (m[4] * x + m[5] * y + m[6] * z + m[7]);
      c += w * (m[8] * x + m[9] * y + m[10] * z + m[11]);
    }
    posed[3 * i] = a;
    posed[3 * i + 1] = b;
    posed[3 * i + 2] = c;
  }
  return posed;
}

// Closest point of a triangle, in barycentric coordinates (Ericson).
const bary = new Float64Array(3);
const set = (u, v, w) => { bary[0] = u; bary[1] = v; bary[2] = w; };
function closest(ax, ay, az, bx, by, bz, cx, cy, cz, px, py, pz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return set(1, 0, 0);
  const bb = abx * abx + aby * aby + abz * abz, cc = acx * acx + acy * acy + acz * acz, bc = abx * acx + aby * acy + abz * acz;
  const d3 = d1 - bb, d4 = d2 - bc;
  if (d3 >= 0 && d4 <= d3) return set(0, 1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return set(1 - d1 / (d1 - d3), d1 / (d1 - d3), 0);
  const d5 = d1 - bc, d6 = d2 - cc;
  if (d6 >= 0 && d5 <= d6) return set(0, 0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return set(1 - d2 / (d2 - d6), 0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + d5 - d6);
    return set(0, 1 - w, w);
  }
  const den = 1 / (va + vb + vc);
  set(va * den, vb * den, vc * den);
}

// How far the skin at a point faces along a direction.
function outward({ posed: P, fans, faces }, i, nx, ny, nz) {
  let sum = 0;
  for (const f of fans[i]) {
    const [a, b, c] = faces[f];
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    sum += (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
  }
  return sum;
}

// The points of the digits, or of the palm, that can meet an object: every
// corner of the skin, and halfway along the edges that come close, on the curve that the skin on
// both sides describes. The skin is drawn with these, and between two corners
// it can lie on the edge of a box that neither touches.
const between = [0, 0, 0], n1 = [0, 0, 0], n2 = [0, 0, 0], sag = [.0004, .0025];
export function onObject(skin, distance, visit, palm = false) {
  const { region, count, posed: P, faces, fans } = skin, own = i => region[i] === PALM === palm;
  const gaps = skin.gaps ??= new Float64Array(count);
  const edges = (skin.edges ??= [])[+palm] ??= [...new Set(faces.flatMap(f => f.flatMap((a, k) => {
    const b = f[(k + 1) % 3];
    return (palm ? own(a) && own(b) : own(a) || own(b)) ? [Math.min(a, b) * count + Math.max(a, b)] : [];
  })))].map(key => [Math.floor(key / count), key % count]);
  gaps.fill(Infinity);
  for (let i = 0; i < count; i++) if (own(i)) {
    const near = distance(P, 3 * i);
    gaps[i] = near.gap;
    visit(near, i, i);
  }
  // A nail is hard, so it stays clear where skin would give.
  if (!palm) for (const i of skin.nails?.flat() ?? []) {
    const near = distance(P, 3 * i);
    visit({ ...near, gap: near.gap - NAIL }, i, i);
  }
  const facing = (i, target) => {
    target.fill(0);
    for (const f of fans[i]) {
      const [a, b, c] = faces[f];
      const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
      const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
      target[0] += uy * vz - uz * vy;
      target[1] += uz * vx - ux * vz;
      target[2] += ux * vy - uy * vx;
    }
    const l = Math.hypot(...target) || 1;
    for (let k = 0; k < 3; k++) target[k] /= l;
  };
  for (const [a, b] of edges) {
    const length = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
    if (length < .0022 || Math.min(gaps[a], gaps[b]) > .5 * length + .001) continue;
    facing(a, n1);
    facing(b, n2);
    let rise = 0;
    for (let k = 0; k < 3; k++) rise += (P[3 * b + k] - P[3 * a + k]) * (n2[k] - n1[k]);
    rise = Math.max(-sag[0], Math.min(sag[1], rise / 8)) / (Math.hypot(n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]) || 1);
    for (let k = 0; k < 3; k++) between[k] = .5 * (P[3 * a + k] + P[3 * b + k]) + rise * (n1[k] + n2[k]);
    visit(distance(between, 0), a, b);
  }
}

function box(P, list, target) {
  target.fill(Infinity, 0, 3);
  target.fill(-Infinity, 3, 6);
  for (const i of list) for (let k = 0; k < 3; k++) {
    const v = P[3 * i + k];
    if (v < target[k]) target[k] = v;
    if (v > target[3 + k]) target[3 + k] = v;
  }
  return target;
}
const boxA = new Float64Array(6);

// Measured once for every pose of the hand.
function bounds(skin, surface) {
  if (surface.pose === skin.pose) return surface.boxes;
  surface.pose = skin.pose;
  box(skin.posed, surface.list, surface.whole);
  surface.chunks.forEach((chunk, c) => surface.boxes.set(box(skin.posed, chunk, boxA), 6 * c));
  return surface.boxes;
}

export function cornerAngle(P, a, b, c) {
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) || 1))));
}

// The nearest of some triangles to a point, with the normal there.
const hit = { least: 0, face: -1, u: 0, v: 0, w: 0, nx: 0, ny: 0, nz: 0 };
function search(P, corners, list, x, y, z) {
  let least = Infinity, face = -1, u = 0, v = 0, w = 0, nx = 0, ny = 0, nz = 0;
  for (const f of list) {
    const a = 3 * corners[3 * f], b = 3 * corners[3 * f + 1], c = 3 * corners[3 * f + 2];
    const ax = P[a], ay = P[a + 1], az = P[a + 2], bx = P[b], by = P[b + 1], bz = P[b + 2], cx = P[c], cy = P[c + 1], cz = P[c + 2];
    closest(ax, ay, az, bx, by, bz, cx, cy, cz, x, y, z);
    const p = bary[0], q = bary[1], r = bary[2];
    const d = (p * ax + q * bx + r * cx - x) ** 2 + (p * ay + q * by + r * cy - y) ** 2 + (p * az + q * bz + r * cz - z) ** 2;
    if (d > least + 1e-12) continue;
    const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
    let mx = aby * acz - abz * acy, my = abz * acx - abx * acz, mz = abx * acy - aby * acx;
    const l = Math.sqrt(mx * mx + my * my + mz * mz) || 1;
    // Around a corner, each triangle counts by its angle there. Only then does
    // the sum tell inside from outside.
    const share = (p > 1 - 1e-9 ? cornerAngle(P, a, b, c) : q > 1 - 1e-9 ? cornerAngle(P, b, c, a) : r > 1 - 1e-9 ? cornerAngle(P, c, a, b) : 1) / l;
    mx *= share; my *= share; mz *= share;
    if (d < least - 1e-12) {
      least = d; face = f; u = p; v = q; w = r; nx = mx; ny = my; nz = mz;
    } else {
      nx += mx; ny += my; nz += mz;
    }
  }
  hit.least = least; hit.face = face; hit.u = u; hit.v = v; hit.w = w; hit.nx = nx; hit.ny = ny; hit.nz = nz;
}

// Every sample of one surface that lies closer than `reach` to the other, with
// the signed gap (negative inside), the normal and the triangle it belongs to.
// `far` hears of the samples with nothing in reach, and how far that is.
export function probe(skin, samples, surface, reach, visit, far, beside = [], from = 0, to = samples.length) {
  const P = skin.posed, { rings, fans, faces, corners, region, kin, count } = skin;
  const { chunks, whole, last } = surface, own = region[surface.list[0]], boxes = bounds(skin, surface);
  // The nearest corner is at most .58 of an edge from the nearest point.
  const limit = Math.max(reach, .004) ** 2 + .0062 ** 2;
  // Only a few groups of the surface lie near a group of samples.
  const theirs = samples.length ? bounds(skin, skin.surfaces[region[samples[0]]]) : null;
  const nearby = at => {
    const list = [];
    for (let c = 0; c < chunks.length; c++) {
      let d = 0;
      for (let k = 0; k < 3; k++) d += Math.max(boxes[6 * c + k] - theirs[6 * at + 3 + k], theirs[6 * at + k] - boxes[6 * c + 3 + k], 0) ** 2;
      if (d < limit) list.push(c);
    }
    return list;
  };
  for (let s = from; s < to; s++) {
    const i = samples[s], x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    if (x < whole[0] - reach || y < whole[1] - reach || z < whole[2] - reach || x > whole[3] + reach || y > whole[4] + reach || z > whole[5] + reach) {
      far?.(i, reach);
      continue;
    }
    let best = limit, near = -1;
    // Start from the corner that was nearest before: most groups drop out at once.
    const before = last[i];
    if (before >= 0) {
      const d = (P[3 * before] - x) ** 2 + (P[3 * before + 1] - y) ** 2 + (P[3 * before + 2] - z) ** 2;
      if (d < best) {
        best = d;
        near = before;
      }
    }
    for (const c of beside[skin.chunk[i]] ??= nearby(skin.chunk[i])) {
      const k = 6 * c, ex = Math.max(boxes[k] - x, x - boxes[k + 3], 0), ey = Math.max(boxes[k + 1] - y, y - boxes[k + 4], 0), ez = Math.max(boxes[k + 2] - z, z - boxes[k + 5], 0);
      if (ex * ex + ey * ey + ez * ez >= best) continue;
      for (const v of chunks[c]) {
        const dx = P[3 * v] - x, dy = P[3 * v + 1] - y, dz = P[3 * v + 2] - z, d = dx * dx + dy * dy + dz * dz;
        if (d < best) {
          best = d;
          near = v;
        }
      }
    }
    if (near < 0) {
      far?.(i, .004);
      continue;
    }
    last[i] = near;
    if (kin(i, near)) continue;
    // The nearest vertex need not belong to the nearest triangle. Look one
    // ring further out, and once more before calling a point sunk.
    search(P, corners, best < .006 ** 2 ? rings[near] : fans[near], x, y, z);
    const e = 3 * corners[3 * hit.face];
    if ((x - P[e]) * hit.nx + (y - P[e + 1]) * hit.ny + (z - P[e + 2]) * hit.nz < 0 && hit.least > .0004 ** 2)
      search(P, corners, (skin.wide ??= [])[near] ??= [...new Set(rings[near].flatMap(f => faces[f]).flatMap(k => fans[k]))], x, y, z);
    const { least, face, u, v, w } = hit;
    let { nx, ny, nz } = hit;
    const l = Math.hypot(nx, ny, nz) || 1, [a, b, c] = faces[face];
    // A triangle in the web belongs to both digits.
    if (region[a] === region[i] || region[b] === region[i] || region[c] === region[i]) continue;
    // The search of its own digit judges a triangle beyond the end of this one.
    if (region[a] !== own && region[b] !== own && region[c] !== own) continue;
    nx /= l; ny /= l; nz /= l;
    const cx = u * P[3 * a] + v * P[3 * b] + w * P[3 * c], cy = u * P[3 * a + 1] + v * P[3 * b + 1] + w * P[3 * c + 1], cz = u * P[3 * a + 2] + v * P[3 * b + 2] + w * P[3 * c + 2];
    const height = (x - cx) * nx + (y - cy) * ny + (z - cz) * nz, gap = height < 0 ? -Math.sqrt(least) : Math.sqrt(least);
    // Skin that looks the same way as the surface has not run into it. It lies
    // past the open end of a digit or behind a fold. So does anything deeper
    // than one step can reach.
    if (gap < -.004 || gap < -.0004 && outward(skin, i, nx, ny, nz) > 0) continue;
    if (gap < reach) visit(i, face, u, v, w, nx, ny, nz, gap);
    else far?.(i, reach);
  }
}

// The same for the nails of one digit. A nail reaches far past its joint, so it
// counts however deep it has gone in.
function probeNails(skin, d, r, reach, visit) {
  const { posed: P, surfaces, nails, rings, corners, link, model } = skin, { chunks, whole } = surfaces[r], boxes = bounds(skin, surfaces[r]), far = Math.max(reach, .008) + .005;
  for (const i of nails[d]) {
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    if (x < whole[0] - far || y < whole[1] - far || z < whole[2] - far || x > whole[3] + far || y > whole[4] + far || z > whole[5] + far) continue;
    let best = far ** 2, near = -1;
    for (let c = 0; c < chunks.length; c++) {
      const k = 6 * c, ex = Math.max(boxes[k] - x, x - boxes[k + 3], 0), ey = Math.max(boxes[k + 1] - y, y - boxes[k + 4], 0), ez = Math.max(boxes[k + 2] - z, z - boxes[k + 5], 0);
      if (ex * ex + ey * ey + ez * ez >= best) continue;
      for (const v of chunks[c]) {
        const q = (P[3 * v] - x) ** 2 + (P[3 * v + 1] - y) ** 2 + (P[3 * v + 2] - z) ** 2;
        // Of its own finger only the first link can come round to it.
        if (q < best && (r !== d || /_01$/.test(model.hinges[link[v]].name))) [best, near] = [q, v];
      }
    }
    if (near < 0) continue;
    search(P, corners, rings[near], x, y, z);
    const { face, u, v, w } = hit, l = Math.hypot(hit.nx, hit.ny, hit.nz) || 1, nx = hit.nx / l, ny = hit.ny / l, nz = hit.nz / l, e = 3 * corners[3 * face];
    const under = (x - P[e]) * nx + (y - P[e + 1]) * ny + (z - P[e + 2]) * nz < 0 && within(skin, i, r), gap = (under ? -1 : 1) * Math.sqrt(hit.least) - NAIL;
    if (gap < reach) visit(i, face, u, v, w, nx, ny, nz, gap);
  }
}

function* probing(skin, samples, surface, reach, visit) {
  const beside = [];
  for (let from = 0; from < samples.length; from += 256) {
    yield;
    probe(skin, samples, surface, reach, visit, undefined, beside, from, Math.min(from + 256, samples.length));
  }
}

// Visit all near contacts of the posed hand. `reach` is the gap to report. A
// survey is kept until the hand moves, and answers any shorter reach as well.
export function contacts(skin, reach, visit, { palm = true } = {}) {
  const found = finish(looking(skin, reach)), { at, values } = found;
  for (let k = 0, end = palm ? found.count : found.digits; k < end; k++) {
    const v = 7 * k;
    if (values[v + 6] < reach) visit(at[2 * k], at[2 * k + 1], values[v], values[v + 1], values[v + 2], values[v + 3], values[v + 4], values[v + 5], values[v + 6]);
  }
}

function* looking(skin, reach) {
  const { members, outer, surfaces } = skin, found = skin.found ??= { pose: -1, reach: 0, count: 0, digits: 0, at: new Uint32Array(2048), values: new Float64Array(7 * 1024) };
  if (found.pose === skin.pose && found.reach >= reach) return found;
  Object.assign(found, { pose: skin.pose, reach, count: 0 });
  const keep = (i, face, ...rest) => {
    const k = found.count++;
    if (7 * k + 7 > found.values.length) for (const [key, Type] of [['at', Uint32Array], ['values', Float64Array]]) {
      const more = new Type(2 * found[key].length);
      more.set(found[key]);
      found[key] = more;
    }
    found.at[2 * k] = i;
    found.at[2 * k + 1] = face;
    for (let j = 0; j < 7; j++) found.values[7 * k + j] = rest[j];
  };
  const apart = (a, b) => {
    bounds(skin, surfaces[a]);
    bounds(skin, surfaces[b]);
    const { whole: p } = surfaces[a], { whole: q } = surfaces[b];
    for (let k = 0; k < 3; k++) if (p[k] - reach > q[3 + k] || q[k] - reach > p[3 + k]) return true;
    return false;
  };
  for (const [a, b] of pairs) {
    if (apart(a, b)) continue;
    yield* probing(skin, members[a], surfaces[b], reach, keep);
    yield* probing(skin, members[b], surfaces[a], reach, keep);
  }
  if (skin.nails) skin.nails.forEach((list, d) => { if (list.length) for (let r = 0; r <= PALM; r++) probeNails(skin, d, r, reach, keep); });
  found.digits = found.count;
  for (let d = 0; d < PALM; d++) if (!apart(d, PALM)) yield* probing(skin, outer[d], surfaces[PALM], reach, keep);
  return found;
}

// Deepest overlap between two digits, and between a digit and the palm. The
// ball of the thumb belongs to the palm up to its last row of triangles.
// Whether the skin of digit `r` closes round a point. Beside a folded joint the
// nearest skin can face away from a point that is outside.
export const within = (skin, i, r) => encloses(skin, r, skin.posed[3 * i], skin.posed[3 * i + 1], skin.posed[3 * i + 2]);
export function encloses(skin, r, x, y, z) {
  const { posed: P, faces, region } = skin, sheet = (skin.sheets ??= [])[r] ??= sheetOf(faces.filter(f => f.some(k => region[k] === r)).flat());
  const { own, corners, far } = sheet;
  // Six faces share a corner: its way to the point is measured once.
  let near = 0;
  for (let k = 0, n = 0; k < own.length; k++, n += 4) {
    const i = own[k], ax = P[i] - x, ay = P[i + 1] - y, az = P[i + 2] - z;
    far[n] = ax; far[n + 1] = ay; far[n + 2] = az;
    far[n + 3] = Math.sqrt(ax * ax + ay * ay + az * az);
    if (far[n + 3] < far[near + 3]) near = n;
  }
  // A point with the whole sheet on one side of it, the side of its nearest corner,
  // sees the sheet in half the sky at most: it is outside, and most points are.
  const ux = far[near], uy = far[near + 1], uz = far[near + 2];
  let n = 0;
  while (n < far.length && far[n] * ux + far[n + 1] * uy + far[n + 2] * uz > 0) n += 4;
  if (n === far.length) return false;
  let sum = 0;
  for (let f = 0; f < corners.length; f += 3) {
    const a = corners[f], b = corners[f + 1], c = corners[f + 2];
    const ax = far[a], ay = far[a + 1], az = far[a + 2], bx = far[b], by = far[b + 1], bz = far[b + 2], cx = far[c], cy = far[c + 1], cz = far[c + 2];
    const A = far[a + 3], B = far[b + 3], C = far[c + 3];
    const up = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    const over = A * B * C + (ax * bx + ay * by + az * bz) * C + (ax * cx + ay * cy + az * cz) * B + (bx * cx + by * cy + bz * cz) * A;
    // Most faces are far off and turn the sum by a small angle: its series is exact to the last digit.
    const t = up / over;
    sum += over > 0 && t < .01 && t > -.01 ? t * (1 - t * t * (1 / 3 - t * t * (.2 - t * t / 7))) : Math.atan2(up, over);
  }
  // Two pi round a point inside, nothing outside, but for the open root.
  return sum > Math.PI;
}
// The corners of a sheet of faces, each once, and the faces by their place in that list.
function sheetOf(flat) {
  const own = [...new Set(flat)], place = new Map(own.map((i, k) => [i, 4 * k]));
  return { own: Int32Array.from(own, i => 3 * i), corners: Int32Array.from(flat, i => place.get(i)), far: new Float64Array(4 * own.length) };
}

// A point deep behind the nearest skin of another digit is in it only if that
// digit closes round it. In a web it often lies beside the folded skin.
const meets = (skin, i, face, gap) => gap > -.0005 || skin.region[i] === PALM || within(skin, i, Math.min(...skin.faces[face].map(f => skin.region[f])));

export function overlap(skin, values) {
  if (values) poseSkin(skin, values);
  const result = { digits: 0, palm: 0, nails: 0, pair: null }, { region, faces, count } = skin;
  contacts(skin, 0, (i, face, u, v, w, nx, ny, nz, gap) => {
    if (i >= count) {
      result.nails = Math.max(result.nails, -gap);
      return;
    }
    const other = Math.min(...faces[face].map(f => region[f])), key = region[i] === PALM || faces[face].some(f => region[f] === PALM) ? 'palm' : 'digits';
    if (-gap > result[key] && meets(skin, i, face, gap)) {
      result[key] = -gap;
      if (key === 'digits') result.pair = DIGITS[region[i]] + '-' + DIGITS[other];
    }
  });
  return result;
}

// A named place on the skin: digit.link.face, or palm. Links are proximal,
// middle and distal, pulp is the full part of the fingertip. Faces are pad, back,
// radial, ulnar, tip and ball: the round end of the pad, on which two digits meet
// when they close a ring. palm@u,v is a spot on the palm: u from the wrist, 0, to
// the knuckle of the middle finger, 1, and v from the knuckle of the little
// finger, -1, to that of the index, 1.
const facing = { pad: [0, 1], back: [0, -1], radial: [1, 0], ulnar: [-1, 0] };
const span = { proximal: .55, middle: .5, distal: .52, pulp: .66, tip: .9 }, ends = { tip: { at: .8, out: [.8, .75] }, ball: { at: .74, out: [.45, 1] } };
export function patch(skin, name) {
  if (skin.patches[name]) return skin.patches[name];
  const { model, rest, members, link, faces, fans } = skin, [, spot] = name.split('palm@'), parts = spot ? ['palm'] : name.split('.');
  const digit = parts[0], place = parts.length === 3 ? parts[1] : 'distal', face = parts.at(-1);
  const wrong = () => new RangeError('Unknown place on the hand ' + name);
  let origin, along, out, candidates;
  if (digit === 'palm') {
    const reach = model.bind.middle_01.p;
    along = model.palm.along.clone();
    out = model.palm.normal.clone();
    origin = reach.clone().multiplyScalar(.62);
    if (spot) {
      const [u, v] = spot.split(',').map(Number), wide = model.bind.index_01.p.clone().sub(model.bind.pinky_01.p).dot(model.palm.radial);
      if (!Number.isFinite(u + v)) throw wrong();
      origin = along.clone().multiplyScalar(u * reach.dot(along)).addScaledVector(model.palm.radial, .5 * v * wide);
    }
    candidates = members[PALM];
  } else {
    if (!DIGITS.includes(digit) || !(place in span) || !(face in facing || face in ends)) throw wrong();
    const chain = model.digits[digit].slice(-3), at = { proximal: 0, middle: 1, distal: 2, pulp: 2 }[place] + (digit === 'thumb' && place === 'proximal' ? 1 : 0);
    const hinge = chain[at], list = members[DIGITS.indexOf(digit)], own = model.hinges.indexOf(hinge);
    along = new Vector3(0, 1, 0).applyQuaternion(hinge.bindQ);
    let length = 0;
    if (at < 2) length = chain[at + 1].bindP.distanceTo(hinge.bindP);
    else for (const i of list) length = Math.max(length, along.x * (rest[3 * i] - hinge.bindP.x) + along.y * (rest[3 * i + 1] - hinge.bindP.y) + along.z * (rest[3 * i + 2] - hinge.bindP.z));
    const [x, z] = facing[face] ?? [0, ends[face].out[1]], radial = -model.sign * x;
    out = new Vector3(radial, ends[face]?.out[0] ?? 0, z).applyQuaternion(hinge.bindQ).normalize();
    origin = hinge.bindP.clone().addScaledVector(along, length * (ends[face]?.at ?? span[place]));
    candidates = list.filter(i => link[i] === own);
  }
  // The triangle hit by the ray from the middle of the link.
  let best = null, reach = -Infinity;
  const own = new Set(candidates), a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
  for (const f of new Set(candidates.flatMap(i => fans[i]))) {
    const ids = faces[f];
    if (!ids.some(i => own.has(i))) continue;
    [a, b, c].forEach((v, k) => v.fromArray(rest, 3 * ids[k]));
    const e = b.clone().sub(a), g = c.clone().sub(a), h = out.clone().cross(g), det = e.dot(h);
    if (Math.abs(det) < 1e-14) continue;
    const s = origin.clone().sub(a), u = s.dot(h) / det, q = s.cross(e), v = out.dot(q) / det, t = g.dot(q) / det;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6 || t < 0 || t < reach) continue;
    reach = t;
    best = { ids, weight: [1 - u - v, u, v] };
  }
  if (!best) throw wrong();
  // Average the normal over the whole pad, single triangles are too coarse.
  origin.addScaledVector(out, reach);
  best.ring = [...new Set(candidates.flatMap(i => fans[i]))].filter(f => {
    const [i, j, k] = faces[f].map(v => 3 * v);
    a.fromArray(rest, i);
    b.fromArray(rest, j);
    c.fromArray(rest, k);
    hit.copy(a).add(b).add(c).divideScalar(3);
    return hit.distanceTo(origin) < .008 && b.sub(a).cross(c.sub(a)).normalize().dot(out) > .3;
  });
  if (!best.ring.length) best.ring = [...new Set(best.ids.flatMap(i => fans[i]))];
  best.name = name;
  return skin.patches[name] = best;
}

export function patchPoint(skin, { ids, weight }, target = new Vector3()) {
  target.set(0, 0, 0);
  ids.forEach((i, k) => {
    target.x += weight[k] * skin.posed[3 * i];
    target.y += weight[k] * skin.posed[3 * i + 1];
    target.z += weight[k] * skin.posed[3 * i + 2];
  });
  return target;
}

export function patchNormal(skin, { ring }, target = new Vector3()) {
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), P = skin.posed;
  target.set(0, 0, 0);
  for (const f of ring) {
    const ids = skin.faces[f];
    a.fromArray(P, 3 * ids[0]);
    target.add(b.fromArray(P, 3 * ids[1]).sub(a).cross(c.fromArray(P, 3 * ids[2]).sub(a)));
  }
  return target.normalize();
}

// How a blended skin point moves with each joint angle.
export function motion(skin, chains, i, scale, J) {
  const { rest, slot, weight, matrices, model } = skin, { hinges } = model, n = hinges.length;
  const x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
  for (let k = 4 * i; k < 4 * i + 4; k++) {
    const w = weight[k] * scale, at = slot[k];
    if (!w || !at) continue;
    const helper = at > n && at <= 2 * n, own = (at - 1) % n, m = matrices[at];
    const px = m[0] * x + m[1] * y + m[2] * z + m[3], py = m[4] * x + m[5] * y + m[6] * z + m[7], pz = m[8] * x + m[9] * y + m[10] * z + m[11];
    for (const h of chains[own]) {
      const { p, turns } = hinges[h], f = w * (helper && h === own ? .5 : 1), rx = px - p.x, ry = py - p.y, rz = pz - p.z;
      for (const { index, line } of turns) {
        const j = 3 * index;
        J[j] += f * (line.y * rz - line.z * ry);
        J[j + 1] += f * (line.z * rx - line.x * rz);
        J[j + 2] += f * (line.x * ry - line.y * rx);
      }
    }
  }
}

function cholesky(A, b, n) {
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i * n + j];
      for (let k = 0; k < j; k++) sum -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = i === j ? Math.sqrt(Math.max(sum, 1e-12)) : sum / A[j * n + j];
    }
  }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) b[i] -= A[i * n + k] * b[k];
    b[i] /= A[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) b[i] -= A[k * n + i] * b[k];
    b[i] /= A[i * n + i];
  }
  return b;
}

// The least-cost step within its limits: quadratic cost, plus stiff one-sided
// springs that only push. Projected Newton with a line search, so a joint that
// touches a limit or a spring on the way is free to leave it again.
const stiffness = 1 / .00008 ** 2;
export function press(A, b, near, low, high, x) {
  const n = x.length, B = new Float64Array(n * n), slope = new Float64Array(n), step = new Float64Array(n), next = new Float64Array(n);
  const held = new Uint8Array(n), pinned = new Uint8Array(n);
  const cost = x => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      let row = .5 * A[i * n + i] * x[i] - b[i];
      for (let j = 0; j < i; j++) row += A[i * n + j] * x[j];
      sum += row * x[i];
    }
    for (const { line, need } of near) {
      let short = need;
      for (let i = 0; i < n; i++) short -= line[i] * x[i];
      if (short > 0) sum += .5 * stiffness * short * short;
    }
    return sum;
  };
  for (let i = 0; i < n; i++) x[i] = Math.max(low[i], Math.min(high[i], 0));
  let now = cost(x);
  for (let pass = 0; pass < 40; pass++) {
    B.set(A);
    for (let i = 0; i < n; i++) {
      slope[i] = -b[i];
      for (let j = 0; j < n; j++) slope[i] += A[i >= j ? i * n + j : j * n + i] * x[j];
    }
    for (const { line, need } of near) {
      let short = need;
      for (let i = 0; i < n; i++) short -= line[i] * x[i];
      if (short <= 0) continue;
      for (let i = 0; i < n; i++) if (line[i]) {
        slope[i] -= stiffness * line[i] * short;
        for (let j = 0; j <= i; j++) B[i * n + j] += stiffness * line[i] * line[j];
      }
    }
    for (let i = 0; i < n; i++) {
      held[i] = pinned[i] || x[i] <= low[i] && slope[i] > 0 || x[i] >= high[i] && slope[i] < 0 ? 1 : 0;
      step[i] = held[i] ? 0 : -slope[i];
    }
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) if (held[i] || held[j]) B[i * n + j] = i === j ? 1 : 0;
    cholesky(B, step, n);
    let size = 1, better = false;
    for (let half = 0; half < 24 && !better; half++, size *= .5) {
      for (let i = 0; i < n; i++) next[i] = Math.max(low[i], Math.min(high[i], x[i] + size * step[i]));
      const cheaper = cost(next);
      if (cheaper < now) {
        better = true;
        const gain = now - cheaper;
        now = cheaper;
        x.set(next);
        if (gain < 1e-7 * (1 + Math.abs(now))) return;
      }
    }
    if (better) {
      pinned.fill(0);
      continue;
    }
    // A joint just short of its limit stops there, and that can turn the rest
    // of the step uphill. Hold it and let the others go on.
    let more = false;
    for (let i = 0; i < n; i++) if (!held[i] && (x[i] + step[i] < low[i] || x[i] + step[i] > high[i])) more = pinned[i] = 1;
    if (!more) return;
  }
}

const DEG = Math.PI / 180;
// How far each joint may leave the wish, one standard deviation in degrees.
const give = { spread: 6, mcp: 13, pip: 13, dip: 13, cup: 7, abduct: 14, flex: 14, roll: 16, ip: 15 };

// One relaxation: keep close to `wish`, bring the goals together, stay apart
// everywhere else. Starts from `values`, so the way in decides who is on top.
// Flesh gives a little: how far two digits, or a digit and the palm, may sink in.
const allowed = { digits: .00045, palm: .0012, object: .0005 }, target = { digits: -.0002, palm: -.0008, object: -.0003 };
export const relax = (...given) => finish(relaxing(...given));
export function* relaxing(skin, values, wish, goals = [], { steps = 10, loose = 1, palm = true, stiff, stride = .03, reach = .005, object, hollow, easy = false, press: { digits = 0, palm: flesh = 0 } = {} } = {}) {
  const { model, region, faces, members, link } = skin, { angles, hinges } = model, n = angles.length;
  const chains = skin.chains ??= hinges.map((_, i) => {
    const chain = [];
    for (let k = i; k >= 0; k = hinges[k].parent) chain.push(k);
    return chain;
  });
  const A = new Float64Array(n * n), b = new Float64Array(n), J = new Float64Array(3 * n), row = new Float64Array(n);
  const pa = new Vector3(), pb = new Vector3(), na = new Vector3(), nb = new Vector3();
  const add = (error, w) => {
    for (let i = 0; i < n; i++) if (row[i]) {
      b[i] += w * row[i] * error;
      for (let j = 0; j <= i; j++) if (row[j]) A[i * n + j] += w * row[i] * row[j];
    }
  };
  const x = new Float64Array(n), low = new Float64Array(n), high = new Float64Array(n), next = new Float64Array(n);
  poseSkin(skin, values);
  yield* looking(skin, 0);
  const start = overlap(skin);
  const sunk = () => {
    let deep = 0;
    if (object) onObject(skin, object.distance, ({ gap }) => { deep = Math.max(deep, -gap); });
    return deep;
  };
  const past = at => Math.max(buried(skin) - .0002, at.nails - NAIL, at.digits - digits - allowed.digits, palm ? at.palm - flesh - allowed.palm : 0, sunk() - allowed.object);
  let largest = 0, depth = past(start);
  for (let step = 0; step < steps; step++) {
    yield;
    A.fill(0);
    b.fill(0);
    angles.forEach((a, i) => {
      const w = 1 / ((stiff?.[i] ?? 1) * loose * (hollow && a.control === 'cup' ? 3 : give[a.control]) * DEG) ** 2;
      A[i * n + i] += w + 4;
      b[i] += w * (wish[i] - values[i]);
    });
    // The outer two joints of a finger share a tendon.
    for (const digit of FINGERS) {
      const p = model.find[digit + '.pip'], d = model.find[digit + '.dip'], w = 1 / (14 * DEG) ** 2;
      row.fill(0);
      row[d.index] = 1;
      row[p.index] = -.6;
      add(wish[d.index] - values[d.index] - .6 * (wish[p.index] - values[p.index]), w);
    }
    // A closing hand hollows from its outer edge: the bone behind the ring
    // finger follows the one behind the little finger, and never sinks alone.
    const { 'ring.cup': ringCup, 'pinky.cup': pinkyCup } = model.find;
    if (hollow && ringCup && pinkyCup) {
      row.fill(0);
      row[ringCup.index] = 1;
      row[pinkyCup.index] = -.4;
      add(wish[ringCup.index] - values[ringCup.index] - .4 * (wish[pinkyCup.index] - values[pinkyCup.index]), 1 / (1.5 * DEG) ** 2);
    }
    // Neighbours are tied together at the knuckles and slide side by side
    // before one climbs over the other.
    for (const [one, two] of [['index', 'middle'], ['middle', 'ring'], ['ring', 'pinky']]) for (const control of ['mcp', 'pip']) {
      const p = model.find[one + '.' + control], q = model.find[two + '.' + control];
      row.fill(0);
      row[p.index] = 1;
      row[q.index] = -1;
      add(wish[p.index] - values[p.index] - wish[q.index] + values[q.index], 1 / (5 * DEG) ** 2);
    }
    // Turn a patch with normal `na` to look against `nb`, the normal of another
    // patch of the hand or of the wall it rests on.
    const spin = (ids, cross, sense) => {
      const at = skin.link[ids.find(i => skin.link[i] >= 0) ?? ids[0]];
      if (at >= 0) for (const h of chains[at]) for (const { index, line } of hinges[h].turns) row[index] += sense * line.dot(cross);
    };
    const oppose = (ids, na, nb, weight, others) => {
      const cross = na.clone().cross(nb).negate(), size = cross.length(), angle = Math.atan2(size, -na.dot(nb));
      if (size < 1e-6) return;
      cross.multiplyScalar(1 / size);
      row.fill(0);
      spin(ids, cross, 1);
      if (others) spin(others, cross, -1);
      add(Math.min(angle, .6), weight);
    };
    for (const goal of goals) {
      const first = goal.first ??= patch(skin, goal.a), second = goal.second ??= patch(skin, goal.b);
      patchPoint(skin, first, pa);
      patchPoint(skin, second, pb);
      patchNormal(skin, first, na);
      patchNormal(skin, second, nb);
      const gap = goal.gap ?? 0, w = (goal.weight ?? 1) / .0006 ** 2;
      J.fill(0);
      first.ids.forEach((i, k) => motion(skin, chains, i, first.weight[k], J));
      second.ids.forEach((i, k) => motion(skin, chains, i, -second.weight[k], J));
      const error = pb.clone().addScaledVector(nb, gap).sub(pa).toArray(), tangent = goal.slide ?? 1;
      const normal = nb.toArray();
      const along = error[0] * normal[0] + error[1] * normal[1] + error[2] * normal[2];
      for (let j = 0; j < n; j++) row[j] = J[3 * j] * normal[0] + J[3 * j + 1] * normal[1] + J[3 * j + 2] * normal[2];
      add(along, w);
      for (let k = 0; k < 3; k++) {
        for (let j = 0; j < n; j++) row[j] = J[3 * j + k] - normal[k] * (J[3 * j] * normal[0] + J[3 * j + 1] * normal[1] + J[3 * j + 2] * normal[2]);
        add(error[k] - along * normal[k], w * tangent * tangent * .25);
      }
      if (goal.face !== 0) oppose(first.ids, na, nb, (goal.face ?? 1) / (9 * DEG) ** 2, second.ids);
    }
    // Digits that hold the object rest their nearest skin on it. A pad with a
    // place of its own goes there, exactly along the normal, roughly across it.
    // Fingers that go round a bar rest their middle part on it too.
    for (const d of object?.held ?? []) for (const part of object.round && DIGITS[d] !== 'thumb' ? ['_02', '_03'] : ['_03']) {
      let best = null;
      for (const i of members[d]) if (hinges[link[i]].name.endsWith(part)) {
        const { gap, normal } = object.distance(skin.posed, 3 * i);
        if (!best || gap < best.gap) best = { gap, normal, i };
      }
      J.fill(0);
      motion(skin, chains, best.i, 1, J);
      for (let j = 0; j < n; j++) row[j] = J[3 * j] * best.normal[0] + J[3 * j + 1] * best.normal[1] + J[3 * j + 2] * best.normal[2];
      add(target.object - best.gap, 1 / .0008 ** 2);
    }
    for (const { place, point, normal, slide = 1, face = 0 } of object?.spots ?? []) {
      const spot = patch(skin, place), miss = pb.copy(point).sub(patchPoint(skin, spot, pa));
      J.fill(0);
      spot.ids.forEach((i, k) => motion(skin, chains, i, spot.weight[k], J));
      const along = miss.dot(normal);
      for (let j = 0; j < n; j++) row[j] = J[3 * j] * normal.x + J[3 * j + 1] * normal.y + J[3 * j + 2] * normal.z;
      add(along, 1 / .0008 ** 2);
      miss.addScaledVector(normal, -along);
      for (let k = 0; k < 3; k++) {
        const out = normal.getComponent(k);
        for (let j = 0; j < n; j++) row[j] = J[3 * j + k] - out * (J[3 * j] * normal.x + J[3 * j + 1] * normal.y + J[3 * j + 2] * normal.z);
        add(miss.getComponent(k), 1 / (.004 * slide) ** 2);
      }
      // A pad can also be asked to lie flat on its place, or it touches with
      // a corner of the nail.
      if (face) oppose(spot.ids, patchNormal(skin, spot, na), normal, face / (9 * DEG) ** 2);
    }
    for (let i = 0; i < n; i++) {
      low[i] = Math.max(-stride, angles[i].low - values[i]);
      high[i] = Math.min(stride, easy ? Math.max(0, angles[i].easy - values[i]) : angles[i].high - values[i]);
    }
    // Everything that could meet during this step, as gap + row . x >= skinGap.
    // A contact is a plane for the length of a step. Where the skin turns away
    // from its plane, add the plane found at the far end and solve again.
    const near = [];
    const meet = (reach, from) => {
      onObject(skin, object.distance, ({ gap, normal }, a, b) => {
        if (gap > reach) return;
        J.fill(0);
        motion(skin, chains, a, .5, J);
        motion(skin, chains, b, .5, J);
        const line = new Float64Array(n);
        let travelled = 0;
        for (let j = 0; j < n; j++) {
          line[j] = J[3 * j] * normal[0] + J[3 * j + 1] * normal[1] + J[3 * j + 2] * normal[2];
          if (from) travelled += line[j] * from[j];
        }
        near.push({ line, need: Math.min(target.object - gap, .004) + travelled });
      });
    };
    const gather = (reach, from) => contacts(skin, reach, (i, face, u, v, w, nx, ny, nz, gap) => {
      if (!meets(skin, i, face, gap)) return;
      J.fill(0);
      motion(skin, chains, i, 1, J);
      const [a, bb, c] = faces[face], line = new Float64Array(n);
      motion(skin, chains, a, -u, J);
      motion(skin, chains, bb, -v, J);
      motion(skin, chains, c, -w, J);
      let travelled = 0;
      for (let j = 0; j < n; j++) {
        line[j] = J[3 * j] * nx + J[3 * j + 1] * ny + J[3 * j + 2] * nz;
        if (from) travelled += line[j] * from[j];
      }
      near.push({ line, need: Math.min((i >= skin.count ? 0 : region[i] === PALM || faces[face].some(f => region[f] === PALM) ? target.palm - flesh : target.digits - digits) - gap, .004) + travelled });
    }, { palm });
    crossCores(skin, .01, (i, a, j, b, normal, gap) => {
      const line = new Float64Array(n);
      for (const [end, point, sense] of [[i, a, 1], [j, b, -1]]) for (const h of chains[end]) {
        const arm = pa.copy(point).sub(hinges[h].p).cross(normal);
        for (const { index, line: turn } of hinges[h].turns) line[index] += sense * turn.dot(arm);
      }
      near.push({ line, need: Math.min(-gap, .004) });
    });
    gather(reach);
    if (object) meet(reach);
    let scale = 1, reached = Infinity;
    for (let trial = 0; trial < 9; trial++) {
      press(A, b, near, low, high, x);
      if (trial > 4) scale *= .5;
      for (let i = 0; i < n; i++) next[i] = values[i] + scale * x[i];
      poseSkin(skin, next);
      // The next step starts from here and looks as far as `reach`.
      contacts(skin, reach, () => {});
      reached = past(overlap(skin));
      if (reached <= Math.max(depth, 0)) break;
      if (trial < 4) {
        gather(.0005, x);
        if (object) meet(.0005, x);
      }
    }
    if (reached > Math.max(depth, 0)) break;
    depth = reached;
    largest = 0;
    for (let i = 0; i < n; i++) {
      largest = Math.max(largest, Math.abs(next[i] - values[i]));
      values[i] = next[i];
    }
    if (largest < 2e-4) break;
  }
  poseSkin(skin, values);
  return values;
}

// Stored angles suit the body they were found on. The fingers of a body with
// other proportions or more flesh move apart until its own skin has room, and
// the pads of `goals` meet again.
const fits = new WeakMap(), alike = .0005;
export const fitDigits = (...given) => finish(fitting(...given));
function* fitting(model, name, values, goals = [], stored = true) {
  const nails = anyLongNails(model.skeleton, model.side);
  if (stored && !nails && !(nearestHand(model, () => true)?.difference > alike)) return values;
  if (!fits.has(model)) fits.set(model, new Map());
  const own = fits.get(model), known = own.get(name);
  if (known?.from.every((value, i) => value === values[i])) return known.to;
  const skin = yield* measured(model.skeleton, model.side), to = Float64Array.from(values);
  if (!skin?.members.every(list => list.length)) goals = null;
  else if (!goals.length) {
    yield;
    poseSkin(skin, values);
    yield* looking(skin, 0);
    const deep = overlap(skin);
    if (deep.digits <= allowed.digits && !(nails && deep.nails > NAIL)) goals = null;
  }
  if (goals) {
    yield* relaxing(skin, to, values, goals.map(goal => ({ ...goal })), { steps: 20, loose: goals.length ? 1.8 : 1 });
  }
  own.set(name, { from: Float64Array.from(values), to });
  return to;
}

// The hanging hand of one figure, at once or in short steps.
export const restingHand = model => finish(restingSteps(model));
export const restingSteps = model => fitting(model, 'relaxed', restingAngles(model), [], !ownRestingHands(model.skeleton));
