// How sampled people speak. The spreads of jaw, lips, rounding, teeth and brows are those
// between the 30 speakers of BEAT (Liu 2022), without what one person varies from
// text to text, and tempo is that of 192 speakers (Jacewicz 2010). Men open the
// right side further more often, women either side (Hausmann 1998); by how much is
// our estimate.
import { SPEAKING } from '../shared/speaking.mjs';
import { normalPoint } from './math.mjs';

const SPREADS = { jaw: .36, lips: .23, round: .42, teeth: .52, brows: .5, tempo: .12 };
const TOGETHER = .55;  // Who opens the jaw far opens the lips a little further too: .3 within the ranges.
const SIDE = { female: 0, male: -.1 }, SIDED = .35;

export function speakingOf(sex, random) {
  // Whoever falls outside the range is drawn again, so nobody piles up at its ends.
  const within = (name, draw) => {
    const [low, high] = SPEAKING[name];
    for (;;) {
      const z = normalPoint(.001 + .998 * random()), v = +draw(z).toFixed(2);
      if (v >= low && v <= high) return [v, z];
    }
  };
  const [jaw, shared] = within('jaw', z => Math.exp(SPREADS.jaw * z)), own = Math.sqrt(1 - TOGETHER ** 2);
  const factor = name => within(name, z => Math.exp(SPREADS[name] * z))[0];
  // Teeth come into sight with the jaw. Who lifts the upper lip less than most shows
  // no fewer of them, so half of the people have 1.
  return {
    jaw, lips: within('lips', z => Math.exp(SPREADS.lips * (TOGETHER * shared + own * z)))[0],
    round: factor('round'), teeth: within('teeth', z => Math.max(1, Math.exp(SPREADS.teeth * z)))[0], side: within('side', z => SIDE[sex] + SIDED * z)[0], tempo: factor('tempo'), brows: factor('brows'),
  };
}
