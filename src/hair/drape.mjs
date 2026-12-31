// How hair lies on a dressed body: the measured surface it falls on, the way
// one lock falls over it, and the joints that carry it there.
import { MathUtils } from 'three';
import { contract } from '../contract.mjs';
import { restingPositions } from '../shared/hanging-arms.mjs';
import { CARRIED, WRAP, liesUnderHair, wornAs } from '../shared/worn.mjs';
import { carriers, v } from './kit.mjs';

const { abs, sqrt, max, min, floor } = Math, { smoothstep } = MathUtils;
const cell = 40, bodies = new WeakMap();

// The skin and the clothes already on it, from the temples down to the
// waist, in millimetres in the head frame, with the few landmarks that place
// long hair: the top of the head, the half width at the ears and the height of
// the shoulder line. With `over`, hair falls over the pocket behind the neck that a
// hood or a scarf makes. Curls and locs lie in it.
export function* measure(figure, fit, over) {
  if (bodies.has(figure)) return bodies.get(figure);
  const { origin } = fit, coarse = figure.detail.hair === 'solid', top = fit.centre.y + fit.radii.y, widths = [];
  const key = (x, y, z) => (floor(x / cell) * 512 + floor(y / cell)) * 512 + floor(z / cell);
  let ear = fit.radii.x;
  // One table of vertices with their normals per surface.
  const surfaces = figure.lod[0].filter(mesh => mesh.isSkinnedMesh && liesUnderHair(mesh));
  const layers = [], straps = [];
  const folded = over && (surfaces.some(mesh => wornAs(mesh).layer >= WRAP) || !!figure.recipe?.wardrobe?.some(item => (item.id ?? item) === 'hoodie'));
  for (const mesh of surfaces) {
    yield;
    const points = restingPositions(figure, mesh), count = points.length / 3, bare = mesh.material.name === contract.asset.materials.skin, cells = new Map();
    const index = (mesh.geometry.userData.fullIndex ?? mesh.geometry.index)?.array ?? Uint32Array.from({ length: count }, (_, i) => i);
    const at = new Float64Array(points.length), normals = new Float64Array(points.length);
    for (let i = 0; i < points.length; i += 3) {
      at[i] = (points[i] - origin.x) * 1000;
      at[i + 1] = (points[i + 1] - origin.y) * 1000;
      at[i + 2] = (points[i + 2] - origin.z) * 1000;
    }
    yield;
    const outside = i => at[i + 1] > top - 90 || at[i + 1] < top - 820 || abs(at[i]) > 260;
    for (let k = 0; k < index.length; k += 3) {
      const i = 3 * index[k], j = 3 * index[k + 1], l = 3 * index[k + 2];
      if (outside(i) && outside(j) && outside(l)) continue;
      const ux = at[j] - at[i], uy = at[j + 1] - at[i + 1], uz = at[j + 2] - at[i + 2], wx = at[l] - at[i], wy = at[l + 1] - at[i + 1], wz = at[l + 2] - at[i + 2];
      const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
      for (const o of [i, j, l]) {
        normals[o] += x;
        normals[o + 1] += y;
        normals[o + 2] += z;
      }
    }
    const add = (x, y, z, nx, ny, nz) => {
      const id = key(x, y, z), long = sqrt(nx * nx + ny * ny + nz * nz) || 1, list = cells.get(id);
      if (list) list.push(x, y, z, nx / long, ny / long, nz / long);
      else cells.set(id, [x, y, z, nx / long, ny / long, nz / long]);
    };
    for (let i = 0; i < at.length; i += 3) {
      const x = at[i], y = at[i + 1];
      if (y > top - 105 || y < top - 800 || abs(x) > 240) continue;
      if (bare) {
        const band = floor((top - y) / 10);
        if (y > top - 185) ear = max(ear, abs(x));
        widths[band] = max(widths[band] ?? 0, abs(x));
      }
      add(x, y, at[i + 2], normals[i], normals[i + 1], normals[i + 2]);
    }
    yield;
    // Fill large faces, or the surface between their corners goes unseen.
    const spacing = coarse ? 17 : 11, apart = (a, b) => sqrt((at[a] - at[b]) ** 2 + (at[a + 1] - at[b + 1]) ** 2 + (at[a + 2] - at[b + 2]) ** 2);
    for (let k = 0; k < index.length; k += 3) {
      const i = 3 * index[k], j = 3 * index[k + 1], l = 3 * index[k + 2];
      if (at[i + 1] > top - 100 || at[i + 1] < top - 800 || abs(at[i]) > 240) continue;
      const parts = Math.ceil(max(apart(i, j), apart(j, l), apart(l, i)) / spacing);
      if (parts < 2) continue;
      for (const o of [i, j, l]) {
        const long = sqrt(normals[o] ** 2 + normals[o + 1] ** 2 + normals[o + 2] ** 2);
        // The longer sum of a corner would outweigh the others.
        if (long > 1.001) for (let m = o; m < o + 3; m++) normals[m] /= long;
      }
      for (let s = 0; s <= parts; s++) for (let t = 0; t <= parts - s; t++) {
        if (max(s, t, parts - s - t) === parts) continue;
        const u = s / parts, w = t / parts, r = 1 - (s + t) / parts, mix = (list, m) => u * list[i + m] + w * list[j + m] + r * list[l + m];
        add(mix(at, 0), mix(at, 1), mix(at, 2), mix(normals, 0), mix(normals, 1), mix(normals, 2));
      }
    }
    yield;
    for (const [id, list] of cells) cells.set(id, Float32Array.from(list));
    (wornAs(mesh).layer === CARRIED ? straps : layers).push({ cells, blocks: new Map() });
  }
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
  function from({ cells, blocks }, x, y, z) {
    const id = key(x, y, z), least = (a, i) => (a -= (floor(a / cell) + max(0, i)) * cell, i ? a * a : 0);
    let sum = 0, total = 0, nearest = cell * cell, block = blocks.get(id);
    if (!block) {
      blocks.set(id, block = []);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const list = cells.get(id + (i * 512 + j) * 512 + k);
        if (list) block.push({ i, j, k, list });
      }
    }
    for (const { i, j, k, list } of block) {
      // A corner of the block may lie too far away to count.
      if (least(x, i) + least(y, j) + least(z, k) > cell * cell + 1) continue;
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
  // Nearly all of them lie in a box of 0.8 m around the neck.
  const grid = coarse ? 14 : 10, half = 40, wide = 2 * half;
  const grown = estimate => {
    const known = new Float32Array(wide ** 3).fill(NaN), beyond = new Map();
    return (i, j, k) => {
      const x = i + half, y = j + half + 20, z = k + half;
      if (x >= 0 && x < wide && y >= 0 && y < wide && z >= 0 && z < wide) {
        const at = (x * wide + y) * wide + z, d = known[at];
        return d === d ? d : known[at] = estimate(i, j, k);
      }
      const id = (i * 512 + j) * 512 + k;
      if (!beyond.has(id)) beyond.set(id, estimate(i, j, k));
      return beyond.get(id);
    };
  };
  const between = (node, x, y, z) => {
    const i = floor(x /= grid), j = floor(y /= grid), k = floor(z /= grid), u = x - i, v = y - j, w = z - k;
    return (1 - w) * ((1 - v) * ((1 - u) * node(i, j, k) + u * node(i + 1, j, k)) + v * ((1 - u) * node(i, j + 1, k) + u * node(i + 1, j + 1, k))) +
      w * ((1 - v) * ((1 - u) * node(i, j, k + 1) + u * node(i + 1, j, k + 1)) + v * ((1 - u) * node(i, j + 1, k + 1) + u * node(i + 1, j + 1, k + 1)));
  };
  const nearest = (surfaces, i, j, k) => surfaces.reduce((d, surface) => min(d, from(surface, i * grid, j * grid, k * grid)), cell);
  const open = grown((i, j, k) => nearest(layers, i, j, k));
  // Hair falls outside a collar or a folded hood behind the neck, not into the
  // pocket within. What lies inside the last wall on the way back from the throat
  // counts as inside, so that neighbours go over the rim side by side.
  const filled = (i, j, k) => {
    const d = open(i, j, k), z = k - 60 / grid, r = sqrt(i * i + z * z);
    if (d <= 0 || k * grid > 30) return d;
    for (let m = 180, last = cell; m > 0; m -= grid) {
      const now = between(open, grid * i + m * i / r, grid * j, grid * k + m * z / r);
      if (now <= 0) return grid * now / (last - now) - m;
      last = now;
    }
    return d;
  };
  const node = grown((i, j, k) => min((folded ? filled : open)(i, j, k), nearest(straps, i, j, k)));
  const depth = (x, y, z) => between(node, x, y, z);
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
  const body = { top, ear, shoulder, folded, pocket: folded ? 96 : 64, clear, near, normal, settle, ride: riding(figure, fit) };
  bodies.set(figure, body);
  return body;
}

// The shares of the carriers in the skin around a point, times `w`, from a
// grid of averages. Hair that hangs free follows the spine.
function riding(figure, fit) {
  const skin = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const points = restingPositions(figure, skin), { skinIndex, skinWeight } = skin.geometry.attributes, pitch = figure.detail.hair === 'solid' ? 24 : 16, reach = 44, n = carriers.length;
  // The arms and shoulder blades slide under the hair.
  const slots = figure.skeleton.bones.map(bone => max(0, carriers.indexOf(bone.name)));
  const nodes = new Map(), key = (i, j, k) => (i * 512 + j) * 512 + k, span = Math.ceil(reach / pitch), held = new Float32Array(n);
  for (let i = 0; i < points.length / 3; i++) {
    const px = (points[3 * i] - fit.origin.x) * 1000, py = (points[3 * i + 1] - fit.origin.y) * 1000, pz = (points[3 * i + 2] - fit.origin.z) * 1000;
    if (py > -60 || py < -420 || abs(px) > 180) continue;
    held.fill(0);
    for (let k = 0; k < 4; k++) held[slots[skinIndex.getComponent(i, k)]] += skinWeight.getComponent(i, k);
    const a = Math.round(px / pitch), b = Math.round(py / pitch), c = Math.round(pz / pitch);
    for (let x = a - span; x <= a + span; x++) for (let y = b - span; y <= b + span; y++) {
      const side = (x * pitch - px) ** 2 + (y * pitch - py) ** 2;
      if (side < reach * reach) for (let z = c - span; z <= c + span; z++) {
        const square = side + (z * pitch - pz) ** 2;
        if (square >= reach * reach) continue;
        const id = key(x, y, z), w = (1 - sqrt(square) / reach) ** 3;
        let node = nodes.get(id);
        if (!node) nodes.set(id, node = new Float32Array(n + 1));
        for (let k = 0; k < n; k++) node[k] += w * held[k];
        node[n] += w;
      }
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
// Neighbours spread out over the body: the end lies `fan` further to the side.
export function trace(body, fit, from, combed, { hem, way, gap, beside = p => p, fan = 0 }) {
  // It leaves the head on the course it was combed in, and its weight turns
  // it down over a few centimetres. The hair closes in a little on the neck.
  const step = 7, length = from.y - hem, fall = [from.clone()], back = v(0, 0, -1), course = combed.clone().normalize(), down = v();
  const behind = p => {
    const wall = body.clear(p, back, gap, body.pocket);
    return wall > 14 && wall < body.pocket ? wall : 0;
  };
  let landed = false;
  for (let run = 0; run < length; run += step) {
    const p = fall.at(-1);
    down.set(-p.x, 0, fit.centre.z - 20 - p.z).normalize().multiplyScalar(.12 * smoothstep(body.top - 130 - p.y, 0, 60)).setY(-1);
    const next = beside(p.clone().addScaledVector(course.lerp(down, landed ? .6 : .2).normalize(), step));
    // Behind the neck it falls outside a collar, not into the pocket within.
    const wall = way < 0 && next.y < from.y - 25 ? behind(next) : 0;
    if (wall && (body.near(next) >= gap || behind(p))) {
      next.z -= wall;
      landed = true;
    } else if (body.near(next) < gap) {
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
  if (fan) for (const p of fall) {
    const lies = body.near(p) < gap + 4;
    p.x += fan * smoothstep(body.top - 180 - p.y, 0, 170);
    // Hair that lies on the body follows its curve to the side.
    const n = lies && body.normal(p);
    if (n) p.addScaledVector(n, Math.min(0, gap - body.near(p)));
  }
  // It hangs taut over the rim, and does not step out over it.
  const taut = () => {
    if (way < 0) for (let j = fall.length - 1; j > 1 && fall[j - 1].y < from.y - 25; j--) fall[j - 1].z = min(fall[j - 1].z, fall[j].z + 1.6 * max(1, fall[j - 1].y - fall[j].y));
  };
  taut();
  // Hair bends in long curves.
  for (let pass = 0; pass < 48; pass++) {
    for (let j = 1; j < fall.length - 1; j++) fall[j].multiplyScalar(2).add(fall[j - 1]).add(fall[j + 1]).multiplyScalar(.25);
    // Towards the end it only has to clear the body.
    if (pass % 12 === 11) for (const p of fall.slice(1)) body.settle(beside(p), gap * (pass < 36 ? 1 : .8));
  }
  taut();
  return fall;
}

// Move the points of loose lengths that dip closer than `gap` to the body out
// to it, below the height `top`. A flat card between points that stand clear
// can still cut a corner of the neck or jaw, so its middle counts as well.
// Between the folds of a hood or a scarf it is unclear which way is out. `most`
// keeps a point from leaving its neighbours there.
export function lift(body, lengths, gap, top, most) {
  const p = v(), q = v(), move = to => to.sub(p).clampLength(0, most);
  for (const part of [lengths, lengths.cards]) for (let i = 0; part && i < part.positions.length; i += 3) {
    p.fromArray(part.positions, i);
    if (p.y < top && body.near(p) < gap) move(body.settle(q.copy(p), gap)).add(p).toArray(part.positions, i);
  }
  const { positions, triangles } = lengths.cards ?? { triangles: [] };
  for (let k = 0; k < triangles.length; k += 3) {
    const corners = triangles.slice(k, k + 3);
    p.set(0, 0, 0);
    for (const c of corners) p.addScaledVector(q.fromArray(positions, 3 * c), 1 / 3);
    if (p.y >= top || body.near(p) >= .7 * gap) continue;
    const by = move(body.settle(q.copy(p), .7 * gap)).clone();
    for (const c of corners) p.fromArray(positions, 3 * c).add(by).toArray(positions, 3 * c);
  }
}
