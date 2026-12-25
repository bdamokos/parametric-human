import { Color, MathUtils, Vector3 } from 'three';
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

// Tension across a shirt bridges the centre of the chest and lets the
// fabric fall towards the waist. Fit a sloping envelope to this particular
// torso, then relax the panel without moving its seams or sleeves.
// `cling` from 0 to 1 is jersey that goes in below the bust instead.
export function drapeFront(figure, geometry, inset, tension, cling = 0) {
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
  const heights = panel.map(i => {
    const p = points[i];
    let h = -Infinity;
    for (const q of centre) {
      const dy = (p.y - q.y) / .068;
      const fall = MathUtils.lerp(.024, .11, cling) * (Math.sqrt(1 + dy * dy) - 1);
      h = Math.max(h, q.z - fall);
    }
    return MathUtils.lerp(p.z, Math.max(h - curve(p.x), p.z), tension * strength[i]);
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
      points[i].lerp(average.divideScalar(ring.length), .4 * strength[i]);
    }
  }
  // Relaxing must not pull the panel back into a pregnant belly.
  if (figure.pregnancy > 0) for (const i of panel) points[i].z = Math.max(points[i].z, position.getZ(i));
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
const tops = [], coats = [], dyes = new Map();
export function includePatterns(parts) {
  for (const [id, { slots, install }] of Object.entries(parts)) {
    names.set(install, id);
    if (install.dye) dyes.set(id, install.dye);
    if (slots.includes('outerwear')) coats.push(id);
    if (slots.includes('top')) tops.push(id);
  }
  return parts;
}
export const coversTop = recipe => has(recipe, ...coats);
export const hasTop = recipe => coversTop(recipe) || has(recipe, ...tops);

// What one sees of the top under an open coat.
export function coverBeneath(recipe, { slot }) {
  const id = slot === 'outerwear' && tops.find(id => selected(recipe, id) !== undefined), part = id && selected(recipe, id);
  const color = part?.options?.color ?? part?.color ?? dyes.get(id) ?? '#f1ece0', trim = part?.options?.trim ?? part?.trim;
  return { color, trim: new Color(trim ?? color).multiplyScalar(trim ? 1 : .86), shirt: id === 'oxford_shirt' };
}

export function ankleShare(recipe) {
  if (has(recipe, 'chelsea_boot')) return .72;
  if (has(recipe, 'hiking_boot')) return .75;
  if (has(recipe, 'high_top')) return .80;
  return .895;
}
