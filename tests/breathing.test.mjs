import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleBreathing as sample, stepBreathing as step } from '../src/solvers/breathing.mjs';
import { planFacialExpression, sampleFacialExpression } from '../src/solvers/facial-expression.mjs';

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-12, x + ' vs ' + y);

test('a breath has a delayed rib motion, a longer exhale and a quiet pause', () => {
  const cycle = 60 / sample(0).breathsPerMinute;
  const at = phase => sample(phase * cycle);
  const mid = at(.38);
  assert.ok(mid.inflation > .99 && mid.abdomen > mid.chest && mid.chest > 0);
  assert.ok(at(.41).chest > mid.chest && at(.41).abdomen < mid.abdomen);
  assert.ok(at(.6).inflation > at(.16).inflation);
  assert.equal(at(.97).inflation, 0);
  for (const key of ['inflation', 'abdomen', 'lift', 'chest']) {
    near(at(-.1)[key], at(.9)[key]);
    near(at(.28)[key], at(3.28)[key]);
    near(at(1)[key], at(0)[key]);
  }
  assert.ok(sample(0, { pulsePhase: .09 }).pulse > .99);
  assert.equal(sample(0, { pulsePhase: .4 }).pulse, 0);
});

test('exertion quickens and deepens the breath, and the chest takes a larger share of it', () => {
  const at = exertion => sample(0, { exertion, breathPhase: .43 });
  const a = at(0), b = at(1);
  assert.ok(b.breathsPerMinute > 2 * a.breathsPerMinute && b.beatsPerMinute > a.beatsPerMinute);
  assert.ok(b.chest > b.abdomen && b.chest > 2 * a.chest && b.lift > a.lift);
  let belly = 0;
  for (let i = 0; i <= 10; i++) {
    const { abdomen } = at(i / 10);
    assert.ok(abdomen > belly, 'the belly moves less at ' + i / 10);
    belly = abdomen;
  }
  assert.ok(b.chest + b.abdomen > 2.8 * (a.chest + a.abdomen) && b.chest + b.abdomen < 4 * (a.chest + a.abdomen));
  assert.deepEqual(at(5), b);
  assert.ok(sample(0, { arousal: 1 }).beatsPerMinute > a.beatsPerMinute);
});

test('a tempo ramp integrates both rhythms without a phase jump or frame dependency', () => {
  const first = Object.freeze(sample(17));
  const once = step(first, .8, { exertion: 1 });
  let many = first;
  for (let i = 1; i <= 8; i++) many = step(many, .1, { exertion: i / 8 });
  for (const key of Object.keys(once)) near(many[key], once[key]);
  near(step(first, 0, { exertion: 1 }).phase, first.phase);
  near(step(first, .47).phase, sample(17.47).phase);
  near(step(first, .47).pulsePhase, sample(17.47).pulsePhase);
  for (const invalid of [-1, NaN, Infinity]) assert.throws(() => step(first, invalid));
  assert.throws(() => sample(NaN));
  assert.throws(() => sample(0, { breathCue: { gasp: NaN } }));
});

// From rest to work and back: the rate is that of the moment, however late the
// change comes and wherever a scene is entered.
test('breath and pulse keep their pace while exertion changes, in any order of seconds', () => {
  const timeline = [{ at: 600, value: 0 }, { at: 605, value: 1 }, { at: 640, value: 1 }, { at: 700, value: 0 }], change = t => Math.max(0, Math.min(1, (t - 600) / 5, (700 - t) / 60));
  for (const exertion of [timeline, change]) for (const [phase, rate] of [['phase', 'breathsPerMinute'], ['pulsePhase', 'beatsPerMinute']]) {
    const played = Array.from({ length: 1301 }, (_, i) => sample(590 + i / 10, { exertion }));
    for (let i = 1; i < played.length; i++) {
      const [a, b] = [played[i - 1], played[i]], turns = b[phase] - a[phase], perMinute = 600 * (turns - Math.floor(turns)), expected = (a[rate] + b[rate]) / 2;
      assert.ok(Math.abs(perMinute - expected) < 1.5, `${phase} at ${perMinute} instead of ${expected} a minute, ${590 + i / 10} s`);
    }
    // A fresh copy knows nothing of what came before.
    const fresh = Array.isArray(exertion) ? structuredClone(exertion) : t => change(t);
    for (const i of [1200, 40, 777]) assert.deepEqual(sample(590 + i / 10, { exertion: fresh }), played[i]);
  }
  for (const t of [-3.7, 0, 12.3, 1e4]) {
    const now = sample(t, { exertion: .4, arousal: .2 });
    // Constant levels come out of the plain product, to the last bit.
    const turns = t * (now.breathsPerMinute / 60);
    assert.equal(now.phase, turns - Math.floor(turns));
    for (const state of [{ exertion: () => .4, arousal: .2 }, { exertion: [{ at: 5, value: .4 }], arousal: () => .2 }, { exertion: .4, arousal: [{ at: 0, value: .2 }, { at: 9, value: .2 }] }]) {
      const turn = Math.abs(sample(t, state).phase - now.phase);
      assert.ok(Math.min(turn, 1 - turn) < 1e-8, `off by ${turn} at ${t}`);
    }
  }
  assert.throws(() => sample(1, { exertion: [{ at: 3, value: 0 }, { at: 2, value: 1 }] }), /order/);
  assert.throws(() => sample(1, { exertion: [] }), RangeError);
  assert.throws(() => sample(1e9, { exertion: change }), /timeline/);
  assert.ok(Number.isFinite(sample(1e9, { exertion: timeline }).phase));
});

test('the expression engine can interrupt a breath with a gasp, yawn, sigh or laugh', () => {
  const cue = (name, t) => sampleFacialExpression(planFacialExpression(name), t).breathCue;
  const peak = sample(0, { breathPhase: .38 });
  for (const breathCue of [cue('startled_shock', .15), cue('sleepy_yawn', 2.45)]) {
    const intake = sample(0, { breathCue });
    near(intake.abdomen, peak.abdomen);
    assert.ok(intake.chest > 0);
  }
  const exhale = breathCue => sample(0, { breathPhase: .38, breathCue }).inflation;
  near(exhale(cue('sleepy_yawn', 3.5)), 0);
  assert.ok(exhale(cue('belly_laugh', .72)) < peak.inflation);
});
