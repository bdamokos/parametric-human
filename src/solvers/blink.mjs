function ease(x) {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
}

// Lids close quickly and open half as fast. Seconds since the start, 1 is shut.
export const blink = age => ease(age / .1) * (1 - ease((age - .12) / .22));
