// The surface that hanging hair falls on: the skin of the neck, shoulders and
// torso with everything worn over it, as one signed distance field. It is
// measured once, with the arms hanging, and then follows the joints. Hair
// chains and, on the GPU, every vertex of the strand cards read the same field.
import { ClampToEdgeWrapping, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, Matrix4, Mesh, RGBAFormat, Vector3 } from 'three';
import { restingPositions } from '../hair/kit.mjs';

const { abs, min, max, floor, ceil, sqrt, hypot } = Math;
const clamp = (x, lo, hi) => min(hi, max(lo, x));
export const ramp = (x, lo, hi) => {
  const u = clamp((x - lo) / (hi - lo), 0, 1);
  return u * u * (3 - 2 * u);
};

// The joints that carry the field. The first is the frame it is stored in.
export const surfaceJoints = Object.freeze(['spine_03', 'neck_01', 'clavicle_l', 'clavicle_r', 'spine_02', 'spine_01']);
const SKIN = 'Human_skin';
// Hair falls over these, on top of the clothes.
const WRAPS = /^Accessory_((backpack|[a-z]+_bag)_|knit_scarf_|neckerchief_)/;

// A rigid pack is fitted against the posed back again for every pose. Its place
// in the world comes from three of its own vertices, well apart.
function rider(mesh, points) {
  const p = i => new Vector3().fromArray(points, 3 * i), first = p(0), count = points.length / 3;
  const furthest = measure => {
    let best = 0, most = -1;
    for (let i = 0; i < count; i++) {
      const d = measure(p(i));
      if (d > most) [best, most] = [i, d];
    }
    return best;
  };
  const second = furthest(q => q.distanceToSquared(first)), along = p(second).sub(first);
  const ids = [0, second, furthest(q => q.sub(first).cross(along).lengthSq())];
  const u = new Vector3(), v = new Vector3(), w = new Vector3(), corners = [new Vector3(), new Vector3(), new Vector3()];
  const basis = (out, [a, b, c]) => {
    const size = u.subVectors(b, a).length();
    u.normalize();
    w.crossVectors(u, v.subVectors(c, a)).normalize();
    v.crossVectors(w, u);
    return out.makeBasis(u.multiplyScalar(size), v.multiplyScalar(size), w.multiplyScalar(size)).setPosition(a);
  };
  const inverse = basis(new Matrix4(), ids.map(p)).invert();
  return out => basis(out, corners.map((corner, k) => mesh.getVertexPosition(ids[k], corner).applyMatrix4(mesh.matrixWorld))).multiply(inverse);
}

const bindOf = (skeleton, bone) => {
  const index = skeleton.bones.indexOf(bone);
  if (index < 0) throw RangeError('Missing joint ' + bone?.name);
  return skeleton.boneInverses[index].clone().invert();
};

// The triangles of a mesh with the arms hanging, in bind space.
function resting(figure, mesh) {
  const { geometry } = mesh, index = (geometry.userData.fullIndex ?? geometry.index)?.array;
  if (mesh.isSkinnedMesh) {
    if (mesh.skeleton !== figure.skeleton) return null;
    const points = restingPositions(figure, mesh), p = new Vector3();
    for (let i = 0; i < points.length; i += 3) p.fromArray(points, i).applyMatrix4(mesh.bindMatrix).toArray(points, i);
    // The jaw turns with the head.
    const { skinIndex, skinWeight } = geometry.attributes, head = figure.skeleton.bones.indexOf(figure.bones.head);
    for (let i = 0; i < skinIndex.count; i++) for (let k = 0; k < 4; k++) {
      if (skinIndex.getComponent(i, k) === head && skinWeight.getComponent(i, k) > .6) points[3 * i] = NaN;
    }
    return { points, index };
  }
  let bone = mesh.parent;
  while (bone && !figure.skeleton.bones.includes(bone)) bone = bone.parent;
  if (!surfaceJoints.some(name => figure.bones[name] === bone)) return null;
  const { position } = geometry.attributes, points = new Float32Array(3 * position.count), p = new Vector3();
  figure.root.updateMatrixWorld(true);
  const toBind = new Matrix4().multiplyMatrices(bindOf(figure.skeleton, bone), new Matrix4().copy(bone.matrixWorld).invert()).multiply(mesh.matrixWorld);
  for (let i = 0; i < position.count; i++) Mesh.prototype.getVertexPosition.call(mesh, i, p).applyMatrix4(toBind).toArray(points, 3 * i);
  return { points, index };
}

// Distances to the seeded cells of a grid, by fast sweeping. Cells in `held`
// keep their value.
function sweep(u, held, [nx, ny, nz], h) {
  const layer = nx * ny;
  for (let pass = 0; pass < 8; pass++) {
    const fx = pass & 1, fy = pass & 2, fz = pass & 4;
    for (let c = 0; c < nz; c++) for (let b = 0; b < ny; b++) for (let a = 0; a < nx; a++) {
      const x = fx ? nx - 1 - a : a, y = fy ? ny - 1 - b : b, z = fz ? nz - 1 - c : c, i = x + nx * y + layer * z;
      if (held[i]) continue;
      let p = min(x ? u[i - 1] : Infinity, x < nx - 1 ? u[i + 1] : Infinity);
      let q = min(y ? u[i - nx] : Infinity, y < ny - 1 ? u[i + nx] : Infinity);
      let r = min(z ? u[i - layer] : Infinity, z < nz - 1 ? u[i + layer] : Infinity), t;
      if (p > q) t = p, p = q, q = t;
      if (q > r) t = q, q = r, r = t;
      if (p > q) t = p, p = q, q = t;
      if (p === Infinity) continue;
      let d = p + h;
      if (d > q) {
        d = .5 * (p + q + sqrt(max(0, 2 * h * h - (p - q) ** 2)));
        if (d > r) d = (p + q + r + sqrt(max(0, (p + q + r) ** 2 - 3 * (p * p + q * q + r * r - h * h)))) / 3;
      }
      if (d < u[i]) u[i] = d;
    }
  }
}

// One solid from many thin sheets, whichever way they face: the space that a
// ball of radius `closing` cannot reach from outside. That bridges the
// openings of a collar, the edges of a strap and the gap under an arm.
function bake(sheets, grid, closing, column) {
  const { origin, size, cell } = grid, [nx, ny, nz] = size, layer = nx * ny, count = layer * nz;
  const u = new Float32Array(count).fill(Infinity), held = new Uint8Array(count), seen = new Uint8Array(8 * count), spacing = .6 * cell;
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), e = new Vector3(), s = new Vector3();
  for (const { points, index } of sheets) {
    const total = index ? index.length : points.length / 3;
    for (let k = 0; k < total; k += 3) {
      a.fromArray(points, 3 * (index ? index[k] : k)).sub(origin);
      b.fromArray(points, 3 * (index ? index[k + 1] : k + 1)).sub(origin);
      c.fromArray(points, 3 * (index ? index[k + 2] : k + 2)).sub(origin);
      if (!(a.x + b.x + c.x > -Infinity) || max(a.x, b.x, c.x) < 0 || max(a.y, b.y, c.y) < 0 || max(a.z, b.z, c.z) < 0 ||
        min(a.x, b.x, c.x) > nx * cell || min(a.y, b.y, c.y) > ny * cell || min(a.z, b.z, c.z) > nz * cell) continue;
      const parts = ceil(max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / spacing) || 1;
      n.subVectors(b, a).cross(e.subVectors(c, a));
      if (!(n.lengthSq() > 1e-18)) continue;
      n.normalize();
      for (let i = 0; i <= parts; i++) for (let j = 0; j <= parts - i; j++) {
        s.copy(a).multiplyScalar(i / parts).addScaledVector(b, j / parts).addScaledVector(c, (parts - i - j) / parts);
        const x = floor(s.x / cell), y = floor(s.y / cell), z = floor(s.z / cell);
        // One sample is enough for every half cell.
        const bin = floor(2 * s.x / cell) + 2 * nx * (floor(2 * s.y / cell) + 2 * ny * floor(2 * s.z / cell));
        if (s.x < 0 || s.y < 0 || s.z < 0 || x >= nx || y >= ny || z >= nz || seen[bin]) continue;
        seen[bin] = 1;
        for (let dz = -1; dz <= 2; dz++) for (let dy = -1; dy <= 2; dy++) for (let dx = -1; dx <= 2; dx++) {
          const gx = x + dx, gy = y + dy, gz = z + dz;
          if (gx < 0 || gy < 0 || gz < 0 || gx >= nx || gy >= ny || gz >= nz) continue;
          const px = gx * cell - s.x, py = gy * cell - s.y, pz = gz * cell - s.z;
          const plane = px * n.x + py * n.y + pz * n.z, beside = sqrt(max(0, px * px + py * py + pz * pz - plane * plane));
          const d = hypot(plane, max(0, beside - spacing)), at = gx + nx * gy + layer * gz;
          if (d < u[at]) u[at] = d;
        }
      }
    }
  }
  // The neck is open where the head begins. Fill it, or the outside runs in.
  for (let i = 0; i < count; i++) {
    const y = origin.y + (floor(i / nx) % ny) * cell;
    if (y > column.y && hypot(origin.x + (i % nx) * cell - column.x, origin.z + floor(i / layer) * cell - column.z - .018) < .053) u[i] = 0;
  }
  for (let i = 0; i < count; i++) held[i] = +(u[i] < 1.5 * cell);
  for (let i = 0; i < count; i++) if (!held[i]) u[i] = Infinity;
  sweep(u, held, size, cell);
  // What the ball reaches from the front, the back, the sides and the top.
  const open = new Uint8Array(count), queue = [];
  const visit = i => {
    if (!open[i] && u[i] > closing) {
      open[i] = 1;
      queue.push(i);
    }
  };
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (!x || !z || x === nx - 1 || y === ny - 1 || z === nz - 1) visit(x + nx * y + layer * z);
  }
  while (queue.length) {
    const i = queue.pop(), x = i % nx, y = floor(i / nx) % ny, z = floor(i / layer);
    if (x) visit(i - 1);
    if (x < nx - 1) visit(i + 1);
    if (y) visit(i - nx);
    if (y < ny - 1) visit(i + nx);
    if (z) visit(i - layer);
    if (z < nz - 1) visit(i + layer);
  }
  const inward = new Float32Array(count).fill(Infinity);
  for (let i = 0; i < count; i++) {
    held[i] = open[i];
    if (open[i]) continue;
    const x = i % nx, y = floor(i / nx) % ny, z = floor(i / layer);
    if (x && open[i - 1] || x < nx - 1 && open[i + 1] || y && open[i - nx] || y < ny - 1 && open[i + nx] ||
      z && open[i - layer] || z < nz - 1 && open[i + layer]) {
      inward[i] = max(0, closing - u[i]);
      held[i] = 1;
    }
  }
  sweep(inward, held, size, cell);
  for (let i = 0; i < count; i++) if (!open[i]) u[i] = closing - min(inward[i], 1);
  return u;
}

// The field of a dressed figure: `extra` limits it to the clothes when false.
export function createHairSurface(figure, { cell = .011, reach = .58, meshes } = {}) {
  const { skeleton } = figure, joints = surfaceJoints.filter(name => figure.bones[name]);
  const at = name => new Vector3().setFromMatrixPosition(bindOf(skeleton, figure.bones[name]));
  const neck = at('neck_01'), head = at('head'), shoulder = at('upperarm_l'), low = at('spine_01'), middle = at('spine_02'), high = at('spine_03');
  const half = 1.45 * abs(shoulder.x), top = head.y - .035, bottom = neck.y - reach;
  const size = [ceil(2 * half / cell) + 1, ceil((top - bottom) / cell) + 1, ceil(.64 / cell) + 1];
  const grid = { origin: new Vector3(-half, bottom, neck.z - .36), size, cell };
  const [nx, ny, nz] = size, layer = nx * ny;
  const worn = [], clothes = [];
  let wraps = false, hood = false, back = -9, pack = null;
  for (const mesh of meshes ?? figure.lod[0]) {
    const name = mesh.material?.name ?? '';
    if (!mesh.isMesh || mesh.userData.hair) continue;
    const wrap = WRAPS.test(name);
    if (!wrap && name !== SKIN && !name.startsWith('Garment_')) continue;
    const sheet = resting(figure, mesh);
    if (!sheet) continue;
    worn.push(sheet);
    if (wrap) wraps = true;
    else clothes.push(sheet);
    if (name === 'Accessory_backpack_canvas') {
      back = sheet.points.reduce((most, z, i) => i % 3 === 2 ? max(most, z) : most, -9);
      pack = rider(mesh, sheet.points);
    }
    hood ||= !!mesh.userData.coatInsert && figure.recipe?.wardrobe?.some(item => (item.id ?? item) === 'hoodie');
  }
  const closing = hood ? .036 : .018;
  const distance = bake(worn, grid, closing, neck), styled = wraps ? bake(clothes, grid, closing, neck) : distance;
  // The way out, a little smoother than the distance itself.
  const field = new Float32Array(4 * distance.length), shifts = [1, nx, layer];
  for (let i = 0; i < distance.length; i++) {
    const xyz = [i % nx, floor(i / nx) % ny, floor(i / layer)];
    let length = 0;
    for (let k = 0; k < 3; k++) {
      let d = 0;
      for (const [step, w] of [[1, .7], [2, .15]]) {
        const up = min(size[k] - 1 - xyz[k], step), down = min(xyz[k], step);
        d += w * (distance[i + up * shifts[k]] - distance[i - down * shifts[k]]) / max(1, up + down);
      }
      field[4 * i + k] = d;
      length += d * d;
    }
    length = sqrt(length) || 1;
    for (let k = 0; k < 3; k++) field[4 * i + k] /= length;
    field[4 * i + 3] = distance[i];
  }

  const { x: ox, y: oy, z: oz } = grid.origin;
  // Trilinear samples of the distance and the way out at a point of the bind
  // pose, in metres. Far away there is nothing to hit.
  function sample(x, y, z, out) {
    x = (x - ox) / cell; y = (y - oy) / cell; z = (z - oz) / cell;
    const i = floor(x), j = floor(y), k = floor(z);
    if (!(i >= 0 && j >= 0 && k >= 0 && i < nx - 1 && j < ny - 1 && k < nz - 1)) { out[3] = 1; return out; }
    x -= i; y -= j; z -= k;
    const o = 4 * (i + nx * j + layer * k), dy = 4 * nx, dz = 4 * layer;
    const a = (1 - y) * (1 - z), b = y * (1 - z), c = (1 - y) * z, d = y * z;
    for (let e = 0; e < 4; e++) {
      const p = o + e;
      out[e] = (1 - x) * (a * field[p] + b * field[p + dy] + c * field[p + dz] + d * field[p + dy + dz]) +
        x * (a * field[p + 4] + b * field[p + 4 + dy] + c * field[p + 4 + dz] + d * field[p + 4 + dy + dz]);
    }
    return out;
  }
  // The clearance of a point of the bind pose from the skin and the clothes
  // alone, which is what the styles are cut for. Hair above the field may come
  // down into it, so it counts from the top of the field.
  function clearance(x, y, z) {
    x = clamp((x - ox) / cell, 0, nx - 1.001); y = min((y - oy) / cell, ny - 1.001); z = clamp((z - oz) / cell, 0, nz - 1.001);
    if (y < 0) return 1;
    const i = floor(x), j = floor(y), k = floor(z), o = i + nx * j + layer * k;
    x -= i; y -= j; z -= k;
    const line = p => (1 - x) * styled[p] + x * styled[p + 1];
    return (1 - z) * ((1 - y) * line(o) + y * line(o + nx)) + z * ((1 - y) * line(o + layer) + y * line(o + layer + nx));
  }

  // Which joint carries the surface near a point of the bind pose. The rule is
  // smooth and simple enough for a shader, which has its own copy of it.
  const limits = { back, neck: neck.y, shoulder: shoulder.y, high: high.y, middle: middle.y };
  const shares = new Float64Array(7), total = pack ? 7 : 6;
  function carry(x, y, z) {
    const beside = hypot(x - neck.x, z - neck.z), p = 1 - ramp(z, back - .02, back + .01);
    const n = (1 - p) * ramp(y, limits.neck - .035, limits.neck + .045) * (1 - ramp(beside, .09, .15));
    const c = (1 - p - n) * ramp(abs(x), .03, .13) * ramp(y, limits.shoulder - .2, limits.shoulder - .04);
    const s = 1 - p - n - c, a = 1 - ramp(y, limits.high - .06, limits.high + .06), b = 1 - ramp(y, limits.middle - .04, limits.middle + .04);
    shares[0] = s * (1 - a); shares[1] = n; shares[2] = x > 0 ? c : 0; shares[3] = x > 0 ? 0 : c;
    shares[4] = s * a * (1 - b); shares[5] = s * a * b; shares[6] = p;
    return shares;
  }

  // Each joint from the bind pose to the world, now and at the step before,
  // and back.
  const frames = joints.map(name => ({ bone: figure.bones[name], inverse: skeleton.boneInverses[skeleton.bones.indexOf(figure.bones[name])],
    now: new Matrix4(), before: new Matrix4(), back: new Matrix4() }));
  if (pack) frames.push({ now: new Matrix4(), before: new Matrix4(), back: new Matrix4() });
  function update() {
    for (const { bone, inverse, now, back } of frames) back.copy(bone ? now.multiplyMatrices(bone.matrixWorld, inverse) : pack(now)).invert();
  }
  const store = () => { for (const f of frames) f.before.copy(f.now); };
  // A point of the world in the bind pose.
  function toRest(x, y, z, out) {
    let e = frames[0].back.elements, u = e[0] * x + e[4] * y + e[8] * z + e[12], v = e[1] * x + e[5] * y + e[9] * z + e[13], w = e[2] * x + e[6] * y + e[10] * z + e[14];
    for (let round = 0; round < 2; round++) {
      carry(u, v, w);
      u = v = w = 0;
      for (let k = 0; k < total; k++) {
        const share = shares[k];
        if (!share) continue;
        e = frames[k].back.elements;
        u += share * (e[0] * x + e[4] * y + e[8] * z + e[12]);
        v += share * (e[1] * x + e[5] * y + e[9] * z + e[13]);
        w += share * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
    }
    out[0] = u; out[1] = v; out[2] = w;
    return out;
  }
  // A direction of the bind pose in the world, by the shares of the last point.
  function turn(x, y, z, out) {
    let u = 0, v = 0, w = 0;
    for (let k = 0; k < total; k++) {
      const share = shares[k];
      if (!share) continue;
      const e = frames[k].now.elements;
      u += share * (e[0] * x + e[4] * y + e[8] * z);
      v += share * (e[1] * x + e[5] * y + e[9] * z);
      w += share * (e[2] * x + e[6] * y + e[10] * z);
    }
    const length = sqrt(u * u + v * v + w * w) || 1;
    out[0] = u / length; out[1] = v / length; out[2] = w / length;
    return out;
  }
  // Where the surface under the last point was `share` of the way through the
  // coming step, relative to its end.
  function moved(q, matrix, out) {
    out[0] = out[1] = out[2] = 0;
    for (let k = 0; k < total; k++) {
      const share = shares[k];
      if (!share) continue;
      const a = frames[k].now.elements, b = frames[k][matrix].elements;
      for (let e = 0; e < 3; e++) {
        out[e] += share * ((a[e] - b[e]) * q[0] + (a[4 + e] - b[4 + e]) * q[1] + (a[8 + e] - b[8 + e]) * q[2] + a[12 + e] - b[12 + e]);
      }
    }
    return out;
  }

  let texture;
  return {
    grid, limits, neck, frames, joints, wraps, sample, clearance, carry, update, store, toRest, turn, moved,
    // The field for the graphics card: the way out and the distance in metres.
    get texture() {
      if (texture) return texture;
      const data = new Uint16Array(field.length);
      for (let i = 0; i < field.length; i++) data[i] = DataUtils.toHalfFloat(clamp(field[i], -1, 1));
      texture = Object.assign(new Data3DTexture(data, nx, ny, nz), {
        format: RGBAFormat, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, needsUpdate: true,
        wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, wrapR: ClampToEdgeWrapping, name: 'hair_surface',
      });
      return texture;
    },
    dispose() { texture?.dispose(); texture = undefined; },
  };
}
