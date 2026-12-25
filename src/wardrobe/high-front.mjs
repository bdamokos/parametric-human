import { Float32BufferAttribute, MathUtils } from 'three';
import { bindGarment, cutting } from '../garment.mjs';
import { armTest, coversTop, has, waist } from './patterns.mjs';

const { smoothstep } = MathUtils;
// How far it goes up, and how close to the body it lies, in metres.
const height = .1, thickness = .002;

// A coat comes away from the belly over a low seat, and from the front one looks
// in under it, past the waistband. There the front of the trousers or the skirt
// goes on up behind the coat. The zipped jacket ends at the waistband itself.
export function* highFront(figure, recipe, body, level, material, dye, own) {
  if (!coversTop(recipe) || has(recipe, 'jacket') || !figure.atLeast('cloth', 'woven')) return;
  const belt = waist(figure), arm = armTest(figure, body);
  const { geometry } = yield* cutting(body, (p, i) => arm(i) ? -1
    : Math.min(belt + height * smoothstep(p.z, .02, .07) - p.y, p.y - belt + .004), { thickness });
  const { position } = geometry.attributes, uv = [], color = [];
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    uv.push((x + .68 * z) / .064, (y - .37 * z) / .064);
    color.push(dye.r, dye.g, dye.b);
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  bindGarment(figure, own(geometry), material, { lod: level });
}
