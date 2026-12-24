import { Vector3 } from 'three';
import { plain } from '../geometry.mjs';

const { abs, hypot, min, max } = Math;

// Corners of every triangle before subdivision, which keeps the original
// vertices and adds the new ones after them. `within` marks the vertices to stay
// among.
export function sourceFaces({ index, userData: { fullIndex, sourceIndex } }, within) {
  const full = plain(sourceIndex ?? fullIndex ?? index), out = [];
  for (let k = 0; k < full.length; k += 3) if (!within || within[full[k]] && within[full[k + 1]] && within[full[k + 2]]) out.push([full[k], full[k + 1], full[k + 2]]);
  return out;
}

// Trace the rim of the opening between the lids: the line where the skin turns
// from facing forwards into the margin. It is a level set of the rest normal,
// closed round the pupil, so it needs no vertex numbers and survives any
// change of topology. Returns both lids from the inner to the outer corner as
// barycentric weights, which pose and subdivide with the skin.
export function lidLine(body, centre, radius, sign, count = 41, level = .42) {
  const { position, normal } = body.geometry.attributes;
  const point = i => new Vector3().fromBufferAttribute(position, i).sub(centre);
  const key = p => Math.round(p.x * 2e6) + ',' + Math.round(p.y * 2e6) + ',' + Math.round(p.z * 2e6);
  const nodes = new Map(), links = new Map(), beside = new Uint8Array(position.count), at = plain(position);
  for (let i = 0; i < beside.length; i++) {
    const x = at[3 * i] - centre.x, y = at[3 * i + 1] - centre.y, z = at[3 * i + 2] - centre.z;
    beside[i] = !(Math.sqrt(x * x + y * y + z * z) > 2.1 * radius || z < -.1 * radius);
  }
  for (const ids of sourceFaces(body.geometry, beside)) {
    const p = ids.map(point);
    const ends = [];
    for (let j = 0; j < 3; j++) {
      const m = (j + 1) % 3, a = normal.getZ(ids[j]), b = normal.getZ(ids[m]);
      if ((a < level) === (b < level)) continue;
      // Order each edge by position: triangles share it, texture seams do not.
      const [ka, kb] = [key(p[j]), key(p[m])], flip = ka > kb;
      const t = (level - a) / (b - a), id = flip ? kb + '|' + ka : ka + '|' + kb;
      if (!nodes.has(id)) nodes.set(id, { at: p[j].clone().lerp(p[m], t), weights: [[ids[j], 1 - t], [ids[m], t]] });
      ends.push(id);
    }
    if (ends.length !== 2) continue;
    for (const [a, b] of [ends, [ends[1], ends[0]]]) {
      if (!links.has(a)) links.set(a, new Set());
      links.get(a).add(b);
    }
  }
  // Walk each closed chain and keep the smallest one that encloses the pupil.
  let best, extent = Infinity;
  const seen = new Set();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const chain = [];
    for (let at = start; at && !seen.has(at);) {
      seen.add(at);
      chain.push(nodes.get(at));
      at = [...links.get(at)].find(next => !seen.has(next));
    }
    let turn = 0, size = 0;
    for (let i = 0; i < chain.length; i++) {
      const a = chain[i].at, b = chain[(i + 1) % chain.length].at;
      turn += Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
      size = max(size, hypot(a.x, a.y));
    }
    if (chain.length > 12 && abs(turn) > 5 && size < extent) {
      best = chain;
      extent = size;
    }
  }
  if (!best) return;

  // Cut at the corners and resample both halves evenly along their length.
  const n = best.length;
  let inner = 0, outer = 0;
  for (let i = 0; i < n; i++) {
    if (sign * best[i].at.x < sign * best[inner].at.x) inner = i;
    if (sign * best[i].at.x > sign * best[outer].at.x) outer = i;
  }
  function half(step) {
    const path = [];
    for (let i = inner; ; i = (i + step + n) % n) {
      path.push(best[i]);
      if (i === outer) break;
    }
    const along = [0];
    for (let i = 1; i < path.length; i++) along.push(along[i - 1] + path[i].at.distanceTo(path[i - 1].at));
    const samples = [];
    for (let k = 0, i = 1; k < count; k++) {
      const s = along.at(-1) * k / (count - 1);
      while (i < path.length - 1 && along[i] < s) i++;
      const t = min(1, max(0, (s - along[i - 1]) / (along[i] - along[i - 1] || 1)));
      samples.push([...path[i - 1].weights.map(([v, w]) => [v, w * (1 - t)]), ...path[i].weights.map(([v, w]) => [v, w * t])]);
    }
    return { samples, height: path.reduce((sum, node) => sum + node.at.y, 0) / path.length };
  }
  const [a, b] = [half(1), half(-1)];
  return a.height > b.height ? { upper: a.samples, lower: b.samples } : { upper: b.samples, lower: a.samples };
}

// The rims of both eyes on each level of detail, the left eye first. On a coarser
// skin, take the level set that comes closest to the rim of the first one.
export function rimLines(bodies, centres, radius) {
  const next = new Vector3(), a = new Vector3(), b = new Vector3();
  const place = (body, row, out) => row.reduce((sum, [i, w]) => sum.addScaledVector(next.fromBufferAttribute(body.geometry.attributes.position, i), w), out.set(0, 0, 0));
  const trace = (body, level) => centres.map((centre, e) => lidLine(body, centre, radius, e ? -1 : 1, 41, level));
  const rims = trace(bodies[0]);
  if (!rims.every(Boolean)) return bodies.map(() => rims);
  return [rims, ...bodies.slice(1).map(body => {
    const tries = [.2, .3, .42, .5, .55, .6].map(level => trace(body, level));
    return rims.map((rim, e) => {
      let best, least = Infinity;
      for (const { [e]: line } of tries) if (line) {
        const off = ['upper', 'lower'].reduce((sum, key) => sum + line[key].reduce((sum, row, i) => sum + place(body, row, a).distanceTo(place(bodies[0], rim[key][i], b)), 0), 0);
        if (off < least) [best, least] = [line, off];
      }
      return best;
    });
  })];
}
