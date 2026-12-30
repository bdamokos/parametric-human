// How people walk between the wheels of a frame that takes some of their weight,
// such as a rollator. Metres, seconds, radians. Sources: docs/pushing.md.
import { EARTH_GRAVITY } from './gravity.mjs';
import { typicalWalker } from './walker.mjs';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x)), degree = Math.PI / 180;

// Peak knee extension of people of about 50 and of 90, N·m per kg. In between a
// frame turns from a convenience into a support.
const SOUND = 1.7, FRAIL = .9;
// Degrees that the knee bends less. Healthy adults at the same speed: 44.8 for
// 49.5 of its range in stance (Alkjær et al. 2006). Older people on a slow walker
// that carries the forearms: 51.0 for 62.9 at the peak of swing (Elias et al. 2026).
const STIFF = { sound: 4.7, frail: 10.7 };
// Lean of the trunk. Older women tipped it 3.4 degrees further with the grips lower
// by 7% of their height, and 4 further with poor balance (Choi et al. 2015).
const LOW = 32 * degree, UNSTEADY = 4 * degree;
export const DEEPEST = 36 * degree;
// Speed of people without an aid, and with a rollator, m/s: those who need one get
// faster and take longer steps, those who do not get a little slower (Joo et al. 2024).
const aided = v => Math.min(1.45 * v, .39 + .59 * v);

export function frameWalk({ walker, pusher, legLength, seed = 0, down }) {
  const own = typicalWalker({ legLength, seed, ...walker, gravity: undefined }), size = Math.sqrt(legLength / .82);
  const frail = Math.max(clamp((SOUND - own.strength * pusher.strength) / (SOUND - FRAIL)), clamp(2 * (1 - own.balance)));
  return { stiff: STIFF.sound + (STIFF.frail - STIFF.sound) * frail, lean: UNSTEADY * frail,
    // Without a word about the walker, the usual pace behind the thing holds.
    speed: walker ? size * aided(own.speed / size) * Math.sqrt(down / EARTH_GRAVITY) : Infinity };
}

// Lean of the trunk over grips that stand `low` metres below the right height.
// People stay as far behind them as behind grips that fit. Stretched arms make up
// for a little and the back for the rest: `short` tells how far the arms miss the
// grips from there at a lean. Grips that are too high straighten people up.
// Infinity where nobody reaches them.
export function leanOverGrips(own, low, short) {
  const wanted = Math.max(0, own + LOW * low);
  if (short(wanted) <= 0) return wanted;
  let [a, b] = [wanted, DEEPEST];
  if (short(b) > 0) return Infinity;
  for (let i = 0; i < 20; i++) { const mid = (a + b) / 2; if (short(mid) > 0) a = mid; else b = mid; }
  return b;
}
