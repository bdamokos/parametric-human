// How much of the body rests on each foot, read from a pose. In body weights:
// 0 hangs free, .5 is one foot of someone who stands on both and 1 is one leg.
import { MathUtils, Vector3 } from 'three';

const { clamp } = MathUtils, max = Math.max;
// What a seat leaves for the feet.
const SEATED = .3;

/** Who stands leans on each foot as far as the body is over it. `contact` says from 0 to 1 how far each foot, `l` and `r`, is on the ground. */
export function loadsOf(skeleton, contact, seated) {
  const at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3()), body = at('pelvis').lerp(at('spine_03'), .5), l = at('foot_l'), r = at('foot_r'), way = l.clone().sub(r).setY(0);
  const over = clamp(body.sub(r).dot(way) / max(1e-6, way.lengthSq()), .03, .97), own = { l: contact.l * over, r: contact.r * (1 - over) }, sum = own.l + own.r, most = max(contact.l, contact.r) * (seated ? SEATED : 1);
  return { l: most * own.l / (sum || 1), r: most * own.r / (sum || 1) };
}
