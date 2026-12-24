// A face of its own for a sampled person, and how its two sides differ.
import { normalPoint } from './math.mjs';

const { abs } = Math;
const limit = (x, size) => Math.min(Math.max(x, -size), size);
const normalOf = random => () => normalPoint(.003 + .994 * random());

// Mostly independent traits, tied together a little by a sturdy build of the
// skull, a long face, a large nose and a wide middle.
const SHARED = {
  sturdy: { jaw_width: .65, chin_width: .5, brow_ridge: .5, chin_projection: .35, cheekbones: .3 },
  long: { nose_length: .5, chin_height: .5, cheeks: -.35 },
  nose: { nose_projection: .55, nose_bridge: .5, nose_width: .4, nose_length: .3 },
  wide: { mouth_width: .5, nose_width: .4, eye_distance: .45, cheekbones: .4 },
};
const OWN = ['nose_tilt', 'lips', 'brow_height', 'eye_tilt'], UNEVEN = ['nose_side', 'chin_side', 'mouth_tilt', 'brow_tilt'];
// Where women and men lie on average, in units of a trait, on top of what the
// two bases have. Set so that sampled people have the face length, jaw, nose
// and mouth widths of the NIOSH survey.
const SEX = {
  female: { nose_length: -.4, nose_width: -.1, nose_projection: -.3, lips: -.05, jaw_width: -.25, chin_width: -.5, mouth_width: .45, eye_distance: .45, brow_height: .5, brow_ridge: -.75 },
  male: { nose_width: .1, lips: -.55, jaw_width: -.7, chin_width: .25, cheekbones: .35, mouth_width: .75, brow_height: .05, brow_ridge: .5 },
};
// One standard deviation in units of a trait, from the same survey where it
// measures the trait. Large ones level off towards the end of the range.
const SPREAD = { lips: .8, brow_height: .7, mouth_width: .5, jaw_width: .5, chin_height: .6, nose_width: .6, nose_length: .75, nose_projection: .75, nose_tilt: .7, eye_distance: .65, eye_tilt: .85, usual: .55 };
const levelled = x => x / (1 + x ** 4) ** .25;
// `face_narrow` by sex: mean at a body mass index of 25, change with every
// point of it, and spread. Cheeks and jaw widen with body mass as they do in
// ANSUR II and in the NIOSH survey.
const NARROW = { female: [.25, -.055, .25], male: [.45, -.06, .25] };

// How the averages move with the region a family comes from, in units of a trait. The
// widths and the depth of the nose, the lips, the mouth and the width of cheekbones and jaw
// follow measurements of the same dimensions in Kenya and South Africa (Virdi 2019,
// Wilson 2023), among Chinese workers (Du 2008) and among African American, Hispanic and
// Asian workers in the USA (Zhuang 2010), all against white North Americans. India follows
// Husein 2010, West Asia the taller nose in Farkas 2005. The kind of nose and eye is our
// estimate. The spread stays as wide as everybody's, so the regions overlap.
const eastAsia = { nose_root: -.85, nose_bridge: -.55, nose_projection: -.6, nose_width: .5, nose_length: -.25, nose_hump: -.35, eye_depth: -.75, eye_distance: .35, eye_opening: -.3, eye_tilt: .25, lid_crease: -.65, lid_hood: .25, brow_ridge: -.55, cheekbones: .65, jaw_width: .35, mouth_projection: .3, lips: .1 };
const REGION = {
  eastAsia,
  southEastAsia: { ...eastAsia, nose_root: -.75, nose_width: .75, nose_wings: .3, nose_tip: .15, eye_depth: -.5, eye_distance: .25, eye_opening: -.1, eye_tilt: .15, lid_crease: -.35, lid_hood: .15, jaw_width: .25, mouth_projection: .45, lips: .5 },
  centralAsia: Object.fromEntries(Object.entries(eastAsia).map(([name, by]) => [name, .6 * by])),
  southAsia: { nose_width: .55, nose_wings: .3, nose_tip: .15, nose_projection: -.1, eye_width: .3, eye_depth: .2, lid_hood: .15, lips: .45, brow_thickness: .25, jaw_width: -.1 },
  westAsiaNorthAfrica: { nose_length: .4, nose_hump: .45, nose_projection: .25, nose_root: .3, nose_tilt: -.2, eye_width: .15, lid_hood: .15, lips: .15, brow_thickness: .35 },
  latinAmerica: { nose_width: .45, nose_wings: .15, nose_projection: -.2, nose_root: -.2, eye_depth: -.2, lid_crease: -.15, cheekbones: .45, jaw_width: .3, mouth_projection: .15, mouth_width: .15, lips: .35 },
  oceania: { nose_width: 1, nose_wings: .5, nose_tip: .3, nose_projection: -.2, nose_root: -.2, brow_ridge: .35, cheekbones: .3, jaw_width: .4, mouth_projection: .45, lips: .75 },
  africa: { nose_width: 1.1, nose_wings: .55, nose_tip: .4, nose_breadth: .4, nose_bridge: -.45, nose_projection: -.65, nose_root: -.3, nose_length: -.35, nose_hump: -.2, eye_width: .5, eye_distance: .25, brow_ridge: -.15, mouth_projection: .9, mouth_width: .3, lips: 1.25, lip_balance: .1, chin_projection: -.25 },
};
// A fold over the inner corner of the eye often goes with a plain lid and a shorter opening (Le 2002).
const FOLDED = { inner_fold: 1.35, lid_crease: -.45, lid_hood: .2, eye_width: -.3, eye_tilt: .15 };
function meansOf(own, { origin, folded }, weight) {
  const mean = { ...own };
  for (const part of [REGION[origin], folded && FOLDED, weight]) for (const [name, by] of Object.entries(part || {})) mean[name] = (mean[name] ?? 0) + by;
  return mean;
}

export function faceOf(sex, random, bmi = 25, look = {}) {
  // Weight fills the cheeks and widens the jaw. Heavy people hardly ever have hollow cheeks.
  const normal = normalOf(random), heavy = (bmi - 25) / 10, mean = meansOf(SEX[sex], look, { cheeks: heavy, jaw_width: .3 * heavy });
  const spread = { ...SPREAD, cheeks: SPREAD.usual * (1 - .5 * Math.min(Math.max(heavy, 0), 1)) };
  const sum = Object.fromEntries(OWN.map(name => [name, 0])), known = { ...sum };
  for (const traits of Object.values(SHARED)) {
    const factor = normal();
    for (const [name, r] of Object.entries(traits)) [sum[name], known[name]] = [(sum[name] ?? 0) + r * factor, (known[name] ?? 0) + r * r];
  }
  const face = {};
  const set = (name, value) => { face[name] = +levelled(value).toFixed(2); };
  for (const name in sum) {
    set(name, (mean[name] ?? 0) + (spread[name] ?? spread.usual) * (sum[name] + Math.sqrt(1 - known[name]) * normal()));
  }
  for (const name of UNEVEN) set(name, .4 * normal());
  const [narrow, slope, range] = NARROW[sex];
  return { morphs: { face_narrow: +Math.min(Math.max(narrow + slope * (bmi - 25) + range * normal(), 0), 1).toFixed(2), face_soft: +Math.min(Math.max(.03 * (bmi - 25), 0), .5).toFixed(2) }, face };
}

// The kind of each feature varies as much as its size. Again a little of it goes
// together: deep-set eyes with a hooded lid, a high root with a hump, a round
// tip with round wings.
const KIND = {
  hooded: { lid_hood: .6, lid_crease: -.4, eye_opening: -.45, eye_depth: .35 },
  open: { eye_opening: .35, eye_width: .4 },
  ridge: { nose_root: .6, nose_hump: .5, nose_breadth: -.25, nose_tip: -.2 },
  fleshy: { nose_tip: .55, nose_wings: .5, nostrils: .35, nose_breadth: .35, ear_lobe: .3 },
  mouth: { mouth_projection: .5, lip_bow: .35, lip_seam: .3 },
  brows: { brow_thickness: .5, brow_gap: -.45 },
  skull: { forehead_width: .5, jaw_angle: .3, ear_size: .3 },
};
const KINDS = ['inner_fold', 'brow_arch', 'lip_balance', 'mouth_corners', 'ear_angle', 'forehead_slope', 'cheek_fold'];
// The wings of both bases end in a square corner, level with the column between the nostrils,
// and the brows of the male base fall towards their outer ends, which looks worried.
const NOSTRILS = { nose_base: .5, nose_column: .3, nostrils: .25 };
const KIND_MEAN = {
  female: { eye_opening: .45, lid_crease: .3, brow_thickness: -.55, brow_arch: .4, mouth_corners: .15, nose_hump: -.15, forehead_slope: -.4, jaw_angle: -.7, ear_size: -.25, lip_bow: .1, brow_slant: .1, ...NOSTRILS },
  male: { eye_opening: .25, lid_crease: .15, lid_hood: .15, brow_thickness: .4, mouth_corners: .15, nose_hump: .2, forehead_slope: .4, jaw_angle: .4, ear_size: .2, ear_angle: .1, brow_slant: .55, ...NOSTRILS },
};
const KIND_SPREAD = { brow_arch: .8, mouth_corners: .7, lip_seam: .9, lip_balance: .8, eye_opening: .6, eye_depth: .75, eye_width: .75, lid_hood: .85, lid_crease: .9, inner_fold: .35, nose_tip: .75, nose_wings: .75, nostrils: .75, chin_fat: .35, jowls: .35, usual: .62 };
// Expressions a face has at rest: the two ends of a pair, how strong each of
// them gets, and the mean between them. A face at rest looks calm, not cross, so a
// hint of a smile, raised brows and open eyes are more frequent than their opposites.
// Inner brows that rise further than this look worried.
const REST = [
  [['expr_smile_social_l', 'expr_smile_social_r'], .24, [], 0, .5],
  [['expr_brow_raise'], .22, ['expr_brow_furrow'], .1, .4],
  [['expr_inner_brow_raise'], .14, [], 0, 0],
  [['expr_upper_lid_raise'], .2, ['expr_lid_tighten'], .2, .15],
  [['expr_lip_pucker'], .08, ['expr_lip_press'], .16, 0],
];

export function kindOf(sex, random, bmi = 25, look = {}) {
  const normal = normalOf(random), names = [...KINDS, ...Object.values(KIND).flatMap(Object.keys)], heavy = (bmi - 25) / 10;
  const sum = Object.fromEntries(names.map(name => [name, 0])), known = { ...sum };
  for (const traits of Object.values(KIND)) {
    const factor = normal();
    for (const [name, r] of Object.entries(traits)) [sum[name], known[name]] = [sum[name] + r * factor, known[name] + r * r];
  }
  const mean = meansOf(KIND_MEAN[sex], look, { inner_fold: -.35, cheek_fold: .3 * heavy, chin_fat: 1.1 * heavy - .15, jowls: .7 * heavy - .1 });
  const face = {}, morphs = {};
  for (const name of [...new Set(names), 'chin_fat', 'jowls']) {
    const own = Math.sqrt(1 - (known[name] ?? 0)) * normal();
    face[name] = +levelled((mean[name] ?? 0) + (KIND_SPREAD[name] ?? KIND_SPREAD.usual) * ((sum[name] ?? 0) + own)).toFixed(2);
  }
  for (const [up, high, down, low, middle] of REST) {
    const x = middle + normal(), w = +((x > 0 ? high : low) * Math.min(abs(x) / 1.8, 1)).toFixed(3);
    for (const name of x > 0 ? up : down) if (w) morphs[name] = w;
  }
  for (const [name, spread] of [['brow_slant', .5], ['nose_base', .65], ['nose_column', .65]]) face[name] = +levelled(mean[name] + spread * normal()).toFixed(2);
  return { face, morphs };
}

// Faces grow more uneven with age, and men's a little more than women's
// (Verhoeven 2024, 600 people). The left shoulder is higher more often than
// the right one in women, and by 1 to 1.5 cm in one person out of three
// (Drzal-Grabiec 2017, 100 students). The rest is our estimate.
const SHOULDERS = { female: [4.5, 11], male: [-1.3, 13] };
export function asymmetryOf(sex, age, random) {
  const normal = normalOf(random), [mean, spread] = SHOULDERS[sex], part = (value, size = 1) => +limit(value, size).toFixed(2);
  const seed = Math.floor(random() * 1048576), face = (.82 + .0065 * (age - 20)) * (sex === 'male' ? 1.07 : .93) * Math.exp(.25 * normal());
  return { seed, face: +Math.min(face, 2).toFixed(2), shoulders: part((mean + spread * normal()) / 25, .9),
    head: part(.4 * normal()), smile: part(.4 * normal()), stance: part(.4 * normal()) };
}
