// The colour of cuffs, collars, piping and other parts that a design sets off
// from its cloth.
import { Color } from 'three';

const brightness = ({ r, g, b }) => .2126 * r + .7152 * g + .0722 * b;

// A design names a colour for its trim that suits its own cloth. On cloth of
// another colour the trim is a tone of that colour, darker or lighter as in the
// design but closer to it. Pale cloth has no room for a lighter tone. `thread`
// marks a trim that is the colour of a thread and stays.
export function trimColor(main, options, { color, trim, tone = .84, thread }) {
  if (options.trim != null) return new Color(options.trim);
  if (trim == null) return main.clone().multiplyScalar(tone);
  const own = new Color(trim);
  if (options.color == null || thread) return own;
  const share = brightness(own) / Math.max(.004, brightness(new Color(color)));
  if (share > 1 && brightness(main) < .4) return main.clone().lerp(new Color('white'), Math.min(.3, .1 * share));
  return main.clone().multiplyScalar(share > 1 ? .6 : Math.max(.4, Math.sqrt(share)));
}

// A further colour that the design adds, such as the gold of a stripe.
export const accentColor = ({ main, spec, options: { color } }, gold) => trimColor(main, { color }, { color: spec.color, trim: gold });
