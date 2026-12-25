// The seat of the fingernails: the outline of each plate on its bed, and the
// folds of skin that lie on its root and its sides.
import { Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { handSurface, nailBeds } from './landmarks.mjs';

const { max, min, abs, sin, PI } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The outline of a plate and its height over the bed, in millimetres. `u` runs
// from -1 to 1 across the nail and `y` from the last joint to the fingertip.
// A shallow arc at the cuticle turns into straight sides, rounder on a finger
// than on the thumb. The free edge follows the round of the fingertip, `short`
// of it. `arch` is how much rounder than its bed the plate is, and `lift` its height over it.
const THUMB = { arc: .3, corner: .24, short: 1.2, bow: .34, round: .3, arch: .95, lift: .15 }, FINGER = { ...THUMB, arc: .42, corner: .28, short: 1.6 };
export function shape(bed, length = 0) {
  const { half, base, edge, tip, centre, height } = bed, { arc, corner, short, bow, round, arch, lift } = bed.cut ?? (bed.digit === 'thumb' ? THUMB : FINGER), end = tip - short + length;
  const root = u => base + arc * half * u * u + corner * half * u ** 4;
  const rim = u => end - (bow + .012 * length) * half * u * u - round * half * u ** 6;
  const wide = y => half * (.95 + .05 * smooth(base, base + .6 * (edge - base), y)) * (1 - .012 * max(0, y - tip));
  // Straight from the cuticle to the tip but for a slight curve of its own, and
  // more arched across than the soft bed below.
  const over = (u, y) => {
    const v = (y - base) / (edge - base), a = height(u, 0), b = height(u, .9), t = v / .45 - 1;
    return a + (b - a) * v / .9 + .35 * (t < 1 ? 1 - t * t : 2 - 2 * t) + lift - arch * u * u - .012 * max(0, y - tip) ** 1.6;
  };
  return { centre, end, root, rim, wide, over };
}

// Distance outside the outline of the plate, negative on the plate.
export function outline(bed) {
  const { centre, root, wide } = shape(bed), turn = c => (root(c + 1e-3) - root(c - 1e-3)) / (2e-3 * bed.half);
  return (x, y) => {
    const u = (x - centre) / wide(y), c = max(-1, min(1, u)), side = (abs(u) - 1) * wide(y);
    const behind = (root(c) - y) / Math.hypot(1, turn(c));
    return side > 0 && behind > 0 ? Math.hypot(side, behind) : max(side, behind);
  };
}

// The ten beds on a body, each with the way into the frame of its hand.
export function* nailSeats(body) {
  const fitted = fittedPositions(body), seats = [];
  for (const side of ['left', 'right']) {
    yield;
    const surface = handSurface(body, side, fitted), toHand = surface.model.toHand.clone().multiply(body.bindMatrix), back = toHand.clone().invert();
    yield;
    seats.push(...nailBeds(surface).map(bed => ({ bed, unit: surface.unit, toHand, back })));
  }
  yield;
  return seats;
}

// Picks the edges of the skin along the outlines of the nails that are still
// too long to follow them. One joint can carry several nails, as that of the toes does.
export function* nailEdges(body, seats) {
  const own = new Map(), p = [new Vector3(), new Vector3()];
  for (const nail of seats ?? (yield* nailSeats(body))) {
    const { index } = nail.bed.joint.hinge;
    if (!own.has(index)) own.set(index, []);
    own.get(index).push({ ...nail, outside: outline(nail.bed) });
  }
  return ({ position, skinIndex, skinWeight }) => (...ends) => {
    let nails;
    for (const i of ends) for (let k = 0; k < 4 && !nails; k++) if (skinWeight.getComponent(i, k) > .5) nails = own.get(skinIndex.getComponent(i, k));
    return !!nails?.some(({ bed, unit, toHand, outside }) => {
      ends.forEach((i, k) => p[k].fromBufferAttribute(position, i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p));
      const long = p[0].distanceTo(p[1]);
      if (long < .55 || p.some(q => q.dot(bed.z) < bed.height(0, .5) - 6)) return false;
      const [a, b] = p.map(q => outside(q.dot(bed.x), q.dot(bed.y)));
      return (min(a, b) < 1.6 && max(a, b) > -.8 || bed.even && long > 1 && min(a, b) < 4) && min(p[0].dot(bed.y), p[1].dot(bed.y)) < bed.edge + 1;
    });
  };
}

// Shape the skin as it is drawn to its nails: level under the plate, and a soft
// round lip that lies on the plate, highest at the cuticle and gone at the
// corners of the free edge. A nail whose joint carries more skin than its own
// digit brings `own`, which lists the vertices of that digit, and a bed whose skin
// has to move further than that of a finger says how far it can `give`. With `even`,
// the skin so far round the nail loses the rucks of a nail that a body has modelled in it.
export function* seatNails(mesh, nails) {
  if (!nails) return;
  const { index, attributes: { position, normal, skinIndex, skinWeight } } = mesh.geometry, joints = plain(skinIndex), weights = plain(skinWeight), step = skinIndex.itemSize, corners = plain(index), points = fittedPositions(mesh), full = mesh.geometry.userData.fullPosition;
  // How far each vertex went, for solvers that need the same skin at every level.
  const ways = mesh.geometry.userData.reshaped = new Map();
  const moved = new Set(), p = new Vector3(), q = new Vector3(), base = mesh.geometry.userData.sourceVertexCount ?? position.count;
  const place = i => [0, 1, 2].map(k => Math.round(1e6 * points[3 * i + k])).join();
  // The skin of each fingertip and its edges, found in one pass over the body.
  const keyOf = ({ own, bed }) => own ?? bed.joint.hinge.index, tips = new Map(nails.map(nail => [keyOf(nail), { skin: [], edges: [] }])), tipOf = new Array(position.count).fill(null);
  for (let i = 0; i < position.count; i++) for (let k = step * i; k < step * i + 4; k++) {
    const tip = weights[k] > 0 && tipOf[i] === null ? tips.get(joints[k]) : undefined;
    if (!tip) continue;
    let share = 0;
    for (let l = step * i; l < step * i + 4; l++) if (joints[l] === joints[k]) share += weights[l];
    if (share < .5) continue;
    tip.skin.push(i);
    tipOf[i] = tip;
  }
  for (const { own } of nails) if (own) for (const i of own(mesh.geometry)) {
    tips.get(own).skin.push(i);
    tipOf[i] = tips.get(own);
  }
  for (let k = 0; k < corners.length; k++) {
    const a = corners[k], b = corners[k % 3 < 2 ? k + 1 : k - 2];
    if (tipOf[a] && tipOf[a] === tipOf[b]) tipOf[a].edges.push(a, b);
  }
  for (const nail of nails) {
    const { bed, unit, toHand, back } = nail;
    yield;
    const { centre, end, root, rim, wide, over } = shape(bed), { give = 1.4 } = bed, outside = outline(bed), { skin, edges } = tips.get(keyOf(nail)), near = new Map();
    for (const i of skin) {
      p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
      const x = p.dot(bed.x), y = p.dot(bed.y), z = p.dot(bed.z), out = outside(x, y);
      if (out < (bed.even ?? 5) && z > over(max(-1, min(1, (x - centre) / wide(y))), y) - 8) near.set(i, { x, y, z, out, from: [x, y, z], up: q.fromBufferAttribute(normal, i).transformDirection(toHand).dot(bed.z), dx: 0, dy: 0 });
    }
    if (bed.even) {
      yield* smoothBed(near, bed, wide, rim);
      for (const at of near.values()) {
        at.to = [at.x, at.y, at.z];
        at.soft = (1 - smooth(.55 * bed.even, bed.even, at.out)) * (1 - smooth(rim(1) - 3, rim(1), at.y)) * smooth(-6, -2.5, at.z - over(0, bed.base));
      }
      yield* soften(near, plain(index), place, 40, .5);
      for (const at of near.values()) {
        [at.x, at.y, at.z] = at.to;
        at.out = outside(at.x, at.y);
      }
    }
    // Lay the vertices nearest to the outline on it, so that the lip ends in
    // one clean line. Vertices along a seam of the texture move together. Those
    // of the base go by their own place, so that they lie the same at every level.
    const snap = new Set();
    for (const [i, { out }] of near) if (i < base && abs(out) < .3) snap.add(place(i));
    for (let k = 0; k < edges.length; k += 2) {
      const a = edges[k], b = edges[k + 1], s = near.get(a), t = near.get(b);
      if (!s || !t || s.out * t.out >= 0 || snap.has(place(a)) || snap.has(place(b))) continue;
      const [first, other] = abs(s.out) < abs(t.out) ? [a, b] : [b, a], added = first >= base ? first : other;
      if (added >= base) snap.add(place(added));
    }
    // The fold beside the plate ends before the free edge, where the skin dives under it.
    const lip = y => {
      return (bed.even ? .36 : .5) - .06 * smooth(0, .45, (y - bed.base) / (bed.edge - bed.base)) - .9 * smooth(rim(1) - 2.8, rim(1) + 1.4, y);
    };
    for (const [i, at] of near) if (snap.has(place(i)) && lip(at.y) > .05) {
      const { x, y } = at, e = .05, gx = (outside(x + e, y) - outside(x - e, y)) / (2 * e), gy = (outside(x, y + e) - outside(x, y - e)) / (2 * e), g = max(.5, gx * gx + gy * gy);
      at.dx = max(-.8, min(.8, -at.out * gx / g));
      at.dy = max(-.8, min(.8, -at.out * gy / g));
      at.out = 0;
    }
    for (const at of near.values()) {
      const { x, y, z, out, up, dx, dy } = at;
      at.to = [x, y, z];
      at.soft = 0;
      const X = x + dx, Y = y + dy, u = (X - centre) / wide(Y), c = max(-1, min(1, u)), past = Y - rim(c), beyond = Y - end;
      if (beyond > 1.5) continue;
      const beside = max(0, abs(X - centre) - wide(Y)), side = out > 0 ? min(1, (beside / out) ** 2) : 0;
      // The folds rise in a round roll at the edge of the plate. Beside it the
      // roll turns over into the side of the finger.
      const level = over(c, max(root(c), Y)), rise = lip(Y), round = min(1, max(0, out) / .9);
      let target = level + .03;
      if (out < 0) target -= .4 * smooth(0, .6, -out) + .03;
      else target += max(0, rise) * sin(.5 * PI * round) - (bed.even ? .1 : .55) * side * max(0, out - 1.4 * max(0, rise)) ** 2;
      // Past the folds the skin only gives way, and keeps some of its shoulder.
      if (rise < 0 || past > 0) {
        const above = z - target + .1 * max(0, past) ** 2 - (out > 0 ? min(0, rise) : 0);
        target = above > 0 ? z - above * (1 - .4 * smooth(0, 1.6, out)) : z;
      }
      const deep = target - z, reach = 5 - (bed.even ? 2.4 : 1.8) * side - 2.8 * (1 - side) * c ** 4;
      const amount = (1 - smooth(bed.even ? .9 : .8 + side, reach, out)) * (1 - smooth(0, 1.5, beyond)) * (1 - smooth(1.2, 3, deep)) * (1 - side * smooth(.7, 1.6, out) * (1 - smooth(0, .6, up)));
      // Past the corner of the plate the side of the finger goes down as a whole,
      // so that the edge of a body's own nail leaves no ledge.
      const move = max(-give, min(give, target - z)), whole = smooth(0, .4, out) * smooth(rim(1) - 1, rim(1) + 1, Y);
      at.to = [X, Y, z + (move + (-1.4 * smooth(-3, 2.6, z - level) - move) * whole) * amount];
      const roll = smooth(0, .3, rise);
      at.soft = smooth(rim(1) - 4, rim(1) - 1.5, Y) * smooth(.05 + roll, .5 + 1.6 * roll, Math.hypot(max(0, out), max(0, past))) * (1 - smooth(3.5, 5, out)) * (1 - smooth(5, 7, deep));
      // Likewise behind the corners of the root, past the round of the fold.
      at.soft = max(at.soft, c ** 4 * (1 - smooth(root(1) - .5, root(1) + 1.5, Y)) * smooth(.7, 1.2, out) * (1 - smooth(3, 4.4, out)));
    }
    yield;
    yield* soften(near, plain(index), place);
    yield;
    if (bed.even) {
      // The flesh in front of a toenail is one soft round, without corners beside the free edge.
      for (const at of near.values()) {
        const [x, y] = at.to, past = y - rim(max(-1, min(1, (x - centre) / wide(y))));
        at.soft = smooth(rim(1) - 2.5, rim(1) - .5, y) * smooth(.5, 1.2, Math.hypot(max(0, at.out), max(0, past))) * (1 - smooth(4, 6.5, max(at.out, past)));
        // Round the folds it runs out evenly into the toe.
        at.soft = max(at.soft, smooth(1, 2, at.out) * (1 - smooth(3.5, 6.5, at.out)));
      }
      yield* soften(near, plain(index), place, 12, .5);
    }
    for (const [i, { from: [x, y, z], to }] of near) {
      const dx = to[0] - x, dy = to[1] - y, move = to[2] - z;
      if (abs(move) + abs(dx) + abs(dy) < 1e-3) continue;
      p.set(0, 0, 0).addScaledVector(bed.x, dx).addScaledVector(bed.y, dy).addScaledVector(bed.z, move);
      const far = p.length() * unit;
      p.transformDirection(back).multiplyScalar(far);
      for (const attribute of full ? [position, full] : [position]) {
        q.fromBufferAttribute(attribute, i).add(p);
        attribute.setXYZ(i, q.x, q.y, q.z);
      }
      moved.add(i);
      ways.set(i, p.toArray());
    }
  }
  yield;
  if (moved.size) yield* smoothNormals(mesh.geometry, moved);
}

// Some bodies have a nail modelled in the skin of their toes. Lay the skin there on
// one round surface through all of it, which leaves neither the pit nor its rim.
function* smoothBed(near, { centre, half, base, edge }, wide, rim) {
  const terms = ({ x, y }) => { const u = (x - centre) / half, v = (y - base) / (edge - base); return [1, u, v, u * u, u * v, v * v, u * u * v, u ** 3, u ** 4]; };
  const n = 9, A = Array.from({ length: n }, (_, i) => new Float64Array(n + 1).fill(0).map((_, j) => i === j ? 1e-2 : 0));
  for (const at of near.values()) {
    if (at.up < .3 || at.y > rim(1) + 1) continue;
    const f = terms(at);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) A[i][j] += f[i] * f[j];
      A[i][n] += f[i] * at.z;
    }
  }
  yield;
  for (let i = 0; i < n; i++) for (let r = 0; r < n; r++) if (r !== i) {
    const k = A[r][i] / A[i][i];
    for (let j = i; j <= n; j++) A[r][j] -= k * A[i][j];
  }
  const w = A.map((row, i) => row[n] / row[i]);
  for (const at of near.values()) {
    const share = (1 - smooth(2, 7, at.out)) * (1 - smooth(1.3, 1.75, abs(at.x - centre) / half)) * (1 - smooth(rim(1) - 1, rim(1) + 1.5, at.y));
    if (share > 0) at.z += share * max(-2.5, min(2.5, terms(at).reduce((sum, f, i) => sum + f * w[i], 0) - at.z));
  }
}

// Even out the skin round the corners of a nail, where it turns over into the
// sides of the finger.
function* soften(near, corners, place, passes = 16, swell = -.62) {
  const spots = new Map(), of = new Map();
  for (const [i, at] of near) {
    const key = place(i);
    if (!spots.has(key)) spots.set(key, { to: at.to, soft: at.soft, own: [], round: new Set() });
    const spot = spots.get(key);
    spot.own.push(at);
    of.set(i, spot);
  }
  yield;
  const own = new Uint8Array(corners.reduce((most, i) => Math.max(most, i), 0) + 1);
  for (const i of near.keys()) own[i] = 1;
  for (let k = 0; k < corners.length; k++) {
    const i = corners[k], j = corners[k % 3 === 2 ? k - 2 : k + 1];
    if (!own[i] && !own[j]) continue;
    const a = of.get(i), b = of.get(j);
    if (a && b) a.round.add(b), b.round.add(a);
    else (a ?? b).soft = 0;
  }
  yield;
  const moving = [...spots.values()].filter(({ soft }) => soft > 0);
  // Near points count more, so that those of a dense part stay where they are.
  for (const spot of moving) {
    const pull = [...spot.round].map(other => [other, 1 / max(.05, Math.hypot(...other.to.map((v, k) => v - spot.to[k])))]), sum = pull.reduce((all, [, w]) => all + w, 0);
    spot.round = pull.map(([other, w]) => [other, w / sum]);
  }
  for (let pass = 0; pass < passes; pass++) {
    // Every second pass swells what the one before has shrunk (Taubin 1995).
    const share = pass % 2 ? swell : .6, next = moving.map(({ to, soft, round }) => {
      const mean = [0, 0, 0];
      for (const [{ to }, w] of round) for (let k = 0; k < 3; k++) mean[k] += w * to[k];
      return mean.map((v, k) => to[k] + share * soft * (v - to[k]));
    });
    moving.forEach((spot, k) => { spot.to = next[k]; });
  }
  for (const { to, own } of moving) for (const at of own) at.to = to;
}

// Normals of moved vertices, shared along the seam of the texture.
function* smoothNormals({ index, attributes: { position, normal } }, moved) {
  const at = i => [0, 1, 2].map(k => Math.round(1e6 * position.getComponent(i, k))).join();
  const sums = new Map([...moved].map(i => [at(i), new Vector3()])), corner = [new Vector3(), new Vector3(), new Vector3()];
  const faces = [], corners = plain(index), marked = new Uint8Array(position.count);
  for (const i of moved) marked[i] = 1;
  for (let k = 0; k < corners.length; k += 3) if (marked[corners[k]] || marked[corners[k + 1]] || marked[corners[k + 2]]) faces.push([corners[k], corners[k + 1], corners[k + 2]]);
  yield;
  for (const [n, f] of faces.entries()) {
    if (n % 2048 === 2047) yield;
    corner.forEach((v, j) => v.fromBufferAttribute(position, f[j]));
    const face = corner[1].sub(corner[0]).cross(corner[2].sub(corner[0]));
    for (const i of f) sums.get(at(i))?.add(face);
  }
  yield;
  for (const i of moved) {
    const n = sums.get(at(i)).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  position.needsUpdate = normal.needsUpdate = true;
}
