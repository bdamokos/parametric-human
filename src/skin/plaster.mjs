// A sticking plaster: a strip of cloth that copies the skin below it, with its
// joints and expressions, a little above the surface.
import { BufferAttribute, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, SkinnedMesh, SRGBColorSpace, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { smooth } from './chart.mjs';

const { abs, hypot, max, min, round, sign } = Math;
const WIDE = 19 / 72, W = 256, H = 72;
let cloth;
// Rounded ends, air holes in the strip and the outline of the pad below.
function weave() {
  if (cloth) return cloth;
  const data = new Uint8Array(4 * W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = ((i + .5) / W - .5) * 74, y = ((j + .5) / H - .5) * 21, end = max(0, abs(x) - 26.5);
    const inside = smooth(.35, -.35, hypot(end, y) - 9.5), pad = smooth(.8, -.8, max(abs(x) - 12, abs(y) - 7));
    const hole = pad ? 0 : smooth(.75, .35, hypot((x + 100) % 4 - 2, (y + 100) % 4 - 2)), edge = pad * (1 - pad) * 4;
    const light = 255 * (.94 - .4 * hole - .12 * edge + .06 * pad);
    data.set([light, light, light, 255 * inside].map(round), 4 * (j * W + i));
  }
  cloth = new DataTexture(data, W, H);
  Object.assign(cloth, { colorSpace: SRGBColorSpace, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return cloth;
}

// The skin along the middle of the strip as steps of `[u, h, s]`: to the right of
// the frame, out of the skin, and the way walked from the middle. A strip that
// comes round to itself, as on a finger, has a `loop`, the way all round.
function section(corners, faces, far) {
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
    for (;;) {
      const [u, h, s] = out.at(-1), way = s + hypot(at.u - u, at.h - h);
      out.push([at.u, at.h, way]);
      const next = links.get(at.key).find(other => other !== step);
      if (way > far || !next) return { out };
      if (next === start.step) return { out, round: true };
      at = next.ends.find(e => e.key !== at.key);
      step = next;
    }
  };
  const on = walk(right), back = walk(left);
  // Both ways round meet, so each takes its half.
  const loop = on.round ? on.out.at(-1)[2] + hypot(left.u - mid[0], left.h - mid[1]) : on.out.at(-1)[2] + back.out.at(-1)[2];
  const line = on.round ? [...on.out, [...mid.slice(0, 2), loop]] : [...back.out.slice(1).reverse().map(([u, h, s]) => [u, h, -s]), ...on.out];
  return { line, loop: on.round ? loop : null, first: start.step.t };
}

// How far along the line a point of the skin lies. Beyond its ends the line goes on straight.
function alongLine({ line, loop }, u, h) {
  let best = Infinity, s = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b, from] = line[i], [c, d, to] = line[i + 1], long = (c - a) ** 2 + (d - b) ** 2;
    if (!long) continue;
    const w = max(!loop && !i ? -Infinity : 0, min(!loop && i + 2 === line.length ? Infinity : 1, ((u - a) * (c - a) + (h - b) * (d - b)) / long));
    const off = (u - a - w * (c - a)) ** 2 + (h - b - w * (d - b)) ** 2;
    if (off < best) [best, s] = [off, from + w * (to - from)];
  }
  return loop && s > loop / 2 ? s - loop : s;
}

// Whether a triangle on the flat strip covers any of it.
function touches([a, b, c], long, wide) {
  for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
    const x = p[1] - q[1], y = q[0] - p[0], at = x * p[0] + y * p[1], inside = sign(x * r[0] + y * r[1] - at), reach = abs(x) * long + abs(y) * wide;
    if (inside && inside * -at + reach < 0) return false;
  }
  return [long, wide].every((far, k) => min(a[k], b[k], c[k]) < far && max(a[k], b[k], c[k]) > -far);
}

/**
 * The plaster as a mesh. `rest` holds the weights that `frame` was found with.
 * It takes every triangle that the strip touches, and its picture is clear
 * beyond the edges of the strip.
 */
export function plaster(body, frame, { size, color }, rest, lift) {
  const { geometry } = body, { index, attributes, morphAttributes, morphTargetsRelative } = geometry, points = fittedPositions({ geometry, morphTargetInfluences: rest });
  const long = .5 * size * 74 / 72, wide = .5 * size * WIDE * 21 / 19, seams = new Map(), own = new Map(), corners = [], p = new Vector3();
  // Corners in millimetres on the frame, one for all the vertices of a seam.
  const corner = i => {
    if (own.has(i)) return own.get(i);
    p.fromArray(points, 3 * i);
    const key = [p.x, p.y, p.z].map(x => round(1e6 * x)).join();
    p.sub(frame.point).multiplyScalar(1000);
    if (!seams.has(key)) seams.set(key, corners.push([p.dot(frame.x), p.dot(frame.y), p.dot(frame.n)]) - 1);
    return own.set(i, seams.get(key)).get(i);
  };
  const faces = [], beside = new Map();
  for (let f = 0; f < index.count; f += 3) {
    const at = [index.getX(f), index.getX(f + 1), index.getX(f + 2)], t = at.map(corner);
    if (t.every(k => hypot(...corners[k]) > 4 * long + 60)) continue;
    faces.push(Object.assign(t, { at }));
    for (const k of t) beside.set(k, [...beside.get(k) ?? [], t]);
  }
  const middle = section(corners, faces, 2.4 * long);
  if (!middle) return null;
  const flat = corners.map(([u, v, h]) => [alongLine(middle, u, h), v]), seen = new Set([middle.first]), use = new Map(), out = [];
  // From the triangle under the middle outwards, so that no other limb gets any.
  for (const t of seen) {
    const q = t.map(k => flat[k]), high = max(...q.map(x => x[0]));
    // Behind a finger the two ends meet.
    const lap = middle.loop && high - min(...q.map(x => x[0])) > middle.loop / 2 ? q.map(([s, v]) => [s < 0 ? s + middle.loop : s, v]) : q;
    if (t !== middle.first && !touches(lap, long, wide)) continue;
    t.at.forEach((i, k) => {
      const key = i + ' ' + round(1e3 * lap[k][0]);
      if (!use.has(key)) use.set(key, { i, uv: [.5 + .5 * lap[k][0] / long, .5 + .5 * lap[k][1] / wide], id: use.size });
      out.push(use.get(key).id);
    });
    for (const k of t) for (const other of beside.get(k)) seen.add(other);
  }
  const list = [...use.values()], strip = new BufferGeometry(), copy = source => {
    const { itemSize, normalized } = source, array = source.array ?? source.data.array, values = new array.constructor(itemSize * list.length);
    list.forEach(({ i }, k) => { for (let c = 0; c < itemSize; c++) values[itemSize * k + c] = source.getComponent(i, c); });
    return new BufferAttribute(values, itemSize, normalized);
  };
  strip.setIndex(out);
  for (const name of ['normal', 'skinIndex', 'skinWeight']) strip.setAttribute(name, copy(attributes[name]));
  strip.setAttribute('position', new BufferAttribute(Float32Array.from(list.flatMap(({ i }) => [0, 1, 2].map(k => attributes.position.getComponent(i, k) + lift * attributes.normal.getComponent(i, k)))), 3));
  strip.setAttribute('uv', new BufferAttribute(Float32Array.from(list.flatMap(({ uv }) => uv)), 2));
  for (const [name, all] of Object.entries(morphAttributes)) strip.morphAttributes[name] = all.map(copy);
  strip.morphTargetsRelative = morphTargetsRelative;
  const map = weave(), mesh = new SkinnedMesh(strip, new MeshStandardMaterial({ name: 'Skin_plaster', color, map, alphaTest: .5, roughness: .8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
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
