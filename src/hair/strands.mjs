// The hair of a figure as individual strands, for offline renderers and
// exporters. Cards and strands come from one description of the hairs in a
// lock (fibres.mjs): the atlas is a picture of them, and here each one is laid
// over the final shape of its card. Whatever moved or combed the cards moved
// the strands with them, and both have the same outline, tone and clumps.
import { Color, MathUtils, Vector3 } from 'three';
import { generator } from '../strands.mjs';
import { bundle, FOILS, structures, WARMTH } from './fibres.mjs';
import { compress } from './cover.mjs';
import { coverAt } from './scalp.mjs';
import { cardsOf } from './thin.mjs';

const { ceil, floor, max, min, sqrt } = Math, { clamp, lerp, smoothstep } = MathUtils;

// Human scalp hair is 0.05 to 0.1 mm across.
const thinnest = .000024, thickest = .00005;

// The value at `t`, from 0 to 1, of a list that rises evenly spaced, and where
// a value is found in it.
function share(list, t) {
  const s = clamp(t, 0, 1) * (list.length - 1), k = min(list.length - 2, floor(s));
  return list[k] + (s - k) * (list[k + 1] - list[k]);
}
function reached(list, value) {
  let k = 0, end = list.length - 1;
  while (end - k > 1) {
    const middle = (k + end) >> 1;
    if (list[middle] <= value) k = middle;
    else end = middle;
  }
  return (k + clamp((value - list[k]) / (list[k + 1] - list[k] || 1), 0, 1)) / (list.length - 1);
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

// The part of a hair between the place where it starts at the hairline and where
// it ends beyond, in the same order as on the live cards. `down` is where the rows
// of the card lie, from 0 at the root to 1. Too short a rest is no hair.
function stretch({ start: root, end, warm }, { start, across, rows }, down, rooted) {
  if (!rooted) return [root, end];
  const order = ((warm - WARMTH[0]) / (WARMTH[1] - WARMTH[0]) + rooted.getY(start)) % 1, missing = r => rooted.getX(start + r * across);
  let from = end, to = root;
  for (let k = 0; k <= 16; k++) {
    const v = lerp(root, end, k / 16), s = clamp(reached(down, v), 0, 1) * (rows - 1), i = min(floor(s), rows - 2);
    if (1.0001 - lerp(missing(i), missing(i + 1), s - i) > order) {
      from = min(from, v);
      to = v;
    } else if (to > root) break;
  }
  return to - from < .12 * (end - root) ? [root, root] : [from, to];
}

// All the hairs the cards of a mesh stand for.
const totals = new WeakMap();
function total({ geometry, material }) {
  const { position, uv, rooted } = geometry.attributes;
  if (!totals.has(position)) {
    const { kind } = material.userData.hair;
    let sum = 0;
    for (const card of cardsOf(uv.array)) {
      const down = Array.from({ length: card.rows }, (_, r) => uv.getY(card.start + r * card.across));
      if (card.across > 3) sum += matted(card, geometry);
      else for (const strand of bundle(kind, card.lane)) {
        const [from, to] = stretch(strand, card, down, rooted);
        if (to > from) sum++;
      }
    }
    totals.set(position, sum);
  }
  return totals.get(position);
}

// How far a hair of a bundle runs to and fro across its card, in half widths.
const weaves = new WeakMap();
function weave(strand) {
  if (!weaves.has(strand)) {
    let sum = 0, [x, z] = strand.at(strand.start);
    for (let k = 1; k <= 96; k++) {
      const [u, w] = strand.at(strand.start + k / 96 * (strand.end - strand.start));
      sum += Math.hypot(u - x, w - z);
      [x, z] = [u, w];
    }
    weaves.set(strand, sum);
  }
  return weaves.get(strand);
}

// The matted hairs of a loc: short lengths of the same bundles, wound along
// and round its sleeve, some of them working loose.
function sleeve({ start, across, rows }, count, points, random, hairs, add, thick, spacing, around) {
  const at = (r, j, target) => target.fromArray(points, 3 * (start + r * across + j)), n = across - 1;
  const centres = Array.from({ length: rows }, (_, r) => {
    const sum = new Vector3(), p = new Vector3();
    for (let j = 0; j < n; j++) sum.add(at(r, j, p));
    return sum.divideScalar(n);
  });
  const runs = [0], p = new Vector3(), q = new Vector3(), c = new Vector3();
  // Measured on the sleeve, which widens more than it runs on at the root.
  for (let r = 1; r < rows; r++) {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += at(r, j, p).distanceTo(at(r - 1, j, q));
    runs.push(runs[r - 1] + sum / n);
  }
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
    add(strand, max(14, ceil(1.3 * (long + (wind + .22 * weave(strand) + .9) * around) / spacing)), thick, row, (f, target) => {
      const [x, z] = strand.at(strand.start + f * (strand.end - strand.start));
      return place(clamp(from + f * long, 0, length), turn + wind * f + .22 * x, depth + loose * z * Math.sin(Math.PI * f), target);
    });
  }
}

// Grey hair is white hairs among dark ones. For a grey `colour`, how much lighter
// or darker each hair is, by its `rank` from 0 to 1. Together they keep the colour.
function greying({ r, g, b }) {
  const light = (r + g + b) / 3, dark = .09, white = .78, share = clamp((light - dark) / (white - dark), 0, 1);
  const grey = 1 - smoothstep((Math.max(r, g, b) - min(r, g, b)) / (Math.max(r, g, b) || 1), .2, .4);
  // Each kind varies as well, evenly about its own mean.
  return rank => {
    const pale = rank < share, place = pale ? rank / share : (rank - share) / (1 - share || 1);
    return !grey || !share || share === 1 ? 1 : lerp(1, (pale ? white * (.85 + .3 * place) : dark * (.5 + place)) / light, .85 * grey);
  };
}

// The same number from 0 to 1 for all hairs that lie along one line of the comb.
const lined = line => {
  const x = Math.sin(Math.floor(line * FOILS) % FOILS * 12.9898 + 546.231) * 43758.5453;
  return x - Math.floor(x);
};

// Every hair of the strand cards of one mesh.
function cardStrands(mesh, { spacing, density, seed }) {
  const { hair } = mesh.material.userData, { uv, color, position, aged, rooted } = mesh.geometry.attributes, points = world(mesh);
  const random = generator(seed), base = mesh.material.color, tint = new Color(), widen = 1 / sqrt(density);
  const { dye } = mesh.geometry.userData, foil = dye && hair.foil, mixed = foil || aged && hair.white ? () => 1 : greying(base);
  const out = { points: [], counts: [], radius: [], color: [], ...dye && { colors: [] } };
  const { coil } = structures[hair.kind], turned = coil ? 7 : 0;
  const axis = new Vector3(), a = new Vector3(), b = new Vector3(), normal = new Vector3(), before = new Vector3();
  // The course of one hair and its colour, seen through that of the mesh.
  // `along` is where the hair starts and ends on its card, for a dye that changes on the way.
  function add(strand, steps, thick, row, place, along, line = aged?.getZ(row)) {
    const rank = (strand.warm - WARMTH[0]) / (WARMTH[1] - WARMTH[0]);
    if (aged && rank > 1.0001 - aged.getY(row)) return;
    // The points are spread by what the hair measures, so that no piece of it
    // is much longer than another.
    const course = [0], fine = 4 * steps;
    place(0, before);
    for (let k = 1; k <= fine; k++) {
      place(k / fine, a);
      course.push(course[k - 1] + a.distanceTo(before));
      before.copy(a);
    }
    for (let k = 0; k <= steps; k++) {
      place(reached(course, k / steps * course[fine]), a);
      out.points.push(a.x, a.y, a.z);
      out.radius.push(thick * (1 - .7 * smoothstep(k / steps, .7, 1)));
    }
    out.counts.push(steps + 1);
    tint.copy(base);
    if (color) tint.setRGB(tint.r * color.getX(row), tint.g * color.getY(row), tint.b * color.getZ(row));
    let pale = 0;
    if (aged && hair.white) {
      // The order of greying varies by tuft, just as on the live cards.
      const order = Math.abs(2 * ((rank + aged.getZ(row)) % 1) - 1);
      const share = aged.getX(row);
      pale = share * 1.0001 > order ? 1 : 0;
      ['r', 'g', 'b'].forEach((c, k) => { tint[c] *= lerp(1, hair.white.getComponent(k), pale) / lerp(1, hair.white.getComponent(k), share); });
    }
    if (foil) {
      // Each hair was in the foil or it was not, as on the cards.
      const share = aged.getW(row), own = Math.abs(2 * ((rank + line + .37) % 1) - 1), order = line < 1 ? own : .3 * own + .7 * lined(line);
      const level = line < 1 ? share : .5 + .1 * Math.log((share + .003) / (1.003 - share)), taken = clamp((1.2 * (level - .5) + .5 - order) / .2 + .5, 0, 1) * (.65 + .35 * clamp(rank, 0, 1));
      ['r', 'g', 'b'].forEach((c, k) => { tint[c] *= lerp(1, foil.getComponent(k), taken) / lerp(1, foil.getComponent(k), share); });
    }
    tint.multiplyScalar(mixed(clamp(rank, 0, 1)));
    out.color.push(tint.r * strand.tone * strand.warm, tint.g * strand.tone, tint.b * strand.tone / strand.warm);
    if (!dye) return;
    // The same light and shade all along, but the colour of the dye at each point.
    const at = (i, k) => dye.colour[3 * i + k] + (pale ? (1 - dye.covered[i]) * base.getComponent(k) * (hair.white.getComponent(k) - 1) : 0);
    const own = out.color.slice(-3);
    for (let k = 0; k <= steps; k++) {
      const [i, j, f] = along ? along(reached(course, k / steps * course[fine])) : [row, row, 0];
      for (let c = 0; c < 3; c++) out.colors.push(own[c] * lerp(at(i, c), at(j, c), f) / max(at(row, c), 1e-4));
    }
  }
  for (const card of cardsOf(uv.array)) {
    if (card.across > 3) {
      // Round the loc, half way along it.
      let girth = 0;
      for (let j = 1, i = card.start + floor(card.rows / 2) * card.across; j < card.across; j++) girth += v.fromBufferAttribute(position, i + j).distanceTo(w.fromBufferAttribute(position, i + j - 1));
      sleeve(card, matted(card, mesh.geometry) * density, points, random, bundle(hair.kind, 0), add, clamp(.00004 * widen, thinnest, thickest), spacing, girth);
      continue;
    }
    const { start, across, rows, lane } = card, left = [], half = [], outward = [], mid = [], last = across - 1;
    let length = 0, bend = 0;
    // Rows sit where the card needs them, `down` from 0 at the root to 1.
    const runs = [0], down = Array.from({ length: rows }, (_, r) => uv.getY(start + r * across));
    for (let r = 0; r < rows; r++) {
      const i = start + r * across, flip = uv.getX(i) > uv.getX(i + last) ? -1 : 1;
      a.fromArray(points, 3 * i);
      b.fromArray(points, 3 * (i + last));
      const centre = across > 2 ? new Vector3().fromArray(points, 3 * (i + 1)) : a.clone().lerp(b, .5);
      mid.push(centre);
      half.push(b.clone().sub(a).multiplyScalar(.5 * flip));
      // How far the middle of the card stands over the line between its edges.
      left.push(a.clone().lerp(b, .5).sub(centre));
      if (!r) continue;
      // A row can turn, and one side of the card then goes further.
      let run = 0, turn = 0;
      for (let j = last; j >= 0; j -= last) run = max(run, v.fromBufferAttribute(position, i + j).distanceTo(w.fromBufferAttribute(position, i + j - across)));
      if (r > 1) bend += turn = v.sub(w).angleTo(w.sub(axis.fromBufferAttribute(position, i - 2 * across)));
      // The course is an arc over the straight line between two rows.
      runs.push(length += run * (1 + turn * turn / 24));
    }
    for (let r = 0; r < rows; r++) {
      axis.subVectors(mid[min(r + 1, rows - 1)], mid[max(r - 1, 0)]);
      normal.crossVectors(axis, half[r]);
      if (normal.lengthSq() < 1e-16) normal.copy(outward[r - 1] ?? axis.set(0, 1, 0));
      // Hairs lie on the outer face of a card, as the shaded normals point.
      // Where it folds over, they stay on the side they were on.
      if (r && normal.dot(outward[r - 1]) < 0) normal.negate();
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
    // A smooth course through the rows, `at` from 0 at the first to 1 at the last.
    const along = (list, at, target) => {
      const s = clamp(at, 0, 1) * (rows - 1), k = min(rows - 2, floor(s)), f = s - k, g = f * f, h = g * f;
      const i = max(k - 1, 0), j = min(k + 2, rows - 1), span = down[k + 1] - down[k];
      const from = (h - 2 * g + f) * span / (down[k + 1] - down[i]), to = (h - g) * span / (down[j] - down[k]);
      return target.set(0, 0, 0).addScaledVector(list[i], -from).addScaledVector(list[k], 2 * h - 3 * g + 1 - to)
        .addScaledVector(list[k + 1], 3 * g - 2 * h + from).addScaledVector(list[j], to);
    };
    // Rows lie closer together where a card bends. Points are spread evenly
    // along the hair instead.
    const fine = 4 * (rows - 1), course = [0];
    along(mid, 0, a);
    for (let k = 1; k <= fine; k++) {
      along(mid, k / fine, b);
      course.push(course[k - 1] + a.distanceTo(b));
      a.copy(b);
    }
    const widths = Array.from({ length: rows }, (_, r) => .5 * v.fromBufferAttribute(position, start + r * across).distanceTo(w.fromBufferAttribute(position, start + r * across + last)));
    const wide = widths[floor(rows / 2)] || 1e-6, widest = max(...widths);
    for (const strand of bundle(hair.kind, lane)) {
      if (density < 1 && random() > density) continue;
      const [begin, end] = stretch(strand, card, down, rooted), span = end - begin;
      if (!span) continue;
      const from = reached(down, begin), to = reached(down, end), first = share(course, from), run = share(course, to) - first;
      // A hair weaves about the course of its card, so it is a little longer.
      const steps = max(3, ceil(max(1.6 * (share(runs, to) - share(runs, from) + weave(strand) * widest) / spacing, span * bend / .3, turned * coil * span)));
      const thick = min(.00007, widen * clamp(.62 * strand.radius * wide, thinnest, thickest));
      const row = start + min(rows - 1, floor(reached(down, begin + .5 * span) * rows)) * across, beside = across > 2 ? 1 : strand.at(.5)[0] > 0 ? 1 : 0;
      const passed = f => {
        const s = reached(course, first + f * run) * (rows - 1), k = min(rows - 2, floor(s)), i = start + k * across + beside;
        return [i, i + across, s - k];
      };
      add(strand, steps, thick, row, (f, p) => {
        const at = reached(course, first + f * run), [x, z] = strand.at(share(down, at));
        along(half, at, b);
        const reach = b.length();
        along(mid, at, p).addScaledVector(b, x).add(along(left, at, axis).multiplyScalar(x * x)).addScaledVector(along(outward, at, normal), z * reach);
      }, passed, aged && across < 4 ? lerp(aged.getZ(row), aged.getZ(row + across - 1), .5 + .5 * strand.at(.5)[0]) : undefined);
    }
  }
  return pack(out, hair.width);
}

const pack = ({ points, counts, radius, color, colors }, roughness) => ({
  space: 'world', points: Float32Array.from(points), counts: Uint32Array.from(counts), radius: Float32Array.from(radius), color: Float32Array.from(color), roughness,
  ...colors && { colors: Float32Array.from(colors) },
});

// About how many follicles of a layer carry a hair.
const roots = new WeakMap();
function rooted(mesh) {
  const { geometry } = mesh, { position } = geometry.attributes, { array } = geometry.index;
  if (!roots.has(geometry.index)) {
    let sum = 0;
    for (let k = 0; k < array.length; k += 3) {
      const [i, j, l] = [array[k], array[k + 1], array[k + 2]], from = w.fromBufferAttribute(position, i);
      const area = .5 * v.fromBufferAttribute(position, j).sub(from).cross(new Vector3().fromBufferAttribute(position, l).sub(from)).length();
      sum += area * packed * coverAt(mesh, i, j, l, 1 / 3, 1 / 3, 1 / 3);
    }
    roots.set(geometry.index, Math.round(sum));
  }
  return roots.get(geometry.index);
}

// The stubble and the first hairs of a hairline, which the live layer paints
// on the skin: about 200 follicles to a square centimetre where it is covered.
const packed = 2.1e6;
function follicleStrands(mesh, { spacing, seed, density }) {
  const { reach, alone } = mesh.material.userData.follicles, { position, uv, color } = mesh.geometry.attributes;
  const random = generator(seed + 7), points = world(mesh), { array } = mesh.geometry.index, base = mesh.material.color, mixed = greying(base);
  const out = { points: [], counts: [], radius: [], color: [] }, whorl = new Vector3();
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), p = new Vector3(), normal = new Vector3(), lean = new Vector3(), side = new Vector3();
  const steps = max(3, ceil(1.2 * (.0009 + .0033 * reach) / spacing));
  // The fewer there are, the thicker, like the strands above them.
  const widen = alone ? min(2.5, 1 / density) : 1;
  // Hair grows out of the whorl behind the crown, over the skull.
  const heads = [];
  for (let i = 0; i < uv.count; i++) if (color.getW(i) > 0 && Math.hypot(uv.getX(i) - .5, uv.getY(i) - .5) < .064) heads.push(i);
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
      const share = coverAt(mesh, i, j, l, 1 - f - g, f, g);
      if (pick > share * density) continue;
      p.copy(a).multiplyScalar(1 - f - g).addScaledVector(b, f).addScaledVector(c, g);
      lean.subVectors(p, whorl);
      lean.addScaledVector(normal, -lean.dot(normal)).normalize();
      side.crossVectors(normal, lean).multiplyScalar(bow);
      const long = .0009 + .0022 * reach * share * (.5 + grow);
      for (let q = 0; q <= steps; q++) {
        const t = q / steps;
        out.points.push(...['x', 'y', 'z'].map(e => p[e] + long * (normal[e] * (.62 * t - .24 * t * t - .06) + (lean[e] + side[e]) * (.45 * t + .4 * t * t))));
        out.radius.push(widen * (.000022 + .000014 * tone) * (1 - .6 * t));
      }
      out.counts.push(steps + 1);
      // The painted layer is darker than the hair to stand for its shadows.
      const shade = (.75 + .5 * tone) / .7 * mixed(grow);
      out.color.push(base.r * shade, base.g * shade, base.b * shade);
    }
  }
  return pack(out, .5);
}

// Whether a mesh carries hair that has strands: cards on the scalp or the
// face, or the layer of follicles in the skin.
export const hasStrands = mesh => !!(mesh.material?.userData.follicles || mesh.material?.userData.hair?.kind && mesh.geometry.attributes.uv);
const shown = human => human.lod[0].filter(hasStrands);

// Roots that go on alone below a cut show, those under its strands do not. They keep three times the share.
const claim = mesh => mesh.material.userData.follicles?.alone ? 3 : 1;
const amount = mesh => claim(mesh) * (mesh.material.userData.follicles ? rooted(mesh) : total(mesh));

// Keeps `most` of the strands, taken evenly from the list. Which ones depends
// only on their number, which a pose doesn't change.
function thin(strands, most) {
  const { points, counts, radius, color, colors } = strands, n = counts.length;
  if (n <= most) return strands;
  const kept = { points: [], counts: [], radius: [], color: [], ...colors && { colors: [] } };
  for (let k = 0, at = 0; k < n; at += counts[k++]) {
    if (floor((k + 1) * most / n) === floor(k * most / n)) continue;
    for (let i = 3 * at; i < 3 * (at + counts[k]); i++) {
      kept.points.push(points[i]);
      if (colors) kept.colors.push(colors[i]);
    }
    for (let i = at; i < at + counts[k]; i++) kept.radius.push(radius[i]);
    kept.counts.push(counts[k]);
    kept.color.push(color[3 * k], color[3 * k + 1], color[3 * k + 2]);
  }
  return pack(kept, strands.roughness);
}

// The strands of one mesh of a figure. Those of one figure together never
// exceed `limit`: a style with more hairs keeps a share of them, each a little
// thicker. `spacing` is the most a strand of the styled hair runs straight, in
// metres.
export function meshStrands(mesh, { human, limit = 250000, spacing = .007, seed = 1 } = {}) {
  // The figure may hang below something that has just moved. Skinned meshes
  // take their bones along in `updateMatrixWorld` only.
  const root = human?.root ?? mesh;
  root.parent?.updateWorldMatrix(true, false);
  root.updateMatrixWorld(true);
  const all = (human ? shown(human) : [mesh]).reduce((sum, mesh) => sum + amount(mesh), 0) || 1;
  const options = { spacing, seed, density: min(1, claim(mesh) * limit / all) };
  const strands = thin(mesh.material.userData.follicles ? follicleStrands(mesh, options) : cardStrands(mesh, options), floor(limit * amount(mesh) / all));
  // Individual fibres curl away from a card. Fit the final world-space
  // curves too, leaving the elastic and the free tail outside a cap.
  const groom = mesh.userData.groom;
  if (groom?.scalp && !groom.threaded) {
    const { frame } = groom.scalp;
    const local = frame.clone().invert(), p = new Vector3(), { points } = strands;
    for (let i = 0; i < points.length; i += 3) {
      p.fromArray(points, i).applyMatrix4(local).multiplyScalar(1000);
      compress(p, groom.scalp, groom.cover).multiplyScalar(.001).applyMatrix4(frame).toArray(points, i);
    }
  }
  return strands;
}

function perPoint({ points, counts, color }) {
  const colors = new Float32Array(points.length);
  for (let k = 0, at = 0; k < counts.length; at += 3 * counts[k++]) for (let i = 0; i < 3 * counts[k]; i++) colors[at + i] = color[3 * k + i % 3];
  return colors;
}

// All the hair of a figure in its present pose, cloth and motion included:
// { space: 'world', points, counts, radius, color, roughness }. `points` holds
// xyz in metres, `counts` the points of each strand, `radius` metres per point,
// `color` linear RGB per strand. Dyed hair also has `colors`, linear RGB per point.
export function hairStrands(human, options) {
  const parts = shown(human).map(mesh => meshStrands(mesh, { ...options, human }));
  // The roots in the skin have one colour each.
  if (parts.some(part => part.colors)) for (const part of parts) part.colors ??= perPoint(part);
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
    ...parts.some(part => part.colors) && { colors: join('colors', Float32Array) },
  };
}
