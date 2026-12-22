// Contact queries on the posed LOD0 triangles. Cache topology only, so a
// new pose, identity or trouser fit cannot leave stale world coordinates.
import { Box3, Matrix4, Mesh, Vector3 } from 'three';
import { wornLevels } from './cloth.mjs';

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
  const m = new Float64Array(12 * used.length), rest = new Float64Array(3 * n);
  // Cloth moves between calls. A shape made of morphs only changes with them.
  let shape = null;
  const read = () => {
    const now = mesh.morphTargetInfluences ?? [], morphs = now.some(Boolean);
    if (morphs && shape?.every((v, i) => v === now[i])) return;
    shape = morphs ? [...now] : null;
    for (let i = 0; i < n; i++) {
      if (morphs) Mesh.prototype.getVertexPosition.call(mesh, ids[i], morphed).toArray(rest, 3 * i);
      else for (let a = 0, o = 3 * ids[i]; a < 3; a++) rest[3 * i + a] = position.array[o + a];
    }
  };
  return { ids, points, pose() {
    used.forEach((bone, k) => {
      const { elements: e } = blend.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone]).multiply(mesh.bindMatrix);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[12 * k + 3 * c + r] = e[4 * c + r];
    });
    read();
    for (let i = 0; i < n; i++) {
      const x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
      let a = 0, b = 0, c = 0;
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
function regions(skeleton, level = 0) {
  if (!cache.has(skeleton)) cache.set(skeleton, []);
  if (cache.get(skeleton)[level]) return cache.get(skeleton)[level];
  const { bones } = skeleton, result = { body: [], seat: [], patches: new Map(), sleeves: { l: [], r: [] } };
  const label = bones.map(({ name }) => lapBone.test(name) ? 'lap' : /^hand_[lr]$/.test(name) ? name.at(-1)
    : digitBone.test(name) ? name : null);
  const arm = bones.map(b => armBone.test(b.name));
  const fore = bones.map(b => /^(upperarm_half|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name) ? b.name.at(-1) : null);
  let skin, every, skirt = false;
  for (const mesh of wornLevels.get(skeleton)?.lod[level] ?? []) {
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
  cache.get(skeleton)[level] = result;
  return result;
}

// The lowest place of a sitter over the seat. The seat falls away round its
// rim, so cloth that slides past it lets the sitter down smoothly.
export function seatBottom(skeleton, seat, forward, length) {
  let low = Infinity;
  const at = seat.dot(forward);
  for (const part of regions(skeleton).seat) {
    const p = part.pose();
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] >= low) continue;
      const past = Math.abs(p[i] * forward.x + p[i + 1] * forward.y + p[i + 2] * forward.z - at) / length - .2;
      low = Math.min(low, p[i + 1] + (past > 0 ? 11 * length * past * past : 0));
    }
  }
  return low;
}

// The faces between the shoulders and the knees in a grid of cells, for short
// rays. Every face also fills the cells just beside it, which steps may pass.
const cell = .03, stride = .012, far = .5, sheet = .015;
function faceGrid(body, { min, max }) {
  const [wide, high, long] = [max.x - min.x, max.y - min.y, max.z - min.z].map(v => Math.ceil(v / cell));
  const list = [], margin = .5 * stride;
  let size = 0;
  for (const { faces } of body) size += faces.length;
  const xyz = new Float64Array(3 * size), spans = new Uint8Array(2 * size), start = new Uint32Array(wide * high * long + 1);
  let n = 0;
  for (const { points: p, faces } of body) for (let t = 0; t < faces.length; t += 3) {
    let outside = false;
    for (let a = 0; a < 3; a++) {
      const lo = a ? a === 1 ? min.y : min.z : min.x, last = (a ? a === 1 ? high : long : wide) - 1;
      const u = p[3 * faces[t] + a], v = p[3 * faces[t + 1] + a], w = p[3 * faces[t + 2] + a];
      const from = Math.floor((Math.min(u, v, w) - margin - lo) / cell), to = Math.floor((Math.max(u, v, w) + margin - lo) / cell);
      if (to < 0 || from > last) { outside = true; break; }
      spans[6 * n + a] = Math.max(0, from);
      spans[6 * n + a + 3] = Math.min(last, to);
      xyz[9 * n + a] = u; xyz[9 * n + a + 3] = v; xyz[9 * n + a + 6] = w;
    }
    if (!outside) n++;
  }
  const each = visit => {
    for (let t = 0; t < n; t++) {
      const s = 6 * t;
      for (let x = spans[s]; x <= spans[s + 3]; x++) for (let y = spans[s + 1]; y <= spans[s + 4]; y++) {
        for (let z = spans[s + 2]; z <= spans[s + 5]; z++) visit((x * high + y) * long + z, t);
      }
    }
  };
  each(k => start[k]++);
  for (let k = 1; k < start.length; k++) start[k] += start[k - 1];
  const tris = new Uint32Array(start.at(-1)), open = new Uint8Array(start.length), seen = new Uint32Array(n);
  each((k, t) => { tris[--start[k]] = t; });
  const at = (px, py, pz) => {
    const x = Math.floor((px - min.x) / cell), y = Math.floor((py - min.y) / cell), z = Math.floor((pz - min.z) / cell);
    return x < 0 || y < 0 || z < 0 || x >= wide || y >= high || z >= long ? -1 : (x * high + y) * long + z;
  };
  // How far the point lies under the outermost sheet of cloth along a ray. A
  // face that turns away is a way out. The next sheet belongs to the same
  // clothes while it follows closely, past that comes another limb.
  let turn = 0;
  const ray = (o, d) => {
    list.length = 0;
    turn++;
    let last = -1;
    for (let s = 0; s <= far; s += stride) {
      const k = at(o.x + s * d.x, o.y + s * d.y, o.z + s * d.z);
      if (k < 0) break;
      if (k === last) continue;
      last = k;
      for (let i = start[k]; i < start[k + 1]; i++) {
        const t = tris[i];
        if (seen[t] === turn) continue;
        seen[t] = turn;
        const f = 9 * t, fx = xyz[f], fy = xyz[f + 1], fz = xyz[f + 2];
        const ax = xyz[f + 3] - fx, ay = xyz[f + 4] - fy, az = xyz[f + 5] - fz, bx = xyz[f + 6] - fx, by = xyz[f + 7] - fy, bz = xyz[f + 8] - fz;
        const px = d.y * bz - d.z * by, py = d.z * bx - d.x * bz, pz = d.x * by - d.y * bx, det = ax * px + ay * py + az * pz;
        if (Math.abs(det) < 1e-12) continue;
        const x = o.x - fx, y = o.y - fy, z = o.z - fz, u = (x * px + y * py + z * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = y * az - z * ay, qy = z * ax - x * az, qz = x * ay - y * ax, v = (d.x * qx + d.y * qy + d.z * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const h = (bx * qx + by * qy + bz * qz) / det;
        if (h > 0 && h < far) list.push([h, det < 0]);
      }
    }
    if (list.length > 1) list.sort((a, b) => a[0] - b[0]);
    let depth = 0;
    for (let i = 0; i < list.length; i++) {
      const [s, out] = list[i];
      if (out) depth = s;
      else if (s - depth > sheet || !list[i + 1]?.[1] || list[i + 1][0] - s > sheet) break;
    }
    return depth;
  };
  // A cell without a face lies on one side of the cloth as a whole.
  return { ray, clear(p, ways) {
    const k = at(p.x, p.y, p.z);
    if (k < 0) return true;
    if (start[k] < start[k + 1]) return false;
    if (!open[k]) open[k] = ways.some(way => !ray(p, way)) ? 1 : 2;
    return open[k] === 1;
  } };
}

// The clothed trunk and legs at one level of detail as they are posed now.
export function clothedBody(skeleton, level) {
  const { body } = regions(skeleton, level);
  for (const part of body) part.pose();
  let grid;
  return {
    // Orthographically project the nearby triangles into a grid in the
    // thigh plane. Each fingertip query needs only a 2D barycentric lookup.
    // Whatever faces up from the thigh counts, up to where the trunk begins.
    thigh(center, normal, length) {
      const grid = new Map(), pitch = .014 * length, wide = (.285 * length) ** 2, reach = .34 * length;
      const x = new Vector3(0, 0, 1).cross(normal);
      if (x.lengthSq() < .01) x.set(1, 0, 0).projectOnPlane(normal);
      x.normalize();
      const y = x.clone().cross(normal), p = new Vector3();
      const cell = u => Math.floor(u / pitch);
      const cx = center.dot(x), cy = center.dot(y), cz = center.dot(normal);
      for (const { points, faces } of body) {
        const near = new Array(points.length / 3);
        const project = i => {
          if (near[i] !== undefined) return near[i];
          if (Math.abs(points[3 * i + 1] - center.y) > reach) return near[i] = null;
          p.fromArray(points, 3 * i);
          const h = p.dot(normal) - cz;
          const q = h < 0 || h > .17 * length || p.distanceToSquared(center) > wide ? null : { u: p.dot(x) - cx, v: p.dot(y) - cy, h };
          return near[i] = q;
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
    // How deep a point lies inside, by the shortest way out of the ones given,
    // and along another one.
    inside(ways, other) {
      if (!grid) {
        const box = new Box3(), p = new Vector3();
        for (const bone of ['upperarm', 'thigh', 'calf']) for (const s of ['l', 'r']) box.expandByPoint(p.setFromMatrixPosition(skeleton.getBoneByName(bone + '_' + s).matrixWorld));
        grid = faceGrid(body, box.expandByScalar(.25));
      }
      const { ray, clear } = grid;
      const inside = Object.assign(point => {
        let least = far;
        if (clear(point, ways)) return 0;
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
  const marks = [], chosen = new Map(parts.map(part => [part, new Set()]));
  const add = (part, i, hand) => {
    if (chosen.get(part).has(i)) return;
    chosen.get(part).add(i);
    marks.push({ part, i, hand, p: new Vector3().fromArray(part.points, i) });
  };
  for (const [k, { rings }] of links.entries()) for (const best of rings.values()) for (const { part, i } of best) {
    if (part) add(part, i, k === 2 && !part.cloth);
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
        if (chosen.get(part).has(i)) continue;
        p.fromArray(part.points, i);
        const hand = !part.cloth && q.copy(p).sub(wrist).dot(fore) > 0;
        if (!hand && inside(p) > depth) add(part, i, hand);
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
