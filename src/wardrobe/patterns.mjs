import { MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';

// Recipes retain the caller's names and options. Only the installers
// that actually cut these patterns can cover another garment or change
// its fit. A custom registry may reuse an ID or rename a built-in piece.
const names = new WeakMap(), selections = new WeakMap();
export function selectPatterns(recipe, registry) {
  const selection = new Map();
  for (const part of recipe.wardrobe ?? []) {
    const id = names.get(registry?.get(part.id ?? part).install);
    if (id) selection.set(id, part);
  }
  selections.set(recipe, selection);
}
export const selected = (recipe, id) => selections.get(recipe)?.get(id);
export const has = (recipe, ...ids) => ids.some(id => selected(recipe, id) !== undefined);
export const waist = figure => worldPoint(figure.bones.spine_01).y + .012;

// So far the skin runs on under a neckline, in metres, `z` in front of the neck.
// One can look into the opening from the side, and must not see where the skin
// ends. At the back the cloth lies close.
export const underNeck = z => MathUtils.lerp(.02, .045, MathUtils.smoothstep(z, -.02, .01));

// Cloth cut on a breast that hangs over the skin below is folded in there as well.
// Spread it up and down until it hangs in one layer. Returns how far each point
// takes part, from 0 to 1, or nothing if the cloth has no fold.
function unfold(points, index, strength) {
  const part = new Float32Array(points.length), rings = new Map(), flat = [], over = [];
  let found = false;
  for (let f = 0; f < index.length; f += 3) {
    const ids = [index[f], index[f + 1], index[f + 2]];
    if (ids.some(i => strength[i] < .02)) continue;
    flat.push(ids);
    const [a, b, c] = ids.map(i => points[i]);
    const [px, py, pz, qx, qy, qz] = [b.x - a.x, b.y - a.y, b.z - a.z, c.x - a.x, c.y - a.y, c.z - a.z], down = px * qz - pz * qx;
    if (px * qy - py * qx > 0) continue;
    over.push(ids);
    // It faces down rather than to a side.
    if (down < Math.abs(py * qz - pz * qy) || ids.some(i => strength[i] < .15)) continue;
    for (const i of ids) part[i] = 1;
    found = true;
  }
  if (!found) return null;
  // Along with whatever else is turned over next to it.
  for (let ring = 0; ring < 4; ring++) for (const ids of over.filter(ids => ids.some(i => part[i]))) for (const i of ids) part[i] = 1;
  for (const ids of flat) ids.forEach((i, j) => {
    if (!rings.has(i)) rings.set(i, new Set());
    rings.get(i).add(ids[(j + 1) % 3]).add(ids[(j + 2) % 3]);
  });
  // The cloth around the fold gives way too, less and less.
  for (let ring = 0; ring < 7; ring++) for (const [i, near] of [...rings]) for (const j of near) part[i] = Math.max(part[i], part[j] - .13);
  for (let pass = 0; pass < 160; pass++) for (const [i, near] of rings) {
    if (!part[i]) continue;
    let y = 0;
    for (const j of near) y += points[j].y;
    points[i].y += .7 * Math.min(1, 2 * part[i]) * MathUtils.smoothstep(strength[i], .02, .4) * (y / near.size - points[i].y);
  }
  for (const i of rings.keys()) part[i] *= MathUtils.smoothstep(strength[i], .02, .4);
  return part;
}

// Tension across a shirt bridges the centre of the chest and lets the
// fabric fall towards the waist. Fit a sloping envelope to this particular
// torso, then relax the panel without moving its seams or sleeves.
export function drapeFront(figure, geometry, inset, tension) {
  const { position } = geometry.attributes, index = geometry.index.array;
  const width = worldPoint(figure.bones.upperarm_l).x, { smoothstep } = MathUtils;
  const points = inset.map((_, i) => new Vector3().fromBufferAttribute(position, i));
  const strength = points.map(({ x, z }, i) => smoothstep(inset[i], .012, .075) * smoothstep(z, .024, .093)
    * (1 - smoothstep(Math.abs(x) / width, .69, 1.07)));
  const panel = points.flatMap((_, i) => strength[i] ? [i] : []);
  // A shallow convex section across the front, falling away faster
  // towards the sleeves. Round the transition over the chest.
  const curve = x => 1.25 * x ** 2 + 44 * x ** 4;
  const centre = panel.filter(j => Math.abs(points[j].x) <= .71 * width)
    .map(j => ({ y: points[j].y, z: points[j].z + curve(points[j].x) }));
  const envelope = p => {
    let h = -Infinity;
    for (const q of centre) {
      const dy = (p.y - q.y) / .068;
      const fall = .024 * (Math.sqrt(1 + dy * dy) - 1);
      h = Math.max(h, q.z - fall);
    }
    return h - curve(p.x);
  };
  const folded = unfold(points, index, strength);
  const heights = panel.map(i => {
    const p = points[i], h = envelope(p);
    return MathUtils.lerp(p.z, folded?.[i] ? h : Math.max(h, p.z), Math.max(tension * strength[i], folded?.[i] ?? 0));
  });
  const neighbours = new Map(panel.map(i => [i, []]));
  panel.forEach((i, k) => { points[i].z = heights[k]; });
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
    neighbours.get(index[k + j])?.push(points[index[k + (j + 1) % 3]]);
  }
  const average = new Vector3();
  for (let pass = 0; pass < 12; pass++) {
    for (const [i, ring] of neighbours) {
      average.setScalar(0);
      for (const p of ring) average.add(p);
      points[i].lerp(average.divideScalar(ring.length), .4 * Math.max(strength[i], Math.min(1, 2 * (folded?.[i] ?? 0))));
    }
  }
  for (const i of panel) position.setXYZ(i, ...points[i].toArray());
  geometry.computeVertexNormals();
}

// Distinguish the arms from the torso by joint influence, regardless of bind angles.
export function armTest(figure, { geometry: { attributes: { skinIndex, skinWeight } } }) {
  const arm = figure.skeleton.bones.map(bone => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(bone.name));
  return i => [0, 1, 2, 3].reduce((sum, j) => sum + (arm[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) > .5;
}

// Skin of the head. A full chin can hang below the neckline of a short neck,
// and no garment covers it.
export function headTest(figure, { geometry: { attributes: { skinIndex, skinWeight } } }) {
  const head = figure.skeleton.bones.map(bone => /^(head|jaw)$/.test(bone.name));
  return i => [0, 1, 2, 3].reduce((sum, j) => sum + (head[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) > .6;
}

// Metres left to the end of a sleeve or leg that reaches a share of the limb.
export function limbLength({ bones }, from, to, share) {
  const limbs = ['l', 'r'].map(s => {
    const start = worldPoint(bones[from + s]), along = worldPoint(bones[to + s]).sub(start), length = along.length();
    return { start, along: along.normalize(), length };
  });
  const p = new Vector3();
  return point => {
    const { start, along, length } = limbs[point.x > 0 ? 0 : 1];
    return share * length - p.subVectors(point, start).dot(along);
  };
}

// The wrists that carry a watch, which a sleeve leaves free.
export const watchedWrists = ({ accessories }) => new Set((accessories ?? []).filter(a => /watch$|^fitness_band$/.test(a.id ?? a)).map(a => a.socket ?? 'wrist_l'));

// Metres from the middle of the limb.
export function limbRadius({ bones }, from, to) {
  const limbs = ['l', 'r'].map(s => {
    const start = worldPoint(bones[from + s]);
    return { start, along: worldPoint(bones[to + s]).sub(start).normalize() };
  });
  const p = new Vector3();
  return point => {
    const { start, along } = limbs[point.x > 0 ? 0 : 1];
    return p.subVectors(point, start).cross(along).length();
  };
}

// A belt seam or covered sleeve depends on what else is in the outfit,
// including pieces installed later. Classify just the built-in patterns.
const tops = [], coats = [];
export function includePatterns(parts) {
  for (const [id, { slots, install }] of Object.entries(parts)) {
    names.set(install, id);
    if (slots.includes('outerwear')) coats.push(id);
    if (slots.includes('top')) tops.push(id);
  }
  return parts;
}
export const coversTop = recipe => has(recipe, ...coats);
export const hasTop = recipe => coversTop(recipe) || has(recipe, ...tops);

export function ankleShare(recipe) {
  if (has(recipe, 'chelsea_boot')) return .72;
  if (has(recipe, 'hiking_boot')) return .75;
  if (has(recipe, 'high_top')) return .80;
  return .895;
}
