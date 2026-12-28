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
  female: { nose_length: -.4, nose_width: -.1, nose_projection: -.3, lips: -.05, jaw_width: -.25, chin_width: -.5, mouth_width: .45, eye_distance: .45, brow_height: .5, brow_ridge: -.35 },
  male: { nose_width: .1, lips: -.55, jaw_width: -.7, chin_width: .25, cheekbones: .35, mouth_width: .75, brow_height: .05, brow_ridge: .5 },
};
// One standard deviation in units of a trait, from the same survey where it
// measures the trait. Large ones level off towards the end of the range.
const SPREAD = { lips: .8, brow_height: .7, mouth_width: .5, jaw_width: .5, chin_height: .6, nose_width: .6, nose_length: .75, nose_projection: .75, eye_distance: .65, eye_tilt: .7, usual: .55 };
const levelled = x => x / (1 + abs(x) ** 2.6) ** (1 / 2.6);
// `face_narrow` by sex: mean at a body mass index of 25, change with every
// point of it, and spread. Cheeks and jaw widen with body mass as they do in
// ANSUR II and in the NIOSH survey.
const NARROW = { female: [.25, -.055, .25], male: [.45, -.06, .25] };

// How the averages move with the look of a person. Tightly curled dark hair takes
// about half of what direct measurements found between Kenyans or African Americans
// and white North Americans (Virdi 2019): a nose 8 to 9 mm wider and 3 to 4 mm
// shorter, lips 4 to 6 mm higher each, eyes 3 mm longer. In East and South East Asia
// the root and bridge of the nose are lower and its wings wider than in white North
// Americans, the cheekbones wider, and the eyes lie further apart and less deep
// (Jayaratne 2014, Farkas 2005, Le 2002). That holds for the people as a
// whole, so `broad` goes to more of them than have the fold itself. The spread stays
// as wide as everybody's.
const LOOK = {
  broad: { nose_root: -.75, nose_bridge: -.55, nose_projection: -.5, nose_width: .5, nose_hump: -.4, eye_depth: -.65, eye_distance: .4, eye_opening: -.1, eye_tilt: .2, lid_hood: .1, brow_ridge: -.6, cheekbones: .5, mouth_projection: .3 },
  folded: { eye_tilt: .15 },
  coiled: { nose_width: .8, nose_length: -.5, nose_root: -.3, nose_wings: .3, lips: .55, lip_balance: -.15, mouth_projection: .15, eye_width: .4 },
};
// The upper lids: the share without a crease, and where the crease of the others lies on
// average, with one standard deviation. Among 97 Chinese and 103 Malay adults, 19% of the
// Chinese women, 41% of the Chinese men and none of the Malays had no crease, and the lid
// showed 3.3 mm below it in the Chinese and 4.0 mm in the Malays (Lu 2017). How the
// Chinese share divides over those with a fold and those without is our estimate.
const LIDS = {
  folded: { single: { female: .23, male: .47 }, crease: { female: -.2, male: -.2 }, spread: .22 },
  broad: { single: { female: .1, male: .28 }, crease: { female: -.1, male: -.15 }, spread: .25 },
  usual: { single: { female: .01, male: .01 }, crease: { female: .3, male: .15 }, spread: .4 },
};
function meansOf(own, look, weight) {
  const mean = { ...own };
  for (const part of [...Object.keys(LOOK).map(name => look[name] && LOOK[name]), weight]) for (const [name, by] of Object.entries(part || {})) mean[name] = (mean[name] ?? 0) + by;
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
const KIND_MEAN = {
  female: { eye_opening: .05, lid_hood: -.1, brow_thickness: -.55, brow_arch: .35, lip_balance: -.15, mouth_corners: .2, nose_hump: -.15, forehead_slope: -.15, jaw_angle: -.35, ear_size: -.25, lip_bow: .1 },
  male: { eye_opening: 0, brow_thickness: .4, lip_balance: -.15, mouth_corners: .2, nose_hump: .2, forehead_slope: .4, jaw_angle: .4, ear_size: .2, ear_angle: .1 },
};
const KIND_SPREAD = { brow_arch: .65, mouth_corners: .55, lip_seam: .6, lip_balance: .55, eye_opening: .45, eye_depth: .75, lid_hood: .5, inner_fold: .35, chin_fat: .35, jowls: .35, usual: .62 };
// How far brows rise outwards on average, and how much of that the base already has.
const SLANT = { female: [.1, 0], male: [.55, .5] };
// Expressions a face has at rest: calm and attentive, never staring, startled, puckered or scowling.
const SMILE = { female: .08, male: .065 };
const restOf = sex => [
  [['expr_smile_social_l', 'expr_smile_social_r'], SMILE[sex], [], 0, .18],
  [['expr_brow_raise'], .07, ['expr_brow_furrow'], .025, .3],
  [[], 0, ['expr_lid_tighten'], .14, -.2],
  [['expr_lip_pucker'], .02, ['expr_lip_press'], .09, -.2],
];

// `lids` draws what is special to the lids: whether they have a crease, and how far a fold reaches.
export function kindOf(sex, random, bmi = 25, look = {}, lids = random) {
  const normal = normalOf(random), names = [...KINDS, ...Object.values(KIND).flatMap(Object.keys)], heavy = (bmi - 25) / 10;
  const sum = Object.fromEntries(names.map(name => [name, 0])), known = { ...sum };
  for (const traits of Object.values(KIND)) {
    const factor = normal();
    for (const [name, r] of Object.entries(traits)) [sum[name], known[name]] = [sum[name] + r * factor, known[name] + r * r];
  }
  const crease = LIDS[look.folded ? 'folded' : look.broad ? 'broad' : 'usual'];
  const mean = meansOf(KIND_MEAN[sex], look, { inner_fold: -.35, lid_crease: crease.crease[sex], cheek_fold: .3 * heavy, chin_fat: 1.1 * heavy - .15, jowls: .7 * heavy - .1 });
  const face = {}, morphs = {};
  for (const name of [...new Set(names), 'chin_fat', 'jowls']) {
    const own = Math.sqrt(1 - (known[name] ?? 0)) * normal();
    face[name] = +levelled((mean[name] ?? 0) + (name === 'lid_crease' ? crease.spread : KIND_SPREAD[name] ?? KIND_SPREAD.usual) * ((sum[name] ?? 0) + own)).toFixed(2);
  }
  // A crease that is there keeps off the lashes. Folds go from a trace to full ones.
  const [single, plain, reach, more] = Array.from({ length: 4 }, lids);
  face.lid_crease = single < crease.single[sex] ? +(-.8 - .2 * plain).toFixed(2) : Math.max(face.lid_crease, -.6);
  if (face.lid_crease < -.6) face.lid_hood = Math.min(face.lid_hood, .35);
  face.inner_fold = look.folded ? +(.1 + .45 * (reach + more)).toFixed(2) : Math.min(face.inner_fold, 0);
  if (face.eye_opening > .35) face.eye_opening = .35;
  if (face.lip_balance > .25) face.lip_balance = .25;
  for (const [up, high, down, low, middle] of restOf(sex)) {
    const x = middle + normal(), w = +((x > 0 ? high : low) * Math.min(abs(x) / 1.8, 1)).toFixed(3);
    for (const name of x > 0 ? up : down) if (w) morphs[name] = w;
  }
  face.brow_slant = +Math.max(levelled(SLANT[sex][0] + .4 * normal()) - SLANT[sex][1], -1).toFixed(2);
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
