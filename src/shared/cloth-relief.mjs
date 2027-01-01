// The clothes as they are posed now, for a search that comes near only some of
// them: groups of triangles in a tree of boxes, and reliefs drawn of them.
import { Vector3 } from 'three';
import { neighbours } from './posed-points.mjs';

// How many triangles are looked at in one short step, and how many groups of them.
const MANY = 512, LISTS = 12;
// Spots all over the clothes, close enough together to stand for them in a
// relief: one on a small triangle, more on a large one, and one of several that
// lie side by side in the pattern. The triangles come in groups of neighbours,
// with their points and their spots.
const pitch = .005, wide = 2 * Math.ceil(.52 / pitch), outside = -1e3, apart = .005;
export function* groupsOf(body) {
  const taken = new Set(), a = new Vector3(), b = new Vector3(), c = new Vector3(), normal = new Vector3(), edge = new Vector3(), cell = v => Math.floor(v / apart) & 1023;
  const groups = [];
  for (const [n, { faces, pattern, movers }] of body.entries()) {
    if (n) yield;
    // The spots of a triangle are those from its start on to the next one's.
    const middles = new Float64Array(faces.length), starts = new Uint32Array(faces.length / 3 + 1), spots = [], parts = [];
    const look = t => {
      const ids = [3 * faces[t], 3 * faces[t + 1], 3 * faces[t + 2]];
      a.fromArray(pattern, ids[0]); b.fromArray(pattern, ids[1]); c.fromArray(pattern, ids[2]);
      for (let k = 0; k < 3; k++) middles[t + k] = (pattern[ids[0] + k] + pattern[ids[1] + k] + pattern[ids[2] + k]) / 3;
      const cuts = Math.min(8, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (2 * apart)));
      normal.subVectors(b, a).cross(edge.subVectors(c, a));
      const X = Math.abs(normal.x), Y = Math.abs(normal.y), Z = Math.abs(normal.z), facing = Z > Math.max(X, Y) ? 2 : Y > X ? 1 : 0, side = 2 * facing + (normal.getComponent(facing) > 0);
      for (let i = 0; i < cuts; i++) for (let j = 0; j < 2 * (cuts - i) - 1; j++) {
        // The middle of each of the triangles it divides into.
        const down = j % 2, u = (i + (1 + down) / 3) / cuts, v = ((j - down) / 2 + (1 + down) / 3) / cuts, w = 1 - u - v;
        const x = u * a.x + v * b.x + w * c.x, y = u * a.y + v * b.y + w * c.y, z = u * a.z + v * b.z + w * c.z;
        const key = ((cell(x) * 1024 + cell(y)) * 1024 + cell(z)) * 6 + side;
        if (taken.has(key)) continue;
        taken.add(key);
        spots.push(ids[0], ids[1], ids[2]);
        parts.push(u, v, w);
      }
      starts[t / 3 + 1] = spots.length;
    };
    for (let t = 0; t < faces.length; t += 3) {
      if (t && t % (3 * MANY) === 0) yield;
      look(t);
    }
    yield;
    const near = [], lists = neighbours(middles, .045, 96);
    yield;
    const gather = list => {
      const mine = new Uint32Array(3 * list.length), corners = [], shares = [];
      list.forEach((t, n) => {
        for (let k = 0; k < 3; k++) mine[3 * n + k] = faces[3 * t + k];
        for (let k = starts[t]; k < starts[t + 1]; k++) { corners.push(spots[k]); shares.push(parts[k]); }
      });
      const ids = Uint32Array.from(new Set(mine));
      near.push({ faces: mine, ids, bones: movers(ids), rests: new Float64Array(6), middle: [0, 1, 2].map(a => list.reduce((sum, t) => sum + middles[3 * t + a], 0) / list.length),
        corners: Uint32Array.from(corners), shares: Float64Array.from(shares), at: new Float64Array(2 * corners.length), posed: 0, placed: 0, drawn: [], box: 0, part: n });
    };
    for (const list of lists) {
      if (near.length && near.length % LISTS === 0) yield;
      gather(list);
    }
    groups.push(near);
  }
  return groups;
}
// A tree of boxes round the groups. The two halves of box k are 2k and 2k + 1.
export function treeOf(groups) {
  let size = 1;
  while (size < groups.length) size *= 2;
  const boxes = new Float64Array(12 * size), leaves = [];
  (function halve(list, k) {
    if (k >= size) {
      const [group] = list;
      for (let a = 0; a < 6; a++) boxes[6 * k + a] = a < 3 ? Infinity : -Infinity;
      if (group) group.box = 6 * k;
      leaves[k - size] = group;
      return;
    }
    const extent = [0, 1, 2].map(a => list.reduce((most, { middle }) => Math.max(most, middle[a]), -Infinity) - list.reduce((least, { middle }) => Math.min(least, middle[a]), Infinity));
    const axis = Math.max(0, extent.indexOf(Math.max(...extent))), half = size / 2 ** (Math.floor(Math.log2(k)) + 1);
    list.sort((p, q) => p.middle[axis] - q.middle[axis]);
    const cut = Math.min(half, Math.ceil(list.length / 2));
    halve(list.slice(0, cut), 2 * k);
    halve(list.slice(cut), 2 * k + 1);
  })([...groups], 1);
  const open = new Int32Array(64), slopes = new Float64Array(12), corners = new Int32Array(12), found = [];
  let mark, take;
  return {
    boxes,
    // Bring the boxes up to date once those of the groups are. A group takes its
    // place with `pose` when a search first comes to it.
    fit(now, pose) {
      mark = now;
      take = pose;
      for (let k = 6 * (size - 1); k > 0; k -= 6) for (let a = 0; a < 3; a++) {
        const p = 2 * k + a, q = p + 6;
        boxes[k + a] = boxes[p] < boxes[q] ? boxes[p] : boxes[q];
        boxes[k + a + 3] = boxes[p + 3] > boxes[q + 3] ? boxes[p + 3] : boxes[q + 3];
      }
    },
    // The groups that reach into a range along each of some ways.
    within(ways, ranges) {
      found.length = 0;
      const n = ways.length;
      for (let w = 0; w < n; w++) {
        const { x, y, z } = ways[w];
        slopes[3 * w] = x; slopes[3 * w + 1] = y; slopes[3 * w + 2] = z;
        corners[3 * w] = x > 0 ? 3 : 0; corners[3 * w + 1] = y > 0 ? 4 : 1; corners[3 * w + 2] = z > 0 ? 5 : 2;
      }
      let count = 1;
      open[0] = 1;
      while (count) {
        const k = open[--count], b = 6 * k;
        let out = false;
        for (let w = 0; w < n && !out; w++) {
          const o = 3 * w, x = slopes[o], y = slopes[o + 1], z = slopes[o + 2], i = corners[o], j = corners[o + 1], l = corners[o + 2];
          // Written so that an empty box, with its numbers beyond all bounds, is out.
          out = !(x * boxes[b + i] + y * boxes[b + j] + z * boxes[b + l] >= ranges[2 * w] - 1e-6 && x * boxes[b + 3 - i] + y * boxes[b + 5 - j] + z * boxes[b + 7 - l] <= ranges[2 * w + 1] + 1e-6);
        }
        if (out) continue;
        if (k < size) { open[count++] = 2 * k; open[count++] = 2 * k + 1; continue; }
        const group = leaves[k - size];
        if (group.posed === mark) { found.push(group); continue; }
        take(group, boxes);
        group.posed = mark;
        open[count++] = k;
      }
      return found;
    },
  };
}
// Where its spots are now, and which way the cloth faces there.
function placeSpots({ corners, shares, at }, p) {
  for (let k = 0, o = 0; k < corners.length; k += 3, o += 6) {
    const i = corners[k], j = corners[k + 1], l = corners[k + 2], v = shares[k + 1], w = shares[k + 2];
    const x = p[i], y = p[i + 1], z = p[i + 2], ax = p[j] - x, ay = p[j + 1] - y, az = p[j + 2] - z, bx = p[l] - x, by = p[l + 1] - y, bz = p[l + 2] - z;
    at[o] = x + v * ax + w * bx; at[o + 1] = y + v * ay + w * by; at[o + 2] = z + v * az + w * bz;
    at[o + 3] = ay * bz - az * by; at[o + 4] = az * bx - ax * bz; at[o + 5] = ax * by - ay * bx;
  }
}

// The clothes as a relief: how far they reach along one way out, by the place
// across it. A cell takes the most of those beside it, so the edge of a relief
// lies a little outside the cloth, where another way out is the shorter one.
// `firm` leaves out what gives way. A relief is made in tiles, each once a point
// comes near, on sheets that all figures share. Cloth well below that point is left
// out until a lower one comes.
const tile = 8, tiles = Math.ceil(wide / tile), row = wide + 2, sheets = [];
let turn = 0;
const newSheet = () => ({
  // Whose cloth is on it.
  user: 0,
  // The cells with the cloth in them, inside a rim, and the tiles emptied for it.
  every: new Float32Array(row * row).fill(outside), hard: new Float32Array(row * row).fill(outside), empty: new Float64Array(tiles * tiles),
  // The relief, the tiles made of it, and down to where each has the cloth.
  all: new Float32Array(wide * wide), firm: new Float32Array(wide * wide), made: new Float64Array(tiles * tiles), floor: new Float64Array(tiles * tiles),
});
// The most of each cell of a tile and those beside it.
function spread(rough, smooth, across, down) {
  for (let n = down * tile, n1 = Math.min(wide, n + tile); n < n1; n++) for (let m = across * tile, m1 = Math.min(wide, m + tile); m < m1; m++) {
    const k = (n + 1) * row + m + 1;
    let most = rough[k];
    for (let r = k - row; r <= k + row; r += row) for (let c = r - 1; c <= r + 1; c++) if (rough[c] > most) most = rough[c];
    smooth[n * wide + m] = most;
  }
}
export function reliefOf({ parts, tree, soft }, middle, [way, u, v], index, posed) {
  const sheet = sheets[index] ??= newSheet(), { every, hard, empty, all, firm, made, floor } = sheet;
  let mark = -1;
  const half = wide / 2, w = way.dot(middle), a0 = u.dot(middle) / pitch - half, b0 = v.dot(middle) / pitch - half;
  function clear(across, down) {
    if (across < 0 || down < 0 || across >= tiles || down >= tiles || empty[down * tiles + across] === mark) return;
    empty[down * tiles + across] = mark;
    for (let n = down * tile, n1 = Math.min(wide, n + tile); n < n1; n++) {
      const k = (n + 1) * row + across * tile + 1, end = Math.min(k + tile, (n + 2) * row - 1);
      every.fill(outside, k, end);
      if (soft) hard.fill(outside, k, end);
    }
  }
  function draw(group) {
    const { points, gives } = parts[group.part], { at } = group;
    if (group.placed !== posed) {
      placeSpots(group, points);
      group.placed = posed;
    }
    for (let o = 0; o < at.length; o += 6) {
      const nx = at[o + 3], ny = at[o + 4], nz = at[o + 5], out = nx * way.x + ny * way.y + nz * way.z;
      // The back of the cloth is no way out, and its edge is none either.
      if (!(out > 0) || out * out < .04 * (nx * nx + ny * ny + nz * nz)) continue;
      const x = at[o], y = at[o + 1], z = at[o + 2], a = (x * u.x + y * u.y + z * u.z) / pitch - a0, b = (x * v.x + y * v.y + z * v.z) / pitch - b0;
      const m = Math.round(a), n = Math.round(b);
      if (m < 0 || n < 0 || m >= wide || n >= wide) continue;
      // Its plane at the middle of the cell. A steep one ends within it.
      const rise = pitch * ((a - m) * (nx * u.x + ny * u.y + nz * u.z) + (b - n) * (nx * v.x + ny * v.y + nz * v.z)) / out;
      const height = x * way.x + y * way.y + z * way.z - w + Math.max(-pitch, Math.min(pitch, rise)), cell = (n + 1) * row + m + 1;
      clear(m / tile | 0, n / tile | 0);
      if (height > every[cell]) every[cell] = height;
      if (soft && !gives && height > hard[cell]) hard[cell] = height;
    }
    group.drawn[index] = mark;
  }
  function make(across, down, low) {
    // Someone else had it meanwhile, so it starts anew.
    if (sheet.user !== mark) sheet.user = mark = ++turn;
    const m = across * tile - 1.5 + a0, n = down * tile - 1.5 + b0, size = tile + 2;
    for (const group of tree.within([u, v, way], [m * pitch, (m + size) * pitch, n * pitch, (n + size) * pitch, w + low - pitch, Infinity])) if (group.drawn[index] !== mark) draw(group);
    for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) clear(across + x, down + y);
    spread(every, all, across, down);
    if (soft) spread(hard, firm, across, down);
    made[down * tiles + across] = mark;
    floor[down * tiles + across] = low;
  }
  // How deep a point lies under it.
  return (p, hard) => {
    const a = (p.x * u.x + p.y * u.y + p.z * u.z) / pitch - a0, b = (p.x * v.x + p.y * v.y + p.z * v.z) / pitch - b0;
    const m = Math.floor(a), n = Math.floor(b), f = a - m, g = b - n;
    if (m < 0 || n < 0 || m > wide - 2 || n > wide - 2) return 0;
    const field = hard ? firm : all, h = p.x * way.x + p.y * way.y + p.z * way.z - w, k = n * wide + m;
    for (let down = n / tile | 0; down <= ((n + 1) / tile | 0); down++) for (let across = m / tile | 0; across <= ((m + 1) / tile | 0); across++) {
      const own = down * tiles + across;
      if (made[own] !== mark || h < floor[own]) make(across, down, h - .02);
    }
    return (1 - g) * ((1 - f) * Math.max(0, field[k] - h) + f * Math.max(0, field[k + 1] - h))
      + g * ((1 - f) * Math.max(0, field[k + wide] - h) + f * Math.max(0, field[k + wide + 1] - h));
  };
}
