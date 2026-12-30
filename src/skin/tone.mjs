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

// Mean faces, a* and b* for steps of L* under D65, without the 2.8 % that the
// surface reflects. From 42 to 64 they follow the averages of forehead and cheek
// in Coetzee and Perrett 2014 (J Biomed Opt 19:025004) for African, Xiao et al.
// 2017 (Skin Res Technol 23:21) for European, Chinese, Kurdish and Thai and Jung
// et al. 2017 (Biomed Dermatol 1:2) for Korean faces. Lighter ones fade like the
// 100 forearms in NIST's reference spectra (Cooksey et al. 2017, J Res NIST
// 122:26). Darker ones keep a hue near 53 degrees and lose colour towards black,
// as Wang et al. 2015 (Color and Imaging Conference 23) found on African skin.
// The last step is no mean but the fairest single people: the lightest of NIST's
// forearms, and 2.6 standard deviations above the mean European cheek of Xiao.
const FACES = [[15, 8.5, 11], [22, 10.6, 13.7], [28, 12.1, 16.2], [34, 13, 19], [39, 13.7, 21.8], [45, 13, 23], [50, 12.8, 20.8], [55, 12.5, 18.5], [60, 12, 17.5], [64, 10.8, 16], [69, 9.3, 13.8], [72, 8.3, 12.7]];
const RGB = [[.4124, .3576, .1805], [.2126, .7152, .0722], [.0193, .1192, .9505]], XYZ = [[3.2406, -1.5372, -.4986], [-.9689, 1.8758, .0415], [.0557, -.204, 1.057]], WHITE = [.9505, 1, 1.089];

/** Linear sRGB to CIELAB under D65, and back. */
export function labOf(rgb) {
  const [x, y, z] = RGB.map((row, i) => dot(row, rgb) / WHITE[i]).map(t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export function rgbOf([l, a, b]) {
  const y = (l + 16) / 116, at = [y + a / 500, y, y - b / 200].map((t, i) => WHITE[i] * (t > .2069 ? t ** 3 : (t - 16 / 116) / 7.787));
  return XYZ.map(row => max(0, dot(row, at)));
}

// Squeezes all from `from` to `end` into `from` to `limit`, always rising, and
// leaves the other side of `from` as it is.
const squeeze = (x, from, end, limit) => {
  const d = (x - from) / (end - from), k = (end - from) / (limit - from);
  return d <= 0 ? x : from + (end - from) * d / (1 + (k - 1) * d);
};
// Leaves `x` as it is up to `from`. Beyond it comes ever closer to `limit`.
const ease = (x, from, limit) => (x - from) / (limit - from) <= 0 ? x : limit - (limit - from) * exp(-(x - from) / (limit - from));
/**
 * The nearest colour that living skin has. Swatches are often lighter, darker or
 * more orange than anybody, because a photograph was exposed or graded that way.
 */
export function living(rgb) {
  const lab = labOf(rgb), l = squeeze(squeeze(lab[0], 60, 100, 72), 18, 0, 15), k = max(1, FACES.findIndex(([step]) => step >= l)), [low, high] = [FACES[k - 1], FACES[k]], t = max(0, (l - low[0]) / (high[0] - low[0]));
  const [a, b] = [1, 2].map(i => {
    const mean = low[i] + t * (high[i] - low[i]);
    return mean + ease(ease(lab[i] - mean, 1, 3), -1, -3);
  });
  return a === lab[1] && b === lab[2] && l === lab[0] ? rgb : rgbOf([l, a, b]);
}

/** Factor on the skin colour for more or less of either pigment. */
export const shift = (melanin, blood, channel, filter = MELANIN) => exp(-melanin * filter[channel] - blood * BLOOD[channel]);

/**
 * How much of a change of the blood still shows through this much melanin. Light crosses
 * the pigment twice on its way to the vessels, while the pigment itself sends some back.
 */
export const bloodSeen = melanin => {
  const through = exp(-melanin);
  return through / (through + .2);
};

/** How well blood that leaves the skin shows under this much melanin. */
export const lossSeen = melanin => .42 + .58 * exp(-.5 * melanin);

/** How much of uneven blood shows on skin with this much melanin, against light skin. */
export const bloodClouds = melanin => min(1, bloodSeen(melanin) / bloodSeen(.7));

// A vein takes away red light, which reaches deep, and hardly any blue, so the
// skin over it turns towards blue and green (Kienle et al. 1996, Appl Opt
// 35:1151). Melanin above it hides the difference.
const VEIN = [.52, .2, .06];
/** What a full vein absorbs per channel on skin with this much melanin. */
export const veinTint = melanin => VEIN.map(x => x * exp(-.45 * melanin));

/**
 * The melanin, blood and vein that together absorb `want` per channel on somebody's skin.
 * Melanin lies above a bruise and hides part of it: least on fair skin, and
 * of the yellow stage most of all.
 */
export function asPigments(want, { melanin, filter = MELANIN }) {
  const tint = veinTint(melanin), m = filter, b = BLOOD, det = (x, y, z) => x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
  const seen = [.06, .1, .26].map((k, i) => want[i] * exp(-k * melanin)), whole = det(m, b, tint);
  let vein = det(m, b, seen) / whole;
  vein = max(-1.2, min(2, vein));
  // Two pigments carry what a vein cannot.
  const rest = seen.map((x, i) => x - vein * tint[i]), mm = m[0] ** 2 + m[1] ** 2 + m[2] ** 2, bb = b[0] ** 2 + b[1] ** 2 + b[2] ** 2, mb = m[0] * b[0] + m[1] * b[1] + m[2] * b[2], ym = m[0] * rest[0] + m[1] * rest[1] + m[2] * rest[2], yb = b[0] * rest[0] + b[1] * rest[1] + b[2] * rest[2], d = mm * bb - mb * mb;
  return { melanin: (ym * bb - yb * mb) / d, blood: (yb * mm - ym * mb) / d, vein };
}

// Mucosa has a colour of its own, with only a little of the skin's pigment. The
// texture tints the skin by TINT where the mouth is lined.
const MUCOSA = [.44, .13, .125], TINT = [.98, .43, .42];
/** Factor on the skin colour inside the mouth. */
export const lining = ({ rgb, melanin }, channel) => MUCOSA[channel] * exp(-.2 * melanin) / (max(rgb[channel], .002) * TINT[channel]);

/**
 * Melanin of palms and soles. They hold little on dark skin and as much as the back of the hand on light skin
 * (776 pairs of both in the reflectance spectra of Lu et al. 2025, Sci Data 12:487).
 */
export const palmar = melanin => .45 + .34 * melanin;
/** Melanin that shows through a nail. */
export const nailBed = melanin => min(melanin, .28 + .24 * melanin);

/**
 * What a cloud of uneven colour absorbs per channel. From place to place, faces differ in more than melanin: with it alone,
 * the darker places of dark skin turn into orange stains (forehead, cheek and chin in the spectra of Lu et al. 2025).
 */
export const cloudy = melanin => {
  const x = max(0, min(1, (melanin - .7) / .9));
  return [.5 + .38 * x * x * (3 - 2 * x), 1, 1.2];
};

/**
 * Millimetres that red, green and blue light travel in skin of this much melanin, as the radius of a random walk that makes
 * up for the colour by itself, like `RANDOM_WALK_SKIN` of Cycles. Pigment stops blue light first.
 */
export const lightReach = melanin => [[4, .76], [1.1, .67], [.85, 1.05]].map(([far, stops]) => far * exp(-stops * melanin));
