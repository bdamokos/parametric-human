// Signed distance to the shoe, the foot and the lower leg. The part that
// turns at the ankle and the part that stays with the shin have a field
// each. Leather between the two belongs to both.
import { Vector3, Vector4 } from 'three';

const { floor, ceil, max, min, sqrt, hypot } = Math;
const cell = .0055, gap = 3;

const apart = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

// Sample every triangle more finely than the lattice. The closest sample
// on the outside of the solid stands in for the surface.
function sample(points, faces) {
  const list = [], share = [];
  const split = (a, b, c, depth) => {
    const ab = apart(a, b), bc = apart(b, c), ca = apart(c, a);
    const longest = max(ab, bc, ca);
    if (longest < (.8 * cell) ** 2 || depth > 9) {
      list.push((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3);
      share.push((a.w + b.w + c.w) / 3);
      return;
    }
    if (longest === ab) { const m = a.clone().lerp(b, .5); split(a, m, c, depth + 1); split(m, b, c, depth + 1); }
    else if (longest === bc) { const m = b.clone().lerp(c, .5); split(a, b, m, depth + 1); split(a, m, c, depth + 1); }
    else { const m = c.clone().lerp(a, .5); split(a, b, m, depth + 1); split(m, b, c, depth + 1); }
  };
  for (const [a, b, c] of faces) split(points[a], points[b], points[c], 0);
  for (const p of points) if (p) { list.push(p.x, p.y, p.z); share.push(p.w); }
  span(list, share);
  return { at: Float32Array.from(list), share };
}

// Taut cloth spans a heel loop or the waist of a sole. Close every
// horizontal section to its convex outline.
function span(list, share) {
  const layers = new Map();
  for (let i = 0; i < share.length; i++) {
    const y = floor(list[3 * i + 1] / cell);
    if (!layers.has(y)) layers.set(y, []);
    layers.get(y).push(i);
  }
  const turn = (a, b, c) => (list[3 * b] - list[3 * a]) * (list[3 * c + 2] - list[3 * a + 2])
    - (list[3 * b + 2] - list[3 * a + 2]) * (list[3 * c] - list[3 * a]);
  for (const [y, ids] of layers) {
    ids.sort((a, b) => list[3 * a] - list[3 * b] || list[3 * a + 2] - list[3 * b + 2]);
    const outline = [];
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

export function distanceField(points, faces) {
  const { at, share } = sample(points, faces), count = at.length / 3;
  if (!count) return null;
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
  const nearest = new Int32Array(size).fill(-1), distance = new Float32Array(size).fill(Infinity);
  function offer(n, i) {
    const x = n % row, y = floor(n % slab / row), z = floor(n / slab);
    const d = (at[3 * i] - low[0] - x * cell) ** 2 + (at[3 * i + 1] - low[1] - y * cell) ** 2
      + (at[3 * i + 2] - low[2] - z * cell) ** 2;
    if (d < distance[n]) { distance[n] = d; nearest[n] = i; }
  }
  for (let i = 0; i < count; i++) {
    const n = index(i);
    // The lining and the insole are not in contact with a trouser leg.
    if (solid[n - 1] && solid[n + 1] && solid[n - row] && solid[n + row] && solid[n - slab] && solid[n + slab]) continue;
    offer(n, i);
  }
  const near = [];
  for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    if (z * 9 + y * 3 + x < 0) near.push(x + row * y + slab * z);
  }
  function sweep(sign) {
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const n = sign > 0 ? x + row * y + slab * z : size - 1 - x - row * y - slab * z;
      for (const k of near) if (nearest[n + sign * k] >= 0) offer(n, nearest[n + sign * k]);
    }
  }
  sweep(1); sweep(-1); sweep(1);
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
// free ends of the laces give way to the cloth.
export function footColliders(figure, meshes, leg, reach, loose) {
  const foot = { points: [], faces: [] }, shin = { points: [], faces: [] };
  const inverse = leg.lower.clone().invert();
  const toe = figure.skeleton.bones.indexOf(figure.bones['ball_' + leg.side]);
  const calves = new Set(['calf_', 'calf_half_', 'calf_fold_'].map(k => figure.skeleton.bones.indexOf(figure.bones[k + leg.side])));
  for (const { mesh, position, skinIndex, skinWeight, index } of meshes) {
    // Skin hidden by the trousers has lost its faces. Loose points alone would
    // leave a stack of plates.
    const skip = new Uint8Array(position.length / 3).fill(1);
    for (const i of index) skip[i] = 0;
    for (const { mesh: owner, cord } of loose) if (owner === mesh) skip.fill(1, cord.start, cord.start + cord.sides * cord.rings);
    const a = foot.points.length, own = [];
    const p = new Vector4();
    for (let i = 0; i < position.length / 3; i++) {
      p.set(position[3 * i], position[3 * i + 1], position[3 * i + 2], 0);
      own[i] = 0;
      if (p.x * leg.sign <= 0 || skip[i]) continue;
      p.x -= leg.ankle.x; p.y -= leg.ankle.y; p.z -= leg.ankle.z;
      let w = 0, front = 0;
      for (let k = 0; k < 4; k++) {
        const joint = skinIndex.getComponent(i, k), share = skinWeight.getComponent(i, k);
        if (calves.has(joint)) w += share;
        else if (joint === toe) front += share;
      }
      const q = new Vector3().copy(p).applyQuaternion(inverse);
      p.w = w - front;
      if (q.y > reach) continue;
      if (w < .97) { foot.points[a + i] = p.clone(); own[i] |= 1; }
      if (w > .6) { shin.points[a + i] = new Vector4(q.x, q.y, q.z, 1); own[i] |= 2; }
    }
    foot.points.length = shin.points.length = a + own.length;
    for (let k = 0; k < index.length; k += 3) {
      const i = index[k], j = index[k + 1], l = index[k + 2], both = own[i] & own[j] & own[l];
      if (both & 1) foot.faces.push([a + i, a + j, a + l]);
      if (both & 2) shin.faces.push([a + i, a + j, a + l]);
    }
  }
  return { foot: distanceField(foot.points, foot.faces), shin: distanceField(shin.points, shin.faces) };
}
