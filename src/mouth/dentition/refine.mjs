// Finer teeth and gums for one figure. The meshes of the bases have a corner every
// millimetre or two, which shows in the biting edges and in the margin of the gums.
import { BufferAttribute, Vector3 } from 'three';
import { zoneAt } from './gums.mjs';

// Points between four neighbours on a smooth curve, and at one of them.
const BETWEEN = [[-1, -.0625], [0, .5625], [1, .5625], [2, -.0625]], ON = [[0, 1]];

// New vertices as weighted sums of old ones. Joints are those of the heaviest.
function resample(geometry, vertices, index) {
  const make = source => {
    const { itemSize } = source, whole = !source.normalized && !(source.array instanceof Float32Array), array = whole ? new source.array.constructor(vertices.length * itemSize) : new Float32Array(vertices.length * itemSize);
    vertices.forEach((parts, v) => {
      if (whole) {
        const [heavy] = parts.reduce((a, b) => b[1] > a[1] ? b : a);
        for (let k = 0; k < itemSize; k++) array[v * itemSize + k] = source.getComponent(heavy, k);
      } else for (const [i, w] of parts) for (let k = 0; k < itemSize; k++) array[v * itemSize + k] += w * source.getComponent(i, k);
    });
    return new BufferAttribute(array, itemSize);
  };
  geometry.attributes = Object.fromEntries(Object.entries(geometry.attributes).map(([name, source]) => [name, make(source)]));
  geometry.morphAttributes = Object.fromEntries(Object.entries(geometry.morphAttributes).map(([name, list]) => [name, list.map(make)]));
  const { normal } = geometry.attributes, n = new Vector3();
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, ...n.fromBufferAttribute(normal, i).normalize().toArray());
  geometry.setIndex(index);
}

/** Halve the steps round and up the crowns from the first premolar on, along smooth curves. */
export function refineCrowns(geometry, crowns) {
  const { uv } = geometry.attributes, vertices = [], places = [], index = [], old = geometry.index;
  for (const crown of crowns) {
    const { first, count, grid, number } = crown, start = vertices.length;
    const triangles = [];
    for (let f = 0; f < old.count; f += 3) if (old.getX(f) >= first && old.getX(f) < first + count) triangles.push([0, 1, 2].map(k => old.getX(f + k)));
    if (number % 10 > 4) {
      for (let i = first; i < first + count; i++) {
        vertices.push([[i, 1]]);
        places.push([uv.getX(i), uv.getY(i)]);
      }
      for (const ids of triangles) index.push(...ids.map(i => i - first + start));
      continue;
    }
    const round = grid[0].ids.length - 1, rows = 2 * grid.length - 1, across = 2 * round;
    for (let r = 0; r < rows; r++) for (let c = 0; c <= across; c++) {
      const row = r >> 1, column = c >> 1, parts = [];
      for (const [dr, wr] of r % 2 ? BETWEEN : ON) for (const [dc, wc] of c % 2 ? BETWEEN : ON) {
        parts.push([grid[Math.min(grid.length - 1, Math.max(0, row + dr))].ids[(column + dc + round) % round], wr * wc]);
      }
      vertices.push(parts);
      const high = k => uv.getY(grid[k].ids[0]);
      places.push([c / across, r % 2 ? (high(row) + high(row + 1)) / 2 : high(row)]);
    }
    // Keep the side that the triangles of the base turn outwards.
    const place = new Map(grid.flatMap(({ ids }, r) => ids.map((i, c) => [i, [r, c]]))), [a, b, c] = triangles[0].map(i => place.get(i));
    const flip = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0;
    for (let r = 0; r < rows - 1; r++) for (let k = 0; k < across; k++) {
      const i = start + r * (across + 1) + k, far = i + across + 1;
      index.push(...flip ? [i, i + 1, far, i + 1, far + 1, far] : [i, far, i + 1, i + 1, far, far + 1]);
    }
  }
  resample(geometry, vertices, index);
  places.forEach(([x, y], i) => geometry.attributes.uv.setXY(i, x, y));
}

/** Split the edges along the margin of the gums until each tooth has a dozen of them, and the edge that shows two dozen. */
export function refineGums(geometry, step = .006) {
  for (let pass = 0; pass < 4; pass++) {
    const { index, attributes: { position, normal, uv } } = geometry, vertices = Array.from({ length: uv.count }, (_, i) => [[i, 1]]), middles = new Map(), out = [], curved = [];
    const split = (i, j) => {
      const key = i < j ? i * uv.count + j : j * uv.count + i;
      if (middles.has(key)) return middles.get(key);
      const zones = [i, j].map(v => zoneAt(uv, v)), inside = zones.every(z => z > .29 && z < .68), edge = zones.every(z => z > .42 && z < .49);
      const wanted = inside && Math.abs(uv.getX(i) - uv.getX(j)) > (edge ? .5 : 1) * step;
      if (wanted) {
        curved.push([vertices.length, i, j]);
        vertices.push([[i, .5], [j, .5]]);
      }
      middles.set(key, wanted ? vertices.length - 1 : -1);
      return middles.get(key);
    };
    for (let f = 0; f < index.count; f += 3) {
      let ids = [0, 1, 2].map(k => index.getX(f + k)), cut = ids.map((i, k) => split(i, ids[(k + 1) % 3]));
      const many = cut.filter(m => m >= 0).length;
      // Turn the triangle until its first edge is split and, with two, its last is not.
      const right = () => !many || many === 3 || (many === 1 ? cut[0] >= 0 : cut[2] < 0);
      while (!right()) [ids, cut] = [[ids[1], ids[2], ids[0]], [cut[1], cut[2], cut[0]]];
      const [a, b, c] = ids, [ab, bc, ca] = cut;
      if (!many) out.push(a, b, c);
      else if (many === 1) out.push(a, ab, c, ab, b, c);
      else if (many === 2) out.push(a, ab, c, ab, bc, c, ab, b, bc);
      else out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    if (!curved.length) return;
    // Bend the new points out to where the normals at both ends say the surface runs.
    const a = new Vector3(), b = new Vector3(), n = new Vector3(), bent = curved.map(([v, i, j]) => {
      const middle = a.fromBufferAttribute(position, i).clone().add(b.fromBufferAttribute(position, j)).multiplyScalar(.5), move = new Vector3();
      if (Math.abs(zoneAt(uv, i) - zoneAt(uv, j)) < .004) for (const [end, k] of [[a, i], [b, j]]) {
        n.fromBufferAttribute(normal, k);
        move.addScaledVector(n, -.25 * end.negate().add(middle).dot(n));
      }
      return [v, move];
    });
    resample(geometry, vertices, out);
    const { position: next } = geometry.attributes;
    for (const [v, move] of bent) next.setXYZ(v, next.getX(v) + move.x, next.getY(v) + move.y, next.getZ(v) + move.z);
  }
}
