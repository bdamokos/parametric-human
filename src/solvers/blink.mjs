function ease(x) {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
}

// Lids close in a tenth of a second, stay shut for about a twentieth and open more slowly, the last bit
// slowest of all (Kwon and others 2013). Seconds since the start, 1 is shut.
export const blink = age => ease(age / .1) * (1 - .94 * ease((age - .135) / .16) - .06 * ease((age - .135) / .4));
export const BLINK = .535;     // how long one lasts
