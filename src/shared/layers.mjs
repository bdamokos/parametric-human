// Hold every hanging garment off the clothes beneath it. The outer cloth is
// sampled on a coarse net of nodes. Each pose, the net finds how far the
// inner surface comes through, solves for the least displacement that clears
// it, and passes the result to the shell, its lining and its trims together.
// The solve starts from the posed pattern, so it depends on the pose alone.
import { MathUtils, Matrix4, Vector3 } from 'three';

const { smoothstep, clamp, lerp } = MathUtils;
const pitch = .019, cell = .022;
// Cloth thickness between the two faces, the room an allowance out of sight
// needs, and the deepest crossing to resolve.
const gap = .0045, hidden = .001, reach = .1;
// On the lap a coat lies the loft further off. Up to the thin measure what is
// behind its face keeps its spacing, and the rest is pressed flat. An upper
// front clears the one beneath by the tight measure.
const tight = .0012, loft = .006, thin = .002, flat = .0015;
// Stitches above this height over the waist belong to the chest.
const blend = [.13, .24];

const isGarment = mesh => mesh.isSkinnedMesh && mesh.material.name?.startsWith('Garment_');
const isSkin = mesh => mesh.isSkinnedMesh && mesh.material.name === 'Human_skin';
const slotOf = mesh => mesh.material.name.slice(8);

// One affine blend per joint, in the frame of the figure root.
function palette({ root, skeleton }, out) {
  const inverse = new Matrix4().copy(root.matrixWorld).invert(), m = new Matrix4();
  skeleton.bones.forEach((bone, j) => {
    const e = m.multiplyMatrices(inverse, bone.matrixWorld).multiply(skeleton.boneInverses[j]).elements;
    for (let k = 0; k < 12; k++) out[12 * j + k] = e[k + Math.floor(k / 3)];
  });
}

function blendInto(m, bones, joints, weights, i) {
  m.fill(0);
  for (let j = 4 * i; j < 4 * i + 4; j++) {
    const w = weights[j], b = 12 * joints[j];
    if (w) for (let k = 0; k < 12; k++) m[k] += w * bones[b + k];
  }
}

function posePoints(mesh, ids, bones, out, at) {
  const { position: { array: p }, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
  const m = new Float64Array(12);
  for (let n = 0; n < ids.length; n++, at += 3) {
    const i = ids[n], x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    blendInto(m, bones, joints, weights, i);
    out[at] = m[0] * x + m[3] * y + m[6] * z + m[9];
    out[at + 1] = m[1] * x + m[4] * y + m[7] * z + m[10];
    out[at + 2] = m[2] * x + m[5] * y + m[8] * z + m[11];
  }
}

// Triangles in a dense block of cells, rebuilt from the posed inner surface.
function triangleField(faces, points) {
  const low = new Float64Array(3), size = new Int32Array(3), seen = new Uint32Array(faces.length / 3);
  let start = new Int32Array(0), items = new Int32Array(0), stamp = 0;
  const range = new Int32Array(6), normal = new Float64Array(3);
  function span(k) {
    for (let a = 0; a < 3; a++) {
      const u = points[3 * faces[k] + a], v = points[3 * faces[k + 1] + a], w = points[3 * faces[k + 2] + a];
      const from = Math.floor((Math.min(u, v, w) - low[a]) / cell), to = Math.floor((Math.max(u, v, w) - low[a]) / cell);
      if (to < 0 || from >= size[a]) return false;
      range[a] = Math.max(0, from);
      range[a + 3] = Math.min(size[a] - 1, to);
    }
    return true;
  }
  function each(k, visit) {
    if (span(k)) for (let x = range[0]; x <= range[3]; x++) for (let y = range[1]; y <= range[4]; y++) {
      for (let z = range[2]; z <= range[5]; z++) visit((x * size[1] + y) * size[2] + z);
    }
  }
  function build(bounds) {
    for (let a = 0; a < 3; a++) {
      low[a] = bounds[a] - reach;
      size[a] = Math.ceil((bounds[a + 3] + reach - low[a]) / cell);
    }
    const count = size[0] * size[1] * size[2];
    if (start.length < count + 1) start = new Int32Array(count + 1);
    else start.fill(0);
    for (let k = 0; k < faces.length; k += 3) each(k, c => start[c + 1]++);
    for (let c = 0; c < count; c++) start[c + 1] += start[c];
    if (items.length < start[count]) items = new Int32Array(Math.ceil(1.3 * start[count]));
    const fill = start.slice(0, count);
    for (let k = 0; k < faces.length; k += 3) each(k, c => { items[fill[c]++] = k; });
  }
  // The outermost face within the window along a ray, or -Infinity. Seen from
  // outside, the ray first enters the clothes, and what lies past that is the
  // far side of a limb. A lining enters too, but the cloth ends right after it.
  const hits = new Float64Array(160);
  function ray(ox, oy, oz, nx, ny, nz, off, far) {
    let count = 0, door = Infinity;
    if (++stamp === 0xffffffff) { seen.fill(0); stamp = 1; }
    for (let s = -off; s < far + .5 * cell; s += .5 * cell) {
      const x = Math.floor((ox + s * nx - low[0]) / cell), y = Math.floor((oy + s * ny - low[1]) / cell);
      const z = Math.floor((oz + s * nz - low[2]) / cell);
      if (x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2]) continue;
      const c = (x * size[1] + y) * size[2] + z;
      for (let q = start[c]; q < start[c + 1]; q++) {
        const k = items[q];
        if (seen[k / 3] === stamp) continue;
        seen[k / 3] = stamp;
        const a = 3 * faces[k], b = 3 * faces[k + 1], d = 3 * faces[k + 2];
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
function net(meshes, belt, isArm, cut, closed) {
  const parts = meshes.map(mesh => {
    const array = cut.get(mesh), ids = [];
    for (let i = 0; i < array.length / 3; i++) if (array[3 * i + 1] < belt + blend[1] && !isArm(mesh, i)) ids.push(i);
    return { mesh, ids: Uint32Array.from(ids) };
  }).filter(part => part.ids.length);
  const count = parts.reduce((sum, { ids }) => sum + ids.length, 0), rest = new Float64Array(3 * count), faces = [];
  let n = 0, bottom = Infinity, axis = 0;
  for (const { mesh, ids } of parts) {
    const { index } = mesh.geometry, array = cut.get(mesh), map = new Int32Array(array.length / 3).fill(-1);
    for (const i of ids) {
      for (let a = 0; a < 3; a++) rest[3 * n + a] = array[3 * i + a];
      bottom = Math.min(bottom, rest[3 * n + 1]);
      axis += rest[3 * n + 2] / count;
      map[i] = n++;
    }
    for (let k = 0; k < index.count; k += 3) {
      const face = [0, 1, 2].map(j => map[index.array[k + j]]);
      if (face.every(i => i >= 0)) faces.push(...face);
    }
  }
  if (bottom > belt - .03) return null;

  const cols = 64, fine = .003, top = belt + blend[1], levels = Math.ceil((top - bottom) / fine) + 1;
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
  // Each node rides on the triangle it was cut from.
  const corners = new Int32Array(3 * size), mix = new Float64Array(3 * size), pattern = new Float64Array(3 * size);
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    const y = Math.round(hem[c] * r / rows), found = [];
    if (closed) {
      const at = beside(c, k => depth[k * levels + y] > 0) * levels + y;
      if (depth[at] > 0) found.push(at);
    }
    // An armhole leaves a hole in the side; borrow the cloth beside it.
    for (let step = 1; !found.length; step++) for (const a of [0, -step, step]) for (const b of [0, -3 * step, 3 * step]) {
      const at = (c + a + cols) % cols * levels + clamp(y + b, 0, levels - 1);
      if (depth[at] > 0) found.push(at);
    }
    const at = found[0], j = 3 * (r * cols + c), v = bary[2 * at], w = bary[2 * at + 1];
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
  return { parts, count, trims, near, share, tucked, bodice, samples: Float64Array.from([...face, ...backing]), faced: face.length, corners, mix, pattern, cols, rows, bottom,
    straight: edges.length / 2, edges: Int32Array.from([...edges, ...shears]), hinges: Int32Array.from(hinges),
    cells: Int32Array.from(cells), ring: Int32Array.from(ring) };
}

// The clothes that can meet the hanging cloth, by their height in the pattern.
function innerSurface(meshes, low, high, cut, isArm) {
  const parts = [], faces = [];
  let count = 0;
  for (const mesh of meshes) {
    const { index } = mesh.geometry, array = cut.get(mesh);
    const map = new Int32Array(array.length / 3).fill(-1), ids = [];
    for (let k = 0; k < index.count; k += 3) {
      const face = [index.array[k], index.array[k + 1], index.array[k + 2]];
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

function contact(figure, level, panels, cut, closed) {
  const { skeleton, bones } = figure;
  const garments = figure.lod[level].filter(isGarment);
  // The shirt in the opening of a coat stays tucked in on the body.
  const shirts = new Set(panels.flatMap(({ kind, data }) => kind === 'lapels' ? data.layers : []));
  const outside = garments.some(m => slotOf(m) === 'outerwear') ? 'outerwear' : 'top';
  const top = garments.filter(m => slotOf(m) === outside && !shirts.has(m));
  const inner = garments.filter(m => slotOf(m) !== outside && /^(top|bottom)$/.test(slotOf(m)));
  // With nothing worn below, the lap is bare.
  if (!inner.some(m => slotOf(m) === 'bottom')) inner.push(...figure.lod[level].filter(isSkin));
  const belt = new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones.spine_01)].clone().invert()).y + .012;
  const limb = skeleton.bones.map(b => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));
  const isArm = ({ geometry: { attributes: { skinIndex, skinWeight } } }, i) => {
    let sum = 0;
    for (let j = 0; j < 4; j++) if (limb[skinIndex.getComponent(i, j)]) sum += skinWeight.getComponent(i, j);
    return sum > .5;
  };
  if (!inner.length || !top.length) return null;
  // A tucked top ends at the waistband and has nothing beneath it.
  const cloth = net(top, belt, isArm, cut, closed);
  if (!cloth) return null;
  const { parts, count, trims, near, share, tucked, bodice, samples, faced, corners, mix, pattern, cols, straight, edges, hinges, ring, cells } = cloth;
  const under = innerSurface(inner, cloth.bottom - .46, belt + blend[1], cut, isArm), size = pattern.length / 3;
  if (!under.parts.length) return null;

  const matrices = new Float64Array(12 * skeleton.bones.length), points = new Float64Array(3 * count);
  const need = new Float64Array(size), lift = new Float64Array(size), matrix = new Float64Array(12);
  // The posed pattern and the settled net, with a normal at every node.
  const start = new Float64Array(3 * size), now = new Float64Array(3 * size), before = new Float64Array(3 * size);
  const from = new Float64Array(3 * size), facing = new Float64Array(3 * size), turn = new Float64Array(9 * size);
  const free = Float64Array.from({ length: size }, (_, j) => 1 - smoothstep(pattern[3 * j + 1] - belt, ...blend));
  // The back of a coat is held between the wearer and the seat, so it neither
  // falls nor gives way there.
  const ahead = free.map((_, j) => smoothstep(pattern[3 * j + 2], -.085, -.02));
  const slack = free.map((f, j) => f * ahead[j] * smoothstep(belt - pattern[3 * j + 1], -.09, .02));
  const held = ahead.map((t, j) => (1 - t) * smoothstep(belt - pattern[3 * j + 1], .03, .10));
  const lengths = Float64Array.from({ length: edges.length / 2 }, (_, e) => span(pattern, edges[2 * e], edges[2 * e + 1]));
  const widths = Float64Array.from({ length: size }, (_, j) => span(pattern, j, (j + 1) % cols ? j + 1 : j + 1 - cols));
  const drops = Float64Array.from({ length: size }, (_, j) => j < cols ? 0 : span(pattern, j - cols, j));
  const spreads = Float64Array.from({ length: hinges.length / 2 }, (_, e) => span(pattern, hinges[2 * e], hinges[2 * e + 1]));
  const posed = new Float64Array(lengths.length);
  const offsets = [];
  let total = 0;
  for (const { ids } of parts) { offsets.push(total); total += ids.length; }
  const buffer = () => parts.map(({ ids }) => ({ points: new Float32Array(3 * ids.length), normals: new Float32Array(3 * ids.length) }));

  function span(p, a, b) {
    const x = p[3 * b] - p[3 * a], y = p[3 * b + 1] - p[3 * a + 1], z = p[3 * b + 2] - p[3 * a + 2];
    return Math.sqrt(x * x + y * y + z * z);
  }

  function copy(store, write) {
    parts.forEach(({ mesh, ids }, m) => {
      const { position, normal } = mesh.geometry.attributes, p = position.array, n = normal.array;
      const { points: a, normals: b } = store[m];
      for (let k = 0; k < ids.length; k++) for (let j = 0, i = 3 * ids[k], q = 3 * k; j < 3; j++) {
        if (write) { p[i + j] = a[q + j]; n[i + j] = b[q + j]; } else { a[q + j] = p[i + j]; b[q + j] = n[i + j]; }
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

  // The shortest turn of each node's face, written as a matrix per node.
  function rotate() {
    for (let j = 0; j < size; j++) {
      const k = 3 * j, t = 9 * j, x = from[k], y = from[k + 1], z = from[k + 2];
      let u = lerp(x, facing[k], free[j]), v = lerp(y, facing[k + 1], free[j]), w = lerp(z, facing[k + 2], free[j]);
      const scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
      u *= scale; v *= scale; w *= scale;
      const cx = y * w - z * v, cy = z * u - x * w, cz = x * v - y * u, c = x * u + y * v + z * w, f = 1 / Math.max(.02, 1 + c);
      turn[t] = c + f * cx * cx; turn[t + 1] = f * cx * cy + cz; turn[t + 2] = f * cx * cz - cy;
      turn[t + 3] = f * cx * cy - cz; turn[t + 4] = c + f * cy * cy; turn[t + 5] = f * cy * cz + cx;
      turn[t + 6] = f * cx * cz + cy; turn[t + 7] = f * cy * cz - cx; turn[t + 8] = c + f * cz * cz;
    }
  }

  // Follow the net, and turn what stands off it (a lining, a pocket flap or a
  // button) with the faces around it. The height over the face is kept apart
  // from the rest, since the mean of several turns would thin the cloth.
  const carried = new Float64Array(3), blended = new Float64Array(9);
  let seated = 0;
  function carry(at, x, y, z, behind = 0) {
    let X = 0, Y = 0, Z = 0, a = 0, b = 0, c = 0, u = 0, v = 0, w = 0, laid = 0;
    blended.fill(0);
    for (let k = at; k < at + slots; k++) {
      const s = share[k], j = 3 * near[k], t = 3 * j;
      if (!s) continue;
      laid += s * seated * free[near[k]];
      x -= s * start[j]; y -= s * start[j + 1]; z -= s * start[j + 2];
      X += s * now[j]; Y += s * now[j + 1]; Z += s * now[j + 2];
      a += s * from[j]; b += s * from[j + 1]; c += s * from[j + 2];
      u += s * facing[j]; v += s * facing[j + 1]; w += s * facing[j + 2];
      for (let q = 0; q < 9; q++) blended[q] += s * turn[t + q];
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
    carried[0] = X + blended[0] * x + blended[3] * y + blended[6] * z + height * scale * u;
    carried[1] = Y + blended[1] * x + blended[4] * y + blended[7] * z + height * scale * v;
    carried[2] = Z + blended[2] * x + blended[5] * y + blended[8] * z + height * scale * w;
  }

  // Find how far each sample of the outside face must move to come clear,
  // and collect the largest demand on the nodes that carry it.
  const probe = new Float64Array(6);
  function sample(i, moved, part) {
    if (moved) carry(slots * i, points[3 * i], points[3 * i + 1], points[3 * i + 2]);
    else for (let a = 0; a < 3; a++) carried[a] = points[3 * i + a];
    for (let a = 0; a < 3; a++) probe[a] += part * carried[a];
    for (let k = slots * i; k < slots * (i + 1); k++) for (let a = 0; a < 3; a++) probe[3 + a] += part * share[k] * facing[3 * near[k] + a];
  }
  function demand(i, push) {
    for (let k = slots * i; k < slots * (i + 1); k++) if (share[k] > .1) need[near[k]] = Math.max(need[near[k]], push);
  }
  function measure(moved) {
    need.fill(-Infinity);
    let touching = false;
    for (let s = 0; s < samples.length; s += 3) {
      const i = samples[s], j = samples[s + 1], part = samples[s + 2], off = s < faced ? gap + loft * seated : hidden;
      probe.fill(0);
      sample(i, moved, 1 - part);
      if (part) sample(j, moved, part);
      const [x, y, z, u, v, w] = probe, scale = 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
      const push = off + under.field.ray(x, y, z, u * scale, v * scale, w * scale, off, lerp(reach, .052, seated));
      if (push <= 0) continue;
      touching = true;
      demand(i, push);
      if (part) demand(j, push);
    }
    return touching;
  }

  // Limit the stretch along the net. Each end gives in proportion to its freedom.
  function strain(p, target, freedom, most, stiffness) {
    for (let e = 0; e < target.length; e++) {
      const a = edges[2 * e], b = edges[2 * e + 1], length = span(p, a, b), excess = length - (e < straight ? most : most + .05) * target[e];
      const wa = freedom[a], wb = freedom[b];
      if (excess <= 0 || !(wa + wb)) continue;
      const w = stiffness * excess / (length * (wa + wb));
      for (let k = 0; k < 3; k++) {
        const d = p[3 * b + k] - p[3 * a + k];
        p[3 * a + k] += w * wa * d;
        p[3 * b + k] -= w * wb * d;
      }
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
    const length = span(now, a, b), excess = length - most;
    if (excess > 0 && wa + wb) for (let i = 0; i < 3; i++) {
      const d = excess / (length * (wa + wb)) * (now[3 * b + i] - now[3 * a + i]);
      now[3 * a + i] += wa * d;
      now[3 * b + i] -= wb * d;
    }
  }
  function lay() {
    const { points: p, faces } = under;
    heights.fill(-Infinity);
    for (let k = 0; k < faces.length; k += 3) {
      const [a, b, c] = [3 * faces[k], 3 * faces[k + 1], 3 * faces[k + 2]];
      const ax = (p[a] + middle) / tile, az = (p[a + 2] + middle) / tile;
      const ux = (p[b] - p[a]) / tile, uz = (p[b + 2] - p[a + 2]) / tile, vx = (p[c] - p[a]) / tile, vz = (p[c + 2] - p[a + 2]) / tile;
      const area = uz * vx - ux * vz;
      if (area < 1e-6) continue;
      const x0 = Math.max(0, Math.ceil(ax + Math.min(0, ux, vx))), x1 = Math.min(wide - 1, Math.floor(ax + Math.max(0, ux, vx)));
      const z0 = Math.max(0, Math.ceil(az + Math.min(0, uz, vz))), z1 = Math.min(wide - 1, Math.floor(az + Math.max(0, uz, vz)));
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const v = ((z - az) * vx - (x - ax) * vz) / area, w = (uz * (x - ax) - ux * (z - az)) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        heights[x * wide + z] = Math.max(heights[x * wide + z], p[a + 1] + v * (p[b + 1] - p[a + 1]) + w * (p[c + 1] - p[a + 1]));
      }
    }
    // Cloth spans the crease of the groin and the gap between the thighs.
    for (const sign of [1, -1]) for (const [stride, half] of [[1, 7], [wide, 7]]) {
      spare.set(heights);
      for (let i = half * stride; i < heights.length - half * stride; i++) {
        let best = sign * spare[i];
        for (let k = i - half * stride; k <= i + half * stride; k += stride) if (sign * spare[k] > best) best = sign * spare[k];
        heights[i] = sign * best;
      }
    }
    // It does not dive into the crease at the waist either.
    for (let i = heights.length - 2; i >= 0; i--) if (i % wide < wide - 1) heights[i] = Math.max(heights[i], heights[i + 1] - .3 * tile);
    for (let j = cols; j < size; j += cols) {
      for (let i = j; i < j + cols; i++) if (slack[i]) march(i);
      // Hold each row to the width it was cut before the next one hangs from it.
      for (let pass = 0; pass < 10; pass++) {
        for (let i = j; i < j + cols; i++) {
          const next = i + 1 < j + cols ? i + 1 : j;
          draw(i, next, 1.02 * widths[i], slack[i], slack[next]);
        }
        for (let i = j; i < j + cols; i++) if (slack[i]) {
          draw(i - cols, i, 1.01 * drops[i], 0, 1);
          surface(3 * i);
        }
      }
    }
  }
  function march(j) {
    const k = 3 * j, q = k - 3 * cols, angle = (j % cols + .5) / cols * 2 * Math.PI;
    const [dx, dy, dz] = [0, 1, 2].map(a => start[k + a] - start[q + a]);
    // The front runs straight out along the thighs at the width it was cut,
    // or drawn apart. The sides fall outwards.
    const ahead = smoothstep(Math.cos(angle), .05, .55), turned = Math.atan2(Math.sin(angle) * (1 - ahead), Math.cos(angle));
    const sx = Math.sin(turned), sz = Math.cos(turned), aside = ahead * dx;
    const length = Math.sqrt(Math.max(1e-8, [0, 1, 2].reduce((sum, a) => sum + (pattern[k + a] - pattern[q + a]) ** 2, 0) - aside * aside));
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
      for (let e = 0; e < spreads.length; e++) {
        // Resist a fold tighter than the cloth can take.
        const a = hinges[2 * e], b = hinges[2 * e + 1], length = span(now, a, b) || 1e-6, short = .95 * spreads[e] - length;
        const wa = freedom[a], wb = freedom[b];
        if (short <= 0 || !(wa + wb)) continue;
        const w = .3 * short / (length * (wa + wb));
        for (let k = 0; k < 3; k++) {
          const d = now[3 * b + k] - now[3 * a + k];
          now[3 * a + k] -= w * wa * d;
          now[3 * b + k] += w * wb * d;
        }
      }
      for (let pass = 0; pass < 3; pass++) strain(now, lengths, freedom, 1.02, .9);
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
    for (let pass = 0; pass < 28; pass++) for (let n = 0; n < size; n++) {
      const j = pass % 2 ? size - 1 - n : n, k = 4 * j;
      const target = .241 * free[j] * (lift[ring[k]] + lift[ring[k + 1]] + lift[ring[k + 2]] + lift[ring[k + 3]]);
      lift[j] = Math.max(need[j], lift[j] + 1.25 * (target - lift[j]));
    }
    for (let e = 0; e < posed.length; e++) posed[e] = span(now, edges[2 * e], edges[2 * e + 1]);
    for (let j = 0; j < size; j++) for (let a = 0; a < 3; a++) now[3 * j + a] += lift[j] * facing[3 * j + a];
    for (let pass = 0; pass < 14; pass++) {
      strain(now, posed, free, 1.03, .6);
      for (let j = 0; j < size; j++) {
        const k = 3 * j;
        const out = (now[k] - before[k]) * facing[k] + (now[k + 1] - before[k + 1]) * facing[k + 1]
          + (now[k + 2] - before[k + 2]) * facing[k + 2];
        const push = Math.max(need[j], .55 * lift[j]) - out;
        if (push > 0) for (let a = 0; a < 3; a++) now[k + a] += push * facing[k + a];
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

  function settle() {
    palette(figure, matrices);
    for (const { mesh, ids, at } of under.parts) posePoints(mesh, ids, matrices, under.points, at);
    parts.forEach(({ mesh, ids }, m) => posePoints(mesh, ids, matrices, points, 3 * offsets[m]));
    const amount = seated = smoothstep(sitting(), -.80, -.25);
    start.fill(0);
    for (let j = 0; j < start.length; j++) for (let a = 0, k = 3 * Math.floor(j / 3); a < 3; a++) start[k + a] += mix[j] * points[3 * corners[j] + a];
    now.set(start);
    normals(start, from);
    facing.set(from);
    if (amount) lay();
    // Look for contact around the cloth both as posed and as laid.
    const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const around = (p, k, margin) => {
      for (let a = 0; a < 3; a++) {
        bounds[a] = Math.min(bounds[a], p[k + a] - margin);
        bounds[a + 3] = Math.max(bounds[a + 3], p[k + a] + margin);
      }
    };
    for (let s = 0; s < faced; s += 3) if (!samples[s + 2]) around(points, 3 * samples[s], 0);
    if (amount) for (let k = 0; k < now.length; k += 3) around(now, k, .02);
    under.field.build(bounds);
    rotate();
    if (amount) {
      drape(amount, up.set(0, -1, 0).transformDirection(spineFrame.copy(figure.root.matrixWorld).invert()).toArray());
      normals(now, facing);
      rotate();
    }
    const touching = measure(amount > 0);
    if (!touching && !amount) return false;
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
  const rise = new Float64Array(count), placed = new Float64Array(3 * count), lap = closed ? null : overlap();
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
      const { index } = mesh.geometry, y = cut.get(mesh), map = new Map(Array.from(ids, (i, v) => [i, offsets[m] + v]));
      const covered = panels.some(p => p.mesh.userData.coatInsert === mesh.uuid || p.kind === 'tails' && p.mesh === mesh);
      for (let k = 0; k < index.count; k += 3) {
        const face = [0, 1, 2].map(j => map.get(index.array[k + j])), high = [0, 1, 2].map(j => y[3 * index.array[k + j] + 1]);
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
    return { edges: Uint32Array.from(edges), vertices, points, riders, field: triangleField(Uint32Array.from(beneath), placed) };
  }
  function order() {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const i of lap.vertices) {
      place(i);
      placed.set(carried, 3 * i);
    }
    for (const i of lap.points) for (let a = 0; a < 3; a++) {
      box[a] = Math.min(box[a], placed[3 * i + a] - .01);
      box[a + 3] = Math.max(box[a + 3], placed[3 * i + a] + .01);
    }
    lap.field.build(box);
    rise.fill(0);
    for (let e = 0; e < lap.edges.length; e += 2) {
      const i = 3 * lap.edges[e], j = 3 * lap.edges[e + 1], length = span(placed, i / 3, j / 3), steps = Math.ceil(length / .004);
      let u = 0, v = 0, w = 0, push = 0;
      for (const at of [slots * i / 3, slots * j / 3]) for (let k = at; k < at + slots; k++) {
        const n = 3 * near[k];
        u += share[k] * facing[n]; v += share[k] * facing[n + 1]; w += share[k] * facing[n + 2];
      }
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
    const at = slots * i, q = 3 * i, behind = tucked[i];
    carry(at, points[q], points[q + 1], points[q + 2], behind);
    // With the front undone, an allowance stays on the body.
    const stay = closed ? Math.max(behind, bodice[i]) : 0;
    if (stay) for (let a = 0; a < 3; a++) carried[a] = lerp(carried[a], points[q + a], stay);
  }

  // Take the settled cloth back through the skin blend into the pattern.
  const shifted = new Uint8Array(size);
  function apply() {
    if (seated && lap) order();
    for (let j = 0; j < size; j++) {
      const k = 3 * j;
      shifted[j] = Math.abs(now[k] - start[k]) + Math.abs(now[k + 1] - start[k + 1]) + Math.abs(now[k + 2] - start[k + 2]) > 1e-6;
    }
    parts.forEach(({ mesh, ids }, m) => {
      const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, p = position.array, n = normal.array;
      for (let v = 0; v < ids.length; v++) {
        const at = slots * (offsets[m] + v), q = 3 * (offsets[m] + v);
        const behind = tucked[offsets[m] + v];
        let still = !(behind && seated);
        for (let k = at; still && k < at + slots; k++) still = !shifted[near[k]];
        if (still) continue;
        place(offsets[m] + v);
        const up = seated && rise[offsets[m] + v];
        if (up) {
          let x = 0, y = 0, z = 0;
          for (let k = at; k < at + slots; k++) { x += share[k] * facing[3 * near[k]]; y += share[k] * facing[3 * near[k] + 1]; z += share[k] * facing[3 * near[k] + 2]; }
          const scale = up / (Math.sqrt(x * x + y * y + z * z) || 1);
          carried[0] += scale * x; carried[1] += scale * y; carried[2] += scale * z;
        }
        const dx = carried[0] - points[q], dy = carried[1] - points[q + 1], dz = carried[2] - points[q + 2];
        if (dx * dx + dy * dy + dz * dz < 1e-12) continue;
        const i = ids[v];
        blendInto(matrix, matrices, skinIndex.array, skinWeight.array, i);
        const [a, b, c, d, e, f, g, h, l] = matrix;
        const A = e * l - h * f, B = h * c - b * l, C = b * f - e * c, det = a * A + d * B + g * C;
        if (Math.abs(det) < .02) continue;
        const D = g * f - d * l, E = a * l - g * c, F = d * c - a * f, G = d * h - g * e, H = g * b - a * h, L = a * e - d * b;
        p[3 * i] += (A * dx + D * dy + G * dz) / det;
        p[3 * i + 1] += (B * dx + E * dy + H * dz) / det;
        p[3 * i + 2] += (C * dx + F * dy + L * dz) / det;
        const nx = n[3 * i], ny = n[3 * i + 1], nz = n[3 * i + 2];
        const X = a * nx + d * ny + g * nz, Y = b * nx + e * ny + h * nz, Z = c * nx + f * ny + l * nz;
        const x = blended[0] * X + blended[3] * Y + blended[6] * Z, y = blended[1] * X + blended[4] * Y + blended[7] * Z;
        const z = blended[2] * X + blended[5] * Y + blended[8] * Z;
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
        settled[other] = false;
      });
      if (settled[level]) return;
      if (!settled.includes(true)) first = level;
      settled[level] = true;
      const key = level + (part ? '-parted' : '');
      if (!(key in nets)) nets[key] = part ? contact(figure, level, panels, part(cut), cut) : contact(figure, level, panels, cut);
      states[key] ??= nets[key]?.();
      states[key]?.settle();
    },
    hold(level) { states[level]?.hold(); },
    resume() { each(state => state.resume()); },
    restore() {
      settled.length = 0;
      each(state => state.restore());
    },
    again: () => layerContact(figure, panels, nets, cut),
  };
}
