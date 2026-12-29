// Teeth, gums and palate as height maps on a millimetre grid. Looking a point up
// takes the place of a search through several thousand triangles.
import { Vector3 } from 'three';

const STEP = 1, RIM = 20, AXES = { front: [0, 2, 1], edge: [0, 1, 2] };

// `front`: how far forward the surface reaches over (x, up).
// `edge`: how far the surface reaches towards the bite over (x, back).
class HeightMap {
  constructor([x0, y0], [x1, y1], sign) {
    Object.assign(this, { x0, y0, sign, w: Math.round((x1 - x0) / STEP) + 1, h: Math.round((y1 - y0) / STEP) + 1 });
    this.values = new Float32Array(this.w * this.h).fill(NaN);
  }

  add(a, b, c) {
    const { x0, y0, w, h, sign, values } = this;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) return;
    const i0 = Math.max(0, Math.ceil((Math.min(a[0], b[0], c[0]) - x0) / STEP - 1e-6)), i1 = Math.min(w - 1, Math.floor((Math.max(a[0], b[0], c[0]) - x0) / STEP + 1e-6));
    const j0 = Math.max(0, Math.ceil((Math.min(a[1], b[1], c[1]) - y0) / STEP - 1e-6)), j1 = Math.min(h - 1, Math.floor((Math.max(a[1], b[1], c[1]) - y0) / STEP + 1e-6));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + i * STEP, y = y0 + j * STEP;
      const u = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area;
      const v = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const value = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]), k = j * w + i;
      if (!(sign * values[k] >= sign * value)) values[k] = value;
    }
  }

  // The same surface with its ridges widened, for meshes that are too coarse to
  // follow a row of teeth. `tip` is how far from the bite plane a ridge reaches.
  widened(radius, tip) {
    const { w, h, sign, values } = this, out = Object.assign(Object.create(HeightMap.prototype), this, { values: values.slice() });
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const value = values[j * w + i];
      if (!(Math.abs(value) < tip)) continue;
      for (let v = Math.max(0, j - radius); v <= Math.min(h - 1, j + radius); v++) {
        for (let u = Math.max(0, i - radius); u <= Math.min(w - 1, i + radius); u++) {
          const k = v * w + u;
          if ((u - i) ** 2 + (v - j) ** 2 <= radius ** 2 + .5 && !(sign * out.values[k] >= sign * value)) out.values[k] = value;
        }
      }
    }
    return out;
  }

  // The same surface with the spaces of up to `2 * reach` across filled in, as a
  // lip lies over a row of teeth that stand apart.
  spanned(reach) {
    const { w, sign } = this, [out, back] = sign < 0 ? [Math.min, Math.max] : [Math.max, Math.min], over = (list, pick) => list.map((_, k) => {
      const i = k % w, near = list.subarray(k - Math.min(i, reach), k + Math.min(w - 1 - i, reach) + 1).filter(value => value === value);
      return near.length ? pick(...near) : NaN;
    });
    const filled = over(over(this.values, out), back);
    this.values.forEach((value, k) => { if (value === value) filled[k] = out(value, filled[k]); else filled[k] = NaN; });
    return Object.assign(Object.create(HeightMap.prototype), this, { values: filled });
  }

  // The same surface carried on past its far edge, as the bone goes on behind the
  // gums. `sign` is the way to the bite, where the walk along each column starts.
  carried(sign, reach) {
    const { w, h, y0, values } = this, out = Object.assign(Object.create(HeightMap.prototype), this, { values: values.slice() });
    for (let i = 0; i < w; i++) {
      let last = NaN, left = reach;
      for (let j = Math.round(-y0 / STEP); j >= 0 && j < h && left; j -= sign) {
        const value = values[j * w + i];
        // Behind the edge the palate or the floor of the mouth may show. The edge itself may flare forwards.
        if (last !== last || value - last < 3) last = value;
        else if (left--) out.values[j * w + i] = last;
      }
    }
    return out;
  }

  // The surface with a slope below its far edge instead of a step, for skin whose
  // points lie further apart than the edge is deep.
  sloped(sign, reach) {
    const { w, h, values } = this;
    return Object.assign(Object.create(HeightMap.prototype), this, { values: values.map((value, k) => {
      const j = k / w | 0;
      for (let far = 1; far <= reach; far++) {
        const row = j + sign * far, next = row >= 0 && row < h ? values[k + sign * far * w] + .4 * far : NaN;
        if (next < value) value = next;
      }
      return value;
    }) });
  }

  // Bilinear where all four corners are known, otherwise the nearest known one.
  // Off the surface the result is NaN.
  at(x, y) {
    const { x0, y0, w, h, values } = this;
    const u = (x - x0) / STEP, v = (y - y0) / STEP, i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i >= w - 1 || j >= h - 1) return NaN;
    const p = u - i, q = v - j, k = j * w + i;
    const full = (values[k] * (1 - p) + values[k + 1] * p) * (1 - q) + (values[k + w] * (1 - p) + values[k + w + 1] * p) * q;
    return full === full ? full : values[(q < .5 ? j : j + 1) * w + (p < .5 ? i : i + 1)];
  }
}

// The biting edge of the front teeth: the lowest point of the row at each
// millimetre across. The edge itself is thinner than the grid of the maps.
class Rim {
  constructor() {
    this.back = new Float32Array(2 * RIM + 1);
    this.height = new Float32Array(2 * RIM + 1).fill(Infinity);
  }

  add(p, q) {
    if (p[0] > q[0]) [p, q] = [q, p];
    for (let i = Math.max(-RIM, Math.ceil(p[0])); i <= Math.min(RIM, Math.floor(q[0])); i++) {
      const t = q[0] > p[0] ? (i - p[0]) / (q[0] - p[0]) : 0, a = p[1] + t * (q[1] - p[1]), h = p[2] + t * (q[2] - p[2]);
      if (a < 18 && h < this.height[i + RIM]) [this.back[i + RIM], this.height[i + RIM]] = [a, h];
    }
  }

  // A lip spans the notches between the teeth.
  smooth() {
    // Where a tooth is missing or still short, the edge runs on from one neighbour to the next.
    const known = [...this.height.keys()].filter(i => this.height[i] < Infinity);
    known.forEach((to, k) => {
      const from = known[k - 1] ?? to;
      for (let i = from + 1; i < to; i++) for (const list of [this.back, this.height]) list[i] = list[from] + (i - from) / (to - from) * (list[to] - list[from]);
    });
    const { back, height } = this, over = (list, i, reach) => list.slice(Math.max(0, i - reach), i + reach + 1);
    const low = height.map((_, i) => Math.min(...over(height, i, 3)));
    const mean = list => list.map((_, i) => over(list, i, 2).reduce((sum, v, k, all) => sum + v / all.length, 0));
    Object.assign(this, { height: mean(low), back: mean(back) });
  }

  at(x) {
    const u = Math.min(2 * RIM - 1e-3, Math.max(0, x + RIM)), i = u | 0, t = u - i, { back, height } = this;
    return [back[i] + t * (back[i + 1] - back[i]), height[i] + t * (height[i + 1] - height[i])];
  }
}

// `spaced` rows are those of a child, with room between the teeth.
export function heightMap(parts, toMouth, headIndex, tongue, { spaced = false } = {}) {
  const maps = { spaced };
  for (const [jaw, sign] of [['upper', -1], ['lower', 1]]) {
    maps[jaw] = {
      // Backwards is positive, so the front is the smallest value.
      front: new HeightMap([-34, -26], [34, 26], -1),
      edge: new HeightMap([-34, -8], [34, 56], sign),
    };
  }
  const p = new Vector3(), rim = maps.upper.rim = new Rim();
  for (const { mesh, positions } of parts) {
    const { index, attributes: { skinIndex, skinWeight } } = mesh.geometry, count = positions.length / 3;
    const points = new Float32Array(positions.length), upper = new Uint8Array(count), moving = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      p.fromArray(positions, 3 * i).applyMatrix4(toMouth).toArray(points, 3 * i);
      let share = 0;
      for (let j = 0; j < 4; j++) {
        const joint = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
        if (joint === headIndex) share += w;
        if (w && tongue.includes(joint)) moving[i] = 1;
      }
      upper[i] = share > .5;
    }
    const pick = (i, axes) => axes.map(a => points[3 * i + a]);
    for (let f = 0; f < index.count; f += 3) {
      const ids = [index.getX(f), index.getX(f + 1), index.getX(f + 2)], own = maps[upper[ids[0]] ? 'upper' : 'lower'];
      // A merged mouth holds the tongue too, and that meets the rest.
      if (ids.some(i => moving[i])) continue;
      // Of the soft parts only the veil counts, as the end of the palate.
      const soft = mesh.material.name === 'Human_throat';
      if (soft && ids.some(i => points[3 * i + 2] < 3 || points[3 * i + 1] > 64)) continue;
      if (own === maps.upper && ids.some(i => points[3 * i + 2] < 3)) {
        const face = ids.map(i => points.subarray(3 * i, 3 * i + 3));
        face.forEach((a, k) => rim.add(a, face[(k + 1) % 3]));
      }
      for (const kind of ['front', 'edge']) own[kind].add(...ids.map(i => pick(i, AXES[kind])));
    }
  }
  rim.smooth();
  if (spaced) for (const own of [maps.upper, maps.lower]) for (const kind of ['front', 'edge']) own[kind] = own[kind].spanned(4);
  maps.upper.wall = maps.upper.front.carried(-1, 5);
  maps.lower.wall = maps.lower.front.carried(1, 5);
  if (spaced) maps.lower.wall = maps.lower.wall.sloped(1, 4);
  return maps;
}

// The same maps for the lips of somebody who wears something on the front of the
// teeth. A lip spans the room between its parts.
export function overWorn(maps, parts, toMouth, headIndex) {
  const own = { spaced: maps.spaced }, p = new Vector3();
  for (const jaw of ['upper', 'lower']) {
    const front = Object.assign(Object.create(HeightMap.prototype), maps[jaw].front, { values: new Float32Array(maps[jaw].front.values.length).fill(NaN) });
    const edge = Object.assign(Object.create(HeightMap.prototype), maps[jaw].edge, { values: maps[jaw].edge.values.slice() });
    own[jaw] = { ...maps[jaw], front, edge };
  }
  for (const { mesh, positions } of parts) {
    const { index, attributes: { skinIndex } } = mesh.geometry;
    for (let f = 0; f < index.count; f += 3) {
      const ids = [0, 1, 2].map(k => index.getX(f + k)), { front, edge } = own[skinIndex.getX(ids[0]) === headIndex ? 'upper' : 'lower'];
      const points = ids.map(i => p.fromArray(positions, 3 * i).applyMatrix4(toMouth).toArray());
      front.add(...points.map(a => AXES.front.map(axis => a[axis])));
      edge.add(...points.map(a => AXES.edge.map(axis => a[axis])));
    }
  }
  for (const [jaw, sign] of [['upper', -1], ['lower', 1]]) {
    const { front } = own[jaw], over = front.spanned(3), { values } = maps[jaw].front;
    front.values = over.values.map((value, k) => value < values[k] || values[k] !== values[k] ? value : values[k]);
    own[jaw].wall = front.carried(sign, 5);
  }
  return own;
}
