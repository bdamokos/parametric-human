import { BufferAttribute } from 'three';
import { passCover } from '../shared/own-geometry.mjs';
import { project } from './contact-indent-field.mjs';

// At most a tenth of a radius per edge through both the dent and the rim.
// Stop at a complete subdivision level even for very narrow or numerous loads.
const STEP = .10, MAX_ADDED = 16384, MAX_PASSES = 16;

function visible(index, { start, count }) {
  return start === 0 && count >= index.length ? index : index.subarray(start, start + count);
}

// Separate attribute vertices along a UV seam must agree on every edge cut.
// Give coincident posed points one number without welding their attributes.
function representatives(points, limit) {
  // Hash rounded coordinates into a sparse table, checking all three on a
  // collision. Store index + 1 so that empty slots have the value zero.
  const ids = new Uint32Array(limit), table = new Uint32Array(2 * points.length / 3 + 1);
  for (let i = 0; i < points.length; i += 3) {
    const x = Math.round(points[i] * 1e7), y = Math.round(points[i + 1] * 1e7), z = Math.round(points[i + 2] * 1e7);
    let slot = ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0) % table.length;
    while (table[slot]) {
      const j = 3 * (table[slot] - 1);
      if (x === Math.round(points[j] * 1e7) && y === Math.round(points[j + 1] * 1e7) && z === Math.round(points[j + 2] * 1e7)) break;
      slot = (slot + 1) % table.length;
    }
    table[slot] ||= i / 3 + 1;
    ids[i / 3] = table[slot] - 1;
  }
  return ids;
}

function distanceSq(p, a, b) {
  a *= 3;
  b *= 3;
  return (p[a] - p[b]) ** 2 + (p[a + 1] - p[b + 1]) ** 2 + (p[a + 2] - p[b + 2]) ** 2;
}

// Test triangle bounds, since the entire footprint can lie inside one face.
function mark(points, index, field, split) {
  const p = project(points, field), { a, b, reach, rimReach } = field;
  for (let k = 0; k < p.length; k += 3) {
    p[k] /= a;
    p[k + 1] /= b;
    p[k + 2] /= reach;
  }
  for (let f = 0; f < index.length; f += 3) {
    const i = index[f], j = index[f + 1], k = index[f + 2], u = i * 3, v = j * 3, w = k * 3;
    if (Math.min(p[u + 2], p[v + 2], p[w + 2]) >= 1 || Math.max(p[u + 2], p[v + 2], p[w + 2]) <= -1) continue;
    const x = Math.max(0, Math.min(p[u], p[v], p[w]), -Math.max(p[u], p[v], p[w]));
    const y = Math.max(0, Math.min(p[u + 1], p[v + 1], p[w + 1]), -Math.max(p[u + 1], p[v + 1], p[w + 1]));
    if (x * x + y * y >= rimReach * rimReach) continue;
    if (distanceSq(p, i, j) > STEP * STEP) split(i, j);
    if (distanceSq(p, j, k) > STEP * STEP) split(j, k);
    if (distanceSq(p, k, i) > STEP * STEP) split(k, i);
  }
}

// Rotate the face so the cut sides come first. With two cuts, take the
// shorter diagonal across the remaining quadrilateral to avoid thin slivers.
function divide(add, points, a, b, c, ab, bc, ca) {
  const cuts = !!ab + !!bc + !!ca;
  if (!cuts) return add(a, b, c);
  if (cuts === 3) {
    add(a, ab, ca); add(ab, b, bc); add(ca, bc, c); add(ab, bc, ca);
    return;
  }
  while (!ab || (cuts === 2 && !bc)) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
  if (cuts === 1) {
    add(a, ab, c); add(ab, b, c);
    return;
  }
  add(ab, b, bc);
  if (distanceSq(points, a, bc) < distanceSq(points, ab, c)) {
    add(a, ab, bc); add(a, bc, c);
  } else {
    add(a, ab, c); add(ab, bc, c);
  }
}

export function refine(geometry, before, index, fields) {
  const n = before.length / 3, limit = n + MAX_ADDED, edges = [];
  const key = (i, j) => Math.min(i, j) * limit + Math.max(i, j);
  let { drawRange, groups } = geometry, ids, points;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const wanted = new Map(), made = new Map(), active = visible(index, drawRange), touched = new Uint8Array(limit);
    const split = (i, j) => {
      ids ??= representatives(before, limit);
      touched[ids[i]] = touched[ids[j]] = 1;
      wanted.set(key(ids[i], ids[j]), 0);
    };
    for (const field of fields) mark(before, active, field, split);
    if (!wanted.size || before.length / 3 + wanted.size > limit) break;
    if (!points) {
      points = new Float64Array(limit * 3);
      points.set(before);
    }
    // One point per actual edge, one split decision per geometric edge.
    function midpoint(i, j) {
      const seam = key(ids[i], ids[j]), first = wanted.get(seam);
      if (first === undefined) return 0;
      const edge = key(i, j);
      if (made.has(edge)) return made.get(edge);
      const m = n + edges.length / 2;
      if (!first) wanted.set(seam, m);
      ids[m] = first || m;
      made.set(edge, m);
      edges.push(i, j);
      for (let k = 0; k < 3; k++) points[3 * m + k] = .5 * (points[3 * i + k] + points[3 * j + k]);
      return m;
    }
    const offsets = new Uint32Array(index.length / 3 + 1), start = edges.length;
    const Index = limit > 65535 ? Uint32Array : Uint16Array;
    const next = new Index(Math.min(index.length * 4, index.length + 6 * (limit - before.length / 3)));
    let end = 0;
    const add = (a, b, c) => { next[end++] = a; next[end++] = b; next[end++] = c; };
    for (let f = 0; f < index.length; f += 3) {
      const a = index[f], b = index[f + 1], c = index[f + 2];
      // Distant faces need no edge lookups.
      if (touched[ids[a]] + touched[ids[b]] + touched[ids[c]] < 2) add(a, b, c);
      else divide(add, points, a, b, c, midpoint(a, b), midpoint(b, c), midpoint(c, a));
      offsets[f / 3 + 1] = end;
      if (edges.length > 2 * MAX_ADDED || end > next.length) break;
    }
    if (edges.length > 2 * MAX_ADDED || end > next.length) {
      edges.length = start;
      break;
    }
    // Children stay contiguous and inherit their parent's material and visibility.
    const offset = i => i >= index.length ? end + i - index.length : offsets[i / 3];
    const remap = range => {
      const start = offset(range.start);
      return { ...range, start, count: offset(range.start + range.count) - start };
    };
    groups = groups.map(remap);
    drawRange = remap(drawRange);
    before = points.subarray(0, 3 * (n + edges.length / 2));
    index = next.subarray(0, end);
  }
  if (edges.length) index = index.slice();
  const refinement = edges.length ? { edges, index, drawRange, groups } : undefined;
  return { before, index: visible(index, drawRange), refinement };
}

// Interpolate in attribute units. In particular a packed colour or weight
// must be decoded before doing arithmetic and encoded on the way back.
function extend(source, edges, joint, floating) {
  const { count, itemSize, normalized } = source;
  const Type = floating || source.isFloat16BufferAttribute ? Float32Array : source.array.constructor;
  const target = new BufferAttribute(new Type((count + edges.length / 2) * itemSize), itemSize, Type === source.array.constructor && normalized);
  target.name = source.name;
  target.setUsage(source.isInterleavedBufferAttribute ? source.data.usage : source.usage);
  if (source.gpuType !== undefined) target.gpuType = source.gpuType;
  if (!source.isInterleavedBufferAttribute && Type === source.array.constructor) target.array.set(source.array);
  else for (let i = 0; i < count; i++) {
    for (let k = 0; k < itemSize; k++) {
      const value = source.isFloat16BufferAttribute ? source['get' + 'XYZW'[k]](i) : source.getComponent(i, k);
      target.setComponent(i, k, value);
    }
  }
  if (joint) return target;
  // Later rounds may halve a midpoint again. Round packed channels only
  // once, at the end of each vertex's interpolation.
  const exact = target.normalized && new Float64Array(edges.length / 2 * itemSize);
  const component = (i, k) => exact && i >= count ? exact[(i - count) * itemSize + k] : target.getComponent(i, k);
  for (let m = count, e = 0; e < edges.length; e += 2, m++) {
    for (let k = 0; k < itemSize; k++) {
      const value = .5 * (component(edges[e], k) + component(edges[e + 1], k));
      if (exact) exact[(m - count) * itemSize + k] = value;
      target.setComponent(m, k, value);
    }
  }
  return target;
}

function blend({ skinIndex, skinWeight }, start, edges) {
  for (let m = start, e = 0; e < edges.length; e += 2, m++) {
    const weights = new Map();
    for (const i of [edges[e], edges[e + 1]]) for (let k = 0; k < 4; k++) {
      const joint = skinIndex.getComponent(i, k), w = skinWeight.getComponent(i, k);
      if (w) weights.set(joint, (weights.get(joint) ?? 0) + w);
    }
    const keep = [...weights].sort(([i, a], [j, b]) => b - a || i - j).slice(0, 4);
    const sum = keep.reduce((s, [, w]) => s + w, 0);
    // Give rounding residue from packed weights to the largest influence.
    let remaining = 1;
    for (let k = keep.length - 1; k >= 0; k--) {
      skinIndex.setComponent(m, k, keep[k][0]);
      skinWeight.setComponent(m, k, k ? keep[k][1] / sum : remaining);
      remaining -= skinWeight.getComponent(m, k);
    }
  }
}

export function extendGeometry(geometry, { edges, index, groups, drawRange }) {
  const { attributes, morphAttributes } = geometry, start = attributes.position.count;
  const skin = attributes.skinIndex && attributes.skinWeight;
  for (const [name, attribute] of Object.entries(attributes)) {
    const joint = skin && (name === 'skinIndex' || name === 'skinWeight');
    // The inverse pose correction can exceed the range of a packed normal.
    attributes[name] = extend(attribute, edges, joint, name === 'position' || name === 'normal');
  }
  if (skin) {
    blend(attributes, start, edges);
    passCover({ skinWeight: skin }, attributes, edges);
  }
  geometry.morphAttributes = {};
  for (const [name, targets] of Object.entries(morphAttributes)) {
    geometry.morphAttributes[name] = targets.map(attribute => extend(attribute, edges));
  }
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.groups = groups;
  geometry.setDrawRange(drawRange.start, drawRange.count);
}
