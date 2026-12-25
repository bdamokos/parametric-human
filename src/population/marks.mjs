// Veins, marks and conditions of the skin for a sampled person, as often as
// surveys find them. What no survey counts, such as bruises, is left to recipes.
import { createRandom } from './math.mjs';
import { vaccineScars } from './vaccines.mjs';

const band = age => age < 26 ? 0 : age < 55 ? 1 : 2;
const { floor, max, min, round } = Math;

// Share of adults with a condition in the last year, for ages 18-25, 26-54 and
// 55 up, then the factor for women. 44,689 adults in 27 European countries
// (Richard et al. 2022, J Eur Acad Dermatol Venereol 36:1088). In one health
// network rosacea was diagnosed half as often in people of colour as in white
// people (Gomez-Lara et al. 2025, JAAD Int 24:338).
export const CONDITIONS = {
  acne: [[.135, .064, .01], 1.21], eczema: [[.055, .065, .04], 1.2], psoriasis: [[.029, .042, .039], .94],
  rosacea: [[.017, .022, .018], 1.35], vitiligo: [[.012, .009, .005], .88],
};
/** Share of people of an age, sex and skin tone (1 light to 5 dark) with a condition or mark. */
export function markRates({ sex, age, tone }) {
  const woman = sex === 'female', out = {};
  for (const [name, [share, factor]] of Object.entries(CONDITIONS)) out[name] = share[band(age)] * (woman ? factor : 2 - factor) * (name === 'rosacea' && tone > 2 ? .53 : 1);
  return Object.assign(out, {
    // No survey counts both sexes. Reviews find them in 43 to 88 % after a
    // pregnancy and 2.5 times as often in women, so this is an estimate.
    stretch_marks: woman ? .35 : .14,
    // Of 11,100 adults in five countries 48.5 % had a scar (Amici et al. 2022, J Eur Acad Dermatol Venereol 36:e799).
    scar: .485,
    // Keloids and raised scars on 0.4 % of white, 1.1 % of Asian and 2.4 % of
    // Black people in the UK Biobank (Ung et al. 2023, JAMA Dermatol 159:172).
    keloid: tone > 4 ? .024 : tone > 2 ? .011 : .004,
    // One spot on 20 % of white schoolchildren (Burwell et al. 1982, Arch Dis Child 57:631), and at
    // least one on 27 % of African American children under ten (Tekin et al. 2001, Pediatr Rev 22:82).
    cafe_au_lait: tone > 4 ? .27 : .2,
    // 3 to 5 in 1,000 newborns, and they stay (StatPearls 2023, Nevus flammeus, NBK563254).
    port_wine_stain: .003,
  });
}

/**
 * The `skin` of a recipe for a sampled person. `hash` makes it repeatable. With
 * `grewUpIn`, a country, and `born` it has the scars of the vaccines given there.
 */
export function marksOf({ sex, age, tone, grewUpIn, born }, hash) {
  const next = createRandom(hash), rates = markRates({ sex, age, tone }), skin = {}, marks = [], has = name => next() < rates[name];
  const pick = list => list[floor(next() * list.length)], side = at => ({ at, side: next() < .5 ? 'left' : 'right' }), two = x => round(100 * x) / 100;
  // Hardly any visible veins to prominent ones. Age brings out more.
  const veins = two(.84 * next() ** 1.3);
  if (veins > .08) skin.veins = veins;
  // Most cases are mild.
  for (const name of [...Object.keys(CONDITIONS), 'stretch_marks']) if (has(name)) skin[name] = two(.2 + .75 * next() ** 1.8);
  // White patches round the eyes and the mouth are for a portrait somebody asks for, not for chance.
  delete skin.vitiligo;
  // Half of the adults with acne have lasting scars or spots from it (Poli et al. 2001, J Eur Acad Dermatol Venereol 15:541).
  if (skin.acne && next() < .49) skin.acne_scars = two(.2 + .5 * next());
  if (has('scar')) for (let i = 0, n = min(5, 1 + floor(-3.1 * Math.log(1 - next()))); i < n; i++) {
    // Surgery left 44 % of them, accidents the rest.
    const cut = next() < .44, months = round(12 * max(.5, (age - 6) * next())), where = next();
    const onFace = where < .06, place = onFace ? pick([{ at: 'forehead' }, { at: 'chin' }, side('cheek'), side('jaw')]) : where < .33 && cut ? { at: 'belly' } : where < .45 ? side(pick(['back_of_hand', 'wrist'])) : side(pick(['forearm', 'knee', 'shin', 'elbow', 'shoulder', 'thigh']));
    const small = /forehead|chin|cheek|jaw|hand|wrist/.test(place.at);
    // Old scars on a face are small and faint.
    marks.push({ id: cut ? 'surgical_scar' : 'wide_scar', ...place, size: round((onFace ? .7 : 1) * (cut ? (small ? 14 : 30) + (small ? 18 : 70) * next() : (small ? 6 : 10) + (small ? 10 : 24) * next())), turn: round(180 * next()), shift: [round(24 * next() - 12), round(24 * next() - 12)], months, ...onFace && { strength: two(.3 + .3 * next()) } });
  }
  if (has('keloid')) marks.push({ id: 'keloid', ...pick([side('shoulder'), { at: 'breastbone' }, side('jaw'), { at: 'upper_back' }]), size: round(10 + 22 * next()) });
  if (has('cafe_au_lait')) marks.push({ id: 'cafe_au_lait', ...side(pick(['flank', 'thigh', 'upper_arm', 'shoulder_blade', 'forearm', 'calf', 'neck'])), size: round(15 + 40 * next() ** 2), turn: round(360 * next()) });
  if (has('port_wine_stain')) marks.push({ id: 'port_wine_stain', ...side(pick(['cheek', 'temple', 'neck', 'forearm', 'shoulder', 'calf'])), size: round(25 + 60 * next()) });
  // Numbers of their own, so that they change none of the other marks.
  if (grewUpIn) marks.push(...vaccineScars({ country: grewUpIn, born, age, tone }, hash ^ 0x2f6e));
  return marks.length ? { ...skin, marks } : skin;
}
