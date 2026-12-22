// Contact queries on the posed LOD0 triangles. Cache topology only, so a
// new pose, identity or trouser fit cannot leave stale world coordinates.
import { Matrix4, Mesh, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';

const cache = new WeakMap(), morphed = new Vector3(), blend = new Matrix4();
const lapBone = /^(pelvis|thigh(_half)?_[lr])$/, digitBone = /^(thumb|index|middle|ring|pinky)_0[123]_[lr]$/;
const armBone = /^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;

// Skin a fixed list of vertices to world space through the bones they use.
function skinner(mesh, ids) {
  const { skeleton, geometry } = mesh, { position, skinIndex, skinWeight } = geometry.attributes, n = ids.length;
  const used = [], joints = new Uint16Array(4 * n), weights = new Float32Array(4 * n), points = new Float32Array(3 * n);
  const slot = new Map();
  ids.forEach((id, i) => {
    for (let j = 0; j < 4; j++) {
      const w = weights[4 * i + j] = skinWeight.getComponent(id, j), bone = skinIndex.getComponent(id, j);
      if (!w) continue;
      if (!slot.has(bone)) slot.set(bone, 12 * (used.push(bone) - 1));
      joints[4 * i + j] = slot.get(bone);
    }
  });
  const m = new Float64Array(12 * used.length);
  return { ids, points, pose() {
    used.forEach((bone, k) => {
      const { elements: e } = blend.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone]).multiply(mesh.bindMatrix);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[12 * k + 3 * c + r] = e[4 * c + r];
    });
    const rest = position.array, morphs = mesh.morphTargetInfluences?.some(Boolean);
    for (let i = 0; i < n; i++) {
      const o = 3 * ids[i];
      let x = rest[o], y = rest[o + 1], z = rest[o + 2], a = 0, b = 0, c = 0;
      if (morphs) ({ x, y, z } = Mesh.prototype.getVertexPosition.call(mesh, ids[i], morphed));
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const w = weights[j], k = joints[j];
        if (!w) continue;
        a += w * (m[k] * x + m[k + 3] * y + m[k + 6] * z + m[k + 9]);
        b += w * (m[k + 1] * x + m[k + 4] * y + m[k + 7] * z + m[k + 10]);
        c += w * (m[k + 2] * x + m[k + 5] * y + m[k + 8] * z + m[k + 11]);
      }
      points[3 * i] = a; points[3 * i + 1] = b; points[3 * i + 2] = c;
    }
    return points;
  } };
}

// Sort the visible faces once: the clothed trunk and legs with the lap among
// them, each segment of the hands, and what the wearer sits on.
function regions(skeleton) {
  if (cache.has(skeleton)) return cache.get(skeleton);
  const { bones } = skeleton, result = { body: [], seat: [], patches: new Map(), sleeves: { l: [], r: [] } };
  const label = bones.map(({ name }) => lapBone.test(name) ? 'lap' : /^hand_[lr]$/.test(name) ? name.at(-1)
    : digitBone.test(name) ? name : null);
  const arm = bones.map(b => armBone.test(b.name));
  const fore = bones.map(b => /^(upperarm_half|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name) ? b.name.at(-1) : null);
  let skin, every, skirt = false;
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    const name = mesh.material.name, tails = mesh.userData.contact === false;
    if (mesh.skeleton !== skeleton || (tails && !name?.startsWith('Garment_'))) continue;
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
    const major = id => {
      let most = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(id, k) > skinWeight.getComponent(id, most)) most = k;
      return label[skinIndex.getComponent(id, most)];
    };
    const share = (id, on) => {
      let sum = 0;
      for (let k = 0; k < 4; k++) if (on(skinIndex.getComponent(id, k))) sum += skinWeight.getComponent(id, k);
      return sum;
    };
    const corners = index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i);
    const kind = new Map(), map = new Map(), faces = [], own = new Map(), sleeves = { l: [], r: [] };
    for (const id of new Set(corners)) {
      const part = major(id);
      kind.set(id, part);
      if (share(id, b => arm[b]) < .2) map.set(id, map.size);
      else for (const s of ['l', 'r']) if (share(id, b => fore[b] === s) > .85) sleeves[s].push(id);
      if (!part || part === 'lap' || tails) continue;
      if (!own.has(part)) own.set(part, []);
      own.get(part).push(id);
    }
    for (let i = 0; i < corners.length; i += 3) {
      const face = [corners[i], corners[i + 1], corners[i + 2]];
      if (!face.every(id => map.has(id))) continue;
      faces.push(...face.map(id => map.get(id)));
    }
    if (faces.length) result.body.push({ ...skinner(mesh, [...map.keys()]), faces: Uint32Array.from(faces) });
    for (const s of ['l', 'r']) if (sleeves[s].length) result.sleeves[s].push({ ...skinner(mesh, sleeves[s]), cloth: name?.startsWith('Garment_') });
    for (const [key, ids] of own) {
      if (!result.patches.has(key)) result.patches.set(key, []);
      result.patches.get(key).push(skinner(mesh, ids));
    }
    // Loose cloth hangs past the edge of a seat, so the legs inside bear
    // the weight. Trousers follow them all the way round.
    if (tails) continue;
    const seated = () => [...kind.keys()].filter(id => kind.get(id) === 'lap');
    if (mesh.userData.hangs) skirt = true;
    else if (name?.startsWith('Garment_')) result.seat.push(skinner(mesh, seated()));
    else if ([...kind.values()].includes('lap') || !skin) {
      skin = () => skinner(mesh, seated());
      every = () => skinner(mesh, Array.from({ length: position.count }, (_, id) => id).filter(id => major(id) === 'lap'));
    }
  }
  if (skin) result.seat.push(skirt ? every() : skin());
  cache.set(skeleton, result);
  return result;
}

export function seatBottom(skeleton, seat, forward, length) {
  let low = Infinity;
  const at = seat.dot(forward);
  for (const part of regions(skeleton).seat) {
    const p = part.pose();
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] < low && Math.abs(p[i] * forward.x + p[i + 1] * forward.y + p[i + 2] * forward.z - at) <= length * .24) low = p[i + 1];
    }
  }
  return low;
}

// Triangles in a sparse grid, for short rays. Counts and cells in metres.
// Every face also fills the cells just beside it, which short steps may pass.
const cell = .03, stride = .012, far = .5, sheet = .015;
function triangleGrid(faces) {
  const cells = new Map(), empty = new Map(), key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512;
  const at = v => Math.floor(v / cell);
  faces.forEach((f, t) => {
    const lo = [0, 1, 2].map(a => at(Math.min(f[a], f[a + 3], f[a + 6]) - .5 * stride)), hi = [0, 1, 2].map(a => at(Math.max(f[a], f[a + 3], f[a + 6]) + .5 * stride));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      const k = key(x, y, z), list = cells.get(k);
      if (list) list.push(t);
      else cells.set(k, [t]);
    }
  });
  // How far the point lies under the outermost sheet of cloth along a ray. A
  // face that turns away is a way out. The next sheet belongs to the same
  // clothes while it follows closely, past that comes another limb.
  const ray = (o, d) => {
    const hits = [], seen = new Set();
    let last;
    for (let s = 0; s <= far; s += stride) {
      const k = key(at(o.x + s * d.x), at(o.y + s * d.y), at(o.z + s * d.z));
      if (k === last) continue;
      last = k;
      for (const t of cells.get(k) ?? []) {
        if (seen.has(t)) continue;
        seen.add(t);
        const f = faces[t], ax = f[3] - f[0], ay = f[4] - f[1], az = f[5] - f[2], bx = f[6] - f[0], by = f[7] - f[1], bz = f[8] - f[2];
        const px = d.y * bz - d.z * by, py = d.z * bx - d.x * bz, pz = d.x * by - d.y * bx, det = ax * px + ay * py + az * pz;
        if (Math.abs(det) < 1e-12) continue;
        const x = o.x - f[0], y = o.y - f[1], z = o.z - f[2], u = (x * px + y * py + z * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = y * az - z * ay, qy = z * ax - x * az, qz = x * ay - y * ax, v = (d.x * qx + d.y * qy + d.z * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const s = (bx * qx + by * qy + bz * qz) / det;
        if (s > 0 && s < far) hits.push([s, det < 0]);
      }
    }
    hits.sort((a, b) => a[0] - b[0]);
    let depth = 0;
    for (let i = 0; i < hits.length; i++) {
      const [s, out] = hits[i];
      if (out) depth = s;
      else if (s - depth > sheet || !hits[i + 1]?.[1] || hits[i + 1][0] - s > sheet) break;
    }
    return depth;
  };
  // A cell without a face lies on one side of the cloth as a whole.
  return { ray, open(p, clear) {
    const k = key(at(p.x), at(p.y), at(p.z));
    if (cells.has(k)) return false;
    if (!empty.has(k)) empty.set(k, clear(p));
    return empty.get(k);
  } };
}

// The clothed trunk and legs as they are posed now.
export function clothedBody(skeleton) {
  const { body } = regions(skeleton);
  for (const part of body) part.pose();
  return {
    // Orthographically project the nearby triangles into a grid in the
    // thigh plane. Each fingertip query needs only a 2D barycentric lookup.
    // Whatever faces up from the thigh counts, up to where the trunk begins.
    thigh(center, normal, length) {
      const grid = new Map(), pitch = .014 * length, wide = (.285 * length) ** 2;
      const x = new Vector3(0, 0, 1).cross(normal);
      if (x.lengthSq() < .01) x.set(1, 0, 0).projectOnPlane(normal);
      x.normalize();
      const y = x.clone().cross(normal), p = new Vector3();
      const cell = u => Math.floor(u / pitch);
      const cx = center.dot(x), cy = center.dot(y), cz = center.dot(normal);
      for (const { points, faces } of body) {
        const near = new Map();
        const project = i => {
          if (near.has(i)) return near.get(i);
          p.fromArray(points, 3 * i);
          const h = p.dot(normal) - cz;
          const q = h < 0 || h > .17 * length || p.distanceToSquared(center) > wide ? null : { u: p.dot(x) - cx, v: p.dot(y) - cy, h };
          near.set(i, q);
          return q;
        };
        for (let t = 0; t < faces.length; t += 3) {
          const a = project(faces[t]), b = a && project(faces[t + 1]), c = b && project(faces[t + 2]);
          if (!c) continue;
          const du = b.u - a.u, dv = b.v - a.v, eu = c.u - a.u, ev = c.v - a.v;
          const det = du * ev - dv * eu;
          if (det > -1e-14) continue;
          const tri = { a, du: du / det, dv: dv / det, eu: eu / det, ev: ev / det, dh: b.h - a.h, eh: c.h - a.h };
          const lastU = cell(Math.max(a.u, b.u, c.u)), lastV = cell(Math.max(a.v, b.v, c.v));
          for (let i = cell(Math.min(a.u, b.u, c.u)); i <= lastU; i++) {
            for (let j = cell(Math.min(a.v, b.v, c.v)); j <= lastV; j++) {
              const key = i + 64 * j;
              if (!grid.has(key)) grid.set(key, []);
              grid.get(key).push(tri);
            }
          }
        }
      }
      return point => {
        const u = point.dot(x) - cx, v = point.dot(y) - cy;
        const faces = grid.get(cell(u) + 64 * cell(v));
        if (!faces) return Infinity;
        let height = -Infinity;
        for (const { a, du, dv, eu, ev, dh, eh } of faces) {
          const s = u - a.u, t = v - a.v;
          const b = s * ev - t * eu, c = t * du - s * dv;
          if (b >= 0 && c >= 0 && b + c <= 1) height = Math.max(height, a.h + b * dh + c * eh);
        }
        return point.dot(normal) - cz - height;
      };
    },
    // How deep a point near the box lies inside, by the shortest way out of
    // the ones given, and along another one.
    inside(box, ways, other) {
      const { min, max } = box, near = [];
      for (const { points: p, faces } of body) for (let t = 0; t < faces.length; t += 3) {
        const a = 3 * faces[t], b = 3 * faces[t + 1], c = 3 * faces[t + 2];
        if (Math.min(p[a], p[b], p[c]) > max.x || Math.max(p[a], p[b], p[c]) < min.x
          || Math.min(p[a + 1], p[b + 1], p[c + 1]) > max.y || Math.max(p[a + 1], p[b + 1], p[c + 1]) < min.y
          || Math.min(p[a + 2], p[b + 2], p[c + 2]) > max.z || Math.max(p[a + 2], p[b + 2], p[c + 2]) < min.z) continue;
        near.push([p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]]);
      }
      const { ray, open } = triangleGrid(near), clear = p => ways.some(way => !ray(p, way));
      const inside = Object.assign(point => {
        let least = far;
        if (open(point, clear)) return 0;
        for (const way of ways) {
          const depth = ray(point, way);
          if (depth < least) [least, inside.way] = [depth, way];
          if (!least) break;
        }
        return least;
      }, { way: ways[0], along: point => ray(point, other) });
      return inside;
    },
  };
}

// The points of the lower arm and the hand that stand out furthest, sleeves
// included, as they are posed now: ring by ring to each side, and within each
// sector for the hollows of a fold. The choice holds while the arm turns.
const around = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)]), ring = .008, sectors = 20;
export function armOutline(skeleton, side) {
  const at = name => new Vector3().setFromMatrixPosition(skeleton.getBoneByName(name + '_' + side).matrixWorld);
  const [shoulder, elbow, wrist, finger] = ['upperarm', 'lowerarm', 'hand', 'middle_01'].map(at);
  const links = [[elbow, shoulder.sub(elbow).negate()], [elbow, wrist.clone().sub(elbow)], [wrist, finger.sub(wrist)]].map(([from, y]) => {
    const x = new Vector3(0, 0, 1).cross(y).normalize();
    return { from, y: y.normalize(), x, z: x.clone().cross(y), rings: new Map() };
  });
  const parts = regions(skeleton).sleeves[side], p = new Vector3(), q = new Vector3(), fore = links[1].y;
  for (const part of parts) {
    const points = part.pose();
    for (let i = 0; i < points.length; i += 3) {
      p.fromArray(points, i);
      const { from, x, y, z, rings } = links[q.copy(p).sub(wrist).dot(fore) > 0 ? 2 : q.copy(p).sub(elbow).dot(fore) > 0 ? 1 : 0];
      const row = Math.floor(q.copy(p).sub(from).dot(y) / ring), a = q.dot(x), b = q.dot(z);
      let best = rings.get(row);
      if (!best) rings.set(row, best = Array.from({ length: 8 + sectors }, () => ({ out: -Infinity, part: null, i: 0 })));
      const sector = 8 + Math.floor((Math.atan2(b, a) / (2 * Math.PI) + .5) * sectors * .9999);
      for (let k = 0; k < 9; k++) {
        const n = k < 8 ? k : sector, out = k < 8 ? a * around[k][0] + b * around[k][1] : Math.hypot(a, b);
        if (out > best[n].out) { best[n].out = out; best[n].part = part; best[n].i = i; }
      }
    }
  }
  const marks = [];
  for (const [k, { rings }] of links.entries()) for (const best of rings.values()) for (const [n, { part, i }] of best.entries()) {
    if (part && !best.some((other, m) => m < n && other.part === part && other.i === i)) marks.push({ part, i, hand: k === 2 && !part.cloth, p: new Vector3() });
  }
  let fresh = true;
  return {
    marks() {
      if (!fresh) for (const part of parts) part.pose();
      fresh = false;
      for (const { part, i, p } of marks) p.fromArray(part.points, i);
      return marks;
    },
    // Follow what the outline missed: the points deeper than this as the arm
    // lies now. Returns whether there were any.
    search(inside, depth) {
      const before = marks.length;
      for (const part of parts) for (let i = 0; i < part.points.length; i += 3) {
        p.fromArray(part.points, i);
        const hand = !part.cloth && q.copy(p).sub(wrist).dot(fore) > 0;
        if (!hand && inside(p) > depth) marks.push({ part, i, hand, p: p.clone() });
      }
      return marks.length > before;
    },
  };
}

export function patchGap(skeleton, key, surface) {
  const p = new Vector3();
  let gap = Infinity;
  for (const part of regions(skeleton).patches.get(key) ?? []) {
    const points = part.pose();
    for (let i = 0; i < points.length; i += 3) gap = Math.min(gap, surface(p.fromArray(points, i)));
  }
  return gap;
}
