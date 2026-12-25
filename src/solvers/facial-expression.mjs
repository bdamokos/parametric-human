// Time in seconds. Plan once, then evaluate the expression, its social
// display and any interruption before applying the camera's detail level.
import { laughs, sampleLaugh } from './laugh.mjs';
import { keyOf } from '../shared/seeded.mjs';

const channels = [
  'smile_duchenne', 'brow_furrow', 'brow_raise', 'lip_part',
  'lip_pout_bite', 'jaw_clench', 'nostril_flare', 'neck_strain',
  'smile_social_l', 'smile_social_r', 'upper_lip_raise_l', 'upper_lip_raise_r',
  'lip_press', 'upper_lid_raise', 'inner_brow_raise', 'chin_frown',
  'nose_wrinkle', 'jaw_drop', 'lip_stretch', 'dimpler_smirk_l', 'dimpler_smirk_r', 'lid_tighten',
  'lip_roll', 'lower_lip_depress', 'cheek_puff_l', 'cheek_puff_r', 'laugh',
];
export const FACIAL_EXPRESSION_KEYS = Object.freeze(channels.map(name => 'expr_' + name));
const unit = x => Math.max(0, Math.min(1, x));
function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
const control = (x, fallback = 0) => unit(finite(x ?? fallback));
function ramp(from, to, t) {
  const x = unit((t - from) / (to - from));
  return x * x * (3 - 2 * x);
}

const signed = x => Math.max(-1, Math.min(1, finite(x ?? 0)));
function randomStream(seed) {
  let bits = 2166136261;
  for (const c of String(seed)) bits = Math.imul(bits ^ c.codePointAt(0), 16777619);
  return () => {
    bits = (bits + 0x6d2b79f5) | 0;
    let x = Math.imul(bits ^ bits >>> 15, bits | 1);
    x ^= x + Math.imul(x ^ x >>> 7, x | 61);
    return ((x ^ x >>> 14) >>> 0) / 4294967296;
  };
}

// A cause biases the mixture. It cannot be inferred from the visible face.
const leaks = {
  mixed:     { lip: .76, brow: .66, press: .70, lid: .28, chin: .38, knit: .20, roll: .12 },
  revulsion: { lip: .97, brow: .23, press: .32, lid: .16, chin: .47, knit: .26, roll: .00 },
  worry:     { lip: .23, brow: .94, press: .46, lid: .58, chin: .25, knit: .33, roll: .10 },
  bite_back: { lip: .19, brow: .34, press: .97, lid: .10, chin: .52, knit: .20, roll: .62 },
  disagree:  { lip: .34, brow: .27, press: .65, lid: .15, chin: .84, knit: .66, roll: .10 },
};

function displayPlan(state, seed) {
  const random = randomStream(seed);
  const discomfort = control(state.discomfort, .48 + .32 * unit(-signed(state.valence)));
  const load = control(state.cognitiveLoad ?? state.effort);
  const familiarity = control(state.familiarity ?? state.socialWarmth);
  const stiffness = control(state.stiffness, .5);
  const cause = state.cause ?? 'mixed';
  if (!Object.hasOwn(leaks, cause)) throw RangeError('Unknown discomfort cause ' + cause);

  // Overwhelming discomfort or a stop removes the polite smile.
  const mask = state.stopped ? 0 : control(state.politeness, 1)
    * (1 - .65 * familiarity) * (1 - ramp(.83, .98, discomfort));
  const skill = mask * (1 - .7 * load);
  const leakAt = .23 + random() * .15;
  const rise = .13 + random() * .065;
  const maskAt = leakAt + rise + .42 - .38 * skill;
  const gazeAt = maskAt + .54 + .16 * random();
  const releaseAt = 2.48 + .34 * random() + .18 * load;
  const resetAt = releaseAt + .52;
  const duration = discomfort > 0 ? resetAt + .22 : 0;
  return Object.freeze({
    cause, discomfort, load, familiarity, stiffness, mask,
    leakAt, rise, maskAt, gazeAt, releaseAt, resetAt, duration,
    leadLeft: random() < .5, stagger: .06 + .11 * random(),
    imbalance: .08 + .14 * random(), leakLength: .53 + .2 * random(),
    smileRise: .48 + .15 * random(), gazeGain: .68 + .32 * random(),
  });
}

function phaseAt(p, t) {
  if (t <= 0 || t >= p.duration) return 'baseline';
  if (t < p.leakAt) return 'micro_freeze';
  if (t < p.maskAt || (!p.mask && t < p.gazeAt)) return 'asymmetric_leak';
  if (t < p.gazeAt) return 'polite_mask';
  if (t < p.releaseAt) return 'gaze_drop_and_blink_suppress';
  return t < p.resetAt ? 'tension_release' : 'reset';
}

function displayAt(p, t) {
  const phase = phaseAt(p, t), expressions = {};
  const d = p.discomfort;
  const strain = ramp(0, .11, t) * (1 - ramp(p.releaseAt, p.resetAt, t));
  const freeze = 1 - ramp(p.leakAt, p.leakAt + .32, t);
  const gaze = ramp(p.gazeAt, p.gazeAt + .32, t) * (1 - ramp(p.releaseAt + .09, p.duration, t));
  const headMicroFreeze = d * strain * (.35 + .65 * p.stiffness) * (.22 + .78 * freeze);
  const gazeAversion = gaze * p.gazeGain * (1 - .45 * p.familiarity) * Math.sqrt(d);
  const blinkRateScale = 1 - .55 * p.load * strain * (.68 + .32 * gaze);

  const weights = leaks[p.cause];
  const intensity = d * (1 - .48 * p.mask);
  const leak = delay => {
    const age = t - p.leakAt - delay;
    return ramp(0, p.rise, age) * (1 - ramp(p.leakLength - .26, p.leakLength, age));
  };
  const smile = delay => ramp(0, p.smileRise, t - p.maskAt - delay)
    * (1 - ramp(p.releaseAt, p.resetAt, t));
  const cover = p.mask * smile(0);
  // AU1 and AU24 are bilateral keys. Offset their onsets between the
  // leading and trailing AU10, without introducing a static crooked brow.
  const brow = leak(.32 * p.stagger);
  const press = leak(.8 * p.stagger);
  expressions.expr_upper_lid_raise = unit(weights.lid * leak(0) * intensity);
  expressions.expr_inner_brow_raise = unit(weights.brow * (brow + .18 * cover) * intensity);
  expressions.expr_brow_furrow = unit(weights.knit * brow * intensity);
  expressions.expr_lip_press = unit(weights.press * (press + .4 * cover) * intensity + .29 * gaze * d);
  expressions.expr_lip_roll = unit(weights.roll * (press + .3 * cover) * intensity);
  expressions.expr_chin_frown = unit(weights.chin * (press + .28 * cover) * intensity);
  expressions.expr_nostril_flare = .26 * weights.lip * intensity * leak(0);
  expressions.expr_jaw_clench = .22 * p.stiffness * d * strain;
  expressions.expr_neck_strain = .24 * p.stiffness * d * strain;

  for (const side of ['l', 'r']) {
    const first = (side === 'l') === p.leadLeft;
    const delay = first ? 0 : p.stagger;
    const onset = smile(delay);
    // The muscle conflict remains briefly visible beneath the closed smile.
    // Bring both corners to the same plateau after the staggered onset.
    const residue = .4 * p.mask * onset * (1 - ramp(p.gazeAt, p.releaseAt, t));
    const lift = leak(delay) * (1 - .6 * cover) + residue;
    expressions['expr_upper_lip_raise_' + side] = unit(weights.lip * intensity
      * lift * (first ? 1 : 1 - p.imbalance));
    expressions['expr_smile_social_' + side] = unit(.62 * p.mask * ramp(0, .55, d)
      * onset * (1 - .35 * expressions.expr_chin_frown));
  }
  return { phase, expressions, gazeAversion, blinkRateScale, headMicroFreeze };
}

// Parts of the face that a laugh, a yawn or a sigh moves each in its own way.
const partOf = name => name === 'jaw_drop' ? 'jaw' : /^cheek_puff/.test(name) ? 'puff'
  : name === 'lid_tighten' ? 'lids' : /^(laugh|nose_wrinkle|nostril_flare)$/.test(name) ? 'squeeze'
    : /^(brow_raise|inner_brow_raise)$/.test(name) ? 'brows'
      : /^(lip_part|lower_lip_depress|upper_lip_raise)/.test(name) ? 'lips' : 'rest';

// The left side leads in these scores. The seed can mirror the whole
// performance, including its gaze, quirk and lateral head movement.
function pose(rise, actions, pitch, yaw, tilt, nod, blink, bias = 0) {
  const weights = Object.entries(actions).map(([name, value]) => {
    const index = channels.indexOf(name);
    if (index < 0) throw RangeError('Unknown action ' + name);
    const trailing = name.endsWith('_r');
    const mirror = trailing ? index - 1 : name.endsWith('_l') ? index + 1 : index;
    return Object.freeze({ index, mirror, value, trailing, part: partOf(name) });
  });
  return Object.freeze({ rise, weights: Object.freeze(weights), pitch, yaw, tilt, nod, blink, bias });
}

// One region leads each expression. Weights leave room for secondary movement.
// `brow_raise` lifts the arch and `inner_brow_raise` the inner ends. Lift both
// alike for a plain raise: the arch alone looks angry.
const scores = {
  neutral: pose(.55, {}, 0, 0, 0, 0, 1),
  contentment: pose(2.1, { smile_duchenne: .34, lid_tighten: .06, inner_brow_raise: .06, brow_raise: .06, lip_press: .05 },
    -2, 1, 2, -1, .84),
  warm_affection: pose(1.35, { smile_duchenne: .95, smile_social_l: .1, smile_social_r: .03, lip_part: .1 }, 1, -2, 5, 2, 1.15),
  amused_smirk: pose(.49, { smile_duchenne: .12, smile_social_l: .71, smile_social_r: .05, dimpler_smirk_l: .28,
    brow_raise: .2, inner_brow_raise: .16, lid_tighten: .26 }, 1, 4, -3, -1, .85, .6),
  belly_laugh: pose(.32, { smile_duchenne: 1, laugh: 1, smile_social_l: .08, smile_social_r: .025,
    lid_tighten: 1, jaw_drop: .58, brow_raise: .10, inner_brow_raise: .10, neck_strain: .05 }, -3, 0, 3, -6.4, .7),
  curious_quirk: pose(.48, { brow_raise: .56, inner_brow_raise: .54, upper_lid_raise: .2,
    lip_part: .2, dimpler_smirk_l: .12 }, 3, -5, 6, 1, .71, .96),
  startled_shock: pose(.15, { brow_raise: .58, inner_brow_raise: .6, upper_lid_raise: .82,
    jaw_drop: .5, lip_part: .2, nostril_flare: .16, neck_strain: .08 }, 2, 0, 0, -4, .32),
  awed_wonder: pose(1.1, { brow_raise: .5, inner_brow_raise: .54, upper_lid_raise: .5,
    jaw_drop: .2, lip_part: .34, lip_pout_bite: .1 }, 8, 2, -3, -5, .57),
  skeptical_scrutiny: pose(.68, { brow_furrow: .4, brow_raise: .34, inner_brow_raise: .12, lid_tighten: .5,
    dimpler_smirk_l: .34, lip_press: .36 }, 2, 6, -5, 4, .62, .96),
  quiet_melancholy: pose(2.25, { inner_brow_raise: .64, brow_furrow: .2, chin_frown: .46,
    lip_press: .14, lid_tighten: .1 }, -11, -3, 3, 7, .82),
  tender_empathy: pose(1.65, { inner_brow_raise: .52, brow_furrow: .14, lid_tighten: .26,
    smile_duchenne: .24, lip_part: .1 }, -2, 1, -7, 3, 1.24),
  holding_back_tears: pose(1.15, { inner_brow_raise: .72, brow_furrow: .28, lid_tighten: .6,
    chin_frown: .5, lip_press: .6, lip_roll: .42, nostril_flare: .22 }, 5, -3, 2, -2, 1.85),
  sleepy_yawn: pose(.68, { jaw_drop: .82, lip_part: .12, lid_tighten: .94, nose_wrinkle: .16,
    brow_furrow: .2, neck_strain: .14, nostril_flare: .16 }, -6, 1, -4, -7, .55),
  steely_focus: pose(.75, { brow_furrow: .6, lid_tighten: .56, lip_press: .36,
    jaw_clench: .38, neck_strain: .05, lip_roll: .12 }, 1, 0, 0, 4, .48),
  simmering_irritation: pose(.92, { brow_furrow: .52, lid_tighten: .36, lip_press: .46,
    jaw_clench: .34, nostril_flare: .34, upper_lip_raise_l: .12, lip_roll: .22 }, -2, -7, 2, 2, .78),
  flared_anger: pose(.26, { brow_furrow: .86, upper_lid_raise: .34, lid_tighten: .4,
    upper_lip_raise_l: .42, upper_lip_raise_r: .36, nostril_flare: .62, jaw_clench: .5,
    neck_strain: .26, lip_part: .24, lower_lip_depress: .5 }, 3, 0, 0, 6, .47),
  dry_contempt: pose(.63, { dimpler_smirk_l: .82, upper_lip_raise_l: .28,
    lid_tighten: .36, brow_furrow: .12, lip_press: .12 }, -3, 6, 3, -4, .86),
  apprehensive_fear: pose(.28, { inner_brow_raise: .66, brow_raise: .4, brow_furrow: .24,
    upper_lid_raise: .82, lip_stretch: .46, jaw_drop: .08, lip_part: .16, neck_strain: .18, lower_lip_depress: .3 },
    3, -7, 2, 2, 1.46),
  disgust_cringe: pose(.38, { nose_wrinkle: .84, upper_lip_raise_l: .6, upper_lip_raise_r: .5,
    brow_furrow: .44, lid_tighten: .58, chin_frown: .22, lower_lip_depress: .26 }, -4, 5, -4, -5, 1.32),
  bittersweet: pose(1.55, { smile_duchenne: .5, smile_social_l: .1, smile_social_r: .06,
    inner_brow_raise: .64, brow_furrow: .16, lip_press: .16, lid_tighten: .26 }, -6, 3, 4, 3, 1.22),
  nervous_laughter: pose(.43, { smile_duchenne: .26, smile_social_l: .36, smile_social_r: .28,
    inner_brow_raise: .46, upper_lid_raise: .36, lip_stretch: .24, jaw_drop: .14, lip_part: .3,
    upper_lip_raise_l: .3, upper_lip_raise_r: .26 }, -4, 6, -3, 2, 1.75),
  fond_exasperation: pose(.94, { smile_duchenne: .38, smile_social_l: .2, dimpler_smirk_l: .3,
    brow_furrow: .22, brow_raise: .42, inner_brow_raise: .4, lid_tighten: .22, lip_press: .14, cheek_puff_l: .55, cheek_puff_r: .4 }, 10, -5, 6, -3, 1.1, .65),
};
export const FACIAL_EMOTIONS = Object.freeze(Object.keys(scores));

// Continuous nonnegative drives. Leave unused weight at rest, so a tiny
// change either side of neutral cannot turn into a full-strength expression.
function appraisal(s) {
  const v = signed(s.valence), a = control(s.arousal), d = signed(s.dominance);
  const w = control(s.socialWarmth), n = control(s.novelty);
  const f = control(s.fatigue), e = control(s.effort);
  const joy = unit(v), distress = unit(-v), energy = a * (1 - f);
  const drives = {
    contentment: joy * (1 - a) * (1 - w),
    warm_affection: w * (.35 + .65 * joy) * (1 - distress),
    belly_laugh: joy * energy * energy * (1 - n),
    amused_smirk: joy * energy * (1 - a) * (1 + d),
    curious_quirk: n * (1 - a) * (1 - distress) + .36 * energy * (1 - Math.abs(v)) * (1 - n),
    startled_shock: n * energy * energy * (1 - joy),
    awed_wonder: n * energy * joy,
    skeptical_scrutiny: n * unit(d) * (1 - w) * (1 - joy),
    quiet_melancholy: distress * (1 - a) * (1 - w),
    tender_empathy: distress * w * (1 - a),
    holding_back_tears: distress * w * a * (1 - d) * .5,
    apprehensive_fear: distress * energy * (1 - d) * .5,
    flared_anger: distress * energy * (1 + d) * .5,
    steely_focus: e * (.7 + .3 * d),
    sleepy_yawn: f * (1 - .5 * e),
  };
  drives.neutral = unit(1 - Object.values(drives).reduce((a, b) => a + b, 0));
  return drives;
}

export function planFacialExpression(state = {}, seed = state.seed ?? 0) {
  const s = typeof state === 'string' ? { emotion: state } : state;
  const mix = s.blend ?? (s.emotion ? { [s.emotion]: 1 } : appraisal(s));
  const parts = [];
  let total = 0;
  for (const [name, weight] of Object.entries(mix)) {
    if (!Object.hasOwn(scores, name)) throw RangeError('Unknown emotion ' + name);
    if (finite(weight) < 0) throw RangeError('Negative blend weight');
    if (weight > 0) parts.push({ name, weight, score: scores[name] });
    total += weight;
  }
  if (!Number.isFinite(total) || !total) throw RangeError('Expected positive blend weight');
  parts.sort((a, b) => b.weight - a.weight);
  for (const part of parts) part.weight /= total;
  let hash = 2166136261;
  for (const c of String(seed)) hash = Math.imul(hash ^ c.codePointAt(0), 16777619);
  const masking = control(s.masking);
  const mask = masking ? displayPlan(s, seed) : null;
  const pixelHeight = finite(s.pixelHeight ?? 480);
  return { parts, side: hash & 1 ? 1 : -1, stagger: .045 + .06 * ((hash >>> 4) & 255) / 255,
    pixelHeight, key: keyOf(seed, 73), masking, mask, intensity: control(s.intensity ?? 1),
    activeEmotion: parts[0].name, blendedLabel: parts.map(p => p.name).join(' + ') };
}

const opening = new Set(FACIAL_EXPRESSION_KEYS.filter((_, i) => /^(jaw|lips)$/.test(partOf(channels[i]))));
const cues = ['headMicroFreeze', 'gazeAversion', 'gazePitchDeg', 'gazeYawDeg', 'headTiltDeg', 'headNodDeg', 'browBias', 'blinkRateScale'];
const breaths = ['laughPulse', 'laugh', 'laughAir', 'gasp', 'sigh', 'yawn'];
const lerp = (a, b, w) => a + (b - a) * w;

// A smile leaves the face more slowly than anything else, and only a fright or
// a fit of anger wipes it off. `share` is how much of what each corner has lost
// so far still shows.
const SMILE = 1.9;
function linger(now, before, share) {
  const lost = side => Math.max(0, (before.expr_smile_duchenne - now.expr_smile_duchenne) + (before[side] - now[side]));
  const left = lost('expr_smile_social_l'), right = lost('expr_smile_social_r'), both = Math.min(left, right);
  now.expr_smile_duchenne += share * both;
  now.expr_smile_social_l += share * (left - both);
  now.expr_smile_social_r += share * (right - both);
}

// Snapshot 'from' is optional. Only the last sampled frame is needed to
// interrupt a performance, even halfway through an earlier transition.
function evaluate(plan, elapsed, from) {
  const t = Math.max(0, finite(elapsed));
  const { side, key, intensity, masking, activeEmotion, blendedLabel } = plan;
  const expressions = {};
  for (const k of FACIAL_EXPRESSION_KEYS) expressions[k] = 0;
  const breathCue = { laughPulse: 0, laugh: 0, laughAir: 0, gasp: 0, sigh: 0, yawn: 0 };
  const out = { expressions, activeEmotion, blendedLabel, breathCue,
    phase: 'baseline', gazeAversion: 0, headMicroFreeze: 0, gazePitchDeg: 0, gazeYawDeg: 0,
    headTiltDeg: 0, headNodDeg: 0, browBias: 0, blinkRateScale: 1 };
  let release = 0, fade = 0, shut = 0, lidOut = 0, cheekOut = 0, calmExit = 0;
  for (const { name, weight, score } of plan.parts) {
    const rise = ramp(0, score.rise, t);
    shut += weight * ramp(0, Math.min(.35, score.rise), t);
    fade += weight * ramp(.2, score.rise < .4 ? .2 + score.rise : SMILE, t);
    const gentle = score.rise >= .4;
    lidOut += weight * ramp(gentle ? .25 : 0, gentle ? .85 : score.rise, t);
    cheekOut += weight * ramp(gentle ? .55 : 0, gentle ? 1.25 : score.rise, t);
    if (gentle) calmExit += weight;
    const late = ramp(0, score.rise, t - plan.stagger);
    release += weight * rise;
    let envelope = 1, jaw = 1, puff = 1, squeeze, lids, lips, brows, nod = 0;
    const gain = weight * intensity * rise;
    if (laughs[name]) {
      const { pulse, voice, air, gasp, mirth, shut: squint } = sampleLaugh(t, key, laughs[name]);
      breathCue.laughPulse += gain * pulse;
      breathCue.laugh += gain;
      breathCue.laughAir += gain * air;
      if (name === 'belly_laugh') {
        // Corners lead, then cheeks, breath-in with a slight brow lift and open
        // jaw, then lids into the first burst. From the first burst on, the smile
        // stays full while cheeks, lids and jaw ride the bursts and breaths.
        const full = ramp(.2, .58, t);
        envelope = .78 + .14 * full + .08 * Math.min(1, .25 * voice + .85 * pulse);
        squeeze = ramp(.08, .44, t) * Math.min(1, .24 + .56 * voice + .76 * pulse);
        lids = ramp(.2, .54, t) * squint;
        lips = .45 + .35 * voice + .2 * pulse;
        jaw = ramp(.14, .46, t) * Math.min(1, .26 + .52 * voice + .38 * pulse + .12 * gasp);
        brows = gasp * (1 - .8 * voice);
        // Head tips back on the intake and pitches clearly forward as the bursts spill out.
        nod = (4.5 + 7.2 * mirth) * (1 - air) + 2.2 * pulse - 1.1 * gasp;
      } else {
        // Every burst lifts the cheeks and narrows the eyes. The head goes back
        // for the breath and sinks as the air runs out.
        envelope = .68 + .12 * mirth + .2 * pulse;
        squeeze = .35 + .45 * mirth + .9 * pulse;
        lids = squint;
        lips = .45 + .35 * voice + .2 * pulse;
        jaw = .04 + .66 * voice + .3 * pulse + .34 * gasp;
        nod = (3 + 6 * mirth) * (1 - air) + 2.6 * pulse;
      }
    } else if (name === 'sleepy_yawn') {
      const inhale = ramp(.15, 2.2, t);
      jaw = inhale * (1 - ramp(2.65, 4.05, t));
      envelope = (.32 + .68 * inhale) * (1 - ramp(2.85, 4.5, t));
      breathCue.yawn += gain * jaw;
      breathCue.sigh += gain * ramp(2.7, 3.5, t) * (1 - ramp(3.5, 4.5, t));
    } else if (name === 'startled_shock' || name === 'apprehensive_fear' || name === 'awed_wonder') {
      const shock = name === 'startled_shock';
      breathCue.gasp += gain * (shock ? 1 : .48) * (1 - ramp(score.rise, score.rise + .62, t));
      if (shock) jaw = envelope = 1 - .76 * ramp(.34, 1.32, t);
    } else if (name === 'quiet_melancholy' || name === 'fond_exasperation') {
      breathCue.sigh += gain * ramp(.8, 1.6, t) * (1 - ramp(1.6, 3.2, t));
      // Air fills the cheeks, then the sigh empties them.
      puff = 1 - .9 * ramp(1.25, 2.1, t);
    }
    const motion = { jaw, puff, squeeze: squeeze ?? envelope, lids: lids ?? envelope, lips: lips ?? envelope, brows: brows ?? envelope, rest: envelope };
    for (const { index, mirror, trailing, value, part } of score.weights) {
      const target = side < 0 ? mirror : index;
      const onset = trailing ? late : rise;
      expressions[FACIAL_EXPRESSION_KEYS[target]] += weight * intensity * onset * value * motion[part];
    }
    const w = gain * envelope;
    out.gazePitchDeg += w * score.pitch;
    out.gazeYawDeg += w * score.yaw * side;
    out.headTiltDeg += w * score.tilt * side;
    out.headNodDeg += w * (score.nod + nod);
    out.browBias += w * score.bias * side;
    out.blinkRateScale += w * (score.blink - 1);
  }
  if (masking && plan.mask.duration > 0) {
    const m = displayAt(plan.mask, t);
    const gain = intensity * (from ? release : 1);
    const cover = masking * ramp(0, .13, t) * (1 - ramp(plan.mask.releaseAt, plan.mask.duration, t));
    out.phase = m.phase;
    out.gazeAversion = cover * gain * m.gazeAversion;
    out.headMicroFreeze = cover * gain * m.headMicroFreeze;
    for (const k of FACIAL_EXPRESSION_KEYS) expressions[k] = lerp(expressions[k], (m.expressions[k] ?? 0) * gain, cover);
    out.gazePitchDeg = lerp(out.gazePitchDeg, -14 * m.gazeAversion * gain, cover);
    out.gazeYawDeg = lerp(out.gazeYawDeg, side * 8 * m.gazeAversion * gain, cover);
    out.blinkRateScale = lerp(out.blinkRateScale, 1 + gain * (m.blinkRateScale - 1), cover);
    out.headTiltDeg *= 1 - cover * m.headMicroFreeze;
    out.headNodDeg *= 1 - cover * m.headMicroFreeze;
    out.browBias *= 1 - cover;
    for (const k of breaths) breathCue[k] *= 1 - cover;
  }
  const fromLaugh = from && from.breathCue.laugh > .2 && calmExit > 0;
  const glow = fromLaugh ? 1 - ramp(2.8, 5.0, t) : 0;
  if (from && (release < 1 || (fromLaugh && glow > 0))) {
    const carry = 1 - release, ajar = Math.max(0, 1 - shut);
    // At the end of a laugh the jaw closes first, then lids and cheeks ease
    // down to a warm 18-24% afterglow over several seconds with a soft exhale
    // and a brief glance away and back.
    const laughGlow = fromLaugh ? from.breathCue.laugh * Math.min(1, 2.5 * from.expressions.expr_laugh) * ramp(0, .45, t) * glow : 0;
    for (const k of FACIAL_EXPRESSION_KEYS) {
      let keep = opening.has(k) ? ajar : carry;
      if (fromLaugh) {
        if (k === 'expr_lid_tighten') keep = Math.max(carry, 1 - lidOut);
        else if (k === 'expr_laugh') keep = Math.max(carry, 1 - cheekOut);
      }
      expressions[k] += keep * from.expressions[k];
    }
    if (laughGlow) {
      expressions.expr_laugh = Math.max(expressions.expr_laugh, .20 * laughGlow);
      expressions.expr_lid_tighten = Math.max(expressions.expr_lid_tighten, .16 * laughGlow);
    }
    if (release < 1) {
      for (const k of cues) out[k] += carry * (from[k] - (k === 'blinkRateScale' ? 1 : 0));
      for (const k of breaths) breathCue[k] += ajar * from.breathCue[k];
    }
    if (fromLaugh) {
      breathCue.sigh = Math.max(breathCue.sigh, .55 * calmExit * from.breathCue.laugh * ramp(.15, .5, t) * (1 - ramp(.6, 1.35, t)));
      const glance = calmExit * from.breathCue.laugh * ramp(.4, .95, t) * (1 - ramp(1.15, 1.85, t));
      out.gazeYawDeg += side * 11 * glance;
      out.gazePitchDeg -= 4 * glance;
    }
  }
  if (from && (fade < 1 || (fromLaugh && glow > 0))) {
    const share = fromLaugh ? Math.max(1 - fade, .25 * glow) : 1 - fade;
    linger(expressions, from.expressions, share);
  }
  for (const k of FACIAL_EXPRESSION_KEYS) expressions[k] = unit(expressions[k]);
  return out;
}

// Fade fine actions first. Filter the completed pose only once, including
// during transitions, so a change of camera cannot alter future motion.
const subtle = new Set(['lip_pout_bite', 'jaw_clench', 'nostril_flare', 'neck_strain', 'lip_press',
  'chin_frown', 'upper_lip_raise_l', 'upper_lip_raise_r', 'nose_wrinkle', 'dimpler_smirk_l',
  'dimpler_smirk_r', 'lid_tighten', 'lip_roll', 'lower_lip_depress', 'cheek_puff_l', 'cheek_puff_r'].map(key => 'expr_' + key));

function visibility(frame, pixelHeight) {
  const height = finite(pixelHeight);
  if (height >= 350) return frame;
  const visible = ramp(24, 105, height);
  const detail = visible * (.15 + .85 * ramp(80, 350, height));
  for (const key of FACIAL_EXPRESSION_KEYS) frame.expressions[key] *= subtle.has(key) ? detail : visible;
  return frame;
}

export function sampleFacialExpression(plan, elapsed, pixelHeight = plan.pixelHeight) {
  return visibility(evaluate(plan, elapsed), pixelHeight);
}

export function createFacialExpressionEngine(initial = {}, seed = initial.seed ?? 0) {
  let plan = planFacialExpression(initial, seed), from, time = 0, correction = 0;
  const current = () => evaluate(plan, Math.round(time * 1e9) / 1e9, from);
  const sample = (pixelHeight = plan.pixelHeight) => visibility(current(), pixelHeight);
  return {
    sample,
    setState(next, pixelHeight) {
      const target = planFacialExpression(next, next.seed ?? seed);
      from = current();
      plan = target;
      time = correction = 0;
      return sample(pixelHeight);
    },
    step(dt, pixelHeight) {
      if (finite(dt) < 0) throw RangeError('Expected nonnegative seconds');
      // Keep fractional time across frames. Round only the observation.
      const add = dt - correction, sum = time + add;
      correction = (sum - time) - add;
      time = sum;
      return sample(pixelHeight);
    },
  };
}
