// How raised heels change a walk. Measured on women who walked at their own pace
// in heels of 5 to 12 cm and in flat shoes, which raise the heel by about a
// centimetre. Most of the change is there at 5 cm. Sources: docs/walking.md.
const FLAT = .01, REACH = .046, MOST = .13;

/** What `buildPlan` changes for a heel of so many metres, or null for flat shoes. */
export function heelGait(heels = 0) {
  const { left, right } = typeof heels === 'number' ? { left: heels, right: heels } : heels ?? {};
  for (const height of [left, right]) if (!(height >= 0 && height <= MOST)) throw new RangeError(`Expected heels from 0 to ${MOST} m, or { left, right }`);
  const over = Math.max(0, (left + right) / 2 - FLAT);
  if (!over) return null;
  // 1 at 5 cm over a flat shoe, 1.4 at 12.
  const k = 1.5 * (1 - Math.exp(-over / REACH));
  return {
    // The beat stays: a slower walk on shorter steps.
    pace: 1 - .07 * k, width: 1 - .06 * k,
    scale: { stepLength: 1 - .035 * k, heelStrike: 1 - .17 * k, toeOff: 1 - .15 * k, pushExponent: 1 - .08 * k,
      // The pelvis turns and tilts as far as on longer steps, so more for each metre.
      pelvis: 1 + .09 * k, obliquity: 1 + .06 * k },
    // The knee gives way for an ankle that is already stretched: it lands and
    // carries bent, and swings lower. The pelvis tips forward under the trunk.
    add: { transfer: .009 * k, soft: 3 * k, loading: 4 * k, preSwing: -4 * k, swing: -4.5 * k, tip: -1.5 * k },
  };
}
