// The colour of teeth by the tabs of the VITA classical shade guide.
import { Color } from 'three';

// Typical CIELAB of the tabs. Published measurements differ by several units between
// guides and instruments, so only the steps from one shade to the next matter here.
export const SHADES = Object.freeze({
  A1: [79.57, -1.61, 13.05], A2: [76.04, -.08, 16.73], A3: [75.36, 1.36, 19.61], 'A3.5': [72.31, 1.48, 21.81], A4: [68.56, 1.58, 21.00],
  B1: [78.90, -1.76, 12.33], B2: [76.66, -1.62, 16.62], B3: [74.13, .47, 22.34], B4: [71.81, .50, 22.15],
  C1: [74.29, -1.26, 12.56], C2: [70.95, -.22, 16.72], C3: [68.83, -.01, 16.68], C4: [64.78, 1.59, 18.66],
  D2: [75.33, -.54, 13.47], D3: [72.55, .62, 16.14], D4: [71.86, -1.03, 17.77],
});
// The shade that the teeth of the bases have. The light of a scene and the wet
// surface are set for it, so other shades are a change from here.
const REFERENCE = 'A1';

// CIELAB under D65 to linear sRGB.
export function linear([l, a, b]) {
  const back = t => t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29), y = (l + 16) / 116;
  const [X, Y, Z] = [.95047 * back(y + a / 500), back(y), 1.08883 * back(y - b / 200)];
  return [3.2404542 * X - 1.5371385 * Y - .4985314 * Z, -.9692660 * X + 1.8760108 * Y + .0415560 * Z, .0556434 * X - .2040259 * Y + 1.0572252 * Z];
}

const reference = linear(SHADES[REFERENCE]);
const bell = next => next() + next() - 1;

/** Share of the years that wear and stain teeth: 0 up to 25, 1 at 80. */
export const yearsOf = age => Math.min(1.2, Math.max(0, (age - 25) / 55));

/**
 * The colour of one tooth as a factor on that of the base, by the share of its
 * height from the edge to the gum. The factor is linear sRGB.
 */
export function toneOf({ shade, warmth, age, years }, crown, next) {
  const [l, a, b] = SHADES[shade ?? REFERENCE], canine = { canine: 1, premolar1: .5, premolar2: .4 }[crown.kind] ?? (crown.kind.startsWith('molar') ? .35 : 0);
  // A named shade already is that of the person's age. Otherwise dentine
  // thickens and stains, and shines through thinner enamel.
  const old = shade === null && age !== null ? years : 0, own = [1.1 * bell(next), .3 * bell(next), 1.3 * bell(next)];
  const base = [l - 7.5 * old - 1.6 * canine + own[0], a + 1.8 * old + .45 * canine + 1.1 * warmth + own[1], b + 6.5 * old + 2 * canine + 4.5 * warmth + own[2]];
  const depth = Math.max(.5, base[2] / 16), color = new Color();
  return share => {
    const t = Math.min(1, Math.max(0, (share - .4) / .6)), neck = t * t * (3 - 2 * t) * depth;
    const tone = linear([base[0] - 2.6 * neck, base[1] + .8 * neck, base[2] + 3 * neck]);
    return color.setRGB(...tone.map((value, i) => Math.max(0, value) / reference[i]));
  };
}
