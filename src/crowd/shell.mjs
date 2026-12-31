// The outer surface of a triangle soup. Space that no straight line of
// sight reaches counts as solid, so layers under clothes, gaps behind collars
// and the inside of a skirt disappear without any rule about garments.
import { sample } from './soup.mjs';

// Stands for the body and the hair on it where a vertex may show either. Clothes
// that come away show on their own mesh alone, or the dress would keep a print of
// the strap that slides over it.
export const anyLayer = 255;
// Two sheets of one garment that part from each other, by one of these on top of
// its layer. What shows one of them never shows the other, but may go on in the
// rest of the garment, and what shows neither lies on either.
export const sheets = { upper: 128, lower: 64 };
const garment = layer => layer & ~(sheets.upper | sheets.lower);
export const onLayer = (layer, shows) => (shows === anyLayer ? layer < 2 : layer === shows || garment(layer) === garment(shows) && (layer === garment(layer) || shows === garment(shows)));
// What a point shows that stands for both of these.
export const shared = (a, b) => (a === b || a === anyLayer || b === anyLayer ? Math.min(a, b) : Math.min(garment(a), garment(b)));

function directions(count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - (i + .5) / count, a = Math.PI * (3 - Math.sqrt(5)) * i, r = Math.sqrt(1 - y * y);
    out.push([r * Math.cos(a), y, r * Math.sin(a)]);
  }
  return out;
}

// Level lines all around, close to each other. Too few of the others find their
// way between the fronts of a coat that is worn open, a hand's breadth before
// the shirt.
function fan(count) {
  return Array.from({ length: count }, (_, i) => [Math.sin(Math.PI * i / count), 0, Math.cos(Math.PI * i / count)]);
}

function bounds(soup, size) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const i of soup.index) for (let k = 0; k < 3; k++) {
    const v = soup.position[3 * i + k];
    if (v < lo[k]) lo[k] = v;
    if (v > hi[k]) hi[k] = v;
  }
  return { lo: lo.map(v => v - 3 * size), dims: lo.map((v, k) => Math.ceil((hi[k] - v) / size) + 6) };
}

// Mark every cell the surfaces pass through. Strand cards and lashes fill a
// cell only where enough of their area lies in it, so stray hairs stay out.
// `picks(t)` tells which triangles count, and `out` moves them that many metres
// along their normals.
function voxelise(soup, size, picks, out = 0) {
  const { lo, dims: [nx, ny, nz] } = bounds(soup, size), solid = new Uint8Array(nx * ny * nz), density = new Float32Array(nx * ny * nz);
  const { position, normal, index, part, parts, uv } = soup, texel = [0, 0, 0, 0], step = size * .34, at = i => position[i] + (out && out * normal[i]);
  for (let t = 0; t < part.length; t++) {
    if (!picks(t)) continue;
    const look = parts[part[t]], [a, b, c] = [index[3 * t], index[3 * t + 1], index[3 * t + 2]];
    const ax = at(3 * a), ay = at(3 * a + 1), az = at(3 * a + 2);
    const ux = at(3 * b) - ax, uy = at(3 * b + 1) - ay, uz = at(3 * b + 2) - az;
    const vx = at(3 * c) - ax, vy = at(3 * c + 1) - ay, vz = at(3 * c + 2) - az;
    const n = Math.max(1, Math.ceil(Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, (ux - vx) ** 2 + (uy - vy) ** 2 + (uz - vz) ** 2)) / step));
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2 / (n * (n + 1) / 2 + n + 1);
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const u = i / n, v = j / n;
      if (look.cutoff && look.map) {
        const w = 1 - u - v;
        sample(look.map, w * uv[2 * a] + u * uv[2 * b] + v * uv[2 * c], w * uv[2 * a + 1] + u * uv[2 * b + 1] + v * uv[2 * c + 1], 0, texel);
        if (texel[3] < look.cutoff) continue;
      }
      const x = Math.floor((ax + u * ux + v * vx - lo[0]) / size), y = Math.floor((ay + u * uy + v * vy - lo[1]) / size), z = Math.floor((az + u * uz + v * vz - lo[2]) / size);
      const id = (z * ny + y) * nx + x;
      if (look.cards || look.soft && look.map) density[id] += area;
      else solid[id] = 1;
    }
  }
  const enough = .45 * size * size;
  for (let i = 0; i < solid.length; i++) if (density[i] > enough) solid[i] = 1;
  return { solid, lo, dims: [nx, ny, nz], size };
}

// Fill what is narrower than `2 * by` cells between solid ones: the gaps between
// the ends of locks, which one sees strands in, not what they lie on.
function close(solid, dims, by) {
  const wide = stepsTo(solid, dims, by), rest = stepsTo(wide.map(steps => +(steps === 255)), dims, by);
  return solid.map((v, i) => v | +(rest[i] === 255));
}

// Follow parallel lines through the grid from both ends and count how many of
// them reach each empty cell. People are seen from level or above, so steep
// lines of sight from below, which would look up a skirt, are left out.
function expose({ solid, dims }, ways) {
  const seen = new Uint8Array(solid.length), stride = [1, dims[0], dims[0] * dims[1]];
  for (const d of ways) {
    const main = [0, 1, 2].reduce((a, b) => (Math.abs(d[b]) > Math.abs(d[a]) ? b : a)), [p, q] = [0, 1, 2].filter(k => k !== main);
    const [n, np, nq] = [dims[main], dims[p], dims[q]], sp = d[p] / d[main], sq = d[q] / d[main];
    const shift = slope => (slope > 0 ? Math.ceil(slope * n) : 0), wide = np + Math.ceil(Math.abs(sp) * n) + 1, tall = nq + Math.ceil(Math.abs(sq) * n) + 1;
    for (const turn of [1, -1]) {
      if (turn * d[main] > 0 && d[1] > .35) continue;
      const open = new Uint8Array(wide * tall).fill(1);
      for (let i = 0; i < n; i++) {
        const k = turn > 0 ? i : n - 1 - i, a0 = shift(sp) - Math.round(sp * k), b0 = shift(sq) - Math.round(sq * k);
        for (let b = 0; b < nq; b++) {
          let at = k * stride[main] + b * stride[q], line = (b + b0) * wide + a0;
          for (let a = 0; a < np; a++, at += stride[p], line++) {
            if (!open[line]) continue;
            if (solid[at]) open[line] = 0;
            else if (seen[at] < 255) seen[at]++;
          }
        }
      }
    }
  }
  return seen;
}

// Even out between empty cells that touch. Deep under a hem, whether enough
// lines reach a cell changes from one to the next, and its ceiling would be foam.
function even(seen, solid, [nx, ny, nz], passes = 8) {
  const sy = nx, sz = nx * ny, near = [1, -1, sy, -sy, sz, -sz], out = Float32Array.from(seen), dim = [];
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const at = (z * ny + y) * nx + x;
    if (!solid[at] && seen[at] < 9) dim.push(at);
  }
  for (let pass = 0; pass < passes; pass++) for (const at of pass & 1 ? dim.toReversed() : dim) {
    let sum = out[at], n = 1;
    for (const s of near) if (!solid[at + s]) { sum += out[at + s]; n++; }
    out[at] = sum / n;
  }
  return out;
}

// Openings that face down, such as a hem, are closed by a lid. Set it back by
// `depth` cells, so cloth that swings never uncovers it. `open` tells whether
// the cell below leads outside. Returns the cells under the lids.
function hollow(inside, solid, open, [nx, ny, nz], depth) {
  const cave = new Uint8Array(inside.length);
  for (let z = 1; z < nz - 1; z++) for (let x = 1; x < nx - 1; x++) for (let y = 4; y < ny - 1; y++) {
    let at = (z * ny + y) * nx + x;
    if (!inside[at] || solid[at] || inside[at - nx] || !open(at - nx)) continue;
    cave[at - nx] = cave[at - 2 * nx] = 1;
    for (let k = 0; k < depth && inside[at] && !solid[at] && y < ny - 1; k++, y++, at += nx) {
      inside[at] = 0;
      cave[at] = 1;
    }
  }
  return cave;
}

// Take away crumbs: pieces that are small beside the largest one. Those from
// column `aside` on are objects in a row beside the person and go by the largest
// of them, or a cane would be a crumb beside a heavy owner.
function largest(inside, dims, aside) {
  const kind = i => +(i % dims[0] >= aside), most = [0, 0];
  const label = new Int32Array(inside.length), stack = new Int32Array(inside.length), step = [1, dims[0], dims[0] * dims[1]], sizes = [0];
  for (let i = 0; i < inside.length; i++) {
    if (!inside[i] || label[i]) continue;
    const id = sizes.length;
    let top = 0, count = 0;
    stack[top++] = i;
    label[i] = id;
    while (top) {
      const at = stack[--top];
      count++;
      for (const s of step) for (const next of [at - s, at + s]) if (inside[next] && !label[next]) {
        label[next] = id;
        stack[top++] = next;
      }
    }
    sizes.push(count);
    most[kind(i)] = Math.max(most[kind(i)], count);
  }
  // Keep separate things of some size, such as a case in the hand.
  for (let i = 0; i < inside.length; i++) if (label[i] && sizes[label[i]] < most[kind(i)] * .004) inside[i] = 0;
}

// Fill pits and cut spikes a cell wide, and join cells that touch only along
// an edge or at a corner, so that the net is a closed two-sided surface.
function tidy(inside, [nx, ny, nz]) {
  const sy = nx, sz = nx * ny, squares = [[1, sy], [1, sz], [sy, sz]], cubes = [[1, sy, sz], [-1, sy, sz], [1, -sy, sz], [1, sy, -sz]];
  const count = at => inside[at + 1] + inside[at - 1] + inside[at + sy] + inside[at - sy] + inside[at + sz] + inside[at - sz];
  const every = visit => {
    for (let z = 1; z < nz - 2; z++) for (let y = 1; y < ny - 2; y++) for (let x = 1; x < nx - 2; x++) visit((z * ny + y) * nx + x);
  };
  for (let pass = 0; pass < 2; pass++) {
    every(at => { if (!inside[at] && count(at) >= 4) inside[at] = 1; });
    every(at => { if (inside[at] && count(at) <= 1) inside[at] = 0; });
  }
  for (let pass = 0; pass < 6; pass++) {
    let changed = 0;
    const fill = at => { if (!inside[at]) { inside[at] = 1; changed++; } };
    every(at => {
      for (const square of squares) {
        const q = at + square[0], r = at + square[1], s = q + square[1], here = inside[at];
        if (inside[s] !== here || inside[q] === here || inside[r] === here) continue;
        if (here) fill(count(q) >= count(r) ? q : r);
        else fill(count(at) >= count(s) ? at : s);
      }
      for (const cube of cubes) {
        const a = cube[0], b = cube[1], c = cube[2], here = inside[at];
        if (inside[at + a] === here || inside[at + b] === here || inside[at + c] === here || inside[at + a + b] === here || inside[at + a + c] === here || inside[at + b + c] === here || inside[at + a + b + c] !== here) continue;
        fill(here ? at + a : at);
      }
    });
    if (!changed) break;
  }
}

// Follow walls up to `thick` cells down from the caves to their lower edge, so
// that a hem has its cave beside it however it hangs.
function lower(inside, cave, [nx, ny, nz], thick) {
  const sy = nx, sz = nx * ny, reach = 3;
  for (let y = ny - 3; y > 0; y--) for (let z = reach; z < nz - reach; z++) for (let x = reach; x < nx - reach; x++) {
    const at = (z * ny + y) * nx + x;
    if (inside[at] || !cave[at + sy]) continue;
    for (const d of [1, -1, sz, -sz]) {
      let k = 1, m = 1;
      while (k <= reach && !inside[at + k * d]) k++;
      if (k > reach) continue;
      while (m <= thick && inside[at + (k + m) * d]) m++;
      if (m > thick || cave[at + (k + m) * d]) continue;
      for (let j = k - 1; j > k - 1 - reach && !inside[at + j * d]; j--) cave[at + j * d] = 1;
    }
  }
}

// Around an opening, cloth is a wall up to `thick` cells with a cave on one
// side. Tells the outer face of such a wall (1) from its inner face and lower
// edge (2), and from what closes the cave above, its lid (3). With `ledges`, a
// face that looks down is no edge where the wall goes on below it, as it does
// from the bulge of a jacket to its waistband.
function wallOf({ inside, solid, cave, ledges }, [sx, sy, sz], thick) {
  const far = (at, d) => { for (let k = 1; k <= thick; k++) if (!inside[at + k * d]) return at + k * d; return -1; };
  const ledge = (empty, d) => { for (const way of [d, -d]) for (let k = 1; k <= thick && inside[empty + sy + k * way]; k++) if (inside[empty + k * way]) return true; return false; };
  return (cell, empty) => {
    const down = cell - empty === sy;
    if (ledges && down && !cave[empty] && [sx, sz].some(d => ledge(empty, d))) return 1;
    if (down || cave[empty]) {
      const ends = [sx, sz].map(d => [far(cell, d), far(cell, -d)]);
      if (ends.some(([a, b]) => a >= 0 && b >= 0 && cave[a] !== cave[b])) return 2;
      return cave[empty] && (!solid[cell] || down && ends.flat().includes(-1)) ? 3 : 0;
    }
    const back = far(cell, cell - empty);
    return back >= 0 && cave[back] ? 1 : 0;
  };
}

// Naive surface nets over the solid cells: a vertex per mixed corner block and
// a quad per exposed face, wound outwards.
function net({ inside, solid, cave, ledges, wide, lo, dims: [nx, ny, nz], size }) {
  const id = new Int32Array(inside.length).fill(-1), points = [], faces = [], kinds = [], sides = [], sy = nx, sz = nx * ny, kindOf = wallOf({ inside, solid, cave, ledges }, [1, sy, sz], wide);
  const vertex = at => {
    if (id[at] >= 0) return id[at];
    let x = 0, y = 0, z = 0, n = 0;
    const edge = (i, j, ex, ey, ez) => {
      if (inside[at + i] === inside[at + j]) return;
      x += ex; y += ey; z += ez; n++;
    };
    for (const b of [0, 1]) for (const c of [0, 1]) {
      edge(b * sy + c * sz, b * sy + c * sz + 1, .5, b, c);
      edge(b + c * sz, b + c * sz + sy, b, .5, c);
      edge(b + c * sy, b + c * sy + sz, b, c, .5);
    }
    const cx = at % nx, cy = Math.floor(at / nx) % ny, cz = Math.floor(at / sz);
    points.push(lo[0] + (cx + .5 + x / n) * size, lo[1] + (cy + .5 + y / n) * size, lo[2] + (cz + .5 + z / n) * size);
    return id[at] = points.length / 3 - 1;
  };
  const quad = (a, b, c, d, at, next) => {
    const flip = !inside[at], kind = flip ? kindOf(next, at) : kindOf(at, next);
    if (flip) faces.push(a, c, b, a, d, c);
    else faces.push(a, b, c, a, c, d);
    kinds.push(kind, kind);
    const between = flip ? [at, next] : [next, at];
    sides.push(...between, ...between);
  };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const at = (z * ny + y) * nx + x, here = inside[at];
    if (here !== inside[at + 1]) quad(vertex(at - sy - sz), vertex(at - sz), vertex(at), vertex(at - sy), at, at + 1);
    if (here !== inside[at + sy]) quad(vertex(at - 1 - sz), vertex(at - 1), vertex(at), vertex(at - sz), at, at + sy);
    if (here !== inside[at + sz]) quad(vertex(at - 1 - sy), vertex(at - sy), vertex(at), vertex(at - 1), at, at + sz);
  }
  return { position: Float32Array.from(points), index: Uint32Array.from(faces), kinds, sides };
}

// The number of faces in the piece that each of the listed faces hangs on.
function pieces(faces, index, n) {
  const up = Int32Array.from({ length: n }, (_, v) => v), find = v => { while (up[v] !== v) v = up[v] = up[up[v]]; return v; }, sizes = new Uint32Array(n);
  for (const t of faces) for (const k of [1, 2]) up[find(index[3 * t + k])] = find(index[3 * t]);
  for (const t of faces) sizes[find(index[3 * t])]++;
  return faces.map(t => sizes[find(index[3 * t])]);
}

// Leave the inner faces of walls out, unless they are a patch too small for an
// opening, with the crumbs that come off them. `wall` marks the vertices of
// the outer faces, which are seen from both sides, and `under` those of nothing
// but a lid. Objects from `aside` on have crumbs of their own.
function openUp({ position, index, kinds, veiled, shows }, size, aside) {
  const n = position.length / 3, inner = kinds.flatMap((kind, t) => (kind === 2 ? t : [])), sizes = pieces(inner, index, n);
  inner.forEach((t, i) => { if (sizes[i] * size * size / 2 < .0032) kinds[t] = 0; });
  const kept = kinds.flatMap((kind, t) => (kind === 2 || kind === 4 ? [] : t)), whole = pieces(kept, index, n), kind = t => +(position[3 * index[3 * t]] >= aside), all = [0, 0], map = new Int32Array(n).fill(-1), points = [], faces = [], wall = [], under = [], hidden = [], lies = [];
  for (const t of kept) all[kind(t)]++;
  kept.forEach((t, i) => {
    if (whole[i] < .004 * all[kind(t)]) return;
    for (const v of index.subarray(3 * t, 3 * t + 3)) {
      if (map[v] < 0) {
        map[v] = wall.push(0) - 1;
        under.push(1);
        hidden.push(veiled ? veiled[v] : 0);
        lies.push(shows[v]);
        points.push(position[3 * v], position[3 * v + 1], position[3 * v + 2]);
      }
      if (kinds[t] === 1) wall[map[v]] = 1;
      if (kinds[t] !== 3) under[map[v]] = 0;
      faces.push(map[v]);
    }
  });
  return { position: Float32Array.from(points), index: Uint32Array.from(faces), wall: Uint8Array.from(wall), under: Float32Array.from(under), veiled: Uint8Array.from(hidden), shows: Uint8Array.from(lies) };
}

// What another layer hides stays only a little way along the surface from what
// is seen: enough for the inside of hair and for the leg under a hem.
// `hides(front, back, t)` tells it by the cells on both sides of a face, and
// `reach(front, back)` how many metres of it stay. Marks the faces that go (4)
// and the vertices that are hidden and stay.
function veil(mesh, hides, reach) {
  const { position, index, kinds, sides } = mesh, way = new Float32Array(position.length / 3).fill(Infinity), dark = kinds.map((_, t) => hides(sides[2 * t], sides[2 * t + 1], t));
  dark.forEach((yes, t) => { if (!yes) for (const v of index.subarray(3 * t, 3 * t + 3)) way[v] = 0; });
  for (let changed = true; changed;) {
    changed = false;
    for (let k = 0; k < index.length; k++) {
      const a = index[k], b = index[k % 3 === 2 ? k - 2 : k + 1], to = way[a] + Math.hypot(position[3 * a] - position[3 * b], position[3 * a + 1] - position[3 * b + 1], position[3 * a + 2] - position[3 * b + 2]);
      if (to < way[b] - 1e-6 && to < .16) { way[b] = to; changed = true; }
    }
  }
  dark.forEach((yes, t) => {
    const most = yes ? reach(sides[2 * t], sides[2 * t + 1]) : Infinity;
    if (index.subarray(3 * t, 3 * t + 3).some(v => way[v] > most)) kinds[t] = 4;
  });
  mesh.veiled = Uint8Array.from(way, v => +(v > 0));
}

// A piece that nowhere lies on a surface of its own layer has nothing to follow
// and would stay behind on the ground. `own(front, back)` tells which faces do.
function dropStray({ position, index, kinds, sides }, own) {
  const root = Uint32Array.from({ length: position.length / 3 }, (_, v) => v), find = v => { while (root[v] !== v) v = root[v] = root[root[v]]; return v; }, held = new Uint8Array(root.length);
  kinds.forEach((kind, t) => { if (kind !== 4) for (const v of index.subarray(3 * t + 1, 3 * t + 3)) root[find(v)] = find(index[3 * t]); });
  kinds.forEach((kind, t) => { if (kind !== 4 && own(sides[2 * t], sides[2 * t + 1])) held[find(index[3 * t])] = 1; });
  kinds.forEach((_, t) => { if (!held[find(index[3 * t])]) kinds[t] = 4; });
}

export function vertexNormals({ position, index }) {
  const normal = new Float32Array(position.length);
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [3 * index[k], 3 * index[k + 1], 3 * index[k + 2]];
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const i of [a, b, c]) { normal[i] += x; normal[i + 1] += y; normal[i + 2] += z; }
  }
  for (let i = 0; i < normal.length; i += 3) {
    const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1;
    normal[i] /= l; normal[i + 1] /= l; normal[i + 2] /= l;
  }
  return normal;
}

function smooth({ position, index }, passes, share) {
  const n = position.length / 3, sum = new Float32Array(3 * n), count = new Uint16Array(n);
  for (let pass = 0; pass < passes; pass++) {
    sum.fill(0);
    count.fill(0);
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = index[k + j], b = index[k + (j + 1) % 3];
      for (let x = 0; x < 3; x++) sum[3 * a + x] += position[3 * b + x];
      count[a]++;
    }
    for (let i = 0; i < n; i++) if (count[i]) for (let x = 0; x < 3; x++) position[3 * i + x] += share * (sum[3 * i + x] / count[i] - position[3 * i + x]);
  }
}

// Mark what a garment hangs over, such as the thighs behind a long jacket: a
// line outwards meets the back of a thin layer. An arm beside the body or the
// other leg shows its front first and is thicker than `thin`. Objects from
// `aside` on cover nothing: the cuff of a crutch faces its own other side, and
// drawn farther away it would sink into the sleeve.
function cover(mesh, soup, rays, accept, aside, { reach = .09, thin = .02 } = {}) {
  const { position, under } = mesh, normal = vertexNormals(mesh), { position: P, index, part, parts } = soup;
  let x, y, z, side;
  const faces = (t, u, v) => {
    if (parts[part[t]].cards || parts[part[t]].soft) return false;
    const [a, b, c] = [3 * index[3 * t], 3 * index[3 * t + 1], 3 * index[3 * t + 2]];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    return side * (x * (uy * vz - uz * vy) + y * (uz * vx - ux * vz) + z * (ux * vy - uy * vx)) > 0 && accept(t, u, v);
  };
  for (let i = 0; i < position.length; i += 3) {
    if (position[i] >= aside) continue;
    [x, y, z] = [normal[i], normal[i + 1], normal[i + 2]];
    const meet = (way, far) => { side = way; return rays.cast(position[i] + .006 * x, position[i + 1] + .006 * y, position[i + 2] + .006 * z, x, y, z, far, faces)?.t; };
    const back = meet(1, reach);
    if (back !== undefined && !(meet(-1, back) < back - thin)) under[i / 3] = 1;
  }
}

// Steps from cell to cell to the nearest solid one, up to `most`, by way of
// `free` cells if they are given.
function stepsTo(solid, [nx, ny], most, free) {
  const out = new Uint8Array(solid.length).fill(255), near = [1, -1, nx, -nx, nx * ny, -nx * ny];
  let front = [];
  for (let i = 0; i < solid.length; i++) if (solid[i]) { out[i] = 0; front.push(i); }
  for (let d = 1; d <= most; d++) {
    const next = [];
    for (const at of front) for (const s of near) if (out[at + s] === 255 && (!free || free[at + s])) { out[at + s] = d; next.push(at + s); }
    front = next;
  }
  return out;
}

// Dense meshes lying on the outermost surface of the soup, open at the hems.
// What is loose has a mesh of its own where it comes near other things, so that
// hair that lies on a shoulder can swing away from it. Farther off it is one
// surface with what it grows from, marked by `soup.base` per triangle, so the
// hairline is painted. Clothes that come away from what they lie on have layers
// from 2 on, each a mesh of its own, and what they hide goes on a little way
// under their hems.
// They come as one list of triangles. Every vertex has its `layer`, `veiled`
// where another layer covers it, and `shows`: the layer it lies on, or `anyLayer`
// where it stands for body and hair. Objects that stand beside the person begin
// at `aside` metres. `slitOf(mesh)` may tell the points where a coat falls open:
// what is beneath it there goes all the way up, and nothing closes the room
// between. `parts` says that some front hangs open, even if it stays where it is:
// one looks farther in there, past the edge of the coat, so more cloth stays, and
// the inside of the coat goes on farther up from its hem. On a fine grid less of
// it does: what lies on nothing there follows the wrong joints and sticks out when
// the figure moves.
export function shell(soup, rays, accept, { size = .008, aside = Infinity, slitOf, parts = false, lines = 24, seen = 3, reach = .05, below = parts ? Math.min(.16, 24 * size) : .08, rim = parts && size > .006 ? .1 : .05, gap = .05, open = .2 } = {}) {
  const layerOf = t => soup.layer?.[t] ?? 0, layers = [...new Set([0, ...soup.layer ?? []])].sort((a, b) => a - b), grids = layers.map(layer => ({ ...voxelise(soup, size, t => layerOf(t) === layer), layer })), { dims } = grids[0], hair = grids[layers.indexOf(1)], clothes = grids.filter((_, l) => layers[l] > 1);
  const united = list => { const solid = list[0].solid.slice(); for (const grid of list.slice(1)) for (let i = 0; i < solid.length; i++) solid[i] |= grid.solid[i]; return solid; }, ways = [...directions(lines), ...parts ? fan(lines) : []], look = solid => even(expose({ solid, dims }, ways), solid, dims);
  let zone = null;
  if (hair) hair.solid = close(hair.solid, dims, Math.round(.016 / size));
  const whole = hair && look(united(grids)), outfit = clothes.length ? united([grids[0], ...clothes]) : null, worn = outfit && look(outfit), all = whole ?? worn, deep = Math.round((parts && size > .006 ? .22 : .07) / size);
  if (hair) {
    zone = stepsTo(voxelise(soup, size, t => layerOf(t) !== 1 && !soup.base?.[t]).solid, dims, Math.round(.04 / size)).map(steps => +(steps === 255));
    grids[0].solid = grids[0].solid.map((v, i) => v | hair.solid[i] & zone[i]);
  }
  let slit = [];
  const parted = at => { const [x, y, z] = [at % dims[0], Math.floor(at / dims[0]) % dims[1], Math.floor(at / dims[0] / dims[1])].map((c, k) => grids[0].lo[k] + (c + .5) * size); return slit.some(p => Math.abs(p[1] - y) < open && Math.hypot(p[0] - x, p[2] - z) < 2 * open); };
  // `over` lists the clothes that lie on this layer. What they hide of the body
  // and of what stays on it counts as solid, or one would look down into the
  // trousers of somebody without a chest. It is open under their hems, and up to
  // `gap` metres between the cloth and the front of what it lies on, or this
  // layer would follow the inside of the jacket and not the trousers, or come out
  // over a shirt between the two that is loose as well. A coat
  // under the strap of a bag stays as hollow as any other. A jacket alone has
  // more openings than one that somebody wears, so air must follow close below.
  // Behind the slit of a coat one sees between the legs, so nothing fills that.
  const volume = (grid, over) => {
    const dark = grid.solid.slice(), inside = new Uint8Array(dark.length), [nx, ny, nz] = dims;
    if (over.length && !grid.layer) {
      const { position: P, normal: N, index } = soup, free = dark.map((yes, i) => +(!yes && worn[i] < seen && !over.some(({ solid, cave }) => solid[i] || cave[i]))), front = new Uint8Array(dark.length);
      const cell = v => [2, 1, 0].reduce((at, k) => at * dims[k] + Math.floor((P[3 * v + k] + 2 * size * N[3 * v + k] - grid.lo[k]) / size), 0), covered = soup.part.map((_, t) => +((layerOf(t) === grid.layer || layerOf(t) > 2) && [0, 1, 2].some(k => free[cell(index[3 * t + k])])));
      for (let out = size; out <= gap; out += size) voxelise(soup, size, t => covered[t], out).solid.forEach((yes, i) => { if (yes) front[i] = free[i]; });
      const steps = stepsTo(united(over), dims, Math.round(2 * gap / size), front);
      for (let i = 0; i < dark.length; i++) if (free[i] && steps[i] === 255 && !parted(i)) dark[i] = 1;
    }
    const exposure = look(dark), open = at => {
      if (!worn) return true;
      for (let k = 0; k < deep && !outfit[at]; k++, at -= nx) if (worn[at] >= seen || over.some(({ cave }) => cave[at])) return true;
      return false;
    };
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const at = (z * ny + y) * nx + x;
      inside[at] = dark[at] || y > 2 && exposure[at] < seen ? 1 : 0;
    }
    const cave = hollow(inside, grid.solid, open, dims, deep), wide = Math.round(.024 / size);
    largest(inside, dims, (aside - grid.lo[0]) / size);
    tidy(inside, dims);
    lower(inside, cave, dims, wide);
    return { ...grid, inside, cave, wide, ledges: parts };
  };
  const over = clothes.reduce((list, grid) => [...list, volume(grid, list)], []), volumes = [volume(grids[0], over), ...hair ? [volume(hair, [])] : [], ...over];
  const wrap = (volume, l) => {
    const layer = layers[l], mesh = net(volume), others = volumes.filter(other => other !== volume);
    // Where a cell holds both, the one that a line inwards meets first hides the
    // other. Near what the loose layer grows from, only the first mesh shows.
    const first = t => {
      const P = mesh.position, [a, b, c] = mesh.index.subarray(3 * t, 3 * t + 3).map(v => 3 * v), at = [0, 1, 2].map(k => (P[a + k] + P[b + k] + P[c + k]) / 3), u = [0, 1, 2].map(k => P[b + k] - P[a + k]), v = [0, 1, 2].map(k => P[c + k] - P[a + k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1, hit = rays.cast(...at.map((x, k) => x + 1.2 * size * n[k] / l), ...n.map(x => -x / l), 3 * size, accept);
      return hit ? layerOf(hit.triangle) : layer;
    };
    const own = (front, back) => [0, 1, 2].some(k => volume.solid[back + k * (back - front)]), clad = front => others.some(other => other.layer !== 1 && other.inside[front]) || !volume.cave[front] && worn?.[front] < seen;
    // A back stays whole when only the hair on it hides it, as that swings to the
    // side. Where clothes hide something with nothing of its own beneath, such as
    // the way from a shirt out to the jacket over it, only a rim stays, and none
    // that lies on a shirt which is loose as well.
    const onShirt = (front, back) => [0, 1, 2, 3].some(k => others.some(other => other.layer > 2 && other.solid[back + k * (back - front)]));
    const stays = (front, back) => {
      if (layer === 1) return reach;
      if (!clad(front)) return Infinity;
      if (!layer && parted(front)) return own(front, back) ? Infinity : 0;
      return own(front, back) ? below : !layer && onShirt(front, back) ? 0 : rim;
    };
    accept.layer = null;
    if (all) veil(mesh, (front, back, t) => {
      if (zone?.[back] && (layer === 1 || !clad(front))) return layer === 1;
      return others.some(({ inside }) => inside[front]) || !volume.cave[front] && all[front] < seen || volume.solid[back] && others.some(({ solid }) => solid[back]) && first(t) !== layer;
    }, stays);
    if (all) dropStray(mesh, own);
    mesh.shows = new Uint8Array(mesh.position.length / 3).fill(layer);
    if (!layer) mesh.kinds.forEach((_, t) => { if (!all || zone?.[mesh.sides[2 * t + 1]]) for (const v of mesh.index.subarray(3 * t, 3 * t + 3)) if (!mesh.veiled?.[v]) mesh.shows[v] = anyLayer; });
    smooth(mesh, 2, .5);
    const normal = vertexNormals(mesh), { position } = mesh;
    // The grid stands about half a cell proud. Pull it back onto the surface.
    // At the ends of hair a line inwards runs along the strands and in between them.
    // What it meets there tells nothing, and the hair would end up to 14 mm too high.
    for (let i = 0; i < position.length; i += 3) {
      const [x, y, z] = [normal[i], normal[i + 1], normal[i + 2]], out = 1.2 * size;
      accept.layer = mesh.shows[i / 3];
      const hit = rays.cast(position[i] + out * x, position[i + 1] + out * y, position[i + 2] + out * z, -x, -y, -z, 3 * size, accept);
      const least = -.3 * size, move = !hit ? least : along(soup, hit.triangle, x, y, z) ? Math.max(least, out - hit.t) : out - hit.t;
      position[i] += move * x; position[i + 1] += move * y; position[i + 2] += move * z;
    }
    accept.layer = null;
    smooth(mesh, 1, .35);
    const open = openUp(mesh, size, aside);
    // Only what lies farther out covers clothes that come away. The dress behind
    // a strap doesn't, or both would step back alike.
    if (!layer) {
      cover(open, soup, rays, accept, aside);
      open.veiled.forEach((yes, v) => { if (yes) open.under[v] = 1; });
    } else if (layer > 1) cover(open, soup, rays, (t, ...at) => layerOf(t) > 0 && layerOf(t) < layer && accept(t, ...at), aside);
    return open;
  };
  const meshes = volumes.map(wrap), closed = join(meshes, layers);
  slit = slitOf?.(closed) ?? slit;
  if (!slit.length) return closed;
  volumes[0] = volume(grids[0], over);
  return join([wrap(volumes[0], 0), ...meshes.slice(1)], layers);
}

// Does a line in the direction x, y, z run along the strands of this triangle more than across them?
function along({ position: P, index, part, parts }, t, x, y, z) {
  if (!parts[part[t]].cards) return false;
  const [a, b, c] = [3 * index[3 * t], 3 * index[3 * t + 1], 3 * index[3 * t + 2]];
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  return Math.abs(nx * x + ny * y + nz * z) < Math.SQRT1_2 * Math.hypot(nx, ny, nz);
}

function join(meshes, layers) {
  const total = key => meshes.reduce((sum, mesh) => sum + mesh[key].length, 0), n = total('wall'), each = ['wall', 'under', 'veiled', 'shows'];
  const out = { position: new Float32Array(3 * n), index: new Uint32Array(total('index')), layer: new Uint8Array(n), ...Object.fromEntries(each.map(key => [key, new meshes[0][key].constructor(n)])) };
  let v = 0, k = 0;
  meshes.forEach((mesh, l) => {
    out.position.set(mesh.position, 3 * v);
    for (const key of each) out[key].set(mesh[key], v);
    out.layer.fill(layers[l], v, v + mesh.wall.length);
    out.index.set(mesh.index.map(i => i + v), k);
    v += mesh.wall.length;
    k += mesh.index.length;
  });
  return out;
}
