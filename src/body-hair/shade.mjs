// What hair does to the colour of the skin where no single hair is drawn: a tint
// from further off, and the shade of cut hairs that still stand in the skin.
import { BufferAttribute, Color, Vector3 } from 'three';
import { bodyChart } from './chart.mjs';
import { restingSkin } from './scatter.mjs';

const { exp, max, min } = Math;

/**
 * Tint the vertices of a skin mesh. `cover(spot)` is the share of the skin that hair
 * of the colour `tint` hides, seen from a distance. Returns the function that takes it back.
 */
export function shade(mesh, skeleton, tint, cover, exclude) {
  const { geometry, material } = mesh, { position, color, skinIndex, skinWeight } = geometry.attributes;
  if (!color) return () => {};
  const { points, normals } = restingSkin(mesh), spot = bodyChart(skeleton, points, normals, geometry.attributes), p = new Vector3(), n = new Vector3(), size = skinIndex.itemSize;
  const own = new Float32Array(3 * position.count), bones = Array(size), amounts = Array(size), skin = material.color;
  // On light skin a hair is darker, on dark skin hardly.
  const ratio = ['r', 'g', 'b'].map(c => min(1.6, tint[c] / max(.02, skin[c])));
  let any = false;
  for (let i = 0; i < position.count; i++) {
    for (let j = 0; j < size; j++) {
      bones[j] = skinIndex.getComponent(i, j);
      amounts[j] = skinWeight.getComponent(i, j);
    }
    const at = spot(p.fromArray(points, 3 * i), n.fromArray(normals, 3 * i), bones, amounts);
    at.base.fromBufferAttribute(position, i);
    const share = exclude?.(i) ? 0 : 1 - exp(-cover(at));
    if (share > .002) any = true;
    for (let c = 0; c < 3; c++) own[3 * i + c] = color.getComponent(i, c) * (1 - share + share * ratio[c]);
  }
  if (!any) return () => {};
  geometry.setAttribute('color', new BufferAttribute(own, 3));
  return () => geometry.setAttribute('color', color);
}

/** The colour of hair under a little skin: darker and less red than the hair itself. */
export const beneath = color => new Color(.8 * color.r, .95 * color.g, 1.1 * color.b);

/** How much of the skin hair hides from further off. */
export const hidden = ({ density, length, width }) => .018 * density * width * length;
/** How dark the roots of cut or dense hair make the skin from below. */
export const below = ({ density, width }) => .008 * density * width;
