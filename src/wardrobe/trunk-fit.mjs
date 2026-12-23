// The body of a top between the chest and its hem. As the trunk bends, cloth
// piles up on the short side and is drawn flat on the long one. It is solved at
// a few turns of the chest over the pelvis and blended between them.
import { Euler, MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { poseGrid } from '../shared/pose-grid.mjs';

const { smoothstep, clamp, lerp, DEG2RAD, RAD2DEG } = MathUtils;
const { PI, hypot, floor, min, max, abs, sqrt } = Math;
// Degrees of lean, twist and bend to the left.
const turns = [[-22, 0, 26, 52], [-36, 0, 36], [-26, 0, 26]];
const cols = 64, pitch = .012, groups = ['pelvis', 'spine_01', 'spine_02', 'spine_03'];
// What lies deeper than this behind the cloth is not part of its fall.
const tucked = [.035, .05];
const wrap = c => (c % cols + cols) % cols;

// Which part of the trunk carries each joint. Legs count with the pelvis, and
// all that hangs from the chest with the chest.
const carrier = ({ name }) => /^(root|pelvis|thigh|calf|foot|toe|ball)/.test(name) ? 0 : max(1, groups.indexOf(name)) + 2 * (groups.indexOf(name) < 0);
const isArm = ({ name }) => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(name);

// The trunk bent as a pose bends it, as the skinning matrix of each group.
function trunkRig({ skeleton, bones }, shares) {
  const at = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert());
  const joints = groups.map(at), one = new Vector3(1, 1, 1), whole = new Quaternion(), angles = new Euler();
  return ([lean, twist, side], share = 1) => {
    whole.setFromEuler(angles.set(share * lean * DEG2RAD, share * twist * DEG2RAD, -share * side * DEG2RAD, 'XYZ'));
    let last = new Matrix4();
    return groups.map((_, i) => {
      if (!i) return last.elements;
      const turn = new Quaternion().slerp(whole, shares[i - 1]), from = joints[i];
      last = new Matrix4().compose(from.clone().applyMatrix4(last), turn, one).multiply(new Matrix4().makeTranslation(-from.x, -from.y, -from.z));
      return last.elements;
    });
  };
}

// Even out n values at every node with those of its neighbours.
function blur(array, n, rows, passes) {
  for (let pass = 0; pass < passes; pass++) {
    const old = array.slice(), at = (r, c, g) => old[n * (clamp(r, 0, rows) * cols + wrap(c)) + g];
    for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) for (let g = 0; g < n; g++) {
      array[n * (r * cols + c) + g] = .5 * at(r, c, g) + .125 * (at(r - 1, c, g) + at(r + 1, c, g) + at(r, c - 1, g) + at(r, c + 1, g));
    }
  }
}

// A layer of clothes or skin as a tube about an upright axis: how far it
// reaches at each turn and height, and what carries it there.
function tube(meshes, { top, bottom, axis, rows, outer = true }) {
  const size = cols * (rows + 1), reach = new Float64Array(size), skin = new Float64Array(groups.length * size), stitches = [], halves = new Float64Array(2 * size);
  for (const { points, attributes: { skinIndex, skinWeight }, owner, arm } of meshes) for (let i = 0; i < points.length / 3; i++) {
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
  const sharp = reach.slice();
  blur(reach, 1, rows, outer ? 1 : 2);
  // Belt loops and pockets stand out from what cloth is laid over, so they stay.
  if (!outer) for (let j = 0; j < size; j++) reach[j] = max(reach[j], sharp[j]);
  // Neighbours share their carriers, or the tube would bend at a corner.
  blur(skin, groups.length, rows, 10);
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

function carry({ points, skin }, set, out) {
  out.fill(0);
  for (let j = 0, i = 0; i < points.length; j += groups.length, i += 3) for (let g = 0; g < groups.length; g++) {
    const w = skin[j + g], e = set[g];
    if (!w) continue;
    for (let a = 0; a < 3; a++) out[i + a] += w * (e[a] * points[i] + e[4 + a] * points[i + 1] + e[8 + a] * points[i + 2] + e[12 + a]);
  }
  return out;
}

// Hang the columns of the net from their upper ends. Each keeps its length and
// slides along the body, so that its hem comes down where the body bends in
// and goes up where it bends out.
function slide(from, run, rows, out) {
  const at = (r, c) => 3 * (r * cols + c), step = [0, 0, 0];
  for (let c = 0; c < cols; c++) {
    for (let r = 0, k = 0, passed = 0, length = 0; r <= rows; r++) {
      const goal = run[r * cols + c];
      while (k < rows && passed + (length = hypot(...step.map((_, a) => step[a] = from[at(k + 1, c) + a] - from[at(k, c) + a]))) < goal) {
        passed += length;
        k++;
      }
      const t = (goal - passed) / (length || 1);
      for (let a = 0; a < 3; a++) out[at(r, c) + a] = from[at(k, c) + a] + t * step[a];
    }
  }
  return out;
}

// The outward normal at every node, and with a frame wanted, the turn of it.
function normals(points, rows, out, frame) {
  const size = points.length / 3;
  for (let j = 0; j < size; j++) {
    const r = floor(j / cols), c = j - r * cols, n = 3 * (max(0, r - 1) * cols + c), s = 3 * (min(rows, r + 1) * cols + c);
    const w = 3 * (r * cols + wrap(c - 1)), e = 3 * (r * cols + wrap(c + 1));
    let ax = points[e] - points[w], ay = points[e + 1] - points[w + 1], az = points[e + 2] - points[w + 2];
    const bx = points[n] - points[s], by = points[n + 1] - points[s + 1], bz = points[n + 2] - points[s + 2];
    let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
    const l = 1 / (hypot(x, y, z) || 1);
    x *= l; y *= l; z *= l;
    out[3 * j] = x; out[3 * j + 1] = y; out[3 * j + 2] = z;
    if (!frame) continue;
    const m = 1 / (hypot(ax, ay, az) || 1);
    ax *= m; ay *= m; az *= m;
    frame.set([ax, ay, az, x, y, z, y * az - z * ay, z * ax - x * az, x * ay - y * ax], 9 * j);
  }
  return out;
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

const bends = 40, falls = 120, rate = 300;
function* settle({ points, free, links: { ends, limits }, rows, cloth, body, room, rig, run, heavy, floor: ground }, angles) {
  const count = points.length, size = count / 3, now = carry(cloth, rig(angles, 0), new Float64Array(count)), home = now.slice(), last = now.slice();
  const wall = new Float64Array(count), out = new Float64Array(count), old = new Float64Array(count), speed = new Float64Array(count);
  const near = Int32Array.from({ length: size }, (_, j) => j), g = 5 / rate ** 2, rub = .8, drag = Math.exp(-6 / rate), most = 1.2 / rate;
  // A hem that is not held slides along with the rest.
  const lie = set => ground > -Infinity ? carry(cloth, set, home) : slide(carry(cloth, set, old), run, rows, home);
  const away = (x, y, z, n) => (x - wall[3 * n]) ** 2 + (y - wall[3 * n + 1]) ** 2 + (z - wall[3 * n + 2]) ** 2;
  // Stay clear of the body at the nearest of its nodes, found anew from where it
  // was a moment ago.
  function clear(seek, rubs) {
    for (let j = 0, i = 0; j < size; j++, i += 3) if (free[j]) {
      // A band at the hem holds up what falls on it.
      if (now[i + 1] < ground) now[i + 1] = ground;
      const X = now[i], Y = now[i + 1], Z = now[i + 2];
      let at = near[j];
      for (let tries = seek ? 3 : 0, d = tries && away(X, Y, Z, at); tries--;) {
        const r = floor(at / cols), c = at - r * cols;
        let best = at;
        for (let side = 0; side < 4; side++) {
          const n = side === 0 ? (r ? at - cols : at) : side === 1 ? (r < rows ? at + cols : at)
            : r * cols + (side === 2 ? c + cols - 1 : c + 1) % cols, e = away(X, Y, Z, n);
          if (e < d) { d = e; best = n; }
        }
        if (best === at) break;
        at = best;
      }
      near[j] = at;
      const q = 3 * at, depth = room[j] - (X - wall[q]) * out[q] - (Y - wall[q + 1]) * out[q + 1] - (Z - wall[q + 2]) * out[q + 2];
      if (depth <= 0) continue;
      now[i] += depth * out[q]; now[i + 1] += depth * out[q + 1]; now[i + 2] += depth * out[q + 2];
      if (!rubs) continue;
      const u = now[i] - old[i], v = now[i + 1] - old[i + 1], w = now[i + 2] - old[i + 2], along = u * out[q] + v * out[q + 1] + w * out[q + 2];
      const x = u - along * out[q], y = v - along * out[q + 1], z = w - along * out[q + 2], hold = min(1, rub * depth / (sqrt(x * x + y * y + z * z) + 1e-9));
      now[i] -= hold * x; now[i + 1] -= hold * y; now[i + 2] -= hold * z;
    }
  }
  for (let k = 0; k < bends + falls; k++) {
    const falling = k >= bends, passes = falling ? 2 : 4;
    if (!falling) {
      const set = rig(angles, (k + 1) / bends);
      last.set(home);
      lie(set);
      normals(carry(body, set, wall), rows, out);
      for (let i = 0; i < count; i++) now[i] += home[i] - last[i];
    }
    old.set(now);
    for (let j = 0, i = 0; j < size; j++, i += 3) {
      const f = free[j], hold = f ? .15 * (1 - f) : 1;
      for (let a = 0; a < 3; a++) {
        if (f && falling) now[i + a] += f * clamp(drag * speed[i + a], -most, most) - (a === 1 ? f * g : 0);
        now[i + a] += hold * (home[i + a] - now[i + a]);
      }
    }
    for (let pass = 0; pass < passes; pass++) {
      // Work around the cloth both ways in turn, or it creeps to one side.
      const total = ends.length / 2, back = k + pass & 1;
      for (let n = 0; n < total; n++) {
        const e = back ? total - 1 - n : n, l = 6 * e, a = ends[2 * e], b = ends[2 * e + 1];
        const x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], length = sqrt(x * x + y * y + z * z);
        const over = length > limits[l + 1] ? limits[l + 3] * (length - limits[l + 1]) : length < limits[l] ? limits[l + 2] * (length - limits[l]) : 0;
        if (!over) continue;
        const w = over / length, wa = w * limits[l + 4], wb = w * limits[l + 5];
        now[a] += wa * x; now[a + 1] += wa * y; now[a + 2] += wa * z;
        now[b] -= wb * x; now[b + 1] -= wb * y; now[b + 2] -= wb * z;
      }
      clear(!pass, falling);
    }
    for (let i = 0; i < count; i++) speed[i] = now[i] - old[i];
    if (k % 6 === 5) yield;
  }
  // Heavy cloth makes no small folds.
  for (let i = 0; i < count; i++) now[i] -= home[i];
  blur(now, 3, rows, heavy);
  for (let i = 0; i < count; i++) now[i] += home[i];
  clear(true, false);
  return now;
}

export function trunkFit(figure, levels, { belt, top, grips, stiff, calmed, heavy, shares, beneath }) {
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
  const rows = Math.ceil((top - hem) / pitch), size = cols * (rows + 1), place = { top, bottom: hem, axis: depth / count, rows };
  const cloth = tube(cut[0], place), body = tube(beneath.map(read), { ...place, outer: false });
  const { points } = cloth, free = Float64Array.from({ length: size }, (_, j) => {
    const down = floor(j / cols) * pitch, up = top - hem - down;
    return smoothstep(down, .015, .075) * (grips ? smoothstep(up, grips, grips + .03) : 1);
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
  const net = { points, free, links: weave(points, free, rows, stiff), rows, cloth, body, room, rig: trunkRig(figure, shares), run, heavy, floor: grips ? hem + grips - .008 : -Infinity };

  // Each stitch takes the turn of the net around it. Three by three nodes
  // carry it, so that a coarse net leaves no corners in the cloth.
  const spline = t => [.5 * (.5 - t) ** 2, .75 - t * t, .5 * (.5 + t) ** 2];
  const parts = cut.map(meshes => meshes.map(({ mesh, points, attributes: { skinIndex, skinWeight }, lit }) => {
    const ids = [], near = [], share = [], fade = [];
    for (let i = 0; i < points.length / 3; i++) {
      const v = (top - points[3 * i + 1]) / pitch;
      if (v <= 1) continue;
      let sleeve = 0;
      for (let j = 0; j < 4; j++) if (arm[skinIndex.getComponent(i, j)]) sleeve += skinWeight.getComponent(i, j);
      const x = points[3 * i], z = points[3 * i + 2] - place.axis, u = Math.atan2(x, z) / (2 * PI) * cols, c = Math.round(u), r = Math.round(v);
      // What is tucked in deep behind the cloth stays with the body.
      const behind = cloth.outmost[clamp(r, 0, rows) * cols + wrap(c)] - hypot(x, z);
      const w = smoothstep(v * pitch, .012, .05) * (1 - smoothstep(sleeve, 0, .3)) * (1 - smoothstep(behind, ...tucked.map(d => d + (heavy ? .02 : 0))))
        * (grips ? smoothstep(points[3 * i + 1] - hem, .002, .018) : 1);
      if (!w) continue;
      const a = spline(u - c), b = spline(v - r);
      for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
        near.push(clamp(r + y - 1, 0, rows) * cols + wrap(c + x - 1));
        share.push(a[x] * b[y]);
      }
      ids.push(i);
      fade.push(w);
    }
    return { mesh, ids: Uint32Array.from(ids), near: Uint32Array.from(near), share: Float64Array.from(share), fade, points, lit };
  }));
  const flat = new Float64Array(9 * size);
  normals(points, rows, new Float64Array(3 * size), flat);

  function bake({ mesh, ids, near, share, fade, points: rest, lit }, shape, turned, set) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes, out = new Float32Array(6 * ids.length);
    const m = new Matrix4(), back = new Matrix3(), p = new Vector3(), q = new Vector3(), n = new Vector3(), turn = new Matrix3();
    ids.forEach((i, v) => {
      let x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
      const e = m.elements.fill(0), t = turn.elements.fill(0);
      p.set(x, y, z); q.set(0, 0, 0);
      for (let k = 9 * v; k < 9 * v + 9; k++) {
        const w = share[k], j = near[k];
        p.x -= w * points[3 * j]; p.y -= w * points[3 * j + 1]; p.z -= w * points[3 * j + 2];
        q.x += w * shape[3 * j]; q.y += w * shape[3 * j + 1]; q.z += w * shape[3 * j + 2];
        for (let c = 0; c < 9; c++) t[c] += w * turned[9 * j + c];
      }
      // The folds of the pose take the place of those in the cut.
      const nx = flat[9 * near[9 * v + 4] + 3], ny = flat[9 * near[9 * v + 4] + 4], nz = flat[9 * near[9 * v + 4] + 5], calm = calmed * free[near[9 * v + 4]];
      const off = clamp(p.x * nx + p.y * ny + p.z * nz, -.008, .008) * calm;
      p.x -= off * nx; p.y -= off * ny; p.z -= off * nz;
      q.add(p.applyMatrix3(turn));
      for (let j = 0; j < 4; j++) {
        const w = skinWeight.getComponent(i, j), s = set[owner[skinIndex.getComponent(i, j)]];
        for (let k = 0; k < 16; k++) e[k] += w * s[k];
      }
      n.set(lit[3 * i], lit[3 * i + 1], lit[3 * i + 2]);
      if (n.x * nx + n.y * ny + n.z * nz > .5) { n.x += calm * (nx - n.x); n.y += calm * (ny - n.y); n.z += calm * (nz - n.z); }
      n.applyMatrix3(turn);
      m.invert();
      q.applyMatrix4(m);
      n.applyMatrix3(back.setFromMatrix4(m)).normalize();
      const w = fade[v];
      out.set([w * (q.x - x), w * (q.y - y), w * (q.z - z), w * (n.x - lit[3 * i]), w * (n.y - lit[3 * i + 1]), w * (n.z - lit[3 * i + 2])], 6 * v);
    });
    return out;
  }
  function* solve(angles) {
    if (!angles.some(Boolean)) return null;
    const shape = yield* settle(net, angles);
    const set = net.rig(angles), now = new Float64Array(9 * size), turned = new Float32Array(9 * size);
    normals(shape, rows, new Float64Array(3 * size), now);
    // The turn of each node from the cut to the solved net, column by column.
    for (let j = 0; j < 9 * size; j += 9) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += now[j + 3 * k + r] * flat[j + 3 * k + c];
      turned[j + 3 * c + r] = sum;
    }
    const moved = [], at = level => moved[level] ??= parts[level].map(part => bake(part, shape, turned, set));
    yield;
    at(wanted);
    return at;
  }
  let wanted = 0;
  const grid = poseGrid(turns, solve, { simplex: true, snap: .06 });

  const chest = skeleton.bones.indexOf(bones.spine_03), pelvis = skeleton.bones.indexOf(bones.pelvis);
  const m = new Matrix4(), n = new Matrix4(), turn = new Euler(), knee = new Vector3(), hip = new Vector3();
  const held = [null, null];
  return {
    // Solve every bend and turn in short steps, the slightest first.
    ahead(level) {
      wanted = level;
      return grid.ahead([0, 0, 0]);
    },
    release(level) {
      for (const { position, normal, ids, saved } of held[level] ?? []) {
        for (let v = 0, k = 0; v < ids.length; v++) for (const { array } of [position, normal]) for (let a = 0; a < 3; a++) array[3 * ids[v] + a] = saved[k++];
        position.needsUpdate = normal.needsUpdate = true;
      }
      held[level] = null;
    },
    hang(level) {
      wanted = level;
      m.multiplyMatrices(bones.pelvis.matrixWorld, skeleton.boneInverses[pelvis]).invert();
      n.multiplyMatrices(bones.spine_03.matrixWorld, skeleton.boneInverses[chest]).premultiply(m);
      turn.setFromRotationMatrix(n.extractRotation(n), 'XYZ');
      const shapes = [];
      grid.around([turn.x, turn.y, -turn.z].map(v => Math.round(v * RAD2DEG * 1e4) / 1e4), (corner, weight) => { if (corner) shapes.push([corner(level), weight]); });
      if (!shapes.length) return;
      // Over a lap the cloth lies as it was solved there.
      const raise = max(...['l', 'r'].map(s => {
        hip.setFromMatrixPosition(bones['thigh_' + s].matrixWorld).applyMatrix4(m);
        knee.setFromMatrixPosition(bones['calf_' + s].matrixWorld).applyMatrix4(m).sub(hip);
        return Math.atan2(knee.z, -knee.y) * RAD2DEG;
      })), lap = smoothstep(raise, 20, 60);
      held[level] = parts[level].map(({ mesh, ids, points }, part) => {
        const { position, normal } = mesh.geometry.attributes, p = position.array, l = normal.array, saved = new Float32Array(6 * ids.length);
        for (let v = 0, k = 0; v < ids.length; v++, k += 6) {
          const i = 3 * ids[v], keep = lap ? 1 - lap * smoothstep(belt - points[i + 1], -.3, -.1) : 1;
          for (let a = 0; a < 3; a++) { saved[k + a] = p[i + a]; saved[k + 3 + a] = l[i + a]; }
          for (const [moved, weight] of shapes) {
            const w = keep * weight, d = moved[part];
            for (let a = 0; a < 3; a++) { p[i + a] += w * d[k + a]; l[i + a] += w * d[k + 3 + a]; }
          }
          const scale = 1 / (sqrt(l[i] * l[i] + l[i + 1] * l[i + 1] + l[i + 2] * l[i + 2]) || 1);
          l[i] *= scale; l[i + 1] *= scale; l[i + 2] *= scale;
        }
        position.needsUpdate = normal.needsUpdate = true;
        return { position, normal, ids, saved };
      });
    },
  };
}
