// Hold every hanging garment off the clothes beneath it. The outer cloth is
// sampled on a coarse net of nodes. Each pose, the net finds how far the
// inner surface comes through, solves for the least displacement that clears
// it, and passes the result to the shell, its lining and its trims together.
// The solve starts from the posed pattern, so it depends on the pose alone.
import { MathUtils, Matrix4, Vector3 } from 'three';
import { seatedCloth } from './seated.mjs';

const { smoothstep, clamp, lerp } = MathUtils;
const pitch = .019, cell = .022;
// Cloth thickness between the two faces, the room an allowance out of sight
// needs, and the deepest crossing to resolve.
const gap = .0045, hidden = .001, reach = .1;
// The turned back of a hem meets the creases of the trousers before its face
// does, and needs this much more room while the wearer is up.
const swing = .005;
// On the lap a coat lies the loft further off. Up to the thin measure what is
// behind its face keeps its spacing, and the rest is pressed flat. An upper
// front clears the one beneath by the tight measure.
const tight = .0012, loft = .006, thin = .002, flat = .0015;
// Stitches above this height over the waist belong to the chest.
const blend = [.13, .24];

const isGarment = mesh => mesh.isSkinnedMesh && mesh.material.name?.startsWith('Garment_');
const isSkin = mesh => mesh.isSkinnedMesh && mesh.material.name === 'Human_skin';
const slotOf = mesh => mesh.material.name.slice(8);

// The corners of the triangles. A garment without an index repeats them, so
// use the first stitch in each place of the pattern.
function cornersOf({ geometry: { index } }, array) {
  if (index) return index.array;
  const places = new Map();
  return Uint32Array.from({ length: array.length / 3 }, (_, i) => {
    const place = array.subarray(3 * i, 3 * i + 3).join();
    if (!places.has(place)) places.set(place, i);
    return places.get(place);
  });
}

// One affine blend per joint, in the frame of the figure root.
function palette({ root, skeleton }, out) {
  const inverse = new Matrix4().copy(root.matrixWorld).invert(), m = new Matrix4();
  skeleton.bones.forEach((bone, j) => {
    const e = m.multiplyMatrices(inverse, bone.matrixWorld).multiply(skeleton.boneInverses[j]).elements;
    for (let k = 0; k < 12; k++) out[12 * j + k] = e[k + Math.floor(k / 3)];
  });
}

// Written out per element, since every stitch passes here in every pose.
function blendInto(m, bones, joints, weights, i) {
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

const skinMatrix = new Float64Array(12);
function posePoints(mesh, ids, bones, out, at) {
  const { position: { array: p }, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
  const m = skinMatrix;
  for (let n = 0; n < ids.length; n++, at += 3) {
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
  const corners = Uint32Array.from(new Set(faces)), normal = new Float64Array(3);
  let start = new Int32Array(0), fill = start, items = start, stamp = 0;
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
  function build(bounds) {
    for (let a = 0; a < 3; a++) {
      low[a] = bounds[a] - reach;
      size[a] = Math.ceil((bounds[a + 3] + reach - low[a]) / cell);
    }
    const sx = size[0], sy = size[1], sz = size[2], count = sx * sy * sz;
    if (start.length < count + 1) {
      start = new Int32Array(count + 1);
      fill = new Int32Array(count + 1);
    } else start.fill(0);
    for (let n = 0; n < corners.length; n++) {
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
        if (!balls[4 * t + 3]) enclose(t);
        const cx = balls[4 * t] - ox, cy = balls[4 * t + 1] - oy, cz = balls[4 * t + 2] - oz, r = balls[4 * t + 3];
        const ahead = cx * nx + cy * ny + cz * nz;
        if (cx * cx + cy * cy + cz * cz - ahead * ahead > r * r || ahead + r < -off || ahead - r > far || seen[t] === now) continue;
        seen[t] = now;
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
// shell, its lining, a placket and a pocket all move as one thickness.
const slots = 9;
function net(meshes, belt, isArm, cut, closed, top = belt + blend[1]) {
  const parts = meshes.map(mesh => {
    const array = cut.get(mesh), ids = [];
    for (let i = 0; i < array.length / 3; i++) if (array[3 * i + 1] < top && !isArm(mesh, i)) ids.push(i);
    return { mesh, ids: Uint32Array.from(ids) };
  }).filter(part => part.ids.length);
  const count = parts.reduce((sum, { ids }) => sum + ids.length, 0), rest = new Float64Array(3 * count), faces = [];
  let n = 0, bottom = Infinity, axis = 0;
  for (const { mesh, ids } of parts) {
    const array = cut.get(mesh), index = cornersOf(mesh, array), map = new Int32Array(array.length / 3).fill(-1);
    for (const i of ids) {
      for (let a = 0; a < 3; a++) rest[3 * n + a] = array[3 * i + a];
      bottom = Math.min(bottom, rest[3 * n + 1]);
      axis += rest[3 * n + 2] / count;
      map[i] = n++;
    }
    for (let k = 0; k < index.length; k += 3) {
      const face = [0, 1, 2].map(j => map[index[k + j]]);
      if (face.every(i => i >= 0)) faces.push(...face);
    }
  }
  if (bottom > belt - .03) return null;

  const cols = 64, fine = .003, levels = Math.ceil((top - bottom) / fine) + 1;
  const turnOf = i => {
    const a = Math.atan2(rest[3 * i], rest[3 * i + 2] - axis) / (2 * Math.PI) * cols - .5;
    return a < 0 ? a + cols : a;
  };
  const angle = Float64Array.from({ length: count }, (_, i) => turnOf(i));
  const radius = i => Math.hypot(rest[3 * i], rest[3 * i + 2] - axis);
  // The bodice that parted fronts leave behind stays on the body.
  const bodice = new Float32Array(count);
  if (closed) for (let m = 0, i = 0; m < parts.length; m++) for (const id of parts[m].ids) {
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
  for (let k = 0; k < faces.length; k += 3) {
    const a = find(faces[k]);
    root[find(faces[k + 1])] = a;
    root[find(faces[k + 2])] = a;
  }
  const pieces = [...Map.groupBy(root.keys(), find).values()].map(list => {
    const low = [Infinity, Infinity, Infinity], high = low.map(v => -v);
    for (const i of list) for (let a = 0; a < 3; a++) {
      low[a] = Math.min(low[a], rest[3 * i + a]);
      high[a] = Math.max(high[a], rest[3 * i + a]);
    }
    return { list, low, high, extent: Math.hypot(...high.map((v, a) => v - low[a])) };
  });
  const widest = Math.max(...pieces.map(p => p.extent)), patch = new Uint8Array(count);
  for (const { list, extent } of pieces) if (extent < .5 * widest) for (const i of list) patch[i] = 1;

  // Look at the pattern from its axis and keep the outermost face, first of
  // the large pieces and then of the small ones where there is nothing else.
  const depth = new Float64Array(cols * levels).fill(-1), hit = new Int32Array(cols * levels), bary = new Float64Array(2 * cols * levels);
  const settled = new Uint8Array(cols * levels);
  for (const small of [0, 1]) {
    for (let k = 0; k < depth.length; k++) settled[k] = depth[k] > 0;
    for (let k = 0; k < faces.length; k += 3) if (patch[faces[k]] === small) project(k);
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
  // Triangles that all run on past the chest leave nothing to hang.
  const filled = [...depth.keys()].filter(at => depth[at] > 0);
  if (!filled.length) return null;
  // Even out the hem over a few columns to keep the grain of the net.
  const hems = Array.from({ length: cols }, (_, c) => {
    for (let y = levels - 1; y > 0; y--) if (depth[c * levels + y] > 0) return y;
    return 1;
  });
  // A column in the opening of the fronts runs beside the nearest edge.
  const beside = (c, holds) => {
    for (let step = 0; step < cols / 2; step++) for (const a of [-step, step]) if (holds((c + a + cols) % cols)) return (c + a + cols) % cols;
    return c;
  };
  // Its rows stay level with those of the fronts, however they curve away.
  if (closed) for (const step of [1, -1]) for (let n = 0; n < 2 * cols; n++) {
    const c = (step * n + 2 * cols) % cols;
    hems[c] = Math.max(hems[c], hems[(c - step + cols) % cols] - 4);
  }
  const hem = hems.map((h, c) => {
    const [a, b] = [hems.at(c - 1), hems[(c + 1) % cols]];
    return Math.min(h, (a + 2 * h + b) / 4);
  });
  const rows = Math.ceil(levels * fine / pitch), size = cols * (rows + 1);
  const nearby = (c, y) => {
    const away = at => Math.hypot((Math.floor(at / levels) - c + 1.5 * cols) % cols - .5 * cols, (at % levels - y) * fine / pitch);
    return filled.reduce((best, at) => away(at) < away(best) ? at : best);
  };
  // Each node rides on the triangle it was cut from.
  const corners = new Int32Array(3 * size), mix = new Float64Array(3 * size), pattern = new Float64Array(3 * size);
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    const y = Math.round(hem[c] * r / rows), found = [];
    if (closed) {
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

  function nearest(i) {
    const away = Float64Array.from({ length: size }, (_, j) => Math.hypot(...[0, 1, 2].map(a => pattern[3 * j + a] - rest[i + a])));
    const least = Math.min(...away), first = away.indexOf(least) % cols;
    let sum = 0, turn = 0;
    away.forEach((d, j) => {
      const w = Math.exp((least * least - d * d) / 2e-4), c = (j % cols - first + 1.5 * cols) % cols - .5 * cols;
      sum += w;
      turn += w * c;
    });
    return (first + turn / sum + cols) % cols;
  }

  // Test the cloth against what is beneath about once a centimetre, and along
  // a long edge, where it would cut the corner over a thigh. A sample is a
  // place on the edge between two stitches.
  const face = [], backing = [], taken = new Set(), tucked = new Float32Array(count), open = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    if (bodice[i] > .5) continue;
    const y = Math.max(0, Math.round((top - rest[3 * i + 1]) / fine)), c = Math.floor(angle[i]);
    const [a, b] = [c, c + 1].map(k => (k + cols) % cols).map(k => depth[k * levels + Math.min(y, hems[k])]), d = a > 0 && b > 0 ? lerp(a, b, angle[i] - c) : Math.max(a, b);
    // An allowance turned in at the waist belongs to the nearest face above
    // it, clear of the fold where the wearer sits.
    const y0 = rest[3 * i + 1], turned = d > 0 ? smoothstep(d - radius(i), .015, .045) * smoothstep(y0 - belt, -.05, -.02) : 0;
    if (turned) {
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

  // Nothing is sewn across an open front.
  const parted = j => {
    const k = j % cols === cols - 1 ? j + 1 - cols : j + 1;
    return closed && Math.hypot(...[0, 1, 2].map(a => pattern[3 * k + a] - pattern[3 * j + a])) > .045;
  };
  const at = (r, c) => r * cols + (c + cols) % cols, edges = [], shears = [], hinges = [], cells = [], ring = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    const j = at(r, c);
    ring.push(r ? at(r - 1, c) : j, r < rows ? at(r + 1, c) : j,
      parted(at(r, c - 1)) ? j : at(r, c - 1), parted(j) ? j : at(r, c + 1));
    edges.push(j, at(r, c + 1));
    hinges.push(j, at(r, c + 2));
    if (r < rows) {
      edges.push(j, at(r + 1, c));
      shears.push(j, at(r + 1, c + 1), at(r, c + 1), at(r + 1, c));
      if (!parted(j) && !parted(at(r + 1, c))) cells.push(j, at(r + 1, c), at(r + 1, c + 1), at(r, c + 1));
    }
    if (r < rows - 1) hinges.push(j, at(r + 2, c));
  }
  const trims = pieces.filter(p => p.extent < .06).map(({ list, low, high }) => ({ list, centre: low.map((v, a) => .5 * (v + high[a])) }));
  return { parts, count, trims, near, share, tucked, bodice, samples: Float64Array.from([...face, ...backing]), outward: face.length, corners, mix, pattern, cols, rows, bottom,
    straight: edges.length / 2, edges: Int32Array.from([...edges, ...shears]), hinges: Int32Array.from(hinges),
    cells: Int32Array.from(cells), ring: Int32Array.from(ring) };
}

// The clothes that can meet the hanging cloth, by their height in the pattern.
function innerSurface(meshes, low, high, cut, isArm, whole = false) {
  const parts = [], faces = [];
  let count = 0;
  for (const mesh of meshes) {
    const array = cut.get(mesh), index = whole && mesh.geometry.userData.fullIndex?.array || cornersOf(mesh, array);
    const map = new Int32Array(array.length / 3).fill(-1), ids = [];
    for (let k = 0; k < index.length; k += 3) {
      const face = [index[k], index[k + 1], index[k + 2]];
      if (face.some(i => array[3 * i + 1] < low || array[3 * i + 1] > high || isSkin(mesh) && isArm(mesh, i))) continue;
      for (const i of face) {
        if (map[i] < 0) { map[i] = count + ids.length; ids.push(i); }
        faces.push(map[i]);
      }
    }
    if (!ids.length) continue;
    parts.push({ mesh, ids: Uint32Array.from(ids), at: 3 * count });
    count += ids.length;
  }
  const points = new Float64Array(3 * count);
  return { parts, points, faces, field: triangleField(Uint32Array.from(faces), points) };
}

// Where the clothes beneath reach on each limb, in the pattern.
function reachOf({ parts, points }, cut, { bones }) {
  const group = bones.map(({ name }) => /^thigh_half/.test(name) ? [['pelvis', .5], [name.replace('_half', ''), .5]]
    : /^calf_half/.test(name) ? [[name.replace('calf_half', 'thigh'), .5], [name.replace('_half', ''), .5]]
      : /^(thigh|calf)_/.test(name) ? [[name, 1]] : /^(foot|toe|ball)/.test(name) ? [] : [['pelvis', 1]]);
  const rest = new Float64Array(points.length), owner = [];
  for (const { mesh, ids, at } of parts) ids.forEach((i, v) => {
    for (let a = 0; a < 3; a++) rest[at + 3 * v + a] = cut.get(mesh)[3 * i + a];
    const { skinIndex, skinWeight } = mesh.geometry.attributes, sum = {};
    for (let j = 0; j < 4; j++) for (const [name, w] of group[skinIndex.getComponent(i, j)]) sum[name] = (sum[name] ?? 0) + w * skinWeight.getComponent(i, j);
    owner[at / 3 + v] = sum;
  });
  return { points: rest, weightsOf: (i, name) => owner[i][name] ?? 0 };
}

function contact(figure, level, panels, cut, closed, skirt) {
  const { skeleton, bones } = figure;
  const garments = figure.lod[level].filter(isGarment);
  // The shirt in the opening of a coat stays tucked in on the body.
  const shirts = new Set(panels.flatMap(({ kind, data }) => kind === 'lapels' ? data.layers : []));
  const outside = garments.some(m => slotOf(m) === 'outerwear') ? 'outerwear' : 'top';
  const top = skirt ? [skirt.mesh] : garments.filter(m => slotOf(m) === outside && !shirts.has(m));
  const inner = skirt ? [] : garments.filter(m => slotOf(m) !== outside && /^(top|bottom)$/.test(slotOf(m)));
  // With nothing worn below, the lap is bare.
  if (!inner.some(m => slotOf(m) === 'bottom')) inner.push(...figure.lod[level].filter(isSkin));
  const belt = skirt ? skirt.data.fit.belt : new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones.spine_01)].clone().invert()).y + .012;
  const fade = skirt ? [-.13, -.03] : blend;
  const limb = skeleton.bones.map(b => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));
  const isArm = ({ geometry: { attributes: { skinIndex, skinWeight } } }, i) => {
    let sum = 0;
    for (let j = 0; j < 4; j++) if (limb[skinIndex.getComponent(i, j)]) sum += skinWeight.getComponent(i, j);
    return sum > .5;
  };
  if (!inner.length || !top.length) return null;
  // A tucked top ends at the waistband and has nothing beneath it.
  const cloth = net(top, belt, isArm, cut, closed, skirt ? belt - .02 : undefined);
  if (!cloth) return null;
  const { parts, count, trims, near, share, tucked, bodice, samples, outward, corners, mix, pattern, cols, straight, edges, hinges, ring, cells } = cloth;
  const under = innerSurface(inner, cloth.bottom - .46, belt + blend[1], cut, isArm), size = pattern.length / 3;
  if (!under.parts.length) return null;

  const matrices = new Float64Array(12 * skeleton.bones.length), points = new Float64Array(3 * count);
  const need = new Float64Array(size), lift = new Float64Array(size), matrix = new Float64Array(12);
  const placed = new Float64Array(3 * count), faced = new Float64Array(3 * count), turned = new Float64Array(9 * count);
  // The posed pattern and the settled net, with a normal at every node.
  const start = new Float64Array(3 * size), now = new Float64Array(3 * size), before = new Float64Array(3 * size);
  const from = new Float64Array(3 * size), facing = new Float64Array(3 * size), knots = new Float64Array(21 * size);
  const free = Float64Array.from({ length: size }, (_, j) => 1 - smoothstep(pattern[3 * j + 1] - belt, ...fade));
  // The back of a coat is held between the wearer and the seat, so it neither
  // falls nor gives way there.
  const ahead = free.map((_, j) => smoothstep(pattern[3 * j + 2], -.085, -.02));
  const slack = free.map((f, j) => f * ahead[j] * smoothstep(belt - pattern[3 * j + 1], -.09, .02));
  const held = ahead.map((t, j) => (1 - t) * smoothstep(belt - pattern[3 * j + 1], .03, .10));
  const seat = globalThis.OLD_LAP ? null : seatedCloth(figure, { cols, rows: cloth.rows, pattern, free, give: skirt?.data.flared ? 1.25 : 1.02, stiff: .3,
    parted: j => closed && Math.hypot(...[0, 1, 2].map(a => pattern[3 * (j % cols === cols - 1 ? j + 1 - cols : j + 1) + a] - pattern[3 * j + a])) > .045 }, reachOf(innerSurface([...inner, ...figure.lod[level].filter(isSkin)], cloth.bottom - .46, belt + blend[1], cut, isArm, true), cut, skeleton));
  if (seat) held.fill(0);
  const loose = Int32Array.from(free.keys().filter(j => free[j]));
  // A link pulls both its ends in proportion to their freedom. One between
  // two held nodes never moves.
  const links = (pairs, freedom) => {
    const live = [...Array(pairs.length / 2).keys()].filter(e => freedom[pairs[2 * e]] + freedom[pairs[2 * e + 1]]);
    return { live, ends: Int32Array.from(live.flatMap(e => [3 * pairs[2 * e], 3 * pairs[2 * e + 1]])),
      give: Float64Array.from(live.flatMap(e => [freedom[pairs[2 * e]], freedom[pairs[2 * e + 1]]])), limit: new Float64Array(live.length) };
  };
  const cutLength = (pairs, e) => span(pattern, 3 * pairs[2 * e], 3 * pairs[2 * e + 1]), allowance = (e, most) => e < straight ? most : most + .05;
  const posed = links(edges, free), draped = links(edges, slack), folds = links(hinges, slack);
  draped.live.forEach((e, n) => { draped.limit[n] = allowance(e, 1.02) * cutLength(edges, e); });
  folds.live.forEach((e, n) => { folds.limit[n] = .95 * cutLength(hinges, e); });
  const stretch = Float64Array.from(posed.live, e => allowance(e, 1.03));
  const widths = Float64Array.from({ length: size }, (_, j) => 1.02 * span(pattern, 3 * j, 3 * ((j + 1) % cols ? j + 1 : j + 1 - cols)));
  const drops = Float64Array.from({ length: size }, (_, j) => j < cols ? 0 : 1.01 * span(pattern, 3 * (j - cols), 3 * j));
  const offsets = [];
  let total = 0;
  for (const { ids } of parts) { offsets.push(total); total += ids.length; }
  const buffer = () => parts.map(({ ids }) => ({ points: new Float32Array(3 * ids.length), normals: new Float32Array(3 * ids.length) }));

  function span(p, a, b) {
    const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
    return Math.sqrt(x * x + y * y + z * z);
  }

  function copy(store, write) {
    parts.forEach(({ mesh, ids }, m) => {
      const { position, normal } = mesh.geometry.attributes, p = position.array, n = normal.array;
      const { points: a, normals: b } = store[m];
      for (let k = 0, q = 0; k < ids.length; k++, q += 3) {
        const i = 3 * ids[k];
        if (write) {
          p[i] = a[q]; p[i + 1] = a[q + 1]; p[i + 2] = a[q + 2];
          n[i] = b[q]; n[i + 1] = b[q + 1]; n[i + 2] = b[q + 2];
        } else {
          a[q] = p[i]; a[q + 1] = p[i + 1]; a[q + 2] = p[i + 2];
          b[q] = n[i]; b[q + 1] = n[i + 1]; b[q + 2] = n[i + 2];
        }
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
    if (closed) for (let j = 0; j < size; j++) for (let step = 1; !out[3 * j] && !out[3 * j + 1] && !out[3 * j + 2] && step < cols / 2; step++) {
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
  const lapped = Float64Array.from({ length: count }, (_, i) => {
    let sum = 0;
    for (let k = slots * i; k < slots * (i + 1); k++) sum += share[k] * free[near[k]];
    return sum;
  });
  let seated = 0;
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
  // Find how far each sample of the outside face must move to come clear,
  // and collect the largest demand on the nodes that carry it.
  const tested = Uint32Array.from(new Set(samples.filter((_, k) => k % 3 < 2)));
  function demand(i, push) {
    for (let k = slots * i; k < slots * (i + 1); k++) if (share[k] > .1 && push > need[near[k]]) need[near[k]] = push;
  }
  function measure(moved) {
    need.fill(-Infinity);
    let touching = false;
    if (moved) for (const i of tested) carry(i, 0);
    else for (const i of tested) {
      const o = 3 * i;
      let u = 0, v = 0, w = 0;
      for (let k = slots * i; k < slots * (i + 1); k++) {
        const s = share[k], j = 3 * near[k];
        u += s * facing[j]; v += s * facing[j + 1]; w += s * facing[j + 2];
      }
      placed[o] = points[o]; placed[o + 1] = points[o + 1]; placed[o + 2] = points[o + 2];
      faced[o] = u; faced[o + 1] = v; faced[o + 2] = w;
    }
    const far = lerp(reach, .052, seated);
    for (let s = 0; s < samples.length; s += 3) {
      const i = 3 * samples[s], j = 3 * samples[s + 1], t = samples[s + 2], r = 1 - t;
      const off = s < outward ? gap + loft * seated : hidden + (1 - seated) * turnup[s / 3];
      const u = r * faced[i] + t * faced[j], v = r * faced[i + 1] + t * faced[j + 1], w = r * faced[i + 2] + t * faced[j + 2];
      const scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
      const push = off + under.field.ray(r * placed[i] + t * placed[j], r * placed[i + 1] + t * placed[j + 1], r * placed[i + 2] + t * placed[j + 2],
        u * scale, v * scale, w * scale, off, far);
      if (push <= 0) continue;
      touching = true;
      demand(samples[s], push);
      if (t) demand(samples[s + 1], push);
    }
    return touching;
  }

  // Limit the stretch along the net. Most links are slack, which their squared
  // length tells, short of the rounding.
  const slackly = 1 - 1e-12;
  function strain(p, { ends, give, limit }, stiffness) {
    for (let e = 0; e < limit.length; e++) {
      const a = ends[2 * e], b = ends[2 * e + 1], most = limit[e];
      const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], square = x * x + y * y + z * z;
      if (square < slackly * most * most) continue;
      const length = Math.sqrt(square), excess = length - most;
      if (excess <= 0) continue;
      const wa = give[2 * e], wb = give[2 * e + 1], w = stiffness * excess / (length * (wa + wb)), s = w * wa, t = w * wb;
      p[a] += s * x; p[a + 1] += s * y; p[a + 2] += s * z;
      p[b] -= t * x; p[b + 1] -= t * y; p[b + 2] -= t * z;
    }
  }
  // Resist a fold tighter than the cloth can take.
  function unfold(p, { ends, give, limit }) {
    for (let e = 0; e < limit.length; e++) {
      const a = ends[2 * e], b = ends[2 * e + 1], least = limit[e];
      const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], square = x * x + y * y + z * z;
      if (slackly * square > least * least) continue;
      const length = Math.sqrt(square) || 1e-6, short = least - length;
      if (short <= 0) continue;
      const wa = give[2 * e], wb = give[2 * e + 1], w = .3 * short / (length * (wa + wb)), s = w * wa, t = w * wb;
      p[a] -= s * x; p[a + 1] -= s * y; p[a + 2] -= s * z;
      p[b] += t * x; p[b + 1] += t * y; p[b + 2] += t * z;
    }
  }

  // Lay each column down from the waist. It hangs until it meets the lap, then
  // runs out over it, always at the length it was cut.
  const tile = .009, wide = 100, heights = new Float64Array(wide * wide), spare = heights.slice();
  const middle = .5 * wide * tile, station = x => clamp(Math.round((x + middle) / tile), 0, wide - 1);
  const height = (x, z) => heights[station(x) * wide + station(z)];
  // Bring a node out of the lap, upwards or off the side of the thigh.
  function surface(k) {
    const top = height(now[k], now[k + 2]) + gap + loft, deep = top - now[k + 1];
    if (!(deep > 0)) return false;
    const side = Math.sign(now[k]) * tile;
    for (let n = 1; n * tile < deep; n++) if (height(now[k] + n * side, now[k + 2]) < now[k + 1]) {
      now[k] += n * side;
      return true;
    }
    now[k + 1] = top;
    return true;
  }
  function draw(a, b, most, wa, wb) {
    const x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], square = x * x + y * y + z * z;
    if (square < slackly * most * most || !(wa + wb)) return;
    const length = Math.sqrt(square), excess = length - most;
    if (excess <= 0) return;
    const w = excess / (length * (wa + wb)), dx = w * x, dy = w * y, dz = w * z;
    now[a] += wa * dx; now[a + 1] += wa * dy; now[a + 2] += wa * dz;
    now[b] -= wb * dx; now[b + 1] -= wb * dy; now[b + 2] -= wb * dz;
  }
  // The highest or the lowest of the fifteen places around each, from the
  // extremes of two, of four and of eight in a row.
  function widen(sign, stride) {
    const length = heights.length, last = length - 14 * stride;
    for (let i = 0; i < length; i++) spare[i] = sign * heights[i];
    for (let step = stride; step < 8 * stride; step *= 2) for (let i = 0; i < length - step; i++) {
      if (spare[i + step] > spare[i]) spare[i] = spare[i + step];
    }
    for (let i = 0; i < last; i++) {
      const a = spare[i], b = spare[i + 7 * stride];
      heights[i + 7 * stride] = sign * (a > b ? a : b);
    }
  }
  function lay() {
    const { points: p, faces } = under;
    heights.fill(-Infinity);
    for (let k = 0; k < faces.length; k += 3) {
      const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
      const ax = (p[a] + middle) / tile, az = (p[a + 2] + middle) / tile;
      const ux = (p[b] - p[a]) / tile, uz = (p[b + 2] - p[a + 2]) / tile, vx = (p[c] - p[a]) / tile, vz = (p[c + 2] - p[a + 2]) / tile;
      const area = uz * vx - ux * vz;
      if (area < 1e-6) continue;
      const x0 = Math.max(0, Math.ceil(ax + Math.min(0, ux, vx))), x1 = Math.min(wide - 1, Math.floor(ax + Math.max(0, ux, vx)));
      const z0 = Math.max(0, Math.ceil(az + Math.min(0, uz, vz))), z1 = Math.min(wide - 1, Math.floor(az + Math.max(0, uz, vz)));
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const v = ((z - az) * vx - (x - ax) * vz) / area, w = (uz * (x - ax) - ux * (z - az)) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        const y = p[a + 1] + v * (p[b + 1] - p[a + 1]) + w * (p[c + 1] - p[a + 1]);
        if (y > heights[x * wide + z]) heights[x * wide + z] = y;
      }
    }
    // Cloth spans the crease of the groin and the gap between the thighs.
    for (const sign of [1, -1]) for (const stride of [1, wide]) widen(sign, stride);
    // It does not dive into the crease at the waist either.
    for (let i = heights.length - 2; i >= 0; i--) if (i % wide < wide - 1) heights[i] = Math.max(heights[i], heights[i + 1] - .3 * tile);
    for (let j = cols; j < size; j += cols) {
      for (let i = j; i < j + cols; i++) if (slack[i]) march(i);
      // Hold each row to the width it was cut before the next one hangs from it.
      for (let pass = 0; pass < 10; pass++) {
        for (let i = j; i < j + cols; i++) {
          const next = i + 1 < j + cols ? i + 1 : j;
          draw(3 * i, 3 * next, widths[i], slack[i], slack[next]);
        }
        for (let i = j; i < j + cols; i++) if (slack[i]) {
          draw(3 * (i - cols), 3 * i, drops[i], 0, 1);
          surface(3 * i);
        }
      }
    }
  }
  const fall = Float64Array.from({ length: size }, (_, j) => j < cols ? 0 : span(pattern, 3 * (j - cols), 3 * j) ** 2);
  function march(j) {
    const k = 3 * j, q = k - 3 * cols, angle = (j % cols + .5) / cols * 2 * Math.PI;
    const dx = start[k] - start[q], dy = start[k + 1] - start[q + 1], dz = start[k + 2] - start[q + 2];
    // The front runs straight out along the thighs at the width it was cut,
    // or drawn apart. The sides fall outwards.
    const ahead = smoothstep(Math.cos(angle), .05, .55), turned = Math.atan2(Math.sin(angle) * (1 - ahead), Math.cos(angle));
    const sx = Math.sin(turned), sz = Math.cos(turned), aside = ahead * dx;
    const length = Math.sqrt(Math.max(1e-8, fall[j] - aside * aside));
    // Leave the row above in the posed direction, easing to a plain drop.
    const lean = clamp(Math.atan2(dx * sx + dz * sz, -dy), 0, 1.2) * (1 - slack[j]);
    let x, y, z;
    for (let t = lean; t <= 2.2; t += .08) {
      x = now[q] + aside + length * Math.sin(t) * sx; y = now[q + 1] - length * Math.cos(t); z = now[q + 2] + length * Math.sin(t) * sz;
      if (y > height(x, z) + 1.5 * gap) break;
    }
    now[k] = x; now[k + 1] = y; now[k + 2] = z;
  }

  // Let the front fall onto the lap under its own weight. The cut lengths of
  // the pattern hold it at the waist, a little bending stiffness rounds the
  // turn over the thigh, and the clothes beneath carry it.
  const speed = new Float64Array(3 * size), plane = new Float64Array(4 * size);
  function drape(amount, down) {
    speed.fill(0);
    const freedom = slack, steps = 8;
    for (let step = 0; step < steps; step++) {
      before.set(now);
      for (let j = 0; j < size; j++) if (freedom[j]) for (let a = 0, k = 3 * j; a < 3; a++, k++) {
        now[k] += freedom[j] * clamp(.6 * speed[k] + .0011 * down[a], -.012, .012);
      }
      unfold(now, folds);
      for (let pass = 0; pass < 3; pass++) strain(now, draped, .9);
      if (step % 4 === 0) {
        normals(now, facing);
        for (let j = 0; j < size; j++) {
          const k = 3 * j;
          if (!freedom[j]) continue;
          const s = under.field.ray(now[k], now[k + 1], now[k + 2], facing[k], facing[k + 1], facing[k + 2], gap, .052);
          plane[4 * j + 3] = s === -Infinity ? 0 : 1;
          if (s === -Infinity) continue;
          const { normal } = under.field;
          const side = 1 / (Math.sqrt(normal[0] ** 2 + normal[1] ** 2 + normal[2] ** 2) || 1);
          let offset = gap + loft;
          for (let a = 0; a < 3; a++) {
            const n = plane[4 * j + a] = side * normal[a];
            offset += n * (now[k + a] + s * facing[k + a]);
          }
          ground[j] = offset;
        }
      }
      for (let j = 0; j < size; j++) {
        const k = 3 * j, q = 4 * j;
        if (!freedom[j]) continue;
        if (plane[q + 3]) {
          const push = ground[j] - now[k] * plane[q] - now[k + 1] * plane[q + 1] - now[k + 2] * plane[q + 2];
          if (push > 0) for (let a = 0; a < 3; a++) now[k + a] += Math.min(push, .03) * plane[q + a];
        }
        const deep = surface(k);
        // Friction on the lap and the drag of the lining take out the swing.
        const hold = plane[q + 3] || deep ? .55 : 1;
        for (let a = 0; a < 3; a++) speed[k + a] = hold * (now[k + a] - before[k + a]);
      }
    }
    // Press out creases sharper than the net can carry.
    for (let pass = 0; pass < 12; pass++) for (let j = 0; j < size; j++) if (slack[j]) for (let a = 0; a < 3; a++) {
      let sum = 0;
      for (let k = 4 * j; k < 4 * j + 4; k++) sum += now[3 * ring[k] + a];
      now[3 * j + a] = lerp(now[3 * j + a], .25 * sum, .45 * slack[j]);
    }
    if (amount < 1) for (let k = 0; k < now.length; k++) now[k] = lerp(start[k], now[k], amount);
  }
  const ground = new Float64Array(size);

  // Ease the slack over a hand's breadth, then let the cloth shorten its hem
  // rather than stretch. The contact is the only constraint that never gives.
  function separate() {
    before.set(now);
    for (let j = 0; j < size; j++) {
      need[j] = Math.max(0, need[j]) * free[j] * (1 - seated * held[j]);
      lift[j] = need[j];
    }
    const count = loose.length;
    for (let pass = 0; pass < 28; pass++) for (let n = 0; n < count; n++) {
      const j = loose[pass % 2 ? count - 1 - n : n], k = 4 * j;
      const target = .241 * free[j] * (lift[ring[k]] + lift[ring[k + 1]] + lift[ring[k + 2]] + lift[ring[k + 3]]);
      const eased = lift[j] + 1.25 * (target - lift[j]);
      lift[j] = eased > need[j] ? eased : need[j];
    }
    for (let e = 0; e < stretch.length; e++) posed.limit[e] = stretch[e] * span(now, posed.ends[2 * e], posed.ends[2 * e + 1]);
    for (let j = 0; j < size; j++) for (let a = 0; a < 3; a++) now[3 * j + a] += lift[j] * facing[3 * j + a];
    for (let pass = 0; pass < 14; pass++) {
      strain(now, posed, .6);
      for (let n = 0; n < count; n++) {
        const j = loose[n], k = 3 * j;
        const out = (now[k] - before[k]) * facing[k] + (now[k + 1] - before[k + 1]) * facing[k + 1]
          + (now[k + 2] - before[k + 2]) * facing[k + 2];
        const push = Math.max(need[j], .55 * lift[j]) - out;
        if (push > 0) { now[k] += push * facing[k]; now[k + 1] += push * facing[k + 1]; now[k + 2] += push * facing[k + 2]; }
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

  // The space to look for contact in.
  const box = new Float64Array(6);
  function around(p, k, margin) {
    for (let a = 0; a < 3; a++) {
      const v = p[k + a];
      if (v - margin < box[a]) box[a] = v - margin;
      if (v + margin > box[a + 3]) box[a + 3] = v + margin;
    }
  }

  function settle() {
    palette(figure, matrices);
    for (const { mesh, ids, at } of under.parts) posePoints(mesh, ids, matrices, under.points, at);
    parts.forEach(({ mesh, ids }, m) => posePoints(mesh, ids, matrices, points, 3 * offsets[m]));
    const amount = seated = smoothstep(sitting(), -.80, -.25);
    start.fill(0);
    for (let j = 0; j < start.length; j++) {
      const k = j - j % 3, i = 3 * corners[j], t = mix[j];
      start[k] += t * points[i]; start[k + 1] += t * points[i + 1]; start[k + 2] += t * points[i + 2];
    }
    now.set(start);
    normals(start, from);
    facing.set(from);
    const posed = seat?.pose(now);
    if (amount && !seat) lay();
    // Look for contact around the cloth both as posed and as laid.
    box.fill(Infinity, 0, 3).fill(-Infinity, 3);
    for (let s = 0; s < outward; s += 3) if (!samples[s + 2]) around(points, 3 * samples[s], 0);
    if (amount || posed) for (let k = 0; k < now.length; k += 3) around(now, k, .02);
    under.field.build(box);
    if (posed) {
      normals(now, facing);
      rotate();
    } else if (amount && !seat) {
      drape(amount, up.set(0, -1, 0).transformDirection(spineFrame.copy(figure.root.matrixWorld).invert()).toArray());
      normals(now, facing);
      rotate();
    }
    const touching = measure(amount > 0 || posed);
    if (!touching && !amount && !posed) return false;
    if (touching) {
      separate();
      normals(now, facing);
      rotate();
    }
    return true;
  }
  const spineFrame = new Matrix4();

  // Where one front laps the other, straight edges of the upper panel cut
  // corners that the panel beneath follows. Sample those edges and lift their
  // ends until the lap is in order again.
  const rise = new Float64Array(count), lap = closed ? null : overlap();
  function overlap() {
    const upper = new Uint8Array(count), beneath = [], edges = [], used = new Set(), sewn = new Map();
    let low = Infinity;
    panels.forEach(({ kind, mesh, data: { forepart } = {} }) => {
      const m = parts.findIndex(part => part.mesh === mesh);
      if (!forepart || m < 0 || !/^(lapels|tails)$/.test(kind)) return;
      const { first, cols, rows } = forepart, y = cut.get(mesh);
      parts[m].ids.forEach((i, v) => {
        if (i < first || i >= first + (cols + 1) * (rows + 1) || y[3 * i + 1] > belt + .12) return;
        upper[offsets[m] + v] = 1;
        low = Math.min(low, y[3 * i + 1]);
      });
    });
    if (low === Infinity) return null;
    parts.forEach(({ mesh, ids }, m) => {
      const y = cut.get(mesh), index = cornersOf(mesh, y), map = new Map(Array.from(ids, (i, v) => [i, offsets[m] + v]));
      const covered = panels.some(p => p.mesh.userData.coatInsert === mesh.uuid || p.kind === 'tails' && p.mesh === mesh);
      for (let k = 0; k < index.length; k += 3) {
        const face = [0, 1, 2].map(j => map.get(index[k + j])), high = [0, 1, 2].map(j => y[3 * index[k + j] + 1]);
        if (face.includes(undefined)) continue;
        if (face.every(i => upper[i])) face.forEach((i, n) => {
          const j = face[(n + 1) % 3], key = Math.min(i, j) * count + Math.max(i, j);
          if (!used.has(key)) edges.push(i, j);
          used.add(key);
        });
        else if (covered && !face.some(i => upper[i]) && Math.min(...high) < belt + .14 && Math.max(...high) > low - .02) beneath.push(...face);
      }
    });
    if (!beneath.length) return null;
    const vertices = Uint32Array.from(new Set([...edges, ...beneath])), points = Uint32Array.from(new Set(edges));
    // A button or a tab rides on the stitches around it.
    const riders = [];
    parts.forEach(({ mesh, ids }, m) => ids.forEach((i, v) => {
      if (upper[offsets[m] + v]) sewn.set(offsets[m] + v, cut.get(mesh).subarray(3 * i, 3 * i + 3));
    }));
    for (const { list, centre } of trims) {
      if (list.some(i => upper[i])) continue;
      const close = Array.from(points, i => [Math.hypot(...centre.map((v, a) => v - sewn.get(i)[a])), i]).sort((a, b) => a[0] - b[0]).slice(0, 6);
      if (close[0][0] < .02) riders.push({ list, on: close.map(([, i]) => i) });
    }
    const settled = new Uint8Array(count);
    for (const i of vertices) settled[i] = 1;
    return { edges: Uint32Array.from(edges), vertices, settled, points, riders, field: triangleField(Uint32Array.from(beneath), placed) };
  }
  function order() {
    for (const i of lap.vertices) place(i);
    box.fill(Infinity, 0, 3).fill(-Infinity, 3);
    for (const i of lap.points) around(placed, 3 * i, .01);
    lap.field.build(box);
    rise.fill(0);
    for (let e = 0; e < lap.edges.length; e += 2) {
      const i = 3 * lap.edges[e], j = 3 * lap.edges[e + 1], steps = Math.ceil(span(placed, i, j) / .004);
      const u = faced[i] + faced[j], v = faced[i + 1] + faced[j + 1], w = faced[i + 2] + faced[j + 2];
      let push = 0;
      const scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
      for (let n = 0; n <= steps; n++) {
        const t = n / steps, x = lerp(placed[i], placed[j], t), y = lerp(placed[i + 1], placed[j + 1], t), z = lerp(placed[i + 2], placed[j + 2], t);
        push = Math.max(push, tight + lap.field.ray(x, y, z, u * scale, v * scale, w * scale, tight, .008));
      }
      rise[i / 3] = Math.max(rise[i / 3], push);
      rise[j / 3] = Math.max(rise[j / 3], push);
    }
    for (const { list, on } of lap.riders) {
      const lift = Math.max(...on.map(i => rise[i]));
      for (const i of list) rise[i] = lift;
    }
  }
  function place(i) {
    const q = 3 * i, behind = tucked[i];
    carry(i, behind);
    // With the front undone, an allowance stays on the body.
    const stay = closed ? Math.max(behind, bodice[i]) : 0;
    if (stay) for (let a = q; a < q + 3; a++) placed[a] = lerp(placed[a], points[a], stay);
  }

  // Take the settled cloth back through the skin blend into the pattern.
  // A stitch moves with any of the nine nodes around its middle one.
  const stirred = new Uint8Array(size);
  function apply() {
    const ordered = seated && lap;
    if (ordered) order();
    stirred.fill(0);
    for (let j = 0, k = 0; j < size; j++, k += 3) {
      if (!(Math.abs(now[k] - start[k]) + Math.abs(now[k + 1] - start[k + 1]) + Math.abs(now[k + 2] - start[k + 2]) > 1e-6)) continue;
      const c = j % cols, row = j - c, left = (c + cols - 1) % cols, right = (c + 1) % cols;
      for (let r = Math.max(0, row - cols); r <= row + cols && r < size; r += cols) stirred[r + left] = stirred[r + c] = stirred[r + right] = 1;
    }
    parts.forEach(({ mesh, ids }, m) => {
      const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, p = position.array, n = normal.array;
      for (let v = 0; v < ids.length; v++) {
        const o = offsets[m] + v, q = 3 * o;
        if (!stirred[near[slots * o + 4]] && !(tucked[o] && seated)) continue;
        if (!ordered || !lap.settled[o]) place(o);
        let dx = placed[q] - points[q], dy = placed[q + 1] - points[q + 1], dz = placed[q + 2] - points[q + 2];
        if (ordered && rise[o]) {
          const x = faced[q], y = faced[q + 1], z = faced[q + 2], scale = rise[o] / (Math.sqrt(x * x + y * y + z * z) || 1);
          dx += scale * x; dy += scale * y; dz += scale * z;
        }
        if (dx * dx + dy * dy + dz * dz < 1e-12) continue;
        const i = ids[v];
        blendInto(matrix, matrices, skinIndex.array, skinWeight.array, i);
        const a = matrix[0], b = matrix[1], c = matrix[2], d = matrix[3], e = matrix[4], f = matrix[5], g = matrix[6], h = matrix[7], l = matrix[8];
        const A = e * l - h * f, B = h * c - b * l, C = b * f - e * c, det = a * A + d * B + g * C;
        if (Math.abs(det) < .02) continue;
        const D = g * f - d * l, E = a * l - g * c, F = d * c - a * f, G = d * h - g * e, H = g * b - a * h, L = a * e - d * b;
        p[3 * i] += (A * dx + D * dy + G * dz) / det;
        p[3 * i + 1] += (B * dx + E * dy + H * dz) / det;
        p[3 * i + 2] += (C * dx + F * dy + L * dz) / det;
        const nx = n[3 * i], ny = n[3 * i + 1], nz = n[3 * i + 2];
        const X = a * nx + d * ny + g * nz, Y = b * nx + e * ny + h * nz, Z = c * nx + f * ny + l * nz;
        const t = 9 * o, x = turned[t] * X + turned[t + 3] * Y + turned[t + 6] * Z, y = turned[t + 1] * X + turned[t + 4] * Y + turned[t + 7] * Z;
        const z = turned[t + 2] * X + turned[t + 5] * Y + turned[t + 8] * Z;
        const u = (A * x + D * y + G * z) / det, r = (B * x + E * y + H * z) / det, w = (C * x + F * y + L * z) / det;
        const scale = 1 / (Math.sqrt(u * u + r * r + w * w) || 1);
        n[3 * i] = u * scale; n[3 * i + 1] = r * scale; n[3 * i + 2] = w * scale;
      }
      position.needsUpdate = normal.needsUpdate = true;
    });
  }

  // A state remembers the cloth it displaced. The still pose keeps one and
  // a motion solver, which moves the cloth again on top, keeps another.
  return () => {
    let active = false, held = false, saved, settled;
    return {
      settle() {
        if (!settle()) return;
        active = true;
        copy(saved ??= buffer());
        apply();
      },
      // Uncover the posed pattern while another solver moves it, then put
      // the contact of the still pose back exactly.
      hold() {
        held = active;
        if (!active) return;
        copy(settled ??= buffer());
        copy(saved, true);
      },
      resume() {
        if (held) copy(settled, true);
        held = false;
      },
      restore() {
        if (active) copy(saved, true);
        active = false;
      },
    };
  };
}

// Only the level on display is settled, once in each pose.
export function layerContact(figure, panels, nets = {}, cut = new Map()) {
  const states = {}, settled = [];
  let first;
  const each = visit => { for (const state of Object.values(states)) if (state) visit(state); };
  return {
    // Keep the pattern as it was cut, before the first pose folds a panel.
    prepare() {
      if (!cut.size) for (const mesh of figure.lod.flat()) if (isGarment(mesh) || isSkin(mesh)) cut.set(mesh, mesh.geometry.attributes.position.array.slice());
    },
    // An open front hangs from two free edges, so it has a net of its own,
    // cut from the pattern with the fronts parted.
    settle(level, part = null) {
      // A level shown for a moment in the same pose leaves nothing behind.
      settled.forEach((shown, other) => {
        if (!shown || other === level || other === first) return;
        states[other]?.restore();
        states[other + '-lap']?.restore();
        settled[other] = false;
      });
      if (settled[level]) return;
      if (!settled.includes(true)) first = level;
      settled[level] = true;
      const key = level + (part ? '-parted' : '');
      const skirt = globalThis.OLD_LAP ? null : panels.find(p => p.kind === 'skirt' && figure.lod[level].includes(p.mesh));
      if (skirt) {
        const lap = level + '-lap';
        if (!(lap in nets)) nets[lap] = contact(figure, level, panels, cut, undefined, skirt);
        states[lap] ??= nets[lap]?.();
        states[lap]?.settle();
      }
      if (!(key in nets)) nets[key] = part ? contact(figure, level, panels, part(cut), cut) : contact(figure, level, panels, cut);
      states[key] ??= nets[key]?.();
      states[key]?.settle();
    },
    hold(level) { states[level]?.hold(); states[level + '-lap']?.hold(); },
    resume() { each(state => state.resume()); },
    restore() {
      settled.length = 0;
      each(state => state.restore());
    },
    again: () => layerContact(figure, panels, nets, cut),
  };
}
