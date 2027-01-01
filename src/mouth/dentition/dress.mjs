// Full, wet gums on one figure: the finer sheet, its new margin, how it meets the
// light and how it reddens the enamel beside it.
import { Color, Matrix4 } from 'three';
import { samePlace } from '../../geometry.mjs';
import { evenRow, fitted, ownColour, ownMesh, write } from '../fitted.mjs';
import { readCrowns } from './crowns.mjs';
import { fitGums, normalsOf, smooth, zoneAt } from './gums.mjs';
import { refineGums } from './refine.mjs';
import { nearGums } from './shade.mjs';

const dressed = new WeakSet();

/** How dark the skin of a figure is, from 0 to 1. */
export function darknessOf({ skinHex }) {
  const skin = skinHex ? new Color(skinHex) : null;
  return skin ? 1 - smooth(.03, .22, .2126 * skin.r + .7152 * skin.g + .0722 * skin.b) : 0;
}

/**
 * Lay the gums round `crowns` that `matrices` have moved. The teeth must have
 * their own colours already. `back` takes functions that undo it, last first.
 */
export function dressGums(figure, meta, { teeth, gums, crowns, matrices, gone = new Set(), years = 0 }, back) {
  const names = meta.targets.identity, recession = 2 * years ** 1.5, head = figure.skeleton.bones.indexOf(figure.bones.head);
  dressed.add(gums);
  back(() => dressed.delete(gums));
  ownMesh(gums, back);
  refineGums(gums.geometry);
  const before = fitted(gums, names), points = before.slice(), { geometry } = gums, { uv, normal, skinIndex } = geometry.attributes, same = samePlace(before);
  const { ridge, front } = fitGums(points, uv, crowns, matrices, i => skinIndex.getX(i) === head, { gone, recession, years, tilt: meta.mouth?.tilt ?? 0 });
  write(gums, points, before);
  evenRow.set(gums, before);
  back(() => evenRow.delete(gums));
  // Near the margin the surface is new. Elsewhere the normals of the base turn by as much as it has.
  const [was, is] = [before, points].map(list => normalsOf(list, geometry.index, same));
  for (let i = 0; i < normal.count; i++) {
    const zone = zoneAt(uv, i), own = Math.max(ridge[i], smooth(.3, .4, zone) * (1 - smooth(.6, .7, zone)));
    const n = [0, 1, 2].map(k => (normal.getComponent(i, k) - was[3 * i + k]) * (1 - own) + is[3 * i + k]), length = Math.hypot(...n) || 1;
    // Where the margin rolls under it would face away from the eye, and draw a dark line on the enamel.
    const out = [0, 1, 2].map(k => front[3 * i + k]), facing = n.reduce((sum, value, k) => sum + value * out[k], 0) / length, lift = zone > .42 && zone < .5 ? Math.max(0, .6 - facing) : 0;
    const turned = n.map((value, k) => value / length + lift * out[k]), size = Math.hypot(...turned) || 1;
    normal.setXYZ(i, ...turned.map(value => value / size));
  }
  // The dark of the pocket behind the margin would draw a line round it, and goes with a lost tooth.
  const color = ownColour(gums);
  for (let i = 0; i < color.count; i++) if (Math.abs(zoneAt(uv, i) - .5) < .1) for (let k = 0; k < 3; k++) color.setComponent(i, k, Math.max(color.getComponent(i, k), .9 * ridge[i], zoneAt(uv, i) < .5 ? 1 : 0));
  // Gums hold the pigment of the skin around them, though less of it.
  const pigment = .75 * darknessOf(figure);
  if (pigment) for (let i = 0; i < color.count; i++) [.62, .70, .72].forEach((share, k) => color.setComponent(i, k, color.getComponent(i, k) * (1 - pigment * share)));
  // The gum shines through the edge of the enamel and throws its red on it.
  const margin = Array.from({ length: uv.count }, (_, i) => i).filter(i => Math.abs(zoneAt(uv, i) - .455) < .012), near = nearGums(crowns, fitted(teeth, names), points, margin), enamel = teeth.geometry.attributes.color;
  for (let i = 0; i < near.length; i++) if (near[i]) [.12, .34, .32].forEach((share, k) => enamel.setComponent(i, k, enamel.getComponent(i, k) * (1 - share * near[i])));
  // The fine relief is made for the wide sheet, and would crease the narrow points.
  const { normalScale } = gums.material, relief = normalScale.clone();
  normalScale.multiplyScalar(.35);
  back(() => normalScale.copy(relief));
}

/** The same gums round an even row, for whatever is worn on teeth. Gums that are dressed already stay as they are. */
export function dressEvenGums(figure, meta, back) {
  const [teeth, gums] = ['Human_teeth', 'Human_gums'].map(name => figure.lod[0].find(mesh => mesh.material.name === name));
  if (!teeth || !gums || dressed.has(gums)) return;
  ownMesh(teeth, back);
  ownColour(teeth);
  const crowns = readCrowns(teeth, fitted(teeth, meta.targets.identity));
  dressGums(figure, meta, { teeth, gums, crowns, matrices: new Map(crowns.map(crown => [crown, new Matrix4()])) }, back);
}
