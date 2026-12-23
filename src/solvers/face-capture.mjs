// The mouth of a face-capture track: 52 weights with the names that phones and
// many lip-sync models send. The curves stay the performer's own. Where the lips
// meet comes from the sounds, if they are known, and else from the capture.
import { parseIpa } from './phonemes.mjs';

const { max, min } = Math;
const share = x => min(1, max(0, x));
const ease = u => u <= 0 ? 0 : u >= 1 ? 1 : min(1, u * u * u * (10 + u * (6 * u - 15)));
const STEP = 1 / 60, HOLD = .045, RAMP = .06;
const EARLIEST = -15, LATEST = 25; // Hundredths of a second that a capture may run behind its sound.
const APART = .55;  // Lips that do not touch show a gap.

// Trackers report nearly closed lips in many vowels. In a real closure the lips
// also press, the lower one pushes up and the upper one comes down.
function touches(w) {
  const both = name => (w(name + 'Left') + w(name + 'Right')) / 2, jaw = w('jawOpen'), close = w('mouthClose');
  const press = .4 * (w('mouthRollLower') + both('mouthPress')) + .8 * (w('mouthShrugLower') - w('mouthShrugUpper'));
  return close >= .7 * max(.08, jaw) && close - 1.1 * jaw - .3 * (both('mouthLowerDown') + both('mouthUpperUp')) + press >= -.18;
}
// The seal that takes this share off the gap between the lips: half of a seal
// already leaves less than a fifth of it.
const sealFor = share => 1 - (1 - share) ** .4;
const reader = weights => name => {
  const value = weights[name] ?? weights[name[0].toUpperCase() + name.slice(1)] ?? 0;
  if (!Number.isFinite(value)) throw new TypeError('Expected a number for ' + name);
  return share(value);
};

// One frame of capture weights as the `morphs` and `tongue` of a pose. The jaw
// of a capture may be open behind closed lips: `mouthClose` then equals `jawOpen`.
export function readCapture(weights) {
  const w = reader(weights);
  const both = name => (w(name + 'Left') + w(name + 'Right')) / 2, jaw = w('jawOpen');
  return {
    morphs: {
      jaw_open: jaw, expr_lip_seal: sealFor(share(w('mouthClose') / max(.08, jaw))),
      expr_lip_funnel: w('mouthFunnel'), expr_lip_pucker: w('mouthPucker'),
      expr_lip_roll: (w('mouthRollLower') + w('mouthRollUpper')) / 2, expr_lip_press: both('mouthPress'),
      expr_lower_lip_depress: both('mouthLowerDown'), expr_lip_stretch: both('mouthStretch'),
      expr_upper_lip_raise_l: w('mouthUpperUpLeft'), expr_upper_lip_raise_r: w('mouthUpperUpRight'),
      expr_smile_social_l: w('mouthSmileLeft'), expr_smile_social_r: w('mouthSmileRight'),
      expr_cheek_puff_l: w('cheekPuff'), expr_cheek_puff_r: w('cheekPuff'),
    },
    tongue: { out: w('tongueOut') },
  };
}

// How far a capture runs behind its sound: the shift at which its lips open and
// close most like the sounds do.
function delayOf(frames, start, { sounds }) {
  const lips = frames.map(({ weights }) => {
    const w = reader(weights), jaw = w('jawOpen');
    return jaw * (1 - share(w('mouthClose') / max(.08, jaw)));
  });
  // How open the mouth is in the middle of each sound. It glides from one to the next.
  const wide = sounds.map(({ symbol, start, end }) => {
    const [{ vowel, lips: touch, pause } = {}] = parseIpa(symbol === 'sil' ? ',' : symbol);
    return { at: (start + end) / 2, open: vowel ? .25 + .75 * vowel[0] : pause || touch ? 0 : .2 };
  });
  let best = { score: -Infinity, delay: 0 };
  for (let step = EARLIEST; step <= LATEST; step++) {
    const delay = step / 100;
    let n = 0, i = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    frames.forEach(({ t }, k) => {
      const at = t + start - delay;
      while (i < wide.length - 2 && wide[i + 1].at <= at) i++;
      const from = wide[i], to = wide[i + 1];
      if (!to || at < from.at || at > to.at) return;
      const x = lips[k], y = from.open + (to.open - from.open) * (at - from.at) / (to.at - from.at || 1);
      n++; a += x; b += y; aa += x * x; bb += y * y; ab += x * y;
    });
    // In a short clip other shifts may fit by chance, so the usual ones weigh a little more.
    const score = (n * ab - a * b) / Math.sqrt((n * aa - a * a) * (n * bb - b * b)) - 8 * (delay - .06) ** 2;
    if (score > best.score) best = { score, delay };
  }
  return best.delay;
}

// Frames { t, weights } as a timeline for sampleViseme and claimSpeech. `speech`
// is a plan of the same recording's sounds: it adds their contacts, tongue and
// stress. `offset` is how many seconds the capture runs behind its sound.
export function planCapture(frames, { start = 0, speech, offset } = {}) {
  if (!Array.isArray(frames) || !frames.length) throw new TypeError('Expected a list of frames');
  offset ??= speech ? delayOf(frames, start, speech) : 0;
  const closed = [];
  let open = true;
  const poses = frames.map(({ t, weights }, i) => {
    if (!Number.isFinite(t) || i && t <= frames[i - 1].t) throw new RangeError('Expected frames in order of time');
    const { morphs, tongue } = readCapture(weights), at = t + start - offset, met = !speech && touches(reader(weights));
    if (met && open) closed.push([at, at]);
    else if (met) closed.at(-1)[1] = at;
    open = !met;
    return { t: at, values: { ...morphs, expr_lip_seal: min(APART, morphs.expr_lip_seal), out: tongue.out } };
  });
  const names = Object.keys(poses[0].values).filter(name => poses.some(({ values }) => values[name] > 0));
  const from = poses[0].t, end = poses.at(-1).t, count = Math.ceil((end - from) / STEP) + 1;
  // Even steps, so that a sample needs only the four values around it.
  const values = Object.fromEntries(names.map(name => [name, []]));
  for (let k = 0, i = 0; k < count; k++) {
    const t = min(end, from + k * STEP);
    while (i < poses.length - 2 && poses[i + 1].t < t) i++;
    const a = poses[i], b = poses[i + 1] ?? a, u = b.t > a.t ? share((t - a.t) / (b.t - a.t)) : 0;
    for (const name of names) values[name].push(a.values[name] + (b.values[name] - a.values[name]) * u);
  }
  for (const span of closed) {
    const spare = max(0, HOLD - (span[1] - span[0])) / 2;
    span[0] -= spare;
    span[1] += spare;
  }
  const capture = { from, step: STEP, values, closed, offset };
  if (speech) return { ...speech, start: min(from, speech.start), end: max(end, speech.end), capture };
  return { start: from, end, capture, phrases: [{ start: from, end, final: true }], beats: [], sounds: [] };
}

// A cubic B-spline through time: smooth speed and acceleration, no overshoot.
export function sampleCapture({ capture: { from, step, values, closed } }, t) {
  const x = (t - from) / step, k = Math.floor(x), u = x - k;
  const b = [(1 - u) ** 3 / 6, (3 * u ** 3 - 6 * u * u + 4) / 6, (-3 * u ** 3 + 3 * u * u + 3 * u + 1) / 6, u ** 3 / 6];
  const morphs = {}, tongue = {};
  for (const [name, list] of Object.entries(values)) {
    const last = list.length - 1, value = share(b.reduce((sum, w, i) => sum + w * list[min(last, max(0, k - 1 + i))], 0));
    if (name === 'out') tongue.out = value;
    else morphs[name] = value;
  }
  let open = 1;
  for (const [a, z] of closed) {
    if (t <= a - RAMP || t >= z + RAMP) continue;
    open *= 1 - ease((t - a + RAMP) / RAMP) * (1 - ease((t - z) / RAMP));
  }
  if (open < 1) morphs.expr_lip_seal = 1 - (1 - (morphs.expr_lip_seal ?? 0)) * open;
  return { morphs, tongue };
}
