import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, createGazeDriver } from 'parametric-human';
import { planFootsteps, evaluateLocomotionPose } from 'parametric-human/solvers';
import { loadHuman } from 'parametric-human/node';
import contract from '../src/contract-data.mjs';
import { eyeShape, IOR } from '../src/optics/anatomy.mjs';
import { sampleEyeLife } from '../src/solvers/portrait-attention.mjs';
import {
  gazeAnatomyOf, createOcularGaze, ocularLimits, saccadeMainSequence, planGazeShifts, planInspection, planReading, pupilDiameter,
  pupilSizeFor, sampleOcularGaze, samplePupil,
} from '../src/solvers/ocular-gaze.mjs';
import { sight } from './support/sight.mjs';

const { eyeAim } = contract.pose;
const DEG = Math.PI / 180;
// Eye midpoint of the default anatomy, standing at the origin.
const EYE = [0, 1.6383, .0997];
const ahead = (yaw, pitch, distance, from = EYE) => [
  from[0] + distance * Math.cos(pitch * DEG) * Math.sin(yaw * DEG),
  from[1] - distance * Math.sin(pitch * DEG),
  from[2] + distance * Math.cos(pitch * DEG) * Math.cos(yaw * DEG)];
const quiet = { spontaneousBlinks: false, microsaccades: false };

function trace(plan, from, to, dt = .001, motion) {
  const frames = [];
  for (let t = from; t <= to + 1e-9; t += dt) frames.push({ t, ...sampleOcularGaze(plan, t, motion) });
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i];
    const g = Math.hypot(b.gaze.yaw - a.gaze.yaw, b.gaze.pitch - a.gaze.pitch) / dt;
    const e = Math.hypot(b.eyes.yaw - a.eyes.yaw, b.eyes.pitch - a.eyes.pitch) / dt;
    const h = Math.hypot(b.head.yaw - a.head.yaw, b.head.pitch - a.head.pitch) / dt;
    Object.assign(b, { gazeSpeed: g, eyeSpeed: e, headSpeed: h });
  }
  frames[0].gazeSpeed = frames[0].eyeSpeed = frames[0].headSpeed = 0;
  return frames;
}

// Catches a profile or duration law that leaves the published main sequence
// (Carpenter 1988 durations; Bahill et al. 1975 / Baloh et al. 1975 peaks).
test('saccades follow the main sequence with a fast rise and longer deceleration', () => {
  const peaks = { 2: [70, 200], 5: [150, 320], 10: [250, 450], 20: [380, 620], 30: [430, 700] };
  for (const [amplitude, [lo, hi]] of Object.entries(peaks)) {
    const plan = planGazeShifts({ ...quiet, headRecruitment: 0, shifts: [{ t: 0, latency: .05, target: ahead(+amplitude, 0, 3) }] });
    const frames = trace(plan, .04, .25, .0002);
    const moving = frames.filter(f => f.gazeSpeed > 30 && f.t < plan.events[0].onset + plan.events[0].primary + .002);
    const duration = moving.at(-1).t - moving[0].t;
    const peak = Math.max(...moving.map(f => f.gazeSpeed));
    const carpenter = .021 + .0022 * amplitude;
    assert.ok(Math.abs(duration - carpenter) < .3 * carpenter, `${amplitude}°: ${duration} s`);
    assert.ok(peak > lo && peak < hi, `${amplitude}°: peak ${peak} deg/s`);
    if (amplitude >= 20) {
      const at = moving.find(f => f.gazeSpeed === peak).t - moving[0].t;
      assert.ok(at < .45 * duration, `${amplitude}°: peak at ${at / duration} of the movement`);
    }
  }
  // Saturation: doubling a large amplitude adds little peak velocity.
  assert.ok(saccadeMainSequence(60).peakVelocity < 1.15 * saccadeMainSequence(40).peakVelocity);
  assert.ok(saccadeMainSequence(60).peakVelocity < 750);
});

// Catches a model that lands large saccades exactly or never corrects them.
test('large saccades undershoot by about a tenth and a corrective saccade follows', () => {
  for (const seed of [1, 2, 3, 4]) {
    const plan = planGazeShifts({ ...quiet, seed, headRecruitment: 0, shifts: [{ t: 0, latency: .1, target: ahead(30, 0, 3) }] });
    const e = plan.events[0];
    const landed = sampleOcularGaze(plan, e.onset + e.primary + .01).gaze.yaw;
    assert.ok(landed > 30 * .8 && landed < 30 * .97, 'primary landed at ' + landed);
    const gap = e.correctAt - (e.onset + e.primary);
    assert.ok(gap > .08 && gap < .25, 'intersaccadic interval ' + gap);
    assert.ok(Math.abs(sampleOcularGaze(plan, e.end + .05).gaze.yaw - 30) < .2);
  }
  const small = planGazeShifts({ ...quiet, shifts: [{ t: 0, target: ahead(2, 0, 3) }] });
  assert.equal(small.events[0].undershoot, 0);
});

// Catches the head leading, moving as fast as the eyes, or gaze being
// dragged along by the head after landing (no VOR during catch-up).
test('eyes lead, the head follows slowly and gaze holds the target while the eyes recentre', () => {
  for (const [yaw, pitch] of [[40, 0], [-40, 0], [30, -25], [-35, 20]]) {
    const target = ahead(yaw, pitch, 1.6);
    const plan = planGazeShifts({ ...quiet, shifts: [{ t: .1, target }] });
    const frames = trace(plan, 0, 1.4);
    const eyeOnset = frames.find(f => f.eyeSpeed > 20).t, headOnset = frames.find(f => f.headSpeed > 5).t;
    assert.ok(headOnset - eyeOnset > .015 && headOnset - eyeOnset < .12, `head starts ${headOnset - eyeOnset} s after the eyes`);
    const eyePeak = Math.max(...frames.map(f => f.eyeSpeed)), headPeak = Math.max(...frames.map(f => f.headSpeed));
    assert.ok(headPeak < .45 * eyePeak, `head ${headPeak} vs eye ${eyePeak} deg/s`);
    assert.ok(headPeak > 40 && headPeak < 300, 'head peak ' + headPeak);
    const end = plan.events[0].end;
    const after = frames.filter(f => f.t > end + .01);
    const turning = after.filter(f => f.headSpeed > 10);
    assert.ok(turning.length > 30, 'head still turning after gaze lands');
    for (const f of after) {
      const [ty, tp] = [Math.atan2(target[0] - f.eyePosition[0], target[2] - f.eyePosition[2]) / DEG,
        -Math.asin((target[1] - f.eyePosition[1]) / Math.hypot(...target.map((v, i) => v - f.eyePosition[i]))) / DEG];
      assert.ok(Math.hypot(f.gaze.yaw - ty, f.gaze.pitch - tp) < .3, `gaze slips at ${f.t}`);
    }
    const peakEye = Math.max(...frames.map(f => Math.hypot(f.eyes.yaw, f.eyes.pitch)));
    const final = Math.hypot(frames.at(-1).eyes.yaw, frames.at(-1).eyes.pitch);
    assert.ok(final < peakEye - 8, `eyes recentre from ${peakEye} to ${final}`);
  }
  // Inside the eye-only range the head stays still.
  const small = planGazeShifts({ ...quiet, shifts: [{ t: 0, target: ahead(10, 0, 2) }] });
  assert.ok(trace(small, 0, 1, .005).every(f => Math.abs(f.head.yaw) < 1e-9));
});

// Catches eye angles the rig would clip, including degenerate targets.
test('eye-in-head angles stay within the contract limits for any target', () => {
  assert.deepEqual({ ...ocularLimits.eyeAim }, contract.pose.eyeAim);
  assert.deepEqual({ ...ocularLimits.headAim }, contract.pose.headAim);
  assert.equal(ocularLimits.neckShare, contract.pose.headShares.neck_01);
  const targets = [ahead(90, 0, 1), ahead(-170, 0, 1), ahead(0, -80, 1), ahead(0, 85, 1), ahead(60, 40, .3), EYE, [0, 1.6, -2]];
  const plan = planGazeShifts({ ...quiet, shifts: targets.map((target, i) => ({ t: i * .9, target })) });
  for (let t = 0; t < 8; t += .004) {
    const { eyes, pose, head } = sampleOcularGaze(plan, t);
    assert.ok(Math.abs(eyes.yaw) <= eyeAim.yaw + 1e-9 && eyes.pitch >= -eyeAim.up - 1e-9 && eyes.pitch <= eyeAim.down + 1e-9);
    assert.ok([eyes.yaw, eyes.pitch, head.yaw, head.pitch, ...pose.gaze, pose.morphs.blink].every(Number.isFinite), 'NaN at ' + t);
  }
  // A repeated target is a zero-amplitude shift.
  const same = planGazeShifts({ ...quiet, start: ahead(0, 0, 2), shifts: [{ t: 0, target: ahead(0, 0, 2) }] });
  assert.equal(same.events[0].amplitude, 0);
  assert.ok(Number.isFinite(sampleOcularGaze(same, .3).eyes.yaw));
});

const walking = t => ({
  head: { yaw: 2 * Math.sin(2 * Math.PI * 1 * t), pitch: 1.5 * Math.sin(2 * Math.PI * 2 * t + .4), tilt: 1 * Math.sin(2 * Math.PI * t) },
  bob: [.012 * Math.sin(2 * Math.PI * t), .02 * Math.sin(2 * Math.PI * 2 * t), 0],
});
const vibration = t => ({ head: { yaw: .3 * Math.sin(2 * Math.PI * 6 * t), pitch: .5 * Math.sin(2 * Math.PI * 5 * t + 1), tilt: 0 } });

function sightError(frame, target) {
  const d = target.map((v, i) => v - frame.eyePosition[i]), n = Math.hypot(...d);
  const s = frame.pose.gaze.map((v, i) => v - frame.eyePosition[i]), m = Math.hypot(...s);
  return Math.acos(Math.min(1, (d[0] * s[0] + d[1] * s[1] + d[2] * s[2]) / (n * m))) / DEG;
}

// Catches a missing or sign-flipped VOR, a missing translational term
// (near target) and unbounded high-frequency error.
test('the VOR keeps gaze on far and near targets during walking and vibration', () => {
  for (const [distance, motion, rms, max] of [[3, walking, .2, .45], [.4, walking, .3, .7], [2, vibration, .25, .5]]) {
    const target = ahead(0, 10, distance);
    const plan = planGazeShifts({ ...quiet, start: target });
    const off = planGazeShifts({ ...quiet, start: target, vorGain: 0 });
    let sum = 0, worst = 0, sumOff = 0, n = 0;
    for (let t = .05; t < 4; t += .005) {
      const e = sightError(sampleOcularGaze(plan, t, motion), target);
      sum += e * e;
      worst = Math.max(worst, e);
      sumOff += sightError(sampleOcularGaze(off, t, motion), target) ** 2;
      n++;
    }
    assert.ok(Math.sqrt(sum / n) < rms, `${distance} m: rms ${Math.sqrt(sum / n)}`);
    assert.ok(worst < max, `${distance} m: max ${worst}`);
    assert.ok(Math.sqrt(sumOff / n) > 2 * Math.sqrt(sum / n), `the reflex must matter: ${Math.sqrt(sumOff / n)} vs ${Math.sqrt(sum / n)}`);
  }
});

const phone = { origin: [.04, 1.38, .36], right: [-1, 0, 0], down: [0, -.6, -.8], width: .07, height: .13 };
const monitor = { origin: [.3, 1.75, .7], right: [-1, 0, 0], down: [0, -1, 0], width: .6, height: .34 };

// Catches unrealistic reading statistics or a broken line order.
test('reading produces Rayner-like fixations, saccades, regressions and return sweeps', () => {
  const lines = 40;
  const plan = planReading(monitor, { ...quiet, seed: 7, text: { lines, charsPerLine: 80 } });
  const events = plan.events, dwell = [], forward = [];
  for (let k = 1; k < events.length; k++) dwell.push(events[k].onset - events[k - 1].end);
  for (const e of events.filter(e => e.kind === 'forward')) forward.push(e.char - events[events.indexOf(e) - 1].char);
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(mean(dwell) > .2 && mean(dwell) < .26, 'mean fixation ' + mean(dwell));
  assert.ok(Math.min(...dwell) >= .08 && Math.max(...dwell) < .65);
  // Forward saccades: 7–9 letter spaces on average, about 2° at this distance.
  assert.ok(mean(forward) > 6.5 && mean(forward) < 9.5, 'forward ' + mean(forward));
  const saccades = events.length - 1, regressions = events.filter(e => e.kind === 'regression').length;
  assert.ok(regressions / saccades > .07 && regressions / saccades < .16, 'regressions ' + regressions / saccades);
  const sweeps = events.filter(e => e.kind === 'return');
  assert.equal(sweeps.length, lines - 1);
  assert.ok(sweeps.every(e => e.undershoot > 0), 'return sweeps undershoot and correct');
  for (let k = 1; k < events.length; k++) assert.ok(events[k].line >= events[k - 1].line);
  // Wide surfaces bring the head along; a phone does not.
  const headRange = p => {
    const yaws = p.events.map(e => e.head.yaw);
    return Math.max(...yaws) - Math.min(...yaws);
  };
  assert.ok(headRange(plan) > 4, 'monitor head range ' + headRange(plan));
  assert.ok(headRange(planReading(phone, { ...quiet, text: { lines: 12 } })) < .5);
});

// Catches microsaccades that are too big, too frequent or missing.
test('long fixations carry occasional microsaccades well under a degree', () => {
  const plan = planInspection([ahead(5, 0, 2), ahead(-5, 3, 2)], { seed: 3, spontaneousBlinks: false, fixations: 6, dwell: 2.4 });
  let count = 0, time = 0, biggest = 0;
  const events = plan.events;
  for (let k = 0; k < events.length - 1; k++) {
    const from = events[k].end + .02, to = events[k + 1].onset - .02;
    let previous = sampleOcularGaze(plan, from).gaze, moving = false, start;
    for (let t = from; t < to; t += .002) {
      const g = sampleOcularGaze(plan, t).gaze, speed = Math.hypot(g.yaw - previous.yaw, g.pitch - previous.pitch) / .002;
      if (speed > 6 && !moving) [moving, start] = [true, previous];
      if (speed < 3 && moving) {
        moving = false;
        count++;
        biggest = Math.max(biggest, Math.hypot(g.yaw - start.yaw, g.pitch - start.pitch));
      }
      previous = g;
    }
    time += to - from;
  }
  assert.ok(count / time > .5 && count / time < 2.5, 'rate ' + count / time);
  assert.ok(biggest < 1, 'largest ' + biggest);
});

// Catches blink coupling that ignores amplitude or doubles up with
// spontaneous blinks.
test('gaze-evoked blinks grow likelier with amplitude and never double a spontaneous blink', () => {
  const rate = amplitude => {
    let hits = 0;
    for (let seed = 0; seed < 300; seed++) {
      const plan = planGazeShifts({ seed, spontaneousBlinks: false, shifts: [{ t: 0, target: ahead(amplitude, 0, 2) }] });
      hits += plan.events[0].blink;
    }
    return hits / 300;
  };
  const p = [10, 25, 40, 60].map(rate);
  assert.ok(p[0] < .1 && p[3] > .85 && p[0] < p[1] && p[1] < p[2] && p[2] <= p[3], p.join());
  const shifts = Array.from({ length: 60 }, (_, i) => ({ t: 1.1 * i, target: ahead(i % 2 ? 45 : -45, 0, 2) }));
  const plan = planGazeShifts({ seed: 5, shifts });
  const evoked = plan.events.filter(e => e.blink);
  assert.ok(evoked.length > 10);
  for (const e of evoked) {
    for (let t = e.onset - .45; t < e.onset + .55; t += .01) assert.ok(sampleEyeLife(t, { seed: 5 }).blink < .02);
    assert.ok(sampleOcularGaze(plan, e.onset + .07).blink > .9, 'blink starts with the saccade');
  }
  for (let i = 1; i < evoked.length; i++) assert.ok(evoked[i].onset - evoked[i - 1].onset > .8);
});

// Catches a pupil law out of range, inverted, mis-scaled to pupilSize or
// with symmetric dynamics.
test('the pupil follows luminance with a latency and constricts faster than it dilates', () => {
  let previous = Infinity;
  for (let log = -4; log <= 5; log += .25) {
    const d = pupilDiameter(10 ** log);
    assert.ok(d < previous && d >= 2 && d <= 8, `${10 ** log} cd/m²: ${d} mm`);
    previous = d;
  }
  assert.ok(pupilDiameter(.1, { age: 70 }) < pupilDiameter(.1, { age: 25 }) - 1);
  assert.ok(pupilDiameter(100, { eyes: 1 }) > pupilDiameter(100));
  // Both diameters are as seen through the cornea.
  assert.ok(Math.abs(pupilSizeFor(5.75) - .5) < 1e-9);
  assert.equal(pupilSizeFor(.5), .15);

  const g = createOcularGaze({ ...quiet, luminance: 300 });
  const sizes = [];
  g.step(1);
  g.setLuminance(.3);
  for (let i = 0; i < 1000; i++) sizes.push(g.step(.01).pupilDiameter);
  g.setLuminance(300);
  for (let i = 0; i < 1000; i++) sizes.push(g.step(.01).pupilDiameter);
  const bright = pupilDiameter(300), dim = pupilDiameter(.3);
  assert.ok(Math.abs(sizes[15] - bright) < 1e-9, 'no dilation before the latency');
  const ninety = (from, to, offset) => sizes.slice(offset).findIndex(d => Math.abs(d - to) < .1 * Math.abs(from - to)) * .01;
  const dilation = ninety(bright, dim, 0), constriction = ninety(sizes[999], bright, 1000);
  assert.ok(constriction > .3 && constriction < 1.5, 'constriction ' + constriction);
  assert.ok(dilation > 2 * constriction, `dilation ${dilation} vs constriction ${constriction}`);
  assert.ok(sizes.every(d => d >= 2 && d <= 8));
});

// Catches frame-size dependence, hidden state in seeking and seed leaks.
test('seeking, stepping at any frame size and seeds agree', () => {
  const run = dt => {
    const g = createOcularGaze({ seed: 9, luminance: 50 });
    const out = new Map();
    let next = 0;
    for (let i = 0; g.time < 6 - 1e-9; i++) {
      if (g.time >= .2 && !g.plan.events.length) g.look(ahead(40, 5, 1.5));
      if (g.time >= 2 && g.plan.events.length === 1) g.read(phone, { lines: 3 });
      const f = g.step(dt, walking(g.time + dt));
      if (Math.abs(g.time - next) < 1e-6) {
        out.set(Math.round(next * 10), f);
        next += .1;
      }
    }
    return out;
  };
  const a = run(1 / 30), b = run(1 / 240);
  assert.equal(a.size, b.size);
  for (const [key, f] of a) {
    const g = b.get(key);
    if (!g || Math.abs(key / 10 - .2) < .02 || Math.abs(key / 10 - 2) < .04) continue;
    assert.ok(Math.abs(f.head.yaw - g.head.yaw) < .15 && Math.abs(f.eyes.yaw - g.eyes.yaw) < .25, `t=${key / 10}: ${f.eyes.yaw} vs ${g.eyes.yaw}`);
    assert.ok(Math.abs(f.pose.pupilSize - g.pose.pupilSize) < .01);
  }
  const g = createOcularGaze({ seed: 1 });
  assert.deepEqual(g.step(0), g.step(0));

  const plan = planReading(monitor, { seed: 4, text: { lines: 4 } });
  const times = Array.from({ length: 200 }, (_, i) => i * .037);
  const forward = times.map(t => sampleOcularGaze(plan, t, walking));
  const shuffled = [...times].reverse().map(t => sampleOcularGaze(plan, t, walking)).reverse();
  assert.deepEqual(forward, shuffled);
  assert.deepEqual(planReading(monitor, { seed: 4, text: { lines: 4 } }).events, plan.events);
  assert.notDeepEqual(planReading(monitor, { seed: 5, text: { lines: 4 } }).events.map(e => e.onset), plan.events.map(e => e.onset));
});

// Catches a tracked target that never gets its saccade because every call
// restarts the latency, and a light sensor read every frame that makes each
// sample slower than the last.
test('targets and light readings may arrive on every frame', () => {
  const tracking = createOcularGaze({ ...quiet, seed: 3, luminance: 200 });
  const once = createOcularGaze({ ...quiet, seed: 3, luminance: 200 });
  once.setLuminance(5);
  let frame, reference;
  for (let i = 0; i < 1200; i++) {
    const yaw = 10 + 3 * i / 120;
    tracking.look(ahead(yaw, 0, 2));
    tracking.setLuminance(5);
    frame = tracking.step(1 / 120);
    reference = once.step(1 / 120);
    if (i > 120) assert.ok(Math.abs(frame.gaze.yaw - yaw) < 3, `frame ${i}: gaze ${frame.gaze.yaw}, target ${yaw}`);
  }
  assert.ok(Math.abs(frame.pupilDiameter - reference.pupilDiameter) < .02, frame.pupilDiameter + ' vs ' + reference.pupilDiameter);
  assert.equal(tracking.plan.pupil.schedule.length, 2);

  const still = createOcularGaze({ ...quiet, seed: 3 });
  for (let i = 0; i < 600; i++) {
    still.look(ahead(25, 5, 2));
    still.step(1 / 60);
  }
  assert.equal(still.plan.events.length, 1);

  const flicker = createOcularGaze({ ...quiet, luminance: 100 });
  for (let i = 0; i < 5000; i++) {
    flicker.setLuminance(100 + i % 7);
    frame = flicker.step(1 / 60);
  }
  assert.ok(flicker.plan.pupil.schedule.length <= 300, 'history ' + flicker.plan.pupil.schedule.length);
  assert.ok(frame.pupilDiameter < pupilDiameter(100) + .01 && frame.pupilDiameter > pupilDiameter(106) - .01, 'diameter ' + frame.pupilDiameter);
});

// Catches silent NaNs from bad input and degenerate surfaces.
test('inputs are validated and degenerate surfaces stay finite', () => {
  assert.throws(() => planGazeShifts({ shifts: [{ t: 0, target: [0, NaN, 1] }] }), TypeError);
  assert.throws(() => planGazeShifts({ shifts: [{ t: 0, target: [0, 1] }] }), TypeError);
  assert.throws(() => planGazeShifts({ vorGain: 3 }), RangeError);
  assert.throws(() => planGazeShifts({ headRecruitment: -1 }), RangeError);
  assert.throws(() => planReading({ ...phone, right: [0, 0, 0] }), RangeError);
  assert.throws(() => planReading({ ...phone, width: -1 }), RangeError);
  assert.throws(() => planReading(phone, { text: { lines: 0 } }), RangeError);
  assert.throws(() => sampleOcularGaze({}, 0), TypeError);
  assert.throws(() => sampleOcularGaze(planGazeShifts(), Infinity), TypeError);
  assert.throws(() => sampleOcularGaze(planGazeShifts(), 0, 'shake'), TypeError);
  assert.throws(() => createOcularGaze().step(-1), RangeError);
  assert.throws(() => createOcularGaze().setLuminance(-1), RangeError);
  assert.throws(() => pupilDiameter(NaN), TypeError);
  assert.throws(() => samplePupil(planGazeShifts(), 0), TypeError);
  assert.throws(() => planInspection([]), TypeError);
  const flat = planReading({ ...phone, width: 0, height: 0 }, { text: { lines: 3 } });
  for (let t = 0; t < 3; t += .05) {
    const f = sampleOcularGaze(flat, t);
    assert.ok([...f.pose.gaze, f.eyes.yaw, f.eyes.pitch, f.head.yaw].every(Number.isFinite));
  }
});

// --- Real bases -------------------------------------------------------------
const close = (h, name) => h.lod[0].find(m => m.name === 'LOD0_' + name);
// The pupil as it looks through the cornea, as a share of the iris. Follow rays
// from the front, bent at the surface, to the one that meets the pupil's edge.
function pupilRatio(h) {
  const shape = eyeShape(h.meta.eyes), { limbus, iris, offset, cornea } = shape, edge = close(h, 'eyes').material.userData.pupil.value;
  const meets = y => {
    const tilt = Math.asin(y / cornea), down = tilt - Math.asin(Math.sin(tilt) / IOR), z = offset + cornea * Math.cos(tilt);
    let rho = y / iris.radius;
    for (let i = 0; i < 20; i++) rho = (y - Math.tan(down) * (z - iris.depth + iris.fall * rho * rho)) / iris.radius;
    return rho;
  };
  let low = 0, high = limbus;
  for (let i = 0; i < 40; i++) {
    const y = (low + high) / 2;
    if (meets(y) < edge) low = y;
    else high = y;
  }
  return low / limbus;
}
// Angle between each eye's line of sight and the direction to a point.
function missed(h, target) {
  return ['l', 'r'].map(side => {
    const from = h.bones['eye_' + side].getWorldPosition(new Vector3());
    return sight(h, side).angleTo(new Vector3(...target).sub(from)) / DEG;
  });
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  // Catches a mismatch between the solver's head/eye conventions and the
  // pose bridge: the rendered eyes would look past the target.
  test(file + ' eyes land on a large gaze target and on every reading fixation', async () => {
    const base = await loadHuman(join(folder, file));
    const h = assembleHuman(base, { level: 'live' });
    h.setPose({});
    const anatomy = gazeAnatomyOf(h);
    const target = [1.1, 1.75, 1.3];
    const plan = planGazeShifts({ ...quiet, anatomy, luminance: 1000, shifts: [{ t: .1, target }] });
    plan.pupil.schedule.push({ t: .6, luminance: .05 });
    let landedHeadMoving = false;
    for (let t = 0; t <= 1.6; t += 1 / 60) {
      const f = sampleOcularGaze(plan, t);
      h.setPose(f.pose);
      if (t > plan.events[0].end + .02) {
        for (const a of missed(h, target)) assert.ok(a < 1, `${t.toFixed(3)} s: ${a}°`);
        if (f.head.yaw < plan.events[0].head.yaw - 3) landedHeadMoving = true;
      }
      if (Math.abs(t - .5) < .01 || Math.abs(t - 1.6) < .01) {
        assert.ok(Math.abs(pupilRatio(h) - f.pose.pupilSize) < .01, `pupil ${pupilRatio(h)} vs ${f.pose.pupilSize}`);
      }
    }
    assert.ok(landedHeadMoving, 'gaze held while the head was still turning');
    assert.ok(pupilRatio(h) > pupilSizeFor(pupilDiameter(1000)) + .1, 'dim light dilates');

    const book = { origin: [.1, 1.52, .48], right: [-1, 0, 0], down: [0, -.82, -.57], width: .2, height: .24 };
    const reading = planReading(book, { ...quiet, anatomy, text: { lines: 4 } });
    for (const e of reading.events.slice(0, 40)) {
      const f = sampleOcularGaze(reading, e.end + .05);
      h.setPose(f.pose);
      const worst = Math.max(...missed(h, e.target));
      assert.ok(worst < 1, `${e.kind} on line ${e.line}: ${worst}°`);
    }
    h.dispose();
  });
}

// Catch a tracker that reissues point saccades, or follows positions with
// a fixed delay instead of matching velocity between observations.
test('pursuit accelerates after visual latency, matches velocity and stops', () => {
  for (const rate of [30, 60, 120]) {
    const target = t => ahead(14 * Math.min(t, 1), -5 * Math.min(t, 1), 2);
    const pursuit = Array.from({ length: 2 * rate + 1 }, (_, i) => ({ t: i / rate, target: target(i / rate) }));
    const plan = planGazeShifts({ ...quiet, pursuit });
    const still = sampleOcularGaze(plan, .085);
    assert.ok(Math.abs(still.gaze.yaw) < .1);
    const steady = trace(plan, .45, .99, .002);
    for (const f of steady.slice(1)) {
      assert.equal(f.phase, 'pursuit');
      assert.ok(Math.abs(f.gazeSpeed - Math.hypot(14, 5)) < 1, 'speed ' + f.gazeSpeed);
      assert.ok(sightError(f, target(f.t)) < .25);
    }
    const stopped = sampleOcularGaze(plan, 1.8);
    assert.equal(stopped.phase, 'fixation');
    assert.ok(sightError(stopped, target(1)) < .1);
  }
});

// Check a moving target is actually acquired again when it outruns pursuit.
// A hard-clamped lerp would lag indefinitely, or teleport on the step.
test('pursuit catches up ballistically, reverses and replays live observations', () => {
  const live = createOcularGaze(quiet), pursuit = [], frames = [];
  const target = t => ahead(t < .5 ? 10 * t : 30 - 12 * (t - .5), 2 * t, 1.5);
  for (let i = 0; i <= 240; i++) {
    pursuit.push({ t: live.time, target: target(live.time) });
    live.pursue(pursuit.at(-1).target);
    frames.push(live.step(1 / 120));
  }
  const plan = planGazeShifts({ ...quiet, pursuit });
  const sequence = trace(plan, .48, 1.7, .001);
  const correction = sequence.filter(f => f.phase === 'saccade');
  assert.ok(correction.length > 40 && correction.length < 95, correction.length + ' ms');
  assert.ok(correction[0].t > .6 && correction[0].t < .74);
  const peak = Math.max(...sequence.map(f => f.gazeSpeed));
  assert.ok(peak > 400 && peak < 750, peak + ' deg/s');
  assert.ok(sequence.find(f => f.headSpeed > 10).t > correction[0].t);
  for (const f of sequence.filter(f => f.t > 1.1)) assert.ok(sightError(f, target(f.t)) < .3);
  for (let i = 240; i >= 0; i -= 3) {
    const t = pursuit[i + 1]?.t ?? live.time;
    assert.deepEqual(sampleOcularGaze(plan, t), frames[i]);
  }
  live.look(ahead(-15, 0, 2));
  assert.ok(sightError(live.step(1), ahead(-15, 0, 2)) < .2);
  live.reset();
  assert.equal(live.sample().kind, 'start');
});

test('pursuit speed saturates and repeatedly catches a sustained fast target', () => {
  const pursuit = Array.from({ length: 121 }, (_, i) => ({ t: i / 120, target: ahead(65 * i / 120, 0, 2) }));
  const frames = trace(planGazeShifts({ ...quiet, pursuit }), .2, 1, .001);
  const starts = frames.filter((f, i) => i && f.phase === 'saccade' && frames[i - 1].phase !== 'saccade');
  assert.ok(starts.length >= 3 && starts.length <= 6);
  for (const f of frames) assert.ok(Math.abs(f.gaze.yaw - f.t * 65) < 10);
  const smooth = frames.filter(f => f.phase === 'pursuit');
  assert.ok(smooth.length > frames.length * .65);
  assert.ok(smooth.filter(f => f.gazeSpeed > 34 && f.gazeSpeed < 45).length > .9 * smooth.length);
});

// Exercise a seam in world yaw and the singularity at the zenith. A world
// yaw/pitch interpolator would spin or stall during these local 30° shifts.
test('the same reading scan and saccade survive a rigid rotation of the whole subject', () => {
  const home = planReading(monitor, { ...quiet, seed: 7 });
  const hip = new Vector3(0, .9, 0);
  for (const root of [{ pitch: -90 }, { yaw: Math.PI - .005, pitch: 27, roll: -17 }]) {
    const rotate = v => new Vector3(...v).applyAxisAngle(new Vector3(0, 1, 0), (root.roll ?? 0) * DEG)
      .applyAxisAngle(new Vector3(1, 0, 0), root.pitch * DEG).applyAxisAngle(new Vector3(0, 1, 0), root.yaw ?? 0);
    const place = v => rotate(new Vector3(...v).sub(hip).toArray()).add(hip).toArray();
    const surface = { ...monitor, origin: place(monitor.origin), right: rotate(monitor.right).toArray(), down: rotate(monitor.down).toArray() };
    const plan = planReading(surface, { ...quiet, seed: 7, root });
    assert.equal(plan.events.length, home.events.length);
    for (let t = 0; t < home.events.at(-1).end; t += .013) {
      const a = sampleOcularGaze(home, t), b = sampleOcularGaze(plan, t);
      assert.ok(new Vector3(...place(a.pose.gaze)).distanceTo(new Vector3(...b.pose.gaze)) < 1e-8);
      assert.ok(Math.abs(a.eyes.yaw - b.eyes.yaw) < 1e-7);
    }
  }
});

test('invalid motion, latency, anatomy and pursuit observations fail early', () => {
  assert.throws(() => planGazeShifts({ shifts: [{ t: 0, latency: -1, target: EYE }] }), RangeError);
  assert.throws(() => planGazeShifts({ neckShare: NaN }), TypeError);
  assert.throws(() => planGazeShifts({ root: { pitch: Infinity } }), TypeError);
  assert.throws(() => sampleOcularGaze(planGazeShifts(), 0, { spine: { side: NaN } }), TypeError);
  assert.throws(() => planGazeShifts({ pursuit: [{ t: 1, target: EYE }, { t: .9, target: EYE }] }), RangeError);
  assert.throws(() => createOcularGaze().pursue([0, NaN, 0]), TypeError);
  assert.ok(Number.isFinite(pupilDiameter(Number.MAX_VALUE)));
  assert.ok(Number.isFinite(sampleOcularGaze(planGazeShifts(), 1e16).eyes.yaw));
});

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  // Compare predictions against independent forward kinematics in the rig.
  // Just checking gaze would miss a wrong eye origin: setPose re-aims it.
  test(file + ' inclined, side-bent and walking trunk tracks a moving world point with both eyes', async () => {
    const h = assembleHuman(await loadHuman(join(folder, file)), { level: 'live' });
    h.setPose({});
    const anatomy = gazeAnatomyOf(h);
    for (const pitch of [-79, -25, 16]) {
      const root = { x: .3, y: .1, z: -.3, yaw: 2.98, pitch, roll: 14 };
      const spine = { lean: 11, side: -21, twist: 17 };
      const setup = { ...quiet, anatomy, root, spine, vorLatency: 0, vorGain: 1 };
      const neutral = sampleOcularGaze(planGazeShifts(setup), 0);
      // A posed skeleton already contains the reference root rotation.
      // Reconstructing its nominal neck from an upright root would induce
      // spurious head motion even when facing straight ahead at rest.
      h.setPose({});
      const live = createOcularGaze({ ...setup, figure: h, eyeDriver: createGazeDriver(h) });
      h.setPose(neutral.pose);
      const seated = live.stepRig(0);
      assert.ok(Math.hypot(seated.head.yaw, seated.head.pitch) < .001);
      assert.ok(Math.abs(seated.eyes.pitch - neutral.eyes.pitch) < .001);
      const forward = new Vector3(...neutral.pose.gaze).sub(new Vector3(...neutral.eyePosition)).normalize();
      const right = new Vector3(1, 0, 0).transformDirection(h.bones.eye_l.matrixWorld);
      const target = t => new Vector3(...neutral.eyePosition).addScaledVector(forward, 1.6)
        .addScaledVector(right, .44 * t).toArray();
      const pursuit = Array.from({ length: 151 }, (_, i) => ({ t: i / 60, target: target(i / 60) }));
      const plan = planGazeShifts({ ...setup, pursuit });
      for (let i = 25; i <= 150; i += 3) {
        const t = i / 60;
        const motion = { ...walking(t), root: { ...root, yaw: root.yaw + .11 * t, x: root.x + .04 * t },
          spine: { ...spine, side: spine.side + 5 * Math.sin(t * 3), twist: spine.twist + 4 * Math.sin(t * 5) } };
        const f = sampleOcularGaze(plan, t, motion);
        h.setPose(f.pose);
        const eye = h.bones.eye_l.getWorldPosition(new Vector3()).lerp(h.bones.eye_r.getWorldPosition(new Vector3()), .5);
        assert.ok(eye.distanceTo(new Vector3(...f.eyePosition)) < 1e-6, 'eye origin mismatch');
        for (const a of missed(h, target(t))) assert.ok(a < .45, pitch + '° recline at ' + t + ' s missed by ' + a);
      }
    }
    h.dispose();
  });
}

// Walking across the line of sight can move a fixed target far outside the
// eye-only range even when there was no new target event.
test('a lateral walk recruits the head before a stationary target leaves eye range', () => {
  const target = ahead(0, 0, 1.5);
  const plan = planGazeShifts({ ...quiet, start: target });
  const motion = t => ({ root: { x: t * .6 }, spine: { twist: 3 * Math.sin(4 * t), lean: 5, side: 3 } });
  let last;
  for (let t = 0; t < 4; t += 1 / 120) {
    const f = sampleOcularGaze(plan, t, motion);
    assert.ok(sightError(f, target) < .6, t + ' s missed by ' + sightError(f, target));
    if (last) assert.ok(Math.abs(last.head.yaw - f.head.yaw) < .5);
    last = f;
  }
  assert.ok(last.head.yaw < -35);
});

// A full pose call here would overwrite foot planting, pelvis tilt and arm
// swing. Verify both the live eye rays and untouched locomotion matrices.
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' layers pursuit on a walking skeleton without resetting the stride', async () => {
    const h = assembleHuman(await loadHuman(join(folder, file)), { level: 'live' });
    h.setPose({});
    const gaze = createOcularGaze({ ...quiet, figure: h, eyeDriver: createGazeDriver(h), luminance: 100 });
    const path = planFootsteps({ skeleton: h.skeleton, targetPos: new Vector3(.35, 0, 2.5) });
    const target = t => [.6 * Math.sin(1.2 * t), 1.7, 4];
    const held = ['pelvis', 'spine_03', 'foot_l', 'foot_r', 'hand_l', 'hand_r'];
    for (let i = 0; i < path.duration * 60; i++) {
      gaze.pursue(target(gaze.time));
      evaluateLocomotionPose(h.skeleton, path, (i + 1) / 60);
      const before = held.map(name => h.bones[name].matrixWorld.clone());
      const f = gaze.stepRig(1 / 60);
      h.root.updateMatrixWorld(true);
      held.forEach((name, j) => assert.ok(h.bones[name].matrixWorld.equals(before[j]), name));
      const eye = h.bones.eye_l.getWorldPosition(new Vector3()).lerp(h.bones.eye_r.getWorldPosition(new Vector3()), .5);
      assert.ok(eye.distanceTo(new Vector3(...f.eyePosition)) < 1e-6);
      if (i < 25) continue;
      for (const miss of missed(h, target(gaze.time))) assert.ok(miss < 1, gaze.time + ' s missed by ' + miss);
      assert.ok(f.binocular.l.reached && f.binocular.r.reached);
    }
    h.dispose();
  });
}

// Checking just the blink weight misses lashes and waterlines left floating
// in space by an in-place driver that skips the optical surface update.
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' live blink carries studio lashes and waterlines with the lids', async () => {
    const h = assembleHuman(await loadHuman(join(folder, file)), { level: 'preview' });
    h.setPose({});
    const gaze = createOcularGaze({ ...quiet, figure: h, eyeDriver: createGazeDriver(h), blinkThreshold: -1000, luminance: 500 });
    const read = () => ['waterline', 'lash_fibres'].map(name => close(h, name).geometry.attributes.position.array.slice());
    const open = read();
    gaze.look([1.2, 1.35, 1.8], { latency: 0 });
    const frame = gaze.stepRig(.08), shut = read();
    assert.equal(frame.blink, 1);
    for (const [k, mesh] of shut.entries()) {
      assert.ok(mesh.some((v, i) => Math.abs(v - open[k][i]) > .003), 'lid detail stayed open');
    }
    assert.ok(Math.abs(pupilRatio(h) - frame.pose.pupilSize) < .01);
    gaze.stepRig(.7);
    const down = read();
    gaze.stepRig(0);
    assert.deepEqual(read(), down);
    for (const [k, mesh] of down.entries()) assert.ok(mesh.some((v, i) => Math.abs(v - shut[k][i]) > .003));
    h.dispose();
  });
}

// Translating the observer must not shrink a retinal step or make pursuit
// accelerate to keep up with a fast target seen from the old eye position.
test('saccades and pursuit measure speeds from the eyes after a walk', () => {
  for (const z of [3, 5]) {
    const eye = [0, EYE[1], EYE[2] + z], target = yaw => ahead(yaw, 0, 2, eye);
    const motion = t => ({ root: { z: z * Math.min(1, Math.max(0, t / 3)) } });
    for (const speed of [0, 65]) {
      const g = createOcularGaze({ ...quiet, start: target(0) });
      for (let i = 0; i < 180; i++) g.step(1 / 60, motion);
      let prev = g.step(.3, motion), peak = 0, smooth = 0, catches = 0;
      if (!speed) {
        g.look(target(60), { latency: 0 });
        assert.ok(Math.abs(g.plan.events[0].amplitude - 60) < .2);
      }
      for (let i = 0; i < 500; i++) {
        if (speed && i % 4 === 0) g.pursue(target(speed * i / 500));
        const f = g.step(.002, motion), v = Math.abs(f.gaze.yaw - prev.gaze.yaw) * 500;
        peak = Math.max(peak, v);
        if (f.phase === 'pursuit' && prev.phase === 'pursuit') smooth = Math.max(smooth, v);
        if (f.phase === 'saccade' && prev.phase !== 'saccade') catches++;
        prev = f;
      }
      if (speed) {
        assert.ok(smooth > 35 && smooth < 42, smooth + ' deg/s');
        assert.ok(catches >= 3, catches + ' catch-up shifts');
      } else {
        assert.ok(peak > 550 && peak < 750, peak + ' deg/s');
        assert.ok(sightError(prev, target(60)) < .2);
      }
    }
  }
});

// A recline crosses the zenith in world coordinates. Throughout the
// transition the target lies in the same sagittal plane as the head.
test('continuous recline through supine has no sideways head snap', () => {
  for (const pitch of [-79, -90, -110]) {
    const motion = t => ({ root: { pitch: pitch * Math.max(0, Math.min(1, t / 2)) } });
    const target = planGazeShifts({ ...quiet, ...motion(2) }).first.target;
    const plan = planGazeShifts({ ...quiet, start: target });
    const live = createOcularGaze({ ...quiet, start: target });
    let last;
    for (let i = 0; i <= 300; i++) {
      const f = sampleOcularGaze(plan, i / 120, motion), stepped = live.step(i ? 1 / 120 : 0, motion);
      assert.ok(Math.abs(f.head.yaw) < .01 && Math.abs(stepped.head.yaw) < .01);
      if (last) assert.ok(Math.abs(f.head.pitch - last.head.pitch) < 1.2);
      if (i > 260) assert.ok(Math.max(sightError(f, target), sightError(stepped, target)) < .2);
      last = f;
    }
  }
});

test('root vibration passes through vestibular gain and latency', () => {
  const motion = t => ({ root: { yaw: 3 * DEG * Math.sin(10 * Math.PI * t) } });
  const rms = options => {
    const plan = planGazeShifts({ ...quiet, ...options });
    const errors = Array.from({ length: 240 }, (_, i) => sightError(sampleOcularGaze(plan, i / 120, motion), plan.first.target));
    return Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
  };
  const off = rms({ vorGain: 0 }), on = rms({}), immediate = rms({ vorLatency: 0 });
  assert.ok(off > 1.5 && on < .8 && on > 2 * immediate, [off, on, immediate].join(', '));
});

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' a new fixation follows the current facing after a turning walk', async () => {
    const h = assembleHuman(await loadHuman(join(folder, file)), { level: 'live' });
    for (const yaw of [90, 120, 180]) {
      h.setPose({});
      const gaze = createOcularGaze({ ...quiet, figure: h, eyeDriver: createGazeDriver(h) });
      const forward = new Vector3(-Math.sin(yaw * DEG), 0, Math.cos(yaw * DEG));
      const path = planFootsteps({ skeleton: h.skeleton, targetPos: forward.clone().multiplyScalar(3), targetYaw: yaw * DEG });
      for (let i = 1; i <= Math.ceil(path.duration * 30); i++) {
        evaluateLocomotionPose(h.skeleton, path, i / 30);
        gaze.stepRig(1 / 30);
      }
      const target = forward.clone().multiplyScalar(5).setY(1.65).toArray();
      gaze.look(target);
      for (let i = 0; i < 90; i++) gaze.stepRig(1 / 60);
      h.root.updateMatrixWorld(true);
      for (const e of missed(h, target)) assert.ok(e < .25, yaw + ' degree turn missed by ' + e);
    }
    h.dispose();
  });
}

// Seeking a recorded track must reconstruct the observer at acquisition,
// even when no intermediate frame has been rendered.
test('a recorded walk uses the same retinal timing when seeking backwards', () => {
  const eye = [0, EYE[1], EYE[2] + 4];
  const target = yaw => ahead(yaw, 0, 2, eye);
  const motion = t => ({ root: { z: Math.max(0, Math.min(4, t)) } });
  const plan = planGazeShifts({ ...quiet, start: target(0), shifts: [{ t: 4.5, latency: 0, target: target(60) }] });
  assert.ok(sightError(sampleOcularGaze(plan, 5.5, motion), target(60)) < .2);
  const peak = Math.max(...trace(plan, 4.5, 4.65, .001, motion).map(f => f.gazeSpeed));
  assert.ok(peak > 550 && peak < 750, peak + ' deg/s');
  const pursuit = Array.from({ length: 121 }, (_, i) => ({ t: 4.5 + i / 120, target: target(65 * i / 120) }));
  const track = planGazeShifts({ ...quiet, start: target(0), pursuit });
  const frames = trace(track, 4.7, 5.5, .001, motion);
  assert.ok(frames.filter((f, i) => i && f.phase === 'saccade' && frames[i - 1].phase !== 'saccade').length >= 3);
  assert.ok(frames.filter(f => f.phase === 'pursuit').every(f => f.gazeSpeed < 45));
});

// After approaching a page the eye sees a much wider line than at the
// start of the walk. Both reading and inspection must use this new scale.
test('reading and inspection after a walk use the current viewing distance', () => {
  const page = { origin: [-.2, EYE[1] + .05, EYE[2] + 4.5], right: [1, 0, 0], down: [0, -1, 0], width: .4, height: .1 };
  for (const mode of ['read', 'inspect']) {
    const gaze = createOcularGaze({ ...quiet, start: ahead(0, 0, 6, EYE) });
    for (let i = 0; i <= 240; i++) gaze.step(1 / 60, { root: { z: i / 60 } });
    if (mode === 'read') gaze.read(page, { lines: 1, charsPerLine: 30 });
    else gaze.inspect([[-.15, EYE[1], EYE[2] + 4.5], [.15, EYE[1], EYE[2] + 4.5]], { fixations: 2 });
    const [first, second] = gaze.plan.events;
    assert.ok(first.amplitude > 12 && first.amplitude < 20, mode + ' starts at ' + first.amplitude);
    assert.ok(second.amplitude > 3, mode + ' step of ' + second.amplitude);
    const f = gaze.step(second.end - gaze.time + .04, { root: { z: 4 } });
    assert.ok(sightError(f, second.target) < .3);
  }
});

// Measuring every step at two rates distinguishes a bounded movement
// from a discontinuity whose apparent speed scales with the sample rate.
function continuity(hz, seconds, sample) {
  let last, head = 0, eyes = 0;
  for (let i = 0; i <= hz * seconds; i++) {
    const f = sample(i, i / hz);
    if (last) {
      const speed = key => hz * Math.hypot(f[key].yaw - last[key].yaw, f[key].pitch - last[key].pitch);
      head = Math.max(head, speed('head'));
      eyes = Math.max(eyes, speed('eyes'));
    }
    last = f;
  }
  return { head, eyes, last };
}

test('overlapping glances leave the moving head where it was at saccade onset', () => {
  const eye = [0, EYE[1], EYE[2] + 3], target = yaw => ahead(yaw, 0, 2, eye);
  for (const hz of [60, 480]) for (const interval of [.1, .2, .3, .4]) {
    const g = createOcularGaze({ ...quiet, start: target(0) });
    for (let i = 1; i <= 180; i++) g.step(1 / 60, { root: { z: i / 60 } });
    const { head, eyes, last } = continuity(hz, 2, i => {
      if (!i) g.look(target(60));
      if (i === Math.round(interval * hz)) g.look(target(-40));
      return g.step(1 / hz, { root: { z: 3 } });
    });
    assert.ok(head < 255 && eyes < 800, hz + ' Hz, ' + interval + ' s apart, head ' + head + ', eyes ' + eyes);
    assert.ok(sightError(last, target(-40)) < .2);
  }
});

test('passing a held target behind the trunk releases fixation without flipping either eye', () => {
  for (const hz of [60, 480]) for (const pitch of [false, true]) {
    const start = ahead(0, 0, 5);
    const motion = t => {
      const phase = Math.min(1, Math.max(0, t / 2));
      return { root: pitch ? { pitch: -110 * phase } : { yaw: 190 * DEG * phase } };
    };
    const plan = planGazeShifts({ ...quiet, start }), live = createOcularGaze({ ...quiet, start });
    for (const run of [(_, t) => sampleOcularGaze(plan, t, motion), i => live.step(i ? 1 / hz : 0, motion)]) {
      const { head, eyes } = continuity(hz, 2.5, run);
      assert.ok(head < 220 && eyes < 300, hz + ' Hz, head ' + head + ', eyes ' + eyes);
    }
  }
});

// Check a real turning walk, including glances between almost antipodal
// targets while both the neck pivot and the direction of travel change.
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' walking through a turn preserves head and eye continuity during fixation, shifts and pursuit', async () => {
    const base = await loadHuman(join(folder, file));
    const h = assembleHuman(base, { level: 'crowd' });
    // The widest turn, which has every mode, stands for the others at the fine rate.
    for (const [hz, yaws] of [[60, [90, 150, 180]], [480, [180]]]) for (const yaw of yaws) {
      const forward = new Vector3(-Math.sin(yaw * DEG), 0, Math.cos(yaw * DEG));
      const path = planFootsteps({ skeleton: h.skeleton, targetPos: forward.clone().multiplyScalar(3), targetYaw: yaw * DEG });
      for (const mode of yaw === 180 ? ['look', 'held', 'pursue', 'reverse'] : ['look']) {
        h.setPose({});
        const g = createOcularGaze({ ...quiet, figure: h, eyeDriver: createGazeDriver(h) });
        const { head, eyes } = continuity(hz, path.duration + .3, (i, t) => {
          evaluateLocomotionPose(h.skeleton, path, t);
          if (mode === 'look' && i % (hz / 2) === 0) g.look(ahead(i % hz ? -40 : 60, 0, 4));
          if (mode === 'reverse' && i === Math.round(.7 * hz)) g.look(ahead(-yaw, 0, 6));
          if (mode === 'pursue') g.pursue(ahead(20 * Math.sin(2 * t), 0, 5));
          return g.stepRig(1 / hz);
        });
        const label = hz + ' Hz, ' + yaw + '°, ' + mode + ', head ' + head + ', eyes ' + eyes;
        assert.ok(head < (mode === 'pursue' ? 165 : 265), label);
        assert.ok(eyes < (mode === 'held' ? 350 : 850), label);
      }
    }
    h.dispose();
  });
}

test('a glance between opposite low targets goes round the neck, not overhead', () => {
  // Leaning a little, with both targets behind: the shortest way is over the top.
  for (const pitch of [-5, 0, 5]) for (const [from, to] of [[-100, 75], [100, -78], [-88, 88]]) {
    const g = createOcularGaze({ ...quiet, start: ahead(from, 0, 4), root: { pitch } });
    let high = 0;
    g.look(ahead(to, 3, 4));
    const { last } = continuity(240, 1.5, () => {
      const f = g.step(1 / 240);
      high = Math.max(high, Math.abs(f.gaze.pitch));
      return f;
    });
    assert.ok(high < 12, 'gaze climbs to ' + high + '° on the way from ' + from + '° to ' + to + '°, leaning ' + pitch + '°');
    assert.ok(Math.abs(last.gaze.pitch) < 12);
  }
});

test('a rear glance through the zenith keeps its arc until the corrective saccade', () => {
  for (const hz of [60, 480]) for (const yaw of [180, 179, -179]) {
    const g = createOcularGaze({ ...quiet, start: ahead(0, 0, 5) });
    const { head, eyes } = continuity(hz, 3, (i, t) => {
      if (i === hz) g.look(ahead(yaw, 0, 5));
      return g.step(i ? 1 / hz : 0, { root: { pitch: -100 * Math.min(1, t / 2) } });
    });
    assert.ok(head < 265 && eyes < 900, hz + ' Hz, ' + yaw + '°, head ' + head + ', eyes ' + eyes);
  }
});

test('the last pursuit observation stays fixed in the world after a body turn', () => {
  const target = ahead(0, 0, 5);
  const motion = t => ({ root: { yaw: 80 * DEG * Math.max(0, Math.min(1, t - 1)) } });
  for (const hz of [60, 480]) {
    const g = createOcularGaze(quiet);
    const plan = planGazeShifts({ ...quiet, pursuit: [{ t: 0, target }, { t: .05, target }] });
    for (const run of [(_, t) => sampleOcularGaze(plan, t, motion), i => {
      if (!i || i === hz / 20) g.pursue(target);
      return g.step(i ? 1 / hz : 0, motion);
    }]) {
      const { head, last } = continuity(hz, 3, run);
      assert.ok(head < 165 && sightError(last, target) < .3, hz + ' Hz, head ' + head + ', error ' + sightError(last, target));
    }
  }
});

test('recorded glances through a half turn respect the neck rate even on a seek', () => {
  const shifts = Array.from({ length: 5 }, (_, i) => ({ t: i / 2, target: ahead(i % 2 ? -40 : 60, 0, 4) }));
  const motion = t => ({ root: { yaw: Math.PI * Math.max(0, Math.min(1, t / 2)) } });
  for (const hz of [60, 480]) {
    const plan = planGazeShifts({ ...quiet, shifts });
    const seek = sampleOcularGaze(plan, 1.75, motion);
    const { head, eyes } = continuity(hz, 3, (_, t) => sampleOcularGaze(plan, t, motion));
    assert.deepEqual(sampleOcularGaze(plan, 1.75, motion), seek);
    assert.ok(head < 265 && eyes < 900, hz + ' Hz, head ' + head + ', eyes ' + eyes);
  }
});

test('walking into a reading or inspection scan uses the actual line of sight at onset', () => {
  const page = { origin: [-.2, EYE[1] + .05, EYE[2] + 4.5], right: [1, 0, 0], down: [0, -1, 0], width: .4, height: .1 };
  for (const hz of [60, 480]) for (const mode of ['read', 'inspect']) {
    const g = createOcularGaze({ ...quiet, start: ahead(0, 0, 6) });
    const { head, eyes } = continuity(hz, 2, (i, t) => {
      if (!i) g.look(ahead(60, 0, 4));
      if (i === Math.round(.35 * hz)) {
        if (mode === 'read') g.read(page, { lines: 1, charsPerLine: 30 });
        else g.inspect([[0, EYE[1], 4.5], [.15, EYE[1], 4.5]], { fixations: 2 });
      }
      return g.step(i ? 1 / hz : 0, { root: { z: t } });
    });
    assert.ok(head < 265 && eyes < 850, mode + ' at ' + hz + ' Hz, head ' + head + ', eyes ' + eyes);
  }
});

test('recorded glances delayed by a correction acquire the view at the actual onset', () => {
  const shifts = Array.from({ length: 7 }, (_, i) => ({ t: i / 2, target: ahead(i % 2 ? -40 : 60, 0, 4) }));
  const motion = t => ({ root: { yaw: Math.PI * Math.max(0, Math.min(1, t / 3)), z: t } });
  const plan = planGazeShifts({ ...quiet, shifts, seed: 0 });
  for (const hz of [60, 480]) {
    const { eyes, head, last } = continuity(hz, 4, (_, t) => sampleOcularGaze(plan, t, motion));
    assert.equal(last.fixation, shifts.length - 1);
    assert.ok(eyes < 900 && head < 265, hz + ' Hz, eyes ' + eyes + ', head ' + head);
  }
});
