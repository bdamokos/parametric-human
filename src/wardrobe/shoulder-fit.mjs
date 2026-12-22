import { MathUtils, Matrix4, Triangle, Vector3 } from 'three';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { poseGrid } from '../shared/pose-grid.mjs';
import { shoulderPose } from './shoulder-pose.mjs';
import { around, face, pick, shoulderShell, skinned } from './shoulder-shell.mjs';

const { smoothstep, clamp } = MathUtils;
const { min, max, abs, floor, round, sign, hypot } = Math;

// Turns of the arm at which the cloth is solved, in degrees: its direction on
// the chart of shoulder-pose.mjs and its twist.
const steps = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);
const axes = [steps(-110, 110, 22), steps(-132, 110, 22), steps(0, 330, 30)];
// An arm cannot cross the chest or the face any further than this, nor turn
// out further when it is up there. A turn beyond it borrows the cloth of the
// nearest one that can be reached. The chart of the left arm is mirrored.
function reachable([x, y, twist], left) {
  const across = left ? -x : x, out = left ? (360 - twist) % 360 : twist;
  const most = across > 0 && across + y > 60 && out < 180 ? min(out, 70) : out, reach = min(across, 36 + .5 * (66 - y));
  return left ? [-reach, y, 360 - most] : [reach, y, most];
}

// Cloth shared by the chest and an arm turned right round vanishes in the
// blend between the two. Let the helper that takes half of the turn carry
// what they share. For a small turn it is the same as their average.
function ease({ skinIndex, skinWeight }, joints) {
  const near = joints.map(b => /^(spine|clavicle)_/.test(b.name)), sides = ['l', 'r'].map(side =>
    ['upperarm_', 'upperarm_half_'].map(name => joints.findIndex(b => b.name === name + side)));
  for (let i = 0; i < skinIndex.count; i++) for (const [arm, half] of sides) {
    const id = [0, 1, 2, 3].map(j => skinIndex.getComponent(i, j)), w = [0, 1, 2, 3].map(j => skinWeight.getComponent(i, j));
    const a = id.findIndex((b, j) => b === arm && w[j]);
    let h = id.findIndex((b, j) => b === half && w[j]);
    if (h < 0) h = w.indexOf(0);
    if (half < 0 || a < 0 || h < 0) continue;
    const held = w.reduce((sum, v, j) => sum + (near[id[j]] ? v : 0), 0), share = min(held, w[a]), given = share - share / (1 + share / .2);
    if (!given) continue;
    for (let j = 0; j < 4; j++) if (near[id[j]]) w[j] *= 1 - given / held;
    w[a] -= given;
    w[h] += 2 * given;
    skinIndex.setComponent(i, h, half);
    skinWeight.setXYZW(i, ...w);
  }
  skinIndex.needsUpdate = skinWeight.needsUpdate = true;
}

// A frame at each stitch of a sheet: how it runs along two directions of the
// cut, and its normal. A point of any layer is told by its place in the frames
// around it, so all that is sewn to the sheet is carried in its order.
function frames(points, index) {
  const count = points.length / 3, near = around(index, count), normal = face(points, index, new Float64Array(3 * count));
  const first = new Float64Array(3 * count), second = new Float64Array(3 * count), starts = new Uint32Array(count + 1), to = [], along = [], across = [];
  const n = new Vector3(), t = new Vector3(), b = new Vector3(), d = new Vector3();
  for (let v = 0; v < count; v++) {
    n.fromArray(normal, 3 * v);
    t.set(0, 1, 0).addScaledVector(n, -n.y);
    if (t.lengthSq() < .1) t.set(0, 0, 1).addScaledVector(n, -n.z);
    b.crossVectors(n, t.normalize());
    t.toArray(first, 3 * v);
    b.toArray(second, 3 * v);
    let xx = 1e-9, xy = 0, yy = 1e-9;
    const flat = near[v].map(j => {
      d.fromArray(points, 3 * j).sub(new Vector3().fromArray(points, 3 * v));
      const x = d.dot(t), y = d.dot(b);
      xx += x * x; xy += x * y; yy += y * y;
      return [j, x, y];
    });
    const det = xx * yy - xy * xy || 1e-12;
    for (const [j, x, y] of flat) { to.push(3 * j); along.push((yy * x - xy * y) / det); across.push((xx * y - xy * x) / det); }
    starts[v + 1] = to.length;
  }
  return { normal, first, second,
    // How a measure on the stitches changes along both directions.
    slope(values) {
      const out = new Float64Array(2 * count);
      for (let v = 0; v < count; v++) for (let e = starts[v]; e < starts[v + 1]; e++) {
        const d = values[to[e] / 3] - values[v];
        out[2 * v] += along[e] * d;
        out[2 * v + 1] += across[e] * d;
      }
      return out;
    },
    // The same directions on the sheet in another shape.
    of(shape) {
      const A = new Float64Array(3 * count), B = new Float64Array(3 * count), N = face(shape, index, new Float64Array(3 * count));
      for (let v = 0, k = 0; v < count; v++, k += 3) for (let e = starts[v]; e < starts[v + 1]; e++) for (let c = 0; c < 3; c++) {
        const d = shape[to[e] + c] - shape[k + c];
        A[k + c] += along[e] * d;
        B[k + c] += across[e] * d;
      }
      return { shape, A, B, N };
    },
  };
}

// The cloth of a top round each shoulder in a raised arm, solved at fixed
// turns of the shoulder as one sheet and blended between them. cut is that
// sheet, a plain net of the whole pattern. levels holds, for each level of
// detail, the shell and then every mesh sewn to it. grips tells that the hem stays on the waist.
export function shoulderFit(figure, { cut, skin, levels, fabric, belt, grips }) {
  const { bones, skeleton } = figure;
  // A hanging arm rests against the clothes as cut. Let it read them first.
  solveArmClearance(skeleton, { left: 0, right: 0 });
  for (const { attributes } of [cut, ...levels.flat().map(mesh => mesh.geometry)]) ease(attributes, skeleton.bones);
  // Patches are cut out when an arm is first raised. Measure the pattern
  // now, before any pose has moved it.
  const cuts = new Map(levels.flat().map(({ geometry: g }) => [g, { cut: g.attributes.position.array.slice(), lit: g.attributes.normal.array.slice() }]));
  const poses = ['l', 'r'].map(side => shoulderPose(figure, side));
  const share = ({ skinIndex, skinWeight }, i, name) => {
    let sum = 0;
    for (let j = 0; j < 4; j++) if (name.test(skeleton.bones[skinIndex.getComponent(i, j)].name)) sum += skinWeight.getComponent(i, j);
    return sum;
  };

  // One side of the net and of the skin under it, renumbered.
  function half({ position, index }, keep) {
    const ids = [], slot = new Int32Array(position.length / 3).fill(-1), faces = [];
    for (let k = 0; k < index.length; k += 3) {
      const ring = [index[k], index[k + 1], index[k + 2]];
      if (!ring.every(keep)) continue;
      for (const i of ring) { if (slot[i] < 0) slot[i] = ids.push(i) - 1; faces.push(slot[i]); }
    }
    return { ids, index: Uint32Array.from(faces) };
  }
  function net({ joint, along }) {
    const { attributes, inset } = cut, P = attributes.position.array, side = sign(joint.x), p = new Vector3();
    const down = i => p.fromArray(P, 3 * i).sub(joint).dot(along);
    const sheet = half({ position: P, index: cut.index }, i => side * P[3 * i] > -.03 && !(side * P[3 * i] > abs(joint.x) && down(i) > .27));
    // Where the hips are wide the side of the body lies as far out as the arm.
    const sleeved = i => smoothstep(share(attributes, i, /^(upperarm|lowerarm|hand)/), .3, .6);
    const points = pick(P, sheet.ids), low = belt + .001;
    // The collar and the waistband stay where they are sewn.
    // A shaped neckline draws the rows beside it together.
    const rim = sheet.ids.filter(i => inset[i] < .001 && P[3 * i + 1] > joint.y - .2);
    const deep = Float64Array.from(sheet.ids, i => inset[i] > .12 ? inset[i] : rim.reduce((least, j) => min(least, hypot(P[3 * i] - P[3 * j], P[3 * i + 1] - P[3 * j + 1], P[3 * i + 2] - P[3 * j + 2])), inset[i]));
    const tight = Float64Array.from(sheet.ids, (i, n) => smoothstep(inset[i] - deep[n], .01, .03));
    const collar = Float64Array.from(sheet.ids, (i, n) => P[3 * i + 1] > joint.y - .2 && side * P[3 * i] < abs(joint.x) ? 1 - smoothstep(deep[n], .008, .055) : 0);
    // The hem of a short sleeve stays round the arm.
    const end = min(.24, sheet.ids.reduce((far, i) => sleeved(i) > .5 ? max(far, down(i)) : far, 0) - .02);
    const hold = Float64Array.from(sheet.ids, (i, n) => {
      const x = side * P[3 * i], y = P[3 * i + 1];
      let h = max(1 - smoothstep(x, 0, .06), .99 * collar[n]);
      if (y < belt + .1 && x < 1.4 * abs(joint.x)) h = max(h, grips ? 1 - smoothstep(y - belt, .02, .06) : .15);
      if (x > .9 * abs(joint.x)) h = max(h, sleeved(i) * smoothstep(down(i), end - .08, end));
      return h;
    });
    // The cloth of the side panel from the waist up to the armpit.
    const pit = joint.y - .13, foot = grips ? 0 : .6;
    const lift = Float64Array.from(sheet.ids, i => {
      const x = side * P[3 * i], y = P[3 * i + 1];
      return y > pit ? 0 : (1 - sleeved(i)) * smoothstep(x, .02, .13) * (foot + (1 - foot) * min(1, max(0, y - belt) / (pit - .03 - belt)));
    });
    const flesh = skin.points, body = half({ position: flesh, index: skin.index }, i => side * flesh[3 * i] > -.05 && flesh[3 * i + 1] > belt - .04
      && !share(skin.attributes, i, /^(hand|head)/) && !(side * flesh[3 * i] > abs(joint.x) && p.fromArray(flesh, 3 * i).sub(joint).dot(along) > .32));
    const carry = skinned(attributes, sheet.ids);
    const solve = shoulderShell({ points, index: sheet.index, skin: carry, hold, collar, lift, fabric,
      body: { points: pick(flesh, body.ids), normals: pick(skin.normals, body.ids), index: body.index, skin: skinned(skin.attributes, body.ids) } });
    const frame = frames(points, sheet.index);
    return { points, index: sheet.index, hold, carry, solve, low, frame, side, deep, tight, slope: frame.slope(deep) };
  }

  // Tie points of the cut to the net round them, given their normals.
  function tie(P, lit, { points, index, hold, low, side, deep, tight, slope, frame: { normal, first, second } }) {
    const beside = around(index, hold.length), step = new Int32Array(hold.length).fill(-1);
    const size = hold.length, reach = .05, cell = v => floor(v / reach) + 512, cells = new Map();
    for (let v = 0; v < size; v++) {
      const key = (cell(points[3 * v]) * 1024 + cell(points[3 * v + 1])) * 1024 + cell(points[3 * v + 2]);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(v);
    }
    const ids = [], starts = [0], near = [], w = [], place = [], held = [], fade = [], drop = [], band = [], shade = [], inner = [];
    for (let i = 0; i < P.length / 3; i++) {
      const x = P[3 * i], y = max(low, P[3 * i + 1]), z = P[3 * i + 2];
      if (side * x <= 0) continue;
      // What hangs below the net follows its hem, less and less. Both sides
      // share the middle, which stays.
      const keep = (1 - smoothstep(low - P[3 * i + 1], 0, .45)) * smoothstep(side * x, 0, .04);
      const found = [], [a, b, c] = [x, y, z].map(cell);
      // A hood stands further off.
      for (let far = 1; far < 3 && !(found.length > 9); far++) {
        found.length = 0;
        for (let u = a - far; u <= a + far; u++) for (let v = b - far; v <= b + far; v++) for (let t = c - far; t <= c + far; t++) for (const n of cells.get((u * 1024 + v) * 1024 + t) ?? []) {
          const d = hypot(points[3 * n] - x, points[3 * n + 1] - y, points[3 * n + 2] - z);
          if (d < far * reach) found.push([d, n]);
        }
      }
      if (found.length < 3 || !keep) continue;
      found.sort((p, q) => p[0] - q[0]);
      const o = 3 * found[0][1], off = (x - points[o]) * normal[o] + (y - points[o + 1]) * normal[o + 1] + (z - points[o + 2]) * normal[o + 2];
      // Only stitches a short way along the cloth, not the sleeve beside it.
      let reached = [found[0][1]];
      step[reached[0]] = i;
      const drawn = tight[o / 3], many = 10 + round(30 * max(drawn, smoothstep(abs(off), .015, .04)));
      for (let hop = 0; hop < (many > 10 ? 8 : 4); hop++) {
        const next = [];
        for (const n of reached) for (const m of beside[n]) if (step[m] !== i) { step[m] = i; next.push(m); }
        reached = next;
      }
      // The edge of a neckline is turned in and faces the other way.
      const edge = n => deep[n] < .09, ring = found.filter(([, n]) => step[n] === i && (edge(n) && edge(o / 3) || normal[3 * n] * normal[o] + normal[3 * n + 1] * normal[o + 1] + normal[3 * n + 2] * normal[o + 2] > .2)).slice(0, many)
        .map(([d, n]) => [max(0, d * d - off * off), n]);
      const far = ring.at(-1)[0] * 1.001 + 1e-9, begin = w.length;
      let total = 0, h = 0, inside = 0, loose = 0;
      for (const [d, n] of ring) { const e = (1 - d / far) ** 2; near.push(3 * n); w.push(e); total += e; h += e * hold[n]; }
      // Past the end of the net the nearest stitch is one that never moves.
      if (h / total > .999 || hold[o / 3] > .999) { near.length = w.length = begin; continue; }
      const lay = new Vector3();
      for (let e = begin; e < w.length; e++) {
        const k = near[e];
        w[e] /= total;
        loose += w[e] * tight[k / 3];
        const dx = x - points[k], dy = y - points[k + 1], dz = z - points[k + 2];
        for (const D of [first, second, normal]) place.push(dx * D[k] + dy * D[k + 1] + dz * D[k + 2]);
        inside += w[e] * (deep[k / 3] + slope[2 * k / 3] * place.at(-3) + slope[2 * k / 3 + 1] * place.at(-2));
        for (const [c, D] of [first, second, normal].entries()) lay.setComponent(c, lay.getComponent(c) + w[e] * (lit[3 * i] * D[k] + lit[3 * i + 1] * D[k + 1] + lit[3 * i + 2] * D[k + 2]));
      }
      lay.normalize();
      // What is sewn to the neckline or lies thick on the back, as a hood
      // does, moves along but does not tilt. A band that stands up from the
      // neckline goes with the neck.
      const worn = y > low + .2 ? smoothstep(inside, -.01, .04) * (1 - smoothstep(abs(off), .02, .045)) * (1 - smoothstep(loose, 0, .3)) : 1;
      ids.push(i); starts.push(w.length); held.push(h / total); fade.push(P[3 * i + 1] < low ? -keep : keep * worn); drop.push(smoothstep(low - P[3 * i + 1], 0, .03));
      band.push((1 - worn) * smoothstep(inside, -.09, -.03) * smoothstep(side * x, 0, .04)); shade.push(lay.x, lay.y, lay.z); inner.push(lay.z < 0 && inside < .09);
    }
    return { ids: Uint32Array.from(ids), starts: Uint32Array.from(starts), near: Uint32Array.from(near), w: Float64Array.from(w), place: Float64Array.from(place),
      held: Float64Array.from(held), fade: Float64Array.from(fade), drop: Float64Array.from(drop), band: Float64Array.from(band), shade: Float64Array.from(shade), inner: Uint8Array.from(inner), points: pick(P, ids), light: pick(lit, ids) };
  }
  // All meshes of a level tied to the net. The faces of the shell cut across
  // its curves, so what is sewn to the shell follows those faces.
  function ties(level, work) {
    const [shell, ...rest] = levels[level].map(mesh => {
      const { cut: P, lit } = cuts.get(mesh.geometry), part = tie(P, lit, work);
      return { mesh, ...part, carry: skinned(mesh.geometry.attributes, part.ids) };
    });
    // An edge that is turned in is sewn to the outside of the shell.
    if (shell.ids.length) for (const part of [shell, ...rest]) part.foot = feet(part, shell, work);
    return [shell, ...rest].filter(part => part.ids.length);
  }
  function feet(part, shell, work) {
    const { inner, mesh: { geometry: { index } } } = shell, { cut: P } = cuts.get(shell.mesh.geometry), slot = new Int32Array(P.length / 3).fill(-1);
    shell.ids.forEach((i, n) => { slot[i] = n; });
    // A face over the middle has corners that stay where they are.
    const still = [], corner = i => slot[i] < 0 ? slot[i] = shell.ids.length + still.push(i) - 1 : slot[i];
    const size = .02, near = .015, cell = v => floor(v / size) + 512, cells = new Map(), face = new Triangle(), p = new Vector3(), q = new Vector3(), best = new Vector3();
    const load = k => { for (const [j, name] of ['a', 'b', 'c'].entries()) face[name].fromArray(P, 3 * index.array[k + j]); };
    for (let k = 0; k < index.array.length; k += 3) {
      if (slot[index.array[k]] < 0 && slot[index.array[k + 1]] < 0 && slot[index.array[k + 2]] < 0) continue;
      if ([0, 1, 2].some(j => inner[slot[index.array[k + j]]])) continue;
      load(k);
      if (face.getArea() < 1e-9) continue;
      const [low, high] = [min, max].map(f => ['x', 'y', 'z'].map(a => cell(f(face.a[a], face.b[a], face.c[a]) + (f === min ? -near : near))));
      for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
        const key = (x * 1024 + y) * 1024 + z;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(k);
      }
    }
    const on = [], corners = [], shares = [], much = [], off = [];
    part.ids.forEach((_, n) => {
      p.fromArray(part.points, 3 * n);
      let least = near, found = -1;
      if (part !== shell || inner[n]) for (const k of cells.get((cell(p.x) * 1024 + cell(p.y)) * 1024 + cell(p.z)) ?? []) {
        load(k);
        const d = face.closestPointToPoint(p, q).distanceTo(p);
        if (d < least) { least = d; found = k; best.copy(q); }
      }
      if (found < 0) { on.push(9, 9, 9); corners.push(0, 0, 0); shares.push(0, 0, 0); much.push(0); off.push(0); return; }
      load(found);
      face.getBarycoord(best, q);
      on.push(best.x, best.y, best.z); corners.push(...[0, 1, 2].map(j => corner(index.array[found + j]))); shares.push(q.x, q.y, q.z); much.push(1 - smoothstep(least, .4 * near, near)); off.push(p.sub(best).dot(face.getNormal(q)));
    });
    return { ...tie(on, new Float64Array(on.length), work), corners, shares, much, off, still: pick(P, still), rest: skinned(shell.mesh.geometry.attributes, still) };
  }
  // Where the net puts the stitches tied to it.
  function lay({ ids, starts, near, w, place }, { shape, A, B, N }, out) {
    for (let n = 0, k = 0; n < ids.length; n++, k += 3) {
      let x = 0, y = 0, z = 0;
      for (let e = starts[n]; e < starts[n + 1]; e++) {
        const v = near[e], a = place[3 * e], b = place[3 * e + 1], c = place[3 * e + 2], s = w[e];
        x += s * (shape[v] + a * A[v] + b * B[v] + c * N[v]);
        y += s * (shape[v + 1] + a * A[v + 1] + b * B[v + 1] + c * N[v + 1]);
        z += s * (shape[v + 2] + a * A[v + 2] + b * B[v + 2] + c * N[v + 2]);
      }
      out[k] = x; out[k + 1] = y; out[k + 2] = z;
    }
    return out;
  }
  // How far each stitch goes from its skinned place, and how its normal turns.
  function bake(part, solved, plain, joints, points, skins) {
    const { ids, starts, near: ties, w, held, fade, drop, band, shade } = part, size = 3 * ids.length, out = new Float32Array(2 * size);
    const now = lay(part, solved, new Float64Array(size)), then = lay(part, plain, new Float64Array(size));
    const own = skins ?? part.carry(joints, part.points, new Float64Array(size)), light = skins ? part.light : part.carry(joints, part.light, new Float64Array(size), true);
    const { A, N } = solved, n = new Vector3();
    for (let v = 0, k = 0; v < ids.length; v++, k += 3) {
      const h = held[v], m = abs(fade[v]), below = fade[v] < 0, near = smoothstep(h, .75, 1);
      for (let c = 0; c < 3; c++) out[2 * k + c] = m * (now[k + c] - (below ? then[k + c] : own[k + c] + near * (then[k + c] - own[k + c])));
      if (below) {
        // Further down, all layers of the hem share one shift.
        for (let c = 0; drop[v] && c < 3; c++) {
          let shift = 0;
          for (let e = starts[v]; e < starts[v + 1]; e++) shift += w[e] * (solved.shape[ties[e] + c] - plain.shape[ties[e] + c]);
          out[2 * k + c] += drop[v] * (m * shift - out[2 * k + c]);
        }
        continue;
      }
      if (band[v]) for (let c = 0; c < 3; c++) {
        let shift = part.points[k + c] - own[k + c];
        for (let e = starts[v]; e < starts[v + 1]; e++) shift += w[e] * (solved.shape[ties[e] + c] - points[ties[e] + c]);
        out[2 * k + c] += band[v] * shift;
      }
      n.set(0, 0, 0);
      for (let e = starts[v]; e < starts[v + 1]; e++) {
        const j = ties[e], s = w[e];
        let ax = A[j], ay = A[j + 1], az = A[j + 2];
        const x = N[j], y = N[j + 1], z = N[j + 2], d = ax * x + ay * y + az * z, l = 1 / (hypot(ax - d * x, ay - d * y, az - d * z) || 1);
        ax = (ax - d * x) * l; ay = (ay - d * y) * l; az = (az - d * z) * l;
        const [a, b, c] = [shade[k], shade[k + 1], shade[k + 2]];
        n.x += s * (a * ax + b * (y * az - z * ay) + c * x); n.y += s * (a * ay + b * (z * ax - x * az) + c * y); n.z += s * (a * az + b * (x * ay - y * ax) + c * z);
      }
      n.normalize();
      const f = m * (1 - smoothstep(h, .6, 1));
      out[2 * k + 3] = f * (n.x - light[k]); out[2 * k + 4] = f * (n.y - light[k + 1]); out[2 * k + 5] = f * (n.z - light[k + 2]);
    }
    return { out, own };
  }
  // The moves of all meshes of a level.
  function bakeAll(parts, ...solved) {
    const moves = parts.map(part => bake(part, ...solved)), [top] = moves;
    if (!top) return [];
    const face = new Triangle(), up = new Vector3();
    moves.forEach(({ out, own: from }, n) => {
      const { foot } = parts[n];
      const { ids, corners, shares, much, off, still } = foot, shell = { own: new Float64Array(top.own.length + still.length), out: new Float64Array(top.out.length + 2 * still.length) };
      shell.own.set(top.own);
      shell.own.set(foot.rest(solved[2], still, new Float64Array(still.length)), top.own.length);
      shell.out.set(top.out);
      const mix = (from, row, n, c) => shares[3 * n] * from[row * corners[3 * n] + c] + shares[3 * n + 1] * from[row * corners[3 * n + 1] + c] + shares[3 * n + 2] * from[row * corners[3 * n + 2] + c];
      const own = Float64Array.from({ length: 3 * ids.length }, (_, k) => mix(shell.own, 3, ids[floor(k / 3)], k % 3)), smooth = bake(foot, ...solved, own).out;
      ids.forEach((n, v) => { for (let c = 0; c < 3; c++) out[6 * n + c] += much[n] * (mix(shell.out, 6, n, c) - smooth[6 * v + c]); });
      // In a crease it still lies as far from its face as in the cut, or nearly.
      off.forEach((d, n) => {
        if (!much[n]) return;
        for (const [j, name] of ['a', 'b', 'c'].entries()) for (let c = 0; c < 3; c++) face[name].setComponent(c, shell.own[3 * corners[3 * n + j] + c] + shell.out[6 * corners[3 * n + j] + c]);
        face.getNormal(up);
        let now = 0;
        for (let c = 0; c < 3; c++) now += up.getComponent(c) * (from[3 * n + c] + out[6 * n + c] - face.a.getComponent(c));
        const push = much[n] * (d > 0 ? max(0, .8 * d - now) : min(0, .8 * d - now));
        for (let c = 0; c < 3; c++) out[6 * n + c] += push * up.getComponent(c);
      });
    });
    return moves.map(({ out }) => out);
  }

  // What one arm moves: vertices of each mesh, and for every solved turn how
  // far each goes from its skinned place against the chest.
  function hold(side) {
    const source = poses[side], work = net(source), at = [0, 0, 0];
    const tied = levels.map(() => null), parts = levels.map(() => null);
    const reach = level => tied[level] ??= ties(level, work);
    let wanted = 0;
    const grid = poseGrid(axes, function* (corner) {
      // The arm goes up ahead of the body and outwards, as one lifts it.
      const { start } = source, end = reachable(corner, !side), spin = (end[2] - start[2] + 540) % 360 - 180;
      const way = part => source.turn([start[0] + part * (end[0] - start[0]), start[1] + part * (end[1] - start[1]), start[2] + part * spin]);
      // Where the cloth finds no room there, take it from a little earlier.
      let shape, far = 1;
      while (!(shape = yield* work.solve(part => source.frames(way(part * far)), far < .75))) far -= .08;
      const turn = way(far);
      const joints = source.frames(turn), solved = work.frame.of(shape), plain = work.frame.of(work.carry(joints, work.points, new Float64Array(shape.length))), moved = [];
      const read = level => moved[level] ??= bakeAll(reach(level), solved, plain, joints, work.points);
      read(wanted);
      return read;
    }, { period: [0, 0, 360], simplex: true });
    return {
      hang(level, lift, closed) {
        wanted = level;
        parts[level] ??= reach(level).map(({ mesh, ids }) => part(mesh, ids, true, source));
        const near = [];
        grid.around(source.read(at), (shape, weight) => near.push([shape(level), lift * weight]));
        parts[level].forEach((part, i) => part.hang(near.map(([shape, weight]) => [shape[i], weight]), closed));
      },
      release(level) { for (const part of parts[level] ?? []) part.release(); },
    };
  }

  // The turn of each joint against the chest in the present pose.
  const spins = new Float64Array(9 * skeleton.bones.length), fresh = new Uint8Array(skeleton.bones.length);
  const chest = skeleton.bones.indexOf(bones.spine_03), still = new Matrix4(), m = new Matrix4();
  function spin(b) {
    if (!fresh[b]) {
      fresh[b] = 1;
      const { elements: e } = m.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]).premultiply(still);
      for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) spins[9 * b + 3 * c + r] = e[4 * c + r];
    }
    return 9 * b;
  }
  // Hold a set of vertices, and store displacements against the chest in the
  // pattern by undoing the blend that will skin them. A shape lists for each
  // vertex how far it goes and, on a shaded part, how its normal changes.
  // On an arm closed at the elbow the forearm presses the side of the upper
  // sleeve that it lies on, and the cloth there gives way to it by half.
  function part(mesh, ids, shaded, { joint, along }) {
    const { geometry } = mesh;
    const { position, normal, skinIndex: { array: joints }, skinWeight: { array: weights } } = geometry.attributes;
    const saved = new Float32Array(3 * ids.length), light = shaded && new Float32Array(saved.length), row = shaded ? 6 : 3;
    // Four joints at most, and most of the cloth by the chest needs fewer.
    const starts = new Uint32Array(ids.length + 1), links = [], shares = [];
    ids.forEach((i, n) => {
      for (let j = 4 * i; j < 4 * i + 4; j++) if (weights[j]) { links.push(9 * joints[j]); shares.push(weights[j]); }
      starts[n + 1] = links.length;
    });
    const link = Uint16Array.from(links), share = Float64Array.from(shares), used = [...new Set(links)].map(b => b / 9);
    const D = new Float64Array(row * ids.length), at = new Vector3();
    const pressed = Float64Array.from(ids, i => {
      const down = at.fromArray(cuts.get(geometry).cut, 3 * i).sub(joint).dot(along);
      return smoothstep(down, .04, .12) * smoothstep(at.addScaledVector(along, -down).z, -.05, -.02);
    });
    function copy(from, to, back) {
      for (let n = 0, k = 0; n < ids.length; n++, k += 3) {
        const i = 3 * ids[n];
        if (back) { to[i] = from[k]; to[i + 1] = from[k + 1]; to[i + 2] = from[k + 2]; }
        else { to[k] = from[i]; to[k + 1] = from[i + 1]; to[k + 2] = from[i + 2]; }
      }
    }
    return {
      hang(near, closed) {
        const a = position.array, b = normal.array;
        copy(a, saved);
        if (shaded) copy(b, light);
        D.fill(0);
        for (const [S, w] of near) for (let k = 0; k < D.length; k++) D[k] += w * S[k];
        for (const b of used) spin(b);
        for (let n = 0, k = 0; n < ids.length; n++, k += row) {
          const x = D[k], y = D[k + 1], z = D[k + 2], keep = 1 - closed * pressed[n];
          if (!keep || !x && !y && !z) continue;
          let c0 = 0, c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0, c6 = 0, c7 = 0, c8 = 0;
          for (let j = starts[n]; j < starts[n + 1]; j++) {
            const w = share[j], s = link[j];
            c0 += w * spins[s]; c1 += w * spins[s + 1]; c2 += w * spins[s + 2];
            c3 += w * spins[s + 3]; c4 += w * spins[s + 4]; c5 += w * spins[s + 5];
            c6 += w * spins[s + 6]; c7 += w * spins[s + 7]; c8 += w * spins[s + 8];
          }
          const A = c4 * c8 - c5 * c7, B = c5 * c6 - c3 * c8, C = c3 * c7 - c4 * c6;
          const det = c0 * A + c1 * B + c2 * C, s = keep / (abs(det) < .004 ? .004 * (sign(det) || 1) : det);
          const E = c2 * c7 - c1 * c8, F = c0 * c8 - c2 * c6, G = c1 * c6 - c0 * c7;
          const H = c1 * c5 - c2 * c4, I = c2 * c3 - c0 * c5, J = c0 * c4 - c1 * c3, o = 3 * ids[n];
          a[o] += s * (A * x + B * y + C * z);
          a[o + 1] += s * (E * x + F * y + G * z);
          a[o + 2] += s * (H * x + I * y + J * z);
          if (!shaded) continue;
          const u = D[k + 3], v = D[k + 4], t = D[k + 5];
          b[o] += s * (A * u + B * v + C * t);
          b[o + 1] += s * (E * u + F * v + G * t);
          b[o + 2] += s * (H * u + I * v + J * t);
        }
        position.needsUpdate = true;
        if (shaded) normal.needsUpdate = true;
      },
      release() {
        copy(saved, position.array, true);
        position.needsUpdate = true;
        if (!shaded) return;
        copy(light, normal.array, true);
        normal.needsUpdate = true;
      },
    };
  }

  const arms = [], up = new Vector3(), along = new Vector3(), fore = new Vector3(), origin = new Vector3();
  const point = (out, name) => out.setFromMatrixPosition(bones[name].matrixWorld);
  const active = [[], []];
  return {
    // Cut out both armholes before an arm is first raised.
    *ahead() {
      for (const i of poses.keys()) {
        yield;
        arms[i] ??= hold(i);
      }
    },
    release(level) {
      for (const arm of active[level].reverse()) arm.release(level);
      active[level] = [];
    },
    hang(level) {
      still.multiplyMatrices(skeleton.bones[chest].matrixWorld, skeleton.boneInverses[chest]).invert();
      fresh.fill(0);
      point(up, 'neck_01').sub(point(origin, 'spine_01')).normalize();
      for (const [i, side] of ['l', 'r'].entries()) {
        const rise = up.dot(point(along, 'lowerarm_' + side).sub(point(origin, 'upperarm_' + side)).normalize());
        const lift = smoothstep(rise, -.86, -.42);
        if (!lift) continue;
        const arm = arms[i] ??= hold(i);
        point(fore, 'hand_' + side).sub(point(origin, 'lowerarm_' + side)).normalize();
        arm.hang(level, lift, .5 * smoothstep(-fore.dot(along), .5, .85));
        active[level].push(arm);
      }
    },
  };
}
