// Contact queries on the posed LOD0 triangles. Cache topology only, so a
// new pose, identity or trouser fit cannot leave stale world coordinates.
import { Box3, Matrix4, Mesh, Vector3 } from 'three';
import { wornLevels } from './cloth.mjs';

const cache = new WeakMap(), morphed = new Vector3(), blend = new Matrix4();
const lapBone = /^(pelvis|thigh(_half)?_[lr])$/, digitBone = /^(thumb|index|middle|ring|pinky)_0([123]|2_half|1_pad)_[lr]$/;
const armBone = /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;

// Skin a fixed list of vertices to world space through the bones they use.
function skinner(mesh, ids) {
  const { skeleton, geometry } = mesh, n = ids.length;
  const { position, skinIndex, skinWeight } = wornLevels.get(skeleton)?.quietly(() => ({ ...geometry.attributes })) ?? geometry.attributes;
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
  return { ids, points, some: list => skinner(mesh, list.map(k => ids[k])), pose() {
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
  const worn = wornLevels.get(skeleton);
  return cache.get(skeleton)[level] = worn ? worn.quietly(() => sort(skeleton, worn.lod[level], worn.cut)) : sort(skeleton, []);
}

function sort(skeleton, meshes, cut) {
  const { bones } = skeleton, result = { body: [], seat: [], patches: new Map(), edges: new Map(), sleeves: { l: [], r: [] }, hands: { l: [], r: [] } };
  const label = bones.map(({ name }) => lapBone.test(name) ? 'lap' : /^hand_[lr]$/.test(name) ? name.at(-1)
    : digitBone.test(name) ? name.replace(/_(half|pad)_/, '_') : null);
  const arm = bones.map(b => armBone.test(b.name));
  const fore = bones.map(b => /^(lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name) ? b.name.at(-1) : null);
  let skin, every, skirt = false;
  for (const mesh of meshes) {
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
    const kind = new Map(), pieces = [false, true].map(gives => ({ gives, map: new Map(), faces: [] })), own = new Map(), sleeves = { l: [], r: [] };
    const { yields = [] } = mesh.userData, pieceOf = id => pieces[+yields.some(([from, to]) => id >= from && id < to)];
    for (const id of new Set(corners)) {
      const part = major(id);
      kind.set(id, part);
      if (share(id, b => arm[b]) < .2) pieceOf(id).map.set(id, pieceOf(id).map.size);
      else for (const s of ['l', 'r']) if (share(id, b => fore[b] === s) > .85) sleeves[s].push(id);
      if (!part || part === 'lap' || tails) continue;
      if (!own.has(part)) own.set(part, []);
      own.get(part).push(id);
    }
    for (let i = 0; i < corners.length; i += 3) {
      const face = [corners[i], corners[i + 1], corners[i + 2]], { map, faces } = pieceOf(face[0]);
      if (!face.every(id => map.has(id))) continue;
      faces.push(...face.map(id => map.get(id)));
    }
    for (const { gives, map, faces } of pieces) if (faces.length) {
      const array = cut?.get(mesh) ?? position.array, pattern = Float32Array.from([...map.keys()].flatMap(id => [array[3 * id], array[3 * id + 1], array[3 * id + 2]]));
      result.body.push({ ...skinner(mesh, [...map.keys()]), faces: Uint32Array.from(faces), pattern, gives });
    }
    for (const s of ['l', 'r']) if (sleeves[s].length) {
      const map = new Map(sleeves[s].map((id, i) => [id, i])), faces = [];
      for (let i = 0; i < corners.length; i += 3) if ([0, 1, 2].every(k => map.has(corners[i + k]))) for (let k = 0; k < 3; k++) faces.push(map.get(corners[i + k]));
      result.hands[s].push({ ...skinner(mesh, sleeves[s]), faces: Uint32Array.from(faces) });
    }
    for (const s of ['l', 'r']) if (sleeves[s].length) result.sleeves[s].push({ ...skinner(mesh, sleeves[s]), cloth: name?.startsWith('Garment_') });
    for (const [key, ids] of own) {
      if (!result.patches.has(key)) result.patches.set(key, []);
      result.patches.get(key).push(skinner(mesh, ids));
      // Its edges too, on to the next segment. Those of a coarse hand are long
      // enough to cut through the edge of a fold.
      const mine = new Set(ids), ends = [];
      for (let i = 0; i < corners.length; i++) {
        const a = corners[i], b = corners[i % 3 === 2 ? i - 2 : i + 1];
        if (mine.has(a) && kind.get(b) && kind.get(b) !== 'lap') ends.push(a, b);
      }
      if (!result.edges.has(key)) result.edges.set(key, []);
      result.edges.get(key).push(skinner(mesh, ends));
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

// Spots all over the clothes, close enough together to stand for them in a
// relief: one on a small triangle, more on a large one, and one of several that
// lie side by side in the pattern.
const pitch = .005, wide = 2 * Math.ceil(.52 / pitch), outside = -1e3, far = .3, apart = .005;
function spotsOf(body) {
  const taken = new Set(), a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), cell = v => Math.floor(v / apart) & 1023;
  return body.map(({ points, faces, pattern, gives }) => {
    const corners = [], shares = [];
    for (let t = 0; t < faces.length; t += 3) {
      const ids = [3 * faces[t], 3 * faces[t + 1], 3 * faces[t + 2]];
      [a, b, c].forEach((p, k) => p.fromArray(pattern, ids[k]));
      const cuts = Math.min(8, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (2 * apart)));
      n.subVectors(b, a).cross(c.clone().sub(a));
      const facing = [n.x, n.y, n.z].reduce((most, v, k, all) => Math.abs(v) > Math.abs(all[most]) ? k : most, 0), side = 2 * facing + (n.getComponent(facing) > 0);
      for (let i = 0; i < cuts; i++) for (let j = 0; j < 2 * (cuts - i) - 1; j++) {
        // The middle of each of the triangles it divides into.
        const down = j % 2, u = (i + (1 + down) / 3) / cuts, v = ((j - down) / 2 + (1 + down) / 3) / cuts, w = 1 - u - v;
        const x = u * a.x + v * b.x + w * c.x, y = u * a.y + v * b.y + w * c.y, z = u * a.z + v * b.z + w * c.z;
        const key = ((cell(x) * 1024 + cell(y)) * 1024 + cell(z)) * 6 + side;
        if (taken.has(key)) continue;
        taken.add(key);
        corners.push(...ids);
        shares.push(u, v, w);
      }
    }
    return { points, gives, corners: Uint32Array.from(corners), shares: Float64Array.from(shares), at: new Float64Array(2 * corners.length) };
  });
}
// Where they are now, and which way the cloth faces there.
function placeSpots(spots) {
  for (const { points: p, corners, shares, at } of spots) for (let k = 0, o = 0; k < corners.length; k += 3, o += 6) {
    const i = corners[k], j = corners[k + 1], l = corners[k + 2], u = shares[k], v = shares[k + 1], w = shares[k + 2];
    const x = p[i], y = p[i + 1], z = p[i + 2], ax = p[j] - x, ay = p[j + 1] - y, az = p[j + 2] - z, bx = p[l] - x, by = p[l + 1] - y, bz = p[l + 2] - z;
    at[o] = x + v * ax + w * bx; at[o + 1] = y + v * ay + w * by; at[o + 2] = z + v * az + w * bz;
    at[o + 3] = ay * bz - az * by; at[o + 4] = az * bx - ax * bz; at[o + 5] = ax * by - ay * bx;
  }
}

// The clothes as a relief: how far they reach along one way out, by the place
// across it. A cell takes the most of those beside it, so the edge of a relief
// lies a little outside the cloth, where another way out is the shorter one.
function reliefOf(spots, middle, [way, u, v], beside) {
  const field = beside.fill(outside), half = wide / 2, w = way.dot(middle), a0 = u.dot(middle) / pitch - half, b0 = v.dot(middle) / pitch - half;
  for (const { at } of spots) for (let o = 0; o < at.length; o += 6) {
    const nx = at[o + 3], ny = at[o + 4], nz = at[o + 5], out = nx * way.x + ny * way.y + nz * way.z;
    // The back of the cloth is no way out, and its edge is none either.
    if (!(out > 0) || out * out < .04 * (nx * nx + ny * ny + nz * nz)) continue;
    const x = at[o], y = at[o + 1], z = at[o + 2], a = (x * u.x + y * u.y + z * u.z) / pitch - a0, b = (x * v.x + y * v.y + z * v.z) / pitch - b0;
    const m = Math.round(a), n = Math.round(b);
    if (m < 0 || n < 0 || m >= wide || n >= wide) continue;
    // Its plane at the middle of the cell. A steep one ends within it.
    const rise = pitch * ((a - m) * (nx * u.x + ny * u.y + nz * u.z) + (b - n) * (nx * v.x + ny * v.y + nz * v.z)) / out;
    const height = x * way.x + y * way.y + z * way.z - w + Math.max(-pitch, Math.min(pitch, rise)), cell = n * wide + m;
    if (height > field[cell]) field[cell] = height;
  }
  const row = new Float32Array(wide * wide), out = new Float32Array(wide * wide);
  for (let n = 0; n < wide; n++) for (let m = 0; m < wide; m++) {
    const k = n * wide + m;
    row[k] = Math.max(field[k], m ? field[k - 1] : outside, m < wide - 1 ? field[k + 1] : outside);
  }
  for (let k = 0; k < out.length; k++) out[k] = Math.max(row[k], k >= wide ? row[k - wide] : outside, k < out.length - wide ? row[k + wide] : outside);
  // How deep a point lies under it.
  return p => {
    const a = (p.x * u.x + p.y * u.y + p.z * u.z) / pitch - a0, b = (p.x * v.x + p.y * v.y + p.z * v.z) / pitch - b0;
    const m = Math.floor(a), n = Math.floor(b), f = a - m, g = b - n;
    if (m < 0 || n < 0 || m > wide - 2 || n > wide - 2) return 0;
    const h = p.x * way.x + p.y * way.y + p.z * way.z - w, k = n * wide + m;
    return (1 - g) * ((1 - f) * Math.max(0, out[k] - h) + f * Math.max(0, out[k + 1] - h))
      + g * ((1 - f) * Math.max(0, out[k + wide] - h) + f * Math.max(0, out[k + wide + 1] - h));
  };
}

// The ways out as shares of across, up and forward.
const ways = [[0, 1, 0], [0, .8, .6], [0, .2, 1], ...[1, -1].flatMap(s => [[s, 0, 0], [.7 * s, .7, 0], [.7 * s, 0, .7], [.7 * s, 0, -.7]])], deepest = .06;
// The clothed trunk and legs at one level of detail as they are posed now.
export function clothedBody(skeleton, level) {
  const region = regions(skeleton, level), { body } = region;
  for (const part of body) {
    part.pose();
    part.flat ??= new Float64Array(part.points.length);
  }
  let reliefs, firm;
  return {
    // Orthographically project the nearby triangles into a grid in the
    // thigh plane. Each fingertip query needs only a 2D barycentric lookup.
    // Whatever faces up from the thigh counts, up to where the trunk begins,
    // and so does the hand that lies there, 'left' or 'right'.
    thigh(center, normal, length, hand) {
      const grid = new Map(), pitch = .014 * length, wide = (.285 * length) ** 2, reach = .34 * length;
      const x = new Vector3(0, 0, 1).cross(normal);
      if (x.lengthSq() < .01) x.set(1, 0, 0).projectOnPlane(normal);
      x.normalize();
      const y = x.clone().cross(normal), p = new Vector3();
      const cell = u => Math.floor(u / pitch);
      const cx = center.dot(x), cy = center.dot(y), cz = center.dot(normal);
      const lying = hand ? region.hands[hand[0]] : [];
      for (const part of lying) part.pose();
      for (const { points, faces } of [...body, ...lying]) {
        const near = new Array(points.length / 3);
        const project = i => {
          if (near[i] !== undefined) return near[i];
          if (Math.abs(points[3 * i + 1] - center.y) > reach) return near[i] = null;
          p.fromArray(points, 3 * i);
          const h = p.dot(normal) - cz;
          const q = h < 0 || h > (hand ? .24 : .17) * length || p.distanceToSquared(center) > wide ? null : { u: p.dot(x) - cx, v: p.dot(y) - cy, h };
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
      return Object.assign(point => {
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
      }, { level });
    },
    // How far points have to go one way to leave the cloth they are in.
    leave(from, way) {
      const u = new Vector3(0, 0, 1).cross(way);
      if (u.lengthSq() < .01) u.set(1, 0, 0).projectOnPlane(way);
      const v = way.clone().cross(u.normalize()), spots = from.map(p => ({ x: u.dot(p), y: v.dot(p), z: way.dot(p), enter: far, leave: [] }));
      const [x0, x1, y0, y1, low] = [Math.min(...spots.map(s => s.x)), Math.max(...spots.map(s => s.x)), Math.min(...spots.map(s => s.y)), Math.max(...spots.map(s => s.y)), Math.min(...spots.map(s => s.z))];
      for (const { points: p, faces, flat } of body) {
        for (let i = 0; i < p.length; i += 3) {
          flat[i] = p[i] * u.x + p[i + 1] * u.y + p[i + 2] * u.z;
          flat[i + 1] = p[i] * v.x + p[i + 1] * v.y + p[i + 2] * v.z;
          flat[i + 2] = p[i] * way.x + p[i + 1] * way.y + p[i + 2] * way.z;
        }
        for (let t = 0; t < faces.length; t += 3) {
          const i = 3 * faces[t], j = 3 * faces[t + 1], k = 3 * faces[t + 2], ax = flat[i], bx = flat[j], cx = flat[k];
          if (ax < x0 && bx < x0 && cx < x0 || ax > x1 && bx > x1 && cx > x1) continue;
          const ay = flat[i + 1], by = flat[j + 1], cy = flat[k + 1];
          if (ay < y0 && by < y0 && cy < y0 || ay > y1 && by > y1 && cy > y1) continue;
          if (flat[i + 2] < low && flat[j + 2] < low && flat[k + 2] < low) continue;
          for (const spot of spots) {
            const px = ax - spot.x, py = ay - spot.y, qx = bx - spot.x, qy = by - spot.y, rx = cx - spot.x, ry = cy - spot.y;
            const a = qx * ry - qy * rx, b = rx * py - ry * px, c = px * qy - py * qx;
            if ((a > 0) !== (b > 0) || (a > 0) !== (c > 0) || !(a + b + c)) continue;
            const h = (a * flat[i + 2] + b * flat[j + 2] + c * flat[k + 2]) / (a + b + c) - spot.z;
            if (h <= 0 || h >= spot.enter) continue;
            if (a > 0) spot.leave.push(h); else spot.enter = h;
          }
        }
      }
      return spots.map(({ enter, leave }) => leave.reduce((most, h) => h < enter ? Math.max(most, h) : most, 0));
    },
    // How deep a point near the arms lies in the clothes, by the shortest of
    // some ways out: to either side, up and to the front, and between them. It
    // changes as smoothly as the clothes move, which a search along rays does not.
    // What is `firm` leaves out the loose ends that give way to an elbow.
    depth(across, forward) {
      if (!reliefs) {
        const middle = new Vector3(), up = new Vector3().crossVectors(forward, across).normalize();
        for (const bone of ['upperarm', 'calf']) for (const s of ['l', 'r']) middle.add(new Vector3().setFromMatrixPosition(skeleton.getBoneByName(bone + '_' + s).matrixWorld));
        middle.multiplyScalar(.25);
        const beside = new Float32Array(wide * wide);
        placeSpots(region.spots ??= spotsOf(body));
        const build = spots => ways.map(([x, y, z]) => {
          const way = new Vector3().addScaledVector(across, x).addScaledVector(up, y).addScaledVector(forward, z).normalize();
          const u = new Vector3().crossVectors(z > .9 ? up : forward, way).normalize();
          return { x, depth: reliefOf(spots, middle, [way, u, new Vector3().crossVectors(way, u)], beside) };
        });
        reliefs = build(region.spots);
        firm = region.spots.some(({ gives }) => gives) ? build(region.spots.filter(({ gives }) => !gives)) : null;
      }
      const within = reliefs => (p, sign) => {
        let least = deepest;
        // The far side of the body is no way out for this arm.
        for (const { x, depth } of reliefs) if (sign * x > -.6) least = Math.min(least, least && depth(p));
        return least;
      };
      return { depth: within(reliefs), firm: firm && within(firm) };
    },
  };
}

// The points of the lower arm and the hand that stand out furthest, sleeves
// included, as they are posed now: ring by ring to each side, and within each
// sector for the hollows of a fold. The choice holds while the arm turns. Returns
// a function that finds them again wherever the arm has gone.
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
  const marks = [], places = new Map(parts.map(part => [part, new Map()]));
  for (const [k, { rings }] of links.entries()) for (const best of rings.values()) for (const { part, i } of best) {
    if (part) places.get(part).set(i / 3, k === 2 && !part.cloth);
  }
  const picked = parts.map(part => ({ list: [...places.get(part)], few: part.some([...places.get(part).keys()]) }));
  for (const { list, few } of picked) list.forEach(([, hand], n) => marks.push({ hand, few, n, p: new Vector3() }));
  return () => {
    for (const { few } of picked) few.pose();
    for (const { few, n, p } of marks) p.fromArray(few.points, 3 * n);
    return marks;
  };
}

export function patchGap(skeleton, key, surface) {
  const p = new Vector3(), q = new Vector3();
  let gap = Infinity;
  for (const part of regions(skeleton).patches.get(key) ?? []) {
    const points = part.pose();
    for (let i = 0; i < points.length; i += 3) gap = Math.min(gap, surface(p.fromArray(points, i)));
  }
  if (surface.level) for (const part of regions(skeleton, surface.level).edges.get(key) ?? []) {
    const points = part.pose();
    for (let i = 0; i < points.length; i += 6) gap = Math.min(gap, surface(p.fromArray(points, i).lerp(q.fromArray(points, i + 3), .5)));
  }
  return gap;
}
