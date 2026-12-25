import test from 'node:test';
import assert from 'node:assert/strict';
import { contract } from 'parametric-human';
import {
  FACIAL_EXPRESSION_KEYS as keys, FACIAL_EMOTIONS as names, createFacialExpressionEngine as create,
  planFacialExpression as plan, sampleFacialExpression as sample,
} from 'parametric-human/solvers/facial-expression';

const frame = (state, t = 2.45, seed = 13) => sample(plan(state, seed), t);
const between = (x, lo, hi) => assert.ok(x >= lo && x <= hi, String(x));
const near = (a, b) => between(Math.abs(a - b), 0, 1e-12);
function check(f) {
  assert.deepEqual(Object.keys(f.expressions), keys);
  for (const x of [...Object.values(f.expressions), ...Object.values(f.breathCue)]) between(x, 0, 1);
  for (const x of [f.gazePitchDeg, f.gazeYawDeg, f.headTiltDeg, f.headNodDeg]) between(x, -25, 25);
  between(f.browBias, -1, 1);
  between(f.blinkRateScale, .1, 2);
}

test('all engine channels are present on the bases, active and neutral at rest', () => {
  for (const name of keys) assert.ok(contract.targets.expression.includes(name), name);
  assert.equal(new Set(keys).size, 27);
  assert.ok(Object.values(frame({}).expressions).every(x => x === 0));
  const vectors = names.map(name => frame(name, name === 'startled_shock' ? .15 : 2.45).expressions);
  const reachable = [...vectors, ...names.flatMap(name => [frame(name, 2.45, 12), frame(name, 1.1)].map(f => f.expressions))];
  for (const key of keys) assert.ok(reachable.some(v => v[key] > .08), key);
  assert.ok(names.length >= 22);
  vectors.forEach((v, i) => {
    for (let j = 0; j < i; j++) {
      const distance = Math.hypot(...keys.map(k => v[k] - vectors[j][k]));
      assert.ok(distance > .19, names[i] + ' indistinguishable from ' + names[j]);
    }
  });
});

test('performances stay within everyday acting at every instant', () => {
  // Additive channels can each look modest and still stack into a caricature.
  // Bound the sums that move the same tissue, at full intensity.
  for (const name of names) {
    const p = plan(name, 13);
    for (let t = 0; t < 5; t += .05) {
      const f = sample(p, t), e = key => f.expressions['expr_' + key];
      const corner = side => e('smile_duchenne') + e('smile_social_' + side) + e('dimpler_smirk_' + side);
      const label = name + ' at ' + t.toFixed(2);
      assert.ok(Math.max(corner('l'), corner('r')) < 1.15, label + ' corners');
      assert.ok(e('brow_raise') + e('inner_brow_raise') < 1.2, label + ' brows');
      assert.ok(e('jaw_drop') + .25 * e('lip_part') < (name === 'sleepy_yawn' ? .95 : .62), label + ' jaw');
      assert.ok(Math.abs(f.headTiltDeg) < 8 && Math.abs(f.headNodDeg) < 8, label + ' head');
    }
  }
});

test('raised brows lift their inner ends too, unless the face means to frown', () => {
  for (const name of names) {
    const e = frame(name, name === 'startled_shock' ? .15 : 2.45).expressions;
    if (e.expr_brow_raise > .15 && !e.expr_brow_furrow) assert.ok(e.expr_inner_brow_raise > .7 * e.expr_brow_raise, name);
  }
});

test('appraisal varies continuously through neutral and separates distress by dominance', () => {
  const high = { valence: -1, arousal: 1 };
  assert.equal(frame({ ...high, dominance: -1 }).activeEmotion, 'apprehensive_fear');
  assert.equal(frame({ ...high, dominance: 1 }).activeEmotion, 'flared_anger');
  assert.equal(frame({ valence: 1, socialWarmth: 1 }).activeEmotion, 'warm_affection');
  assert.equal(frame({ valence: -1, socialWarmth: 1 }).activeEmotion, 'tender_empathy');
  assert.equal(frame({ novelty: 1, arousal: 1 }).activeEmotion, 'startled_shock');
  assert.equal(frame({ fatigue: 1 }).activeEmotion, 'sleepy_yawn');
  assert.equal(frame({ effort: 1 }).activeEmotion, 'steely_focus');
  assert.ok(frame({ arousal: 1 }).expressions.expr_brow_raise > .2);
  for (const valence of [-1e-6, 1e-6]) {
    const peak = Math.max(...Object.values(frame({ valence }).expressions));
    between(peak, 1e-8, 1e-6);
  }
});

test('compound scores and normalized custom blends preserve mixed signals', () => {
  const b = frame('bittersweet').expressions;
  assert.ok(b.expr_smile_duchenne > .4 && b.expr_inner_brow_raise > .5);
  const n = frame('nervous_laughter');
  assert.ok(n.expressions.expr_lip_stretch > .1 && n.breathCue.laugh === 1);
  const a = frame('fond_exasperation');
  assert.ok(a.gazePitchDeg > 8 && a.expressions.expr_brow_furrow > .15);
  const mixed = frame({ blend: { contentment: 3, disgust_cringe: 1 } }, .75);
  assert.equal(mixed.activeEmotion, 'contentment');
  assert.equal(mixed.blendedLabel, 'contentment + disgust_cringe');
  const happy = frame('contentment', .75), cringe = frame('disgust_cringe', .75);
  for (const k of keys) near(mixed.expressions[k], .75 * happy.expressions[k] + .25 * cringe.expressions[k]);
  near(mixed.headTiltDeg, .75 * happy.headTiltDeg + .25 * cringe.headTiltDeg);
});

test('150 ms shock and gasp decay while slower expressions are still arriving', () => {
  const startle = frame('startled_shock', .15);
  for (const key of ['brow_raise', 'inner_brow_raise', 'upper_lid_raise', 'jaw_drop']) {
    assert.ok(startle.expressions['expr_' + key] > .35);
  }
  assert.equal(startle.breathCue.gasp, 1);
  assert.equal(frame('startled_shock', 1).breathCue.gasp, 0);
  assert.ok(frame('startled_shock', 1.4).expressions.expr_jaw_drop < .25);
  for (const name of ['quiet_melancholy', 'contentment']) {
    const peak = t => Math.max(...Object.values(frame(name, t).expressions));
    assert.ok(peak(.15) < .02 && peak(1.2) < peak(2) && peak(2) > .3);
  }
});

test('the seed mirrors the leading corner, brow and head motion, with a delayed opposite side', () => {
  const sides = new Set();
  for (let seed = 0; seed < 8; seed++) {
    const q = frame('curious_quirk', 1, seed);
    sides.add(Math.sign(q.browBias));
    assert.ok(Math.abs(q.browBias) > .9 && q.headTiltDeg * q.browBias > 0);
    const lead = q.browBias > 0 ? 'l' : 'r', trail = lead === 'l' ? 'r' : 'l';
    const smirk = frame('amused_smirk', .04, seed).expressions;
    assert.ok(smirk['expr_dimpler_smirk_' + lead] > 0 && smirk['expr_smile_social_' + lead] > 0);
    assert.equal(smirk['expr_smile_social_' + trail], 0);
    assert.ok(frame('amused_smirk', .4, seed).expressions['expr_smile_social_' + trail] > 0);
  }
  assert.equal(sides.size, 2);
});

// A laugh that beats on evenly, without a breath or in the jaw alone looks like a
// machine.
test('a laugh comes in groups of bursts, each on one breath, and every burst carries the whole face', () => {
  for (const name of ['belly_laugh', 'nervous_laughter']) for (const seed of [2, 7]) {
    const p = plan(name, seed), laugh = Array.from({ length: 1201 }, (_, i) => sample(p, i / 100));
    const pulse = laugh.map(f => f.breathCue.laughPulse), air = laugh.map(f => f.breathCue.laughAir);
    const peaks = pulse.flatMap((x, i) => i > 40 && x > .02 && x > pulse[i - 1] && x >= pulse[i + 1] ? [i] : []);
    const gaps = peaks.slice(1).map((i, n) => i - peaks[n]), breaths = gaps.filter(gap => gap > 40);
    for (const gap of gaps) assert.ok(gap >= 12 && gap <= 28 || gap > 40, gap + ' ms / 10 between bursts');
    const beats = gaps.filter(gap => gap <= 28);
    assert.ok(Math.max(...beats) > 1.25 * Math.min(...beats), 'even beats: ' + beats);
    between(breaths.length, 4, 6);
    peaks.slice(1).forEach((i, n) => {
      if (gaps[n] > 40) return assert.ok(air[i] > air[peaks[n]] + .4, 'a new breath');
      assert.ok(air[i] < air[peaks[n]], 'the air runs out');
      const trough = pulse.indexOf(Math.min(...pulse.slice(peaks[n], i)), peaks[n]), loud = laugh[i], soft = laugh[trough];
      for (const key of ['jaw_drop', 'smile_duchenne', name === 'belly_laugh' ? 'laugh' : 'lip_part']) assert.ok(loud.expressions['expr_' + key] > soft.expressions['expr_' + key], key);
      if (name === 'belly_laugh') assert.ok(loud.expressions.expr_laugh > 1.1 * soft.expressions.expr_laugh, 'cheeks and eyes tighten with every burst');
      assert.ok(loud.headNodDeg > soft.headNodDeg);
    });
  }
});

test('a smile stays on the face for a while after a laugh, but not through a fright', () => {
  const after = (mood, t) => {
    const e = create('belly_laugh', 3);
    e.step(1.5);
    e.setState(mood);
    return e.step(t).expressions;
  };
  for (const mood of ['neutral', 'amused_smirk', 'quiet_melancholy']) {
    const { expr_smile_duchenne: smile, expr_smile_social_l: l, expr_smile_social_r: r, expr_jaw_drop: jaw } = after(mood, .6);
    assert.ok(smile + Math.min(l, r) > .5 && smile + Math.max(l, r) < 1.15, mood);
    assert.ok(jaw < .02, mood);
  }
  assert.ok(after('startled_shock', .4).expr_smile_duchenne < .1);
  const glow = after('neutral', 2);
  assert.ok(glow.expr_smile_duchenne > .15 && glow.expr_smile_duchenne < .35 && glow.expr_jaw_drop === 0, JSON.stringify(glow));
  assert.equal(after('neutral', 5.5).expr_smile_duchenne, 0);
});

test('a single 4.5 second yawn inhales, holds, sighs and closes', () => {
  const yawn = t => frame('sleepy_yawn', t);
  const jaw = t => yawn(t).expressions.expr_jaw_drop;
  assert.ok(jaw(.2) < jaw(1) && jaw(1) < jaw(2) && jaw(2) < jaw(2.4));
  assert.equal(jaw(2.4), jaw(2.6));
  assert.ok(jaw(2.4) > .8 && yawn(2.4).expressions.expr_lid_tighten > .8);
  near(yawn(1.3).breathCue.yawn, jaw(1.3) / jaw(2.4));
  assert.ok(jaw(3.5) < .5 && yawn(3.5).breathCue.sigh === 1);
  assert.ok(Object.values(yawn(4.5).expressions).every(x => x === 0));
  assert.deepEqual(yawn(4.5), yawn(10));
});

test('a partial mask blends continuously and releases to the underlying performance', () => {
  const state = { emotion: 'apprehensive_fear', discomfort: .76 };
  const full = plan({ ...state, masking: 1 }, 13);
  const t = 1.55;
  const masked = sample(full, t), base = frame(state, t), half = frame({ ...state, masking: .5 }, t);
  assert.ok(masked.expressions.expr_smile_social_l > 0);
  for (const k of keys) {
    near(half.expressions[k], (base.expressions[k] + masked.expressions[k]) / 2);
  }
  assert.deepEqual(sample(full, 5), frame(state, 5));
  assert.deepEqual(frame({ ...state, masking: 1, discomfort: 0 }, t), base);
});

test('irregular steps equal absolute samples even across interrupted fades', () => {
  const initial = { emotion: 'belly_laugh', masking: .43 };
  const a = create(initial, 'stable'), b = create(initial, 'stable');
  for (let i = 0; i < 60; i++) b.step(1 / 60);
  assert.deepEqual(a.step(1), b.sample());
  assert.deepEqual(a.sample(), frame(initial, 1, 'stable'));
  for (const name of ['sleepy_yawn', 'startled_shock', 'bittersweet', 'neutral']) {
    const before = a.sample();
    const first = a.setState(name);
    b.setState(name);
    for (const key of ['expressions', 'breathCue', 'headNodDeg', 'blinkRateScale']) assert.deepEqual(first[key], before[key]);
    for (const dt of [.013, .001, .042, .027]) b.step(dt);
    assert.deepEqual(a.step(.083), b.sample());
    check(a.sample());
  }
  assert.deepEqual(a.step(2), frame('neutral'));
});

test('all outputs stay finite and bounded through seeded appraisals and repeated state changes', () => {
  const e = create();
  for (let i = 0; i < 160; i++) {
    const x = n => (Math.sin(i + n * 2.7) + 1) / 2;
    e.setState(i < names.length ? names[i] : { valence: x(0) * 2 - 1, arousal: x(1),
      dominance: x(2) * 2 - 1, socialWarmth: x(3), effort: x(4), novelty: x(5), fatigue: x(6),
      masking: x(7), seed: i, intensity: x(8) * 1.4 });
    for (const dt of [0, .045, .12, .5, 1, .95, .7, 1.5]) check(e.step(dt));
  }
  for (const invalid of ['missing', { blend: {} }, { blend: { neutral: -1 } }, { intensity: NaN }, { effort: Infinity }]) {
    assert.throws(() => plan(invalid));
  }
  for (const invalid of [-1, Infinity, NaN]) assert.throws(() => e.step(invalid));
});

const event = { emotion: 'neutral', masking: 1, discomfort: .8, politeness: .95,
  stiffness: .9, cognitiveLoad: .68, familiarity: .12, seed: 18 };

test('display rules leak asymmetrically, cover the reaction and return to the original score', () => {
  const p = plan(event), m = p.mask;
  const phases = new Set();
  for (let t = 0; t < 4; t += .005) phases.add(sample(p, t).phase);
  assert.deepEqual([...phases], ['baseline', 'micro_freeze', 'asymmetric_leak', 'polite_mask',
    'gaze_drop_and_blink_suppress', 'tension_release', 'reset']);
  for (const boundary of [0, m.leakAt, m.maskAt, m.gazeAt, m.releaseAt, m.resetAt, m.duration]) {
    const values = t => {
      const f = sample(p, t);
      return [...Object.values(f.expressions), f.headMicroFreeze, f.gazeAversion, f.blinkRateScale];
    };
    const before = values(boundary - 1e-6);
    values(boundary + 1e-6).forEach((value, i) => between(Math.abs(value - before[i]), 0, .0001));
  }
  const first = sample(p, m.leakAt + .2 * m.stagger).expressions;
  const [l, r] = [first.expr_upper_lip_raise_l, first.expr_upper_lip_raise_r];
  assert.ok(m.leadLeft ? l > 0 && !r : r > 0 && !l);
  assert.equal(first.expr_inner_brow_raise, 0);
  const covered = sample(p, m.gazeAt + .4);
  assert.ok(covered.gazeAversion > 0 && covered.blinkRateScale < 1);
  assert.equal(covered.expressions.expr_smile_duchenne, 0);
  assert.ok(covered.expressions.expr_smile_social_l > .1);
  for (const change of [{ stopped: true }, { discomfort: 1 }, { politeness: 0 }]) {
    assert.equal(sample(plan({ ...event, ...change }), 1.65).expressions.expr_smile_social_l, 0);
  }
  assert.deepEqual(sample(p, 4), sample(plan('neutral'), 4));
});

test('projected height fades every channel and preserves interruption and cue timing', () => {
  for (const emotion of names) {
    const p = plan({ emotion, masking: .25, discomfort: .5 });
    const close = sample(p, .85, 480), far = sample(p, .85, 24), mid = sample(p, .85, 75);
    for (const key of keys) {
      assert.equal(far.expressions[key], 0);
      between(mid.expressions[key], 0, close.expressions[key]);
    }
    const cues = ({ expressions, ...rest }) => rest;
    assert.deepEqual(cues(close), cues(far));
  }
  const a = create(event), b = create(event);
  a.step(.48, 10);
  b.step(.48, 580);
  a.setState('belly_laugh', 10);
  b.setState('belly_laugh');
  assert.deepEqual(a.step(.03, 520), b.step(.03, 520));
  assert.throws(() => plan({ ...event, cause: 'unknown' }), /cause/);
  assert.throws(() => sample(plan(event), .2, Infinity), /finite/);
});

test('the chosen cause biases the leading facial region', () => {
  const peak = cause => {
    const p = plan({ ...event, cause });
    return sample(p, p.mask.leakAt + .25).expressions;
  };
  assert.ok(peak('revulsion').expr_nostril_flare > peak('worry').expr_nostril_flare);
  assert.ok(peak('worry').expr_inner_brow_raise > peak('disagree').expr_inner_brow_raise);
  assert.ok(peak('bite_back').expr_lip_press > peak('mixed').expr_lip_press);
  assert.ok(peak('disagree').expr_chin_frown > peak('revulsion').expr_chin_frown);
});
