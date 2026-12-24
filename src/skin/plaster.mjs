// A sticking plaster: a strip of cloth that copies the skin below it, with its
// joints and expressions, a little above the surface.
import { BufferAttribute, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, SkinnedMesh, SRGBColorSpace, Vector3 } from 'three';
import { fittedPositions, skinBlender } from '../garment.mjs';
import { smooth } from './chart.mjs';

const { abs, cos, hypot, max, min, PI, round, sign, sin, sqrt } = Math;
const WIDE = 19 / 72, W = 256, H = 72;
// The outline of a strip of 72 mm in its picture, which covers 74 by 21 mm: two round ends of 9.5 mm.
const OUTLINE = Array.from({ length: 18 }, (_, i) => {
  const turn = PI * (i % 9 / 8 - .5) + (i < 9 ? 0 : PI);
  return [.5 + ((i < 9 ? 26.5 : -26.5) + 9.5 * cos(turn)) / 74, .5 + 9.5 * sin(turn) / 21];
});
let cloth;
// Air holes in the strip and the outline of the pad below.
function weave() {
  if (cloth) return cloth;
  const data = new Uint8Array(4 * W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = ((i + .5) / W - .5) * 74, y = ((j + .5) / H - .5) * 21;
    const pad = smooth(.8, -.8, max(abs(x) - 12, abs(y) - 7));
    const hole = pad ? 0 : smooth(.75, .35, hypot((x + 100) % 4 - 2, (y + 100) % 4 - 2)), edge = pad * (1 - pad) * 4;
    const light = 255 * (.94 - .4 * hole - .12 * edge + .06 * pad);
    data.set([light, light, light, 255].map(round), 4 * (j * W + i));
  }
  cloth = new DataTexture(data, W, H);
  Object.assign(cloth, { colorSpace: SRGBColorSpace, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return cloth;
}

// The skin along the middle of the strip as steps of `[u, h, s]`: to the right of
// the frame, out of the skin, and the way walked from the middle. A strip that
// comes round to itself, as on an arm, has a `loop`, the way all round.
function section(corners, faces) {
  const links = new Map(), start = { d: Infinity };
  for (const t of faces) {
    const ends = [];
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3], p = corners[a], q = corners[b];
      if (p[1] < 0 === q[1] < 0) continue;
      const w = p[1] / (p[1] - q[1]);
      ends.push({ key: a < b ? a + ' ' + b : b + ' ' + a, u: p[0] + w * (q[0] - p[0]), h: p[2] + w * (q[2] - p[2]) });
    }
    if (ends.length < 2) continue;
    if (ends[0].u > ends[1].u) ends.reverse();
    const [a, b] = ends, long = (b.u - a.u) ** 2 + (b.h - a.h) ** 2 || 1e-12, w = max(0, min(1, -(a.u * (b.u - a.u) + a.h * (b.h - a.h)) / long)), step = { t, ends };
    for (const { key } of ends) links.set(key, [...links.get(key) ?? [], step]);
    const d = hypot(a.u + w * (b.u - a.u), a.h + w * (b.h - a.h));
    if (d < start.d) Object.assign(start, { d, w, step });
  }
  if (!start.step) return null;
  const [left, right] = start.step.ends, mid = [left.u + start.w * (right.u - left.u), left.h + start.w * (right.h - left.h), 0];
  const walk = end => {
    const out = [mid];
    let step = start.step, at = end;
    while (out.length <= faces.length) {
      const [u, h, s] = out.at(-1), way = s + hypot(at.u - u, at.h - h);
      out.push([at.u, at.h, way]);
      const next = links.get(at.key).find(other => other !== step);
      if (!next) break;
      if (next === start.step) return { out, round: true };
      at = next.ends.find(e => e.key !== at.key);
      step = next;
    }
    return { out };
  };
  const on = walk(right), back = walk(left);
  // One way round is enough when it comes back.
  const loop = on.round ? on.out.at(-1)[2] + hypot(left.u - mid[0], left.h - mid[1]) : null;
  const line = loop ? [...on.out, [...mid.slice(0, 2), loop]] : [...back.out.slice(1).reverse().map(([u, h, s]) => [u, h, -s]), ...on.out];
  return { line, loop, first: start.step.t };
}

// How far along the line a point of the skin lies, the way out of the skin
// there, and how far off the line it is. Beyond its ends the line goes on straight.
function alongLine({ line, loop }, u, h) {
  let best = Infinity, s = 0, out;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b, from] = line[i], [c, d, to] = line[i + 1], long = (c - a) ** 2 + (d - b) ** 2;
    // Where the middle lies on an edge, a step of next to nothing has no direction.
    if (long < 1e-6) continue;
    const w = max(!loop && !i ? -Infinity : 0, min(!loop && i + 2 === line.length ? Infinity : 1, ((u - a) * (c - a) + (h - b) * (d - b)) / long));
    const off = (u - a - w * (c - a)) ** 2 + (h - b - w * (d - b)) ** 2;
    if (off < best) [best, s, out] = [off, from + w * (to - from), [(b - d) / sqrt(long), (c - a) / sqrt(long)]];
  }
  return { s: loop && s > loop / 2 ? s - loop : s, out, off: sqrt(best) };
}

// Whether a triangle on the flat strip covers any of it.
function touches([a, b, c], long, wide) {
  for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
    const x = p[1] - q[1], y = q[0] - p[0], at = x * p[0] + y * p[1], inside = sign(x * r[0] + y * r[1] - at), reach = abs(x) * long + abs(y) * wide;
    if (inside && inside * -at + reach < 0) return false;
  }
  return [long, wide].every((far, k) => min(a[k], b[k], c[k]) < far && max(a[k], b[k], c[k]) > -far);
}

// The part of a triangle inside the outline, as corners that hold the share of each corner of the triangle.
function cutOut(uv) {
  let ring = uv.map(([u, v], k) => ({ u, v, of: [0, 1, 2].map(j => +(j === k)) }));
  for (let i = 0; i < OUTLINE.length && ring.length; i++) {
    const [a, b] = OUTLINE[i], [c, d] = OUTLINE[(i + 1) % OUTLINE.length], inside = ({ u, v }) => (c - a) * (v - b) - (d - b) * (u - a), next = [];
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length], from = inside(p), to = inside(q);
      if (from >= 0) next.push(p);
      if (from >= 0 === to >= 0) return;
      const w = from / (from - to), mix = (x, y) => x + w * (y - x);
      next.push({ u: mix(p.u, q.u), v: mix(p.v, q.v), of: p.of.map((x, j) => mix(x, q.of[j])) });
    });
    ring = next;
  }
  return ring;
}

/**
 * The plaster as a mesh. `rest` holds the weights that `frame` was found with.
 * It takes every triangle that the strip touches and cuts it along the outline,
 * so that its shape holds at any distance and in files.
 */
export function plaster(body, frame, { size, color }, rest, lift) {
  const { geometry } = body, { index, attributes, morphAttributes, morphTargetsRelative } = geometry, points = fittedPositions({ geometry, morphTargetInfluences: rest });
  const long = .5 * size * 74 / 72, wide = .5 * size * WIDE * 21 / 19, seams = new Map(), own = new Int32Array(points.length / 3).fill(-1), corners = [], p = new Vector3(), far = (.004 * long + .06) ** 2;
  // Corners in millimetres on the frame, one for all the vertices of a seam.
  const corner = i => {
    if (own[i] >= 0) return own[i];
    p.fromArray(points, 3 * i);
    const key = [p.x, p.y, p.z].map(x => round(1e6 * x)).join();
    p.sub(frame.point).multiplyScalar(1000);
    if (!seams.has(key)) seams.set(key, corners.push([p.dot(frame.x), p.dot(frame.y), p.dot(frame.n)]) - 1);
    return own[i] = seams.get(key);
  };
  const faces = [], beside = new Map();
  for (let f = 0; f < index.count; f += 3) {
    const i = 3 * index.getX(f);
    if ((points[i] - frame.point.x) ** 2 + (points[i + 1] - frame.point.y) ** 2 + (points[i + 2] - frame.point.z) ** 2 > far) continue;
    const at = [index.getX(f), index.getX(f + 1), index.getX(f + 2)], t = at.map(corner);
    faces.push(Object.assign(t, { at }));
    for (const k of t) beside.set(k, [...beside.get(k) ?? [], t]);
  }
  const middle = section(corners, faces);
  if (!middle) return null;
  const lies = corners.map(([u, , h]) => alongLine(middle, u, h)), flat = lies.map(({ s }, k) => [s, corners[k][1]]), seen = new Set([middle.first]), use = new Map(), out = [];
  // From the triangle under the middle outwards, so that no other limb gets any.
  for (const t of seen) {
    const q = t.map(k => flat[k]), high = max(...q.map(x => x[0]));
    // Behind a finger the two ends meet.
    const lap = middle.loop && high - min(...q.map(x => x[0])) > middle.loop / 2 ? q.map(([s, v]) => [s < 0 ? s + middle.loop : s, v]) : q;
    if (t !== middle.first && !touches(lap, long, wide)) continue;
    // The next finger has the same height but lies beside the line.
    if (t.every(k => lies[k].off > 4 + (middle.loop < 120 && middle.loop ? .3 : 1.5) * abs(corners[k][1]))) continue;
    // The inside of a lip lies behind the outside.
    const [a, b, c] = t.map(k => corners[k]), u = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), h = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), { out: way } = lies[t[0]];
    if (u * way[0] + h * way[1] < 0) continue;
    const ids = cutOut(lap.map(([s, v]) => [.5 + .5 * s / long, .5 + .5 * v / wide])).map(({ u, v, of }) => {
      const parts = t.at.map((i, k) => [i, of[k]]).filter(([, share]) => share > 1e-9), key = [...parts.map(([i, share]) => i + ':' + round(1e6 * share)).sort(), round(1e6 * u)].join(' ');
      if (!use.has(key)) use.set(key, { parts, uv: [u, v], id: use.size });
      return use.get(key).id;
    });
    for (let k = 2; k < ids.length; k++) out.push(ids[0], ids[k - 1], ids[k]);
    for (const k of t) for (const other of beside.get(k)) seen.add(other);
  }
  const list = [...use.values()], strip = new BufferGeometry(), blend = skinBlender(attributes), at = (source, parts, c) => parts.reduce((sum, [i, share]) => sum + share * source.getComponent(i, c), 0);
  const copy = source => new BufferAttribute(Float32Array.from(list.flatMap(({ parts }) => [0, 1, 2].map(c => at(source, parts, c)))), 3);
  const joints = new Uint16Array(4 * list.length), weights = new Float32Array(4 * list.length);
  list.forEach(({ parts }, k) => blend(parts).forEach(([joint, weight], j) => {
    joints[4 * k + j] = joint;
    weights[4 * k + j] = weight;
  }));
  strip.setIndex(out);
  strip.setAttribute('normal', copy(attributes.normal));
  strip.normalizeNormals();
  strip.setAttribute('skinIndex', new BufferAttribute(joints, 4));
  strip.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  strip.setAttribute('position', new BufferAttribute(Float32Array.from(list.flatMap(({ parts }) => [0, 1, 2].map(c => at(attributes.position, parts, c) + lift * at(attributes.normal, parts, c)))), 3));
  strip.setAttribute('uv', new BufferAttribute(Float32Array.from(list.flatMap(({ uv }) => uv)), 2));
  for (const [name, all] of Object.entries(morphAttributes)) strip.morphAttributes[name] = all.map(copy);
  strip.morphTargetsRelative = morphTargetsRelative;
  const map = weave(), mesh = new SkinnedMesh(strip, new MeshStandardMaterial({ name: 'Skin_plaster', color, map, roughness: .8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
  mesh.name = body.name.slice(0, 4) + '_plaster';
  // It moves with the face because it shares the weights of the skin.
  mesh.morphTargetDictionary = body.morphTargetDictionary;
  mesh.morphTargetInfluences = body.morphTargetInfluences;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  body.parent.add(mesh);
  mesh.position.copy(body.position);
  mesh.quaternion.copy(body.quaternion);
  mesh.scale.copy(body.scale);
  mesh.bind(body.skeleton, body.bindMatrix);
  return mesh;
}
