// Hold every hanging garment off the clothes beneath it. The outer cloth is
// sampled on a coarse net of nodes. Each pose, the net finds how far the
// inner surface comes through, solves for the least displacement that clears
// it, and passes the result to the shell, its lining and its trims together.
// The solve starts from the posed pattern, so it depends on the pose alone.
import { MathUtils, Matrix4, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { poseShading } from './cloth-shading.mjs';
import { bellies } from './grown.mjs';
import { finish, incomplete, made } from './pose-grid.mjs';
import { apart, coatSide, fleshCuts, lapDrawn, lapShapes, lapShare, lapTaut, lapTucked, limbs, seatedCloth } from './seated.mjs';

const { smoothstep, clamp, lerp } = MathUtils;
const pitch = .019, cell = .022;
// Cloth thickness between the two faces, the room an allowance out of sight
// needs, and the deepest crossing to resolve.
const gap = .0045, hidden = .001, reach = .1;
// Room around the middle of a patch of cloth that keeps all of it clear.
const clear = .012;
// The turned back of a hem meets the creases of the trousers before its face
// does, and needs this much more room while the wearer is up.
const swing = .0065;
// Pressed over a lap, cloth takes up a little more.
const lie = .0015;
const chord = .008;
// Room between a skirt and the coat that lies on it, and how much of that the
// legs may not take when they push the skirt out.
const spare = .010, kept = .004;
// On the lap what is up to the thin measure behind the face keeps its spacing,
// and the rest is pressed flat. An upper front clears the one beneath by the
// tight measure.
const tight = .0012, thin = .002, flat = .0015;
// Stitches above this height over the waist belong to the chest.
const blend = [.13, .24];

// Sewn clothes come to rest on their own.
const isGarment = mesh => mesh.isSkinnedMesh && !mesh.userData.sewn && mesh.material.name?.startsWith('Garment_');
const isSkin = mesh => mesh.isSkinnedMesh && mesh.material.name === 'Human_skin';
// A bare lap has skin on it, or tights, which stand a little off that.
const isBare = mesh => isSkin(mesh) || isGarment(mesh) && mesh.material.name.startsWith('Garment_legwear_');
const slotOf = mesh => mesh.material.name.slice(8);
// What lies on the lap by itself under a coat: a skirt, or the lower part of a tunic.
const onLap = ({ kind, data }) => kind === 'skirt' || data.tunic;

// The corners of the triangles. A garment without an index repeats them, so
// use the first stitch in each place of the pattern.
function cornersOf({ geometry: { index, userData } }, array) {
  if (index) return (userData.sewnIndex ?? index).array;
  const places = new Map();
  return Uint32Array.from({ length: array.length / 3 }, (_, i) => {
    const place = array.subarray(3 * i, 3 * i + 3).join();
    if (!places.has(place)) places.set(place, i);
    return places.get(place);
  });
}

// One affine blend per joint, in the frame of the figure root. All nets of a
// figure share it. `read` brings it up to date, and `turn` counts how often a
// joint had moved since.
const palettes = new WeakMap();
export function paletteOf({ root, skeleton }) {
  if (palettes.has(skeleton)) return palettes.get(skeleton);
  const bones = new Float64Array(12 * skeleton.bones.length), inverse = new Matrix4(), m = new Matrix4();
  const palette = { bones, turn: 1, read() {
    let moved = false;
    inverse.copy(root.matrixWorld).invert();
    for (let j = 0, k = 0; j < skeleton.bones.length; j++) {
      const { elements: e } = m.multiplyMatrices(inverse, skeleton.bones[j].matrixWorld).multiply(skeleton.boneInverses[j]);
      for (let c = 0; c < 16; c += 4) for (let r = c; r < c + 3; r++, k++) if (bones[k] !== e[r]) {
        bones[k] = e[r];
        moved = true;
      }
    }
    if (moved) palette.turn++;
  } };
  palettes.set(skeleton, palette);
  return palette;
}

// Written out per element, since every stitch passes here in every pose.
export function blendInto(m, bones, joints, weights, i) {
  let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, l = 0, x = 0, y = 0, z = 0;
  for (let j = 4 * i; j < 4 * i + 4; j++) {
    const w = weights[j], k = 12 * joints[j];
    if (!w) continue;
    a += w * bones[k]; b += w * bones[k + 1]; c += w * bones[k + 2];
    d += w * bones[k + 3]; e += w * bones[k + 4]; f += w * bones[k + 5];
    g += w * bones[k + 6]; h += w * bones[k + 7]; l += w * bones[k + 8];
    x += w * bones[k + 9]; y += w * bones[k + 10]; z += w * bones[k + 11];
  }
  m[0] = a; m[1] = b; m[2] = c; m[3] = d; m[4] = e; m[5] = f;
  m[6] = g; m[7] = h; m[8] = l; m[9] = x; m[10] = y; m[11] = z;
}

// The joints that carry some stitches, without the empty slots, as places in
// the palette.
function carriersOf({ geometry: { attributes: { skinIndex, skinWeight } } }, ids) {
  const starts = new Uint32Array(ids.length + 1), links = [], shares = [];
  for (let v = 0; v < ids.length; v++) {
    for (let j = 4 * ids[v]; j < 4 * ids[v] + 4; j++) if (skinWeight.array[j]) { links.push(12 * skinIndex.array[j]); shares.push(skinWeight.array[j]); }
    starts[v + 1] = links.length;
  }
  return { starts, links: Uint16Array.from(links), shares: Float64Array.from(shares) };
}
// Skin one of them from its place in the pattern.
function skinInto(bones, { starts, links, shares }, v, x, y, z, out, at) {
  let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, l = 0, X = 0, Y = 0, Z = 0;
  for (let j = starts[v], end = starts[v + 1]; j < end; j++) {
    const w = shares[j], k = links[j];
    a += w * bones[k]; b += w * bones[k + 1]; c += w * bones[k + 2];
    d += w * bones[k + 3]; e += w * bones[k + 4]; f += w * bones[k + 5];
    g += w * bones[k + 6]; h += w * bones[k + 7]; l += w * bones[k + 8];
    X += w * bones[k + 9]; Y += w * bones[k + 10]; Z += w * bones[k + 11];
  }
  out[at] = a * x + d * y + g * z + X;
  out[at + 1] = b * x + e * y + h * z + Y;
  out[at + 2] = c * x + f * y + l * z + Z;
}

const skinMatrix = new Float64Array(12);
function posePoints(mesh, ids, bones, out, at, pattern, count = ids.length) {
  const { attributes } = mesh.geometry, { skinIndex: { array: joints }, skinWeight: { array: weights } } = attributes;
  // Who reads the positions of a mesh has its clothes laid first, which only those that are posed need.
  const m = skinMatrix, p = pattern ?? attributes.position.array;
  for (let n = 0; n < count; n++, at += 3) {
    const i = ids[n], x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    blendInto(m, bones, joints, weights, i);
    out[at] = m[0] * x + m[3] * y + m[6] * z + m[9];
    out[at + 1] = m[1] * x + m[4] * y + m[7] * z + m[10];
    out[at + 2] = m[2] * x + m[5] * y + m[8] * z + m[11];
  }
}

// Triangles in a dense block of cells, rebuilt from the posed inner surface.
// Each gets a ball around it once a ray comes near, which passes most by.
function triangleField(faces, points) {
  const total = faces.length / 3, low = new Float64Array(3), size = new Int32Array(3), seen = new Uint32Array(total);
  const bins = new Int32Array(points.length), spans = new Int32Array(4 * total), balls = new Float32Array(4 * total);
  const corners = Uint32Array.from(new Set(faces)), used = new Uint32Array(total + 1), normal = new Float64Array(3);
  for (let t = 0, met = new Set(); t < total; t++) used[t + 1] = met.add(faces[3 * t]).add(faces[3 * t + 1]).add(faces[3 * t + 2]).size;
  let start = new Int32Array(0), fill = start, items = start, stamp = 0;
  const built = { bounds: new Float64Array(6).fill(NaN), total: -1 };
  function enclose(t) {
    const a = 3 * faces[3 * t], b = 3 * faces[3 * t + 1], c = 3 * faces[3 * t + 2], q = 4 * t;
    const x = (points[a] + points[b] + points[c]) / 3, y = (points[a + 1] + points[b + 1] + points[c + 1]) / 3;
    const z = (points[a + 2] + points[b + 2] + points[c + 2]) / 3;
    let far = 0;
    for (let n = 0, i = a; n < 3; n++, i = n === 1 ? b : c) {
      const dx = points[i] - x, dy = points[i + 1] - y, dz = points[i + 2] - z, d = dx * dx + dy * dy + dz * dz;
      if (d > far) far = d;
    }
    balls[q] = x; balls[q + 1] = y; balls[q + 2] = z;
    // A margin for the rounding of the ball and of the edge test.
    balls[q + 3] = 1.01 * Math.sqrt(far) + 1e-6;
  }
  // The first so many triangles, or all of them. Where none has moved since the
  // last time, the same space holds what it held.
  function build(bounds, total = used.length - 1, moved = true) {
    if (!moved && total === built.total && built.bounds.every((v, a) => v === bounds[a])) return;
    built.bounds.set(bounds);
    built.total = total;
    for (let a = 0; a < 3; a++) {
      low[a] = bounds[a] - reach;
      size[a] = Math.ceil((bounds[a + 3] + reach - low[a]) / cell);
    }
    const sx = size[0], sy = size[1], sz = size[2], count = sx * sy * sz;
    if (start.length < count + 1) {
      start = new Int32Array(count + 1);
      fill = new Int32Array(count + 1);
    } else start.fill(0);
    for (let n = 0, end = used[total]; n < end; n++) {
      const i = 3 * corners[n];
      bins[i] = Math.floor((points[i] - low[0]) / cell);
      bins[i + 1] = Math.floor((points[i + 1] - low[1]) / cell);
      bins[i + 2] = Math.floor((points[i + 2] - low[2]) / cell);
    }
    // The cells a triangle spans: the first, and how many more on each axis.
    for (let t = 0; t < total; t++) {
      const q = 4 * t, a = 3 * faces[3 * t], b = 3 * faces[3 * t + 1], c = 3 * faces[3 * t + 2];
      const y0 = Math.max(0, Math.min(bins[a + 1], bins[b + 1], bins[c + 1])), y1 = Math.min(sy - 1, Math.max(bins[a + 1], bins[b + 1], bins[c + 1]));
      spans[q + 1] = -1;
      balls[q + 3] = 0;
      if (y1 < y0) continue;
      const x0 = Math.max(0, Math.min(bins[a], bins[b], bins[c])), x1 = Math.min(sx - 1, Math.max(bins[a], bins[b], bins[c]));
      const z0 = Math.max(0, Math.min(bins[a + 2], bins[b + 2], bins[c + 2])), z1 = Math.min(sz - 1, Math.max(bins[a + 2], bins[b + 2], bins[c + 2]));
      if (x1 < x0 || z1 < z0) continue;
      const first = spans[q] = (x0 * sy + y0) * sz + z0, dx = spans[q + 1] = x1 - x0, dy = spans[q + 2] = y1 - y0, dz = spans[q + 3] = z1 - z0;
      for (let x = 0; x <= dx; x++) for (let y = 0; y <= dy; y++) for (let z = 0, i = first + (x * sy + y) * sz; z <= dz; z++) start[i + z + 1]++;
    }
    for (let c = 0; c < count; c++) start[c + 1] += start[c];
    if (items.length < start[count]) items = new Int32Array(Math.ceil(1.3 * start[count]));
    fill.set(start);
    for (let t = 0; t < total; t++) {
      const q = 4 * t, first = spans[q], dx = spans[q + 1], dy = spans[q + 2], dz = spans[q + 3];
      for (let x = 0; x <= dx; x++) for (let y = 0; y <= dy; y++) for (let z = 0, i = first + (x * sy + y) * sz; z <= dz; z++) items[fill[i + z]++] = t;
    }
  }
  // The outermost face within the window along a ray, or -Infinity. Seen from
  // outside, the ray first enters the clothes, and what lies past that is the
  // far side of a limb. A lining enters too, but the cloth ends right after it.
  const hits = new Float64Array(160);
  function ray(ox, oy, oz, nx, ny, nz, off, far) {
    const sx = size[0], sy = size[1], sz = size[2], from = start, list = items, end = far + .5 * cell;
    // Counted from well outside the block, so that dropping the fraction rounds down.
    const aside = 64, gx = (ox - low[0]) / cell + aside, gy = (oy - low[1]) / cell + aside, gz = (oz - low[2]) / cell + aside;
    const hx = nx / cell, hy = ny / cell, hz = nz / cell;
    let count = 0, door = Infinity, last = -1;
    if (++stamp === 0xffffffff) { seen.fill(0); stamp = 1; }
    const now = stamp;
    for (let s = -off; s < end; s += .5 * cell) {
      const x = (gx + s * hx | 0) - aside, y = (gy + s * hy | 0) - aside, z = (gz + s * hz | 0) - aside;
      if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) continue;
      const c = (x * sy + y) * sz + z;
      if (c === last) continue;
      last = c;
      for (let q = from[c], stop = from[c + 1]; q < stop; q++) {
        const t = list[q];
        if (seen[t] === now) continue;
        seen[t] = now;
        if (!balls[4 * t + 3]) enclose(t);
        const cx = balls[4 * t] - ox, cy = balls[4 * t + 1] - oy, cz = balls[4 * t + 2] - oz, r = balls[4 * t + 3];
        const ahead = cx * nx + cy * ny + cz * nz;
        if (cx * cx + cy * cy + cz * cz - ahead * ahead > r * r || ahead + r < -off || ahead - r > far) continue;
        const a = 3 * faces[3 * t], b = 3 * faces[3 * t + 1], d = 3 * faces[3 * t + 2];
        const ax = points[a], ay = points[a + 1], az = points[a + 2];
        const ux = points[b] - ax, uy = points[b + 1] - ay, uz = points[b + 2] - az;
        const vx = points[d] - ax, vy = points[d + 1] - ay, vz = points[d + 2] - az;
        const px = uy * vz - uz * vy, py = uz * vx - ux * vz, pz = ux * vy - uy * vx;
        const facing = px * nx + py * ny + pz * nz;
        if (facing * facing < .02 * (px * px + py * py + pz * pz)) continue;
        const wx = ax - ox, wy = ay - oy, wz = az - oz;
        const rx = wy * nz - wz * ny, ry = wz * nx - wx * nz, rz = wx * ny - wy * nx;
        const v = -(rx * ux + ry * uy + rz * uz) / facing, u = (rx * vx + ry * vy + rz * vz) / facing;
        if (u < -.001 || v < -.001 || u + v > 1.001) continue;
        const along = (wx * px + wy * py + wz * pz) / facing;
        if (along < -off || along >= far) continue;
        if (facing < 0) door = along > 0 ? Math.min(door, along) : door;
        else if (count < 156) { hits[count] = along; hits[count + 1] = px; hits[count + 2] = py; hits[count + 3] = pz; count += 4; }
      }
    }
    let best = -Infinity;
    for (let h = 0; h < count; h += 4) if (hits[h] > best && hits[h] < door + .009) {
      best = hits[h];
      normal[0] = hits[h + 1]; normal[1] = hits[h + 2]; normal[2] = hits[h + 3];
    }
    return best;
  }
  return { build, ray, normal };
}

// The hanging cloth is a tube, sampled in even columns around the body and in
// rows from the chest to its own hem. Every stitch follows the nine nodes
// around its place on the tube. Height over the face plays no part, so the
// shell, its lining, a placket and a pocket all move as one thickness. A shirt
// front sewn into a coat rides along behind it, but gives it no shape.
const slots = 9;
function* net(meshes, riders, belt, isArm, cut, closed, partedFront, top = belt + blend[1], undone = closed && !closed.fastened) {
  const parts = [...meshes, ...riders].map(mesh => {
    const array = cut.get(mesh), ids = [];
    for (let i = 0; i < array.length / 3; i++) if (array[3 * i + 1] < top && !isArm(mesh, i)) ids.push(i);
    return { mesh, ids: Uint32Array.from(ids) };
  }).filter(part => part.ids.length);
  const count = parts.reduce((sum, { ids }) => sum + ids.length, 0), rest = new Float64Array(3 * count), faces = [];
  let n = 0, faced = 0, bottom = Infinity, axis = 0;
  for (const { mesh, ids } of parts) {
    const array = cut.get(mesh), index = cornersOf(mesh, array), map = new Int32Array(array.length / 3).fill(-1);
    for (const i of ids) {
      for (let a = 0; a < 3; a++) rest[3 * n + a] = array[3 * i + a];
      map[i] = n++;
    }
    if (riders.includes(mesh)) continue;
    for (; faced < n; faced++) {
      bottom = Math.min(bottom, rest[3 * faced + 1]);
      axis += rest[3 * faced + 2];
    }
    for (let k = 0; k < index.length; k += 3) {
      const face = [0, 1, 2].map(j => map[index[k + j]]);
      if (face.every(i => i >= 0)) faces.push(...face);
    }
  }
  if (bottom > belt - .03) return null;
  yield;
  axis /= faced;

  const cols = 64, fine = .003, levels = Math.ceil((top - bottom) / fine) + 1;
  const turnOf = i => {
    const a = Math.atan2(rest[3 * i], rest[3 * i + 2] - axis) / (2 * Math.PI) * cols - .5;
    return a < 0 ? a + cols : a;
  };
  const angle = Float64Array.from({ length: count }, (_, i) => turnOf(i));
  const radius = i => Math.hypot(rest[3 * i], rest[3 * i + 2] - axis);
  // The bodice that parted fronts leave behind stays on the body.
  const bodice = new Float32Array(count);
  if (undone) for (let m = 0, i = 0; m < parts.length; m++) for (const id of parts[m].ids) {
    const x = rest[3 * i], moved = Math.abs(x - closed.get(parts[m].mesh)[3 * id]);
    if (rest[3 * i + 2] > axis) bodice[i] = smoothstep(rest[3 * i + 1] - belt, -.05, -.02)
      * (1 - smoothstep(Math.abs(x), .05, .09)) * (1 - smoothstep(moved, .001, .01));
    i++;
  }
  // Pieces of cloth are joined where their stitches meet. A pocket, a flap or
  // a button is a small piece on top of a large one.
  const root = Int32Array.from({ length: count }, (_, i) => i), seams = new Map();
  const find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (let i = 0; i < count; i++) {
    const key = [0, 1, 2].map(a => Math.round(rest[3 * i + a] * 1e5)).join();
    if (seams.has(key)) root[i] = seams.get(key);
    else seams.set(key, i);
  }
  yield;
  for (let k = 0; k < faces.length; k += 3) {
    const a = find(faces[k]);
    root[find(faces[k + 1])] = a;
    root[find(faces[k + 2])] = a;
  }
  const pieces = [...Map.groupBy(root.subarray(0, faced).keys(), find).values()].map(list => {
    const low = [Infinity, Infinity, Infinity], high = low.map(v => -v);
    for (const i of list) for (let a = 0; a < 3; a++) {
      low[a] = Math.min(low[a], rest[3 * i + a]);
      high[a] = Math.max(high[a], rest[3 * i + a]);
    }
    return { list, low, high, extent: Math.hypot(...high.map((v, a) => v - low[a])) };
  });
  yield;
  const widest = Math.max(...pieces.map(p => p.extent)), patch = new Uint8Array(count);
  for (const { list, extent } of pieces) if (extent < .5 * widest) for (const i of list) patch[i] = 1;

  // Look at the pattern from its axis and keep the outermost face, first of
  // the large pieces and then of the small ones where there is nothing else.
  const depth = new Float64Array(cols * levels).fill(-1), hit = new Int32Array(cols * levels), bary = new Float64Array(2 * cols * levels);
  const settled = new Uint8Array(cols * levels);
  for (const small of [0, 1]) {
    for (let k = 0; k < depth.length; k++) settled[k] = depth[k] > 0;
    for (let k = 0; k < faces.length; k += 3) {
      if (k % 12288 === 12285) yield;
      if (patch[faces[k]] === small) project(k);
    }
  }
  function project(k) {
    const [i, j, l] = faces.slice(k, k + 3), a = angle[i];
    const near = x => x - a > cols / 2 ? x - cols : a - x > cols / 2 ? x + cols : x;
    const b = near(angle[j]), c = near(angle[l]);
    const p = (top - rest[3 * i + 1]) / fine, q = (top - rest[3 * j + 1]) / fine, r = (top - rest[3 * l + 1]) / fine;
    const area = (b - a) * (r - p) - (c - a) * (q - p);
    if (Math.abs(area) < 1e-9 || bodice[i] + bodice[j] + bodice[l] > 1.5) return;
    const R = [radius(i), radius(j), radius(l)];
    for (let x = Math.ceil(Math.min(a, b, c)); x <= Math.max(a, b, c); x++) {
      for (let y = Math.max(0, Math.ceil(Math.min(p, q, r))); y <= Math.min(levels - 1, Math.max(p, q, r)); y++) {
        const v = ((x - a) * (r - p) - (c - a) * (y - p)) / area, w = ((b - a) * (y - p) - (x - a) * (q - p)) / area;
        if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) continue;
        const d = R[0] + v * (R[1] - R[0]) + w * (R[2] - R[0]), at = (x + cols) % cols * levels + y;
        if (settled[at] || d <= depth[at]) continue;
        depth[at] = d;
        hit[at] = k;
        bary[2 * at] = v;
        bary[2 * at + 1] = w;
      }
    }
  }
  yield;
  // Triangles that all run on past the chest leave nothing to hang.
  const filled = [...depth.keys()].filter(at => depth[at] > 0);
  if (!filled.length) return null;
  // Even out the hem over a few columns to keep the grain of the net.
  const hems = Array.from({ length: cols }, (_, c) => {
    for (let y = levels - 1; y > 0; y--) if (depth[c * levels + y] > 0) return y;
    return 1;
  });
  // A column in the opening of the fronts runs beside the edge of its own front. With
  // the nearest one instead, a row would change sides and sew both fronts together.
  const beside = (c, holds) => {
    const way = c < cols / 4 ? 1 : c >= .75 * cols ? -1 : 0;
    for (let step = 0; way && step < cols / 4; step++) if (holds((c + way * step + cols) % cols)) return (c + way * step + cols) % cols;
    for (let step = 0; step < cols / 2; step++) for (const a of [-step, step]) if (holds((c + a + cols) % cols)) return (c + a + cols) % cols;
    return c;
  };
  // Its rows stay level with those of the fronts, however they curve away.
  if (partedFront) for (const step of [1, -1]) for (let n = 0; n < 2 * cols; n++) {
    const c = (step * n + 2 * cols) % cols;
    hems[c] = Math.max(hems[c], hems[(c - step + cols) % cols] - 4);
  }
  const hem = hems.map((h, c) => {
    const [a, b] = [hems.at(c - 1), hems[(c + 1) % cols]];
    return Math.min(h, (a + 2 * h + b) / 4);
  });
  const rows = 2 * Math.ceil(levels * fine / pitch / 2), size = cols * (rows + 1);
  const nearby = (c, y) => {
    const away = at => Math.hypot((Math.floor(at / levels) - c + 1.5 * cols) % cols - .5 * cols, (at % levels - y) * fine / pitch);
    return filled.reduce((best, at) => away(at) < away(best) ? at : best);
  };
  // Each node rides on the triangle it was cut from.
  const corners = new Int32Array(3 * size), mix = new Float64Array(3 * size), pattern = new Float64Array(3 * size);
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    if (r % 16 === 15 && !c) yield;
    const y = Math.round(hem[c] * r / rows), found = [];
    if (partedFront) {
      const at = beside(c, k => depth[k * levels + y] > 0) * levels + y;
      if (depth[at] > 0) found.push(at);
    }
    // An armhole leaves a hole in the side; borrow the cloth beside it, or
    // the nearest there is.
    for (let step = 1; !found.length && step < cols; step++) for (const a of [0, -step, step]) for (const b of [0, -3 * step, 3 * step]) {
      const at = (c + a + cols) % cols * levels + clamp(y + b, 0, levels - 1);
      if (depth[at] > 0) found.push(at);
    }
    const at = found[0] ?? nearby(c, y), j = 3 * (r * cols + c), v = bary[2 * at], w = bary[2 * at + 1];
    [1 - v - w, v, w].forEach((share, k) => {
      const i = corners[j + k] = faces[hit[at] + k];
      mix[j + k] = share;
      for (let a = 0; a < 3; a++) pattern[j + a] += share * rest[3 * i + a];
    });
  }

  yield;
  const near = new Int32Array(slots * count), share = new Float32Array(slots * count);
  // Beyond the first and last rows the cloth is carried by the edge.
  const weights = t => Math.abs(t) <= .5 ? [.5 * (.5 - t) ** 2, .75 - t * t, .5 * (.5 + t) ** 2]
    : t > 0 ? [0, 1 - t, t] : [-t, 1 + t, 0];
  function bind(i, turn, y) {
    const c = Math.floor(turn), f = turn - c, down = (top - y) / fine;
    const v = rows * down / lerp(hem[c % cols], hem[(c + 1) % cols], f);
    const r = clamp(Math.round(v), 1, rows - 1), middle = Math.round(turn), across = weights(turn - middle);
    const along = weights(clamp(v - r, -1, 1));
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      near[slots * i + 3 * a + b] = (r + a - 1) * cols + (middle + b - 1 + cols) % cols;
      share[slots * i + 3 * a + b] = along[a] * across[b];
    }
  }
  for (let i = 0; i < count; i++) bind(i, angle[i], rest[3 * i + 1]);
  // Buttons and rivets stay rigid. Follow one point under their middle.
  for (const { list, low, high, extent } of pieces) {
    if (extent > .045) continue;
    const turn = Math.atan2(low[0] + high[0], low[2] + high[2] - 2 * axis) / (2 * Math.PI) * cols - .5;
    for (const i of list) bind(i, turn < 0 ? turn + cols : turn, (low[1] + high[1]) / 2);
  }

  const away = new Float64Array(size);
  function nearest(i) {
    const x = rest[i], y = rest[i + 1], z = rest[i + 2];
    let least = Infinity, first = 0, sum = 0, turn = 0;
    for (let j = 0; j < size; j++) {
      away[j] = Math.hypot(pattern[3 * j] - x, pattern[3 * j + 1] - y, pattern[3 * j + 2] - z);
      if (away[j] < least) {
        least = away[j];
        first = j % cols;
      }
    }
    for (let j = 0; j < size; j++) {
      const w = Math.exp((least * least - away[j] * away[j]) / 2e-4), c = (j % cols - first + 1.5 * cols) % cols - .5 * cols;
      sum += w;
      turn += w * c;
    }
    return (first + turn / sum + cols) % cols;
  }

  // Test the cloth against what is beneath about once a centimetre, and along
  // a long edge, where it would cut the corner over a thigh. A sample is a
  // place on the edge between two stitches.
  yield;
  const face = [], backing = [], taken = new Set(), tucked = new Float32Array(count), open = new Uint8Array(count);
  let asked = 0;
  for (let i = 0; i < faced; i++) {
    if (i % 250 === 249 || asked > 24) {
      asked = 0;
      yield;
    }
    if (bodice[i] > .5) continue;
    const y = Math.max(0, Math.round((top - rest[3 * i + 1]) / fine)), c = Math.floor(angle[i]);
    const [a, b] = [c, c + 1].map(k => (k + cols) % cols).map(k => depth[k * levels + Math.min(y, hems[k])]), d = a > 0 && b > 0 ? lerp(a, b, angle[i] - c) : Math.max(a, b);
    // An allowance turned in at the waist belongs to the nearest face above
    // it, clear of the fold where the wearer sits.
    const y0 = rest[3 * i + 1], turned = d > 0 ? smoothstep(d - radius(i), .015, .045) * smoothstep(y0 - belt, -.05, -.02) : 0;
    if (turned) {
      asked++;
      const share = tucked[i] = turned;
      const aside = (nearest(3 * i) - angle[i] + 1.5 * cols) % cols - .5 * cols;
      bind(i, (angle[i] + share * aside + cols) % cols, lerp(y0, Math.max(belt + .05, y0), share));
      continue;
    }
    open[i] = d <= 0 || radius(i) >= d - .003;
    const key = [open[i], ...[0, 1, 2].map(a => Math.round(rest[3 * i + a] / .007))].join();
    if (!taken.has(key)) (open[i] ? face : backing).push(i, i, 0);
    taken.add(key);
  }
  for (let k = 0; k < faces.length; k++) {
    const i = faces[k], j = faces[k % 3 === 2 ? k - 2 : k + 1];
    if (i > j || tucked[i] || tucked[j] || bodice[i] > .5 || bodice[j] > .5) continue;
    const parts = Math.ceil(Math.hypot(...[0, 1, 2].map(a => rest[3 * i + a] - rest[3 * j + a])) / .015);
    for (let n = 1; n < parts; n++) (open[i] || open[j] ? face : backing).push(i, j, n / parts);
  }

  yield;
  // Nothing is sewn across an open front.
  const parted = j => {
    const k = j % cols === cols - 1 ? j + 1 - cols : j + 1;
    return partedFront && Math.hypot(...[0, 1, 2].map(a => pattern[3 * k + a] - pattern[3 * j + a])) > .045;
  };
  const at = (r, c) => r * cols + (c + cols) % cols, edges = [], shears = [], hinges = [], ring = [];
  let cells = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    const j = at(r, c);
    ring.push(r ? at(r - 1, c) : j, r < rows ? at(r + 1, c) : j,
      parted(at(r, c - 1)) ? j : at(r, c - 1), parted(j) ? j : at(r, c + 1));
    edges.push(j, at(r, c + 1));
    hinges.push(j, at(r, c + 2));
    if (r < rows) {
      edges.push(j, at(r + 1, c));
      shears.push(j, at(r + 1, c + 1), at(r, c + 1), at(r + 1, c));
      if (!parted(j) && !parted(at(r + 1, c))) cells.push([j, at(r + 1, c), at(r + 1, c + 1), at(r, c + 1)]);
    }
    if (r < rows - 1) hinges.push(j, at(r + 2, c));
  }
  // Columns gather along the edges of an opening, and the slivers between them
  // have no face to turn the cloth by.
  if (partedFront) {
    const across = new Vector3(), other = new Vector3(), line = (out, i, j) => out.set(...[0, 1, 2].map(a => pattern[3 * i + a] - pattern[3 * j + a]));
    const areas = cells.map(([a, b, c, d]) => line(across, c, a).cross(line(other, d, b)).length()), least = areas.toSorted((a, b) => a - b)[areas.length >> 1] / 4;
    cells = cells.filter((_, n) => areas[n] > least);
  }
  const trims = pieces.filter(p => p.extent < .06).map(({ list, low, high }) => ({ list, centre: low.map((v, a) => .5 * (v + high[a])) }));
  return { parts, count, faced, faces, rest, trims, near, share, tucked, bodice, samples: Float64Array.from([...face, ...backing]), outward: face.length, corners, mix, pattern, cols, rows, bottom,
    straight: edges.length / 2, edges: Int32Array.from([...edges, ...shears]), hinges: Int32Array.from(hinges),
    cells: Int32Array.from(cells.flat()), ring: Int32Array.from(ring) };
}

// The clothes that can meet the hanging cloth, by their height in the pattern.
// Both the stitches and the triangles run from the top down, so that all above
// a height come first. Sleeves go with the arms, which settle on this cloth
// afterwards.
function* innerSurface(meshes, low, high, cut, isArm, { whole, only } = {}) {
  const parts = [], corners = [];
  let count = 0;
  for (const mesh of meshes) {
    const array = cut.get(mesh), index = only ?? (whole && (mesh.geometry.userData.sourceFull ?? mesh.geometry.userData.fullIndex)?.array || cornersOf(mesh, array));
    const map = new Int32Array(array.length / 3).fill(-1), ids = [];
    yield;
    for (let k = 0; k < index.length; k += 3) {
      if (k % 24576 === 24573) yield;
      const face = [index[k], index[k + 1], index[k + 2]];
      if (face.some(i => array[3 * i + 1] < low || array[3 * i + 1] > high || isArm(mesh, i))) continue;
      for (const i of face) if (map[i] < 0) { map[i] = 0; ids.push(i); }
      corners.push({ face, map, low: Math.min(...face.map(i => array[3 * i + 1])) });
    }
    if (!ids.length) continue;
    ids.sort((i, j) => array[3 * j + 1] - array[3 * i + 1]);
    ids.forEach((i, n) => { map[i] = count + n; });
    yield;
    parts.push({ mesh, ids: Uint32Array.from(ids), at: 3 * count, heights: Float32Array.from(ids, i => array[3 * i + 1]), carry: carriersOf(mesh, ids) });
    count += ids.length;
  }
  yield;
  corners.sort((a, b) => b.low - a.low);
  yield;
  const points = new Float64Array(3 * count), faces = Uint32Array.from(corners.flatMap(({ face, map }) => face.map(i => map[i])));
  yield;
  return { parts, points, lows: Float32Array.from(corners, f => f.low), field: whole ? null : triangleField(faces, points) };
}
// How many of these falling heights lie above one.
function countAbove(heights, y) {
  let a = 0, b = heights.length;
  while (a < b) {
    const m = a + b >> 1;
    if (heights[m] >= y) a = m + 1;
    else b = m;
  }
  return a;
}

// The clothes beneath in the pattern, with the share of each limb.
function limbsOf({ parts, points }, cut, { bones }) {
  const shares = bones.map(({ name }) => {
    const side = name.at(-1);
    if (/^(foot|toe|ball)/.test(name)) return [];
    if (/^thigh_half/.test(name)) return [['pelvis', .5], ['thigh_' + side, .5]];
    if (/^calf_half/.test(name)) return [['thigh_' + side, .5], ['calf_' + side, .5]];
    return [[limbs.includes(name) ? name : 'pelvis', 1]];
  });
  const rest = new Float64Array(points.length), weights = new Float64Array(limbs.length * points.length / 3);
  // How much belongs to the left foot, or below zero to the right one.
  const feet = new Float64Array(points.length / 3), foot = bones.map(({ name }) => /^(foot|toe|ball)/.test(name) ? name.endsWith('l') ? 1 : -1 : 0);
  for (const { mesh, ids, at } of parts) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes, pattern = cut.get(mesh);
    ids.forEach((i, v) => {
      for (let a = 0; a < 3; a++) rest[at + 3 * v + a] = pattern[3 * i + a];
      for (let j = 0; j < 4; j++) feet[at / 3 + v] += foot[skinIndex.getComponent(i, j)] * skinWeight.getComponent(i, j);
      for (let j = 0; j < 4; j++) for (const [name, w] of shares[skinIndex.getComponent(i, j)]) {
        weights[limbs.length * (at / 3 + v) + limbs.indexOf(name)] += w * skinWeight.getComponent(i, j);
      }
    });
  }
  // The same clothes under another set of joint blends.
  function* pose(joints, raise, flex, lean) {
    const out = new Float64Array(points.length);
    for (const { mesh, ids, at } of parts) {
      const shape = (yield* made(lapShapes.get(mesh)?.(raise, flex, joints, lean))) ?? cut.get(mesh);
      yield;
      posePoints(mesh, ids, joints, out, at, shape);
      yield;
    }
    return out;
  }
  return { points: rest, weights, feet, pose };
}

// How much longer the folds of a skirt are than the net drawn over them.
function fullness(cloth, cols) {
  const ratios = [];
  for (const row of Map.groupBy(cloth, v => Math.round(v.d / .002)).values()) {
    if (row.length < 2 * cols) continue;
    row.sort((a, b) => a.a - b.a);
    const length = every => row.reduce((sum, v, i) => {
      if (i % every) return sum;
      const next = row[(i + every) % row.length];
      return sum + Math.hypot(next.x - v.x, next.z - v.z);
    }, 0);
    ratios.push(length(1) / length(Math.round(row.length / cols)));
  }
  ratios.sort((a, b) => a - b);
  return Math.max(1.02, ratios[ratios.length >> 1] ?? 1);
}

function* contact(figure, level, panels, cut, closed, { skirt, tunic, above, fine, beneath } = {}) {
  const undone = closed && !closed.fastened;
  const { skeleton, bones } = figure;
  // A tunic under a coat lies on the legs as if there were none.
  const garments = figure.lod[level].filter(m => isGarment(m) && !m.userData.behind && !(tunic && slotOf(m) === 'outerwear'));
  // The shirt in the opening of a coat stays tucked in on the body, and only
  // gives way with the coat over a lap.
  const shirts = new Set(panels.flatMap(({ kind, data }) => kind === 'lapels' && !tunic ? data.layers : []));
  const coated = garments.some(m => slotOf(m) === 'outerwear'), outside = coated ? 'outerwear' : 'top';
  const top = skirt ? [skirt.mesh] : garments.filter(m => slotOf(m) === outside && !shirts.has(m));
  const inner = skirt ? [] : garments.filter(m => slotOf(m) !== outside && /^(top|bottom)$/.test(slotOf(m)));
  // With nothing worn below, the lap is bare.
  if (!inner.some(m => slotOf(m) === 'bottom')) inner.push(...figure.lod[level].filter(isBare));
  const belt = skirt ? skirt.data.fit.belt - (skirt.data.fit.lift ?? 0) : new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones.spine_01)].clone().invert()).y + .012;
  // It starts at the belt, as the lower part of a tunic does by itself.
  const waisted = skirt || tunic?.data.tunic.alone, fade = waisted ? [-.065, -.02] : blend;
  const limb = skeleton.bones.map(b => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));
  const isArm = ({ geometry: { attributes: { skinIndex, skinWeight } } }, i) => {
    let sum = 0;
    for (let j = 0; j < 4; j++) if (limb[skinIndex.getComponent(i, j)]) sum += skinWeight.getComponent(i, j);
    return sum > .5;
  };
  if (!inner.length || !top.length) return null;
  const partedFront = closed || !skirt && top.some(m => m.userData.open);
  // A tucked top ends at the waistband and has nothing beneath it.
  const cloth = yield* net(top, skirt || undone ? [] : garments.filter(m => shirts.has(m)), belt, isArm, cut, closed, partedFront, waisted ? belt - .02 : undefined);
  if (!cloth) return null;
  yield;
  const { parts, count, faced: sewn, faces, rest, trims, near, share, tucked, bodice, samples, outward, corners, mix, pattern, cols, straight, edges, ring, cells } = cloth;
  const under = yield* innerSurface(inner, cloth.bottom - .46, belt + blend[1], cut, isArm), size = pattern.length / 3;
  if (!under.parts.length) return null;
  yield;
  // The hem of a top rides up over a lap. The allowance turned in at the waist
  // stays on the body there, as it does behind fronts that hang open.
  // So does the part of a hem that is tucked into the waistband.
  const tuckedIn = coated ? undefined : panels.find(p => p.kind === 'tails' && top.includes(p.mesh))?.data.held;
  const stays = Float32Array.from({ length: count }, (_, i) => undone || !coated && !skirt ? Math.max(tucked[i], bodice[i], tuckedIn?.(...rest.subarray(3 * i, 3 * i + 3)) ?? 0) : 0);

  const palette = paletteOf(figure), { bones: matrices } = palette, points = new Float64Array(3 * count);
  const need = new Float64Array(size), lift = new Float64Array(size), path = new Float64Array(3 * size), matrix = new Float64Array(12);
  const placed = new Float64Array(3 * count), faced = new Float64Array(3 * count), turned = new Float64Array(9 * count);
  // The posed pattern and the settled net, with a normal at every node.
  const start = new Float64Array(3 * size), now = new Float64Array(3 * size), before = new Float64Array(3 * size);
  const from = new Float64Array(3 * size), facing = new Float64Array(3 * size), knots = new Float64Array(21 * size);
  const free = Float64Array.from({ length: size }, (_, j) => (1 - smoothstep(pattern[3 * j + 1] - belt, ...fade)) * (1 - (tuckedIn?.(...pattern.subarray(3 * j, 3 * j + 3)) ?? 0)));
  // A skirt beneath a coat gives way to the legs, so those carry both.
  const worn = inner.filter(m => !panels.some(p => onLap(p) && p.mesh === m));
  const beneathSkirt = !skirt && inner.length > worn.length;
  // A narrow skirt gives a little over two thighs side by side, and a wrap
  // opens. A coat leaves room for the skirt beneath it. The coarse level of
  // detail lies as the fine one does.
  const legwear = fine?.lap ? null : limbsOf(yield* innerSurface([...new Set([...worn, ...figure.lod[level].filter(m => isBare(m) || m.material.name === 'Garment_feet')])], cloth.bottom - .46, belt + blend[1], cut, isArm, { whole: true }), cut, skeleton);
  yield;
  // The hem of a knit gives way between two thighs side by side. Over a leg raised
  // by itself a skirt needs more cloth, and a knit lies closer with less of it.
  const knitted = coated || skirt ? 1 : Math.max(...top.map(m => m.material.userData.stretch ?? 1));
  const lap = fine?.lap ?? (yield* seatedCloth(figure, { cols, rows: cloth.rows, pattern, free, tuck: !!skirt, round: !!skirt, single: skirt ? 1.5 : 1 / knitted, give: skirt ? (skirt.data.tails.length ? 1.14 : 1.05) * fullness(skirt.data.cloth, cols) : 1.04 * knitted, pad: beneathSkirt ? outside === 'outerwear' ? .018 : .010 : 0, stiff: outside === 'outerwear' && !skirt ? .8 : .3,
    skirt: beneathSkirt && beneath, trousers: beneathSkirt && !panels.some(p => p.kind === 'skirt'),
    parted: j => partedFront && Math.hypot(...[0, 1, 2].map(a => pattern[3 * (j % cols === cols - 1 ? j + 1 - cols : j + 1) + a] - pattern[3 * j + a])) > .045 },
  legwear, above?.over));
  yield;
  // Both nets have the same columns, and their rows divide the same lengths.
  function onto(shape) {
    if (!shape || lap.rows === cloth.rows) return shape;
    return Float64Array.from({ length: 3 * size }, (_, k) => {
      const at = Math.floor(k / 3 / cols) * lap.rows / cloth.rows, r = Math.min(Math.floor(at), lap.rows - 1), i = 3 * r * cols + k % (3 * cols);
      return lerp(shape[i], shape[i + 3 * cols], at - r);
    });
  }
  const loose = Int32Array.from(free.keys().filter(j => free[j]));
  // A link pulls both its ends in proportion to their freedom. One between
  // two held nodes never moves.
  const links = (pairs, freedom) => {
    const live = [...Array(pairs.length / 2).keys()].filter(e => freedom[pairs[2 * e]] + freedom[pairs[2 * e + 1]]);
    return { live, ends: Int32Array.from(live.flatMap(e => [3 * pairs[2 * e], 3 * pairs[2 * e + 1]])),
      give: Float64Array.from(live.flatMap(e => [freedom[pairs[2 * e]], freedom[pairs[2 * e + 1]]])), limit: new Float64Array(live.length), slack: new Float64Array(live.length) };
  };
  const allowance = (e, most) => e < straight ? most : most + .05;
  const posed = links(edges, free);
  const stretch = Float64Array.from(posed.live, e => allowance(e, 1.03));
  const offsets = [], carries = parts.map(({ mesh, ids }) => carriersOf(mesh, ids));
  let total = 0;
  for (const { ids } of parts) { offsets.push(total); total += ids.length; }
  const buffer = () => parts.map(({ ids }) => ({ points: new Float32Array(3 * ids.length), normals: new Float32Array(3 * ids.length) }));

  function span(p, a, b) {
    const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
    return Math.sqrt(x * x + y * y + z * z);
  }

  // Stitches that follow each other in the mesh: where a run begins there and
  // in the store, and how long it is.
  const runs = parts.map(({ ids }) => {
    const out = [];
    for (let v = 0, first = 0; v < ids.length; v++) if (ids[v + 1] !== ids[v] + 1) {
      out.push([3 * ids[first], 3 * first, 3 * (v + 1 - first)]);
      first = v + 1;
    }
    return out;
  });
  function copy(store, write) {
    parts.forEach(({ mesh }, m) => {
      const { position, normal } = mesh.geometry.attributes, { points, normals } = store[m];
      for (const [mine, kept] of [[position.array, points], [normal.array, normals]]) for (const [i, q, long] of runs[m]) {
        if (write) for (let k = 0; k < long; k++) mine[i + k] = kept[q + k];
        else for (let k = 0; k < long; k++) kept[q + k] = mine[i + k];
      }
      if (write) position.needsUpdate = normal.needsUpdate = true;
    });
  }

  function normals(p, out) {
    out.fill(0);
    for (let k = 0; k < cells.length; k += 4) {
      const a = 3 * cells[k], b = 3 * cells[k + 1], c = 3 * cells[k + 2], d = 3 * cells[k + 3];
      const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2];
      const vx = p[d] - p[b], vy = p[d + 1] - p[b + 1], vz = p[d + 2] - p[b + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      out[a] += x; out[a + 1] += y; out[a + 2] += z;
      out[b] += x; out[b + 1] += y; out[b + 2] += z;
      out[c] += x; out[c + 1] += y; out[c + 2] += z;
      out[d] += x; out[d + 1] += y; out[d + 2] += z;
    }
    for (let k = 0; k < out.length; k += 3) {
      const scale = 1 / (Math.sqrt(out[k] ** 2 + out[k + 1] ** 2 + out[k + 2] ** 2) || 1);
      out[k] *= scale; out[k + 1] *= scale; out[k + 2] *= scale;
    }
    // The opening takes the face of the nearest edge.
    if (partedFront) for (let j = 0; j < size; j++) for (let step = 1; !out[3 * j] && !out[3 * j + 1] && !out[3 * j + 2] && step < cols / 2; step++) {
      const row = j - j % cols, c = j % cols;
      for (const k of [row + (c - step + cols) % cols, row + (c + step) % cols]) if (out[3 * k] || out[3 * k + 1] || out[3 * k + 2]) {
        out.copyWithin(3 * j, 3 * k, 3 * k + 3);
        break;
      }
    }
  }

  // What a stitch follows at each node: its place in the posed pattern and in
  // the settled net, both faces, and the shortest turn between them.
  function rotate() {
    for (let j = 0, k = 0, t = 0; j < size; j++, k += 3, t += 21) {
      const x = from[k], y = from[k + 1], z = from[k + 2];
      let u = lerp(x, facing[k], free[j]), v = lerp(y, facing[k + 1], free[j]), w = lerp(z, facing[k + 2], free[j]);
      const scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
      u *= scale; v *= scale; w *= scale;
      const cx = y * w - z * v, cy = z * u - x * w, cz = x * v - y * u, c = x * u + y * v + z * w, f = 1 / Math.max(.02, 1 + c);
      for (let a = 0; a < 3; a++) {
        knots[t + a] = start[k + a]; knots[t + 3 + a] = now[k + a];
        knots[t + 6 + a] = from[k + a]; knots[t + 9 + a] = facing[k + a];
      }
      knots[t + 12] = c + f * cx * cx; knots[t + 13] = f * cx * cy + cz; knots[t + 14] = f * cx * cz - cy;
      knots[t + 15] = f * cx * cy - cz; knots[t + 16] = c + f * cy * cy; knots[t + 17] = f * cy * cz + cx;
      knots[t + 18] = f * cx * cz + cy; knots[t + 19] = f * cy * cz - cx; knots[t + 20] = c + f * cz * cz;
    }
  }

  // Follow the net, and turn what stands off it (a lining, a pocket flap or a
  // button) with the faces around it. The height over the face is kept apart
  // from the rest, since the mean of several turns would thin the cloth.
  yield;
  const lapped = Float64Array.from({ length: count }, (_, i) => {
    let sum = 0;
    for (let k = slots * i; k < slots * (i + 1); k++) sum += share[k] * free[near[k]];
    return sum;
  });
  // The ends of a tie lie on top of the lap, clear of what they cross.
  const tie = new Uint8Array(count);
  if (skirt?.data.tails.length) parts[0].ids.forEach((i, v) => { tie[v] = +(i >= skirt.data.tails[0].start); });
  let seated = 0, pressed = false;
  function carry(i, behind) {
    const o = 3 * i, q = 9 * i, laid = seated * lapped[i];
    let x = points[o], y = points[o + 1], z = points[o + 2], X = 0, Y = 0, Z = 0, a = 0, b = 0, c = 0, u = 0, v = 0, w = 0;
    let m0 = 0, m1 = 0, m2 = 0, m3 = 0, m4 = 0, m5 = 0, m6 = 0, m7 = 0, m8 = 0;
    for (let k = q; k < q + slots; k++) {
      const s = share[k], t = 21 * near[k];
      x -= s * knots[t]; y -= s * knots[t + 1]; z -= s * knots[t + 2];
      X += s * knots[t + 3]; Y += s * knots[t + 4]; Z += s * knots[t + 5];
      a += s * knots[t + 6]; b += s * knots[t + 7]; c += s * knots[t + 8];
      u += s * knots[t + 9]; v += s * knots[t + 10]; w += s * knots[t + 11];
      m0 += s * knots[t + 12]; m1 += s * knots[t + 13]; m2 += s * knots[t + 14];
      m3 += s * knots[t + 15]; m4 += s * knots[t + 16]; m5 += s * knots[t + 17];
      m6 += s * knots[t + 18]; m7 += s * knots[t + 19]; m8 += s * knots[t + 20];
    }
    const old = 1 / (Math.sqrt(a * a + b * b + c * c) || 1), scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
    a *= old; b *= old; c *= old;
    let height = x * a + y * b + z * c;
    x -= height * a; y -= height * b; z -= height * c;
    // Room behind the face on the lap, in the order the layers were sewn.
    if (laid && height < 0) height = lerp(height, 1.5 * Math.max(height, -thin) - flat * (1 - Math.exp(Math.min(0, height + thin) / flat)), laid);
    if (laid && tie[i]) height += .004 * laid;
    // Pleats lie flat over crossed legs, where a coat rests on them and where they bunch
    // up under the knee.
    if (pressed && laid && height > 0) height = lerp(height, thin * (1 - Math.exp(-height / thin)), laid);
    // An allowance folds away beneath them, under the face it belongs to.
    const spread = 1 - behind * laid;
    x *= spread; y *= spread; z *= spread;
    height -= .0035 * behind * laid;
    placed[o] = X + m0 * x + m3 * y + m6 * z + height * scale * u;
    placed[o + 1] = Y + m1 * x + m4 * y + m7 * z + height * scale * v;
    placed[o + 2] = Z + m2 * x + m5 * y + m8 * z + height * scale * w;
    faced[o] = u; faced[o + 1] = v; faced[o + 2] = w;
    turned[q] = m0; turned[q + 1] = m1; turned[q + 2] = m2; turned[q + 3] = m3; turned[q + 4] = m4;
    turned[q + 5] = m5; turned[q + 6] = m6; turned[q + 7] = m7; turned[q + 8] = m8;
  }

  // How much of a sample hangs from the last row of the net.
  const edge = i => {
    let sum = 0;
    for (let k = slots * i; k < slots * (i + 1); k++) if (near[k] >= size - cols) sum += share[k];
    return sum;
  };
  const turnup = Float64Array.from({ length: samples.length / 3 }, (_, s) =>
    3 * s < outward ? 0 : swing * lerp(edge(samples[3 * s]), edge(samples[3 * s + 1]), samples[3 * s + 2]));
  // Stitches are posed as they are needed, and most of them never are.
  const meshOf = Uint8Array.from(parts.flatMap(({ ids }, m) => Array(ids.length).fill(m)));
  // A stitch that lies in the pattern as it did, under joints that stood still,
  // is where it was.
  const met = new Uint32Array(count), seen = new Uint32Array(count), lain = new Float32Array(3 * count), stood = new Uint32Array(count);
  let round = 0, patterns = [];
  function reveal(i) {
    if (met[i] === round) return;
    met[i] = round;
    const m = meshOf[i], v = i - offsets[m], k = 3 * parts[m].ids[v], q = 3 * i, x = patterns[m][k], y = patterns[m][k + 1], z = patterns[m][k + 2];
    if (stood[i] === palette.turn && lain[q] === x && lain[q + 1] === y && lain[q + 2] === z) return;
    stood[i] = palette.turn;
    lain[q] = x; lain[q + 1] = y; lain[q + 2] = z;
    skinInto(matrices, carries[m], v, x, y, z, points, q);
  }
  function face(i) {
    if (seen[i] === round) return;
    seen[i] = round;
    reveal(i);
    let u = 0, v = 0, w = 0;
    for (let k = slots * i; k < slots * (i + 1); k++) {
      const s = share[k], j = 3 * near[k];
      u += s * facing[j]; v += s * facing[j + 1]; w += s * facing[j + 2];
    }
    faced[3 * i] = u; faced[3 * i + 1] = v; faced[3 * i + 2] = w;
  }
  // Samples in patches two nodes wide, each led by the one in its middle. With
  // room to spare there the whole patch hangs clear.
  yield;
  const patches = [...Map.groupBy(Array.from({ length: samples.length / 3 }, (_, s) => s), s => {
    const j = near[slots * samples[3 * s] + 4];
    return (3 * s < outward ? 0 : size) + (j / cols >> 1) * cols + (j % cols >> 1);
  }).values()].map(list => {
    const place = s => [0, 1, 2].map(a => lerp(rest[3 * samples[3 * s] + a], rest[3 * samples[3 * s + 1] + a], samples[3 * s + 2]));
    const middle = list.map(place).reduce((sum, p) => sum.map((v, a) => v + p[a] / list.length), [0, 0, 0]);
    const away = s => Math.hypot(...place(s).map((v, a) => v - middle[a])), lead = list.reduce((best, s) => away(s) < away(best) ? s : best);
    return Uint32Array.from([lead, ...list.filter(s => s !== lead)]);
  });
  // Find how far each sample of the outside face must move to come clear,
  // and collect the largest demand on the nodes that carry it.
  // Out of the clothes is along the cloth's own face. In the crease of a lap the
  // cloth may run beside them or face them, so take the shortest way there.
  const way = new Float64Array(3 * size), exit = new Float64Array(3);
  function demand(i, push) {
    for (let k = slots * i; k < slots * (i + 1); k++) if (share[k] > .1 && push > need[near[k]]) {
      need[near[k]] = push;
      way.set(exit, 3 * near[k]);
    }
  }
  // The leg that stands counts as far as it shows beneath the skirt.
  let nearest = under.field, standing = null;
  function meet(x, y, z, u, v, w, room, far) {
    const found = under.field.ray(x, y, z, u, v, w, room, far);
    nearest = under.field;
    if (!standing) return found;
    const other = standing.field.ray(x, y, z, u, v, w, room, far);
    if (other > found) nearest = standing.field;
    return Math.max(found, other);
  }
  const shins = new Map();
  function show(side) {
    skirt.data.bare?.(side);
    if (side && !shins.has(side)) {
      const [skin] = figure.lod[level].filter(isSkin), only = skirt.data.bare?.faces(side) ?? [];
      shins.set(side, only.length ? finish(innerSurface([skin], -Infinity, Infinity, cut, isArm, { only })) : null);
    }
    standing = shins.get(side) ?? null;
  }
  function crossing(s, room, far) {
    const p = samples[3 * s], q = samples[3 * s + 1], t = samples[3 * s + 2], r = 1 - t, i = 3 * p, j = 3 * q;
    face(p);
    if (t) face(q);
    const u = r * faced[i] + t * faced[j], v = r * faced[i + 1] + t * faced[j + 1], w = r * faced[i + 2] + t * faced[j + 2];
    const scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
    const X = r * points[i] + t * points[j], Y = r * points[i + 1] + t * points[j + 1], Z = r * points[i + 2] + t * points[j + 2];
    const x = u * scale, y = v * scale, z = w * scale, along = meet(X, Y, Z, x, y, z, room, far);
    exit[0] = exit[1] = exit[2] = 0;
    if (skirt && bent && along === -Infinity) {
      // Folded back on itself, the cloth has its face to the leg it is in.
      const back = meet(X, Y, Z, -x, -y, -z, room, far);
      if (back === -Infinity) return along;
      exit[0] = -x; exit[1] = -y; exit[2] = -z;
      return back;
    }
    if (!bent || along < .006) return along;
    let best = .8 * along, dx = x, dy = y, dz = z;
    for (let n = 0; n < 4; n++) {
      if (n === 2) { dx = -x; dy = -y; dz = -z; }
      const d = meet(X, Y, Z, dx, dy, dz, room, far);
      if (d === -Infinity) continue;
      const [a, b, c] = nearest.normal, unit = 1 / Math.sqrt(a * a + b * b + c * c), depth = d * unit * (dx * a + dy * b + dz * c);
      dx = a * unit; dy = b * unit; dz = c * unit;
      if (depth < best) { best = depth; exit[0] = dx; exit[1] = dy; exit[2] = dz; }
    }
    return exit[0] || exit[1] || exit[2] ? best : along;
  }
  const longest = Math.max(...patches.map(patch => patch.length)), agreed = new Float64Array(4), pushes = new Float64Array(longest), exits = new Float64Array(3 * longest);
  function* measure() {
    need.fill(-clear);
    way.fill(0);
    let touching = false;
    // Fronts swept off a pocket already lie outside the cloth below.
    const snug = level && skirt && !coated ? 2 * lie : lie, far = skirt ? .025 : lerp(closed?.fastened ? .03 : reach, beneathSkirt ? .018 : .052, bent);
    for (const [n, patch] of patches.entries()) {
      if (n % 256 === 255) yield;
      const off = 3 * patch[0] < outward ? gap : hidden;
      if (crossing(patch[0], off + clear, far) === -Infinity) continue;
      // The clothes beneath can fold through themselves, and then a lone ray
      // tells a long way out. A few around it have to agree.
      agreed.fill(-Infinity);
      for (let n = 0; n < patch.length; n++) {
        const s = patch[n], room = off + (1 - bent) * turnup[s] + bent * snug, push = pushes[n] = room + crossing(s, room + clear, far);
        exits.set(exit, 3 * n);
        for (let k = 0, v = push; k < agreed.length; k++) if (v > agreed[k]) [agreed[k], v] = [v, agreed[k]];
      }
      const most = Math.max(.006, agreed[agreed.length - 1] + .004);
      for (let n = 0; n < patch.length; n++) {
        const push = Math.min(most, pushes[n]), s = patch[n];
        if (push <= -clear) continue;
        touching ||= push > 0;
        for (let a = 0; a < 3; a++) exit[a] = exits[3 * n + a];
        demand(samples[3 * s], push);
        if (samples[3 * s + 2]) demand(samples[3 * s + 1], push);
      }
    }
    return touching;
  }

  // Limit the stretch along the net. Most links are slack, which their squared
  // length tells, short of the rounding.
  const slackly = 1 - 1e-12;
  function strain(p, { ends, give, limit, slack }, stiffness) {
    for (let e = 0; e < limit.length; e++) {
      const a = ends[2 * e], b = ends[2 * e + 1];
      const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], square = x * x + y * y + z * z;
      if (square < slack[e]) continue;
      const most = limit[e], length = Math.sqrt(square), excess = length - most;
      if (excess <= 0) continue;
      const wa = give[2 * e], wb = give[2 * e + 1], w = stiffness * excess / (length * (wa + wb)), s = w * wa, t = w * wb;
      p[a] += s * x; p[a + 1] += s * y; p[a + 2] += s * z;
      p[b] -= t * x; p[b + 1] -= t * y; p[b + 2] -= t * z;
    }
  }
  // Ease the slack over a hand's breadth, then let the cloth shorten its hem
  // rather than stretch. The contact is the only constraint that never gives.
  const beside = Int32Array.from({ length: 4 * loose.length }, (_, k) => ring[4 * loose[k >> 2] + k % 4]), pulls = Float64Array.from(loose, j => .241 * free[j]), clears = new Float64Array(loose.length);
  // Beneath a coat the legs push a skirt out no further than there is room.
  const most = above && new Float64Array(size).fill(Infinity), onLeft = above && Float64Array.from({ length: size }, (_, j) => lap.left(pattern[3 * j]));
  function limit(shapes) {
    for (let j = 0; j < size; j++) {
      let sum = 0;
      most[j] = 0;
      for (const { moved, shares } of shapes) {
        const w = lerp(shares[1], shares[0], onLeft[j]);
        most[j] += w * moved.most[j];
        sum += w;
      }
      most[j] += Math.max(0, 1 - sum) * reach;
    }
  }
  function separate() {
    before.set(now);
    if (above) for (let j = 0; j < size; j++) need[j] = Math.min(need[j], most[j]);
    for (let j = 0, k = 0; j < size; j++, k += 3) {
      need[j] = Math.max(0, need[j]) * free[j];
      lift[j] = need[j];
      const from = way[k] || way[k + 1] || way[k + 2] ? way : facing;
      path[k] = from[k]; path[k + 1] = from[k + 1]; path[k + 2] = from[k + 2];
    }
    const count = loose.length;
    for (let pass = 0; pass < 28; pass++) for (let i = 0; i < count; i++) {
      const n = pass % 2 ? count - 1 - i : i, j = loose[n], k = 4 * n;
      const target = pulls[n] * (lift[beside[k]] + lift[beside[k + 1]] + lift[beside[k + 2]] + lift[beside[k + 3]]);
      const eased = lift[j] + 1.25 * (target - lift[j]);
      lift[j] = eased > need[j] ? above && eased > most[j] ? most[j] : eased : need[j];
    }
    for (let n = 0; n < count; n++) clears[n] = Math.max(need[loose[n]], .55 * lift[loose[n]]);
    for (let e = 0; e < stretch.length; e++) {
      const most = posed.limit[e] = stretch[e] * span(now, posed.ends[2 * e], posed.ends[2 * e + 1]);
      posed.slack[e] = slackly * most * most;
    }
    for (let j = 0; j < size; j++) for (let a = 0; a < 3; a++) now[3 * j + a] += lift[j] * path[3 * j + a];
    for (let pass = 0; pass < 14; pass++) {
      strain(now, posed, .6);
      for (let n = 0; n < count; n++) {
        const j = loose[n], k = 3 * j;
        const out = (now[k] - before[k]) * path[k] + (now[k + 1] - before[k + 1]) * path[k + 1]
          + (now[k + 2] - before[k + 2]) * path[k + 2];
        const push = clears[n] - out;
        if (push > 0) { now[k] += push * path[k]; now[k + 1] += push * path[k + 1]; now[k + 2] += push * path[k + 2]; }
      }
    }
  }

  // How far the thighs have come up from standing, whichever solver moved them.
  const hip = new Vector3(), knee = new Vector3(), up = new Vector3(), spine = new Vector3();
  function sitting() {
    up.setFromMatrixPosition(bones.neck_01.matrixWorld).sub(spine.setFromMatrixPosition(bones.pelvis.matrixWorld)).normalize();
    return Math.max(...['l', 'r'].map(s => {
      hip.setFromMatrixPosition(bones['thigh_' + s].matrixWorld);
      return knee.setFromMatrixPosition(bones['calf_' + s].matrixWorld).sub(hip).normalize().dot(up);
    }));
  }

  const toFigure = new Matrix4();

  // The space to look for contact in.
  const box = new Float64Array(6);
  function around(p, k, margin) {
    for (let a = 0; a < 3; a++) {
      const v = p[k + a];
      if (v - margin < box[a]) box[a] = v - margin;
      if (v + margin > box[a + 3]) box[a + 3] = v + margin;
    }
  }

  function pose() {
    round++;
    patterns = parts.map(({ mesh }) => mesh.geometry.attributes.position.array);
    for (let j = 0; j < corners.length; j++) reveal(corners[j]);
    start.fill(0);
    for (let j = 0; j < start.length; j++) {
      const k = j - j % 3, i = 3 * corners[j], t = mix[j];
      start[k] += t * points[i]; start[k + 1] += t * points[i + 1]; start[k + 2] += t * points[i + 2];
    }
    now.set(start);
    normals(start, from);
    facing.set(from);
  }
  let bent = 0;
  // What a still pose left between the layers. Cloth that swings over the same
  // clothes in the same pose takes up that room, with no need to look again.
  const last = { bones: new Float64Array(matrices.length).fill(NaN), start: start.slice(), room: need.slice(), way: way.slice(), height: 0 };
  function* settle(moving) {
    turns++;
    palette.read();
    seated = 0;
    // A skirt that hangs is cut clear of the legs.
    if (skirt && sitting() < -.8) return false;
    pose();
    if (moving && stands(moving)) {
      way.set(last.way);
      for (let j = 0, k = 0; j < size; j++, k += 3) {
        need[j] = last.room[j] - (start[k] - last.start[k]) * facing[k] - (start[k + 1] - last.start[k + 1]) * facing[k + 1]
          - (start[k + 2] - last.start[k + 2]) * facing[k + 2];
      }
    } else if (!(yield* look(moving))) return false;
    yield;
    if (!need.some((v, j) => v > 0 && free[j])) return false;
    separate();
    normals(now, facing);
    yield;
    return true;
  }
  // The arms settle on the clothes afterwards, and carry none of this cloth.
  yield;
  const carrying = new Set([...parts, ...under.parts].flatMap(({ mesh: { geometry: { attributes: { skinIndex, skinWeight } } }, ids }, m) =>
    Array.from(ids).filter((i, v) => m >= parts.length || lapped[offsets[m] + v]).flatMap(i => [0, 1, 2, 3].filter(j => skinWeight.getComponent(i, j)).map(j => skinIndex.getComponent(i, j)))));
  const held = Uint16Array.from([...carrying].flatMap(j => Array.from({ length: 12 }, (_, k) => 12 * j + k)));
  const stands = moving => reachOf(moving).beneath <= last.height && held.every(k => Math.abs(last.bones[k] - matrices[k]) < 1e-9);
  // In short steps, as the clothes beneath have many triangles.
  function* look(moving) {
    // A thigh brings up clothes from further down the pattern as it rises.
    const lifted = sitting();
    const height = cloth.bottom - lerp(.10, .46, smoothstep(lifted, -.96, -.6));
    bent = smoothstep(lifted, -.80, -.25);
    let moved = false;
    for (const part of under.parts) {
      const { mesh, ids, at, heights, carry } = part, pattern = isSkin(mesh) ? fleshCuts.get(mesh) ?? cut.get(mesh) : mesh.geometry.attributes.position.array, count = countAbove(heights, height);
      const lain = part.lain ??= new Float32Array(3 * ids.length), known = part.turn === palette.turn ? part.known : 0;
      for (let v = 0, q = 0; v < count; v++, q += 3) {
        const i = 3 * ids[v], x = pattern[i], y = pattern[i + 1], z = pattern[i + 2];
        if (v < known && lain[q] === x && lain[q + 1] === y && lain[q + 2] === z) continue;
        lain[q] = x; lain[q + 1] = y; lain[q + 2] = z;
        skinInto(matrices, carry, v, x, y, z, under.points, at + q);
        moved = true;
      }
      part.turn = palette.turn;
      part.known = Math.max(known, count);
      yield;
    }
    box.fill(Infinity, 0, 3).fill(-Infinity, 3);
    for (let k = 0; k < start.length; k += 3) around(start, k, .03);
    under.field.build(box, countAbove(under.lows, height), moved);
    yield;
    if (standing) {
      for (const { mesh, ids, at } of standing.parts) posePoints(mesh, ids, matrices, standing.points, at, fleshCuts.get(mesh) ?? cut.get(mesh));
      standing.field.build(box, standing.lows.length);
      yield;
    }
    const touching = yield* measure();
    if (!moving) {
      last.bones.set(matrices);
      last.start.set(start);
      last.room.set(need);
      last.way.set(way);
      last.height = height;
    }
    return touching;
  }
  // How far up the pattern the moving stitches of the clothes beneath come, and
  // whether any belong to the hanging cloth itself.
  const reaches = new WeakMap();
  function reachOf(moving) {
    if (!reaches.has(moving)) reaches.set(moving, {
      hanging: parts.some(({ mesh, ids }, m) => moving.has(mesh) && ids.some((i, v) => moving.get(mesh)[i] && lapped[offsets[m] + v])),
      beneath: Math.max(...under.parts.map(({ mesh, ids, heights }) => (moving.has(mesh) ? heights[ids.findIndex(i => moving.get(mesh)[i])] : undefined) ?? -Infinity)),
    });
    return reaches.get(moving);
  }

  // A coat is sewn to the pelvis, yet over a lap it rides on the thighs. Between
  // two solved shapes it has to follow them as the clothes beneath it do, so its
  // solved places are kept in the frames of the limbs.
  const carriers = limbs.map(name => skeleton.bones.findIndex(b => b.name === name));
  const onLimbs = skeleton.bones.map(({ name }) => /^(thigh|calf|foot|toe|ball)/.test(name));
  const rides = new Uint8Array(count), carriage = new Float64Array(limbs.length * count);
  parts.forEach(({ mesh, ids }, m) => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes, pattern = cut.get(mesh);
    ids.forEach((i, v) => {
      // Like the skirts, whose yoke stays with the pelvis.
      const o = offsets[m] + v, shares = lap.carried(pattern[3 * i], pattern[3 * i + 1], smoothstep(belt - pattern[3 * i + 1], .12, .238));
      if (skirt || shares[0] === 1 || stays[o] > .5 || [0, 1, 2, 3].some(j => skinWeight.getComponent(i, j) && onLimbs[skinIndex.getComponent(i, j)])) return;
      rides[o] = 1;
      carriage.set(shares, limbs.length * o);
    });
  });
  // The blend of the limbs for a stitch, in the frame of the pelvis.
  const frame = new Float64Array(12 * limbs.length), ride = new Float64Array(12), bind = new Matrix4(), joint = new Matrix4();
  const setMatrix = (m, p, j) => m.set(p[j], p[j + 3], p[j + 6], p[j + 9], p[j + 1], p[j + 4], p[j + 7], p[j + 10], p[j + 2], p[j + 5], p[j + 8], p[j + 11], 0, 0, 0, 1);
  const e4 = n => { const f = frame.subarray(12 * n, 12 * n + 12); return [f[0], f[1], f[2], 0, f[3], f[4], f[5], 0, f[6], f[7], f[8], 0, f[9], f[10], f[11], 1]; };
  function mount(palette) {
    setMatrix(bind, palette, 12 * carriers[0]).invert();
    carriers.forEach((j, n) => {
      const e = setMatrix(joint, palette, 12 * j).premultiply(bind).elements;
      for (let k = 0; k < 12; k++) frame[12 * n + k] = e[k + Math.floor(k / 3)];
    });
  }
  function rideInto(o) {
    ride.fill(0);
    for (let n = 0, q = limbs.length * o; n < limbs.length; n++, q++) {
      const w = carriage[q];
      if (w) for (let k = 0, f = 12 * n; k < 12; k++, f++) ride[k] += w * frame[f];
    }
  }

  // Take a shape solved over the lap to every stitch, as a displacement of the
  // pattern before it is skinned, with the turn of its normal. The cloth is
  // turned from where it was cut, so the skinned pattern leaves no trace. A
  // stitch that rides on the limbs keeps its place in their frame instead.
  const facings = new Float64Array(3 * size);
  normals(pattern, facings);
  function frames(p, face) {
    const out = new Float64Array(9 * size);
    for (let j = 0; j < size; j++) {
      const a = 3 * ring[4 * j], b = 3 * ring[4 * j + 1], k = 3 * j, x = face[k], y = face[k + 1], z = face[k + 2];
      let u = p[b] - p[a], v = p[b + 1] - p[a + 1], w = p[b + 2] - p[a + 2];
      const along = u * x + v * y + w * z;
      u -= along * x; v -= along * y; w -= along * z;
      const scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1), q = 9 * j;
      out[q] = u * scale; out[q + 1] = v * scale; out[q + 2] = w * scale; out[q + 3] = x; out[q + 4] = y; out[q + 5] = z;
      out[q + 6] = scale * (v * z - w * y); out[q + 7] = scale * (w * x - u * z); out[q + 8] = scale * (u * y - v * x);
    }
    return out;
  }
  yield;
  const asCut = frames(pattern, facings);
  // The skirt of a coat begins under its body. Over a lap its longer stitches cut
  // across a crease that those above it follow, so it goes in there.
  const sunk = new Float32Array(count);
  const flap = coated ? parts.findIndex(({ mesh }) => panels.some(p => p.kind === 'tails' && p.mesh === mesh)) : -1;
  if (flap >= 0) {
    const low = parts.map(({ mesh, ids }) => { const y = cut.get(mesh); return ids.reduce((least, i) => Math.min(least, y[3 * i + 1]), Infinity); });
    const hem = Math.min(...low.filter((_, m) => m !== flap)), { mesh, ids } = parts[flap], y = cut.get(mesh);
    if (hem > low[flap] + .05) ids.forEach((i, v) => { sunk[offsets[flap] + v] = .014 * smoothstep(y[3 * i + 1] - hem, .008, .055); });
  }
  // The stitches that a lap takes along, those of the fronts and those beside
  // a seam that a coat presses.
  let laid = null;
  function laps() {
    const taken = Uint8Array.from(lapped, share => +(share > 0)), out = [];
    for (const list of [fronts?.vertices, press?.seams]) for (const i of list ?? []) taken[i] = 1;
    for (let i = 0; i < count; i++) if (taken[i]) out.push(i);
    return Uint32Array.from(out);
  }
  // The work happens in the same arrays as that of a live pose. Whoever is
  // interrupted by one between two steps starts over, the third time in a
  // single step.
  let turns = 0;
  const lost = Symbol('lost');
  function* bake(solved) {
    if (!onto(solved.shape)) return null;
    for (let n = 0; n < 2; n++) {
      const baked = yield* baking(solved);
      if (baked !== lost) return baked;
    }
    return finish(baking(solved));
  }
  function* baking(solved) {
    const shape = onto(solved.shape), { joints } = solved, mine = ++turns;
    stood.fill(0);
    laid ??= laps();
    for (let n = 0; n < laid.length; n++) {
      const o = laid[n], m = meshOf[o], array = cut.get(parts[m].mesh), i = 3 * parts[m].ids[o - offsets[m]];
      points[3 * o] = array[i]; points[3 * o + 1] = array[i + 1]; points[3 * o + 2] = array[i + 2];
    }
    start.set(pattern);
    from.set(facings);
    now.set(shape);
    normals(now, facing);
    // The long stitches of the coarse level cut across the round of a knee.
    if (level && skirt && !coated) for (let k = 0; k < now.length; k++) now[k] += chord * free[k / 3 | 0] * facing[k];
    rotate();
    const turnedTo = frames(now, facing);
    for (let j = 0; j < size; j++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += turnedTo[9 * j + 3 * k + r] * asCut[9 * j + 3 * k + c];
      knots[21 * j + 12 + 3 * c + r] = sum;
    }
    for (let n = 0; n < laid.length;) {
      yield;
      if (turns !== mine) return lost;
      seated = 1;
      pressed = skirt && solved.at[3] > 1;
      for (const end = Math.min(laid.length, n + 1200); n < end; n++) place(laid[n]);
      seated = 0;
      pressed = false;
    }
    if (fronts) for (const work = ordering(); !work.next().done;) {
      yield;
      if (turns !== mine) return lost;
    }
    const most = above && press(solved);
    yield;
    if (turns !== mine) return lost;
    mount(joints);
    const lying = !skirt || solved.at[3] === undefined ? null : { shape: now.slice(), shares: lap.lying(shape, solved.at),
      back: limbs.map((_, n) => new Matrix4().fromArray(e4(n)).invert()), stands: solved.at[3] > 1 ? solved.at[3] : solved.at[3] ? 1 : -1, raise: solved.at[0] };
    const moved = buffer();
    for (let n = 0; n < laid.length; n++) {
      if (n % 2500 === 2499) {
        yield;
        if (turns !== mine) return lost;
      }
      const o = laid[n], m = meshOf[o], v = o - offsets[m], q = 3 * o, t = 9 * o, k = 3 * v, fade = smoothstep(lapped[o], 0, .6);
      if (!fade) continue;
      const { mesh, ids } = parts[m], { skinIndex, skinWeight } = mesh.geometry.attributes, { points: to, normals: lit } = moved[m], face = dressed.get(mesh), i = 3 * ids[v];
      const px = points[q], py = points[q + 1], pz = points[q + 2];
      blendInto(matrix, joints, skinIndex.array, skinWeight.array, ids[v]);
      const ox = matrix[0] * px + matrix[3] * py + matrix[6] * pz + matrix[9], oy = matrix[1] * px + matrix[4] * py + matrix[7] * pz + matrix[10], oz = matrix[2] * px + matrix[5] * py + matrix[8] * pz + matrix[11];
      if (rides[o]) {
        rideInto(o);
        matrix.set(ride);
      }
      const a = matrix[0], b = matrix[1], c = matrix[2], d = matrix[3], e = matrix[4], f = matrix[5], g = matrix[6], h = matrix[7], l = matrix[8];
      if (Math.abs(a * e * l - a * f * h - b * d * l + b * f * g + c * d * h - c * e * g) < .02) continue;
      // Back through the blend.
      const A = l * e - f * h, B = f * g - l * d, C = h * d - e * g, s = 1 / (a * A + b * B + c * C);
      const m0 = A * s, m1 = (c * h - l * b) * s, m2 = (f * b - c * e) * s, m3 = B * s, m4 = (l * a - c * g) * s, m5 = (c * d - f * a) * s, m6 = C * s, m7 = (b * g - h * a) * s, m8 = (e * a - b * d) * s;
      const raised = (fronts ? rise[o] : 0) - sunk[o] / Math.max(.2, fade), lift = raised && raised / Math.hypot(faced[q], faced[q + 1], faced[q + 2]);
      const x = placed[q] + faced[q] * lift - ox, y = placed[q + 1] + faced[q + 1] * lift - oy, z = placed[q + 2] + faced[q + 2] * lift - oz;
      const nx = face[i], ny = face[i + 1], nz = face[i + 2];
      const u = turned[t] * nx + turned[t + 3] * ny + turned[t + 6] * nz, r = turned[t + 1] * nx + turned[t + 4] * ny + turned[t + 7] * nz, w = turned[t + 2] * nx + turned[t + 5] * ny + turned[t + 8] * nz;
      if (rides[o]) {
        to[k] = ox + fade * x - matrix[9]; to[k + 1] = oy + fade * y - matrix[10]; to[k + 2] = oz + fade * z - matrix[11];
        lit[k] = lerp(nx, u, fade); lit[k + 1] = lerp(ny, r, fade); lit[k + 2] = lerp(nz, w, fade);
        for (const out of [to, lit]) {
          const x = out[k], y = out[k + 1], z = out[k + 2];
          out[k] = m0 * x + m3 * y + m6 * z; out[k + 1] = m1 * x + m4 * y + m7 * z; out[k + 2] = m2 * x + m5 * y + m8 * z;
        }
        continue;
      }
      to[k] = fade * (m0 * x + m3 * y + m6 * z); to[k + 1] = fade * (m1 * x + m4 * y + m7 * z); to[k + 2] = fade * (m2 * x + m5 * y + m8 * z);
      const U = m0 * u + m3 * r + m6 * w, R = m1 * u + m4 * r + m7 * w, W = m2 * u + m5 * r + m8 * w, long = 1 / (Math.sqrt(U * U + R * R + W * W) || 1);
      lit[k] = fade * (U * long - nx); lit[k + 1] = fade * (R * long - ny); lit[k + 2] = fade * (W * long - nz);
    }
    return Object.assign(moved, { lying, most, crossed: solved.at[3] > 1 });
  }
  // A skirt over one raised leg slides along it, away from the limb it was cut
  // for. So between two solved shapes it follows the limb it lies on there.
  const blended = new Float64Array(3 * size), turn = new Matrix4(), spread = new Float64Array(12 * limbs.length);
  function follow(shapes) {
    const ones = shapes.filter(({ moved }) => moved.lying), all = ones.reduce((sum, { shares }) => sum + shares[0], 0);
    // Past a long stride its hem comes up on the leg that stands.
    show(ones.reduce((sum, { moved, shares }) => sum + shares[0] * moved.lying.raise, 0) > 50 ? ones[0].moved.lying.stands : 0);
    if (!all) return;
    pose();
    // Where the net is, as far as it comes from these shapes.
    blended.fill(0);
    const shape = parts.map(({ mesh }) => cut.get(mesh));
    for (let j = 0; j < corners.length; j++) {
      const i = corners[j], m = meshOf[i], v = i - offsets[m], q = 3 * parts[m].ids[v], t = mix[j];
      if (!t) continue;
      blendInto(matrix, matrices, parts[m].mesh.geometry.attributes.skinIndex.array, parts[m].mesh.geometry.attributes.skinWeight.array, parts[m].ids[v]);
      let x = shape[m][q], y = shape[m][q + 1], z = shape[m][q + 2];
      for (const { moved, shares } of ones) {
        const w = shares[0] / all, a = moved[m].points;
        x += w * a[3 * v]; y += w * a[3 * v + 1]; z += w * a[3 * v + 2];
      }
      const k = j - j % 3;
      for (let a = 0; a < 3; a++) blended[k + a] -= t * all * (matrix[a] * x + matrix[3 + a] * y + matrix[6 + a] * z + matrix[9 + a]);
    }
    for (const { moved: { lying: { shape, shares: near, back } }, shares: [share] } of ones) {
      limbs.forEach((_, n) => {
        const e = turn.multiplyMatrices(setMatrix(joint, matrices, 12 * carriers[n]), back[n]).elements;
        for (let k = 0; k < 12; k++) spread[12 * n + k] = e[k + Math.floor(k / 3)];
      });
      for (let j = 0, k = 0; j < size; j++, k += 3) for (let n = 0; n < limbs.length; n++) {
        const w = share * near[limbs.length * j + n], q = 12 * n;
        for (let a = 0; a < 3; a++) blended[k + a] += w * (spread[q + a] * shape[k] + spread[q + 3 + a] * shape[k + 1] + spread[q + 6 + a] * shape[k + 2] + spread[q + 9 + a]);
      }
    }
    for (let j = 0, k = 0; j < size; j++) for (let a = 0; a < 3; a++, k++) now[k] = start[k] + free[j] * blended[k];
    normals(now, facing);
    apply(true);
  }
  // The coat on top presses the pleats flat. Whatever stands higher than its
  // inner side goes into the last bit of room beneath it, in the order it was
  // folded, so the two are solved clear of each other.
  const press = above && covered();
  function covered() {
    const pairs = new Map(), room = new Float64Array(count), own = new Float64Array(count), out = new Float64Array(3 * count), way = new Float64Array(3);
    for (let k = 0; k < faces.length; k++) {
      const i = faces[k], j = faces[k % 3 === 2 ? k - 2 : k + 1];
      if (lapped[i] || lapped[j]) pairs.set(Math.min(i, j) * count + Math.max(i, j), [i, j]);
    }
    const seams = Int32Array.from([...pairs.values()].flat());
    // It returns how far each node may still come out before it meets the coat.
    return Object.assign(({ at }) => {
      const left = lap.beneathRoof(at);
      // A seam that was cleared at its ends may still cross the coat between them.
      // One that leads out from under the coat has to, and must not draw its inner
      // end into the leg. So the ends go first.
      for (let pass = 0; pass < 3; pass++) {
        for (const i of laid) {
          room[i] = left(placed[3 * i], placed[3 * i + 1], placed[3 * i + 2], way) - spare;
          out[3 * i] = way[0]; out[3 * i + 1] = way[1]; out[3 * i + 2] = way[2];
        }
        own.set(room);
        if (pass) for (let e = 0; e < seams.length; e += 2) {
          const a = seams[e], b = seams[e + 1], i = 3 * a, j = 3 * b;
          if (Math.min(own[a], own[b]) > .03 || Math.min(own[a], own[b]) < -.01) continue;
          for (let n = 1, steps = Math.ceil(span(placed, i, j) / .004); n < steps; n++) {
            const t = n / steps, slack = left(lerp(placed[i], placed[j], t), lerp(placed[i + 1], placed[j + 1], t), lerp(placed[i + 2], placed[j + 2], t), way) - spare;
            if (slack < room[a]) room[a] = slack;
            if (slack < room[b]) room[b] = slack;
          }
        }
        for (const i of laid) {
          const over = thin - room[i];
          if (!(over > 0 && lapped[i])) continue;
          // Cloth far outside the coat goes past it and not under it.
          const shift = (over - thin * (1 - Math.exp(-over / thin))) * (1 - MathUtils.smoothstep(over, .2, .26));
          for (let a = 0; a < 3; a++) placed[3 * i + a] -= shift * out[3 * i + a];
        }
      }
      const most = new Float32Array(size).fill(reach);
      for (const i of laid) {
        const slack = Math.max(0, left(placed[3 * i], placed[3 * i + 1], placed[3 * i + 2], way) - kept);
        for (let k = slots * i; k < slots * (i + 1); k++) if (share[k] > .1 && slack < most[near[k]]) most[near[k]] = slack;
      }
      return most;
    }, { seams });
  }
  const dressed = new Map(parts.map(({ mesh }) => [mesh, mesh.geometry.attributes.normal.array.slice()]));
  const baked = lap.shapes(bake);
  // How far each stitch belongs to the left leg.
  const aside = Float32Array.from(parts.flatMap(({ mesh, ids }) => Array.from(ids, i => lap.left(cut.get(mesh)[3 * i]))));

  // Where one front laps the other, straight edges of the upper panel cut
  // corners that the panel beneath follows. Sample those edges and lift their
  // ends until the lap is in order again.
  const rise = new Float64Array(count), fronts = closed ? null : yield* overlap();
  function* overlap() {
    const upper = new Uint8Array(count), beneath = [], edges = [], used = new Set(), stitched = new Map(), rolled = [];
    let low = Infinity;
    panels.forEach(({ kind, mesh, data: { forepart, hand, panels: leaves = [] } = {} }) => {
      const m = parts.findIndex(part => part.mesh === mesh);
      if (!forepart || m < 0 || !/^(lapels|tails)$/.test(kind)) return;
      const { first, cols, rows } = forepart, y = cut.get(mesh);
      parts[m].ids.forEach((i, v) => {
        if (leaves.some(leaf => leaf.side === hand && i >= leaf.first && i < leaf.first + (leaf.cols + 1) * (leaf.rows + 1))) rolled.push([offsets[m] + v, y.subarray(3 * i, 3 * i + 3)]);
        if (i < first || i >= first + (cols + 1) * (rows + 1) || y[3 * i + 1] > belt + .16) return;
        upper[offsets[m] + v] = 1;
        low = Math.min(low, y[3 * i + 1]);
      });
    });
    if (low === Infinity) return null;
    yield;
    for (const [m, { mesh, ids }] of parts.entries()) {
      const y = cut.get(mesh), index = cornersOf(mesh, y), map = new Map(Array.from(ids, (i, v) => [i, offsets[m] + v]));
      const covered = panels.some(p => p.mesh.userData.coatInsert === mesh.uuid || p.kind === 'tails' && p.mesh === mesh);
      // The lapel of the lower front goes under the upper one too.
      const { hand, panels: leaves = [] } = panels.find(p => p.kind === 'lapels' && p.mesh === mesh)?.data ?? {};
      const turned = i => leaves.some(leaf => leaf.side !== hand && i >= leaf.first && i < leaf.first + (leaf.cols + 1) * (leaf.rows + 1));
      for (let k = 0; k < index.length; k += 3) {
        const face = [0, 1, 2].map(j => map.get(index[k + j])), high = [0, 1, 2].map(j => y[3 * index[k + j] + 1]);
        if (face.includes(undefined)) continue;
        if (face.every(i => upper[i])) face.forEach((i, n) => {
          const j = face[(n + 1) % 3], key = Math.min(i, j) * count + Math.max(i, j);
          if (!used.has(key)) edges.push(i, j);
          used.add(key);
        });
        else if ((covered || turned(index[k])) && !face.some(i => upper[i]) && Math.min(...high) < belt + .18 && Math.max(...high) > low - .02) beneath.push(...face);
      }
      yield;
    }
    if (!beneath.length) return null;
    const vertices = Uint32Array.from(new Set([...edges, ...beneath])), points = Uint32Array.from(new Set(edges));
    // A button or a tab rides on the stitches around it, and so does a lapel.
    const riders = [];
    parts.forEach(({ mesh, ids }, m) => ids.forEach((i, v) => {
      if (upper[offsets[m] + v]) stitched.set(offsets[m] + v, cut.get(mesh).subarray(3 * i, 3 * i + 3));
    }));
    const spots = Array.from(points, i => stitched.get(i));
    let looked = 0;
    for (const { list, centre: [x, y, z] } of [...trims, ...rolled.map(([i, place]) => ({ list: [i], centre: place }))]) {
      if (list.some(i => upper[i])) continue;
      if (looked++ % 32 === 31) yield;
      // The six stitches closest to it.
      const close = [];
      let most = Infinity;
      for (let n = 0; n < spots.length; n++) {
        const a = x - spots[n][0], b = y - spots[n][1], c = z - spots[n][2];
        if (a * a + b * b + c * c > most) continue;
        const far = Math.hypot(a, b, c);
        let k = close.length;
        while (k && close[k - 1][0] > far) k--;
        if (k === 6) continue;
        close.splice(k, 0, [far, points[n]]);
        close.length = Math.min(6, close.length);
        if (close.length === 6) most = close[5][0] ** 2 * (1 + 1e-9);
      }
      if (close[0][0] < .02) riders.push({ list, on: close.map(([, i]) => i) });
    }
    yield;
    const settled = new Uint8Array(count);
    for (const i of vertices) settled[i] = 1;
    return { edges: Uint32Array.from(edges), vertices, settled, points, riders, field: triangleField(Uint32Array.from(beneath), placed) };
  }
  const order = where => finish(ordering(where));
  function* ordering(where) {
    box.fill(Infinity, 0, 3).fill(-Infinity, 3);
    for (const i of fronts.points) around(placed, 3 * i, .01);
    fronts.field.build(box);
    rise.fill(0);
    // A corner of the grid leaves some for the poses in between.
    const room = where ? tight : tight + .0015;
    for (let e = 0; e < fronts.edges.length; e += 2) {
      if (e % 1024 === 0) yield;
      const a = fronts.edges[e], b = fronts.edges[e + 1], i = 3 * a, j = 3 * b;
      // The middle of a long edge can pass over what its ends know nothing of.
      const long = span(placed, i, j);
      if (where && long < .03 && !where[near[slots * a + 4]] && !where[near[slots * b + 4]]) continue;
      const steps = Math.ceil(long / .004);
      const u = faced[i] + faced[j], v = faced[i + 1] + faced[j + 1], w = faced[i + 2] + faced[j + 2];
      let push = 0;
      const scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
      for (let n = 0; n <= steps; n++) {
        const t = n / steps, x = lerp(placed[i], placed[j], t), y = lerp(placed[i + 1], placed[j + 1], t), z = lerp(placed[i + 2], placed[j + 2], t);
        push = Math.max(push, room + fronts.field.ray(x, y, z, u * scale, v * scale, w * scale, room, .008));
      }
      rise[a] = Math.max(rise[a], push);
      rise[b] = Math.max(rise[b], push);
    }
    // Lift a corner's surroundings with it, or poses in between fold them apart.
    for (let pass = where ? 0 : 3; pass--;) for (let e = 0; e < fronts.edges.length; e += 2) {
      const a = fronts.edges[e], b = fronts.edges[e + 1], least = .75 * Math.max(rise[a], rise[b]);
      rise[a] = Math.max(rise[a], least);
      rise[b] = Math.max(rise[b], least);
    }
    for (const { list, on } of fronts.riders) {
      const lift = Math.max(...on.map(i => rise[i]));
      for (const i of list) rise[i] = lift;
    }
  }
  function place(i) {
    const q = 3 * i, behind = tucked[i];
    carry(i, behind);
    const stay = i < sewn ? stays[i] : 1 - seated;
    if (stay) for (let a = q; a < q + 3; a++) placed[a] = lerp(placed[a], points[a], stay);
  }

  // In a pose the cloth only moves a little further. Each stitch takes the shift
  // of the nodes around it and the small turn of their face.
  const shift = new Float64Array(3 * size), twist = new Float64Array(3 * size), stirred = new Uint8Array(size), uneven = new Uint8Array(size);
  const follows = Float32Array.from({ length: count }, (_, i) => i < sewn ? 1 - stays[i] : 0);
  function shifted() {
    stirred.fill(0);
    for (let j = 0, k = 0; j < size; j++, k += 3) {
      const x = shift[k] = now[k] - start[k], y = shift[k + 1] = now[k + 1] - start[k + 1], z = shift[k + 2] = now[k + 2] - start[k + 2];
      if (!(Math.abs(x) + Math.abs(y) + Math.abs(z) > 2e-5)) continue;
      const c = j % cols, row = j - c, left = (c + cols - 1) % cols, right = (c + 1) % cols;
      for (let r = Math.max(0, row - cols); r <= row + cols && r < size; r += cols) stirred[r + left] = stirred[r + c] = stirred[r + right] = 1;
    }
    twist.fill(0);
    for (let j = 0, k = 0; j < size; j++, k += 3) if (stirred[j] && free[j]) {
      const a = from[k], b = from[k + 1], c = from[k + 2], u = facing[k], v = facing[k + 1], w = facing[k + 2];
      const x = b * w - c * v, y = c * u - a * w, z = a * v - b * u, sine = Math.sqrt(x * x + y * y + z * z);
      if (sine < 1e-5) continue;
      const turn = free[j] * Math.atan2(sine, a * u + b * v + c * w) / sine;
      twist[k] = turn * x; twist[k + 1] = turn * y; twist[k + 2] = turn * z;
    }
  }
  // Two fronts that move as one keep their order. Look only where the shift
  // changes from one node to the next.
  function reorder() {
    uneven.fill(0);
    let any = false;
    for (let j = 0, k = 0; j < size; j++, k += 3) for (const l of [ring[4 * j + 1], ring[4 * j + 3]]) {
      if (Math.abs(shift[3 * l] - shift[k]) + Math.abs(shift[3 * l + 1] - shift[k + 1]) + Math.abs(shift[3 * l + 2] - shift[k + 2]) > 6e-4) uneven[j] = uneven[l] = any = 1;
    }
    rise.fill(0);
    if (!any) return;
    for (const i of fronts.vertices) {
      reveal(i);
      const q = 3 * i;
      let x = 0, y = 0, z = 0, u = 0, v = 0, w = 0;
      for (let k = slots * i; k < slots * (i + 1); k++) {
        const s = share[k], j = 3 * near[k];
        x += s * shift[j]; y += s * shift[j + 1]; z += s * shift[j + 2];
        u += s * facing[j]; v += s * facing[j + 1]; w += s * facing[j + 2];
      }
      const f = follows[i];
      placed[q] = points[q] + f * x; placed[q + 1] = points[q + 1] + f * y; placed[q + 2] = points[q + 2] + f * z;
      faced[q] = u; faced[q + 1] = v; faced[q + 2] = w;
    }
    order(uneven);
  }

  // Take the settled cloth back through the skin blend into the pattern.
  // A stitch moves with any of the nine nodes around its middle one.
  function apply(again) {
    shifted();
    const lapping = fronts && bent;
    if (lapping && !again) reorder();
    parts.forEach(({ mesh, ids }, m) => {
      const { position, normal } = mesh.geometry.attributes, p = position.array, n = normal.array, { starts, links, shares } = carries[m];
      for (let v = 0, o = offsets[m]; v < ids.length && o < sewn; v++, o++) {
        const lift = lapping ? rise[o] : 0, f = follows[o];
        if (!lift && (!f || !stirred[near[slots * o + 4]])) continue;
        let dx = 0, dy = 0, dz = 0, tx = 0, ty = 0, tz = 0, u = 0, r = 0, w = 0;
        for (let k = slots * o; k < slots * o + slots; k++) {
          const s = share[k], j = 3 * near[k];
          dx += s * shift[j]; dy += s * shift[j + 1]; dz += s * shift[j + 2];
          tx += s * twist[j]; ty += s * twist[j + 1]; tz += s * twist[j + 2];
        }
        dx *= f; dy *= f; dz *= f;
        if (lift) {
          for (let k = slots * o; k < slots * o + slots; k++) {
            const s = share[k], j = 3 * near[k];
            u += s * facing[j]; r += s * facing[j + 1]; w += s * facing[j + 2];
          }
          const up = lift / (Math.sqrt(u * u + r * r + w * w) || 1);
          dx += up * u; dy += up * r; dz += up * w;
        }
        const i = 3 * ids[v];
        let a = 0, b = 0, c = 0, d = 0, e = 0, q = 0, g = 0, h = 0, l = 0;
        for (let j = starts[v], end = starts[v + 1]; j < end; j++) {
          const s = shares[j], k = links[j];
          a += s * matrices[k]; b += s * matrices[k + 1]; c += s * matrices[k + 2];
          d += s * matrices[k + 3]; e += s * matrices[k + 4]; q += s * matrices[k + 5];
          g += s * matrices[k + 6]; h += s * matrices[k + 7]; l += s * matrices[k + 8];
        }
        const A = e * l - h * q, B = h * c - b * l, C = b * q - e * c, det = a * A + d * B + g * C;
        if (Math.abs(det) < .02) continue;
        const D = g * q - d * l, E = a * l - g * c, F = d * c - a * q, G = d * h - g * e, H = g * b - a * h, L = a * e - d * b;
        p[i] += (A * dx + D * dy + G * dz) / det;
        p[i + 1] += (B * dx + E * dy + H * dz) / det;
        p[i + 2] += (C * dx + F * dy + L * dz) / det;
        const nx = n[i], ny = n[i + 1], nz = n[i + 2];
        const X = a * nx + d * ny + g * nz, Y = b * nx + e * ny + h * nz, Z = c * nx + q * ny + l * nz;
        const x = ty * Z - tz * Y, y = tz * X - tx * Z, z = tx * Y - ty * X;
        u = nx + (A * x + D * y + G * z) / det; r = ny + (B * x + E * y + H * z) / det; w = nz + (C * x + F * y + L * z) / det;
        const scale = 1 / (Math.sqrt(u * u + r * r + w * w) || 1);
        n[i] = u * scale; n[i + 1] = r * scale; n[i + 2] = w * scale;
      }
      position.needsUpdate = normal.needsUpdate = true;
    });
  }

  // A state remembers the cloth it displaced: first where it lies over a lap,
  // and then where the layers met. The still pose keeps one and a motion
  // solver, which moves the cloth again on top, keeps another.
  // Where this lies at a corner of the grid, for a skirt beneath it.
  function over(angles, joints, one) {
    turns++;
    const near = baked.at(angles), out = new Float64Array(3 * count), way = new Float64Array(3), moved = new Float64Array(3);
    const legs = [0, 1].map(leg => ({ raise: leg === one ? angles[0] : 0, abduct: leg === one ? apart : 0 }));
    mount(joints);
    parts.forEach(({ mesh, ids }, m) => {
      const shape = cut.get(mesh).slice(), first = offsets[m];
      // Over one leg the other half hangs, drawn up by the knee beside it.
      if (one !== undefined) panels.find(p => p.mesh === mesh && p.data.hang)?.data.hang(shape, legs);
      const lies = v => one === undefined ? 1 : one ? 1 - aside[first + v] : aside[first + v];
      const sum = v => {
        moved.fill(0);
        for (const [{ [m]: { points } }, weight] of near) for (let a = 0; a < 3; a++) moved[a] += weight * points[3 * v + a];
        return near.reduce((all, [, weight]) => all + weight, 0) * lies(v);
      };
      if (near.length) ids.forEach((i, v) => {
        if (rides[first + v]) return;
        sum(v);
        for (let a = 0; a < 3; a++) shape[3 * i + a] += lies(v) * moved[a];
      });
      posePoints(mesh, ids, joints, out, 3 * first, shape);
      if (near.length) ids.forEach((_, v) => {
        const o = first + v;
        if (!rides[o]) return;
        const share = sum(v), [x, y, z] = moved;
        rideInto(o);
        for (let a = 0; a < 3; a++) way[a] = ride[a] * x + ride[3 + a] * y + ride[6 + a] * z + ride[9 + a];
        for (let a = 0; a < 3; a++) out[3 * o + a] = lerp(out[3 * o + a], way[a], share);
      });
    });
    return { points: out, faces };
  }
  over.ready = baked.ready;
  // How much of the lap each stitch of a top takes on, and how much of that a trunk
  // bent forward takes away again. The back begins at `behind`.
  const chest = skeleton.bones.indexOf(bones.spine_03), behind = pattern.reduce((sum, v, k) => k % 3 === 2 ? sum + v : sum, 0) / size - (coated ? coatSide : 0);
  const lapWeights = share => skirt ? null : parts.map(({ mesh, ids }) => {
    const y = cut.get(mesh);
    return Float32Array.from(ids, i => share(y[3 * i + 1] - belt, behind - y[3 * i + 2]));
  });
  const taken = lapWeights((high, back) => lapShare(high, back, coated ? 1 : undefined));
  // Who slouches lies on the hem at the back. No slack is pushed out behind them.
  const rear = lapWeights((_, back) => coated ? 0 : smoothstep(back, 0, .06)), slouch = () => smoothstep(matrices[12 * carriers[0] + 7], .7, .88);
  // Over crossed legs the hem lies further up, on the thigh and not in the crease.
  // A belly in pregnancy hangs before that crease, and the hem comes down with it.
  const belly = bellies.get(skeleton) ?? 0, lower = back => .09 * belly * (1 - smoothstep(back, -.09, -.02));
  const [slack, higher] = [0, .1].map(up => lapWeights((high, back) => Math.max(lapTaut(high, back), coated ? 0 : lapTucked(high - up + lower(back)))));
  // A deep forward bend traps the buttoned front in the crease above
  // the thighs. Carry the tuck farther down around the sides where a
  // long coat has room to fall beside the legs.
  const fastened = !partedFront && panels.some(p => p.kind === 'tails' && p.data.fastenedCoat && top.includes(p.mesh));
  const [tuck, wide] = [0, .058].map(more => fastened && lapWeights((high, back) =>
    lapTucked(high + more * smoothstep(back, -.14, -.04) * (1 - smoothstep(back, 0, .075)))));
  function drawn() {
    const e = setMatrix(joint, matrices, 12 * chest).premultiply(bind).elements;
    return lapDrawn(MathUtils.radToDeg(Math.atan2(-e[9], e[10])));
  }
  // Somebody who squats has the thighs up beside the belly. They leave no room for
  // a tuck at the sides, and a quarter of it in front.
  const thigh = new Vector3(), shin = new Vector3();
  function squats() {
    const [left, right] = [1, 3].map(k => {
      thigh.setFromMatrixColumn(setMatrix(joint, matrices, 12 * carriers[k]), 1);
      return MathUtils.radToDeg(thigh.angleTo(shin.setFromMatrixColumn(setMatrix(joint, matrices, 12 * carriers[k + 1]), 1)));
    });
    return smoothstep(Math.min(left, right), 112, 128);
  }
  // A thigh that is turned out over an upright shin goes beside a belly and carries
  // nothing of it. The hem hangs there as over a trunk that bends forward.
  const across = new Vector3(), forward = new Vector3();
  function astride() {
    if (!belly) return 0;
    across.setFromMatrixColumn(setMatrix(joint, matrices, 12 * carriers[0]), 0).setY(0).normalize();
    forward.set(-across.z, 0, across.x);
    let least = 1, raised = 0;
    for (const k of [1, 3]) {
      thigh.setFromMatrixColumn(setMatrix(joint, matrices, 12 * carriers[k]), 1).normalize();
      if (thigh.y > .7) continue;
      shin.setFromMatrixColumn(setMatrix(joint, matrices, 12 * carriers[k + 1]), 1).normalize();
      const out = MathUtils.radToDeg(Math.atan2((k === 1 ? -1 : 1) * thigh.dot(across), -thigh.dot(forward)));
      least = Math.min(least, smoothstep(out, 18, 30) * smoothstep(shin.y, .6, .8));
      raised = 1;
    }
    return raised * least * Math.min(1, 2 * belly);
  }
  return Object.assign(() => {
    let active = false, held = false, laid = false, saved, met, settled, bare, hung, light, lit = false;
    return {
      * laying() {
        const shapes = baked();
        if (!shapes) return;
        turns++;
        copy(hung ??= buffer());
        laid = true;
        palette.read();
        mount(matrices);
        const taut = skirt ? 0 : Math.max(drawn(), astride()), under = skirt ? 0 : slouch();
        const room = tuck && 1 - squats(), folds = tuck && .85 * smoothstep(taut, .5, 1);
        for (const [m, { mesh, ids }] of parts.entries()) {
          yield;
          const { position, normal } = mesh.geometry.attributes, p = position.array, n = normal.array, first = offsets[m];
          for (const { moved, shares } of shapes) {
            // Crossed legs leave no room at the sides either, and half of it in front.
            const { points: a, normals: b } = moved[m], held = moved.crossed ? higher : slack, beside = moved.crossed ? 0 : room, fold = folds * (moved.crossed ? .5 : lerp(.25, 1, room));
            for (let v = 0, q = 0; v < ids.length; v++) {
              if (rides[first + v]) { q += 3; continue; }
              const give = fold ? Math.max(held[m][v], fold * lerp(tuck[m][v], wide[m][v], beside)) : skirt ? 0 : held[m][v];
              const i = 3 * ids[v], w = (shares[1] + (shares[0] - shares[1]) * aside[first + v]) * (skirt ? 1 : taken[m][v] * (1 - taut * give) * (1 - under * rear[m][v]));
              for (const end = q + 3; q < end; q++) { p[i + q % 3] += w * a[q]; n[i + q % 3] += w * b[q]; }
            }
          }
          const pattern = cut.get(mesh), face = dressed.get(mesh), r = ride;
          for (let v = 0, q = 0; v < ids.length; v++, q += 3) if (rides[first + v]) {
            let x = 0, y = 0, z = 0, u = 0, h = 0, l = 0, sum = 0;
            for (let c = 0; c < shapes.length; c++) {
              const { moved, shares } = shapes[c], { points: a, normals: b } = moved[m], w = shares[1] + (shares[0] - shares[1]) * aside[first + v];
              sum += w;
              x += w * a[q]; y += w * a[q + 1]; z += w * a[q + 2];
              u += w * b[q]; h += w * b[q + 1]; l += w * b[q + 2];
            }
            rideInto(first + v);
            for (let k = 0, i = 3 * ids[v]; k < 3; k++, i++) {
              p[i] += r[k] * x + r[3 + k] * y + r[6 + k] * z + sum * (r[9 + k] - pattern[i]);
              n[i] += r[k] * u + r[3 + k] * h + r[6 + k] * l - sum * face[i];
            }
          }
          for (const id of ids) {
            const i = 3 * id, scale = 1 / (Math.sqrt(n[i] ** 2 + n[i + 1] ** 2 + n[i + 2] ** 2) || 1);
            n[i] *= scale; n[i + 1] *= scale; n[i + 2] *= scale;
          }
          position.needsUpdate = normal.needsUpdate = true;
        }
        yield;
        if (above) limit(shapes);
        yield;
        if (skirt) follow(shapes);
      },
      * settling(moving) {
        if (!(yield* settle(moving))) return;
        active = true;
        copy(saved ??= buffer());
        apply(moving && stands(moving));
        if (!moving) copy(met ??= buffer());
      },
      // The light on a skirt as it lies. One that hangs from both legs at rest
      // keeps the shading it was cut with.
      shade() {
        const share = skirt && smoothstep(sitting(), -.998, -.985);
        if (!share) return;
        light ??= poseShading(skirt.mesh, skirt.data.cloth);
        light.on(toFigure.copy(figure.root.matrixWorld).invert(), share);
        lit = true;
      },
      // Whether the cloth lies in this pose already, clear of all that moves.
      stands(moving) {
        palette.read();
        return !reachOf(moving).hanging && stands(moving);
      },
      // Uncover the posed pattern while another solver moves it, then put
      // the contact of the still pose back exactly. A raised arm has lifted
      // the cloth since the layers met, and that stays.
      hold() {
        held = active;
        if (!active) return;
        copy(settled ??= buffer());
        bare ??= buffer();
        saved.forEach((from, m) => {
          for (const key of ['points', 'normals']) {
            const a = from[key], b = met[m][key], c = settled[m][key], out = bare[m][key];
            for (let k = 0; k < out.length; k++) out[k] = a[k] + (c[k] - b[k]);
          }
        });
        copy(bare, true);
      },
      resume() {
        if (held) copy(settled, true);
        held = false;
      },
      restore() {
        if (lit) light.off();
        lit = false;
        if (laid) copy(hung, true);
        else if (active) copy(saved, true);
        active = laid = false;
        if (above) most.fill(Infinity);
        if (skirt) show(0);
      },
    };
  }, { over, lap, ask: baked.ask, ahead: baked.ahead });
}

// A level is settled once in each pose, when it is shown or read.
export function layerContact(figure, panels, nets = {}, cut = new Map(), swinging = false) {
  const states = {}, settled = [];
  const skirtOn = level => panels.find(p => onLap(p) && figure.lod[level].includes(p.mesh));
  const beneath = level => () => nets[level + '-lap']?.lap;
  function* casting(level) {
    if (level in nets) return;
    if (level) yield* casting(0);
    nets[level] = yield* contact(figure, level, panels, cut, undefined, { fine: nets[0], beneath: beneath(level) });
    const skirt = skirtOn(level);
    if (skirt) nets[level + '-lap'] = yield* contact(figure, level, panels, cut, undefined, { [skirt.kind === 'skirt' ? 'skirt' : 'tunic']: skirt, above: nets[level], fine: nets['0-lap'] });
  }
  const cast = level => finish(casting(level));
  const each = visit => { for (const state of Object.values(states)) if (state) visit(state); };
  return {
    cut,
    // Keep the pattern as it was cut, before the first pose folds a panel.
    prepare() {
      if (cut.size) return;
      for (const mesh of figure.lod.flat()) {
        if (isSkin(mesh)) cut.set(mesh, fittedPositions(mesh));
        else if (isGarment(mesh) || mesh.userData.sewn) cut.set(mesh, mesh.geometry.attributes.position.array.slice());
      }
    },
    // Measure the clothes on one level against each other, in short steps.
    measure: casting,
    // An open front hangs from two free edges, so it has a net of its own,
    // cut from the pattern with the fronts parted.
    settle(...given) { finish(this.settling(...given)); },
    * settling(level, moving, part = null) {
      if (settled[level]) return;
      settled[level] = true;
      // Skirts and tails that are nets lie by themselves.
      if (this.netted) return;
      const key = level + (part ? '-parted' + (part.key ?? '') : '');
      yield* casting(level);
      const skirt = skirtOn(level);
      if (skirt && !swinging) {
        const lap = level + '-lap';
        states[lap] ??= nets[lap]?.();
        yield* states[lap]?.laying() ?? [];
        yield;
        if (!incomplete()) yield* states[lap]?.settling() ?? [];
        yield;
      }
      if (!(key in nets)) nets[key] = yield* contact(figure, level, panels, part(cut), part.closed ?? cut, { beneath: beneath(level) });
      states[key] ??= nets[key]?.();
      if (!swinging) yield* states[key]?.laying() ?? [];
      yield;
      if (!incomplete()) yield* states[key]?.settling(moving) ?? [];
    },
    settled: level => Boolean(settled[level]),
    shade(level) { if (!incomplete()) states[level + '-lap']?.shade(); },
    // Ask for the laps of the present pose without laying them, and of the way to
    // it from the last one.
    ask(level, along) {
      cast(level);
      for (const key of [level, level + '-lap']) nets[key]?.ask(along);
    },
    stands: (level, moving) => !!states[level]?.stands(moving),
    hold(level) { states[level]?.hold(); },
    resume() { each(state => state.resume()); },
    restore() {
      settled.length = 0;
      each(state => state.restore());
    },
    // Solve every lap the clothes on display can make, in short steps.
    * ahead(level) {
      for (const key of [level, level + '-lap']) if (nets[key]) yield* nets[key].ahead();
    },
    again: () => layerContact(figure, panels, nets, cut, true),
  };
}
