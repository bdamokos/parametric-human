// Personal choices have their own stream, independent of the draws for a
// person's appearance and of the order in which the motions are planned.
import { createRandom, mixSeed } from '../shared/seeded.mjs';

export function habits(seed, name) {
  let hash = 0;
  for (const c of JSON.stringify([seed, name])) hash = mixSeed(hash, c.codePointAt(0));
  return createRandom(mixSeed(hash, 25));
}
