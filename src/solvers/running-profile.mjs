// Speed at a reference leg, in m/s. Fits to Fukuchi et al. (2017), Table 4,
// and the stance/swing sequence in Novacheck (1998), Figs. 3 and 6.
import { clamp, smooth } from './footstep-plan.mjs';
import { EARTH_GRAVITY } from './segment-mass.mjs';
import { walkingProfile } from './walking-profile.mjs';

export const REFERENCE_LEG = .82;
const runShare = froude => smooth((froude - .37) / .27);
const mix = (a, b, t) => a + (b - a) * t;
const table = (speed, jog, run, fast) => speed <= 3.5
  ? mix(jog, run, speed - 2.5) : mix(run, fast, speed - 3.5);

export function runningProfile(length, speed, strike) {
  const scale = Math.sqrt(length / REFERENCE_LEG);
  const reference = speed / scale, froude = speed ** 2 / (EARTH_GRAVITY * length);
  const run = runShare(froude), walk = walkingProfile(length, speed);
  const cadence = table(reference, 161.64, 171.36, 183.48);
  const walkCadence = clamp(68 * speed / walk.stepLength, 96, 142);
  // A signed interval between toe-off and the opposite initial contact.
  // Zero is the gait boundary. Shortening duty factor opens a second flight
  // on the other side of the stride, one flight for each footfall.
  const gap = froude < .5 ? -.15 * smooth((.5 - froude) / .17)
    : table(reference, .17, .28, .40) * smooth((froude - .5) / .20);
  strike ??= reference < 3.35 ? 'heel' : 'midfoot';
  const touch = { heel: 13, midfoot: 0, forefoot: -13 }[strike];
  return { run, froude, gap, cadence: mix(walkCadence, cadence, run) / scale,
    lead: mix(.42, table(reference, .275, .248, .232), run),
    touch: mix(walk.heelStrike, touch, run), push: mix(51, table(reference, 61, 63, 66), run),
    knee: mix(walk.loading, table(reference, 43, 45, 48), run),
    tuck: mix(.09, table(reference, .25, .31, .35), run) * length,
    swingKnee: mix(walk.swing, table(reference, 93.52, 108.68, 119.12), run),
    lean: mix(2, table(reference, 7, 9, 12), run),
    swing: mix(17, table(reference, 28, 33, 38), run),
    pelvis: mix(4.5, 6, run), chest: mix(4, 8, run) };
}
