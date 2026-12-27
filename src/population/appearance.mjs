// Face, hair, colouring and clothes for a sampled person. Surveys give the shares
// of beards, glasses and bags. The rest are plausible choices, made anew for
// every id and seed.
import { chestOf, surgeryOf, underlayerOf } from './chests.mjs';
import { asymmetryOf, faceOf, kindOf } from './faces.mjs';
import { speakingOf } from './speaking.mjs';
import { bodyFormOf, celluliteOf, toenailsOf } from './form.mjs';
import { drawLook, lookOf } from './looks.mjs';
import { marksOf } from './marks.mjs';
import { piercingsOf } from './piercings.mjs';
import { tattoosOf } from './tattoos.mjs';
import { nailsOf } from './nails.mjs';
import { checkPresentation, usualFor } from './presentation.mjs';
import { ageAmounts, hormoneOf } from '../ageing/amounts.mjs';
import { navelOf } from './navels.mjs';
import { bodyHairOf } from '../body-hair/people.mjs';
import { createRandom, mixSeed, normalPoint } from './math.mjs';

const pick = (list, random) => list[Math.floor(random() * list.length)];
// One entry of [[share, value], ...] by its share.
const weigh = (list, random) => {
  let left = random() * list.reduce((sum, [share]) => sum + share, 0);
  for (const [share, value] of list) if ((left -= share) < 0) return value;
  return list.at(-1)[1];
};
const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
const between = (x, a, b) => Math.min(Math.max((x - a) / (b - a), 0), 1);

// Skin from light to dark, with the hair and eyes that go with it. `fair` ones
// come with the lighter hair of the look.
const COLOURING = [
  { skin: ['#e8b99c', '#e3b08f', '#e6b597', '#dfae90'], hair: ['#3f2d20', '#2e2119', '#1f1815'], eyes: ['#6b5138', '#4c3826', '#5f6a55'] },
  { skin: ['#d9a27d', '#cf9670', '#d4a17c', '#d6a488'], hair: ['#2e2119', '#1f1815', '#3a291e'], eyes: ['#5a4330', '#4c3826', '#3a2a1e'] },
  { skin: ['#c08a62', '#b27c55', '#b8835e', '#a9754f'], hair: ['#241a15', '#1c1613', '#2b1f18'], eyes: ['#4c3826', '#3a2a1e'] },
  { skin: ['#96643f', '#855536', '#8d5f42', '#7a4e33'], hair: ['#1b1512', '#231a15'], eyes: ['#3a2518', '#2f1e13'] },
  { skin: ['#66412b', '#543423', '#5d3b29', '#4a2e20'], hair: ['#171210', '#1b1512'], eyes: ['#2f1e13', '#26180f'] },
];
const FAIR = { hair: ['#b98d55', '#c39a63', '#8a5f3a', '#6d4a2f', '#5d4027', '#a35a32'], eyes: ['#5d7f95', '#6b8a9c', '#6d8272', '#5c6b4a', '#6b5138'] };
const STYLES = {
  female: {
    young: ['bob', 'french_bob', 'wavy_bob', 'lob', 'shag', 'shoulder_layers', 'curtain_bangs', 'long_waves', 'long_layers', 'ponytail', 'low_ponytail', 'bun', 'pixie', 'half_up'],
    old: ['bob', 'french_bob', 'wavy_bob', 'pixie', 'short', 'lob', 'chignon', 'low_ponytail', 'shag', 'side_part'],
    coiled: ['afro', 'short_curls', 'twist_out', 'curly_bob', 'locs', 'bun'],
  },
  male: {
    young: ['short', 'textured_crop', 'side_part', 'fade', 'buzz', 'short', 'textured_crop', 'short_curls', 'side_part', 'shag', 'long_layers'], old: ['short', 'side_part', 'buzz', 'textured_crop'],
    coiled: ['buzz', 'fade', 'short_curls', 'afro'],
  },
};
const DARK = ['#2b3442', '#33363b', '#3f3a37', '#26303a', '#4a4f57'], EARTH = ['#6d5a45', '#7b6a55', '#59503f', '#4d5748', '#8b7a62'];
const LIGHT = ['#efe9dd', '#dfe5ea', '#d8cfc0', '#c9d3d8'], BRIGHT = ['#8c3b3b', '#3d6275', '#77915f', '#a8743f', '#7a5a78', '#c0a05a', '#4d6f64'];
const any = (...lists) => random => pick(lists.flat(), random);
const item = (id, color) => random => ({ id, color: color(random) });

const JEANS = ['#2f4661', '#3c5672', '#23303f'];

// What people wear on the way to work or the shops: [share, pieces]. No look
// has a large share, so that a small group can do without repeats.
const OUTFITS = {
  female: [
    [1, [item('rib_turtleneck', any(BRIGHT, LIGHT)), item('jeans', any(JEANS)), item('chelsea_boot', any(DARK))]],
    [1, [item('rib_turtleneck', any(DARK, EARTH)), item('a_line_skirt', any(DARK, EARTH)), item('chelsea_boot', any(DARK))]],
    [1, [item('cardigan', any(BRIGHT, EARTH)), item('chinos', any(DARK, EARTH)), item('penny_loafer', any(DARK, EARTH))]],
    [1, [item('oxford_shirt', any(LIGHT)), item('blazer', any(DARK)), item('pleated_trousers', any(DARK)), item('penny_loafer', any(DARK))]],
    [1, [item('oxford_shirt', any(LIGHT)), item('jeans', any(JEANS)), item('court_sneaker', any(LIGHT))]],
    [1, [item('breton', any(LIGHT)), item('wide_leg_trousers', any(DARK, EARTH)), item('court_sneaker', any(LIGHT))]],
    [1, [item('cable_sweater', any(LIGHT, BRIGHT)), item('jeans', any(JEANS)), item('chelsea_boot', any(DARK, EARTH))]],
    [1, [item('pintuck_blouse', any(LIGHT, BRIGHT)), item('chinos', any(DARK)), item('derby', any(DARK, EARTH))]],
    [1, [item('pintuck_blouse', any(LIGHT, BRIGHT)), item('pencil_skirt', any(DARK)), item('block_heel', any(DARK))]],
    [1, [item('contrast_v_neck', any(BRIGHT, DARK)), item('jeans', any(JEANS)), item('court_sneaker', any(LIGHT))]],
    [1, [item('long_sleeve', any(BRIGHT, LIGHT, DARK)), item('wide_leg_trousers', any(DARK, EARTH)), item('penny_loafer', any(DARK, EARTH))]],
    [1, [item('hoodie', any(DARK, BRIGHT)), item('jeans', any(JEANS)), item('runner', any(LIGHT, DARK))]],
    [1, [item('shirt_dress', any(BRIGHT, EARTH, DARK)), item('chelsea_boot', any(DARK, EARTH))]],
    [1, [item('wrap_dress', any(BRIGHT, DARK)), item('block_heel', any(DARK, EARTH))]],
    [1, [item('peacoat', any(DARK, EARTH)), item('chinos', any(DARK)), item('chelsea_boot', any(DARK))]],
    [1, [item('denim_jacket', any(JEANS)), item('chinos', any(DARK, EARTH)), item('court_sneaker', any(LIGHT))]],
    [1, [item('puffer_jacket', any(DARK, BRIGHT)), item('jeans', any(JEANS)), item('runner', any(LIGHT, DARK))]],
    [1, [item('field_jacket', any(EARTH)), item('jeans', any(JEANS)), item('hiking_boot', any(EARTH))]],
  ],
  male: [
    [1, [item('oxford_shirt', any(LIGHT)), item('blazer', any(DARK)), item('chinos', any(DARK, EARTH)), item('derby', any(DARK, EARTH))]],
    [1, [item('oxford_shirt', any(LIGHT)), item('pleated_trousers', any(DARK)), item('penny_loafer', any(DARK, EARTH))]],
    [1, [item('oxford_shirt', any(LIGHT)), item('jeans', any(JEANS)), item('chelsea_boot', any(DARK, EARTH))]],
    [1, [item('cable_sweater', any(BRIGHT, EARTH)), item('jeans', any(JEANS)), item('chelsea_boot', any(DARK, EARTH))]],
    [1, [item('rib_turtleneck', any(DARK, EARTH)), item('pleated_trousers', any(DARK)), item('derby', any(DARK, EARTH))]],
    [1, [item('cardigan', any(DARK, EARTH, BRIGHT)), item('chinos', any(DARK, EARTH)), item('penny_loafer', any(DARK, EARTH))]],
    [1, [item('pique_polo', any(BRIGHT, LIGHT)), item('chinos', any(EARTH, DARK)), item('court_sneaker', any(LIGHT))]],
    [1, [item('contrast_v_neck', any(BRIGHT, DARK)), item('jeans', any(JEANS)), item('court_sneaker', any(LIGHT))]],
    [1, [item('henley', any(LIGHT, EARTH, DARK)), item('jeans', any(JEANS)), item('hiking_boot', any(EARTH))]],
    [1, [item('long_sleeve', any(BRIGHT, LIGHT, DARK)), item('chinos', any(DARK, EARTH)), item('court_sneaker', any(LIGHT, DARK))]],
    [1, [item('hoodie', any(DARK, BRIGHT)), item('jeans', any(JEANS)), item('runner', any(LIGHT, DARK))]],
    [1, [item('varsity_sweatshirt', any(BRIGHT, DARK)), item('chinos', any(DARK, EARTH)), item('high_top', any(LIGHT, DARK))]],
    [1, [item('camp_shirt', any(BRIGHT, LIGHT)), item('chinos', any(DARK, EARTH)), item('penny_loafer', any(DARK, EARTH))]],
    [1, [item('bomber_jacket', any(DARK, EARTH)), item('jeans', any(JEANS)), item('court_sneaker', any(LIGHT, DARK))]],
    [1, [item('denim_jacket', any(JEANS)), item('chinos', any(DARK, EARTH)), item('high_top', any(LIGHT, DARK))]],
    [1, [item('puffer_jacket', any(DARK, BRIGHT)), item('jeans', any(JEANS)), item('runner', any(LIGHT, DARK))]],
    [1, [item('field_jacket', any(EARTH)), item('chinos', any(DARK, EARTH)), item('derby', any(EARTH))]],
    [1, [item('peacoat', any(DARK)), item('chinos', any(DARK, EARTH)), item('chelsea_boot', any(DARK))]],
  ],
};

// The value of a table at an age, on a straight line between its rows.
function atAge(table, age) {
  const next = table.findIndex(row => row.age >= age), k = next < 0 ? table.length - 1 : Math.max(next, 1), [a, b] = [table[k - 1], table[k]];
  const t = between(age, a.age, b.age);
  return name => a[name] * (1 - t) + b[name] * t;
}

// Share of people in glasses on the street. Of all who own a pair (Allensbach
// 2024, by age), 58% wear it all day. How that part changes with age is a
// rough estimate: many of the older ones only read with them.
const GLASSES = [{ age: 25, share: .19 }, { age: 37, share: .25 }, { age: 52, share: .32 }, { age: 66, share: .55 }];
// Clear lenses only: these are worn indoors too.
const FRAMES = { female: ['round_wire', 'rectangle_acetate', 'browline', 'rimless', 'glasses', 'cat_eye'], male: ['round_wire', 'rectangle_acetate', 'browline', 'rimless', 'glasses'] };
// Share of people with a bag on a strap, counted in the street (Wolf and Badler
// 2015). Every third handbag hangs across the body, which is a rough estimate.
// The rest are in the hand, where we draw none.
const BAGS = {
  female: { backpack: .076, messenger_bag: .038, crossbody_bag: .215 },
  male: { backpack: .133, messenger_bag: .061, crossbody_bag: 0 },
};

// Share of men with hair on their face, and out of those the share of each
// style, by age. The mean of a British and a French survey (YouGov 2023, Ifop
// 2016), see docs/anthropometry.md. The split of beards into short and full
// ones is a rough estimate.
const FACIAL_HAIR = [
  { age: 21, worn: .61, stubble: .29, trim: .44, full_beard: .11, goatee: .08, moustache: .08 },
  { age: 30, worn: .66, stubble: .38, trim: .43, full_beard: .11, goatee: .06, moustache: .02 },
  { age: 40, worn: .65, stubble: .43, trim: .39, full_beard: .10, goatee: .06, moustache: .02 },
  { age: 50, worn: .52, stubble: .45, trim: .36, full_beard: .09, goatee: .06, moustache: .04 },
  { age: 68, worn: .35, stubble: .29, trim: .40, full_beard: .12, goatee: .06, moustache: .13 },
];
function facialHairOf(age, random) {
  const share = atAge(FACIAL_HAIR, age), wears = random() < share('worn');
  const style = weigh(['stubble', 'trim', 'full_beard', 'goatee', 'moustache'].map(name => [share(name), name]), random);
  return wears ? style : null;
}

// Clothes on a body they are not usually worn on come in the cut of the presentation.
const CUTS = { feminine: 'fitted', masculine: 'straight' };
// The built-in garments with the option `cut`, so that a look needs none of their patterns.
export const cutIds = Object.freeze(`basic_shorts basic_top long_sleeve trousers jacket contrast_v_neck henley pique_polo oxford_shirt
  pintuck_blouse camp_shirt western_shirt breton cable_sweater rib_turtleneck cardigan hoodie varsity_sweatshirt track_top athletic_jersey
  blazer peacoat denim_jacket bomber_jacket field_jacket biker_jacket puffer_jacket jeans pleated_trousers chinos wide_leg_trousers joggers
  cargo_pants bermuda_shorts track_shorts pencil_skirt pleated_skirt a_line_skirt maxi_skirt wrap_dress shirt_dress shift_dress
  dinner_jacket dinner_trousers`.split(/\s+/));
function cutTo(cut, part, wardrobe) {
  const worn = typeof part === 'string' ? { id: part } : part, has = wardrobe ? wardrobe.has(worn.id) && wardrobe.get(worn.id).options.includes('cut') : cutIds.includes(worn.id);
  return has && !('cut' in worn) ? { ...worn, cut } : part;
}

// Most people who part their hair do it on the left. A rough estimate.
const PARTED_RIGHT = .3;

// How somebody ages next to others of the same years. Skin that lost its
// firmness early also tends to be lined and thin. Hair goes its own way.
function ageingOf(random) {
  const normal = () => normalPoint(.003 + .994 * random()), skin = normal(), one = (r, sd = .38) => +Math.min(Math.max(sd * (r * skin + Math.sqrt(1 - r * r) * normal()), -1), 1).toFixed(2);
  return { volume: one(.5), sag: one(.6), lines: one(.7), sun: one(.4), grey: one(0), thinning: one(0, .5), stoop: one(.2), hands: one(.5) };
}

// Recipe fields for fitPerson and assembleHuman, from the look the person was
// drawn with. `presentation` decides on hairstyle, clothes, frames, bag and nails,
// `hormone` on the course of ageing and on hair of the face and body. Without them both follow
// `sex`. `outfits` is a list like OUTFITS for each sex. `nth` counts the
// women or the men of a sampled group. It deals them clothes, hairstyles and
// glasses in turn, so that a small group has few repeats. `grewUpIn` is a country,
// and with the age in `year` it decides on the scars of vaccines.
//
// `surgery` and `underlayers` are off unless asked for: `true` for scars and changes
// of the chest as common as they are, a number for that many times as many. `piercings: true`
// and `tattoos: true` add those to adults, as often as surveys found them. By default
// `surgery`, `piercings` and `tattoos` follow the options of `samplePeople`. `library`
// says which garments have a cut, if they are not the built-in ones.
export function appearanceOf(person, { seed = 1, outfits = OUTFITS, year = 2026, surgery = person.surgery ?? 0, underlayers = false, piercings = person.piercings ?? false, tattoos = person.tattoos ?? false, library } = {}) {
  const { id = 0, nth, sex, age, look, dimensions, grewUpIn, presentation, hormone, pregnancy } = person;
  if (!Number.isInteger(seed)) throw new TypeError('Expected seed as a whole number');
  const style = presentation === undefined ? usualFor(sex) : checkPresentation(presentation), unusual = style !== usualFor(sex);
  const lists = style === 'neutral' ? ['female', 'male'] : [style === 'feminine' ? 'female' : 'male'], from = (table, of = list => list) => lists.flatMap(name => of(table[name] ?? []));
  // Spread over all bits, or person 21 of one seed would be person 31 of the next.
  let hash = 2166136260 ^ Math.imul(seed - 1, 0x9e3779b1);
  for (const c of String(id)) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  // One stream for each kind of trait, so that a change to one leaves the others as they are
  // and no two go together. The manner of speaking has the fifth.
  const random = createRandom(hash), features = createRandom(~hash), [growth, dress, things, kinds, trunk] = [1, 2, 3, 4, 6].map(stream => createRandom(mixSeed(hash, stream))), years = createRandom(hash ^ 0x5bd1e995);
  // Women and men are counted apart. Eight places on, two who share a list are a whole outfit apart.
  const place = nth + (unusual && (style === 'masculine' || sex === 'male') ? 8 : 0);
  const deal = (stream, own) => nth === undefined ? own : (mixSeed(seed, stream) / 2 ** 32 + place * (Math.sqrt(5) - 1) / 2) % 1;
  const { tone, fair, coiled, folded, broad } = look ?? drawLook(lookOf('europe'), random(), random(), random(), kinds());
  const { hair: black, eyes: dark } = COLOURING[3], colours = { ...COLOURING[tone - 1], ...broad && tone < 4 && { hair: black, eyes: dark }, ...fair && FAIR };
  const styles = from(STYLES, list => list[coiled ? 'coiled' : age < 55 ? 'young' : 'old']);
  const ageing = { ...ageingOf(years), ...hormone !== undefined && { hormone } }, { thinning } = ageAmounts({ age, sex, ageing }), testosterone = hormoneOf(sex, ageing) === 'testosterone';
  // On a female body the hormone draws from a stream of its own, to leave the rest of the person alone.
  const added = sex === 'female' && testosterone && createRandom(mixSeed(hash, 19)), addedBeard = added && facialHairOf(age, added);
  // Men who lose their hair often shave what is left. Most keep a shadow of it.
  const shaves = (sex === 'male' ? random() : added ? added() : 1) < .03 + .4 * thinning;
  const shaved = shaves && presentation !== 'feminine', length = +(3 * years() ** 2).toFixed(1), bare = shaved && years() < .15;
  // All colours are those of youth. The figure turns grey with its `age`.
  // A full round afro needs a hairline that is still there.
  const worn = testosterone && thinning > .2 ? styles.filter(id => id !== 'afro') : styles;
  const natural = pick(colours.hair, random), hair = { id: worn[Math.floor(deal(1, random()) * worn.length)], color: natural };
  if (shaved) Object.assign(hair, { id: 'shaved', length });
  const skinHex = pick(colours.skin, random), irisHex = pick(colours.eyes, random);

  const wardrobe = weigh(from(outfits), () => deal(2, dress())).map(make => typeof make === 'function' ? make(dress) : make).map(part => unusual && CUTS[style] ? cutTo(CUTS[style], part, library?.wardrobe) : part);
  const accessories = [], bag = things(), frames = from(FRAMES);
  // Women wear glasses a little more often than men.
  if (things() < atAge(GLASSES, age)('share') * (sex === 'female' ? 1.06 : .94)) accessories.push(frames[Math.floor(deal(3, things()) * frames.length)]);
  if (things() < .45) accessories.push({ id: pick(['dress_watch', 'smart_watch', 'digital_watch'], things), socket: 'wrist_l' });
  // Backpacks belong to the young: twice as many at 20 as at 60.
  let left = bag;
  for (const name of Object.keys(BAGS.female)) {
    const share = lists.reduce((sum, list) => sum + BAGS[list][name], 0) / lists.length;
    left -= share * (name === 'backpack' ? 1.35 - .8 * between(age, 20, 68) : 1);
    if (left < 0) {
      accessories.push(name);
      break;
    }
  }
  if (age > 60 && things() < .25 * between(age, 60, 85)) accessories.push('hearing_aid');

  // Piercings and tattoos have the tenth stream.
  const body = mixSeed(hash, 10);
  if (piercings) accessories.push(...piercingsOf({ sex, age }, body));

  const origin = { folded, broad, coiled: coiled && tone > 2 };
  const { morphs, face } = faceOf(sex, features, dimensions?.bmi, origin), uneven = asymmetryOf(sex, age, features);
  const { chest, uneven: larger } = chestOf(sex, age, dimensions?.bmi, trunk);
  if (!(+surgery >= 0)) throw new RangeError('Expected surgery as true, false or a factor from 0');
  const support = mixSeed(hash, 11), healed = +surgery ? surgeryOf(sex, age, createRandom(mixSeed(support, 1)), +surgery) : null, whole = { ...chest, ...healed?.chest };
  const underlayer = underlayers ? underlayerOf(sex, age, whole, createRandom(mixSeed(support, 2))) : 'none';
  const kind = kindOf(sex, kinds, dimensions?.bmi, origin);
  const merged = { ...face, ...kind.face };
  if (merged.eye_opening - merged.brow_ridge > .8) merged.eye_opening = +(merged.brow_ridge + .8).toFixed(2);
  // Ageing already softens and hoods the upper lid, so fade resting lid narrowing above ~58 to prevent slit eyes.
  if (age > 58) {
    const fade = between(age, 58, 76);
    if (merged.eye_opening < 0) merged.eye_opening = +(merged.eye_opening * (1 - .75 * fade)).toFixed(2);
    if (merged.lid_hood > .55) merged.lid_hood = +(merged.lid_hood - (merged.lid_hood - .55) * fade).toFixed(2);
  }
  // Keep full lips, upper-lip balance and mouth projection from stacking into a single extreme beak.
  const mouthLoad = Math.max(0, merged.lips) + Math.max(0, merged.lip_balance) + Math.max(0, merged.mouth_projection);
  if (mouthLoad > 1.35) {
    const scale = 1.35 / mouthLoad;
    for (const k of ['lips', 'lip_balance', 'mouth_projection']) if (merged[k] > 0) merged[k] = +(merged[k] * scale).toFixed(2);
  }
  // Lips distinct from the surrounding skin, especially on dark tones where pale values read as putty.
  const lipDraw = .5 * (kinds() + kinds());
  const lips = +(tone >= 4 ? .38 + .42 * lipDraw : .18 + (sex === 'male' ? .5 : .68) * lipDraw).toFixed(2);
  if (features() < PARTED_RIGHT) hair.mirror = true;
  // Brows are darker than fair hair, and get thinner with age, more so with estrogen.
  const wanted = sex === 'male' ? facialHairOf(age, growth) : addedBeard, beard = testosterone && presentation !== 'feminine' ? wanted : null;
  // Hair on the body has the twelfth stream. It grows by the hormone, and the presentation decides on shaving.
  const grown = bodyHairOf({ sex: testosterone ? 'male' : 'female', habits: lists, age, look: { tone, fair, coiled, folded, broad }, wearsBeard: !!beard }, mixSeed(hash, 12));
  const facialHair = beard ? { id: beard, color: natural, ...grown.beard } : grown.facialHair && { ...grown.facialHair, color: natural };
  const brows = {
    color: mix('#39251d', natural, .55),
    density: Math.round(100 * Math.min(Math.max(1 + .36 * (growth() + growth() - 1) - (testosterone ? .12 : .3) * between(age, 45, 80), .5), 1.4)) / 100,
  };
  const ink = tattoos ? tattoosOf({ sex, age }, body) : null;
  const nails = nailsOf({ sex, age, presentation: style }, hash ^ 0x2a11);
  const paint = { lips, ...marksOf({ sex, age, tone, grewUpIn, born: year - age }, hash ^ 0x5c1e) };
  if (ink?.length) paint.tattoos = ink;
  if (healed?.marks.length) paint.marks = [...paint.marks ?? [], ...healed.marks];
  // One stream each again, so that these leave all that was there before as it is.
  const build = { sex, age, bmi: dimensions?.bmi, presentation: style }, own = mixSeed(hash, 15), [form, toes, dimples] = [1, 2, 3].map(stream => createRandom(mixSeed(own, stream)));
  const cellulite = celluliteOf(build, dimples), toenails = toenailsOf(build, toes);
  if (cellulite) paint.cellulite = cellulite;
  return { morphs: { ...morphs, ...kind.morphs }, face: merged, chest: whole, ...underlayer !== 'none' && { underlayer }, asymmetry: { ...uneven, chest: larger }, speaking: speakingOf(sex, createRandom(mixSeed(hash, 5))), navel: navelOf({ sex, age, bmi: dimensions?.bmi }, mixSeed(hash, 7)), ageing, skinHex, skin: paint, irisHex, ...pregnancy && { pregnancy }, ...!bare && { hair }, ...facialHair && { facialHair }, brows, bodyHair: grown.bodyHair, ...grown.shaving && { shaving: grown.shaving }, ...nails && { nails }, ...bodyFormOf(build, form), ...toenails && { toenails }, wardrobe, accessories };
}
