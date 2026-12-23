// How much blood stands in the skin, for the `blood` entry of a pose.
//
// Three signals run from 0 to 1. `blush` fills the cheeks, ears and neck, `heat`
// spreads over the whole face and chest during work and brings sweat, `pallor`
// drains the skin in fear, shock or cold. A face takes seconds to change colour
// and longer to settle, so step the state along with the animation.
const { exp, max, min } = Math;

function unit(x = 0) {
  if (!Number.isFinite(x)) throw new TypeError('Expected a finite number');
  return max(0, min(1, x));
}

// Anger and embarrassment redden the face, fear pales it (Levenson et al. 1990,
// Psychophysiology 27:363; Drummond & Lance 1987, Brain 110:793).
const felt = {
  warm_affection: { blush: .2 }, contentment: { blush: .08 }, amused_smirk: { blush: .08 },
  belly_laugh: { blush: .34, heat: .2 }, nervous_laughter: { blush: .55 }, tender_empathy: { blush: .12 },
  holding_back_tears: { blush: .42 }, bittersweet: { blush: .16 }, fond_exasperation: { blush: .15 },
  flared_anger: { blush: .6, heat: .42 }, simmering_irritation: { blush: .28, heat: .15 },
  startled_shock: { pallor: .5 }, apprehensive_fear: { pallor: .62 }, disgust_cringe: { pallor: .28 }, quiet_melancholy: { pallor: .14 },
};

// Seconds to cover 63 % of the way up and down. Vessels in the cheeks open
// within seconds, and the heat of work leaves over minutes.
const pace = { blush: [6, 22], heat: [40, 110], pallor: [2.5, 14] };

/**
 * Where the blood is heading. `emotion` is a name from `FACIAL_EMOTIONS` or a
 * `blend` of weights. `exertion`, `arousal`, `embarrassment` and `cold` run from 0 to 1.
 */
export function sampleBloodFlow({ emotion, blend, intensity = 1, exertion, arousal, embarrassment, cold } = {}) {
  const parts = Object.entries(blend ?? (emotion ? { [emotion]: 1 } : {})), total = parts.reduce((sum, [, w]) => sum + max(0, w), 0) || 1;
  const out = { blush: 0, heat: 0, pallor: 0 }, strength = unit(intensity) * (.7 + .3 * unit(arousal));
  for (const [name, w] of parts) for (const [key, value] of Object.entries(felt[name] ?? {})) out[key] += strength * value * max(0, w) / total;
  const work = unit(exertion), shy = unit(embarrassment), chill = unit(cold);
  // Working muscles warm the blood, and it wins over fear and cold.
  out.heat = unit(out.heat + work * (.35 + .65 * work));
  out.blush = unit(1 - (1 - out.blush) * (1 - .95 * shy) * (1 - .3 * work));
  out.pallor = unit((1 - (1 - out.pallor) * (1 - .8 * chill)) * (1 - .8 * work) * (1 - .5 * shy));
  return out;
}

/** Move `previous` towards the flow that `state` asks for. Any split of `dt` ends in the same place. */
export function stepBloodFlow(previous, dt, state) {
  if (!(Number.isFinite(dt) && dt >= 0)) throw new RangeError('Expected nonnegative seconds');
  const goal = sampleBloodFlow(state), out = {};
  for (const key of Object.keys(goal)) {
    const from = unit(previous?.[key]);
    out[key] = goal[key] + (from - goal[key]) * exp(-dt / pace[key][goal[key] < from ? 1 : 0]);
  }
  return out;
}
