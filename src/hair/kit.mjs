// Shared tools for procedural hairstyles: the scalp fit, the solid backing,
// tapered locks and the mount that puts a style on both levels of detail.
// Patterns use millimetres in the fitted head socket. Only the free ends that
// reach the shoulders need a skin.
import {
  BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, MathUtils, Mesh,
  SkinnedMesh, Vector3,
} from 'three';
import { hormoneOf } from '../ageing/amounts.mjs';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { finish, made } from '../shared/pose-grid.mjs';
import { generator, strandCards } from '../strands.mjs';
import { ageHair } from './ageing.mjs';
import { scalpLoss } from './loss.mjs';
import { feather } from './edge.mjs';
import { compress, coverFor, pressures, sag, sampledScalp } from './cover.mjs';
import { atRoot, dyeHair, foiled, readDye, tinted } from './dye.mjs';
import { follicleLayer, hairlineCover } from './scalp.mjs';
import { meshStrands } from './strands.mjs';
import { bodyMaterial, lightness, shade as depthShade, shadeStarted, soften, strandMaterial } from './shading.mjs';
import { bends, simplify, trim, unbury } from './thin.mjs';

const { sin, cos, abs, floor, max, PI } = Math, { lerp, smoothstep } = MathUtils;
export const v = (x, y, z) => new Vector3(x, y, z);
export const tau = PI * 2;
/** The mean of the numbers from `start` on. */
export function average(colors, start = 0) {
  let mean = 0;
  for (let c = start; c < colors.length; c++) mean += colors[c] / (colors.length - start);
  return mean;
}

// A convex envelope of the scalp. Work in a unit ball first, so that a
// support plane at the temples doesn't widen the crown. Leave the ears and
// brow out of the fit. Use the same envelope for both levels of detail.
export const scalp = figure => finish(measureScalp(figure));
export function* measureScalp(figure) {
  const origin = worldPoint(figure.socket('head'));
  const eye = worldPoint(figure.bones.eye_l).sub(origin).multiplyScalar(1000);
  const centre = v(0, eye.y + 16, -2);
  const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const points = fittedPositions(body), crown = [], sides = [], radii = v(0, 0, 0);
  for (let k = 0; k < points.length; k += 3) {
    const p = v().fromArray(points, k).sub(origin).multiplyScalar(1000).sub(centre);
    // The temples and cheekbones only tell how far the envelope stands off.
    if (k % 2 === 0 && p.y >= -30 && p.y < -5 && p.z > -22) sides.push(p);
    if (p.y < -76 || (p.y < -5 && p.z > -22)) continue;
    if (p.y > 0) radii.x = Math.max(radii.x, abs(p.x));
    radii.y = Math.max(radii.y, p.y);
    radii.z = Math.max(radii.z, -p.z);
    crown.push(p);
  }
  for (const p of [...crown, ...sides]) p.divide(radii);
  yield;
  // A support plane stands off the skin wherever the head is flatter than
  // the ball, by a centimetre above some foreheads. Measure that gap on a
  // map of directions around the crown and keep the least of each
  // neighbourhood, so that the envelope settles on the skin without ever
  // dipping below it.
  const size = 56, gaps = new Float32Array(size * size).fill(Infinity);
  const cell = d => {
    const r = Math.acos(MathUtils.clamp(d.y, -1, 1)) / tau / (Math.hypot(d.x, d.z) || 1);
    return [(r * d.x + .5) * size - .5, (r * d.z + .5) * size - .5];
  };
  const at = (i, j) => gaps[MathUtils.clamp(i, 0, size - 1) + size * MathUtils.clamp(j, 0, size - 1)];
  const around = (k, reach) => {
    const values = [];
    for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) values.push(at(k % size + a, floor(k / size) + b));
    return values;
  };
  // Only the few vertices that stand out furthest around a direction can carry
  // its support plane.
  const flat = Float64Array.from(crown.flatMap(p => p.toArray())), furthest = [];
  const outermost = k => {
    const x = (k % size + .5) / size - .5, z = (floor(k / size) + .5) / size - .5, r = Math.min(.5, Math.hypot(x, z)), a = Math.atan2(x, z);
    const dx = sin(tau * r) * sin(a), dy = cos(tau * r), dz = sin(tau * r) * cos(a);
    let best = 0, support = -Infinity;
    for (let i = 0; i < flat.length; i += 3) {
      const reach = dx * flat[i] + dy * flat[i + 1] + dz * flat[i + 2];
      if (reach > support) { support = reach; best = i; }
    }
    return best;
  };
  for (let k = 0; k < gaps.length; k++) {
    if (k % 512 === 511) yield;
    furthest.push(outermost(k));
  }
  yield;
  const near = furthest.map((_, k) => {
    const found = new Set();
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) found.add(furthest[MathUtils.clamp(k % size + a, 0, size - 1) + size * MathUtils.clamp(floor(k / size) + b, 0, size - 1)]);
    return [...found];
  });
  const reach = d => {
    const [i, j] = cell(d);
    let support = 0;
    for (const at of near[MathUtils.clamp(Math.round(i), 0, size - 1) + size * MathUtils.clamp(Math.round(j), 0, size - 1)]) support = Math.max(support, d.x * flat[at] + d.y * flat[at + 1] + d.z * flat[at + 2]);
    return support;
  };
  for (const p of [...crown, ...sides]) {
    const length = p.length(), d = p.clone().divideScalar(length), [i, j] = cell(d).map(Math.round);
    const k = MathUtils.clamp(i, 0, size - 1) + size * MathUtils.clamp(j, 0, size - 1);
    gaps[k] = Math.min(gaps[k], reach(d) - length);
  }
  yield;
  // Close the holes between vertices. Directions without skin, such as the
  // face and below the nape, keep the plane.
  for (let pass = 0; pass < 2; pass++) gaps.set(Array.from(gaps, (gap, k) => {
    const known = around(k, 1).filter(Number.isFinite);
    return gap === Infinity && known.length > 4 ? Math.min(...known) : gap;
  }));
  for (let k = 0; k < gaps.length; k++) if (gaps[k] === Infinity) gaps[k] = 0;
  gaps.set(Array.from(gaps, (_, k) => Math.min(...around(k, 2))));
  gaps.set(Array.from(gaps, (_, k) => around(k, 1).reduce((sum, value) => sum + value) / 9));
  function gap(d) {
    const [x, y] = cell(d), i = floor(x), j = floor(y), u = x - i, w = y - j;
    return lerp(lerp(at(i, j), at(i + 1, j), u), lerp(at(i, j + 1), at(i + 1, j + 1), u), w);
  }
  function offset(direction, distance) {
    const d = direction.clone().normalize();
    const support = reach(d) - gap(d);
    const normal = d.clone().divide(radii).normalize();
    return d.multiply(radii).multiplyScalar(support).add(centre).addScaledVector(normal, distance);
  }
  return { origin, centre, radii, offset, figure };
}

// Visits points spread over the skin of the head, at most `spacing`
// millimetres apart, in the unit space of the envelope: down to `below`, and
// `aside` and `away` from its centre in millimetres. `free` is the share of
// the skin there that does not turn with the head: the neck, the jaw.
export function* sampleSkin(figure, body, { origin, centre, radii }, { spacing, below, aside, away }, visit) {
  const points = fittedPositions(body), index = (body.geometry.userData.fullIndex ?? body.geometry.index).array, count = points.length / 3;
  const head = figure.skeleton.bones.indexOf(figure.bones.head), { skinIndex, skinWeight } = body.geometry.attributes;
  const at = new Float64Array(points.length), out = new Uint8Array(count), free = new Float32Array(count).fill(-1);
  for (let i = 0; i < count; i++) {
    const x = at[3 * i] = (points[3 * i] - origin.x) * 1000 - centre.x, y = at[3 * i + 1] = (points[3 * i + 1] - origin.y) * 1000 - centre.y, z = at[3 * i + 2] = (points[3 * i + 2] - origin.z) * 1000 - centre.z;
    out[i] = y < -below || abs(x) > aside || abs(z) > away ? 1 : 0;
  }
  const loose = i => {
    if (free[i] >= 0) return free[i];
    let held = 0;
    for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === head) held += skinWeight.getComponent(i, k);
    return free[i] = 1 - held;
  };
  const span = (a, b) => Math.sqrt((at[a] - at[b]) ** 2 + (at[a + 1] - at[b + 1]) ** 2 + (at[a + 2] - at[b + 2]) ** 2);
  for (let k = 0; k < index.length; k += 3) {
    if (!(k % 24576)) yield;
    if (out[index[k]] || out[index[k + 1]] || out[index[k + 2]]) continue;
    const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2], share = Math.max(loose(index[k]), loose(index[k + 1]), loose(index[k + 2]));
    const n = Math.ceil(Math.max(span(a, b), span(b, c), span(c, a)) / spacing);
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const u = i / n, w = j / n, r = (n - i - j) / n;
      visit((u * at[a] + w * at[b] + r * at[c]) / radii.x, (u * at[a + 1] + w * at[b + 1] + r * at[c + 1]) / radii.y, (u * at[a + 2] + w * at[b + 2] + r * at[c + 2]) / radii.z, share);
    }
  }
}

// How far the skin reaches from the centre of the fit, by direction in the
// unit space of the envelope. The envelope bridges the hollow of the temples
// and the nape. Hair that lies on the skin itself measures from here.
const reaches = new WeakMap(), bands = 90, sectors = 180;
export function* measureReach(fit) {
  if (reaches.has(fit)) return reaches.get(fit);
  const { figure } = fit, table = new Float32Array(bands * sectors), slack = new Float32Array(bands * sectors);
  const body = figure?.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  if (!body) return null;
  const cell = (x, y, z) => Math.min(bands - 1, floor(Math.acos(MathUtils.clamp(y, -1, 1)) / PI * bands)) * sectors +
    floor((Math.atan2(x, z) + tau) % tau / tau * sectors) % sectors;
  yield* sampleSkin(figure, body, fit, { spacing: figure.detail.hair === 'solid' ? 2.4 : 1.5, below: 110, aside: 140, away: 150 }, (x, y, z, free) => {
    const reach = Math.sqrt(x * x + y * y + z * z), at = cell(x / reach, y / reach, z / reach);
    if (reach > table[at]) table[at] = reach;
    if (free > slack[at]) slack[at] = free;
  });
  // The highest of the neighbouring cells, so that a point between samples
  // never dips under the skin, and the most that skin there moves on its own.
  function sample(d) {
    const u = d.clone().normalize();
    const i = Math.acos(MathUtils.clamp(u.y, -1, 1)) / PI * bands, j = MathUtils.euclideanModulo(Math.atan2(u.x, u.z), tau) / tau * sectors;
    let most = 0, free = 0;
    for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
      const b = MathUtils.clamp(floor(i) + di, 0, bands - 1), s = MathUtils.euclideanModulo(floor(j) + dj, sectors);
      if (abs(di) < 2 && abs(dj) < 2) most = Math.max(most, table[b * sectors + s]);
      free = Math.max(free, slack[b * sectors + s]);
    }
    // At the pole the cells are too narrow to hold a sample each.
    if (!most && i < 2) most = Math.max(...table.subarray(0, 3 * sectors));
    return most ? { reach: most, free } : null;
  }
  reaches.set(fit, sample);
  return sample;
}

// The share of hairs that are white because the skin under them is, by direction
// from the middle of the scalp, or null. A table of it, two or four millimetres to a cell.
function* paleOn(figure, fit) {
  const white = figure.skin?.white, reach = white && (yield* measureReach(fit));
  if (!reach) return null;
  const texel = figure.detail.hair === 'solid' ? 4 : 2, rows = 260 / texel, columns = 2 * rows, table = new Float32Array((rows + 1) * columns), at = v();
  for (let i = 0; i <= .7 * rows; i++) {
    yield;
    for (let j = 0; j < columns; j++) {
      const polar = i / rows * PI, turn = j / columns * tau, skin = reach(at.set(sin(polar) * sin(turn), cos(polar), sin(polar) * cos(turn)));
      if (skin) table[i * columns + j] = white.share(at.multiplyScalar(skin.reach).multiply(fit.radii).add(fit.centre).multiplyScalar(.001).add(fit.origin), texel);
    }
  }
  if (!table.some(share => share > .02)) return null;
  return ({ x, y, z }) => {
    const i = Math.acos(MathUtils.clamp(y / Math.hypot(x, y, z), -1, 1)) / PI * rows, j = (Math.atan2(x, z) + tau) % tau / tau * columns, a = Math.min(floor(i), rows - 1), b = floor(j) % columns, u = i - a, w = j - floor(j), next = (b + 1) % columns;
    return (table[a * columns + b] * (1 - w) + table[a * columns + next] * w) * (1 - u) + (table[(a + 1) * columns + b] * (1 - w) + table[(a + 1) * columns + next] * w) * u;
  };
}

// Rows form circular sections from root to tip. At either end a single
// vertex closes the section without a ring of zero-area triangles.
export const guideSamples = 9;
export function surface(cards, marks = null) {
  const positions = [], triangles = [], colors = [], bind = [], guides = [], keys = new Map();
  // The neighbours of each vertex towards the root and the tip.
  const grain = [];
  let previous, current = -1, along = 0;
  function row(count, point, first = false, shade = () => .77) {
    const start = positions.length / 3;
    for (let i = 0; i < count; i++) {
      const angle = tau * i / count, value = shade(angle);
      point(angle).toArray(positions, positions.length);
      colors.push(value, value, value);
      bind.push(current, along);
      grain.push(start + i, start + i);
    }
    if (!first) {
      const n = start - previous;
      for (let i = 0; i < count; i++) grain[2 * (start + i)] = previous + Math.round(i * n / count) % n;
      for (let i = 0; i < n; i++) grain[2 * (previous + i) + 1] = start + Math.round(i * count / n) % count;
      for (let i = 0; i < Math.max(n, count); i++) {
        const a = previous + i % n, b = previous + (i + 1) % n;
        const c = start + i % count, d = start + (i + 1) % count;
        if (n > 1) triangles.push(a, b, c);
        if (count > 1) triangles.push(b, d, c);
      }
    }
    previous = start;
  }

  // Notes for the vertices from here on where their hair grows, for its dye: from
  // `from`, on its way to `ahead`, or out of the knot at `hair.tie`, where it comes from
  // `spread` radians of the hairline.
  function mark(from, ahead = from, spread = 0) {
    marks?.push({ from: from.clone(), ahead: ahead.clone(), spread, tie: hair.tie?.clone(), guide: marks.at(-1)?.guide ?? -1, solid: positions.length / 3, card: (cards?.positions.length ?? 0) / 3 });
  }

  // Guide chains for motion. Locks that share a key swing together on the
  // average of their centrelines. Without a key a lock has its own guide.
  function guide(key, path) {
    if (key === undefined || !keys.has(key)) {
      guides.push({ points: Array.from({ length: guideSamples }, () => v(0, 0, 0)), count: 0 });
      if (key !== undefined) keys.set(key, guides.length - 1);
    }
    const index = key === undefined ? guides.length - 1 : keys.get(key), chain = guides[index];
    chain.points.forEach((p, i) => p.add(path(i / (guideSamples - 1))));
    chain.count++;
    if (marks) {
      mark(path(0), path(.35));
      Object.assign(marks.at(-1), { guide: index, path: Array.from({ length: 13 }, (_, i) => path(i / 12)) });
    }
    return index;
  }
  // Rows added from here on follow guide `index` at `t` along it. -1 releases.
  function follow(index, t = 0) {
    current = index;
    along = t;
  }
  const hair = { row, positions, triangles, colors, cards, bind, grain, guides, guide, follow, mark, marks };
  return hair;
}


// The classic rule for free lengths. Side locks stay with the jaw. Behind
// the neck, hand the weight over to the upper spine before the tips reach
// the shoulders. Takes millimetres in the head frame, returns the share of
// spine_03.
export function backWeight(x, y, z) {
  const backShare = smoothstep(-z, 0, 100);
  return smoothstep(-y, 38 - backShare * 38, 169 - backShare * 18);
}

// The joints that carry hair where it lies on the body. A weight rule returns
// the share of the first, or a share for each. The head keeps the rest.
export const carriers = ['spine_03', 'neck_01'];

// Millimetres in the head frame become metres in the head socket, or, with a
// weight rule, a skin shared between the head and the carriers. `normals` and
// `strand` come from the shading of the whole groom.
export function geometry({ positions, triangles, colors, uv, bind, normals = new Float32Array(positions.length), strand = new Float32Array(positions.length / 3 * 4), aged, dyed, covered, foil, rooted }, figure, fit, weight) {
  const g = new BufferGeometry().setIndex(triangles), n = positions.length / 3, at = new Float32Array(3 * n);
  const indices = weight && new Uint16Array(4 * n), weights = weight && new Float32Array(4 * n);
  const head = figure.skeleton.bones.indexOf(figure.bones.head), { x: ox, y: oy, z: oz } = weight ? fit.origin : { x: 0, y: 0, z: 0 };
  const bones = carriers.map(name => figure.skeleton.bones.indexOf(figure.bones[name])), back = bones[0];
  for (let i = 0; i < n; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    if (weight) {
      const w = weight(x, y, z), own = typeof w === 'number', spine = own ? w : w[0], neck = own ? 0 : w[1];
      indices[4 * i] = head;
      indices[4 * i + 1] = back;
      indices[4 * i + 2] = neck ? bones[1] : 0;
      weights[4 * i] = 1 - spine - neck;
      weights[4 * i + 1] = spine;
      weights[4 * i + 2] = neck;
    }
    at[3 * i] = .001 * x + ox;
    at[3 * i + 1] = .001 * y + oy;
    at[3 * i + 2] = .001 * z + oz;
  }
  g.setAttribute('position', new BufferAttribute(at, 3));
  g.setAttribute('normal', new BufferAttribute(normals, 3));
  g.setAttribute('strand', new BufferAttribute(strand, 4));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  if (weight) {
    g.setAttribute('skinIndex', new BufferAttribute(indices, 4));
    g.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  }
  if (uv) g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  // Hairs of a card that are white or woven in with highlights: their share, the share
  // that is lost, a number for the tuft or its line on the scalp, and the share of the highlights.
  if (uv && foil) {
    const both = new Float32Array(4 * n);
    for (let i = 0; i < n; i++) both.set([aged?.[3 * i] ?? 0, aged?.[3 * i + 1] ?? 0, foil[2 * i + 1], foil[2 * i]], 4 * i);
    g.setAttribute('aged', new BufferAttribute(both, 4));
  } else if (uv && aged) g.setAttribute('aged', new BufferAttribute(aged, 3));
  // Not vertex attributes either: single strands change colour along their length.
  if (uv && dyed) g.userData.dye = { colour: dyed, covered };
  if (rooted) g.setAttribute('rooted', new BufferAttribute(rooted, 3));
  // Not a vertex attribute. A motion solver reads which guide each vertex of
  // the free lengths follows, and how far along it.
  if (weight && bind) {
    g.userData.guide = { index: Int16Array.from({ length: n }, (_, i) => bind[2 * i]), along: Float32Array.from({ length: n }, (_, i) => bind[2 * i + 1]) };
  }
  return g;
}

// Elevations around the brow, temples, ear cut-outs and nape.
export const outline = [
  [0, .45], [.44, .51], [.68, .47], [.88, .30], [1.01, .21],
  [1.10, -.21], [1.16, -.22], [1.25, .02], [1.47, .05],
  [1.66, .04], [1.86, -.1], [1.97, -.38], [2.1, -.58],
  [2.37, -.65], [2.71, -.59], [PI, -.49],
];
export function elevation(angle, along = outline) {
  const a = Math.min(angle, tau - angle);
  const k = along.findIndex(([end]) => a <= end);
  if (!k) return along[0][1];
  const [start, y] = along[k - 1], [end, next] = along[k];
  return lerp(y, next, smoothstep(a, start, end));
}

// Average neighbouring samples around the corners of the sideburns.
// Adjacent cards can then fan out over the ear without folding back.
const hairline = along => {
  const heights = Float64Array.from({ length: 4097 }, (_, k) => {
    const at = delta => elevation(MathUtils.euclideanModulo(tau * k / 4096 + delta, tau), along);
    return .4 * at(0) + .2 * (at(-.05) + at(.05)) + .1 * (at(-.10) + at(.10));
  });
  return angle => {
    const at = MathUtils.euclideanModulo(angle, tau) / tau * 4096, k = Math.min(4095, floor(at));
    return lerp(heights[k], heights[k + 1], at - k);
  };
};
const grown = hairline(outline), fronts = new WeakMap();
// The line of the figure whose hair is being made: styles read it while they
// are installed, and covers keep the one that was current when they were made.
let current = grown;
export const hairlineHeight = Object.assign(angle => current(angle), { current: () => current });
// How much further down it runs there than without a form of its own.
export const lowered = angle => current === grown ? 0 : grown(angle) - current(angle);
// The line of a figure. Its form may give the front another one, down to the temples.
export function lineOf({ form }) {
  const front = form?.hairline;
  if (!front) return grown;
  if (!fronts.has(front)) fronts.set(front, hairline([...front, ...outline.slice(front.length)]));
  return fronts.get(front);
}
// Another figure may be made between two steps of this one.
const inLine = install => function* (given) {
  const line = lineOf(given.figure), work = install(given);
  for (let step; ; yield step.value) {
    current = line;
    step = work.next();
    if (step.done) return step.value;
  }
};

// The close layer over the scalp, from the crown to the hairline, and the
// comb of fine cards that breaks up its edge. `axis` is the height of the
// point the flow lines converge on, `crest` lifts a swept front, `parted`
// combs down from a parting and `tied` combs towards the axis. Without
// `sideburns` the layer ends level at the temples.
export function* cap({ row, cards }, fit, { axis = .62, crest = false, parted = false, tied = false, radial = true, edge: transition = {}, undercoat = false, sideburns = true, solidLoft = 1 } = {}, low) {
  const { centre, offset } = fit;
  const short = crest;
  const depth = Math.sqrt(1 - axis * axis);
  const count = low ? 80 : cards && !cards.studio ? 80 : 96, rows = low ? 20 : cards ? cards.studio ? 25 : 20 : 27;
  // Flow lines converge on the tie. Vary their spacing and phase along a
  // lock so that the surface doesn't read as concentric lathe rings.
  function point(angle, t, edge = 1) {
    const end = cards ? sideburns ? hairlineHeight(angle) : Math.max(hairlineHeight(angle), .06 - smoothstep(Math.min(angle, tau - angle), 1.4, 1.8)) : elevation(angle) + .012 * sin(13 * angle) + .008 * sin(25 * angle);
    const base = 1.48 - .47 * cos(angle);
    const arc = t * base + smoothstep(t, .57, 1) * (Math.acos(end) - base);
    const d = v(sin(arc) * sin(angle), cos(arc), sin(arc) * cos(angle));
    const x = d.x + (short ? .38 * d.y : 0), y = d.y * depth + d.z * axis;
    const a = Math.atan2(x, y) + .11 * d.z + .025 * sin(5 * d.y + 2 * d.x);
    const wave = 27 * a + .8 * sin(7 * a) + .33 * sin(11 * a - d.z);
    const ridges = smoothstep(x * x + y * y, .02, .30) * (1 - .7 * smoothstep(abs(d.x), .76, .93)) *
      (.98 * cos(wave) + .58 * cos(15 * a + 1.5 * d.x) - (low || !cards ? 0 : .39 * cos(2 * wave)));
    const lift = short ? 12 * smoothstep(d.y, .35, .9) * smoothstep(d.z, -.5, .4) : 0;
    const volume = 6 + 4 * d.y + lift + (cards ? .34 : 1) * ridges;
    const nape = smoothstep(-d.z, .63, .85) * smoothstep(-d.y, .16, .40);
    // The short underlayer fills the bend where the gathered section
    // turns away from the crown and into the hanging tail.
    const cushion = tied && undercoat ? 4.5 * smoothstep(axis * d.y - depth * d.z, .9, .995) : 0;
    return offset(d, 3.2 + cushion + 3 * nape + edge * (.36 + .64 * smoothstep(1 - t, 0, .12)) * volume);
  }
  // Recess the opaque backing behind the strands, especially at the
  // forehead where the first few rows of the comb are still translucent.
  // The comb that follows a loose part is flatter than the radial
  // undercoat. Keep its backing below even the shortest root hairs.
  const edge = cards ? (undercoat && !tied ? .9 : .74) : 1, loft = cards ? (radial && !undercoat ? .19 : .025) : solidLoft;
  // Behind the temples it reaches nearly to the hairline, under the seams of
  // the falls.
  const reach = angle => cards && parted && !undercoat ? lerp(edge, .93, smoothstep(Math.min(angle, tau - angle), 1.15, 1.75)) : edge;
  row(1, () => point(0, 0, loft), true);
  for (let k = 1; k <= rows; k++) row(count, angle => point(tau - angle, reach(angle) * k / rows, loft));
  row(count, angle => point(tau - angle, reach(angle), 0));
  if (!cards) return;
  // Continue the comb from the nape into the tie. Avoid laying a vertical
  // strip across the locks sweeping back from the temples.
  function comb(angle, t) {
    if (parted) return point(angle, .91 * t, .7);
    if (!tied) return point(angle, t);
    // A gathered crown sweeps through a larger angle than the loose
    // comb. Keep the fine ends near the measured forehead and let the
    // longer locks cover this layer all the way to the tie.
    t -= 1.65 * Math.max(0, t - .88) ** 2 * smoothstep(cos(angle), -.1, .6);
    const h = hairlineHeight(angle), r = Math.sqrt(1 - h * h);
    const root = v(r * sin(angle), h, r * cos(angle));
    const d = root.lerp(v(0, axis, -depth), 1 - t);
    d.y += .29 * sin(PI * t) * smoothstep(cos(angle), -.55, .28);
    d.x += .09 * sin(angle) * sin(PI * t);
    d.normalize();
    const temple = smoothstep(abs(d.x), .76, .9);
    if (undercoat) {
      // The shorter section above the ears grows down from the part.
      // Keep that grain behind the hanging locks instead of combing the
      // temple and nape back through them toward the tie.
      // A coarse ribbon spans more of the part. Turn it gradually to
      // keep the chord between its two edges outside the skull.
      const loose = low ? smoothstep(1 - cos(angle), .12, .95) : smoothstep(1 - cos(angle), .34, .58);
      const arc = Math.acos(h) * t;
      const side = v(sin(arc) * sin(angle), cos(arc), sin(arc) * cos(angle));
      d.lerp(side, loose).normalize();
      const covered = smoothstep(1 - cos(angle), .22, .43) * smoothstep(d.y, .03, .31);
      const rear = smoothstep(-d.z, .04, .68);
      const nearTie = smoothstep(axis * d.y - depth * d.z, .88, .995);
      const inset = lerp(3.8 + .7 * temple + 1.8 * smoothstep(1 - t, 0, .18), low ? 4 : 1.9, covered);
      return offset(d, lerp(inset, 5 + 3.5 * nearTie, rear));
    }
    const distance = 4.8 + 4 * temple + smoothstep(1 - t, -.025, .13) * (5.5 - 4.5 * smoothstep(d.y, .35, .9));
    return offset(d, distance);
  }
  if (radial) cards.hairline(comb, centre);
  if (transition) yield* fringe({ cards }, fit, low, { tied, ...transition });
}

// A seeded meander for a parting: the sideways drift, in units of the head
// radius, at `s` from 0 at the front to 1 at the crown. No two partings,
// and no two halves of one, wander alike.
export function meander(seed, amount = .032) {
  const random = generator(seed), phases = [0, 0, 0, 0].map(() => tau * random());
  return s => amount * (.52 * sin(4.1 * s + phases[0]) + .27 * sin(9.7 * s + phases[1]) +
    .14 * sin(21.3 * s + phases[2]) + .07 * sin(43 * s + phases[3]));
}

// Cuts the closed layer under the cards open along a parting, so that the scalp
// shows between the roots. `beside(d)` is how far a direction lies off the line.
// With `seat`, which places a direction on the layer, the layer is drawn up to
// the line on both sides, so that the gap is `half` wide on each, however far
// apart its corners stand. It closes where the line ends.
export function openParting({ positions, triangles }, { centre, radii }, beside, { half = .03, seat } = {}) {
  const way = i => v().fromArray(positions, 3 * i).sub(centre).divide(radii).normalize(), faces = triangles.splice(0), known = new Map(), moved = new Set();
  const near = i => {
    if (known.has(i)) return known.get(i);
    const d = way(i), off = beside(d), side = v();
    let edge = off < half ? d : undefined;
    if (seat && off < .15) {
      for (const axis of [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)]) {
        const step = axis.addScaledVector(d, -axis.dot(d));
        side.addScaledVector(step, beside(step.clone().multiplyScalar(.004).add(d).normalize()) - off);
      }
      side.normalize();
      if (off < half) edge = d.addScaledVector(side, half - off).normalize();
      for (let s = .004; !edge && s < .15; s += .004) {
        const next = d.clone().addScaledVector(side, -s).normalize();
        if (beside(next) <= half) edge = next;
      }
    }
    known.set(i, { edge, side });
    return known.get(i);
  };
  for (let i = 0; i < faces.length; i += 3) {
    const face = faces.slice(i, i + 3), ends = face.map(near), open = seat
      ? ends.every(end => end.edge) && [0, 1, 2].some(k => ends[k].side.dot(ends[(k + 1) % 3].side) < 0)
      : ends.some(end => end.edge);
    if (!open) triangles.push(...face);
    else if (seat) for (const k of face) moved.add(k);
  }
  for (const i of moved) seat(near(i).edge).toArray(positions, 3 * i);
}
// The few coarse cards of a light crop all lie in the open and would shine. Give it
// no more light than the full one gets, whose averages are in `full`.
function level(parts, full) {
  const cards = parts.filter(part => part.uv), mean = (name, every, at) => {
    let sum = 0, count = 0;
    for (const { [name]: values } of cards) for (let i = at; i < values.length; i += every, count++) sum += values[i];
    return sum / count;
  };
  const own = { open: mean('strand', 4, 3), tone: mean('colors', 3, 1) };
  if (!full) return own;
  const open = Math.min(1, full.open / own.open), tone = Math.min(1, full.tone / own.tone);
  for (const { strand, colors } of parts) {
    for (let i = 3; i < strand.length; i += 4) strand[i] *= open;
    for (let i = 0; i < colors.length; i++) colors[i] *= tone;
  }
  return full;
}

// The follicles of a hairline `cover`, sparser along that line.
export const partedCover = (cover, beside) => Object.assign(d => cover(d) * (.55 + .45 * smoothstep(beside(d), .008, .03)), cover, { inside: Object.assign(d => cover.inside(d), { beside }) });

// Where the hair meets the skin it thins out into fine, short baby hairs
// instead of ending at the edge of the cap: along the brow and temples, down
// the front of each sideburn, back along the edge above the ears and at the
// nape. They lie on the skin and grow the way the hair grows there. A few
// longer flyaways lift off the crown. `bands` picks the stretches of the
// outline, as angles from the front. `kind` gives their character: `fine`
// combed hair, `coiled` short coils. Tied hair pulls the baby hairs back
// towards the tie and lets a few escape. `crown` is the height of the hair
// over the envelope where flyaways start. The hairline hugs the ears:
// nothing grows over the ear cut-outs. Only LOD0 gets any of this.
export const fringeBands = { brow: [0, .98], sideburn: [.99, 1.13], ear: [1.16, 2.18], nape: [2.2, PI] };
export function* fringe(hair, fit, low, {
  clip, kind = 'fine', tied = false, seed = 61, flyaways = true, crown = tied ? 5 : 8, bands = fringeBands,
} = {}) {
  const { radii, offset } = fit, cards = hair.cards;
  if (!cards?.ribbon || low) return;
  const studio = !!cards.studio, random = generator(seed), coiled = kind === 'coiled';
  // Baby hairs lie on the skin, under the edge of the cap where it bridges
  // a hollow. Flyaways rise from the surface of the hair.
  const reach = !clip && (yield* measureReach(fit)), { centre } = fit;
  // Over the neck and jaw, which move under the head, they keep the room
  // that the cap keeps there.
  const onSkin = (d, lift) => {
    if (clip) return clip.field.at(d.clone().normalize(), Math.max(.9, lift));
    const skin = reach?.(d);
    if (!skin) return offset(d, lift);
    const u = d.clone().normalize(), p = u.clone().multiplyScalar(skin.reach).multiply(radii).add(centre);
    return p.addScaledVector(u.clone().divide(radii).normalize(), lift + 7 * smoothstep(skin.free, 0, .12));
  };
  const radius = (radii.x + radii.y + radii.z) / 3;
  const unit = (a, h) => {
    const r = Math.sqrt(Math.max(0, 1 - h * h));
    return v(sin(a) * r, h, cos(a) * r);
  };
  // The tangent of the envelope at `d` closest to `towards`.
  const along = (d, towards) => towards.clone().addScaledVector(d, -towards.dot(d)).normalize();
  const first = cards.positions.length / 3;
  // A card `length` millimetres long that sets off from `root` along
  // `heading`, `half` millimetres across, and curves by `bend` per step.
  function strand(root, heading, { length, half, lift, rise = 0, bend = 0, lane = 3, steps: count, curl = 0, place = onSkin }) {
    const steps = count ?? (studio ? 5 : 4);
    const across = root.clone().cross(heading).normalize(), phase = tau * random();
    cards.ribbon(steps, lane, t => {
      const s = length * t, turn = bend * t * t;
      const ahead = heading.clone().multiplyScalar(cos(turn)).addScaledVector(across, sin(turn));
      const d = root.clone().addScaledVector(ahead, s / radius);
      if (curl) d.addScaledVector(across, curl / radius * sin(phase + 1.3 * tau * t) * smoothstep(t, 0, .3))
        .addScaledVector(ahead, curl / radius * (cos(phase + 1.3 * tau * t) - cos(phase)) * smoothstep(t, 0, .3));
      d.normalize();
      const side = d.clone().cross(ahead).normalize(), width = half * (.55 + .45 * sin(PI * Math.min(1, .2 + t)));
      const height = lift + rise * sin(PI * Math.min(1, .15 + .85 * t)) * smoothstep(t, 0, .6);
      return u => place(d.clone().addScaledVector(side, u * width / radius), height + .12 * u * u);
    }, -1, () => 0, random);
  }
  const down = v(0, -1, 0), back = v(0, 0, -1);
  for (const [band, [from, to]] of Object.entries(bands)) {
    // Coils cover more skin each, so fewer of them make the edge.
    const span = to - from, count = Math.round(span * (studio ? 150 : 96) * (band === 'sideburn' ? 1.6 : 1) * (coiled ? .55 : tied ? 1.7 : 1));
    for (let i = 0; i < count; i++) {
      if (!(i % 32)) yield;
      const side = i % 2 ? 1 : -1, a = side * (from + span * (i + random()) / count);
      // Most roots sit just inside the hairline and thin out across it.
      const inside = -.012 + .06 * random() ** 1.7, outer = smoothstep(-inside, -.03, .012);
      // Over the ear every root stays inside the hairline.
      const h = clip ? clip.field.outline(a) + (band === 'ear' ? .016 + abs(inside) : inside) :
        band === 'sideburn' ? Math.max(hairlineHeight(a), hairlineHeight(a + .02 * side), Math.min(.2, hairlineHeight(a) + Math.abs(inside))) :
        hairlineHeight(a) + (band === 'ear' ? .008 + Math.abs(inside) : inside);
      // Short coils cannot bridge the clearance left over a moving neck.
      // Root them in the head-bound skin, rising around the rear of the
      // helix before descending toward the middle of the nape.
      let level = h;
      if (coiled && (band === 'ear' || band === 'nape')) {
        level += .04 + .085 * (1 - smoothstep(abs(a), 2.26, 2.58));
        if (reach) while (level < .35 && (reach(unit(a, level))?.free ?? 1) > .015) level += .012;
      }
      // Hair under a loose part sweeps into the fall. A row of downward
      // hairs would leave isolated marks well below the hairline.
      const swept = kind === 'swept' && band === 'brow';
      const root = unit(a, level + (swept ? .012 : 0));
      // Hair grows down and away from the crown. At the temples it sweeps
      // back, at the nape it closes in on the middle, and on a sideburn it
      // leans forwards, never over the ear.
      const sweep = band === 'brow' ? .9 * smoothstep(Math.abs(a), .35, .95) - .15 : band === 'nape' ? -.35 : -.3;
      const sideways = v(side * cos(a), 0, -side * sin(a));
      // Above the ear the hair runs back along the edge of the cut-out.
      let heading = along(root, band === 'ear' ? sideways.clone().addScaledVector(down, .15) : down.clone().addScaledVector(sideways, sweep));
      if (swept) heading = along(root, sideways.clone().addScaledVector(down, -.42 + .6 * smoothstep(abs(a), .28, .9)));
      const escape = tied && band !== 'ear' && random() < (band === 'sideburn' ? .03 : .07);
      if (tied && !escape) heading = along(root, v(0, 1, 0).addScaledVector(back, .8)).lerp(heading, .1).normalize();
      // The brow carries the longest and broadest; elsewhere they stay short
      // of the ear and the jaw.
      const brow = band === 'brow';
      const base = clip ? Math.min(clip.length(root, inside, band) * .85, 3 + 7 * random() ** 1.4) :
        coiled ? 1.9 + 2.6 * random() : tied ? 4 + 8 * random() ** 1.4 : brow ? 7 + 13 * random() ** 1.3 : 3 + 7 * random() ** 1.4;
      let length = base * (band === 'sideburn' ? .7 : band === 'ear' ? .6 : 1) * (escape ? 1.5 : 1) * (1 - .45 * outer);
      // Combed hair stays inside the hairline, which climbs steeply in front of
      // the ear.
      if (tied && !escape) for (let tries = 0; tries < 3; tries++) {
        const tip = root.clone().addScaledVector(heading, 1.1 * length / radius).normalize();
        if (tip.y > hairlineHeight(Math.atan2(tip.x, tip.z) + .02 * side) - .01) break;
        length *= .5;
      }
      const half = clip ? .8 + .5 * random() : coiled ? 1.1 : brow ? 1.2 + .7 * random() : 1 + .5 * random();
      strand(root, heading, {
        length, half: half * (1 - .3 * outer), lift: coiled ? 1.1 : .55 + .5 * random(),
        rise: escape ? 1.4 + 1.6 * random() : coiled ? 1 : .35 * random(), bend: (random() - .5) * (escape ? 1.6 : .7),
        lane: 3, curl: coiled ? .35 + .35 * random() : 0, steps: coiled || escape ? 6 : undefined,
      });
    }
  }
  const firstStray = cards.positions.length / 3;
  // Flyaways over the crown, clear of the face, the ears and their hardware.
  const strays = !flyaways || coiled ? 0 : studio ? 14 : 6;
  for (let i = 0; i < strays; i++) {
    const a = tau * random() - PI, h = lerp(.58, .97, random());
    const root = unit(a, h), heading = along(root, down.clone().addScaledVector(back, 1.2 + cos(a)));
    strand(root, heading, {
      length: 24 + 34 * random(), half: .32 + .18 * random(), lift: crown, rise: 3 + 6 * random(),
      bend: (random() - .5) * 2.2, lane: 3, steps: studio ? 10 : 7, place: offset,
    });
  }
  // Baby hairs and flyaways are finer and a little lighter than the lengths.
  for (let k = 3 * first; k < cards.colors.length; k++) cards.colors[k] *= 1.08;
  cards.fine = { start: first, strays: firstStray, end: cards.positions.length / 3 };
}

// Where to put the rows of a lock along `path`: closer together where it bends,
// further apart where it runs straight. `at` turns an even count from 0 to 1
// into a place on the path, `of` turns a place back.
export function stations(path) {
  const n = 96, points = Array.from({ length: n + 1 }, (_, i) => path(i / n)), sums = [0];
  for (let i = 0, before; i < n; i++) {
    const way = points[i + 1].clone().sub(points[i]), length = way.length();
    way.divideScalar(length || 1);
    // A quarter turn counts for as much as 60 mm.
    sums.push(sums[i] + length + 38 * (before ? Math.acos(MathUtils.clamp(before.dot(way), -1, 1)) : 0));
    before = way;
  }
  // A share stays even, so that every part keeps some rows.
  const share = sums.map((sum, i) => .25 * i / n + .75 * sum / (sums[n] || 1));
  return {
    at(s) {
      let i = 0;
      while (i < n - 1 && share[i + 1] < s) i++;
      return MathUtils.clamp((i + (s - share[i]) / (share[i + 1] - share[i])) / n, 0, 1);
    },
    of(t) {
      const i = Math.min(n - 1, Math.floor(t * n));
      return lerp(share[i], share[i + 1], t * n - i);
    },
  };
}

// Sweep a fluted elliptical section along a centreline. The radial vector
// points away from the head, keeping a broad ribbon flat against the scalp.
// The body of a lock that starts among others is `sink` millimetres deeper at
// its root, so that its blunt end does not show between them. `at` spaces the
// rows, evenly unless given.
export function lock(hair, low, path, steps, radial, size, sides = 18, feather = 0, key, sink = 0, at = s => s, { backingEnd = .82, blunt = false, grows } = {}) {
  const { row, cards } = hair, guide = hair.guide(key, path);
  if (grows) hair.mark(grows);
  const plain = !low && !cards?.studio, count = cards ? (low ? 5 : plain ? 6 : 7) : low ? 8 : Math.min(sides, 10);
  const n = low ? Math.ceil(steps / 2) : steps, frames = [];
  // Under cards the body stops short, so that the lock ends in strands.
  let last = n;
  while (cards && at(last / n) > backingEnd + .5 / n) last--;
  const shown = plain && new Set(bends(Array.from({ length: last + 1 }, (_, i) => path(at(i / n)))));
  // Subtle differences between neighbouring locks and darker fine grooves.
  const tone = .96 + .09 * cos(.37 * path(.4).x);
  let previous;
  for (let i = 0; i <= n; i++) {
    const t = at(i / n), p = path(t), [width, thickness] = size(t);
    const tangent = path(Math.min(t + .001, 1)).sub(path(Math.max(t - .001, 0))).normalize();
    const side = tangent.clone().cross(radial(p, t)).normalize();
    if (previous && previous.dot(side) < 0) side.negate();
    previous = side;
    const out = side.clone().cross(tangent);
    if (cards) {
      // Carry the translucent ends beyond their backing, so a lock
      // separates into strands at the bottom instead of a solid spike.
      const centre = feather || sink ? p.clone().addScaledVector(tangent, feather * smoothstep(t, .76, 1)) : p;
      frames.push({ p: centre, side, out, width, thickness, t });
      if (i > last || (shown ? !shown.has(i) : i % 2 && i !== last)) continue;
    }
    hair.follow(guide, t);
    if (sink) p.addScaledVector(out, -sink * (1 - smoothstep(t, 0, .2)));
    // At a blunt hem the last ring carries the width almost to the cut.
    // Otherwise an entire coarse segment tapers into a single spike.
    if (blunt && !cards && i === last) {
      row(count, angle => p.clone().addScaledVector(tangent, -1.5)
        .addScaledVector(side, width * sin(angle)).addScaledVector(out, .48 * thickness * cos(angle)), false, () => tone);
    }
    row(i === 0 || i === last ? 1 : count, angle => {
      if (i === 0 || i === last) return p;
      const relief = cards ? .73 * (1 - .6 * smoothstep(t, .5, .82)) : 1;
      return p.clone().addScaledVector(side, width * sin(angle) * (cards ? relief : 1)).addScaledVector(out, thickness * cos(angle) * relief);
    }, i === 0, angle => tone + .13 * cos(11 * sin(angle) + t * 1.6) - .21 * (1 - smoothstep(t, 0, .23)));
  }
  hair.follow(-1);
  cards?.lock(frames, guide);
  return guide;
}

// A face-framing lock breaks up into groups of fine hairs with different
// bends and ends. Follow its actual fall, including waves and the swing of
// the guide, but spread towards the face in the tangent plane. The longest
// hairs settle back into the lock below the cheek.
export function* temple(cards, fit, path, guide, side, width, seed) {
  if (!cards || cards.low) return;
  const random = generator(seed), { centre } = fit;
  // The paths use different parameterisations. Measure the fall to eye
  // level and the jaw before clipping the wisps to their individual lengths.
  const level = y => {
    let a = 0, b = 1;
    for (let i = 0; i < 12; i++) {
      const t = (a + b) / 2;
      if (path(t).y > centre.y + y) a = t;
      else b = t;
    }
    return b;
  };
  const top = level(46), eye = level(-14), jaw = level(-94);
  // A wisp emerging from under gathered hair has less distance to
  // spread before the brow. Follow the shorter fall around the temple.
  const room = .75 + .25 * smoothstep(top / eye, 0, .54);
  // A wisp can sweep round the corner of the forehead beyond the fitted
  // guide, especially on narrow faces. Check both edges against the skin
  // in the actual direction of the strand, leaving room for its chords.
  const skin = yield* measureReach(fit);
  function overBrow(p) {
    if (!skin || p.y < centre.y - 15) return p;
    const d = p.clone().sub(centre).divide(fit.radii), surface = skin(d);
    if (!surface) return p;
    const base = d.normalize().multiply(fit.radii);
    const lift = 1.6 - (p.distanceTo(centre) - surface.reach * base.length());
    return lift > 0 ? p.addScaledVector(base.normalize(), lift) : p;
  }
  // A broad card shows several hairs as one cord from a step away.
  const start = cards.positions.length / 3, thin = cards.studio ? 1 : .5;
  for (let i = 0; i < 6; i++) {
    const sweep = width * (.56 + .4 * random()) + 2 + 6 * random();
    const phase = tau * random(), drift = 1.5 + 2.5 * random(), lift = 1 + 4 * random();
    const end = lerp(eye, jaw, random());
    for (let j = 0; j < (cards.studio ? 4 : 3); j++) {
      const a = top * (.2 + .5 * random()), b = Math.min(1, lerp(top, end, .62 + .5 * random()));
      const run = t => lerp(a, b, t), half = thin * (.42 + .4 * random()), fan = 4 * (random() - .5);
      cards.ribbon(24, i % 3 === 0 && !j ? 2 : 3, t => {
        const f = run(t), p = path(f), spread = smoothstep(t, 0, .28);
        const radial = p.clone().sub(centre).setY(0).normalize();
        const forward = v(-side * radial.z, 0, side * radial.x);
        const bow = i % 3 === 0 ? 4 * sin(PI * t) : 0;
        const reach = room * spread * (sweep + drift * sin(phase + 6 * t) + fan * t + bow);
        const fall = 1 - .66 * smoothstep(f, eye, jaw);
        p.addScaledVector(radial, spread * (lift + 1.6 * sin(PI * t)));
        return u => overBrow(p.clone().addScaledVector(forward, reach * fall + u * half * (1 - .7 * t ** 3)));
      }, guide, run, random);
    }
  }
  // Split the front edge into small overlapping clumps between the
  // sparse flyaways and the full-width lock. Their arcs peak at
  // different levels and return to the guide below the cheek.
  for (let i = 0; i < (cards.studio ? 24 : 12); i++) {
    const a = top * random() * .55, b = lerp(eye, jaw, .6 + .4 * random());
    // On the longer sweep, let a small group curl across the temple
    // and peel back at the cheek. Spread individual ends within it.
    const curl = smoothstep(room, .65, .95) * (i % 4 === 0 ? 1 : 0);
    const reach = width * (.64 + .68 * random()) + 6 * random(), lift = 2 + 6 * random();
    const phase = tau * random(), half = thin * (.65 + .6 * random()), run = t => lerp(a, b, t);
    cards.ribbon(24, i % 3 && !curl ? 2 : 1, t => {
      const f = run(t), p = path(f), radial = p.clone().sub(centre).setY(0).normalize();
      const direction = v(-side * radial.z, 0, side * radial.x);
      const fan = smoothstep(t, 0, .27) * (1 - smoothstep(t, .5, 1));
      const bend = curl * (6 + 3 * sin(phase + 9 * t)) * smoothstep(f, top, eye);
      p.addScaledVector(radial, (lift + 2 * curl) * fan);
      const spread = room * (reach + 4 * sin(phase + 7 * t)) + bend;
      return u => overBrow(p.clone().addScaledVector(direction, spread * fan + half * u));
    }, guide, run, random);
  }
  (cards.temples ??= []).push([start, cards.positions.length / 3]);
}

// Only these meshes belong to a single figure and may be reshaped by
// fitted accessories. Custom hairstyles can share geometry across figures.
const generated = new WeakMap();
export const generatedHair = figure => generated.get(figure) ?? [];
// Whether the style falls freely over the ears, and so over what is worn there.
const falling = new WeakSet();
export const hangsLoose = figure => falling.has(figure);

// Comb a finished and shaded style to the other side.
function mirror(part) {
  for (const { positions, normals = [], strand = [], triangles, parting } of [part, part.cards].filter(Boolean)) {
    for (const [values, step] of [[positions, 3], [normals, 3], [strand, 4]]) for (let i = 0; i < values.length; i += step) values[i] *= -1;
    for (let i = 0; i < triangles.length; i += 3) [triangles[i], triangles[i + 1]] = [triangles[i + 1], triangles[i]];
    for (const p of parting ?? []) p.x *= -1;
  }
  for (const { points } of part.guides ?? []) for (const p of points) p.x *= -1;
  for (const p of [...part.ties ?? [], ...(part.marks ?? []).flatMap(({ from, ahead, tie, path = [] }) => [from, ahead, tie, ...path])]) if (p) p.x *= -1;
}

// Writes down for each vertex which mark speaks for it, before any of them go.
function sourced(hair) {
  for (const [part, key] of [[hair, 'solid'], [hair.cards, 'card']]) if (part) {
    part.source = new Int32Array(part.positions.length / 3).fill(-1);
    hair.marks.forEach((mark, k) => part.source.fill(k, mark[key]));
  }
}

// Give the first two to four centimetres along the guide chains the colour `root`.
function growOut({ bind, colors, covered }, guides, dye, root) {
  const ratio = [root.r / Math.max(dye.r, .002), root.g / Math.max(dye.g, .002), root.b / Math.max(dye.b, .002)];
  const spans = guides.map(({ points, count }) => points.reduce((sum, p, i) => sum + (i && p.distanceTo(points[i - 1]) / count), 0));
  for (let i = 0; i < colors.length; i++) {
    const [guide, t] = [0, 1].map(j => bind[2 * Math.floor(i / 3) + j]);
    if (!(guide >= 0)) continue;
    const grown = 24 + 14 * (.618 * guide % 1);
    colors[i] *= lerp(ratio[i % 3], 1, max(covered?.[floor(i / 3)] ?? 0, smoothstep(t * spans[guide], grown - 8, grown + 8)));
  }
}

// On its own, or it would hold on to every list the hair was built from.
const filmed = mesh => ({ strands: human => meshStrands(mesh, { human }) });

// A hairstyle for the library. `build` lays out one level of detail:
//   build({ id, crown, lengths, fit, low, detailed, studio, options, figure })
// `crown` rides on the head socket. Anything added to `lengths` is skinned
// between the head and the upper spine by `weight`. Both are surfaces with
// `row` for the solid backing and, at card detail, `cards` for the strands.
// Build everything that hangs or lifts free with lock() into `lengths`, so
// that it has guide chains for motion. `structure` tells a motion solver how
// the free hair behaves: straight, wavy, curly, coily, tail or braid.
// The strands of a lock end within its last `tips` millimetres.
// `follicles` returns the share of the scalp that roots and stubble cover in a
// direction, which draws the hairline, the partings and a fade on the skin. A
// style can consist of that alone: then `build` adds nothing. Both may be
// generators, which lay a style out in short steps. The `weight` of one figure
// goes on its `lengths`, since several can be in the making. `options` lists
// what a recipe may set besides the names that every style takes. Where hair has
// grown out under its dye, `grown` returns the colour of the first centimetres.
// `haze` blends the loose hairs round the outline, where coils end in the air.
// `overEars` says that the hair falls freely over the ears and what is worn there.
export function defineStyle(id, build, {
  families = ['female', 'male'], tint = '#4d3025', roughness = .86, cropped = false,
  weight = backWeight, cards = strandCards, strands = strandMaterial, structure = 'straight', tips = 36,
  follicles = () => hairlineCover(hairlineHeight), options = [], grown = ({ color }) => color, haze = false, overEars = false,
} = {}) {
  return {
    families, options: ['color', 'dye', 'mirror', 'wig', ...options],
    install: inLine(function* ({ figure, options, addMesh, own }) {
      const cover = coverFor(figure.recipe), dye = readDye(options.dye), natural = new Color(options.color ?? tint);
      // Hair gathered entirely under a wrap needs no strands or scalp layer.
      if (cover?.gather === 'all' || (cover?.gather === 'long' && !cropped)) return;
      const fit = yield* measureScalp(figure), meshes = [];
      const color = options.color ?? tint, regrown = grown({ color, figure, options }), studio = figure.atLeast('hair', 'dense');
      const detailed = figure.atLeast('hair', 'cards');
      const material = bodyMaterial(id, color, own, roughness, detailed);
      const fibres = detailed && strands && (yield* made(strands(id, color, studio, own)));
      yield;
      const groom = { structure, centre: fit.centre.clone().multiplyScalar(.001).add(fit.origin), radii: fit.radii.clone().multiplyScalar(.001) };
      const { grey, thinning } = figure.years ?? {}, receding = hormoneOf(figure.meta.family, figure.recipe.ageing) === 'testosterone', gone = options.wig ? null : scalpLoss(figure.hairLoss, hairlineHeight), pale = options.wig ? null : yield* paleOn(figure, fit);
      const aged = !options.wig && (grey > .01 || thinning > .01 || gone || pale) && ageHair({ grey, thinning, receding, gone, pale }, { fit, tint: color, hairline: hairlineHeight, skin: yield* measureReach(fit), alone: !detailed, scalp: figure.skinHex });
      yield;
      const tone = new Color(aged ? aged.root : color), light = lightness(tone);
      material.userData.hair.light = light;
      if (fibres) Object.assign(fibres.userData.hair, { light }, aged && { white: aged.white }, dye.length && { foil: foiled(dye, natural) });
      // A hat holds the hair above its rim.
      if (cover?.rim) {
        fit.cover = groom.cover = cover;
        groom.scalp = sampledScalp(fit);
      }
      let hangs = false;
      // The follicles know the hairline that the style was cut to.
      const roots = detailed && (yield* made(follicles({ fit, figure, options }))), other = new Vector3();
      const inside = roots?.inside && (options.mirror ? Object.assign(d => roots.inside(other.set(-d.x, d.y, d.z)), roots.inside) : roots.inside), skin = inside && (yield* measureReach(fit));
      yield;
      let full;
      for (const lod of [0, 1]) {
        const low = lod === 1;
        yield;
        const create = () => surface(detailed ? cards(studio, low) : null, dye.length ? [] : null);
        const crown = create(), lengths = create();
        yield* made(build({ id, crown, lengths, fit, low, detailed, studio, options, figure }));
        yield;
        const parts = [crown, crown.cards, lengths, lengths.cards].filter(part => part?.triangles.length);
        if (!parts.length) continue;
        hangs ||= lengths.triangles.length > 0;
        if (dye.length) for (const hair of [crown, lengths]) sourced(hair);
        if (fibres && fibres.userData.hair.kind === 'straight') for (const part of parts) if (part.uv) trim(part, tips);
        const spare = detailed && !studio && !low ? parts.filter(part => part.uv) : [];
        for (const part of spare) {
          simplify(part);
          yield;
        }
        if (options.mirror) for (const part of [crown, lengths]) mirror(part);
        if (dye.length) yield* dyeHair(dye, { crown, lengths, parts, fit, natural, height: hairlineHeight, structure, mirrored: !!options.mirror });
        // Headwear in the recipe presses the hair under it to the scalp first.
        // Where all of it lies flat, the backing keeps below the strands.
        const p = v(), pressed = cover && parts.map(part => {
          // A tail threaded through a cap is outside, including its guide.
          if (lengths.threaded && (part === lengths || part === lengths.cards)) return null;
          const { positions, uv } = part, pressure = pressures(part, fit, cover);
          const slack = sag(cover, low, structure) - (detailed && !uv && !cover.rim ? 2.2 : 0), moved = new Float32Array(positions.length / 3), from = v();
          for (let i = 0; i < moved.length; i++) {
            moved[i] = from.copy(compress(p.fromArray(positions, 3 * i), fit, cover, slack, pressure?.[i])).distanceTo(p.fromArray(positions, 3 * i));
            from.toArray(positions, 3 * i);
          }
          return moved;
        });
        yield;
        yield* depthShade(parts, fit, detailed ? light : 0, detailed ? tone : undefined);
        if (cropped && detailed) full = level(parts, full);
        // Flattened hair has all its layers at the surface, in the light. They
        // lie within a millimetre and cut through each other, so they take the
        // tone and the slope of the surface, or the cuts show as patches.
        pressed?.forEach((moved, k) => {
          if (!moved) return;
          const { strand, colors, normals, positions, uv } = parts[k], out = v(), n = v(), tone = average(colors);
          moved.forEach((d, i) => {
            const flat = smoothstep(d, 1, 7), at = 3 * i;
            if (!flat) return;
            strand[4 * i + 3] = Math.max(strand[4 * i + 3], .6 * flat);
            if (!uv) return;
            const own = (colors[at] + colors[at + 1] + colors[at + 2]) / 3, even = lerp(1, tone / Math.max(own, .05), .75 * flat);
            for (let j = at; j < at + 3; j++) colors[j] *= even;
            out.fromArray(positions, at).sub(fit.centre).divide(fit.radii).divide(fit.radii).normalize();
            n.fromArray(normals, at).lerp(out, .8 * flat).normalize().toArray(normals, at);
          });
        });
        yield;
        for (const part of spare) {
          unbury(part, cropped);
          if (part.afterTrim) yield* part.afterTrim(part);
          yield;
        }
        for (const part of parts) if (part.dyed) tinted(part, natural);
        if (regrown !== color) for (const part of parts) growOut(part, lengths.guides, new Color(color), new Color(regrown));
        if (aged) for (const part of parts) {
          yield* aged.apply(part, lengths.triangles.length > 0, structure === 'tail' || structure === 'braid', structure === 'coily' && !lengths.triangles.length);
          yield;
        }
        if (inside) for (const part of parts) if (part.uv) yield* feather(part, { inside, skin, fit, free: part === lengths.cards, blended: !low });
        // Guide chains in the space of the skinned lengths, in metres.
        const guides = lengths.guides.map(({ points, count }) => points.map(p => {
          p.divideScalar(count);
          if (cover && !lengths.threaded) compress(p, fit, cover);
          return p.multiplyScalar(.001).add(fit.origin).toArray();
        }));
        function mount(part, skin, mat = material) {
          const g = own(geometry(part, figure, fit, skin && (lengths.weight ?? weight)));
          const mesh = skin ? new SkinnedMesh(g, mat) : new Mesh(g, mat);
          mesh.name = 'LOD' + lod + '_hair_' + id + (skin ? '_lengths' : '') + (part.uv ? '_cards' : '');
          mesh.castShadow = !part.sparse;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          mesh.userData.contact = false;
          // The scalp under it, in metres in the bind pose, and how it moves.
          mesh.userData.groom = skin && lengths.threaded ? { ...groom, threaded: true } : groom;
          if (skin) mesh.userData.hair = { style: id, structure, guides };
          meshes.push(mesh);
          addMesh(mesh, skin ? { lod } : { socket: 'head', lod });
          if (part.uv && part.rooted) shadeStarted(mesh, fibres, own);
          if (part.uv && !low && (haze || part.rooted)) soften(mesh, fibres, own, haze);
          // Vertex ranges of the fine transition hairs and the line of a
          // parting, in the space of the mesh, for tools that inspect them.
          if (part.uv) mesh.userData.film = filmed(mesh);
          if (part.temples) mesh.userData.temples = part.temples;
          if (part.fine) mesh.userData.fine = { ...part.fine };
          if (part.parting) mesh.userData.parting = part.parting.map(p => p.clone().multiplyScalar(.001).toArray());
          if (part.cards?.triangles.length) mount(part.cards, skin, fibres);
        }
        mount(crown, false);
        yield;
        if (lengths.triangles.length || lengths.cards?.triangles.length) mount(lengths, true);
      }
      yield;
      generated.set(figure, meshes);
      if (overEars) falling.add(figure);
      // The roots under a wig are out of sight.
      if (options.wig || !detailed && meshes.length) return;
      // The parting follows the style. A patch belongs to the person, in
      // the same head coordinates as the loss applied to the cards above.
      const grows = roots || (yield* made(follicles({ fit, figure, options })));
      const drawn = options.mirror ? Object.assign(d => grows(other.set(-d.x, d.y, d.z)), grows) : grows;
      const seen = aged ? aged.roots(drawn) : drawn;
      // A fresh dye covers white roots as well.
      const fresh = regrown === color ? atRoot(dye, !hangs) : undefined;
      return yield* follicleLayer({ figure, own }, fit, { color: regrown !== color ? regrown : fresh ?? (aged ? aged.root : color), cover: seen, pale: fresh === undefined ? aged?.pale : undefined });
    }),
  };
}
