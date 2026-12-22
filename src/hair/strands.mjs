// The hair of a figure as individual strands, for offline renderers and
// exporters. Cards and strands come from one description of the hairs in a
// lock (fibres.mjs): the atlas is a picture of them, and here each one is laid
// over the final shape of its card. Whatever moved or combed the cards moved
// the strands with them, and both have the same outline, tone and clumps.
import { Color, MathUtils, Vector3 } from 'three';
import { generator } from '../strands.mjs';
import { bundle, structures, WARMTH } from './fibres.mjs';

const { ceil, floor, max, min, sqrt } = Math, { clamp, lerp, smoothstep } = MathUtils;

// Human scalp hair is 0.05 to 0.1 mm across.
const thinnest = .000024, thickest = .00005;

// The cards of a mesh, each a run of rows from the root to the tip with the
// same number of vertices, drawn from one lane of the atlas. A wide one is a
// sleeve closed round a loc.
function cardsOf({ attributes: { uv } }) {
  const cards = [];
  for (let i = 0; i < uv.count;) {
    const lane = min(3, floor((uv.getX(i) + uv.getX(i + 1)) * 2));
    const width = i => {
      let n = 1;
      while (i + n < uv.count && uv.getY(i + n) === uv.getY(i)) n++;
      return n;
    };
    const across = width(i);
    let end = i + across;
    while (end < uv.count && (across > 3 ? width(end) === across : uv.getY(end) > uv.getY(end - across))) end += across;
    cards.push({ start: i, across, rows: (end - i) / across, lane });
    i = end;
  }
  return cards;
}

const world = mesh => {
  const { position } = mesh.geometry.attributes, points = new Float32Array(3 * position.count), p = new Vector3();
  mesh.updateWorldMatrix(true, false);
  for (let i = 0; i < position.count; i++) mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(points, 3 * i);
  return points;
};

// The number of hairs in a loc, one for every stretch of 12 mm that a hair of
// its bundle covers. Like every choice below it comes from the styled shape,
// so that a strand keeps its place and its points from frame to frame.
const v = new Vector3(), w = new Vector3();
function matted({ start, across, rows }, { attributes: { position } }) {
  let length = 0;
  for (let r = 1; r < rows; r++) {
    length += v.fromBufferAttribute(position, start + r * across).distanceTo(w.fromBufferAttribute(position, start + (r - 1) * across));
  }
  return floor(bundle('matted', 0).length * length / .012);
}

// All the hairs the cards of a mesh stand for.
const totals = new WeakMap();
function total({ geometry, material }) {
  const { position } = geometry.attributes;
  if (!totals.has(position)) {
    const { kind } = material.userData.hair;
    totals.set(position, cardsOf(geometry).reduce((sum, card) => sum + (card.across > 3 ? matted(card, geometry) : bundle(kind, card.lane).length), 0));
  }
  return totals.get(position);
}

// The matted hairs of a loc: short lengths of the same bundles, wound along
// and round its sleeve, some of them working loose.
function sleeve({ start, across, rows }, count, points, random, hairs, add, thick) {
  const at = (r, j, target) => target.fromArray(points, 3 * (start + r * across + j)), n = across - 1;
  const centres = Array.from({ length: rows }, (_, r) => {
    const sum = new Vector3(), p = new Vector3();
    for (let j = 0; j < n; j++) sum.add(at(r, j, p));
    return sum.divideScalar(n);
  });
  const runs = [0], p = new Vector3(), q = new Vector3(), c = new Vector3();
  for (let r = 1; r < rows; r++) runs.push(runs[r - 1] + centres[r].distanceTo(centres[r - 1]));
  const length = runs[rows - 1];
  // The point at `run` along the loc and `turn` round it, `out` times as far
  // from its middle as the sleeve.
  function place(run, turn, out, target) {
    let r = 0;
    while (r < rows - 2 && runs[r + 1] < run) r++;
    const f = clamp((run - runs[r]) / (runs[r + 1] - runs[r] || 1), 0, 1), j = (turn - floor(turn)) * n, i = min(n - 1, floor(j)), g = j - i;
    p.set(0, 0, 0).addScaledVector(at(r, i, q), (1 - f) * (1 - g)).addScaledVector(at(r, i + 1, q), (1 - f) * g)
      .addScaledVector(at(r + 1, i, q), f * (1 - g)).addScaledVector(at(r + 1, i + 1, q), f * g);
    c.lerpVectors(centres[r], centres[r + 1], f);
    // Facets of the sleeve become round.
    const round = 1 + (1 / Math.cos(Math.PI / n) - 1) * .5 * (1 - (2 * g - 1) ** 2);
    return target.copy(p).sub(c).multiplyScalar(out * round).add(c);
  }
  for (let k = 0; k < count; k++) {
    const strand = hairs[k % hairs.length], long = .02 + .03 * random(), share = random(), from = share * (length + .5 * long) - .5 * long, turn = random();
    const wind = (.35 + .4 * random()) * long / .03, loose = random() < .08 ? .35 : .1, depth = .9 + .12 * random();
    const row = start + min(rows - 1, max(2, floor(share * rows))) * across;
    add(strand, 14, thick, row, (f, target) => {
      const [x, z] = strand.at(strand.start + f * (strand.end - strand.start));
      return place(clamp(from + f * long, 0, length), turn + wind * f + .22 * x, depth + loose * z * Math.sin(Math.PI * f), target);
    });
  }
}

// Every hair of the strand cards of one mesh.
function cardStrands(mesh, { spacing, density, seed }) {
  const { hair } = mesh.material.userData, { uv, color, position, white } = mesh.geometry.attributes, points = world(mesh);
  const random = generator(seed), base = mesh.material.color, tint = new Color(), widen = 1 / sqrt(density);
  const out = { points: [], counts: [], radius: [], color: [] };
  const { coil } = structures[hair.kind], turned = coil ? 7 : 0;
  const axis = new Vector3(), a = new Vector3(), b = new Vector3(), normal = new Vector3();
  // The course of one hair and its colour, seen through that of the mesh.
  function add(strand, steps, thick, row, place) {
    for (let k = 0; k <= steps; k++) {
      place(k / steps, a);
      out.points.push(a.x, a.y, a.z);
      out.radius.push(thick * (1 - .7 * smoothstep(k / steps, .7, 1)));
    }
    out.counts.push(steps + 1);
    tint.copy(base);
    if (color) tint.setRGB(tint.r * color.getX(row), tint.g * color.getY(row), tint.b * color.getZ(row));
    if (white && hair.white) {
      const share = white.getX(row), pale = share * 1.0001 > (strand.warm - WARMTH[0]) / (WARMTH[1] - WARMTH[0]) ? 1 : 0;
      ['r', 'g', 'b'].forEach((c, k) => { tint[c] *= lerp(1, hair.white.getComponent(k), pale) / lerp(1, hair.white.getComponent(k), share); });
    }
    out.color.push(tint.r * strand.tone * strand.warm, tint.g * strand.tone, tint.b * strand.tone / strand.warm);
  }
  for (const card of cardsOf(mesh.geometry)) {
    if (card.across > 3) {
      sleeve(card, matted(card, mesh.geometry) * density, points, random, bundle(hair.kind, 0), add, clamp(.00004 * widen, thinnest, thickest));
      continue;
    }
    const { start, across, rows, lane } = card, left = [], half = [], outward = [], mid = [], last = across - 1;
    let length = 0, bend = 0;
    for (let r = 0; r < rows; r++) {
      const i = start + r * across, flip = uv.getX(i) > uv.getX(i + last) ? -1 : 1;
      a.fromArray(points, 3 * i);
      b.fromArray(points, 3 * (i + last));
      const centre = across > 2 ? new Vector3().fromArray(points, 3 * (i + 1)) : a.clone().lerp(b, .5);
      mid.push(centre);
      half.push(b.clone().sub(a).multiplyScalar(.5 * flip));
      // How far the middle of the card stands over the line between its edges.
      left.push(a.clone().lerp(b, .5).sub(centre));
      if (r) length += v.fromBufferAttribute(position, i).distanceTo(w.fromBufferAttribute(position, i - across));
      if (r > 1) {
        const u = axis.fromBufferAttribute(position, i - 2 * across);
        bend += v.sub(w).angleTo(w.sub(u));
      }
    }
    for (let r = 0; r < rows; r++) {
      axis.subVectors(mid[min(r + 1, rows - 1)], mid[max(r - 1, 0)]);
      normal.crossVectors(axis, half[r]);
      if (normal.lengthSq() < 1e-16) normal.copy(outward[r - 1] ?? axis.set(0, 1, 0));
      // Hairs lie on the outer face of a card, as the shaded normals point.
      outward.push(normal.normalize().clone());
    }
    const facing = new Vector3();
    const { normal: shaded } = mesh.geometry.attributes;
    if (shaded) {
      const i = start + floor(rows / 2) * across;
      facing.fromBufferAttribute(shaded, i);
      if (mesh.isSkinnedMesh) mesh.applyBoneTransform(i, facing.add(a.fromBufferAttribute(mesh.geometry.attributes.position, i))).sub(mesh.applyBoneTransform(i, a));
      facing.transformDirection(mesh.matrixWorld);
      if (facing.dot(outward[floor(rows / 2)]) < 0) for (const n of outward) n.negate();
    }
    // A smooth course through the rows.
    const along = (list, t, target) => {
      const s = clamp(t, 0, 1) * (rows - 1), k = min(rows - 2, floor(s)), f = s - k, g = f * f, h = g * f;
      const p = list[max(k - 1, 0)], q = list[k], r = list[k + 1], n = list[min(k + 2, rows - 1)];
      return target.set(0, 0, 0).addScaledVector(p, .5 * (2 * g - h - f)).addScaledVector(q, .5 * (3 * h - 5 * g + 2))
        .addScaledVector(r, .5 * (4 * g - 3 * h + f)).addScaledVector(n, .5 * (h - g));
    };
    const wide = half[floor(rows / 2)].length() || 1e-6;
    for (const strand of bundle(hair.kind, lane)) {
      if (density < 1 && random() > density) continue;
      const span = strand.end - strand.start, steps = clamp(ceil(max(span * length / spacing, span * bend / .3, turned * coil * span)), 3, 160);
      const thick = min(.00007, widen * clamp(.62 * strand.radius * wide, thinnest, thickest));
      const row = start + min(rows - 1, floor((strand.start + .5 * span) * rows)) * across;
      add(strand, steps, thick, row, (f, p) => {
        const t = strand.start + span * f, [x, z] = strand.at(t);
        along(half, t, b);
        const reach = b.length();
        along(mid, t, p).addScaledVector(b, x).add(along(left, t, axis).multiplyScalar(x * x)).addScaledVector(along(outward, t, normal).normalize(), z * reach);
      });
    }
  }
  return pack(out, hair.width);
}

const pack = ({ points, counts, radius, color }, roughness) => ({
  space: 'world', points: Float32Array.from(points), counts: Uint32Array.from(counts), radius: Float32Array.from(radius), color: Float32Array.from(color), roughness,
});

// The stubble and the first hairs of a hairline, which the live layer paints
// on the skin: about 200 follicles to a square centimetre where it is covered.
const packed = 2.1e6;
function follicleStrands(mesh, { seed, density }) {
  const { cover, reach } = mesh.material.userData.follicles, { data, width } = cover.image, { position, chart } = mesh.geometry.attributes;
  const random = generator(seed + 7), points = world(mesh), { array } = mesh.geometry.index, base = mesh.material.color, rim = .94;
  const out = { points: [], counts: [], radius: [], color: [] }, whorl = new Vector3();
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), p = new Vector3(), normal = new Vector3(), lean = new Vector3(), side = new Vector3();
  // Hair grows out of the whorl behind the crown, over the skull.
  const heads = [];
  for (let i = 0; i < chart.count; i++) if (chart.getZ(i) > 0 && Math.hypot(chart.getX(i), chart.getY(i)) < .12) heads.push(i);
  for (const i of heads) whorl.add(p.fromArray(points, 3 * i));
  if (heads.length) whorl.divideScalar(heads.length);
  for (let k = 0; k < array.length; k += 3) {
    const [i, j, l] = [array[k], array[k + 1], array[k + 2]];
    v.fromBufferAttribute(position, j).sub(w.fromBufferAttribute(position, i));
    const area = .5 * p.fromBufferAttribute(position, l).sub(w).cross(v).length();
    let count = floor(area * packed + random());
    a.fromArray(points, 3 * i); b.fromArray(points, 3 * j); c.fromArray(points, 3 * l);
    normal.crossVectors(p.subVectors(b, a), side.subVectors(c, a)).normalize();
    for (; count > 0; count--) {
      let f = random(), g = random();
      const pick = random(), grow = random(), bow = random() - .5, tone = random();
      if (f + g > 1) { f = 1 - f; g = 1 - g; }
      const at = get => clamp(floor((((1 - f - g) * get(i) + f * get(j) + g * get(l)) / rim + 1) / 2 * width), 0, width - 1);
      const share = data[at(i => chart.getY(i)) * width + at(i => chart.getX(i))] / 255 * ((1 - f - g) * chart.getZ(i) + f * chart.getZ(j) + g * chart.getZ(l));
      if (pick > share * density) continue;
      p.copy(a).multiplyScalar(1 - f - g).addScaledVector(b, f).addScaledVector(c, g);
      lean.subVectors(p, whorl);
      lean.addScaledVector(normal, -lean.dot(normal)).normalize();
      side.crossVectors(normal, lean).multiplyScalar(bow);
      const long = .0009 + .0022 * reach * share * (.5 + grow);
      for (let q = 0; q <= 3; q++) {
        const t = q / 3;
        out.points.push(...['x', 'y', 'z'].map(e => p[e] + long * (normal[e] * (.62 * t - .24 * t * t - .06) + (lean[e] + side[e]) * (.45 * t + .4 * t * t))));
        out.radius.push((.000022 + .000014 * tone) * (1 - .6 * t));
      }
      out.counts.push(4);
      // The painted layer is darker than the hair to stand for its shadows.
      const shade = (.75 + .5 * tone) / .7;
      out.color.push(base.r * shade, base.g * shade, base.b * shade);
    }
  }
  return pack(out, .5);
}

// Whether a mesh carries hair that has strands: cards on the scalp or the
// face, or the layer of follicles in the skin.
export const hasStrands = mesh => !!(mesh.material?.userData.follicles || mesh.material?.userData.hair?.kind && mesh.geometry.attributes.uv);
const shown = human => human.lod[0].filter(hasStrands);

// The strands of one mesh of a figure. Those of one figure together stay
// near `limit`: a style with more hairs keeps a share of them, each a little
// thicker. `spacing` is the most a strand may run straight, in metres.
export function meshStrands(mesh, { human, limit = 160000, spacing = .007, seed = 1 } = {}) {
  const all = (human ? shown(human) : [mesh]).filter(mesh => !mesh.material.userData.follicles).reduce((sum, mesh) => sum + total(mesh), 0);
  const options = { spacing, seed, density: min(1, limit / (all || 1)) };
  return mesh.material.userData.follicles ? follicleStrands(mesh, { ...options, density: min(1, limit / 160000) }) : cardStrands(mesh, options);
}

// All the hair of a figure in its present pose, cloth and motion included:
// { space: 'world', points, counts, radius, color, roughness }. `points` holds
// xyz in metres, `counts` the points of each strand, `radius` metres per point,
// `color` linear RGB per strand.
export function hairStrands(human, options) {
  human.root.updateMatrixWorld(true);
  const parts = shown(human).map(mesh => meshStrands(mesh, { ...options, human }));
  const join = (key, Type) => {
    const all = new Type(parts.reduce((sum, part) => sum + part[key].length, 0));
    let at = 0;
    for (const part of parts) {
      all.set(part[key], at);
      at += part[key].length;
    }
    return all;
  };
  return {
    space: 'world', points: join('points', Float32Array), counts: join('counts', Uint32Array), radius: join('radius', Float32Array),
    color: join('color', Float32Array), roughness: parts[0]?.roughness ?? .4,
  };
}
