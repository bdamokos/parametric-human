// A face of its own for a sampled person, and how its two sides differ.
import { normalPoint } from './math.mjs';

const { abs } = Math;
const between = (x, a, b) => Math.min(Math.max((x - a) / (b - a), 0), 1);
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
  female: { nose_length: -.4, nose_width: -.1, nose_projection: -.3, lips: .4, jaw_width: -.3, chin_width: -.25, mouth_width: .45, eye_distance: .45, brow_height: .45, brow_ridge: -.6 },
  male: { nose_width: .1, jaw_width: -.8, chin_width: .25, chin_height: .4, cheekbones: .35, mouth_width: .5, brow_height: -.2, brow_ridge: .35 },
};
// One standard deviation in units of a trait, from the same survey where it
// measures the trait. Large ones level off towards the end of the range.
const SPREAD = { lips: .65, mouth_width: .5, jaw_width: .5, chin_height: .6, nose_width: .6, nose_length: .75, nose_projection: .75, eye_distance: .65, usual: .55 };
const levelled = x => x / (1 + x ** 4) ** .25;
// `face_narrow` by sex: mean at a body mass index of 25, change with every
// point of it, and spread. Cheeks and jaw widen with body mass as they do in
// ANSUR II and in the NIOSH survey.
const NARROW = { female: [.3, -.03, .25], male: [.25, -.045, .25] };

export function faceOf(sex, age, random, bmi = 25) {
  const normal = normalOf(random), old = between(age, 40, 85);
  const sum = Object.fromEntries(OWN.map(name => [name, 0])), known = { ...sum };
  for (const traits of Object.values(SHARED)) {
    const factor = normal();
    for (const [name, r] of Object.entries(traits)) [sum[name], known[name]] = [(sum[name] ?? 0) + r * factor, (known[name] ?? 0) + r * r];
  }
  const drift = { nose_length: .3, nose_tilt: -.3, lips: -.4, cheeks: -.2 };
  const face = {};
  const set = (name, value) => { face[name] = +levelled(value).toFixed(2); };
  for (const name in sum) {
    set(name, (SEX[sex][name] ?? 0) + (SPREAD[name] ?? SPREAD.usual) * (sum[name] + Math.sqrt(1 - known[name]) * normal()) + (drift[name] ?? 0) * old);
  }
  for (const name of UNEVEN) set(name, .4 * normal());
  const [mean, slope, spread] = NARROW[sex];
  return { morphs: { face_narrow: +Math.min(Math.max(mean + slope * (bmi - 25) + spread * normal(), 0), 1).toFixed(2), face_soft: +Math.min(Math.max(.03 * (bmi - 25), 0), .5).toFixed(2) }, face };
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
  female: { lid_crease: .3, brow_thickness: -.4, brow_arch: .3, nose_hump: -.15, forehead_slope: -.35, jaw_angle: -.3, ear_size: -.25, lip_bow: .1 },
  male: { lid_crease: .15, lid_hood: .15, brow_thickness: .35, brow_arch: -.35, nose_hump: .2, forehead_slope: .35, jaw_angle: .3, ear_size: .2, ear_angle: .1 },
};
const KIND_SPREAD = .62;
// Expressions a face has at rest, and how strong they get: the two ends of the
// mouth, of the brows, of the lids and of the lips.
const REST = [
  [['expr_smile_social_l', 'expr_smile_social_r'], ['expr_chin_frown'], .16],
  [['expr_brow_raise'], ['expr_brow_furrow'], .2],
  [['expr_upper_lid_raise'], ['expr_lid_tighten'], .26],
  [['expr_lip_pucker'], ['expr_lip_press'], .16],
];

export function kindOf(sex, age, random, { bmi = 25, tone = 2, coiled = false } = {}) {
  const normal = normalOf(random), names = [...KINDS, ...Object.values(KIND).flatMap(Object.keys)], old = between(age, 40, 85), heavy = (bmi - 25) / 10;
  const sum = Object.fromEntries(names.map(name => [name, 0])), known = { ...sum };
  for (const traits of Object.values(KIND)) {
    const factor = normal();
    for (const [name, r] of Object.entries(traits)) [sum[name], known[name]] = [sum[name] + r * factor, known[name] + r * r];
  }
  // A fold over the inner corner of the eye is common in some parts of the world
  // and rare in others, and so are a low root and wide wings of the nose. Any
  // colouring can come with any of them.
  const folded = random() < (coiled ? .12 : [.08, .3, .3, .2, .12][tone - 1]);
  const mean = { ...KIND_MEAN[sex], inner_fold: folded ? .9 : -.35, cheek_fold: .3 * heavy, ear_lobe: .5 * old, chin_fat: 1.1 * heavy + .25 * old - .15, jowls: .7 * heavy + .5 * old - .1 };
  if (folded) for (const [name, by] of [['lid_crease', -.5], ['lid_hood', .35], ['nose_root', -.45]]) mean[name] = (mean[name] ?? 0) + by;
  if (coiled) for (const [name, by] of [['nose_root', -.45], ['nose_wings', .5], ['nostrils', .3], ['nose_breadth', .3], ['mouth_projection', .45]]) mean[name] = (mean[name] ?? 0) + by;
  const face = {}, morphs = {};
  for (const name of [...new Set(names), 'chin_fat', 'jowls']) {
    const own = Math.sqrt(1 - (known[name] ?? 0)) * normal();
    face[name] = +levelled((mean[name] ?? 0) + (name === 'inner_fold' || name in { chin_fat: 1, jowls: 1 } ? .35 : KIND_SPREAD) * ((sum[name] ?? 0) + own)).toFixed(2);
  }
  for (const [up, down, most] of REST) {
    const x = normal(), w = +(most * Math.min(abs(x) / 1.6, 1)).toFixed(3);
    for (const name of x > 0 ? up : down) if (w) morphs[name] = w;
  }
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
