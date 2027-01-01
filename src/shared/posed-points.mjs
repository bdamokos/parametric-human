// Points of a mesh in the pose of the moment, for searches that need only some
// of them.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { wornLevels } from './cloth.mjs';
import { unposed } from './own-geometry.mjs';
import { finish } from './pose-grid.mjs';

// How many points are looked at in one short step.
const MANY = 8192;
const morphed = new Vector3(), blend = new Matrix4(), undo = new Matrix3();

// Items that lie close together, in lists of at most `most`. `at` has the place
// of each, and `cell` is the size of a neighbourhood.
export function neighbours(at, cell, most) {
  const cells = new Map(), lists = [];
  for (let i = 0; i < at.length / 3; i++) {
    const [x, y, z] = [Math.floor(at[3 * i] / cell) & 1023, Math.floor(at[3 * i + 1] / cell) & 1023, Math.floor(at[3 * i + 2] / cell) & 1023], key = (x * 1024 + y) * 1024 + z, list = cells.get(key);
    if (list) list.push(i);
    else cells.set(key, [i]);
  }
  for (const list of cells.values()) for (let k = 0; k < list.length; k += most) lists.push(Uint32Array.from(list.slice(k, k + most)));
  return lists;
}

// Skin a fixed list of vertices to world space through the bones they use.
export const skinner = (...given) => finish(skinning(...given));
// The same skinner, made in short steps.
export function* skinning(mesh, ids, fitted) {
  const { skeleton } = mesh, n = ids.length;
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const worn = wornLevels.get(skeleton), positions = () => mesh.geometry.attributes.position;
  const used = [], starts = new Uint32Array(n + 1), joints = [], weights = [], points = new Float32Array(3 * n);
  const slot = new Map();
  // How far the weights of a point are from one in all.
  let uneven = 0;
  for (let i = 0; i < n; i++) {
    if (i && i % MANY === 0) yield;
    const id = ids[i];
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const w = Math.fround(skinWeight.getComponent(id, j)), bone = skinIndex.getComponent(id, j);
      if (!w) continue;
      if (!slot.has(bone)) slot.set(bone, 12 * (used.push(bone) - 1));
      joints.push(slot.get(bone));
      weights.push(w);
      sum += w;
    }
    starts[i + 1] = joints.length;
    uneven = Math.max(uneven, Math.abs(sum - 1));
  }
  yield;
  const links = Uint16Array.from(joints), shares = Float32Array.from(weights);
  const m = new Float64Array(12 * used.length), rest = fitted ?? new Float64Array(3 * n);
  // A solver may supply a fixed cut of skin, before its own corrections.
  // Otherwise cloth moves between calls. A touch can also give the skin its own copy
  // of the positions. The knuckles then round out on that copy alone.
  let shape = null, groups = null, stale = true;
  const read = () => {
    if (fitted) return;
    const position = worn ? worn.quietly(positions) : positions();
    const now = mesh.morphTargetInfluences ?? [], morphs = now.some(Boolean);
    if (morphs && shape?.position === position && shape.version === position.version &&
      shape.weights.length === now.length && shape.weights.every((v, i) => v === now[i])) return;
    shape = morphs ? { position, version: position.version, weights: [...now] } : null;
    if (morphs) {
      shaped(position, now);
      stale = true;
      return;
    }
    const { array } = position;
    for (let i = 0, k = 0; i < n; i++) for (let a = 0, o = 3 * ids[i]; a < 3; a++, k++) {
      const v = array[o + a];
      if (rest[k] !== v) { rest[k] = v; stale = true; }
    }
  };
  // The points in the shapes of the mesh. In plain numbers, because this is done for every pose.
  function shaped(position, shares) {
    const { morphAttributes: { position: shapes = [] }, morphTargetsRelative: relative } = mesh.geometry, on = shapes.map((shape, k) => [shape, shares[k]]).filter(([, share]) => share !== 0);
    if ([position, ...on.map(([shape]) => shape)].some(({ array, isInterleavedBufferAttribute, normalized }) => !(array instanceof Float32Array) || isInterleavedBufferAttribute || normalized)) {
      for (let i = 0; i < n; i++) unposed(mesh, ids[i], morphed).toArray(rest, 3 * i);
      return;
    }
    const { array } = position, moves = on.map(([{ array }]) => array), by = on.map(([, share]) => share);
    for (let i = 0, k = 0; i < n; i++) for (let a = 0, o = 3 * ids[i]; a < 3; a++, k++) {
      const v = array[o + a];
      let moved = 0;
      for (let s = 0; s < moves.length; s++) moved += (relative ? moves[s][o + a] : moves[s][o + a] - v) * by[s];
      rest[k] = v + moved;
    }
  }
  // Take up the pose, without the points.
  function bind() {
    used.forEach((bone, k) => {
      const { elements: e } = blend.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone]).multiply(mesh.bindMatrix);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[12 * k + 3 * c + r] = e[4 * c + r];
    });
    read();
  }
  function place(i) {
    const x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
    let a = 0, b = 0, c = 0;
    for (let j = starts[i], end = starts[i + 1]; j < end; j++) {
      const w = shares[j], k = links[j];
      a += w * (m[k] * x + m[k + 3] * y + m[k + 6] * z + m[k + 9]);
      b += w * (m[k + 1] * x + m[k + 4] * y + m[k + 7] * z + m[k + 10]);
      c += w * (m[k + 2] * x + m[k + 5] * y + m[k + 8] * z + m[k + 11]);
    }
    points[3 * i] = a; points[3 * i + 1] = b; points[3 * i + 2] = c;
  }
  // The points in groups of neighbours, each in a box that every bone of the
  // group takes along. Skinned points lie between those boxes, so what a group
  // can reach is known before its points are. `unit` points stay together.
  function* gather(unit, cell) {
    // Whoever poses first reads the skin as it is then.
    bind();
    shape = null;
    yield;
    const middles = Float64Array.from({ length: 3 * n / unit }, (_, k) => rest[3 * unit * Math.floor(k / 3) + k % 3]);
    const lists = neighbours(middles, cell, 24 / unit).map(list => unit === 1 ? list : Uint32Array.from([...list].flatMap(i => Array.from({ length: unit }, (_, k) => unit * i + k))));
    yield;
    // One more group is all of them together.
    groups = { unit, lists, bones: [...lists.map(part.movers), Uint16Array.from(used, (_, k) => 12 * k)], boxes: new Float64Array(6 * lists.length + 6), turned: new Float64Array(12 * used.length), first: 0, last: { m: new Float64Array(m.length) } };
    stale = true;
  }
  // The middle of some points at rest and how far they go from it.
  function around(list, out, o) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < list.length; k++) {
      const i = 3 * list[k], x = rest[i], y = rest[i + 1], z = rest[i + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    out[o] = (x0 + x1) / 2; out[o + 1] = (y0 + y1) / 2; out[o + 2] = (z0 + z1) / 2;
    out[o + 3] = (x1 - x0) / 2; out[o + 4] = (y1 - y0) / 2; out[o + 5] = (z1 - z0) / 2;
  }
  // The box round the first `count` boxes, after them.
  function enclose(boxes, count) {
    for (let a = 0, end = 6 * count; a < 3; a++) {
      let low = Infinity, high = -Infinity;
      for (let o = a; o < end; o += 6) {
        if (boxes[o] - boxes[o + 3] < low) low = boxes[o] - boxes[o + 3];
        if (boxes[o] + boxes[o + 3] > high) high = boxes[o] + boxes[o + 3];
      }
      boxes[end + a] = (low + high) / 2;
      boxes[end + a + 3] = (high - low) / 2;
    }
  }
  const part = { ids, points, some: list => skinner(mesh, list.map(k => ids[k])),
    pose() {
      bind();
      for (let i = 0; i < n; i++) place(i);
      return points;
    },
    // The same in groups, each when it is asked for: first a box round all that
    // its bones can make of it, then its points and the box round those.
    bounds(groups, boxes) {
      bind();
      for (const group of groups) {
        const { ids, bones, box, rests } = group;
        if (stale) around(ids, rests, 0);
        const x = rests[0], y = rests[1], z = rests[2], a = rests[3], b = rests[4], c = rests[5];
        for (let r = 0; r < 3; r++) {
          let low = Infinity, high = -Infinity;
          for (let n = 0; n < bones.length; n++) {
            const k = bones[n] + r, middle = m[k] * x + m[k + 3] * y + m[k + 6] * z + m[k + 9];
            const wide = Math.abs(m[k]) * a + Math.abs(m[k + 3]) * b + Math.abs(m[k + 6]) * c, more = wide + 1e-6 + (uneven + 2e-7) * (Math.abs(middle) + wide);
            if (middle - more < low) low = middle - more;
            if (middle + more > high) high = middle + more;
          }
          boxes[box + r] = low; boxes[box + 3 + r] = high;
        }
      }
      stale = false;
    },
    take({ ids, box }, boxes) {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let k = 0; k < ids.length; k++) {
        const i = ids[k];
        place(i);
        const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      boxes[box] = x0; boxes[box + 1] = y0; boxes[box + 2] = z0;
      boxes[box + 3] = x1; boxes[box + 4] = y1; boxes[box + 5] = z1;
    },
    // Turn a direction from the world back into the cut of the mesh at a point.
    back(i, v) {
      const e = undo.elements.fill(0);
      for (let j = starts[i]; j < starts[i + 1]; j++) for (let c = 0; c < 9; c++) e[c] += shares[j] * m[links[j] + c];
      return v.applyMatrix3(undo.invert());
    },
    // How a direction in the cut turns at a point: nine numbers by columns.
    turn(i, out) {
      out.fill(0);
      for (let j = starts[i]; j < starts[i + 1]; j++) for (let c = 0, k = links[j], w = shares[j]; c < 9; c++) out[c] += w * m[k + c];
      return out;
    },
    // Look at its points one after the other, but for the groups that `within` rules
    // out by a ball round them.
    visit(within, look) {
      bind();
      const { lists, bones, boxes } = groups;
      if (stale) {
        for (let g = 0; g < lists.length; g++) around(lists[g], boxes, 6 * g);
        enclose(boxes, lists.length);
      }
      stale = false;
      for (let g = 0; g < lists.length; g++) {
        const o = 6 * g, own = bones[g], x = boxes[o], y = boxes[o + 1], z = boxes[o + 2], a = boxes[o + 3], b = boxes[o + 4], c = boxes[o + 5];
        let X = 0, Y = 0, Z = 0, r = 0;
        for (let n = 0; n < own.length; n++) {
          const k = own[n], u = m[k] * x + m[k + 3] * y + m[k + 6] * z + m[k + 9], v = m[k + 1] * x + m[k + 4] * y + m[k + 7] * z + m[k + 10], w = m[k + 2] * x + m[k + 5] * y + m[k + 8] * z + m[k + 11];
          const p = Math.abs(m[k]) * a + Math.abs(m[k + 3]) * b + Math.abs(m[k + 6]) * c, q = Math.abs(m[k + 1]) * a + Math.abs(m[k + 4]) * b + Math.abs(m[k + 7]) * c, s = Math.abs(m[k + 2]) * a + Math.abs(m[k + 5]) * b + Math.abs(m[k + 8]) * c;
          const wide = Math.sqrt(p * p + q * q + s * s) + 1e-6 + (uneven + 2e-7) * (Math.abs(u) + Math.abs(v) + Math.abs(w));
          if (!n) { X = u; Y = v; Z = w; r = wide; } else r = Math.max(r, Math.sqrt((u - X) ** 2 + (v - Y) ** 2 + (w - Z) ** 2) + wide);
        }
        if (within(X, Y, Z, r)) continue;
        const list = lists[g];
        for (let n = 0; n < list.length; n++) {
          const i = list[n];
          place(i);
          look(i, points[3 * i], points[3 * i + 1], points[3 * i + 2]);
        }
      }
    },
    // The bones that move any of some points.
    movers(list) {
      const seen = new Uint8Array(used.length), out = [];
      for (let n = 0; n < list.length; n++) for (let j = starts[list[n]]; j < starts[list[n] + 1]; j++) if (!seen[links[j] / 12]) { seen[links[j] / 12] = 1; out.push(links[j]); }
      return Uint16Array.from(out);
    },
    // The least of what `value` finds for its points, in units of as many as
    // were grouped, if it is less than `least`. `near` returns what a group can't
    // go below by how it can lie along some `ways`, three at most, and those that
    // can't matter are passed over. Over the same `surface` a second look at points
    // that have not moved finds what the first one did.
    lowest(least, ways, near, value, surface) {
      bind();
      const { unit, lists, bones, boxes, turned, first, last } = groups, most = least;
      if (!lists.length) return least;
      if (surface && surface === last.surface && !stale && last.m.every((v, k) => v === m[k]) && (last.least < last.most || most <= last.most)) return Math.min(most, last.least);
      if (stale) {
        for (let g = 0; g < lists.length; g++) around(lists[g], boxes, 6 * g);
        enclose(boxes, lists.length);
      }
      stale = false;
      for (let k = 0, o = 0; k < m.length; k += 12) for (let w = 0; w < ways.length; w++) {
        const { x, y, z } = ways[w];
        for (let c = 0; c < 12; c += 3) turned[o++] = m[k + c] * x + m[k + c + 1] * y + m[k + c + 2] * z;
      }
      const step = 4 * ways.length;
      // From where to where a group can lie along one of the ways, with a little
      // room for rounding.
      const reach = (g, w, out) => {
        const o = 6 * g, own = bones[g], x = boxes[o], y = boxes[o + 1], z = boxes[o + 2], a = boxes[o + 3], b = boxes[o + 4], c = boxes[o + 5];
        let low = Infinity, high = -Infinity;
        for (let n = 0; n < own.length; n++) {
          const k = own[n] / 12 * step + 4 * w, X = turned[k], Y = turned[k + 1], Z = turned[k + 2], middle = X * x + Y * y + Z * z + turned[k + 3];
          const wide = Math.abs(X) * a + Math.abs(Y) * b + Math.abs(Z) * c, more = wide + 1e-6 + (uneven + 2e-7) * (Math.abs(middle) + wide);
          if (middle - more < low) low = middle - more;
          if (middle + more > high) high = middle + more;
        }
        out[0] = low; out[1] = high;
      };
      const floor = near(reach, lists.length), none = floor(lists.length, least) >= least;
      // Where it was last time is a good place to start.
      if (!none) for (let k = -1; k < lists.length; k++) {
        const g = k < 0 ? first : k;
        if (k === first || floor(g, least) >= least) continue;
        const list = lists[g];
        for (let i = 0; i < list.length; i++) place(list[i]);
        for (let i = 0; i < list.length; i += unit) {
          const v = value(points, 3 * list[i]);
          if (v < least) { least = v; groups.first = g; }
        }
      }
      last.m.set(m);
      Object.assign(last, { surface, most, least });
      return least;
    } };
  function* grouping(unit, cell) { yield* gather(unit, cell); return part; }
  return Object.assign(part, { grouping, group: (...given) => finish(grouping(...given)) });
}
