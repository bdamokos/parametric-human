import assert from 'node:assert/strict';
import test from 'node:test';
import { planRecovery, sampleBreathing as sample, sampleRecovery, stepBreathing as step } from '../src/solvers/breathing.mjs';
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

test('after an effort breath and heart settle quickly at first and then slowly', () => {
  const plan = planRecovery({ at: 10 }), at = t => sampleRecovery(plan, 10 + t);
  const rest = sample(0), work = sample(0, { exertion: 1 });
  for (const key of ['breathsPerMinute', 'beatsPerMinute']) {
    near(at(-5)[key], work[key]);
    near(at(0)[key], work[key]);
    // What is left of it, second by second. Each half minute takes away less than the one before.
    const left = t => (at(t)[key] - rest[key]) / (work[key] - rest[key]);
    let fall = Infinity;
    for (let t = 30; t <= 600; t += 30) {
      const now = left(t - 30) - left(t);
      assert.ok(now > 0 && now < fall, key + ' at ' + t);
      fall = now;
    }
    assert.ok(left(600) < .06);
  }
  // Measured: down to 1/e after 125 s for the breath and 66 s for the heart.
  const down = key => { let t = 0; while (at(t)[key] - rest[key] > (work[key] - rest[key]) / Math.E) t++; return t; };
  assert.ok(Math.abs(down('breathsPerMinute') - 125) < 10 && Math.abs(down('beatsPerMinute') - 66) < 6);
  // The shoulders and the chest take part less and less, the mouth closes.
  const most = (key, from, get = f => f[key]) => Math.max(...Array.from({ length: 200 }, (_, i) => get(at(from + i / 10))).filter(Number.isFinite));
  assert.ok(most('lift', 0) > 1.5 * most('lift', 150) && most('lift', 150) > most('lift', 700));
  const jaw = f => f.morphs.expr_jaw_drop;
  assert.ok(most('', 0, jaw) > .2 && most('', 700, f => f.sigh ? 0 : jaw(f)) === 0);
  // A spent body hangs forward and stands up again. A breath in straightens it a
  // little: by much more, the whole trunk pumps back and forth 30 times a minute.
  const slumps = Array.from({ length: 60 }, (_, i) => at(i / 10).slump);
  assert.ok(Math.max(...slumps) > .8 && Math.min(...slumps) > .7 && Math.min(...slumps) < .85 && at(200).slump < .15 && at(600).slump === 0, slumps.map(x => x.toFixed(2)).join());
});

test('recovery is the same from any second, without a step in a breath', () => {
  const plan = planRecovery({ seed: 'ada' }), all = [...plan.breaths];
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan);
  assert.deepEqual(sampleRecovery(plan, 77.7), sampleRecovery(planRecovery({ seed: 'ada' }), 77.7));
  assert.notDeepEqual(all, planRecovery({ seed: 'bo' }).breaths);
  for (const [from, to] of [[-3, 60], [plan.end - 8, plan.end + 8]]) {
    let last = sampleRecovery(plan, from);
    for (let t = from; t < to; t += .005) {
      const now = sampleRecovery(plan, t);
      for (const key of ['lift', 'chest', 'abdomen']) assert.ok(Math.abs(now[key] - last[key]) < 2e-4, key + ' at ' + t.toFixed(3));
      last = now;
    }
  }
});

test('deep breaths come between the others once the worst is over, and fewer as it calms', () => {
  const { breaths, end } = planRecovery({ seed: 4 }), sighs = breaths.filter(b => b.sigh), usual = breaths.filter(b => !b.sigh);
  assert.ok(sighs.length >= 5 && sighs[0].start > 10);
  for (const s of sighs) assert.ok(s.size > 1.2 && s.seconds > 1.3 * usual.find(b => b.start > s.start - 6).seconds);
  assert.ok(sighs.filter(b => b.start < end / 2).length > sighs.length / 2);
  assert.equal(planRecovery({ sighs: 0 }).breaths.filter(b => b.sigh).length, 0);
});

test('fitness and effort say how long it takes', () => {
  const end = options => planRecovery(options).end;
  assert.ok(end({ fitness: 1 }) < .6 * end({}) && end({ fitness: 0 }) > 1.4 * end({}));
  assert.ok(end({ exertion: .3 }) < end({ exertion: .8 }) && end({ exertion: 0 }) < 6);
  for (const wrong of [{ exertion: 2 }, { fitness: -1 }, { sighs: NaN }, { at: Infinity }]) assert.throws(() => planRecovery(wrong));
});
