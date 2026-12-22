// Face, hair, colouring and clothes for a sampled person. No survey stands behind
// these: they are plausible choices, made anew for every id and seed.
import { drawLook, lookOf } from './looks.mjs';
import { createRandom, normalPoint } from './math.mjs';

const pick = (list, random) => list[Math.floor(random() * list.length)];
// One entry of [[share, value], ...] by its share.
const weigh = (list, random) => {
  let left = random() * list.reduce((sum, [share]) => sum + share, 0);
  for (const [share, value] of list) if ((left -= share) < 0) return value;
  return list.at(-1)[1];
};
const between = (x, a, b) => Math.min(Math.max((x - a) / (b - a), 0), 1);

// Skin from light to dark, with the hair and eyes that go with it. `fair` ones
// come with the lighter hair of the look.
const COLOURING = [
  { skin: ['#e8b99c', '#e3b08f', '#e6b597', '#dfae90'], hair: ['#3f2d20', '#2e2119', '#1f1815'], eyes: ['#6b5138', '#4c3826', '#5f6a55'] },
  { skin: ['#d9a27d', '#cf9670', '#d4a17c', '#d6a488'], hair: ['#2e2119', '#1f1815', '#3a291e'], eyes: ['#5a4330', '#4c3826', '#3a2a1e'] },
  { skin: ['#c08a62', '#b27c55', '#b8835e', '#a9754f'], hair: ['#241a15', '#1c1613', '#2b1f18'], eyes: ['#4c3826', '#3a2a1e'] },
  { skin: ['#96643f', '#855536', '#8d5f42', '#7a4e33'], hair: ['#1b1512', '#231a15'], eyes: ['#35261b', '#2c2019'] },
  { skin: ['#66412b', '#543423', '#5d3b29', '#4a2e20'], hair: ['#171210', '#1b1512'], eyes: ['#2c2019', '#261b15'] },
];
const FAIR = { hair: ['#b98d55', '#c39a63', '#8a5f3a', '#6d4a2f', '#5d4027', '#a35a32'], eyes: ['#5d7f95', '#6b8a9c', '#6d8272', '#5c6b4a', '#6b5138'] };
const STYLES = {
  female: {
    young: ['bob', 'french_bob', 'wavy_bob', 'lob', 'shag', 'shoulder_layers', 'curtain_bangs', 'long_waves', 'long_layers', 'ponytail', 'low_ponytail', 'bun', 'pixie', 'half_up'],
    old: ['bob', 'french_bob', 'wavy_bob', 'pixie', 'short', 'lob', 'chignon', 'low_ponytail', 'shag', 'side_part'],
    coiled: ['afro', 'short_curls', 'twist_out', 'curly_bob', 'locs', 'bun'],
  },
  male: {
    young: ['short', 'textured_crop', 'side_part', 'fade', 'buzz'], old: ['short', 'side_part', 'buzz', 'textured_crop'],
    coiled: ['buzz', 'fade', 'short_curls', 'afro'],
  },
};
const DARK = ['#2b3442', '#33363b', '#3f3a37', '#26303a', '#4a4f57'], EARTH = ['#6d5a45', '#7b6a55', '#59503f', '#4d5748', '#8b7a62'];
const LIGHT = ['#efe9dd', '#dfe5ea', '#d8cfc0', '#c9d3d8'], BRIGHT = ['#8c3b3b', '#3d6275', '#77915f', '#a8743f', '#7a5a78', '#c0a05a', '#4d6f64'];
const any = (...lists) => random => pick(lists.flat(), random);
const item = (id, color) => random => ({ id, color: color(random) });

// What people wear on the way to work or the shops: [share, pieces].
const OUTFITS = {
  female: [
    [3, [item('rib_turtleneck', any(BRIGHT, LIGHT)), item('jeans', any(['#2f4661', '#3c5672', '#23303f'])), item('chelsea_boot', any(DARK))]],
    [3, [item('cardigan', any(BRIGHT, EARTH)), item('chinos', any(DARK, EARTH)), item('penny_loafer', any(DARK, EARTH))]],
    [3, [item('oxford_shirt', any(LIGHT)), item('blazer', any(DARK)), item('pleated_trousers', any(DARK)), item('penny_loafer', any(DARK))]],
    [2, [item('breton', any(LIGHT)), item('wide_leg_trousers', any(DARK, EARTH)), item('court_sneaker', any(LIGHT))]],
    [2, [item('cable_sweater', any(LIGHT, BRIGHT)), item('a_line_skirt', any(DARK, EARTH)), item('chelsea_boot', any(DARK))]],
    [2, [item('pintuck_blouse', any(LIGHT, BRIGHT)), item('chinos', any(DARK)), item('derby', any(DARK, EARTH))]],
    [2, [item('peacoat', any(DARK, EARTH)), item('chinos', any(DARK)), item('chelsea_boot', any(DARK))]],
  ],
  male: [
    [3, [item('oxford_shirt', any(LIGHT)), item('blazer', any(DARK)), item('chinos', any(DARK, EARTH)), item('derby', any(DARK, EARTH))]],
    [3, [item('cable_sweater', any(BRIGHT, EARTH)), item('jeans', any(['#2f4661', '#3c5672', '#23303f'])), item('chelsea_boot', any(DARK, EARTH))]],
    [2, [item('pique_polo', any(BRIGHT, LIGHT)), item('chinos', any(EARTH, DARK)), item('court_sneaker', any(LIGHT))]],
    [2, [item('oxford_shirt', any(LIGHT)), item('pleated_trousers', any(DARK)), item('penny_loafer', any(DARK, EARTH))]],
    [2, [item('bomber_jacket', any(DARK, EARTH)), item('jeans', any(['#2f4661', '#23303f'])), item('court_sneaker', any(LIGHT, DARK))]],
    [2, [item('field_jacket', any(EARTH)), item('chinos', any(DARK, EARTH)), item('derby', any(EARTH))]],
    [2, [item('peacoat', any(DARK)), item('chinos', any(DARK, EARTH)), item('chelsea_boot', any(DARK))]],
  ],
};

// A face of its own: mostly independent traits, tied together a little by a sturdy
// build of the skull, a long face and a large nose. Both sides of the face differ slightly. One stands for two deviations.
const SHARED = {
  sturdy: { jaw_width: .65, chin_width: .5, brow_ridge: .5, chin_projection: .35, cheekbones: .3 },
  long: { nose_length: .55, chin_height: .55, cheeks: -.35 },
  nose: { nose_projection: .55, nose_bridge: .5, nose_width: .4, nose_length: .3 },
  wide: { mouth_width: .5, nose_width: .4, eye_distance: .45, cheekbones: .4 },
};
const OWN = ['nose_tilt', 'lips', 'brow_height', 'eye_tilt'], UNEVEN = ['nose_side', 'chin_side', 'mouth_tilt', 'brow_tilt'];
function faceOf(random) {
  const normal = () => normalPoint(.003 + .994 * random());
  const sum = Object.fromEntries(OWN.map(name => [name, 0])), known = { ...sum };
  for (const traits of Object.values(SHARED)) {
    const factor = normal();
    for (const [name, r] of Object.entries(traits)) [sum[name], known[name]] = [(sum[name] ?? 0) + r * factor, (known[name] ?? 0) + r * r];
  }
  const face = {};
  const set = (name, value) => { face[name] = +Math.min(Math.max(value, -1), 1).toFixed(2); };
  for (const name in sum) set(name, .5 * (sum[name] + Math.sqrt(1 - known[name]) * normal()));
  for (const name of UNEVEN) set(name, .22 * normal());
  return face;
}

// How somebody ages next to others of the same years. Skin that lost its
// firmness early also tends to be lined and thin. Hair goes its own way.
function ageingOf(random) {
  const normal = () => normalPoint(.003 + .994 * random()), skin = normal(), one = (r, sd = .38) => +Math.min(Math.max(sd * (r * skin + Math.sqrt(1 - r * r) * normal()), -1), 1).toFixed(2);
  return { volume: one(.5), sag: one(.6), lines: one(.7), sun: one(.4), grey: one(0), thinning: one(0, .5), stoop: one(.2), hands: one(.5) };
}

// Recipe fields for fitPerson and assembleHuman, from the look the person was
// drawn with. `outfits` is a list like OUTFITS for each sex.
export function appearanceOf({ id = 0, sex, age, look }, { seed = 1, outfits = OUTFITS } = {}) {
  let hash = 2166136261 ^ seed;
  for (const c of String(id)) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  const random = createRandom(hash), features = createRandom(~hash), years = createRandom(hash ^ 0x5bd1e995);
  const { tone, fair, coiled } = look ?? drawLook(lookOf('europe'), random(), random(), random());
  const colours = { ...COLOURING[tone - 1], ...fair && FAIR };
  const styles = STYLES[sex][coiled ? 'coiled' : age < 55 ? 'young' : 'old'];
  // Some men shave what is left.
  const shaved = sex === 'male' && random() < .14 * between(age, 35, 60);
  const hair = { id: pick(styles, random), color: pick(colours.hair, random) };
  const wardrobe = weigh(outfits[sex], random).map(make => typeof make === 'function' ? make(random) : make);
  const accessories = [];
  if (random() < .25 + .5 * between(age, 40, 70)) accessories.push(pick(['round_wire', 'rectangle_acetate', 'browline', 'rimless'], random));
  if (random() < .45) accessories.push({ id: pick(['dress_watch', 'smart_watch', 'digital_watch'], random), socket: 'wrist_l' });
  if (random() < .5) accessories.push(weigh([[sex === 'male' || age < 40 ? 3 : 1, 'backpack'], [2, 'messenger_bag'], [sex === 'female' ? 3 : 0, 'crossbody_bag']], random));
  if (age > 60 && random() < .25 * between(age, 60, 85)) accessories.push('hearing_aid');
  return { morphs: { face_narrow: +(.7 * random()).toFixed(2) }, face: faceOf(features), ageing: ageingOf(years), skinHex: pick(colours.skin, random), irisHex: pick(colours.eyes, random), ...!shaved && { hair }, wardrobe, accessories };
}
