// Skin and soft cloth give way under a hand, and hair lies flat. A dent is found
// once per contact, as offsets of the points around it. Drawing it only adds them.
import { Matrix4, Vector3 } from 'three';
import { poseInSteps } from '../shared/pose-grid.mjs';
import { copyShape, dents, mountGeometry, releaseShared, shareGeometry } from '../shared/own-geometry.mjs';
import { upload } from '../shared/upload.mjs';
import { found, kindOf, nearest } from '../shared/worn-surface.mjs';
import { meeting } from './touch-settle.mjs';

const soft = part => part.kind === 'skin' || part.kind === 'cloth' || part.kind === 'strap';

const sourceCount = ({ userData, attributes }) => userData.sourceVertexCount ?? attributes.position.count;
const named = (meshes, { mesh }) => ({ mesh: meshes.indexOf(mesh), count: mesh.geometry.attributes.position.count, source: sourceCount(mesh.geometry) });

// The points of a dent and their offsets on a mesh. On skin of another level, take
// the points both have and put the ones between them halfway. Hair of another
// level is other hair, and stays as it is.
function onMesh(part, { userData, attributes }) {
  // Glasses move as one, their front all the way and the ends behind the ears hardly.
  if (part.front) {
    const { position } = attributes, ids = Array.from({ length: position.count }, (_, i) => i), [from, to] = part.front;
    return { ids, offsets: ids.flatMap(i => { const share = Math.max(0, Math.min(1, (position.getZ(i) - from) / (to - from))); return part.by.map(x => share * x); }) };
  }
  const offsets = part.by ? part.percent.flatMap(share => part.by.map(x => .01 * share * x)) : part.offsets ?? part.push.flatMap(tenths => part.out.map(x => -1e-4 * tenths * x)), n = sourceCount({ userData, attributes });
  if (part.count === attributes.position.count) return { ids: part.ids, offsets };
  if (part.source !== n) return { ids: [], offsets: [] };
  const moved = new Map();
  part.ids.forEach((i, k) => { if (i < n) moved.set(i, offsets.slice(3 * k, 3 * k + 3)); });
  (userData.sourceEdges ?? []).forEach(([a, b], k) => {
    const p = moved.get(a), q = moved.get(b);
    if (p || q) moved.set(n + k, [0, 1, 2].map(c => ((p?.[c] ?? 0) + (q?.[c] ?? 0)) / 2));
  });
  return { ids: [...moved.keys()], offsets: [...moved.values()].flat() };
}

// Outward normals of single points of a surface.
function normalsOf({ points: P, faces }, ids) {
  const way = new Map(ids.map(i => [i, new Vector3()])), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let f = 0; f < faces.length; f += 3) {
    const face = [faces[f], faces[f + 1], faces[f + 2]];
    if (!face.some(i => way.has(i))) continue;
    a.fromArray(P, 3 * face[0]);
    b.fromArray(P, 3 * face[1]).sub(a).cross(c.fromArray(P, 3 * face[2]).sub(a));
    for (const i of face) way.get(i)?.add(b);
  }
  for (const n of way.values()) n.normalize();
  return way;
}

// How far each point near a settled hand has to go. `at` is the hand in the
// space of the parts, `most(part)` the deepest a hand may press there. A dent names its
// mesh by the place in the list and says how many points that has, so it fits
// every figure of the same recipe.
export function* denting(meshes, skin, parts, at, most) {
  const wanted = new Map();
  yield* meeting(skin, parts, at, 0, (part, gap, _n, _p, _hand, vertex) => {
    const depth = -gap;
    if (!soft(part) || depth < 1e-4 || depth > (part.kind === 'strap' ? .03 : most(part) + .002)) return;
    if (!wanted.has(part)) wanted.set(part, new Map());
    const own = wanted.get(part), ids = vertex >= 0 ? [vertex] : [0, 1, 2].map(k => part.faces[3 * found.face + k]);
    for (const i of ids) own.set(i, Math.max(own.get(i) ?? 0, depth));
  });
  const out = [];
  // The layers under the one that is touched give way as far as it reaches them.
  for (const [outer, own] of wanted) for (const part of parts) {
    if (!soft(part) || part !== outer && wanted.has(part)) continue;
    const deepest = Math.max(...own.values()), wide = .008 + 1.5 * deepest, reach = 1.8 * wide, faced = normalsOf(outer, [...own.keys()]);
    const { points: P } = part, share = new Map(), way = new Map(), marks = [...own].map(([i, depth]) => [outer.points[3 * i], outer.points[3 * i + 1], outer.points[3 * i + 2], depth, faced.get(i)]);
    for (const [k, i] of part.vertices.entries()) {
      if (k % 128 === 127) yield;
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      let value = 0;
      // A strap goes down as one piece under the whole hand, until it lies on something.
      if (part.kind === 'strap') {
        const far = Math.sqrt(Math.min(...marks.map(([u, v, w]) => (x - u) ** 2 + (y - v) ** 2 + (z - w) ** 2)));
        value = (deepest + .002) * Math.max(0, Math.min(1, (.09 - far) / .06));
        if (value) for (const below of parts) if ((below.kind === 'cloth' || below.kind === 'skin') && nearest(below, x, y, z, value)) value = Math.max(0, Math.min(value, found.gap - .001));
      } else {
        // All points round a contact go the same way, or a tight fold, like
        // the one beside a nail, would turn inside out.
        const out = new Vector3();
        for (const [u, v, w, depth, normal] of marks) {
          const d = (x - u) ** 2 + (y - v) ** 2 + (z - w) ** 2;
          if (d >= reach * reach) continue;
          // The other side of a finger stays where it is.
          const under = Math.max(0, Math.min(1, 1.5 + 125 * ((x - u) * normal.x + (y - v) * normal.y + (z - w) * normal.z)));
          const near = depth * Math.exp(-d / (wide * wide)) * under * under * (3 - 2 * under);
          value = Math.max(value, near);
          out.addScaledVector(normal, near);
        }
        if (out.lengthSq()) way.set(i, out.normalize());
      }
      if (value < 2e-4) continue;
      if (part !== outer) {
        if (!nearest(outer, x, y, z, value + .001)) continue;
        value -= Math.max(0, Math.abs(found.gap) - .0008);
        if (value < 2e-4) continue;
      }
      share.set(i, value);
    }
    if (!share.size) continue;
    const ids = [...share.keys()];
    if (part.kind === 'strap') for (const i of ids) way.set(i, parts.out);
    out.push({ ...named(meshes, part), ids, offsets: ids.flatMap(i => way.get(i).clone().multiplyScalar(-share.get(i)).toArray().map(x => Math.round(x * 1e6) / 1e6)) });
  }
  if (parts.out) for (const part of parts) if (part.kind === 'hair') {
    const flat = flatten(skin, part, at, parts.out, parts.find(({ kind }) => kind === 'skin'));
    if (flat) out.push({ ...named(meshes, part), ...flat });
  }
  return out;
}

// What the fingers hold goes with them: glasses as a whole, cloth less and less
// around the fingers. Each part still lacks `by`, the way it goes.
const HELD = .075;
export function heldBy(meshes, { point, held, parts }) {
  if (held) {
    const all = meshes.filter(({ parent, material }) => parent === held.mesh.parent && material.name.startsWith(held.name)), depths = all.flatMap(({ geometry: { attributes: { position } } }) => Array.from({ length: position.count }, (_, i) => position.getZ(i)));
    const [back, ahead] = depths.reduce(([low, high], z) => [Math.min(low, z), Math.max(high, z)], [Infinity, -Infinity]);
    return all.map(mesh => ({ ...named(meshes, { mesh }), front: [back + .2 * (ahead - back), ahead - .025].map(x => Math.round(x * 1e4) / 1e4) }));
  }
  return parts.filter(part => part.kind === 'cloth' && nearest(part, point.x, point.y, point.z, .006)).map(part => {
    const ids = [], percent = [], p = new Vector3();
    for (const i of part.vertices) {
      const u = Math.min(1, (HELD - p.fromArray(part.points, 3 * i).distanceTo(point)) / (HELD - .012)), share = Math.round(100 * u * u * (3 - 2 * u));
      if (u > 0 && share) { ids.push(i); percent.push(share); }
    }
    return { ...named(meshes, part), ids, percent };
  }).filter(({ ids }) => ids.length);
}

// Hair on its way out of the body, along `out`, ends below the hand. Around the
// hand it comes up again at a slope, and stays on the skin. Hair that hangs well
// in front stays there.
const CELL = .002, REACH = 14, SLOPE = 1.1;
function flatten({ posed, faces, count }, { points, vertices }, { p, q }, out, body) {
  const side = new Vector3(Math.abs(out.x) < .7 ? 1 : 0, Math.abs(out.x) < .7 ? 0 : 1, 0).cross(out).normalize(), up = out.clone().cross(side);
  const v = new Vector3(), hand = new Float64Array(3 * count), box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    v.fromArray(posed, 3 * i).applyQuaternion(q).add(p);
    hand.set([v.dot(side) / CELL, v.dot(up) / CELL, v.dot(out)], 3 * i);
    for (const k of [0, 1]) {
      box[k] = Math.min(box[k], hand[3 * i + k]);
      box[2 + k] = Math.max(box[2 + k], hand[3 * i + k]);
    }
  }
  const x0 = Math.floor(box[0]) - REACH, y0 = Math.floor(box[1]) - REACH, wide = Math.ceil(box[2]) + REACH + 1 - x0, tall = Math.ceil(box[3]) + REACH + 1 - y0;
  const near = [];
  for (const i of vertices) {
    v.fromArray(points, 3 * i);
    const x = Math.round(v.dot(side) / CELL) - x0, y = Math.round(v.dot(up) / CELL) - y0;
    if (x >= 0 && y >= 0 && x < wide && y < tall) near.push([i, x + wide * y, v.dot(out)]);
  }
  if (!near.length) return null;
  // Heights along `out`, on a grid. Points come as columns and height.
  const draw = (P, a, b, c, visit) => {
    const A = 3 * a, B = 3 * b, C = 3 * c, n = Math.max(1, Math.ceil(1.5 * Math.max(Math.hypot(P[A] - P[B], P[A + 1] - P[B + 1]), Math.hypot(P[A] - P[C], P[A + 1] - P[C + 1]), Math.hypot(P[B] - P[C], P[B + 1] - P[C + 1]))));
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const s = i / n, t = j / n, r = 1 - s - t, x = Math.round(r * P[A] + s * P[B] + t * P[C]) - x0, y = Math.round(r * P[A + 1] + s * P[B + 1] + t * P[C + 1]) - y0;
      if (x >= 0 && y >= 0 && x < wide && y < tall) visit(x + wide * y, r * P[A + 2] + s * P[B + 2] + t * P[C + 2]);
    }
  };
  const under = new Float64Array(wide * tall).fill(Infinity), floor = new Float64Array(wide * tall).fill(-Infinity), covered = new Uint8Array(wide * tall);
  for (const [a, b, c] of faces) draw(hand, a, b, c, (cell, h) => { under[cell] = Math.min(under[cell], h); covered[cell] = 1; });
  if (body) {
    const P = new Float64Array(body.points.length), { normals: N } = body;
    for (const i of body.vertices) P.set([v.fromArray(body.points, 3 * i).dot(side) / CELL, v.dot(up) / CELL, v.dot(out)], 3 * i);
    for (let f = 0; f < body.keep.length; f++) {
      if (body.keep[f] && N[3 * f] * out.x + N[3 * f + 1] * out.y + N[3 * f + 2] * out.z > 0) draw(P, body.faces[3 * f], body.faces[3 * f + 1], body.faces[3 * f + 2], (cell, h) => { floor[cell] = Math.max(floor[cell], h); });
    }
  }
  // Two sweeps carry the slope outwards.
  const step = SLOPE * CELL, pull = (i, j, d) => { if (under[j] + d < under[i]) under[i] = under[j] + d; };
  for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
    const i = x + wide * y;
    if (x) pull(i, i - 1, step);
    if (y) { pull(i, i - wide, step); if (x) pull(i, i - wide - 1, 1.414 * step); if (x < wide - 1) pull(i, i - wide + 1, 1.414 * step); }
  }
  for (let y = tall - 1; y >= 0; y--) for (let x = wide - 1; x >= 0; x--) {
    const i = x + wide * y;
    if (x < wide - 1) pull(i, i + 1, step);
    if (y < tall - 1) { pull(i, i + wide, step); if (x) pull(i, i + wide - 1, 1.414 * step); if (x < wide - 1) pull(i, i + wide + 1, 1.414 * step); }
  }
  const ids = [], push = [];
  for (const [i, cell, h] of near) {
    const deep = h - Math.max(under[cell], covered[cell] ? -Infinity : floor[cell] + .001) + .0005, tenths = Math.round(1e4 * deep * Math.max(0, Math.min(1, (.09 - deep) / .04)));
    if (tenths > 2) { ids.push(i); push.push(tenths); }
  }
  return ids.length ? { ids, push, out: out.toArray() } : null;
}

// Draws dents on the meshes of a posed figure and takes them back.
export function createDents(figure) {
  const meshes = figure.lod[0], states = new Map(), plans = new WeakMap(), owned = [];
  const m = new Matrix4(), n = new Matrix4(), rings = new WeakMap();
  let quiet = false, shown = figure.state?.pose ?? figure.recipe?.pose ?? {};

  // The skin and hair from a plugin may share their buffers with other figures
  // until something is written.
  const lent = ({ name, material }) => material.name === 'Human_skin' || kindOf({ material }) === 'hair' && !/^LOD\d_(?:facial_)?hair/.test(name);
  function stateOf(mesh) {
    let state = states.get(mesh);
    if (state?.geometry === mesh.geometry) return state;
    if (lent(mesh)) {
      const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source);
      for (const name of ['position', 'normal']) geometry.setAttribute(name, source.attributes[name].clone());
      // A knee that bends or straightens later writes to the skin below.
      const layer = mountGeometry(mesh, geometry, source, (_, ranges) => {
        const pressed = lift();
        copyShape(geometry, layer.source, ranges);
        for (const attribute of [geometry.attributes.position, geometry.attributes.normal]) upload(attribute, ranges);
        if (pressed) press();
        return ranges;
      });
      owned.push(() => releaseShared(geometry, source));
    }
    const { geometry } = mesh, { count } = geometry.attributes.position;
    states.set(mesh, state = { mesh, geometry, known: new Uint8Array(count), ids: [], points: [], normals: [], rows: [], ranges: [], whole: !/^(?:Human_skin|Hair_)/.test(mesh.material.name) });
    return state;
  }

  // The faces round each point, one list after the other.
  function ringsOf({ index, attributes: { position: { count } } }) {
    const corners = index?.array ?? Uint32Array.from({ length: count }, (_, i) => i), first = new Uint32Array(count + 1), faces = new Uint32Array(corners.length);
    for (const i of corners) first[i + 1]++;
    for (let i = 0; i < count; i++) first[i + 1] += first[i];
    const next = first.slice();
    corners.forEach((i, k) => { faces[next[i]++] = Math.floor(k / 3); });
    return { corners, first, faces };
  }

  // What a dent needs each time it is drawn: its points, the faces round them
  // and the joints that carry them.
  function planOf(part, state) {
    let plan = plans.get(part);
    if (plan?.geometry === state.geometry) return plan;
    const { position, skinIndex, skinWeight } = state.geometry.attributes, { ids, offsets } = onMesh(part, state.geometry), place = new Map(ids.map((i, k) => [i, k]));
    const corners = [], faces = [];
    // Hair and glasses keep their shading, and so do parts that ask for it with `plain`.
    if (!part.push && !part.front && !part.plain) {
      let ring = rings.get(state.geometry);
      if (!ring) rings.set(state.geometry, ring = ringsOf(state.geometry));
      const near = new Set();
      for (const i of ids) for (let k = ring.first[i]; k < ring.first[i + 1]; k++) near.add(ring.faces[k]);
      for (const f of near) for (let k = 3 * f; k < 3 * f + 3; k++) {
        corners.push(place.get(ring.corners[k]) ?? -1);
        faces.push(ring.corners[k]);
      }
    }
    // Runs of numbers to send to the graphics card, over small gaps. Clothes
    // write all of theirs.
    const ranges = [];
    for (const i of Int32Array.from(ids).sort()) {
      const last = ranges.at(-1);
      if (last && 3 * i - last[0] - last[1] < 1500) last[1] = 3 * i + 3 - last[0];
      else ranges.push([3 * i, 3]);
    }
    const joints = new Uint16Array(4 * ids.length), weights = new Float32Array(4 * ids.length);
    if (state.mesh.isSkinnedMesh) ids.forEach((i, k) => { for (let j = 0; j < 4; j++) {
      joints[4 * k + j] = skinIndex.getComponent(i, j);
      weights[4 * k + j] = skinWeight.getComponent(i, j);
    } });
    plan = { geometry: state.geometry, ids: Int32Array.from(ids), offsets: Float32Array.from(offsets), corners: Int32Array.from(corners), faces: Int32Array.from(faces), ranges, joints, weights, before: new Float64Array(3 * ids.length), after: new Float64Array(3 * ids.length) };
    plans.set(part, plan);
    return plan;
  }

  // Sum of the faces round each point, as long as twice their area.
  function gather({ faces, corners }, P, out) {
    out.fill(0);
    for (let f = 0; f < faces.length; f += 3) {
      const a = 3 * faces[f], b = 3 * faces[f + 1], c = 3 * faces[f + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (let k = 0; k < 3; k++) {
        const o = 3 * corners[f + k];
        if (o >= 0) { out[o] += x; out[o + 1] += y; out[o + 2] += z; }
      }
    }
  }

  // The offsets are in the space of a joint. The mesh is written before its
  // skinning, so turn them back by the joints that carry each point. Their mean
  // is a turn and a scale as far as a few millimetres can tell.
  function apply(bone, part, share) {
    const mesh = meshes[part.mesh];
    if (!mesh) return;
    const state = stateOf(mesh), plan = planOf(part, state), { position, normal } = state.geometry.attributes, P = position.array, N = normal.array;
    if (!plan.ids.length) return;
    const { ids, offsets, joints, weights, before, after } = plan, { rows } = state, frame = figure.bones[bone].matrixWorld.elements;
    gather(plan, P, before);
    for (let k = 0; k < ids.length; k++) {
      const i = 3 * ids[k];
      if (!state.known[ids[k]]) {
        state.known[ids[k]] = 1;
        state.ids.push(ids[k]);
        state.points.push(P[i], P[i + 1], P[i + 2]);
        state.normals.push(N[i], N[i + 1], N[i + 2]);
      }
      const x = share * offsets[3 * k], y = share * offsets[3 * k + 1], z = share * offsets[3 * k + 2];
      const wx = frame[0] * x + frame[4] * y + frame[8] * z, wy = frame[1] * x + frame[5] * y + frame[9] * z, wz = frame[2] * x + frame[6] * y + frame[10] * z;
      let dx = 0, dy = 0, dz = 0, size = 0;
      for (let j = 4 * k; j < 4 * k + 4; j++) {
        const w = mesh.isSkinnedMesh ? weights[j] : j === 4 * k ? 1 : 0;
        if (!w) continue;
        const b = joints[j], e = rows[b] ??= (mesh.isSkinnedMesh ? m.multiplyMatrices(mesh.skeleton.bones[b].matrixWorld, n.multiplyMatrices(mesh.skeleton.boneInverses[b], mesh.bindMatrix)) : m.copy(mesh.matrixWorld)).elements.slice();
        dx += w * (e[0] * wx + e[1] * wy + e[2] * wz);
        dy += w * (e[4] * wx + e[5] * wy + e[6] * wz);
        dz += w * (e[8] * wx + e[9] * wy + e[10] * wz);
        size += w * (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
      }
      P[i] += dx / size;
      P[i + 1] += dy / size;
      P[i + 2] += dz / size;
    }
    if (!state.ranges.includes(plan.ranges)) state.ranges.push(plan.ranges);
    upload(position, state.whole ? undefined : plan.ranges);
    if (part.push || part.front || part.plain) return;
    // Turn the normals with the faces: add what the faces gain.
    gather(plan, P, after);
    for (let k = 0; k < ids.length; k++) {
      const i = 3 * ids[k], o = 3 * k, area = Math.hypot(before[o], before[o + 1], before[o + 2]);
      if (!area) continue;
      const x = N[i] + (after[o] - before[o]) / area, y = N[i + 1] + (after[o + 1] - before[o + 1]) / area, z = N[i + 2] + (after[o + 2] - before[o + 2]) / area, l = Math.hypot(x, y, z) || 1;
      N[i] = x / l;
      N[i + 1] = y / l;
      N[i + 2] = z / l;
    }
    upload(normal, state.whole ? undefined : plan.ranges);
  }

  // While the arm is still on its way, or gives way to something else, the
  // hand is not where the dent is. Then the touch before may still be. A hand
  // that leaves in another space names the joint with the dent as its `frame`.
  function mark({ frame: bone, dent, weight = 1, under }, share) {
    const there = share * Math.max(0, 10 * Math.min(1, weight) - 9), left = share * Math.max(0, 1 - 10 * weight);
    // Glasses slip back while the hand is on its way.
    for (const { parts, share: own, frame = bone } of dent ?? []) for (const part of parts) if (part.front || there) apply(frame, part, (part.front ? share : there) * own);
    if (left && under) mark(under, left);
  }

  function press() {
    lift();
    for (const state of states.values()) state.rows.length = 0;
    if (!quiet) for (const hand of Object.values(shown.hands ?? {})) mark(hand, 1);
  }

  // Tells whether there was anything to take back.
  function lift() {
    let any = false;
    for (const state of states.values()) {
      if (!state.ids.length) continue;
      any = true;
      const { position, normal } = state.geometry.attributes, live = state.geometry === state.mesh.geometry;
      state.ids.forEach((i, k) => {
        state.known[i] = 0;
        if (live) for (let c = 0; c < 3; c++) {
          position.array[3 * i + c] = state.points[3 * k + c];
          normal.array[3 * i + c] = state.normals[3 * k + c];
        }
      });
      if (live) for (const ranges of state.ranges) for (const attribute of [position, normal]) upload(attribute, state.whole ? undefined : ranges);
      state.ranges.length = state.ids.length = state.points.length = state.normals.length = 0;
    }
    return any;
  }

  // Everything that writes to the same meshes lifts the dents first.
  for (const key of [figure, ...meshes]) dents.set(key, { lift, press });
  const { setPose, dispose } = figure;
  const posed = (entry, state) => {
    if (!quiet) {
      shown = entry ?? {};
      press();
    }
    return state;
  };
  figure.setPose = entry => posed(entry, setPose(entry));
  if (setPose.inSteps) figure.setPose.inSteps = function* (entry) { return posed(entry, yield* setPose.inSteps(entry)); };
  figure.dispose = () => {
    for (const free of owned.splice(0)) free();
    dispose();
  };
  // Measure and plan on the surfaces as they are before a hand presses in, and
  // leave the figure as it was.
  return {
    without(run) {
      quiet = true;
      try { return run(); } finally {
        quiet = false;
        figure.setPose(shown);
      }
    },
    // The same for work in short steps.
    * within(work) {
      let done = false, value;
      quiet = true;
      try {
        value = yield* work;
        done = true;
      } finally {
        quiet = false;
        if (!done) figure.setPose(shown);
      }
      yield* poseInSteps(figure, shown);
      return value;
    },
  };
}
