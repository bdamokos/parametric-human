// How hair lies on a dressed body: the measured surface it falls on, the way
// one lock falls over it, and the joints that carry it there.
import { MathUtils } from 'three';
import { contract } from '../contract.mjs';
import { restingPositions } from '../shared/hanging-arms.mjs';
import { carriers, v } from './kit.mjs';

const { abs, sqrt, max, min, floor } = Math, { smoothstep } = MathUtils;
const cell = 40, bodies = new WeakMap();

// The skin and the clothes already on it, from the temples down to the
// waist, in millimetres in the head frame, with the few landmarks that place
// long hair: the top of the head, the half width at the ears and the height of
// the shoulder line.
export function measure(figure, fit) {
  if (bodies.has(figure)) return bodies.get(figure);
  const top = fit.centre.y + fit.radii.y, widths = [], a = v(), b = v();
  const key = (x, y, z) => (floor(x / cell) * 512 + floor(y / cell)) * 512 + floor(z / cell);
  let ear = fit.radii.x;
  // One table of vertices with their normals per surface.
  const surfaces = figure.lod[0].filter(mesh => mesh.isSkinnedMesh && (mesh.material.name === contract.asset.materials.skin || mesh.material.name.startsWith('Garment_')));
  const layers = surfaces.map(mesh => {
    const points = restingPositions(figure, mesh), count = points.length / 3, bare = mesh.material.name === contract.asset.materials.skin, cells = new Map();
    const index = (mesh.geometry.userData.fullIndex ?? mesh.geometry.index)?.array ?? Uint32Array.from({ length: count }, (_, i) => i);
    const at = Array.from({ length: count }, (_, i) => v().fromArray(points, 3 * i).sub(fit.origin).multiplyScalar(1000));
    const normals = at.map(() => v(0, 0, 0));
    for (let k = 0; k < index.length; k += 3) {
      const corners = [index[k], index[k + 1], index[k + 2]];
      a.subVectors(at[corners[1]], at[corners[0]]).cross(b.subVectors(at[corners[2]], at[corners[0]]));
      for (const i of corners) normals[i].add(a);
    }
    at.forEach((p, i) => {
      if (p.y > top - 105 || p.y < top - 800 || abs(p.x) > 240) return;
      if (bare && p.y > top - 185) ear = max(ear, abs(p.x));
      if (p.y > top - 100) return;
      const band = floor((top - p.y) / 10), n = normals[i].normalize(), id = key(p.x, p.y, p.z);
      if (bare) widths[band] = max(widths[band] ?? 0, abs(p.x));
      if (!cells.has(id)) cells.set(id, []);
      cells.get(id).push(p.x, p.y, p.z, n.x, n.y, n.z);
    });
    // Fill large faces, or the surface between their corners goes unseen.
    const q = v(), n = v(), spacing = 11;
    for (let k = 0; k < index.length; k += 3) {
      const ids = [index[k], index[k + 1], index[k + 2]], [i, j, l] = ids.map(id => at[id]);
      if (i.y > top - 100 || i.y < top - 800 || abs(i.x) > 240) continue;
      const parts = Math.ceil(max(i.distanceTo(j), j.distanceTo(l), l.distanceTo(i)) / spacing);
      for (let s = 0; s <= parts; s++) for (let t = 0; t <= parts - s; t++) {
        if (max(s, t, parts - s - t) === parts) continue;
        const weights = [s / parts, t / parts, 1 - (s + t) / parts];
        q.set(0, 0, 0);
        n.set(0, 0, 0);
        ids.forEach((id, m) => { q.addScaledVector(at[id], weights[m]); n.addScaledVector(normals[id], weights[m]); });
        n.normalize();
        const cell = key(q.x, q.y, q.z);
        if (!cells.has(cell)) cells.set(cell, []);
        cells.get(cell).push(q.x, q.y, q.z, n.x, n.y, n.z);
      }
    }
    for (const [id, list] of cells) cells.set(id, Float32Array.from(list));
    return cells;
  });
  // The neck is the narrowest band under the jaw. The shoulder line is where
  // the trapezius has widened well beyond it.
  let neck = 19;
  for (let band = 19; band < 44; band++) if ((widths[band] ?? Infinity) < (widths[neck] ?? Infinity)) neck = band;
  let line = neck;
  while (line < 60 && !(widths[line] > (widths[neck] ?? 55) + 30)) line++;
  const shoulder = top - 10 * line;

  // Distance from a point to one surface, positive outside. Blend the planes of
  // the nearby vertices. A point beside the edge of a surface lies near its
  // plane but far from its vertices. Far from the skin there is no estimate.
  const beside = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) beside.push((i * 512 + j) * 512 + k);
  function from(cells, x, y, z) {
    const id = key(x, y, z);
    let sum = 0, total = 0, nearest = cell * cell;
    for (const step of beside) {
      const list = cells.get(id + step);
      if (!list) continue;
      for (let m = 0; m < list.length; m += 6) {
        const dx = x - list[m], dy = y - list[m + 1], dz = z - list[m + 2], square = dx * dx + dy * dy + dz * dz;
        if (square >= cell * cell) continue;
        const u = 1 - sqrt(square) / cell, w = u * u * u * u * u;
        if (square < nearest) nearest = square;
        sum += w * (dx * list[m + 3] + dy * list[m + 4] + dz * list[m + 5]);
        total += w;
      }
    }
    if (!total) return Infinity;
    const plane = sum / total, off = sqrt(max(0, nearest - plane * plane));
    return plane + max(0, off - 8);
  }
  // Locks lie close together, so they share the estimates of a grid.
  const grid = 10, known = new Map();
  function node(i, j, k) {
    const id = (i * 512 + j) * 512 + k;
    let d = known.get(id);
    if (d === undefined) {
      d = cell;
      for (const cells of layers) d = min(d, from(cells, i * grid, j * grid, k * grid));
      known.set(id, d);
    }
    return d;
  }
  function depth(x, y, z) {
    const i = floor(x /= grid), j = floor(y /= grid), k = floor(z /= grid), u = x - i, v = y - j, w = z - k;
    return (1 - w) * ((1 - v) * ((1 - u) * node(i, j, k) + u * node(i + 1, j, k)) + v * ((1 - u) * node(i, j + 1, k) + u * node(i + 1, j + 1, k))) +
      w * ((1 - v) * ((1 - u) * node(i, j, k + 1) + u * node(i + 1, j, k + 1)) + v * ((1 - u) * node(i, j + 1, k + 1) + u * node(i + 1, j + 1, k + 1)));
  }
  // The least move along `push` that leaves `gap` between a point and the
  // skin. March in from well outside, so a point deep in the body is found.
  function clear(p, push, gap, reach = 176) {
    const step = 8;
    let before = cell;
    for (let s = reach; s >= 0; s -= step) {
      const d = depth(p.x + push.x * s, p.y + push.y * s, p.z + push.z * s);
      if (d < gap) return s === reach ? reach : s + step * (gap - d) / (before - d);
      before = d;
    }
    return 0;
  }
  // The way out of the nearest surface, and a point moved out to stand `gap`
  // off it.
  const near = p => depth(p.x, p.y, p.z);
  function normal(p) {
    const e = 4, at = (x, y, z) => depth(p.x + x, p.y + y, p.z + z);
    const n = v(at(e, 0, 0) - at(-e, 0, 0), at(0, e, 0) - at(0, -e, 0), at(0, 0, e) - at(0, 0, -e));
    return n.lengthSq() > 1e-3 ? n.normalize() : null;
  }
  function settle(p, gap) {
    for (let pass = 0; pass < 3; pass++) {
      const d = near(p), n = d < gap && normal(p);
      if (!n) break;
      p.addScaledVector(n, gap - d);
    }
    return p;
  }
  const body = { top, ear, shoulder, clear, near, normal, settle, ride: riding(figure, fit) };
  bodies.set(figure, body);
  return body;
}

// The shares of the carriers in the skin around a point, times `w`, from a
// grid of averages. Hair that hangs free follows the spine.
function riding(figure, fit) {
  const skin = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const points = restingPositions(figure, skin), { skinIndex, skinWeight } = skin.geometry.attributes, pitch = 16, reach = 44, n = carriers.length;
  // The arms and shoulder blades slide under the hair.
  const slots = figure.skeleton.bones.map(bone => max(0, carriers.indexOf(bone.name)));
  const nodes = new Map(), key = (i, j, k) => (i * 512 + j) * 512 + k, p = v();
  for (let i = 0; i < points.length / 3; i++) {
    p.fromArray(points, 3 * i).sub(fit.origin).multiplyScalar(1000);
    if (p.y > -60 || p.y < -420 || abs(p.x) > 180) continue;
    const span = Math.ceil(reach / pitch), [a, b, c] = p.toArray().map(x => Math.round(x / pitch));
    for (let x = a - span; x <= a + span; x++) for (let y = b - span; y <= b + span; y++) for (let z = c - span; z <= c + span; z++) {
      const d = Math.hypot(x * pitch - p.x, y * pitch - p.y, z * pitch - p.z);
      if (d >= reach) continue;
      const id = key(x, y, z), node = nodes.get(id) ?? new Float32Array(n + 1), w = (1 - d / reach) ** 3;
      nodes.set(id, node);
      for (let k = 0; k < 4; k++) node[slots[skinIndex.getComponent(i, k)]] += w * skinWeight.getComponent(i, k);
      node[n] += w;
    }
  }
  for (const node of nodes.values()) {
    // A thin edge of the average fades into the spine.
    const total = max(node[n], .02);
    for (let k = 0; k < n; k++) node[k] /= total;
  }
  const shares = new Float32Array(n);
  return (x, y, z, share) => {
    const i = floor(x /= pitch), j = floor(y /= pitch), l = floor(z /= pitch), u = x - i, v = y - j, w = z - l;
    shares.fill(0);
    let carried = 0;
    for (let corner = 0; corner < 8; corner++) {
      const a = corner & 1, b = corner >> 1 & 1, c = corner >> 2, node = nodes.get(key(i + a, j + b, l + c));
      if (!node) continue;
      const part = share * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
      for (let k = 1; k < n; k++) {
        shares[k] += part * node[k];
        carried += part * node[k];
      }
    }
    shares[0] = share - carried;
    return shares;
  };
}

// The fall of a lock from the point `from` where it leaves the head on the
// course `combed`, as points a few millimetres apart: down until it meets the
// body, then along the surface at `gap` from it, down the front or the back as
// `way` is 1 or -1, and down again where the surface turns away below it. It is
// as long as a fall to the height `hem`. `beside` may move a point off the face.
export function trace(body, fit, from, combed, { hem, way, gap, beside = p => p }) {
  // It leaves the head on the course it was combed in, and its weight turns
  // it down over a few centimetres. The hair closes in a little on the neck.
  const step = 7, length = from.y - hem, fall = [from.clone()], course = combed.clone().normalize(), down = v();
  let landed = false;
  for (let run = 0; run < length; run += step) {
    const p = fall.at(-1);
    down.set(-p.x, 0, fit.centre.z - 20 - p.z).normalize().multiplyScalar(.12 * smoothstep(body.top - 130 - p.y, 0, 60)).setY(-1);
    const next = beside(p.clone().addScaledVector(course.lerp(down, landed ? .6 : .2).normalize(), step));
    if (body.near(next) < gap) {
      const n = body.normal(next), slide = v(0, -1, .55 * way);
      if (n) slide.addScaledVector(n, -slide.dot(n));
      // Its neighbours keep it from sliding off sideways.
      slide.x *= .3;
      next.copy(p).addScaledVector(slide.normalize(), step);
      body.settle(next, gap);
      course.copy(slide);
      landed = true;
    }
    fall.push(next);
  }
  // Hair bends in long curves.
  for (let pass = 0; pass < 48; pass++) {
    for (let j = 1; j < fall.length - 1; j++) fall[j].multiplyScalar(2).add(fall[j - 1]).add(fall[j + 1]).multiplyScalar(.25);
    // Towards the end it only has to clear the body.
    if (pass % 12 === 11) for (const p of fall.slice(1)) body.settle(beside(p), gap * (pass < 36 ? 1 : .8));
  }
  return fall;
}

// Move the points of loose lengths that dip closer than `gap` to the body out
// to it, below the height `top`.
export function lift(body, lengths, gap, top) {
  const p = v();
  for (const part of [lengths, lengths.cards]) for (let i = 0; part && i < part.positions.length; i += 3) {
    p.fromArray(part.positions, i);
    if (p.y < top && body.near(p) < gap) body.settle(p, gap).toArray(part.positions, i);
  }
}
