// The hair of a figure as individual strands, for offline renderers and
// exporters. Cards and strands come from one description of the hairs in a
// lock (fibres.mjs): the atlas is a picture of them, and here each one is laid
// over the final shape of its card. Whatever moved or combed the cards moved
// the strands with them, and both have the same outline, tone and clumps.
import { Color, MathUtils, Vector3 } from 'three';
import { generator } from '../strands.mjs';
import { bundle, structures } from './fibres.mjs';

const { abs, ceil, floor, max, min, sqrt } = Math, { clamp, smoothstep } = MathUtils;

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

// The matted hairs of a loc: short lengths of the same bundles, wound along
// and round its sleeve, some of them working loose.
function sleeve({ start, across, rows }, points, random, hairs, density, add, thick) {
  const at = (r, j, target) => target.fromArray(points, 3 * (start + r * across + j)), n = across - 1;
  const centres = Array.from({ length: rows }, (_, r) => {
    const sum = new Vector3(), p = new Vector3();
    for (let j = 0; j < n; j++) sum.add(at(r, j, p));
    return sum.divideScalar(n);
  });
  const runs = [0], p = new Vector3(), q = new Vector3(), c = new Vector3();
  for (let r = 1; r < rows; r++) runs.push(runs[r - 1] + centres[r].distanceTo(centres[r - 1]));
  const length = runs[rows - 1], count = hairs.length * length / .012 * density;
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
    const strand = hairs[k % hairs.length], long = .02 + .03 * random(), from = random() * (length + .5 * long) - .5 * long, turn = random();
    const wind = (.35 + .4 * random()) * long / .03, loose = random() < .08 ? .35 : .1, depth = .9 + .12 * random();
    const row = start + min(rows - 1, max(2, floor(from / length * rows))) * across;
    add(strand, 14, thick, row, (f, target) => {
      const [x, z] = strand.at(strand.start + f * (strand.end - strand.start));
      return place(clamp(from + f * long, 0, length), turn + wind * f + .22 * x, depth + loose * z * Math.sin(Math.PI * f), target);
    });
  }
}

// Every hair of the strand cards of one mesh. `spacing` is the most a strand
// may run straight, in metres, and `density` the share of the hairs to keep,
// which grow thicker to cover as much.
export function meshStrands(mesh, { spacing = .007, density = 1, seed = 1 } = {}) {
  const { hair } = mesh.material.userData, { uv, color } = mesh.geometry.attributes, points = world(mesh);
  const random = generator(seed), base = mesh.material.color, tint = new Color(), widen = 1 / sqrt(density);
  const out = { points: [], counts: [], radius: [], color: [] };
  const { coil } = structures[hair.kind], turned = coil ? 10 : 0;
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
    out.color.push(tint.r * strand.tone * strand.warm, tint.g * strand.tone, tint.b * strand.tone / strand.warm);
  }
  for (const card of cardsOf(mesh.geometry)) {
    if (card.across > 3) {
      sleeve(card, points, random, bundle(hair.kind, 0), density, (strand, ...rest) => add(strand, ...rest), clamp(.00004 * widen, thinnest, thickest));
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
      if (r) length += centre.distanceTo(mid[r - 1]);
      if (r > 1) bend += axis.subVectors(centre, mid[r - 1]).angleTo(normal.subVectors(mid[r - 1], mid[r - 2]));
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
      if (mesh.isSkinnedMesh) mesh.applyBoneTransform(i, facing.add(a.fromBufferAttribute(mesh.geometry.attributes.position, i))).sub(mesh.getVertexPosition(i, a));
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
      const thick = widen * clamp(.62 * strand.radius * wide, thinnest, thickest);
      const row = start + min(rows - 1, floor((strand.start + .5 * span) * rows)) * across;
      add(strand, steps, thick, row, (f, p) => {
        const t = strand.start + span * f, [x, z] = strand.at(t);
        along(half, t, b);
        const reach = b.length();
        along(mid, t, p).addScaledVector(b, x).add(along(left, t, axis).multiplyScalar(x * x)).addScaledVector(along(outward, t, normal).normalize(), z * reach);
      });
    }
  }
  return {
    space: 'world', points: Float32Array.from(out.points), counts: Uint32Array.from(out.counts),
    radius: Float32Array.from(out.radius), color: Float32Array.from(out.color), roughness: hair.width,
  };
}

// Whether a mesh carries strand cards of hair, on the scalp or the face.
export const hasStrands = mesh => !!(mesh.material?.userData.hair?.kind && mesh.geometry.attributes.uv);

// All the hair of a figure in its present pose, cloth and motion included:
// { space: 'world', points, counts, radius, color, roughness }. `points` holds
// xyz in metres, `counts` the points of each strand, `radius` metres per point,
// `color` linear RGB per strand.
export function hairStrands(human, options) {
  human.root.updateMatrixWorld(true);
  const parts = human.lod[0].filter(hasStrands).map(mesh => meshStrands(mesh, options));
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
