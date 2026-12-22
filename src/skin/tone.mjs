// Skin gets its colour from two pigments. Melanin sits in the outer skin like a
// filter that light crosses twice, blood lies below it. In logarithms both add
// up, so a colour can be taken apart into how much of each it needs (Tsumura et
// al. 2003, ACM TOG 22:770), and every change is a multiplication that weighs
// on fair and dark skin the way it does in life.
//
// Absorption per channel, for primaries around 610, 550 and 465 nm, relative to
// green: melanin falls with the 3.3rd power of the wavelength (Jacques 2013,
// Phys Med Biol 58:R37), oxygenated blood hardly absorbs red.

export const MELANIN = [.71, 1, 1.74], BLOOD = [.1, 1, .74];
const PALE = [.9, .78, .7]; // skin without either pigment

const { exp, log, max, min } = Math;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Melanin and blood of a linear skin colour. `filter` is what melanin absorbs on
 * this skin: whatever the two pigments leave unexplained goes with the melanin,
 * so skin without it, as on the palms, comes out in a natural colour.
 */
export function pigments(rgb) {
  const y = rgb.map((c, i) => log(PALE[i]) - log(max(c, .002)));
  const mm = dot(MELANIN, MELANIN), bb = dot(BLOOD, BLOOD), mb = dot(MELANIN, BLOOD), ym = dot(y, MELANIN), yb = dot(y, BLOOD), det = mm * bb - mb * mb;
  let blood = (yb * mm - ym * mb) / det, melanin = (ym * bb - yb * mb) / det;
  // Red beyond what blood can give comes from the kind of melanin.
  if (blood < .05 || blood > .4) {
    blood = blood < .05 ? .05 : .4;
    melanin = (ym - blood * mb) / mm;
  }
  if (melanin < .02) [melanin, blood] = [.02, max(.05, (yb - .02 * mb) / bb)];
  return { rgb, melanin, blood, filter: MELANIN.map((_, i) => max(.3, (y[i] - blood * BLOOD[i]) / melanin)) };
}

/** Factor on the skin colour for more or less of either pigment. */
export const shift = (melanin, blood, channel, filter = MELANIN) => exp(-melanin * filter[channel] - blood * BLOOD[channel]);

// Mucosa has a colour of its own, with only a little of the skin's pigment. The
// texture tints the skin by TINT where the mouth is lined.
const MUCOSA = [.44, .13, .125], TINT = [.98, .43, .42];
/** Factor on the skin colour inside the mouth. */
export const lining = ({ rgb, melanin }, channel) => MUCOSA[channel] * exp(-.2 * melanin) / (max(rgb[channel], .002) * TINT[channel]);

/** Melanin left on palms and soles, which hold little on any skin. */
export const palmar = melanin => min(melanin, .28 + .24 * melanin);
