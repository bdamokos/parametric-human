// The surface that hanging hair falls on: the skin of the neck, shoulders and
// torso with everything worn over it, as one signed distance field. It is
// measured once, with the arms hanging, and then follows the joints. Hair
// chains and, on the GPU, every vertex of the strand cards read the same field.
import { ClampToEdgeWrapping, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, Matrix4, RGBAFormat, Vector3 } from 'three';
import { restingPositions } from './hanging-arms.mjs';
import { unposed } from './own-geometry.mjs';
import { CARRIED, WRAP, isDressed, isSkin, liesUnderHair, wornAs } from './worn.mjs';

const { abs, min, max, floor, ceil, sqrt, hypot } = Math;
const clamp = (x, lo, hi) => min(hi, max(lo, x));
export const ramp = (x, lo, hi) => {
  const u = clamp((x - lo) / (hi - lo), 0, 1);
  return u * u * (3 - 2 * u);
};

// The joints that carry the field. The first is the frame it is stored in. The
// others in the skeleton count for the nearest of these above them.
export const surfaceJoints = Object.freeze(['spine_03', 'neck_01', 'clavicle_l', 'clavicle_r', 'spine_02', 'spine_01', 'head']);
const arm = { abduct: 12 }, elbow = { flex: 7 }, standing = { joints: { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow } };

// The solid parts of a pack.
const PACK = /^Accessory_backpack_(canvas|trim|leather|teeth|thread)$/;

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

// The triangles of a mesh with the arms hanging, in bind space, and the share
// of each carrier in every vertex.
function resting(figure, mesh, channel, whole) {
  const { geometry } = mesh, index = (geometry.userData.fullIndex ?? geometry.index)?.array;
  if (mesh.isSkinnedMesh) {
    if (mesh.skeleton !== figure.skeleton) return null;
    const points = restingPositions(figure, mesh), p = new Vector3();
    for (let i = 0; i < points.length; i += 3) p.fromArray(points, i).applyMatrix4(mesh.bindMatrix).toArray(points, i);
    // The jaw turns with the head.
    const { skinIndex, skinWeight } = geometry.attributes, head = figure.skeleton.bones.indexOf(figure.bones.head);
    if (isSkin(mesh) && !whole) for (let i = 0; i < skinIndex.count; i++) for (let k = 0; k < 4; k++) {
      if (skinIndex.getComponent(i, k) === head && skinWeight.getComponent(i, k) > .6) points[3 * i] = NaN;
    }
    const channels = figure.skeleton.bones.map(channel);
    return { points, index, carriers: (i, add) => {
      for (let k = 0; k < 4; k++) add(channels[skinIndex.getComponent(i, k)], skinWeight.getComponent(i, k));
    } };
  }
  let bone = mesh.parent;
  while (bone && !figure.skeleton.bones.includes(bone)) bone = bone.parent;
  if (channel(bone) < 0) return null;
  const { position } = geometry.attributes, points = new Float32Array(3 * position.count), p = new Vector3();
  figure.root.updateMatrixWorld(true);
  const toBind = new Matrix4().multiplyMatrices(bindOf(figure.skeleton, bone), new Matrix4().copy(bone.matrixWorld).invert()).multiply(mesh.matrixWorld);
  for (let i = 0; i < position.count; i++) unposed(mesh, i, p).applyMatrix4(toBind).toArray(points, 3 * i);
  const own = channel(bone);
  return { points, index, carriers: (i, add) => add(own, 1) };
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
function bake(sheets, grid, closing, column, whole) {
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
          const plane = px * n.x + py * n.y + pz * n.z, beside = max(0, sqrt(max(0, px * px + py * py + pz * pz - plane * plane)) - spacing);
          const d = sqrt(plane * plane + beside * beside), at = gx + nx * gy + layer * gz;
          if (d < u[at]) u[at] = d;
        }
      }
    }
  }
  // The neck is open where the head begins. Fill it, or the outside runs in.
  if (!whole) for (let i = 0; i < count; i++) {
    const y = origin.y + (floor(i / nx) % ny) * cell;
    if (y > column.y && hypot(origin.x + (i % nx) * cell - column.x, origin.z + floor(i / layer) * cell - column.z - .018) < .053) u[i] = 0;
  }
  for (let i = 0; i < count; i++) held[i] = +(u[i] < 1.5 * cell);
  for (let i = 0; i < count; i++) if (!held[i]) u[i] = Infinity;
  sweep(u, held, size, cell);
  // What the ball reaches from the front, the back, the sides and the top. The
  // sides may cut through the arms and the top through the head, which would let
  // it into a whole body.
  const open = new Uint8Array(count), queue = [];
  const visit = i => {
    if (!open[i] && u[i] > closing) {
      open[i] = 1;
      queue.push(i);
    }
  };
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (!z || z === nz - 1 || !whole && (!x || x === nx - 1 || y === ny - 1)) visit(x + nx * y + layer * z);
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
  // A fold sharper than a cell stands out of the field. Swell it to cover
  // every vertex.
  for (let pass = 0; pass < 2; pass++) for (const { points } of sheets) for (let k = 0; k < points.length; k += 3) {
    const x = (points[k] - origin.x) / cell, y = (points[k + 1] - origin.y) / cell, z = (points[k + 2] - origin.z) / cell;
    if (!(x >= 0 && y >= 0 && z >= 0 && x < nx - 1 && y < ny - 1 && z < nz - 1)) continue;
    const i = floor(x) + nx * floor(y) + layer * floor(z), fx = x % 1, fy = y % 1, fz = z % 1;
    let value = 0, square = 0;
    for (let c = 0; c < 8; c++) {
      const w = (c & 1 ? fx : 1 - fx) * (c & 2 ? fy : 1 - fy) * (c & 4 ? fz : 1 - fz);
      value += w * u[i + (c & 1) + nx * (c >> 1 & 1) + layer * (c >> 2)];
      square += w * w;
    }
    if (value <= 0) continue;
    for (let c = 0; c < 8; c++) {
      const w = (c & 1 ? fx : 1 - fx) * (c & 2 ? fy : 1 - fy) * (c & 4 ? fz : 1 - fz);
      u[i + (c & 1) + nx * (c >> 1 & 1) + layer * (c >> 2)] -= value * w / square;
    }
  }
  return u;
}

// The field of a dressed figure, `reach` metres down from the neck and `side`
// beyond the shoulders, `deep` from `behind` the neck or as far as the body stands
// out. A ball of radius `closing` finds no way into it.
// With `whole` it goes on up to the temples.
export function createHairSurface(figure, { cell = .011, reach = .58, side = .15, behind = .36, deep = .64, closing: gap, whole = false, meshes } = {}) {
  const { skeleton } = figure, joints = surfaceJoints.filter(name => figure.bones[name]);
  const at = name => new Vector3().setFromMatrixPosition(bindOf(skeleton, figure.bones[name]));
  const neck = at('neck_01'), head = at('head'), shoulder = at('upperarm_l');
  const worn = [], straps = [], bags = [], total = joints.length + 1;
  const channels = new Map(joints.map((name, k) => [figure.bones[name], k])).set(null, -1);
  if (!channels.has(figure.bones.pelvis)) channels.set(figure.bones.pelvis, joints.indexOf('spine_01'));
  const channel = bone => {
    if (!channels.has(bone ??= null)) channels.set(bone, channel(bone.parent));
    return channels.get(bone);
  };
  let wraps = false, hood = false, pack = null, rim = head.y - .06;
  // Skin above the neck is handled by the head. Only worn fabric can
  // extend the shoulder field upwards.
  const raiseRim = ({ points }) => {
    for (let i = 0; i < points.length; i += 3) {
      const y = points[i + 1];
      if (y > rim && y < head.y + .08 && hypot(points[i] - neck.x, points[i + 2] - neck.z) < .2) rim = y;
    }
  };
  figure.root.updateMatrixWorld(true);
  for (const mesh of meshes ?? figure.lod[0]) {
    if (!mesh.isMesh || mesh.userData.hair) continue;
    // Hair falls over a scarf or a bag, on top of the clothes. The styles
    // are cut over the scarf and the straps, not over the bag.
    const { layer } = wornAs(mesh), wrap = layer >= WRAP;
    if (!wrap && !isDressed(mesh)) continue;
    // A bag is fitted again for every pose, whatever joints it is skinned to.
    if (layer === CARRIED) {
      bags.push(mesh);
      const sheet = liesUnderHair(mesh) && resting(figure, mesh, channel, whole);
      if (sheet) straps.push(sheet);
      continue;
    }
    const sheet = resting(figure, mesh, channel, whole);
    if (!sheet) continue;
    worn.push(sheet);
    if (wrap) wraps = true;
    if (!isSkin(mesh)) raiseRim(sheet);
    hood ||= !!mesh.userData.coatInsert && figure.recipe?.wardrobe?.some(item => (item.id ?? item) === 'hoodie');
  }
  // Up to the jaw, or over the hood, the collar or the scarf where they rise
  // higher. Skin that turns with the head is not part of the surface. The bowl
  // of a hood or a scarf fills up over its rim.
  const half = abs(shoulder.x) + side, bottom = neck.y - reach, dressed = worn.length > 1;
  const shoulderTop = min(head.y + .07, rim + (hood || wraps ? .06 : .025));
  // Fade out the artificial neck fill where the head takes over. Without
  // this overlap two vertices of the same lock can straddle the top plane,
  // leaving one of them with the full neck correction and one with none.
  const fade = !whole && (hood || dressed || wraps || bags.length) ? 4 * cell : 0;
  const top = whole ? head.y + .1 : shoulderTop + fade;
  // The field has to begin in free air. The fullest chest and a belly near term
  // stand out further than `deep`.
  let front = neck.z - behind + deep - .02;
  for (const { points } of worn) for (let i = 0; i < points.length; i += 3) {
    if (points[i + 2] > front && points[i + 1] > bottom && abs(points[i]) < half) front = points[i + 2];
  }
  const size = [ceil(2 * half / cell) + 1, ceil((top - bottom) / cell) + 1, ceil((front + .02 - neck.z + behind) / cell) + 1];
  const grid = { origin: new Vector3(-half, bottom, neck.z - behind), size, cell };
  const [nx, ny, nz] = size, layer = nx * ny;
  const closing = gap ?? (hood ? .036 : .018);
  const { x: ox, y: oy, z: oz } = grid.origin;
  // The straps of a bag move over the clothes. What the styles are cut for has
  // them where they lay then.
  let distance = bake(worn, grid, closing, neck, whole);
  const styled = straps.length ? bake([...worn, ...straps], grid, closing, neck, whole) : distance;
  // Which joints carry the surface near a point of the bind pose, on a grid
  // twice as coarse: the shares of the vertices around, the outer ones first,
  // carried on into the air.
  const wide = 2 * cell, [mx, my, mz] = size.map(n => ceil((n - 1) / 2) + 1), sheetSize = mx * my, nodes = sheetSize * mz;
  const carried = new Float32Array(total * nodes), shares = new Float64Array(total);
  function spreadCarriers() {
    carried.fill(0);
    for (const { points, carriers } of worn) for (let i = 0; i < points.length / 3; i++) {
      const x = (points[3 * i] - ox) / wide, y = (points[3 * i + 1] - oy) / wide, z = (points[3 * i + 2] - oz) / wide;
      if (!(x >= 0 && y >= 0 && z >= 0 && x < mx - 1 && y < my - 1 && z < mz - 1)) continue;
      const near = min(nx - 1, Math.round(2 * x)) + nx * min(ny - 1, Math.round(2 * y)) + layer * min(nz - 1, Math.round(2 * z));
      const outer = Math.exp(clamp(distance[near], -.06, 0) / .008);
      shares.fill(0);
      carriers(i, (k, share) => { if (k >= 0) shares[k] += share; });
      for (let c = 0; c < 8; c++) {
        const i0 = floor(x) + (c & 1), j0 = floor(y) + (c >> 1 & 1), k0 = floor(z) + (c >> 2);
        const w = outer * (1 - abs(x - i0)) * (1 - abs(y - j0)) * (1 - abs(z - k0)), at = i0 + mx * j0 + sheetSize * k0;
        for (let k = 0; k < total; k++) carried[total * at + k] += w * shares[k];
      }
    }
    const known = new Uint8Array(nodes);
    let edge = [];
    // The six nodes around each, or -1 at the sides.
    const around = new Int32Array(6 * nodes);
    for (let i = 0; i < nodes; i++) {
      const x = i % mx, y = floor(i / mx) % my, z = floor(i / sheetSize);
      around.set([x ? i - 1 : -1, x < mx - 1 ? i + 1 : -1, y ? i - mx : -1, y < my - 1 ? i + mx : -1, z ? i - sheetSize : -1, z < mz - 1 ? i + sheetSize : -1], 6 * i);
    }
    const mean = i => {
      let n = 0;
      shares.fill(0);
      for (let a = 6 * i; a < 6 * i + 6; a++) {
        const j = around[a];
        if (j < 0 || !known[j]) continue;
        n++;
        for (let k = 0; k < total; k++) shares[k] += carried[total * j + k];
      }
      for (let k = 0; k < total; k++) carried[total * i + k] = shares[k] / n;
    };
    for (let i = 0; i < nodes; i++) {
      let sum = 0;
      for (let k = 0; k < total; k++) sum += carried[total * i + k];
      if (sum < 1e-4) { for (let k = 0; k < total; k++) carried[total * i + k] = 0; continue; }
      for (let k = 0; k < total; k++) carried[total * i + k] /= sum;
      known[i] = 1;
      edge.push(i);
    }
    const order = [];
    while (edge.length) {
      const next = new Set();
      for (const i of edge) for (const j of around.subarray(6 * i, 6 * i + 6)) if (j >= 0 && !known[j]) next.add(j);
      edge = [...next];
      edge.forEach(mean);
      for (const i of edge) known[i] = 1;
      order.push(...edge);
    }
    for (let pass = 0; pass < 6; pass++) order.forEach(mean);
  }
  spreadCarriers();
  function carry(x, y, z) {
    x = clamp((x - ox) / wide, 0, mx - 1.001); y = clamp((y - oy) / wide, 0, my - 1.001); z = clamp((z - oz) / wide, 0, mz - 1.001);
    const i = floor(x), j = floor(y), k = floor(z);
    x -= i; y -= j; z -= k;
    const o = total * (i + mx * j + sheetSize * k), dy = total * mx, dz = total * sheetSize;
    const a = (1 - y) * (1 - z), b = y * (1 - z), c = (1 - y) * z, d = y * z, u = 1 - x;
    for (let e = 0; e < total; e++) {
      const p = o + e, q = p + total;
      shares[e] = u * (a * carried[p] + b * carried[p + dy] + c * carried[p + dz] + d * carried[p + dy + dz]) +
        x * (a * carried[q] + b * carried[q + dy] + c * carried[q + dz] + d * carried[q + dy + dz]);
    }
    return shares;
  }

  // Each joint from the bind pose to the world, now and at the step before,
  // and back.
  const frames = joints.map(name => ({ bone: figure.bones[name], inverse: skeleton.boneInverses[skeleton.bones.indexOf(figure.bones[name])],
    now: new Matrix4(), before: new Matrix4(), back: new Matrix4() }));
  frames.push({ now: new Matrix4(), before: new Matrix4(), back: new Matrix4() });
  function update() {
    for (const { bone, inverse, now, back } of frames) back.copy(bone ? now.multiplyMatrices(bone.matrixWorld, inverse) : pack ? pack(now) : now.copy(frames[0].now)).invert();
  }
  const store = () => { for (const f of frames) f.before.copy(f.now); };
  // A point of the world in the bind pose. Where the pack has slid over the
  // back, the pack comes first.
  function toRest(x, y, z, out) {
    let e = frames[total - 1].back.elements, u = e[0] * x + e[4] * y + e[8] * z + e[12], v = e[1] * x + e[5] * y + e[9] * z + e[13], w = e[2] * x + e[6] * y + e[10] * z + e[14];
    for (let round = pack ? 0 : 1; round < 3; round++) {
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
  // A bag as it hangs on the standing figure, taken back to the bind pose the
  // way the clothes below it go. The pack rides on its own from there.
  if (bags.length) {
    wraps = true;
    const { entry } = figure;
    figure.setPose?.(standing);
    figure.root.updateMatrixWorld(true);
    update();
    const p = new Vector3(), q = new Vector3(), at = [0, 0, 0], sheets = bags.map(mesh => {
      const points = new Float32Array(3 * mesh.geometry.attributes.position.count);
      for (let i = 0; i < points.length; i += 3) mesh.getVertexPosition(i / 3, p).applyMatrix4(mesh.matrixWorld).toArray(points, i);
      return { mesh, points, index: mesh.geometry.index?.array, solid: PACK.test(mesh.material.name) };
    });
    const canvas = sheets.find(({ mesh }) => mesh.material.name === 'Accessory_backpack_canvas');
    if (canvas) {
      const { points } = canvas, back = new Matrix4();
      p.set(0, 0, 0);
      for (let i = 0; i < points.length; i += 3) p.add(new Vector3().fromArray(points, i));
      toRest(...p.divideScalar(points.length / 3).toArray(), at);
      back.elements.fill(0);
      frames.forEach((frame, k) => { for (let e = 0; e < 16; e++) back.elements[e] += shares[k] * frame.back.elements[e]; });
      for (const sheet of sheets) if (sheet.solid) {
        for (let i = 0; i < sheet.points.length; i += 3) p.fromArray(sheet.points, i).applyMatrix4(back).toArray(sheet.points, i);
        // Where it slides over the back, the pack is what the hair meets.
        sheet.carriers = (i, add) => add(total - 1, 12);
      }
      pack = rider(canvas.mesh, points);
    }
    for (const sheet of sheets) if (!sheet.solid) {
      const { points } = sheet, world = points.slice(), held = new Float32Array(total * points.length / 3);
      for (let i = 0; i < points.length; i += 3) {
        toRest(points[i], points[i + 1], points[i + 2], at);
        points.set(at, i);
        // Towards its ends a strap goes with the pack.
        let away = Infinity;
        if (canvas) for (let k = 0; k < canvas.points.length; k += 24) {
          away = min(away, hypot(canvas.points[k] - at[0], canvas.points[k + 1] - at[1], canvas.points[k + 2] - at[2]));
        }
        const tied = 1 - ramp(away, .01, .16);
        // Those shares also take it back to the bind pose, so that it returns to
        // where it was in whatever pose the hair was put on.
        p.set(0, 0, 0);
        for (let k = 0; k < total; k++) {
          const share = held[total * i / 3 + k] = (1 - tied) * shares[k] + (k === total - 1 ? tied : 0);
          if (share) p.addScaledVector(q.set(world[i], world[i + 1], world[i + 2]).applyMatrix4(frames[k].back), share);
        }
        p.toArray(points, i);
      }
      sheet.carriers = (i, add) => { for (let k = 0; k < total; k++) add(k, held[total * i + k]); };
    }
    if (figure.setPose) {
      figure.setPose(entry ?? {});
      figure.root.updateMatrixWorld(true);
    }
    worn.push(...sheets);
    // The loop to carry a pack by is as good as filled for hair.
    distance = bake(worn, grid, pack ? .05 : closing, neck);
    spreadCarriers();
  }
  // The way out, smoother than the distance itself. Over the rim of a hood or
  // the handle of a bag it leads away from the body on both sides, so that a
  // lock goes over the top instead of half to either side.
  const field = new Float32Array(4 * distance.length), shifts = [1, nx, layer];
  let hill = distance, contact = distance;
  if (fade) {
    contact = distance.map((d, i) => {
      const y = oy + cell * (floor(i / nx) % ny);
      return d + ramp(y, shoulderTop, shoulderTop + fade) * max(0, .14 - d);
    });
  }
  if (whole && (hood || wraps)) {
    // The full trunk field is also used to fit jewellery.
    hill = distance.slice();
    for (let pass = 0; pass < 6; pass++) for (const step of shifts) {
      for (let i = step; i < hill.length - step; i++) hill[i] = .5 * hill[i] + .25 * (hill[i - step] + hill[i + step]);
    }
  } else if (!whole && (hood || dressed || wraps)) {
    hill = distance.slice();
    let next = new Float32Array(hill.length);
    // Broad folds need a longer blend than a raised collar.
    const passes = hood ? 8 : wraps ? 6 : 2;
    for (let pass = 0; pass < passes; pass++) for (let k = 0; k < 3; k++) {
      const step = shifts[k], width = size[k];
      for (let i = 0; i < hill.length; i++) {
        const x = floor(i / step) % width;
        const a = x > 0 ? hill[i - step] : hill[i];
        const b = x + 1 < width ? hill[i + step] : hill[i];
        next[i] = .25 * (a + b) + .5 * hill[i];
      }
      [hill, next] = [next, hill];
    }
  }
  for (let i = 0; i < distance.length; i++) {
    const xyz = [i % nx, floor(i / nx) % ny, floor(i / layer)];
    let length = 0;
    for (let k = 0; k < 3; k++) {
      let d = 0;
      for (const [step, w] of [[1, .4], [2, .3], [3, .3]]) {
        const up = min(size[k] - 1 - xyz[k], step), down = min(xyz[k], step);
        d += w * (hill[i + up * shifts[k]] - hill[i - down * shifts[k]]) / max(1, up + down);
      }
      field[4 * i + k] = d;
      length += d * d;
    }
    length = sqrt(length) || 1;
    for (let k = 0; k < 3; k++) field[4 * i + k] /= length;
    field[4 * i + 3] = contact[i];
  }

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
    x = clamp((x - ox) / cell, 0, nx - 1.001);
    // The overlap is for moving contact only. Bind clearance still ends at
    // the neck, where the hair leaves the scalp.
    y = min(((fade ? min(y, shoulderTop) : y) - oy) / cell, ny - 1.001);
    z = clamp((z - oz) / cell, 0, nz - 1.001);
    if (y < 0) return 1;
    const i = floor(x), j = floor(y), k = floor(z), o = i + nx * j + layer * k;
    x -= i; y -= j; z -= k;
    const line = p => (1 - x) * styled[p] + x * styled[p + 1];
    return (1 - z) * ((1 - y) * line(o) + y * line(o + nx)) + z * ((1 - y) * line(o + layer) + y * line(o + layer + nx));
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

  let texture, carriers;
  const volume = (data, [x, y, z], name) => Object.assign(new Data3DTexture(data, x, y, z), {
    format: RGBAFormat, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, needsUpdate: true,
    wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, wrapR: ClampToEdgeWrapping, name,
  });
  return {
    get rounds() { return pack ? 3 : 2; },
    grid, wide: { size: [mx, my, mz], cell: wide }, neck, frames, joints, wraps, dressed, hood, sample, clearance, carry, update, store, toRest, turn, moved,
    // The field for the graphics card: the way out and the distance in metres.
    get texture() {
      if (texture) return texture;
      const data = new Uint16Array(field.length);
      for (let i = 0; i < field.length; i++) data[i] = DataUtils.toHalfFloat(clamp(field[i], -1, 1));
      return texture = volume(data, size, 'hair_surface');
    },
    // The shares of its carriers, four to a texture.
    get carriers() {
      return carriers ??= [0, 4].map(from => {
        const data = new Uint16Array(4 * nodes);
        for (let i = 0; i < nodes; i++) for (let k = 0; k < 4; k++) data[4 * i + k] = DataUtils.toHalfFloat(from + k < total ? carried[total * i + from + k] : 0);
        return volume(data, [mx, my, mz], 'hair_carriers_' + from);
      });
    },
    dispose() {
      for (const map of [texture, ...carriers ?? []]) map?.dispose();
      texture = carriers = undefined;
    },
  };
}
