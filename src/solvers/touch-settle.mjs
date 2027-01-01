// Lay a hand on a surface: move the wrist and bend the digits within their
// limits until the asked patches meet the asked points, the other digits lie
// down or stay above, and nothing sinks in. The surface comes from
// worn-surface.mjs. Metres at the size of the base, in the surface's space.
import { Quaternion, Vector3 } from 'three';
import { DIGITS } from '../shared/hand-model.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { bary, closest, covered, crossed, found, inside, nearest } from '../shared/worn-surface.mjs';
import { contacts, cornerAngle, crossCores, motion, patch, patchNormal, patchPoint, poseSkin, press, within as sits } from '../shared/hand-contact.mjs';

const DEG = Math.PI / 180;
// Standard deviations: joints in degrees, the wrist in metres and degrees.
const give = { spread: 5, mcp: 12, pip: 12, dip: 10, cup: 7, abduct: 10, flex: 10, roll: 12, ip: 12 };
const SHIFT = .1; // one unit of a wrist variable is 0.1 m
const lead = 6;

const chainsOf = skin => skin.chains ??= skin.model.hinges.map((_, i) => {
  const chain = [];
  for (let k = i; k >= 0; k = skin.model.hinges[k].parent) chain.push(k);
  return chain;
});

const p = new Vector3(), n = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3();

// Cloth may end beside a point, so only a look along `out` tells if it covers it.
// The skin of a hand closes round every finger.
const under = ({ out, closed }, part, x, y, z) => (closed && part.kind === 'skin' ? inside : covered)(part, x, y, z, out);

// Every place where hand and surface are closer than `reach`, both ways round.
// visit(part, gap, normal, point, hand, vertex, off) with the normal pointing out of
// the surface and `hand` as [vertex, weight] pairs. `vertex` is the point of the
// surface, or -1 where a point of the hand meets the face in `found`. `off` is how far
// off it is, below zero inside, and endless for a point that cannot be inside: it is well beside
// the part, or has moved less than it was away.
export const meet = (...given) => finish(meeting(...given));
// The same in short steps.
export function* meeting(skin, parts, at, reach, visit) {
  const P = skin.posed, { q, p: o } = at, box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const W = skin.placed ??= new Float64Array(3 * skin.count);
  for (let i = 0; i < skin.count; i++) {
    p.fromArray(P, 3 * i).applyQuaternion(q).add(o).toArray(W, 3 * i);
    for (let k = 0; k < 3; k++) {
      box[k] = Math.min(box[k], W[3 * i + k]);
      box[3 + k] = Math.max(box[3 + k], W[3 * i + k]);
    }
  }
  for (const part of parts) {
    if (part.kind === 'hair') continue;
    const B = part.box ??= bounds(part), far = reach + .012;
    if ([0, 1, 2].some(k => B[k] - far > box[3 + k] || box[k] - far > B[3 + k])) continue;
    // A point that was far from the surface and has moved little is still far.
    let free = part.free?.get(skin);
    if (!free) (part.free ??= new Map()).set(skin, free = { at: new Float64Array(3 * skin.count), far: new Float64Array(skin.count), face: new Int32Array(skin.count).fill(-1), near: new Map() });
    yield;
    for (let i = 0; i < skin.count; i++) {
      if (i % 64 === 63) yield;
      const x = W[3 * i], y = W[3 * i + 1], z = W[3 * i + 2], u = x - free.at[3 * i], v = y - free.at[3 * i + 1], w = z - free.at[3 * i + 2];
      const rest = free.far[i] - reach, moved = u * u + v * v + w * w, outside = moved < free.far[i] ** 2;
      if (rest > 0 && moved < rest * rest) continue;
      if (x < B[0] - far || y < B[1] - far || z < B[2] - far || x > B[3] + far || y > B[4] + far || z > B[5] + far) continue;
      const hit = nearest(part, x, y, z, .02, free.face[i]);
      if (hit) free.face[i] = found.face;
      free.far[i] = hit && found.gap < 0 ? 0 : found.far;
      free.at[3 * i] = x; free.at[3 * i + 1] = y; free.at[3 * i + 2] = z;
      if (!hit) continue;
      if (found.gap >= reach) continue;
      if (found.gap < -.0014) {
        // The far side of a thin part, or behind a sheet that ends here, such as
        // a fingertip in an open collar. Less than this is flesh that gives way.
        if (part.kind === 'hard' && found.gap < -.005) continue;
        const { gap, nx, ny, nz } = found;
        if (parts.out && !under(parts, part, x, y, z)) continue;
        n.set(nx, ny, nz);
        visit(part, gap, n, p.set(x, y, z), [[i, 1]], -1, outside || beside(B, x, y, z, .012) ? Infinity : gap);
        continue;
      }
      n.set(found.nx, found.ny, found.nz);
      visit(part, found.gap, n, p.set(x, y, z), [[i, 1]], -1, outside || beside(B, x, y, z, .012) ? Infinity : found.gap < 0 ? found.gap : found.far);
    }
    // Points of the surface inside the hand: a rim, an ear, a nose.
    yield* surfaceInHand(skin, W, part, box, Math.min(reach, .003), free.near, visit);
  }
}

const beside = (box, x, y, z, by) => x < box[0] - by || y < box[1] - by || z < box[2] - by || x > box[3] + by || y > box[4] + by || z > box[5] + by;
function bounds({ vertices, points }) {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const i of vertices) for (let k = 0; k < 3; k++) {
    box[k] = Math.min(box[k], points[3 * i + k]);
    box[3 + k] = Math.max(box[3 + k], points[3 * i + k]);
  }
  return box;
}

// The hand's points in cells of one centimetre, for the surface to look up.
const CELL = .01;
function handCells(skin, W) {
  const cells = new Map();
  for (let i = 0; i < skin.count; i++) {
    const x = Math.floor(W[3 * i] / CELL) + 512, y = Math.floor(W[3 * i + 1] / CELL) + 512, z = Math.floor(W[3 * i + 2] / CELL) + 512;
    const key = (x * 1024 + y) * 1024 + z, list = cells.get(key);
    if (list) list.push(i);
    else cells.set(key, [i]);
  }
  return cells;
}

const spot = new Vector3();
const on = (W, [i, j, k], s, t, r) => spot.set(s * W[3 * i] + t * W[3 * j] + r * W[3 * k], s * W[3 * i + 1] + t * W[3 * j + 1] + r * W[3 * k + 1], s * W[3 * i + 2] + t * W[3 * j + 2] + r * W[3 * k + 2]);
// Whether these triangles, seen from a point, mostly face away from it: the sum
// of the angles they fill.
function encloses(W, faces, list, x, y, z) {
  let sum = 0;
  for (const f of list) {
    const [i, j, k] = faces[f];
    a.fromArray(W, 3 * i);
    b.fromArray(W, 3 * j).sub(a).cross(c.fromArray(W, 3 * k).sub(a));
    const u = (W[3 * i] + W[3 * j] + W[3 * k]) / 3 - x, v = (W[3 * i + 1] + W[3 * j + 1] + W[3 * k + 1]) / 3 - y, w = (W[3 * i + 2] + W[3 * j + 2] + W[3 * k + 2]) / 3 - z;
    sum += (b.x * u + b.y * v + b.z * w) / Math.max(1e-12, (u * u + v * v + w * w) ** 1.5);
  }
  return sum > 0;
}
function* surfaceInHand(skin, W, part, box, reach, last, visit) {
  const { points } = part, { fans, faces } = skin;
  let cells = null, looked = 0;
  for (const v of part.vertices) {
    const x = points[3 * v], y = points[3 * v + 1], z = points[3 * v + 2];
    if (x < box[0] - reach || y < box[1] - reach || z < box[2] - reach || x > box[3] + reach || y > box[4] + reach || z > box[5] + reach) continue;
    if (looked++ % 64 === 0) yield;
    cells ??= handCells(skin, W);
    let best = .008 ** 2, near = -1;
    const closer = i => {
      const d = (W[3 * i] - x) ** 2 + (W[3 * i + 1] - y) ** 2 + (W[3 * i + 2] - z) ** 2;
      if (d < best) { best = d; near = i; }
    };
    // Start from the point that was nearest before: most cells drop out at once.
    if (last.has(v)) closer(last.get(v));
    const lo = t => Math.floor((t - .008) / CELL), hi = t => Math.floor((t + .008) / CELL), off = (c, at) => Math.max(c * CELL - at, at - (c + 1) * CELL, 0) ** 2;
    for (let i = lo(x); i <= hi(x); i++) for (let j = lo(y); j <= hi(y); j++) for (let k = lo(z); k <= hi(z); k++) {
      if (off(i, x) + off(j, y) + off(k, z) >= best) continue;
      const list = cells.get(((i + 512) * 1024 + j + 512) * 1024 + k + 512);
      if (list) for (const i of list) closer(i);
    }
    if (near >= 0) last.set(v, near);
    if (near < 0) continue;
    let least = Infinity, own = -1, s = 0, t = 0, r = 0;
    n.set(0, 0, 0);
    const search = list => { for (const f of list) {
      const [i, j, k] = faces[f];
      closest(W, i, j, k, x, y, z);
      const [bs, bt, br] = bary;
      const d = (bs * W[3 * i] + bt * W[3 * j] + br * W[3 * k] - x) ** 2 + (bs * W[3 * i + 1] + bt * W[3 * j + 1] + br * W[3 * k + 1] - y) ** 2 + (bs * W[3 * i + 2] + bt * W[3 * j + 2] + br * W[3 * k + 2] - z) ** 2;
      if (d > least + 1e-13) continue;
      // Around a corner, each triangle counts by its angle there.
      const corner = bs > 1 - 1e-9 ? 0 : bt > 1 - 1e-9 ? 1 : br > 1 - 1e-9 ? 2 : -1;
      a.fromArray(W, 3 * i);
      b.fromArray(W, 3 * j).sub(a).cross(c.fromArray(W, 3 * k).sub(a)).normalize().multiplyScalar(corner < 0 ? 1 : cornerAngle(W, ...[0, 1, 2].map(k => 3 * faces[f][(corner + k) % 3])));
      if (d < least - 1e-13) { least = d; own = f; s = bs; t = bt; r = br; n.copy(b); } else n.add(b);
    } };
    search(skin.rings[near] ?? fans[near]);
    if (own < 0) continue;
    on(W, faces[own], s, t, r);
    n.normalize();
    let gap = Math.sqrt(least);
    if (n.dot(c.set(x, y, z).sub(spot)) < 0) {
      gap = -gap;
      // In a crease, or where the skin tucks under a nail, the nearest triangle
      // can face the wrong way. All the skin around the point cannot.
      if (gap < -.001) {
        const wide = .004 - gap, from = w => Math.floor((w - wide) / CELL) + 512, to = w => Math.floor((w + wide) / CELL) + 512, around = new Set();
        for (let i = from(x); i <= to(x); i++) for (let j = from(y); j <= to(y); j++) for (let k = from(z); k <= to(z); k++) for (const v of cells.get((i * 1024 + j) * 1024 + k) ?? []) for (const f of fans[v]) around.add(f);
        least = Infinity;
        search(around);
        on(W, faces[own], s, t, r);
        gap = Math.sqrt(least) * (encloses(W, faces, around, x, y, z) ? -1 : 1);
        n.set(x, y, z).sub(spot).divideScalar(gap || 1);
      }
    }
    if (gap >= reach) continue;
    const [i, j, k] = faces[own];
    c.copy(spot);
    // Seen from the surface, the hand moves against its own normal.
    visit(part, gap, n.negate(), p.copy(c), [[i, s], [j, t], [k, r]], v, gap < 0 && beside(box, x, y, z, 0) ? Infinity : gap);
  }
}

// The part of the hand that is asked to meet the surface. The hollow of the
// palm says little about the way it faces, so the whole palm does.
export function contactPatch(skin, name) {
  const own = patch(skin, name);
  if (name !== 'palm' || own.broad) return own;
  const { model: { palm }, faces, region } = skin, ring = own.ring;
  own.ring = faces.map((_, f) => f).filter(f => faces[f].every(i => region[i] === DIGITS.length));
  const straight = own.ring.filter(f => {
    const [i, j, k] = faces[f];
    a.fromArray(skin.rest, 3 * i);
    return b.fromArray(skin.rest, 3 * j).sub(a).cross(c.fromArray(skin.rest, 3 * k).sub(a)).normalize().dot(palm.normal) > .35;
  });
  own.ring = straight.length ? straight : ring;
  own.broad = true;
  return own;
}

// Deepest sink per kind of surface, and where on the hand.
export function sink(skin, parts, at) {
  const worst = { depth: 0, part: null, vertex: -1 };
  meet(skin, parts, at, 0, (part, gap, _n, _p, hand) => {
    if (-gap > worst.depth) Object.assign(worst, { depth: -gap, part, vertex: hand[0][0] });
  });
  return worst;
}

// The share of the hand that lies behind the hanging end of a scarf or another
// loose piece, seen from outside along `out`.
export function behind(skin, parts, { p: o, q }, out) {
  const loose = parts.filter(part => part.loose);
  if (!loose.length) return 0;
  let count = 0, all = 0;
  for (let i = 0; i < skin.count; i += 5) {
    p.fromArray(skin.posed, 3 * i).applyQuaternion(q).add(o);
    all++;
    if (loose.some(part => covered(part, p.x, p.y, p.z, out, .08))) count++;
  }
  return count / all;
}

// Whether a loose piece runs right through the hand: across a line from the
// wrist to a knuckle or along a digit.
export function pierced(skin, parts, { p: o, q }) {
  const loose = parts.filter(part => part.loose), { hinges } = skin.model, at = hinge => (hinge ? hinge.p.clone() : new Vector3()).applyQuaternion(q).add(o);
  return loose.length > 0 && hinges.some(hinge => loose.some(part => crossed(part, at(hinges[hinge.parent]), at(hinge))));
}

// The turn from one orientation to another: its axis, as long as its angle.
const spin = new Quaternion();
export function turnTo(to, from, out) {
  spin.copy(from).conjugate().premultiply(to);
  const sign = spin.w < 0 ? -1 : 1, angle = 2 * Math.acos(Math.min(1, sign * spin.w));
  return out.set(spin.x, spin.y, spin.z).multiplyScalar(sign * (angle > 1e-6 ? angle / Math.sin(angle / 2) : 2));
}

// goals: { patch, point, normal, gap, weight, slide, face } bring a patch of
//   the hand to a point. `slide` near 0 lets it wander along the surface.
// lie: patches that settle on whatever is under them, with a weight each, or
//   on a spot of their own, `at` { point, normal }.
// within: planes { normal, least } that the wrist stays on the far side of, and
//   turns { axis, q } that it takes no less of, because the arm bends no further.
// allow(vertex, part): how far a point of the hand may sink in, in metres.
// brisk: look at the surface once per place of the hand, a third less work. The hand may come
//   to rest a little differently.
export function* settling(skin, parts, state, wish, goals, { lie = [], within = [], allow = () => .0003, steps = 14, loose = 1, wrist = { shift: .012, turn: 9 }, stride = .06, reach = .006, brisk = false } = {}) {
  const { model } = skin, { angles, hinges } = model, chains = chainsOf(skin), m = lead + angles.length;
  const values = Float64Array.from(state.values), at = { p: state.p.clone(), q: state.q.clone() };
  const A = new Float64Array(m * m), B = new Float64Array(m), row = new Float64Array(m), J = new Float64Array(3 * angles.length);
  const x = new Float64Array(m), low = new Float64Array(m), high = new Float64Array(m), next = new Float64Array(angles.length);
  const local = new Vector3(), arm = new Vector3(), turn = new Quaternion(), pa = new Vector3(), na = new Vector3(), e = new Vector3();
  const add = (error, w) => {
    for (let i = 0; i < m; i++) if (row[i]) {
      B[i] += w * row[i] * error;
      for (let j = 0; j <= i; j++) if (row[j]) A[i * m + j] += w * row[i] * row[j];
    }
  };
  // The change along `normal` of a point of the hand per variable.
  function along(normal, hand, line, point) {
    J.fill(0);
    let rx = 0, ry = 0, rz = 0;
    for (const [i, w] of hand) {
      motion(skin, chains, i, w, J);
      rx += w * skin.posed[3 * i]; ry += w * skin.posed[3 * i + 1]; rz += w * skin.posed[3 * i + 2];
    }
    arm.set(rx, ry, rz).applyQuaternion(at.q);
    point?.copy(arm).add(at.p);
    line[0] = SHIFT * normal.x; line[1] = SHIFT * normal.y; line[2] = SHIFT * normal.z;
    arm.cross(normal);
    line[3] = arm.x; line[4] = arm.y; line[5] = arm.z;
    local.copy(normal).applyQuaternion(turn.copy(at.q).conjugate());
    for (let j = 0; j < angles.length; j++) line[lead + j] = J[3 * j] * local.x + J[3 * j + 1] * local.y + J[3 * j + 2] * local.z;
    return line;
  }
  // The full fingers of a fist press on each other from the start, each pair in its own measure.
  const held = new Float64Array(64), other = face => Math.min(...skin.faces[face].map(k => skin.region[k])), pair = (i, face) => {
    const a = skin.region[i], b = other(face);
    return a < b ? 8 * a + b : 8 * b + a;
  };
  // Beside a folded joint a point outside can look sunk.
  const sunk = (i, face, gap) => gap > -.0005 || sits(skin, i, other(face));
  // Hair keeps fingers off the head, so there they only follow what is close.
  const fingersReach = parts.some(part => part.kind === 'hair') ? [.03] : [.03, .06];
  poseSkin(skin, values);
  contacts(skin, 0, (i, face, u, v, w, nx, ny, nz, gap) => { held[pair(i, face)] = Math.max(held[pair(i, face)], -gap); }, { palm: false });
  // How far the hand is past what is allowed: into the surface, into itself. `met` is all of the
  // surface that is close and how far off, for the step that goes on from there if it is `brisk`.
  const past = function* () {
    let into = 0;
    const by = new Float64Array(64), met = [];
    yield* meeting(skin, parts, at, brisk ? reach : 0, (part, gap, normal, _p, hand, _v, off) => {
      if (brisk) met.push([part, gap, normal.clone(), hand, off]);
      if (!brisk || off < 0) into = Math.max(into, -gap - allow(hand[0][0], part));
    });
    contacts(skin, 0, (i, face, u, v, w, nx, ny, nz, gap) => {
      const k = pair(i, face), deep = -gap - .0008 - held[k];
      if (deep > by[k] && sunk(i, face, gap)) by[k] = deep;
    }, { palm: false });
    return { into, by, met, self: Math.max(...by) };
  };
  // Digits that press on each other do so little by little. Look for the point in
  // the step where two seem to run into each other. If they are deep at once,
  // they were touching before, seen only now, as at the web between them.
  const seenLate = function* (before) {
    let low = 0, high = .125, late = null;
    for (let round = 0; round < 7; round++) {
      const share = round ? .5 * (low + high) : high;
      for (let i = 0; i < angles.length; i++) next[i] = values[i] + share * x[lead + i];
      poseSkin(skin, next);
      const { by } = yield* past();
      if (by.some((deep, k) => deep > before.by[k] + .0002)) {
        high = share;
        late = by;
      } else if (round) low = share;
      else return false;
    }
    let any = false;
    late.forEach((deep, k) => {
      if (deep < before.by[k] + .0004) return;
      held[k] += deep;
      any = true;
    });
    return any;
  };
  let depth = yield* past(), pull = 0;
  const fine = (now, before) => now.into <= Math.max(before.into, .0002) && now.self <= Math.max(before.self, .0002);
  for (let step = 0; step < steps; step++) {
    yield;
    A.fill(0);
    B.fill(0);
    // Stay close to the wished hand and wrist.
    angles.forEach((angle, i) => {
      const w = 1 / (loose * give[angle.control] * DEG) ** 2, k = lead + i;
      A[k * m + k] += w + 4;
      B[k] += w * (wish.values[i] - values[i]);
    });
    e.copy(wish.p).sub(at.p);
    const off = [e.x / SHIFT, e.y / SHIFT, e.z / SHIFT, ...turnTo(wish.q, at.q, e).toArray()];
    off.forEach((error, k) => {
      const w = k < 3 ? (SHIFT / wrist.shift) ** 2 : 1 / (wrist.turn * DEG) ** 2;
      A[k * m + k] += w;
      B[k] += w * error;
    });
    const target = (own, point, normal, gap, w, slide, face) => {
      patchPoint(skin, own, pa);
      patchNormal(skin, own, na).applyQuaternion(at.q);
      const hand = own.ids.map((i, k) => [i, own.weight[k]]), here = new Vector3();
      along(normal, hand, row, here);
      e.copy(point).addScaledVector(normal, gap).sub(here);
      const straight = e.dot(normal);
      add(straight, w);
      if (slide) {
        const u = new Vector3(Math.abs(normal.x) < .8 ? 1 : 0, Math.abs(normal.x) < .8 ? 0 : 1, 0).cross(normal).normalize();
        for (const side of [u, u.clone().cross(normal)]) {
          along(side, hand, row);
          add(e.dot(side), w * slide * slide);
        }
      }
      if (!face) return;
      // Turn the patch to face the surface.
      const cross = na.clone().cross(normal).negate(), size = cross.length(), wide = Math.atan2(size, -na.dot(normal));
      if (size < 1e-6) return;
      cross.divideScalar(size);
      row.fill(0);
      row[3] = cross.x; row[4] = cross.y; row[5] = cross.z;
      const inHand = cross.applyQuaternion(turn.copy(at.q).conjugate()), link = skin.link[own.ids.find(i => skin.link[i] >= 0) ?? own.ids[0]];
      if (link >= 0) for (const h of chains[link]) for (const { index, line } of hinges[h].turns) row[lead + index] += line.dot(inHand);
      add(Math.min(wide, .5), face / (10 * DEG) ** 2);
    };
    for (const goal of goals) target(goal.own ??= contactPatch(skin, goal.patch), goal.point, goal.normal, goal.gap ?? 0, (goal.weight ?? 1) / .0008 ** 2, goal.slide ?? .5, goal.face ?? .3);
    for (const item of lie) {
      const own = patch(skin, item.patch);
      if (item.at) {
        target(own, item.at.point, item.at.normal, 0, (item.weight ?? 1) / .004 ** 2, item.slide ?? .7, item.face ?? .15);
        continue;
      }
      patchPoint(skin, own, pa).applyQuaternion(at.q).add(at.p);
      let best = null;
      // A finger past the round of a shoulder looks further, or it alone would stay straight.
      for (const far of fingersReach) if (!best) for (const part of parts) if (part.kind === 'skin' || part.kind === 'cloth') if (nearest(part, pa.x, pa.y, pa.z, far) && (!best || found.gap < best.gap)) best = { gap: found.gap, point: new Vector3(found.x, found.y, found.z), normal: new Vector3(found.nx, found.ny, found.nz) };
      if (best) target(own, best.point, best.normal, 0, (item.weight ?? 1) / .004 ** 2, 0, item.face ?? .15);
    }
    const near = [];
    // The surface that the hand is close to, here or where the step `from` here ends.
    const looked = function* (reach) { const list = []; yield* meeting(skin, parts, at, reach, (part, gap, normal, _p, hand) => list.push([part, gap, normal.clone(), hand])); return list; };
    const gather = (met, from) => {
      for (const [part, gap, normal, hand] of met) {
        const line = along(normal, hand, new Float64Array(m));
        let travelled = 0;
        if (from) for (let j = 0; j < m; j++) travelled += line[j] * from[j];
        near.push({ line, need: Math.min(-allow(hand[0][0], part) - gap, .004) + travelled });
      }
    };
    gather(brisk ? depth.met : yield* looked(reach));
    for (const { normal, least, axis, q } of within) {
      const line = new Float64Array(m);
      if (axis) {
        line[3] = axis.x; line[4] = axis.y; line[5] = axis.z;
        near.push({ line, need: turnTo(q, at.q, e).dot(axis) });
        continue;
      }
      line[0] = SHIFT * normal.x; line[1] = SHIFT * normal.y; line[2] = SHIFT * normal.z;
      near.push({ line, need: least - at.p.dot(normal) });
    }
    // Digits against each other, here or where the step `from` here ends.
    const apart = (found, from) => {
      for (const [i, face, u, v, w, nx, ny, nz, gap] of found) {
        if (!sunk(i, face, gap)) continue;
        J.fill(0);
        motion(skin, chains, i, 1, J);
        const [f, g, h] = skin.faces[face], line = new Float64Array(m);
        motion(skin, chains, f, -u, J);
        motion(skin, chains, g, -v, J);
        motion(skin, chains, h, -w, J);
        let travelled = 0;
        for (let j = 0; j < angles.length; j++) {
          line[lead + j] = J[3 * j] * nx + J[3 * j + 1] * ny + J[3 * j + 2] * nz;
          if (from) travelled += line[lead + j] * from[lead + j];
        }
        near.push({ line, need: Math.min(-.0002 - held[pair(i, face)] - gap, .003) + travelled });
      }
    };
    const touching = reach => { const list = []; contacts(skin, reach, (...found) => list.push(found), { palm: false }); return list; };
    apart(touching(.004));
    crossCores(skin, .008, (i, s, j, t, normal, gap) => {
      const line = new Float64Array(m);
      for (const [end, point, sense] of [[i, s, 1], [j, t, -1]]) for (const h of chains[end]) {
        const lever = pa.copy(point).sub(hinges[h].p).cross(normal);
        for (const { index, line: way } of hinges[h].turns) line[lead + index] += sense * way.dot(lever);
      }
      near.push({ line, need: Math.min(-gap, .003) });
    });
    for (let i = 0; i < m; i++) {
      low[i] = -stride;
      high[i] = stride;
      if (i >= lead) {
        low[i] = Math.max(low[i], angles[i - lead].low - values[i - lead]);
        high[i] = Math.min(high[i], angles[i - lead].high - values[i - lead]);
      }
    }
    const old = { p: at.p.clone(), q: at.q.clone() };
    let reached;
    for (let trial = 0, scale = 1; trial < 6; trial++) {
      press(A, B, near, low, high, x);
      if (trial > 2) scale *= .5;
      at.p.set(old.p.x + scale * SHIFT * x[0], old.p.y + scale * SHIFT * x[1], old.p.z + scale * SHIFT * x[2]);
      const l = Math.hypot(x[3], x[4], x[5]);
      at.q.copy(old.q);
      if (l > 1e-12) at.q.premultiply(turn.setFromAxisAngle(a.set(x[3] / l, x[4] / l, x[5] / l), scale * l)).normalize();
      for (let i = 0; i < angles.length; i++) next[i] = values[i] + scale * x[lead + i];
      poseSkin(skin, next);
      reached = yield* past();
      if (fine(reached, depth)) break;
      if (trial < 2) {
        // The rows belong to the pose before the step. Look again at its end.
        const far = Float64Array.from(x), seen = brisk ? reached.met.filter(([,,,, off]) => off < .0005) : yield* looked(.0005), fingers = touching(.0002);
        at.p.copy(old.p);
        at.q.copy(old.q);
        poseSkin(skin, values);
        gather(seen, far);
        apart(fingers, far);
      }
    }
    if (!fine(reached, depth)) {
      at.p.copy(old.p);
      at.q.copy(old.q);
      if (!(yield* seenLate(depth))) break;
      poseSkin(skin, values);
      continue;
    }
    depth = reached;
    pull = 0;
    for (let i = 0; i < m; i++) pull = Math.max(pull, Math.abs(x[i]));
    values.set(next);
    if (pull < 6e-3) break;
  }
  poseSkin(skin, values);
  return { values, p: at.p, q: at.q, depth: depth.into };
}

// Signed distance from a patch of the posed hand to the surface under it.
export function clearanceOf(skin, parts, at, name) {
  const own = patch(skin, name), point = patchPoint(skin, own, new Vector3()).applyQuaternion(at.q).add(at.p);
  let best = null;
  for (const part of parts) {
    if (part.kind === 'hair' || !nearest(part, point.x, point.y, point.z, .03) || best && found.gap >= best.gap) continue;
    let { gap } = found;
    if (gap < -.005 && part.kind === 'hard') continue;
    if (gap < -.002 && parts.out && !under(parts, part, point.x, point.y, point.z)) {
      // Behind a face of a thin finger, but beside the finger.
      if (!parts.closed || part.kind !== 'skin') continue;
      gap = -gap;
      if (best && gap >= best.gap) continue;
    }
    best = { gap, kind: part.kind };
  }
  return best;
}
