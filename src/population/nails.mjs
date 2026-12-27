// The nails of a sampled person. Surveys ask who owns polish, not who has it on,
// so these shares are rough estimates.
import { createRandom } from './math.mjs';
import { usualFor } from './presentation.mjs';

const { floor, max, min, round } = Math;
/** Colours of polish that people wear. */
export const polish = ['#8e1228', '#b3173a', '#5a1022', '#d8a59c', '#e8c9bd', '#c98d86', '#c4557a', '#e07a68', '#23303c', '#2a1a2a', '#6d8fa8', '#f1ece4'];
const FILED = ['almond', 'almond', 'square', 'round', 'coffin', 'stiletto'];

/** Share of people who have polish on, who have built-up nails, and who bite theirs. */
export function nailRates({ sex, age, presentation = usualFor(sex) }) {
  if (presentation === 'neutral') {
    const [a, b] = ['feminine', 'masculine'].map(presentation => nailRates({ age, presentation }));
    return Object.fromEntries(Object.keys(a).map(name => [name, (a[name] + b[name]) / 2]));
  }
  const old = min(max((age - 25) / 45, 0), 1), woman = presentation === 'feminine';
  return { painted: woman ? .34 - .14 * old : .01, built: woman ? .11 - .1 * old : 0, bitten: .12 - .08 * old };
}

// The recipe field `nails`, or nothing for short, bare, tidy nails.
export function nailsOf(person, seed) {
  const random = createRandom(seed), rates = nailRates(person), one = x => round(10 * x) / 10, pick = list => list[floor(random() * list.length)];
  // Every draw is made, so that a changed share leaves the rest of a person alone.
  const [draw, tipped, aged, time, long, bite] = Array.from({ length: 6 }, random), shape = pick(FILED), color = pick(polish);
  if (draw < rates.built) return { length: one(4 + 9 * long ** 2), built: true, shape, ...tipped < .2 ? { tip: '#f4efe6' } : { color }, ...aged < .5 && { grown: one(3 * time) } };
  if (draw < rates.painted) return { length: one(2.5 * long), ...tipped < .12 ? { tip: '#f4efe6' } : { color }, ...aged < .4 && { chips: one(.1 + .5 * time), grown: one(1.8 * time) } };
  if (bite < rates.bitten) return { worn: one(.4 + .6 * time) };
  // Most women leave a narrow free edge, few men do.
  const length = one({ feminine: 3, neutral: 2, masculine: 1 }[person.presentation ?? usualFor(person.sex)] * max(0, long - .4));
  return length ? { length } : null;
}
