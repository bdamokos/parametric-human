import { Float32BufferAttribute, MathUtils } from 'three';
import { bindGarment, cutting, fittedPositions } from '../garment.mjs';
import { armTest, coversTop, has, waist } from './patterns.mjs';

const { smoothstep } = MathUtils;
// How far it goes up and down from the waistband, and how far in it lies, in
// metres. Above it the lining turned in at the waist of a coat closes the view.
const height = .068, below = .04, sunk = .012, deeper = .062;

// A coat comes away from the belly over a low seat, and from the front one looks
// in under it, past the waistband. There the front of the trousers or the skirt
// goes on up behind the coat. The zipped jacket ends at the waistband itself.
// Over a pregnant belly the coat hangs open or lies on it.
// The piece lies below the skin, which is hidden there, so that no coat touches it.
// From the waistband up it lies deeper, behind the strip of lining that is
// sewn in there and swings out with a leg.
// Between the raised thighs of a sitter one sees more of it. The function that comes back
// makes it as wide as the belly by a share from 0 to 1.
export function* highFront(figure, recipe, body, level, material, dye, own) {
  if (!coversTop(recipe) || has(recipe, 'jacket') || figure.pregnancy > 0 || !figure.atLeast('cloth', 'woven')) return;
  const belt = waist(figure), arm = armTest(figure, body), points = fittedPositions(body), out = new Map();
  // A body put together from parts has surfaces inside as well. Take the outer one.
  const place = (x, y, z) => [32 * Math.round(y / .03) + Math.round(4 * Math.atan2(x, z)), Math.hypot(x, z)];
  for (let i = 0; i < points.length; i += 3) if (!arm(i / 3)) {
    const [key, reach] = place(points[i], points[i + 1], points[i + 2]);
    if (reach > (out.get(key) ?? 0)) out.set(key, reach);
  }
  const within = p => { const [key, reach] = place(p.x, p.y, p.z); return reach < .75 * out.get(key); };
  const { geometry } = yield* cutting(body, (p, i) => arm(i) || within(p) ? -1
    : Math.min(belt + height * smoothstep(p.z, .02, .07) - p.y, p.y - belt + below), { thickness: .002 });
  const { position, normal } = geometry.attributes, uv = [], color = [], wide = [];
  for (let i = 0; i < position.count; i++) {
    const p = [position.getX(i), position.getY(i), position.getZ(i)], n = [normal.getX(i), normal.getY(i), normal.getZ(i)];
    const inward = Math.min(.7, deeper / Math.hypot(p[0], p[2])) * smoothstep(p[1], belt - .04, belt - .015);
    const [x, y, z] = p.map((v, k) => v - sunk * n[k] - (k === 1 ? 0 : inward * v));
    position.setXYZ(i, x, y, z);
    wide.push(inward * p[0] + .8 * sunk * n[0]);
    uv.push((x + .68 * z) / .064, (y - .37 * z) / .064);
    color.push(dye.r, dye.g, dye.b);
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  bindGarment(figure, own(geometry), material, { lod: level }).userData.behind = true;
  const narrow = position.array.slice();
  let spread = 0;
  return by => {
    if (by === spread) return;
    wide.forEach((x, i) => position.setX(i, narrow[3 * i] + by * x));
    spread = by;
    position.needsUpdate = true;
  };
}
