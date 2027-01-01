// The seat of the fingernails: the outline of each plate on its bed, and the
// folds of skin that lie on its root and its sides.
import { Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { placeKey, plain } from '../geometry.mjs';
import { handSurface, nailBeds } from './landmarks.mjs';
import { roundTip } from './tips.mjs';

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
    nailBeds(surface).forEach((bed, d) => {
      let way;
      // Only the skin asks for it, and finding it takes milliseconds.
      const round = v => (way ??= roundTip(surface, d, bed))(v);
      seats.push({ bed: { ...bed, round }, unit: surface.unit, toHand, back });
    });
  }
  yield;
  return seats;
}

// Picks the edges of the skin along the outlines of the nails that are still
// too long to follow them. One joint can carry several nails, as that of the toes does.
export function* nailEdges(body, seats) {
  const own = new Map(), p = [new Vector3(), new Vector3()], n = [new Vector3(), new Vector3()], q = new Vector3();
  for (const nail of seats ?? (yield* nailSeats(body))) {
    const { index } = nail.bed.joint.hinge;
    if (!own.has(index)) own.set(index, []);
    own.get(index).push({ ...nail, outside: outline(nail.bed) });
  }
  return ({ position, normal, skinIndex, skinWeight }) => {
    const joints = plain(skinIndex), weights = plain(skinWeight), step = skinIndex.itemSize;
    const nailsOf = i => { for (let k = step * i; k < step * i + 4; k++) if (weights[k] > .5) return own.get(joints[k]); };
    return (i, j) => !!(nailsOf(i) ?? nailsOf(j))?.some(({ bed, unit, toHand, outside }) => {
      const ends = [i, j];
      ends.forEach((i, k) => p[k].fromBufferAttribute(position, i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p));
      const long = p[0].distanceTo(p[1]);
      if (bed.round) {
        // How far the curve of the fingertip stands over the middle of the edge. The end allows least.
        ends.forEach((i, k) => n[k].fromBufferAttribute(normal, i).transformDirection(toHand));
        const rise = abs(q.subVectors(p[1], p[0]).dot(n[1].sub(n[0]))) / 8, before = max(0, 9 - .5 * (p[0].dot(bed.y) + p[1].dot(bed.y)));
        if (rise > .05 + .008 * before || long > 2.8 + .25 * before) return true;
      }
      if (!bed.onto && long < .55 || p.some(q => q.dot(bed.z) < bed.height(0, .5) - (bed.onto ? 20 : 6))) return false;
      const [a, b] = p.map(q => outside(q.dot(bed.x), q.dot(bed.y)));
      if (min(p[0].dot(bed.y), p[1].dot(bed.y)) > bed.edge + (bed.onto ? 12 : 1)) return false;
      // The end of a toe is round everywhere, finest where the skin meets the plate.
      const least = min(a, b), most = max(a, b);
      const mm = 1e3 * unit * long, top = p.every(q => q.dot(bed.z) > bed.height(0, .5) - 5);
      return bed.onto ? top && mm > .7 && least < 1.2 && most > -.6 || top && mm > 1.4 && least < 2.6 && most > -1.2 || mm > 2.6 && least < 12 : least < 1.6 && most > -.8;
    });
  };
}

// Shape the skin as it is drawn to its nails: level under the plate, and a soft
// round lip that lies on the plate, highest at the cuticle and gone at the
// corners of the free edge. A nail whose joint carries more skin than its own
// digit brings `own`, which lists the vertices of that digit. A bed with `onto` first
// lays them on a round surface of its own, and `uneven` tells where that needs smoothing.
export function* seatNails(mesh, nails) {
  if (!nails) return;
  const { index, attributes: { position, normal, skinIndex, skinWeight } } = mesh.geometry, joints = plain(skinIndex), weights = plain(skinWeight), step = skinIndex.itemSize, corners = plain(index), points = fittedPositions(mesh), full = mesh.geometry.userData.fullPosition;
  // How far the folds took each vertex, for solvers that need the same skin at every level. They
  // meet the round fingertips themselves, and `fingertips` lists the vertices of those.
  const ways = mesh.geometry.userData.reshaped = new Map(), ends = mesh.geometry.userData.fingertips = new Set();
  const p = new Vector3(), q = new Vector3(), base = mesh.geometry.userData.sourceVertexCount ?? position.count;
  const place = i => placeKey(points, i);
  // Send a vertex `far` along `p`, a way in the frame of its digit.
  const go = (i, far, back, known) => {
    if (far < 1e-9) return;
    p.transformDirection(back).multiplyScalar(far);
    for (const attribute of full ? [position, full] : [position]) {
      q.fromBufferAttribute(attribute, i).add(p);
      attribute.setXYZ(i, q.x, q.y, q.z);
    }
    if (known) ends.add(i);
    else ways.set(i, p.toArray().map((v, k) => v + (ways.get(i)?.[k] ?? 0)));
    for (let k = 0; k < 3; k++) points[3 * i + k] += p.getComponent(k);
  };
  const lay = (near, bed, unit, back, known) => {
    for (const [i, { from, to }] of near) {
      const way = to.map((v, k) => v - from[k]);
      if (way.reduce((sum, v) => sum + abs(v), 0) < 1e-3) continue;
      p.set(0, 0, 0).addScaledVector(bed.x, way[0]).addScaledVector(bed.y, way[1]).addScaledVector(bed.z, way[2]);
      go(i, p.length() * unit, back, known);
    }
  };
  // The skin of each fingertip and its edges, found in one pass over the body.
  const keyOf = ({ own, bed }) => own ?? bed.joint.hinge.index, tips = new Map(nails.map(nail => [keyOf(nail), { skin: [], edges: [], corners: [] }])), tipOf = new Array(position.count).fill(null);
  for (let i = 0; i < position.count; i++) for (let k = step * i; k < step * i + 4; k++) {
    const tip = weights[k] > 0 && tipOf[i] === null ? tips.get(joints[k]) : undefined;
    if (!tip) continue;
    let share = 0;
    for (let l = step * i; l < step * i + 4; l++) if (joints[l] === joints[k]) share += weights[l];
    if (share < .5) continue;
    tip.skin.push(i);
    tipOf[i] = tip;
  }
  const around = [];
  for (const { own } of nails) if (own) for (const i of own(mesh.geometry)) {
    tips.get(own).skin.push(i);
    // A tip that shares skin with this one looks through the triangles of all.
    if (tipOf[i]) tipOf[i].corners = around;
    tipOf[i] = tips.get(own);
  }
  // Only triangles at the tips take part from here on.
  for (let k = 0; k < corners.length; k += 3) {
    const face = [corners[k], corners[k + 1], corners[k + 2]];
    if (!face.some(i => tipOf[i])) continue;
    around.push(...face);
    for (const tip of new Set(face.map(i => tipOf[i]))) if (tip && tip.corners !== around) tip.corners.push(...face);
    face.forEach((a, j) => { const b = face[(j + 1) % 3]; if (tipOf[a] && tipOf[a] === tipOf[b]) tipOf[a].edges.push(a, b); });
  }
  // A round surface for the whole end of the digit comes first.
  for (const nail of nails) if (nail.bed.onto || nail.bed.round) {
    yield;
    const all = new Map(), { bed, unit, toHand, back } = nail, { round, onto = round } = bed;
    for (const i of tips.get(keyOf(nail)).skin) {
      p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
      const from = [p.dot(bed.x), p.dot(bed.y), p.dot(bed.z)];
      all.set(i, { from, to: onto(from), soft: bed.uneven?.(from) });
    }
    if (bed.uneven) yield* soften(all, tips.get(keyOf(nail)).corners, place, 30, .5);
    else for (const [i, { from, to }] of all) turnNormal(normal, i, toHand, back, bed, from, to, onto);
    lay(all, bed, unit, back, !!round);
  }
  if (ways.size) yield* smoothNormals(mesh.geometry, around, ways.keys());
  for (const nail of nails) {
    const { bed, unit, toHand, back } = nail;
    yield;
    const { centre, end, root, rim, wide, over } = shape(bed), outside = outline(bed), { skin, edges, corners } = tips.get(keyOf(nail)), near = new Map();
    for (const i of skin) {
      p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
      const x = p.dot(bed.x), y = p.dot(bed.y), z = p.dot(bed.z), out = outside(x, y);
      if (out < (bed.onto ? 8 : 5) && z > over(max(-1, min(1, (x - centre) / wide(y))), y) - 8) near.set(i, { x, y, z, out, from: [x, y, z], up: q.fromBufferAttribute(normal, i).transformDirection(toHand).dot(bed.z), dx: 0, dy: 0 });
    }
    if (bed.onto) {
      // On a round surface one even fold runs all round the plate and ends before its free edge.
      for (const at of near.values()) {
        const { x, y, z, out } = at, c = max(-1, min(1, (x - centre) / wide(y))), level = over(c, max(root(c), y)), front = (1 - smooth(-1.4, .5, y - rim(c))) * smooth(-4.5, -2.5, z - level);
        const fold = .4 * (1 - smooth(rim(1) - 4, rim(1) - .5, y)) * sin(.5 * PI * min(1, max(0, out) / .9)), to = out < 0 ? level - .4 * smooth(0, .6, -out) : level + fold;
        const laid = z + (to - z) * front * (1 - smooth(.5, 3.6, out));
        // Up to the free edge no skin comes through the plate.
        at.to = [x, y, out < 0 && y < rim(c) ? min(laid, level - .3 * smooth(0, .5, min(-out, rim(c) - y))) : laid];
        at.soft = smooth(.9, 1.8, out) * (1 - smooth(4, 6.5, out)) * front;
      }
      yield* soften(near, corners, place, 12, .5);
      lay(near, bed, unit, back);
      continue;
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
      return .5 - .06 * smooth(0, .45, (y - bed.base) / (bed.edge - bed.base)) - .9 * smooth(rim(1) - 2.8, rim(1) + 1.4, y);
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
      else target += max(0, rise) * sin(.5 * PI * round) - .55 * side * max(0, out - 1.4 * max(0, rise)) ** 2;
      // Past the folds the skin only gives way, and keeps some of its shoulder.
      if (rise < 0 || past > 0) {
        const above = z - target + .1 * max(0, past) ** 2 - (out > 0 ? min(0, rise) : 0);
        target = above > 0 ? z - above * (1 - .4 * smooth(0, 1.6, out)) : z;
      }
      const deep = target - z, reach = 5 - 1.8 * side - 2.8 * (1 - side) * c ** 4;
      const amount = (1 - smooth(.8 + side, reach, out)) * (1 - smooth(0, 1.5, beyond)) * (1 - smooth(1.2, 3, deep)) * (1 - side * smooth(.7, 1.6, out) * (1 - smooth(0, .6, up)));
      // Past the corner of the plate the side of the finger goes down as a whole,
      // so that the edge of a body's own nail leaves no ledge.
      const move = max(-1.4, min(1.4, target - z)), whole = smooth(0, .4, out) * smooth(rim(1) - 1, rim(1) + 1, Y);
      at.to = [X, Y, z + (move + (-1.4 * smooth(-3, 2.6, z - level) - move) * whole) * amount];
      const roll = smooth(0, .3, rise);
      at.soft = smooth(rim(1) - 4, rim(1) - 1.5, Y) * smooth(.05 + roll, .5 + 1.6 * roll, Math.hypot(max(0, out), max(0, past))) * (1 - smooth(3.5, 5, out)) * (1 - smooth(5, 7, deep));
      // Likewise behind the corners of the root, past the round of the fold.
      at.soft = max(at.soft, c ** 4 * (1 - smooth(root(1) - .5, root(1) + 1.5, Y)) * smooth(.7, 1.2, out) * (1 - smooth(3, 4.4, out)));
    }
    yield;
    yield* soften(near, corners, place);
    yield;
    lay(near, bed, unit, back);
  }
  yield;
  if (ways.size) yield* smoothNormals(mesh.geometry, around, ways.keys());
}

// The normal of a vertex that a smooth way takes from one place to another
// turns as the skin round it does.
function turnNormal(normal, i, toHand, back, { x, y, z }, from, to, way) {
  const axes = [x, y, z], n = new Vector3().fromBufferAttribute(normal, i).transformDirection(toHand), own = new Vector3(...axes.map(a => n.dot(a)));
  const beside = new Vector3(+(abs(own.x) < .6), +(abs(own.x) >= .6), 0).cross(own).normalize();
  const [a, b] = [beside, new Vector3().crossVectors(own, beside)].map(t => {
    const next = way(from.map((v, k) => v + .05 * t.getComponent(k)));
    return new Vector3(...next.map((v, k) => v - to[k]));
  });
  a.cross(b).normalize();
  n.set(0, 0, 0);
  axes.forEach((axis, k) => n.addScaledVector(axis, a.getComponent(k)));
  n.transformDirection(back);
  normal.setXYZ(i, n.x, n.y, n.z);
}

// Even out the skin round the corners of a nail, where it turns over into the
// sides of the finger.
function* soften(near, corners, place, passes = 16, swell = -.62) {
  const spots = new Map(), of = new Map();
  for (const [i, at] of near) {
    const key = place(i);
    if (!spots.has(key)) spots.set(key, { id: 3 * spots.size, to: at.to, soft: at.soft, own: [], round: new Set() });
    const spot = spots.get(key);
    spot.own.push(at);
    of.set(i, spot);
  }
  yield;
  for (let k = 0; k < corners.length; k++) {
    const i = corners[k], j = corners[k % 3 === 2 ? k - 2 : k + 1];
    const a = of.get(i), b = of.get(j);
    if (!a && !b) continue;
    if (a && b) a.round.add(b), b.round.add(a);
    else (a ?? b).soft = 0;
  }
  yield;
  const all = [...spots.values()], moving = all.filter(({ soft }) => soft > 0);
  let places = Float64Array.from(all.flatMap(({ to }) => to));
  // Near points count more, so that those of a dense part stay where they are.
  for (const spot of moving) {
    const pull = [...spot.round].map(({ id, to }) => [id, 1 / max(.05, Math.hypot(...to.map((v, k) => v - spot.to[k])))]), sum = pull.reduce((all, [, w]) => all + w, 0);
    for (const part of pull) part[1] /= sum;
    spot.pull = pull;
  }
  for (let pass = 0; pass < passes; pass++) {
    // Every second pass swells what the one before has shrunk (Taubin 1995).
    const share = pass % 2 ? swell : .6, next = places.slice();
    for (const { id, soft, pull } of moving) for (let k = 0; k < 3; k++) {
      let mean = 0;
      for (const [other, w] of pull) mean += w * places[other + k];
      next[id + k] += share * soft * (mean - places[id + k]);
    }
    places = next;
  }
  for (const { id, own } of moving) {
    const to = [...places.slice(id, id + 3)];
    for (const at of own) at.to = to;
  }
}

// Normals of moved vertices, shared along the seam of the texture.
function* smoothNormals({ attributes: { position, normal } }, corners, vertices) {
  const moved = [...vertices], places = plain(position), at = i => placeKey(places, i), held = [];
  const sums = new Map(moved.map(i => [at(i), new Vector3()])), sum = i => held[i] ??= sums.get(at(i)), corner = [new Vector3(), new Vector3(), new Vector3()];
  const faces = [], marked = new Uint8Array(position.count);
  for (const i of moved) marked[i] = 1;
  for (let k = 0; k < corners.length; k += 3) if (marked[corners[k]] || marked[corners[k + 1]] || marked[corners[k + 2]]) faces.push([corners[k], corners[k + 1], corners[k + 2]]);
  yield;
  for (const [n, f] of faces.entries()) {
    if (n % 2048 === 2047) yield;
    corner.forEach((v, j) => v.fromBufferAttribute(position, f[j]));
    const face = corner[1].sub(corner[0]).cross(corner[2].sub(corner[0]));
    for (const i of f) sum(i)?.add(face);
  }
  yield;
  for (const i of moved) {
    const n = sum(i).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  position.needsUpdate = normal.needsUpdate = true;
}
