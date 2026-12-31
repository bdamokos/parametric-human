// Signed distance to the shoe, the foot and the lower leg. The part that
// turns at the ankle and the part that stays with the shin have a field
// each. Leather between the two belongs to both.
import { Vector3 } from 'three';
import { plain } from '../geometry.mjs';

const { floor, ceil, max, min, sqrt, hypot } = Math;
const cell = .0055, gap = 3;

// Sample every triangle more finely than the lattice. The closest sample
// on the outside of the solid stands in for the surface. `w` is a share that
// goes along with each point.
function* sample(points, faces) {
  const list = [], share = [], fine = (.8 * cell) ** 2;
  function split(ax, ay, az, aw, bx, by, bz, bw, cx, cy, cz, cw, depth) {
    const ab = (ax - bx) * (ax - bx) + (ay - by) * (ay - by) + (az - bz) * (az - bz);
    const bc = (bx - cx) * (bx - cx) + (by - cy) * (by - cy) + (bz - cz) * (bz - cz);
    const ca = (cx - ax) * (cx - ax) + (cy - ay) * (cy - ay) + (cz - az) * (cz - az), longest = max(ab, bc, ca);
    if (longest < fine || depth > 9) {
      list.push((ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3);
      share.push((aw + bw + cw) / 3);
    } else if (longest === ab) {
      const x = ax + (bx - ax) * .5, y = ay + (by - ay) * .5, z = az + (bz - az) * .5, w = aw + (bw - aw) * .5;
      split(ax, ay, az, aw, x, y, z, w, cx, cy, cz, cw, depth + 1);
      split(x, y, z, w, bx, by, bz, bw, cx, cy, cz, cw, depth + 1);
    } else if (longest === bc) {
      const x = bx + (cx - bx) * .5, y = by + (cy - by) * .5, z = bz + (cz - bz) * .5, w = bw + (cw - bw) * .5;
      split(ax, ay, az, aw, bx, by, bz, bw, x, y, z, w, depth + 1);
      split(ax, ay, az, aw, x, y, z, w, cx, cy, cz, cw, depth + 1);
    } else {
      const x = cx + (ax - cx) * .5, y = cy + (ay - cy) * .5, z = cz + (az - cz) * .5, w = cw + (aw - cw) * .5;
      split(ax, ay, az, aw, bx, by, bz, bw, x, y, z, w, depth + 1);
      split(x, y, z, w, bx, by, bz, bw, cx, cy, cz, cw, depth + 1);
    }
  }
  for (const [n, [i, j, k]] of faces.entries()) {
    if (n % 384 === 383) yield;
    const a = points[i], b = points[j], c = points[k];
    split(a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w, c.x, c.y, c.z, c.w, 0);
  }
  for (const p of points) if (p) { list.push(p.x, p.y, p.z); share.push(p.w); }
  yield;
  yield* span(list, share);
  yield;
  return { at: Float32Array.from(list), share };
}

// Taut cloth spans a heel loop or the waist of a sole. Close every
// horizontal section to its convex outline.
function* span(list, share) {
  const layers = new Map();
  for (let i = 0; i < share.length; i++) {
    const y = floor(list[3 * i + 1] / cell);
    if (!layers.has(y)) layers.set(y, []);
    layers.get(y).push(i);
  }
  const turn = (a, b, c) => (list[3 * b] - list[3 * a]) * (list[3 * c + 2] - list[3 * a + 2])
    - (list[3 * b + 2] - list[3 * a + 2]) * (list[3 * c] - list[3 * a]);
  const beyond = (a, b) => (list[3 * a] - list[3 * b] || list[3 * a + 2] - list[3 * b + 2]) > 0;
  // By `x`, then by `z`. Plain numbers, made of a rounded `x` and the place in
  // the row, sort many times faster than pairs. Few of them need a last move.
  const inOrder = ids => {
    const order = Array.from(Float64Array.from(ids, (i, n) => floor((list[3 * i] + 4) * 2 ** 26) * 2 ** 24 + n).sort(), key => ids[key % 2 ** 24]);
    order.forEach((i, n) => {
      for (; n && beyond(order[n - 1], i); n--) order[n] = order[n - 1];
      order[n] = i;
    });
    return order;
  };
  yield;
  let seen = 0;
  for (const [y, row] of layers) {
    if ((seen += row.length) > 4096) {
      seen = 0;
      yield;
    }
    const outline = [], ids = inOrder(row);
    for (const side of [ids, ids.toReversed()]) {
      const start = outline.length;
      for (const i of side) {
        while (outline.length > start + 1 && turn(outline.at(-2), outline.at(-1), i) <= 0) outline.pop();
        outline.push(i);
      }
    }
    for (let k = 1; k < outline.length; k++) {
      const a = outline[k - 1], b = outline[k];
      const steps = ceil(hypot(list[3 * b] - list[3 * a], list[3 * b + 2] - list[3 * a + 2]) / (.6 * cell));
      for (let j = 1; j < steps; j++) {
        const t = j / steps, mix = n => list[n + 3 * a] * (1 - t) + list[n + 3 * b] * t;
        list.push(mix(0), (y + .5) * cell, mix(2));
        share.push(share[a] * (1 - t) + share[b] * t);
      }
    }
  }
}

export function* distanceField(points, faces) {
  const { at, share } = yield* sample(points, faces), count = at.length / 3;
  if (!count) return null;
  yield;
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < at.length; i++) {
    low[i % 3] = min(low[i % 3], at[i]);
    high[i % 3] = max(high[i % 3], at[i]);
  }
  for (let k = 0; k < 3; k++) low[k] -= gap * cell;
  const [nx, ny, nz] = low.map((v, k) => ceil((high[k] - v) / cell) + gap + 1);
  const size = nx * ny * nz, row = nx, slab = nx * ny;
  const index = i => {
    const x = floor((at[3 * i] - low[0]) / cell + .5), y = floor((at[3 * i + 1] - low[1]) / cell + .5);
    return x + row * y + slab * floor((at[3 * i + 2] - low[2]) / cell + .5);
  };
  // A horizontal section through a foot has no notches worth keeping.
  // Fill between its extremes, closing the throat and the bow.
  const first = new Int16Array(ny * nz).fill(nx), last = new Int16Array(ny * nz).fill(-1);
  const heel = new Int16Array(slab).fill(nz), toe = new Int16Array(slab).fill(-1);
  for (let i = 0; i < count; i++) {
    const n = index(i), z = floor(n / slab), y = floor(n % slab / row), x = n % row;
    const a = z * ny + y, b = y * nx + x;
    first[a] = min(first[a], x); last[a] = max(last[a], x);
    heel[b] = min(heel[b], z); toe[b] = max(toe[b], z);
  }
  const solid = new Uint8Array(size);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = first[z * ny + y]; x <= last[z * ny + y]; x++) {
    if (z >= heel[y * nx + x] && z <= toe[y * nx + x]) solid[x + row * y + slab * z] = 1;
  }
  yield;
  const nearest = new Int32Array(size).fill(-1), distance = new Float32Array(size).fill(Infinity), from = new Float64Array(3 * count);
  for (let i = 0; i < 3 * count; i++) from[i] = at[i] - low[i % 3];
  // Whether sample `i` is the closest so far to a node of the lattice.
  function offer(n, i, X, Y, Z) {
    const x = from[3 * i] - X, y = from[3 * i + 1] - Y, z = from[3 * i + 2] - Z, d = x * x + y * y + z * z;
    if (d < distance[n]) { distance[n] = d; nearest[n] = i; }
  }
  for (let i = 0; i < count; i++) {
    const n = index(i);
    // The lining and the insole are not in contact with a trouser leg.
    if (solid[n - 1] && solid[n + 1] && solid[n - row] && solid[n + row] && solid[n - slab] && solid[n + slab]) continue;
    offer(n, i, n % row * cell, floor(n % slab / row) * cell, floor(n / slab) * cell);
  }
  yield;
  const near = [];
  for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    if (z * 9 + y * 3 + x < 0) near.push(x + row * y + slab * z);
  }
  function* sweep(sign) {
    const steps = Int32Array.from(near, k => sign * k), place = (k, n) => (sign > 0 ? k : n - 1 - k);
    for (let z = 1; z < nz - 1; z++) {
      if (!(z % 16)) yield;
      for (let y = 1; y < ny - 1; y++) {
        const Z = place(z, nz) * cell, Y = place(y, ny) * cell, start = slab * place(z, nz) + row * place(y, ny);
        for (let x = 1; x < nx - 1; x++) {
          const n = start + place(x, nx), X = place(x, nx) * cell;
          for (let k = 0; k < steps.length; k++) {
            const i = nearest[n + steps[k]];
            if (i >= 0 && i !== nearest[n]) offer(n, i, X, Y, Z);
          }
        }
      }
    }
  }
  for (const sign of [1, -1, 1]) yield* sweep(sign);
  yield;
  const value = new Float32Array(size), blend = new Float32Array(size);
  for (let n = 0; n < size; n++) {
    blend[n] = nearest[n] < 0 ? 0 : share[nearest[n]];
    value[n] = solid[n] ? -sqrt(distance[n]) : min(.1, sqrt(distance[n]));
  }
  const [ox, oy, oz] = low;
  // The calf's share in the nearest leather, or the toe's as a negative
  // number, for undoing the bend in a shoe.
  function weight(x, y, z) {
    const i = floor((x - ox) / cell + .5), j = floor((y - oy) / cell + .5), k = floor((z - oz) / cell + .5);
    return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : blend[i + row * j + slab * k];
  }
  // Trilinear distance and its gradient. Well clear of the leather, the
  // nearest sample or the edge of the box is a safe lower bound. Pass `exact`
  // for the distance itself inside the box.
  function contact(x, y, z, normal, exact) {
    x = (x - ox) / cell; y = (y - oy) / cell; z = (z - oz) / cell;
    if (!(x > 0 && y > 0 && z > 0 && x < nx - 1 && y < ny - 1 && z < nz - 1)) {
      return cell * (gap - 1 + max(-x, -y, -z, x - nx + 1, y - ny + 1, z - nz + 1));
    }
    const i = floor(x), j = floor(y), k = floor(z), n = i + row * j + slab * k;
    if (!exact && value[n] > 4 * cell) return value[n] - 1.8 * cell;
    x -= i; y -= j; z -= k;
    const a = value[n], b = value[n + 1], c = value[n + row], d = value[n + row + 1];
    const e = value[n + slab], f = value[n + slab + 1], g = value[n + slab + row], h = value[n + slab + row + 1];
    const ab = a + (b - a) * x, cd = c + (d - c) * x, ef = e + (f - e) * x, gh = g + (h - g) * x;
    const lo = ab + (cd - ab) * y, hi = ef + (gh - ef) * y;
    const gx = ((b - a) * (1 - y) + (d - c) * y) * (1 - z) + ((f - e) * (1 - y) + (h - g) * y) * z;
    const gy = (cd - ab) * (1 - z) + (gh - ef) * z, gz = hi - lo;
    const scale = 1 / (hypot(gx, gy, gz) || 1);
    normal[0] = gx * scale; normal[1] = gy * scale; normal[2] = gz * scale;
    return lo + (hi - lo) * z;
  }
  return { contact, weight };
}

// Sort one leg's skin and leather by joint. A shaft bends around the
// ankle, so its own field is measured down the straightened shin. The
// free ends of the laces give way to the cloth. `whole` is the skin with the
// calf that the trousers hide: a shin that lies down carries the cloth on it.
export function* footColliders(figure, meshes, leg, reach, loose) {
  const foot = { points: [], faces: [] }, shin = { points: [], faces: [] };
  const inverse = leg.lower.clone().invert(), p = new Vector3(), q = new Vector3(), up = new Vector3(0, 1, 0).applyQuaternion(leg.lower);
  const toe = figure.skeleton.bones.indexOf(figure.bones['ball_' + leg.side]);
  const calves = new Set(['calf_', 'calf_half_'].map(k => figure.skeleton.bones.indexOf(figure.bones[k + leg.side])));
  for (const { mesh, position, skinIndex, skinWeight, index, whole = index } of meshes) {
    // Skin hidden by the trousers has lost its faces. Loose points alone would
    // leave a stack of plates.
    const skip = new Uint8Array(position.length / 3).fill(1), hidden = new Uint8Array(position.length / 3);
    for (const i of whole) { skip[i] = 0; hidden[i] = 1; }
    for (const i of index) hidden[i] = 0;
    for (const { mesh: owner, cord } of loose) if (owner === mesh) skip.fill(1, cord.start, cord.start + cord.sides * cord.rings);
    const count = position.length / 3, own = new Uint8Array(count), ids = new Int32Array(count), joints = plain(skinIndex), weights = plain(skinWeight);
    for (let i = 0; i < count; i++) {
      if (position[3 * i] * leg.sign <= 0 || skip[i]) continue;
      p.set(position[3 * i] - leg.ankle.x, position[3 * i + 1] - leg.ankle.y, position[3 * i + 2] - leg.ankle.z);
      // Most of the body is far above.
      if (p.dot(up) > reach + .001 || q.copy(p).applyQuaternion(inverse).y > reach) continue;
      let w = 0, front = 0;
      for (let k = 4 * i; k < 4 * i + 4; k++) {
        if (calves.has(joints[k])) w += weights[k];
        else if (joints[k] === toe) front += weights[k];
      }
      // Leather between the two gets a place in both.
      ids[i] = foot.points.length;
      const between = w < .97 && !hidden[i], high = w > .6;
      if (between || high) {
        foot.points.push(between ? { x: p.x, y: p.y, z: p.z, w: w - front } : null);
        shin.points.push(high ? { x: q.x, y: q.y, z: q.z, w: 1 } : null);
      }
      own[i] = between + 2 * high;
    }
    yield;
    for (let k = 0; k < whole.length; k += 3) {
      const i = whole[k], j = whole[k + 1], l = whole[k + 2], both = own[i] & own[j] & own[l];
      if (both & 1) foot.faces.push([ids[i], ids[j], ids[l]]);
      if (both & 2) shin.faces.push([ids[i], ids[j], ids[l]]);
    }
  }
  yield;
  return { foot: yield* distanceField(foot.points, foot.faces), shin: yield* distanceField(shin.points, shin.faces) };
}
