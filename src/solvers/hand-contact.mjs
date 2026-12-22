// Contact between the digits of one hand and its palm, measured on the figure's
// own skin. The solver bends the joints within their limits until the asked
// patches meet and nothing else overlaps. Lengths are in metres at bind scale.
import { Matrix4, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { DIGITS, FINGERS, handModel } from '../shared/hand-model.mjs';

const PALM = DIGITS.length;
const cache = new WeakMap();
// Digits that can touch, and the palm for the outer links.
const pairs = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3], [3, 4], [1, 3], [2, 4]];

function fitted({ geometry, morphTargetInfluences = [] }) {
  const position = geometry.userData.fullPosition ?? geometry.attributes.position, out = new Float64Array(position.count * 3);
  for (let i = 0; i < out.length; i++) out[i] = position.getComponent(Math.floor(i / 3), i % 3);
  (geometry.morphAttributes.position ?? []).forEach((target, m) => {
    const weight = morphTargetInfluences[m];
    if (weight) for (let i = 0; i < out.length; i++) out[i] += weight * target.getComponent(Math.floor(i / 3), i % 3);
  });
  return out;
}

export function handSkin(skeleton, side) {
  const s = side[0];
  let pair = cache.get(skeleton);
  if (!pair) cache.set(skeleton, pair = {});
  if (pair[s] === undefined) {
    const mesh = contactSurfaces.get(skeleton)?.find(m => m.material.name === 'Human_skin'), model = handModel(skeleton, side);
    pair[s] = mesh && model.complete ? build(model, mesh) : null;
  }
  return pair[s];
}

const web = .014;
function build(model, mesh) {
  const { geometry } = mesh, { skinIndex, skinWeight } = geometry.attributes, points = fitted(mesh);
  // Slots: the hand itself, then every joint, then every half-rotation helper.
  const slots = new Map([[model.skeleton.bones.indexOf(model.hand), 0]]), n = model.hinges.length;
  model.hinges.forEach((h, i) => {
    slots.set(h.index, 1 + i);
    if (h.helperIndex !== undefined) slots.set(h.helperIndex, 1 + n + i);
  });
  const lower = model.skeleton.bones.findIndex(b => b.name === 'lowerarm_' + model.side);
  slots.set(lower, 0);
  const toHand = model.toHand.clone().multiply(mesh.bindMatrix), p = new Vector3();
  const weld = new Map(), ids = new Int32Array(points.length / 3).fill(-1);
  const position = [], slot = [], weight = [], region = [], link = [], sources = [];
  for (let i = 0; i < ids.length; i++) {
    let own = 0;
    for (let k = 0; k < 4; k++) if (slots.get(skinIndex.getComponent(i, k)) > 0 || skinIndex.getComponent(i, k) === model.skeleton.bones.indexOf(model.hand)) own += skinWeight.getComponent(i, k);
    if (own < .5) continue;
    p.fromArray(points, 3 * i).applyMatrix4(toHand);
    const key = [p.x, p.y, p.z].map(v => Math.round(v * 1e6)).join();
    if (weld.has(key)) {
      ids[i] = weld.get(key);
      continue;
    }
    const id = region.length;
    weld.set(key, id);
    ids[i] = id;
    sources.push(i);
    position.push(p.x, p.y, p.z);
    const share = new Float64Array(PALM), links = new Float64Array(n + 1);
    for (let k = 0; k < 4; k++) {
      const at = slots.get(skinIndex.getComponent(i, k)) ?? 0, w = skinWeight.getComponent(i, k);
      slot.push(at);
      weight.push(w);
      if (!at) continue;
      const helper = at > n, hinge = model.hinges[(at - 1) % n];
      const root = hinge.parent < 0 || model.hinges[hinge.parent].name.endsWith('_metacarpal');
      if (hinge.name.endsWith('_metacarpal') || hinge.name === 'thumb_01') continue;
      share[DIGITS.indexOf(hinge.digit)] += helper && root ? .5 * w : w;
      links[(at - 1) % n] += helper ? .5 * w : w;
      if (helper && !root) links[hinge.parent] += .5 * w;
    }
    const digit = share.indexOf(Math.max(...share));
    region.push(share[digit] > .5 ? digit : PALM);
    link.push(share[digit] > .5 ? links.indexOf(Math.max(...links)) : -1);
  }
  const { array } = geometry.userData.fullIndex ?? geometry.index, faces = [], seen = new Set();
  for (let k = 0; k < array.length; k += 3) {
    const f = [ids[array[k]], ids[array[k + 1]], ids[array[k + 2]]];
    if (f.some(i => i < 0) || new Set(f).size < 3) continue;
    const key = f.slice().sort((a, b) => a - b).join();
    if (!seen.has(key)) faces.push(f);
    seen.add(key);
  }
  const count = region.length;
  const fans = Array.from({ length: count }, () => []);
  faces.forEach((f, i) => f.forEach(v => fans[v].push(i)));
  const members = Array.from({ length: PALM + 1 }, (_, r) => region.flatMap((v, i) => v === r ? [i] : []));
  // Skin next to a web touches its neighbour already. Leave out what lies
  // within a few millimetres of the other region at rest.
  const rest = Float64Array.from(position);
  const outer = members.map((list, r) => r === PALM ? [] : list.filter(i => /_03$/.test(model.hinges[link[i]].name) || r && /_02$/.test(model.hinges[link[i]].name)));
  const joined = new Set();
  faces.forEach(f => {
    for (const a of f) for (const b of f) if (region[a] !== region[b]) joined.add(a).add(b);
  });
  for (const i of [...joined]) for (const f of fans[i]) for (const j of faces[f]) joined.add(j);
  // The flesh beside a web folds with it, so it says nothing about two fingers
  // running into each other.
  const palmSkin = members[PALM].map(i => 3 * i);
  for (let r = 1; r < PALM; r++) for (const i of members[r]) if (!joined.has(i)) for (const j of palmSkin)
    if ((rest[3 * i] - rest[j]) ** 2 + (rest[3 * i + 1] - rest[j + 1]) ** 2 + (rest[3 * i + 2] - rest[j + 2]) ** 2 < web * web) {
      joined.add(i);
      break;
    }
  const skin = { model, mesh, count, rest, slot: Uint8Array.from(slot), weight: Float64Array.from(weight), region, link, faces, fans, members, outer,
    joined, sources, ids, posed: new Float64Array(3 * count), matrices: Array.from({ length: 1 + 2 * n }, () => new Float64Array(12)),
    inverse: [], size: model.bind.middle_01.p.length() };
  const m = new Matrix4(), one = new Vector3(1, 1, 1);
  for (const h of model.hinges) skin.inverse.push(m.compose(h.bindP, h.bindQ, one).invert().clone());
  skin.patches = {};
  return skin;
}

// Joint matrices from the bind pose to the solved pose, as rows of three.
const work = new Matrix4(), one = new Vector3(1, 1, 1);
function store(target, matrix) {
  const e = matrix.elements;
  for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) target[4 * r + c] = e[4 * c + r];
}
const identity = new Matrix4();
export function poseSkin(skin, values) {
  const { model, matrices, inverse, posed, rest, slot, weight, count } = skin, n = model.hinges.length;
  model.solve(values);
  store(matrices[0], identity);
  model.hinges.forEach((h, i) => {
    store(matrices[1 + i], work.compose(h.p, h.q, one).multiply(inverse[i]));
    if (h.helperIndex === undefined) return;
    const up = h.parent < 0 ? null : model.hinges[h.parent], { half, rest: r, local } = h, s = r.dot(local) < 0 ? -1 : 1;
    half.set(r.x + s * local.x, r.y + s * local.y, r.z + s * local.z, r.w + s * local.w).normalize();
    if (up) half.premultiply(up.q);
    store(matrices[1 + n + i], work.compose(h.p, half, one).multiply(inverse[i]));
  });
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
const bary = [0, 0, 0];
function closest(P, a, b, c, px, py, pz) {
  const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
  const abx = P[3 * b] - ax, aby = P[3 * b + 1] - ay, abz = P[3 * b + 2] - az;
  const acx = P[3 * c] - ax, acy = P[3 * c + 1] - ay, acz = P[3 * c + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  const set = (u, v, w) => { bary[0] = u; bary[1] = v; bary[2] = w; };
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

const grown = .0025;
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
const boxA = new Float64Array(6), boxB = new Float64Array(6);

// Every sample of one surface that lies closer than `reach` to the other, with
// the signed gap (negative inside), the normal and the triangle it belongs to.
function probe(skin, samples, surface, reach, visit, far) {
  const P = skin.posed, { fans, faces, rest } = skin;
  box(P, surface, boxB);
  for (const i of samples) {
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    if (x < boxB[0] - reach || y < boxB[1] - reach || z < boxB[2] - reach || x > boxB[3] + reach || y > boxB[4] + reach || z > boxB[5] + reach) continue;
    let best = Infinity, near = -1;
    for (let k = 0; k < surface.length; k++) {
      const j = 3 * surface[k], dx = P[j] - x, dy = P[j + 1] - y, dz = P[j + 2] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < best) {
        best = d;
        near = surface[k];
      }
    }
    if (best > (reach + .009) ** 2) continue;
    if (far) {
      const a = 3 * i, b = 3 * near;
      if (Math.hypot(rest[a] - rest[b], rest[a + 1] - rest[b + 1], rest[a + 2] - rest[b + 2]) < far) continue;
    }
    let least = Infinity, face = -1, u = 0, v = 0, w = 0, nx = 0, ny = 0, nz = 0;
    for (const f of fans[near]) {
      const [a, b, c] = faces[f];
      closest(P, a, b, c, x, y, z);
      const [p, q, r] = bary;
      const cx = p * P[3 * a] + q * P[3 * b] + r * P[3 * c], cy = p * P[3 * a + 1] + q * P[3 * b + 1] + r * P[3 * c + 1], cz = p * P[3 * a + 2] + q * P[3 * b + 2] + r * P[3 * c + 2];
      const d = (cx - x) ** 2 + (cy - y) ** 2 + (cz - z) ** 2;
      if (d > least + 1e-12) continue;
      const abx = P[3 * b] - P[3 * a], aby = P[3 * b + 1] - P[3 * a + 1], abz = P[3 * b + 2] - P[3 * a + 2];
      const acx = P[3 * c] - P[3 * a], acy = P[3 * c + 1] - P[3 * a + 1], acz = P[3 * c + 2] - P[3 * a + 2];
      let mx = aby * acz - abz * acy, my = abz * acx - abx * acz, mz = abx * acy - aby * acx;
      const l = Math.hypot(mx, my, mz) || 1;
      mx /= l; my /= l; mz /= l;
      if (d < least - 1e-12) {
        least = d; face = f; u = p; v = q; w = r; nx = mx; ny = my; nz = mz;
      } else {
        nx += mx; ny += my; nz += mz;
      }
    }
    const l = Math.hypot(nx, ny, nz) || 1, [a, b, c] = faces[face];
    nx /= l; ny /= l; nz /= l;
    const cx = u * P[3 * a] + v * P[3 * b] + w * P[3 * c], cy = u * P[3 * a + 1] + v * P[3 * b + 1] + w * P[3 * c + 1], cz = u * P[3 * a + 2] + v * P[3 * b + 2] + w * P[3 * c + 2];
    const height = (x - cx) * nx + (y - cy) * ny + (z - cz) * nz, gap = height < 0 ? -Math.sqrt(least) : Math.sqrt(least);
    if (gap < reach) visit(i, face, u, v, w, nx, ny, nz, gap);
  }
}

// Visit all near contacts of the posed hand. `reach` is the gap to report.
export function contacts(skin, reach, visit, { palm = true } = {}) {
  const { members, outer, joined } = skin, P = skin.posed;
  const loose = skin.loose ??= members.map(list => list.filter(i => !joined.has(i)));
  const boxes = members.map(list => box(P, list, new Float64Array(6)));
  const apart = (a, b) => { for (let k = 0; k < 3; k++) if (boxes[a][k] - reach > boxes[b][3 + k] || boxes[b][k] - reach > boxes[a][3 + k]) return true; return false; };
  for (const [a, b] of pairs) {
    if (apart(a, b)) continue;
    probe(skin, loose[a], members[b], reach, visit);
    probe(skin, loose[b], members[a], reach, visit);
  }
  if (palm) for (let d = 0; d < PALM; d++) if (!apart(d, PALM)) probe(skin, outer[d], members[PALM], reach, visit, .02);
}

// Deepest overlap between two digits, and between a digit and the palm.
export function overlap(skin, values) {
  if (values) poseSkin(skin, values);
  const result = { digits: 0, palm: 0, pair: null }, { region, faces } = skin;
  contacts(skin, 0, (i, face, u, v, w, nx, ny, nz, gap) => {
    const other = Math.min(...faces[face].map(f => region[f])), key = region[i] === PALM || other === PALM || faces[face].every(f => region[f] === PALM) ? 'palm' : 'digits';
    if (-gap > result[key]) {
      result[key] = -gap;
      if (key === 'digits') result.pair = DIGITS[region[i]] + '-' + DIGITS[other];
    }
  });
  return result;
}

// A named place on the skin: digit.link.face, or palm. Links are proximal,
// middle and distal, faces are pad, back, radial, ulnar and tip.
const facing = { pad: [0, 1], back: [0, -1], radial: [1, 0], ulnar: [-1, 0] };
const span = { proximal: .55, middle: .5, distal: .52, tip: .9 };
export function patch(skin, name) {
  if (skin.patches[name]) return skin.patches[name];
  const { model, rest, members, link, faces, fans } = skin, parts = name.split('.');
  const digit = parts[0], place = parts.length === 3 ? parts[1] : 'distal', face = parts.at(-1);
  const wrong = () => new RangeError('Unknown place on the hand ' + name);
  let origin, along, out, candidates;
  if (digit === 'palm') {
    const reach = model.bind.middle_01.p;
    along = model.palm.along.clone();
    out = model.palm.normal.clone();
    origin = reach.clone().multiplyScalar(.62);
    candidates = members[PALM];
  } else {
    if (!DIGITS.includes(digit) || !(place in span) || !(face in facing || face === 'tip')) throw wrong();
    const chain = model.digits[digit].slice(-3), at = { proximal: 0, middle: 1, distal: 2 }[place] + (digit === 'thumb' && place === 'proximal' ? 1 : 0);
    const hinge = chain[at], list = members[DIGITS.indexOf(digit)], own = model.hinges.indexOf(hinge);
    along = new Vector3(0, 1, 0).applyQuaternion(hinge.bindQ);
    let length = 0;
    if (at < 2) length = chain[at + 1].bindP.distanceTo(hinge.bindP);
    else for (const i of list) length = Math.max(length, along.x * (rest[3 * i] - hinge.bindP.x) + along.y * (rest[3 * i + 1] - hinge.bindP.y) + along.z * (rest[3 * i + 2] - hinge.bindP.z));
    const [x, z] = facing[face] ?? [0, .75], radial = -model.sign * x;
    out = new Vector3(radial, face === 'tip' ? .8 : 0, z).applyQuaternion(hinge.bindQ).normalize();
    origin = hinge.bindP.clone().addScaledVector(along, length * (face === 'tip' ? .8 : span[place]));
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
  // Average the normal over the ring, a single triangle is too coarse.
  best.ring = [...new Set(best.ids.flatMap(i => fans[i]))];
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
    const helper = at > n, own = (at - 1) % n, m = matrices[at];
    const px = m[0] * x + m[1] * y + m[2] * z + m[3], py = m[4] * x + m[5] * y + m[6] * z + m[7], pz = m[8] * x + m[9] * y + m[10] * z + m[11];
    for (const h of chains[own]) {
      const { p, controls } = hinges[h], f = w * (helper && h === own ? .5 : 1), rx = px - p.x, ry = py - p.y, rz = pz - p.z;
      for (const { index, line } of controls) {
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
function press(A, b, near, low, high, x) {
  const n = x.length, B = new Float64Array(n * n), slope = new Float64Array(n), step = new Float64Array(n), next = new Float64Array(n);
  const held = new Uint8Array(n);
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
      held[i] = x[i] <= low[i] && slope[i] > 0 || x[i] >= high[i] && slope[i] < 0 ? 1 : 0;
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
    if (!better) return;
  }
}

const DEG = Math.PI / 180;
// How far each joint may leave the wish, one standard deviation in degrees.
const give = { spread: 10, mcp: 13, pip: 13, dip: 13, cup: 7, abduct: 14, flex: 14, roll: 16, ip: 15 };

// One relaxation: keep close to `wish`, bring the goals together, stay apart
// everywhere else. Starts from `values`, so the way in decides who is on top.
const allowed = .00025;
export function relax(skin, values, wish, goals = [], { steps = 10, skinGap = -.0001, loose = 1, palm = true, stiff, stride = .03, reach = .005 } = {}) {
  const { model, region, faces } = skin, { angles, hinges } = model, n = angles.length;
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
  const start = overlap(skin);
  let largest = 0, depth = Math.max(start.digits, palm ? start.palm : 0);
  for (let step = 0; step < steps; step++) {
    A.fill(0);
    b.fill(0);
    angles.forEach((a, i) => {
      const w = 1 / ((stiff?.[i] ?? 1) * loose * give[a.control] * DEG) ** 2;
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
    // Neighbours are tied together at the knuckles and slide side by side
    // before one climbs over the other.
    for (const [one, two] of [['index', 'middle'], ['middle', 'ring'], ['ring', 'pinky']]) for (const control of ['mcp', 'pip']) {
      const p = model.find[one + '.' + control], q = model.find[two + '.' + control];
      row.fill(0);
      row[p.index] = 1;
      row[q.index] = -1;
      add(wish[p.index] - values[p.index] - wish[q.index] + values[q.index], 1 / (5 * DEG) ** 2);
    }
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
      // Turn the two pads to face each other.
      const face = (goal.face ?? 1) / (9 * DEG) ** 2;
      if (face) {
        const cross = na.clone().cross(nb).negate(), size = cross.length(), angle = Math.atan2(size, -na.dot(nb));
        if (size > 1e-6) {
          cross.multiplyScalar(1 / size);
          row.fill(0);
          const spin = (ids, sense) => {
            const at = skin.link[ids.find(i => skin.link[i] >= 0) ?? ids[0]];
            if (at >= 0) for (const h of chains[at]) for (const { index, line } of hinges[h].controls) row[index] += sense * line.dot(cross);
          };
          spin(first.ids, 1);
          spin(second.ids, -1);
          add(Math.min(angle, .6), face);
        }
      }
    }
    // Everything that could meet during this step, as gap + row . x >= skinGap.
    const near = [];
    contacts(skin, reach, (i, face, u, v, w, nx, ny, nz, gap) => {
      J.fill(0);
      motion(skin, chains, i, 1, J);
      const [a, bb, c] = faces[face], line = new Float64Array(n);
      motion(skin, chains, a, -u, J);
      motion(skin, chains, bb, -v, J);
      motion(skin, chains, c, -w, J);
      for (let j = 0; j < n; j++) line[j] = J[3 * j] * nx + J[3 * j + 1] * ny + J[3 * j + 2] * nz;
      near.push({ line, need: Math.min(skinGap - gap, .004) });
    }, { palm });
    for (let i = 0; i < n; i++) {
      low[i] = Math.max(-stride, angles[i].low - values[i]);
      high[i] = Math.min(stride, angles[i].high - values[i]);
    }
    press(A, b, near, low, high, x);
    // The contacts are planes for the length of a step. Where the skin turns
    // away from its plane, take a shorter step rather than run into it.
    let scale = 1, reached = Infinity;
    for (let half = 0; half < 5; half++, scale *= .5) {
      for (let i = 0; i < n; i++) next[i] = values[i] + scale * x[i];
      poseSkin(skin, next);
      const { digits, palm: hollow } = overlap(skin);
      reached = Math.max(digits, palm ? hollow : 0);
      if (reached <= Math.max(depth, allowed)) break;
    }
    if (reached > Math.max(depth, allowed)) break;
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
