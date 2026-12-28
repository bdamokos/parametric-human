// The body of a top between the chest and its hem. As the trunk bends, cloth
// piles up on the short side and is drawn flat on the long one. It is solved at
// a few turns of the chest over the pelvis and blended between them.
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { finish, poseGrid } from '../shared/pose-grid.mjs';
import { coatSide, lapDrawn, lapShare, lapTaut } from '../shared/seated.mjs';
import { bake, bends, blur, cols, normals, trunkCrew, trunkSolver, turnsOf, wrap } from './trunk-solver.mjs';

const { smoothstep, clamp, lerp, DEG2RAD, RAD2DEG } = MathUtils;
const { PI, hypot, floor, ceil, min, max, abs, sqrt } = Math;
// Degrees of lean, twist and bend to the left.
const turns = [[-22, 0, 26, 52], [-36, 0, 36], [-26, 0, 26]];
const pitch = .012, groups = ['pelvis', 'spine_01', 'spine_02', 'spine_03'];
// What lies deeper than this behind the cloth is not part of its fall.
const tucked = [.035, .05];

// Which part of the trunk carries each joint. Legs count with the pelvis, and
// all that hangs from the chest with the chest.
const carrier = ({ name }) => /^(root|pelvis|thigh|calf|foot|toe|ball)/.test(name) ? 0 : max(1, groups.indexOf(name)) + 2 * (groups.indexOf(name) < 0);
const isArm = ({ name }) => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(name);

// The trunk as a pose bends it: the skinning matrix of each group at rest and
// after every step of the bend.
function trunkRig({ skeleton, bones }, shares) {
  const at = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert());
  const joints = groups.map(at), one = new Vector3(1, 1, 1), whole = new Quaternion(), angles = new Euler();
  return ([lean, twist, side]) => {
    const out = new Float64Array(16 * groups.length * (bends + 1));
    for (let k = 0; k <= bends; k++) {
      const share = k / bends;
      whole.setFromEuler(angles.set(share * lean * DEG2RAD, share * twist * DEG2RAD, -share * side * DEG2RAD, 'XYZ'));
      let last = new Matrix4();
      groups.forEach((_, i) => {
        if (i) {
          const turn = new Quaternion().slerp(whole, shares[i - 1]), from = joints[i];
          last = new Matrix4().compose(from.clone().applyMatrix4(last), turn, one).multiply(new Matrix4().makeTranslation(-from.x, -from.y, -from.z));
        }
        out.set(last.elements, 16 * (k * groups.length + i));
      });
    }
    return out;
  };
}

// A layer of clothes or skin as a tube about an upright axis: how far it
// reaches at each turn and height, and what carries it there.
function* tube(meshes, { top, bottom, axis, rows, outer = true }) {
  const size = cols * (rows + 1), reach = new Float64Array(size), skin = new Float64Array(groups.length * size), stitches = [], halves = new Float64Array(2 * size);
  for (const { points, attributes: { skinIndex, skinWeight }, owner, arm } of meshes) for (let i = 0; i < points.length / 3; i++) {
    if (!(i % 8192)) yield;
    const y = points[3 * i + 1];
    if (y > top + pitch || y < bottom - pitch) continue;
    const share = new Float64Array(groups.length);
    let sleeve = 0;
    for (let j = 0; j < 4; j++) {
      const b = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (arm[b]) sleeve += w;
      share[owner[b]] += w;
    }
    if (sleeve > .3) continue;
    const r = clamp(Math.round((top - y) / pitch), 0, rows), x = points[3 * i], z = points[3 * i + 2] - axis;
    const turn = Math.atan2(x, z) / (2 * PI) * cols, c = Math.round(turn), j = r * cols + wrap(c), d = hypot(x, z), half = 2 * j + (turn > c);
    stitches.push([j, d]);
    halves[half] = max(halves[half], d);
    if (d <= reach[j]) continue;
    reach[j] = d;
    skin.set(share, groups.length * j);
  }
  yield;
  // Fill what no stitch fell into, first around and then along.
  const outmost = reach.slice(), full = [];
  // Cloth passes through the middle of its outer face, or round a hip the net
  // would lie well outside it.
  if (outer) for (let j = 0; j < size; j++) if (halves[2 * j] && halves[2 * j + 1]) reach[j] = .5 * (halves[2 * j] + halves[2 * j + 1]);
  for (let r = 0; r <= rows; r++) {
    const row = reach.slice(r * cols, (r + 1) * cols);
    if (row.filter(Boolean).length < 9) continue;
    full.push(r);
    for (let c = 0; c < cols; c++) if (!row[c]) {
      let a = 1, b = 1;
      while (!row[wrap(c - a)]) a++;
      while (!row[wrap(c + b)]) b++;
      const j = r * cols + c, l = r * cols + wrap(c - a), k = r * cols + wrap(c + b), t = a / (a + b);
      reach[j] = lerp(row[wrap(c - a)], row[wrap(c + b)], t);
      // Cloth does not catch on the gap between the legs.
      if (a + b > 4 && r && reach[j - cols]) reach[j] = min(reach[j], reach[j - cols]);
      for (let g = 0; g < groups.length; g++) skin[groups.length * j + g] = lerp(skin[groups.length * l + g], skin[groups.length * k + g], t);
    }
  }
  if (!full.length) return null;
  for (let r = 0; r <= rows; r++) if (!full.includes(r)) {
    const near = full.reduce((m, f) => abs(f - r) < abs(m - r) ? f : m);
    reach.copyWithin(r * cols, near * cols, (near + 1) * cols);
    skin.copyWithin(r * cols * groups.length, near * cols * groups.length, (near + 1) * cols * groups.length);
  }
  // A bin that caught only the lining, or the far side of a thigh, would leave
  // a dent.
  for (const pick of [max, min]) {
    const old = reach.slice();
    for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) for (let u = -1; u < 2; u++) for (let v = -1; v < 2; v++) {
      reach[r * cols + c] = pick(reach[r * cols + c], old[clamp(r + u, 0, rows) * cols + wrap(c + v)]);
    }
  }
  yield;
  const sharp = reach.slice();
  blur(reach, 1, rows, outer ? 1 : 2);
  // Belt loops and pockets stand out from what cloth is laid over, so they stay.
  if (!outer) for (let j = 0; j < size; j++) reach[j] = max(reach[j], sharp[j]);
  // Neighbours share their carriers, or the tube would bend at a corner.
  blur(skin, groups.length, rows, 10);
  yield;
  // How far the lining and the pockets lie behind the outer face.
  const depth = new Float64Array(size);
  for (const [j, d] of stitches) if (outmost[j] - d < tucked[0]) depth[j] = max(depth[j], reach[j] - d);
  const points = new Float64Array(3 * size);
  for (let j = 0; j < size; j++) {
    const a = 2 * PI * (j % cols) / cols;
    points[3 * j] = reach[j] * Math.sin(a); points[3 * j + 1] = top - floor(j / cols) * pitch; points[3 * j + 2] = axis + reach[j] * Math.cos(a);
  }
  return { points, skin, reach, outmost, depth };
}

// Threads along, around and across the net. Each has a range of lengths that
// it leaves alone, and how firmly it holds on to either end of it.
function weave(points, free, rows, stiff) {
  const ends = [], limits = [], span = (a, b) => hypot(points[3 * a] - points[3 * b], points[3 * a + 1] - points[3 * b + 1], points[3 * a + 2] - points[3 * b + 2]);
  const link = (a, b, least, most, squash, stretch) => {
    const w = free[a] + free[b], length = span(a, b);
    if (!w) return;
    ends.push(3 * a, 3 * b);
    limits.push(length * least, length * most, squash, stretch, free[a] / w, free[b] / w);
  };
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    const j = r * cols + c, at = (u, v) => u * cols + wrap(v);
    link(j, at(r, c + 1), 1, 1.02, .5, .9);
    link(j, at(r, c + 2), .97, 9, stiff, 0);
    if (r < rows) {
      link(j, at(r + 1, c), 1, 1.02, .5, .9);
      link(j, at(r + 1, c + 1), .98, 1.05, .15, .3);
      link(at(r, c + 1), at(r + 1, c), .98, 1.05, .15, .3);
    }
    if (r < rows - 1) link(j, at(r + 2, c), .97, 9, stiff, 0);
  }
  return { ends: Int32Array.from(ends), limits: Float64Array.from(limits) };
}

export function* trunkFit(figure, levels, { belt, top, grips, half, stiff, calmed, heavy, shares, beneath }) {
  const { skeleton, bones } = figure, owner = skeleton.bones.map(carrier), arm = skeleton.bones.map(isArm);
  const read = mesh => ({ points: mesh.material.name === 'Human_skin' ? fittedPositions(mesh) : mesh.geometry.attributes.position.array.slice(), attributes: mesh.geometry.attributes, owner, arm });
  const cut = levels.map(meshes => meshes.map(mesh => ({ mesh, ...read(mesh), lit: mesh.geometry.attributes.normal.array.slice() })));
  let hem = top, depth = 0, count = 0;
  for (const { points } of cut[0]) for (let i = 0; i < points.length; i += 3) {
    if (points[i + 1] > top) continue;
    hem = min(hem, points[i + 1]);
    depth += points[i + 2];
    count++;
  }
  const rows = ceil((top - hem) / pitch), size = cols * (rows + 1), place = { top, bottom: hem, axis: depth / count, rows };
  yield;
  const cloth = yield* tube(cut[0], place), body = yield* tube(beneath.map(read), { ...place, outer: false });
  // Where a hem is tucked in on one side only, the waistband holds it there.
  const at = turn => cloth.reach[clamp(Math.round((top - belt) / pitch), 0, rows) * cols + wrap(turn * cols / 4)];
  const [across, deep] = [(at(1) + at(3)) / 2, (at(0) + at(2)) / 2];
  const held = (x, y, z, low, high) => half ? half.held(Math.atan2(x / across, (z - place.axis) / deep)) * (1 - smoothstep(y - belt, low, high)) : 0;
  const { points } = cloth, free = Float64Array.from({ length: size }, (_, j) => {
    const down = floor(j / cols) * pitch, up = top - hem - down;
    return smoothstep(down, .015, .075) * (grips ? smoothstep(up, grips, grips + .03) : 1) * (1 - held(...points.subarray(3 * j, 3 * j + 3), .012, .042));
  });
  // Cloth keeps the distance it was cut with, up to the thickness of its layers.
  const room = Float64Array.from(cloth.reach, (d, j) => {
    const r = floor(j / cols);
    let thick = .005;
    for (let u = max(0, r - 1); u <= min(rows, r + 1); u++) for (let v = -1; v < 2; v++) thick = max(thick, cloth.depth[u * cols + wrap(j + v)]);
    return clamp(d - body.reach[j], .002, thick + (heavy ? .006 : .003));
  });
  // How far down its column each node lies.
  const run = new Float64Array(size);
  for (let j = cols; j < size; j++) run[j] = run[j - cols] + hypot(...[0, 1, 2].map(a => points[3 * j + a] - points[3 * (j - cols) + a]));
  yield;
  const flat = new Float64Array(9 * size), rig = trunkRig(figure, shares);
  normals(points, rows, new Float64Array(3 * size), flat);
  const net = { points, skin: cloth.skin, body: { points: body.points, skin: body.skin }, free, ...weave(points, free, rows, stiff), rows, room, run, heavy, ground: grips ? hem + grips - .008 : -Infinity, flat, calmed };

  // Each stitch takes the turn of the net around it.
  yield;
  const parts = [];
  for (const meshes of cut) {
    const list = [];
    for (const mesh of meshes) {
      list.push(bound(mesh));
      yield;
    }
    parts.push(list);
  }
  function bound({ mesh, points, attributes: { skinIndex, skinWeight }, lit }) {
    const ids = [], node = [], off = [], fade = [];
    for (let i = 0; i < points.length / 3; i++) {
      const v = (top - points[3 * i + 1]) / pitch;
      if (v <= 1) continue;
      let sleeve = 0;
      for (let j = 0; j < 4; j++) if (arm[skinIndex.getComponent(i, j)]) sleeve += skinWeight.getComponent(i, j);
      const x = points[3 * i], z = points[3 * i + 2] - place.axis, u = Math.atan2(x, z) / (2 * PI) * cols, c = Math.round(u), r = Math.round(v);
      // What is tucked in deep behind the cloth stays with the body.
      const behind = cloth.outmost[clamp(r, 0, rows) * cols + wrap(c)] - hypot(x, z);
      const w = smoothstep(v * pitch, .012, .05) * (1 - smoothstep(sleeve, 0, .3)) * (1 - smoothstep(behind, ...tucked.map(d => d + (heavy ? .02 : 0))))
        * (grips ? smoothstep(points[3 * i + 1] - hem, .002, .018) : 1) * (1 - held(x, points[3 * i + 1], points[3 * i + 2], .002, .018));
      if (!w) continue;
      node.push(r, c);
      off.push(u - c, v - r);
      ids.push(i);
      fade.push(w);
    }
    // The stitches as they were cut, one after the other.
    const of = (Type, n, read) => Type.from({ length: n * ids.length }, (_, k) => read(ids[floor(k / n)], k % n));
    return { mesh, ids: Uint32Array.from(ids), stitches: { rest: of(Float32Array, 3, (i, a) => points[3 * i + a]), lit: of(Float32Array, 3, (i, a) => lit[3 * i + a]),
      node: Int32Array.from(node), off: Float64Array.from(off), fade: Float64Array.from(fade),
      owner: of(Uint8Array, 4, (i, j) => owner[skinIndex.getComponent(i, j)]), weight: of(Float32Array, 4, (i, j) => skinWeight.getComponent(i, j)) } };
  }

  // How far one bend carries the stitches, by level.
  function* solve(angles) {
    if (!angles.some(Boolean)) return null;
    const matrices = rig(angles), level = wanted;
    let bent = yield* trunkCrew.ask({ net, matrices, parts: parts[level].map(part => part.stitches) });
    const moved = [];
    if (bent) moved[level] = bent.moved;
    else {
      const solver = trunkSolver(net, matrices);
      for (let k = 0; k < solver.steps; k++) {
        solver.advance(k);
        if (k % 6 === 5) yield;
      }
      const shape = solver.press();
      bent = { shape, turned: turnsOf(net, shape) };
    }
    const { shape, turned } = bent, last = matrices.slice(-16 * groups.length);
    function* lay(level) {
      const out = [];
      for (const { stitches } of parts[level]) {
        const n = stitches.fade.length, to = new Float32Array(6 * n);
        for (let v = 0; v < n; v += 4000) {
          yield;
          bake(net, stitches, { shape, turned }, last, to, v, min(n, v + 4000));
        }
        out.push(to);
      }
      moved[level] = out;
    }
    const at = level => {
      if (!moved[level]) finish(lay(level));
      return moved[level];
    };
    if (!moved[level]) yield* lay(level);
    return at;
  }
  let wanted = 0;
  const grid = poseGrid(turns, solve, { simplex: true, snap: .06 });

  const chest = skeleton.bones.indexOf(bones.spine_03), pelvis = skeleton.bones.indexOf(bones.pelvis);
  const m = new Matrix4(), n = new Matrix4(), turn = new Euler(), knee = new Vector3(), hip = new Vector3();
  const laid = [null, null];
  // The bend of the present pose against the pelvis.
  function bend() {
    m.multiplyMatrices(bones.pelvis.matrixWorld, skeleton.boneInverses[pelvis]).invert();
    n.multiplyMatrices(bones.spine_03.matrixWorld, skeleton.boneInverses[chest]).premultiply(m);
    turn.setFromRotationMatrix(n.extractRotation(n), 'XYZ');
    return [turn.x, turn.y, -turn.z].map(v => Math.round(v * RAD2DEG * 1e4) / 1e4);
  }
  return {
    // Ask for the folds of the present pose without laying them.
    ask(level) {
      wanted = level;
      grid.around(bend(), () => {});
    },
    // Solve every bend and turn in short steps, the slightest first.
    ahead(level) {
      wanted = level;
      return grid.ahead([0, 0, 0]);
    },
    release(level) {
      for (const { position, normal, ids, saved } of laid[level] ?? []) {
        for (let v = 0, k = 0; v < ids.length; v++) for (const { array } of [position, normal]) for (let a = 0; a < 3; a++) array[3 * ids[v] + a] = saved[k++];
        position.needsUpdate = normal.needsUpdate = true;
      }
      laid[level] = null;
    },
    // Lay them, one piece of cloth at a time.
    * hang(level) {
      wanted = level;
      const shapes = [], bent = bend(), taut = lapDrawn(bent[0]);
      grid.around(bent, (corner, weight) => { if (corner) shapes.push([corner(level), weight]); });
      if (!shapes.length) return;
      // Over a lap the cloth lies as it was solved there.
      const raise = max(...['l', 'r'].map(s => {
        hip.setFromMatrixPosition(bones['thigh_' + s].matrixWorld).applyMatrix4(m);
        knee.setFromMatrixPosition(bones['calf_' + s].matrixWorld).applyMatrix4(m).sub(hip);
        return Math.atan2(knee.z, -knee.y) * RAD2DEG;
      })), lap = smoothstep(raise, 20, 60);
      laid[level] = [];
      for (const [part, { mesh, ids, stitches: { rest } }] of parts[level].entries()) {
        if (part) yield;
        const { position, normal } = mesh.geometry.attributes, p = position.array, l = normal.array, saved = new Float32Array(6 * ids.length);
        for (let v = 0, k = 0; v < ids.length; v++, k += 6) {
          const i = 3 * ids[v], high = rest[3 * v + 1] - belt, back = place.axis - (heavy ? coatSide : 0) - rest[3 * v + 2], keep = lap ? 1 - lap * lapShare(high, back, heavy ? 1 - smoothstep(high, .1, .3) : undefined) * (1 - taut * lapTaut(high, back)) : 1;
          for (let a = 0; a < 3; a++) { saved[k + a] = p[i + a]; saved[k + 3 + a] = l[i + a]; }
          for (const [moved, weight] of shapes) {
            const w = keep * weight, d = moved[part];
            for (let a = 0; a < 3; a++) { p[i + a] += w * d[k + a]; l[i + a] += w * d[k + 3 + a]; }
          }
          const scale = 1 / (sqrt(l[i] * l[i] + l[i + 1] * l[i + 1] + l[i + 2] * l[i + 2]) || 1);
          l[i] *= scale; l[i + 1] *= scale; l[i + 2] *= scale;
        }
        position.needsUpdate = normal.needsUpdate = true;
        laid[level].push({ position, normal, ids, saved });
      }
    },
  };
}
