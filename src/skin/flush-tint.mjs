// The colour that blood gives to reddened skin, for lids, nose and eyes.
import { BLOOD } from './tone.mjs';

const { max, min } = Math, DEEP = [.16, .27, .17], FULL = .54;

/**
 * What full redness absorbs per channel. Under much melanin a flush hardly shows as red: the
 * skin turns a little deeper and browner, with a hint of violet.
 */
export const flush = melanin => {
  const dark = min(1, max(0, melanin - .25) / 1.7);
  return BLOOD.map((x, i) => FULL * x * (1 - dark) + DEEP[i] * dark);
};

/** What one unit of blood that rises into the skin absorbs: `BLOOD` itself where the skin is fair. */
export const rising = melanin => flush(melanin).map(x => x / FULL);
