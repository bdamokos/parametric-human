import assert from 'node:assert/strict';
import test from 'node:test';
import { BLINK, blink } from '../src/solvers/blink.mjs';
import { createPortraitAttention, sampleEyeLife } from '../src/solvers/portrait-attention.mjs';
import { sampleFace } from '../src/solvers/speech-face.mjs';

const viewer = { yaw: 34, pitch: -8, distance: 2 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' vs ' + b);

// Kwon and others 2013: shut for 58 ms, 97 % open after .3 s, and the last bit takes as long again. A lid that
// stops dead at the end looks like a shutter, and a caller that looks back less far than it lasts lets it jump.
test('a blink stays shut for a moment and ends softly wherever it is used', () => {
  const times = Array.from({ length: 700 }, (_, i) => i / 1000), shut = times.filter(t => blink(t) > .98).length;
  assert.ok(shut >= 50 && shut <= 70, shut + ' ms shut');
  assert.ok(blink(.32) < .05 && blink(.4) > .005 && blink(BLINK) < 1e-9);
  const none = { from: [], size: [], brows: [], lids: [] };
  const speech = t => sampleFace({ raises: none, stance: none, blinks: [1] }, 0, t).blink;
  for (const seed of [1, 2, 3, 4, 5, 6]) for (const [last, sample] of [[60, t => sampleEyeLife(t, { seed, blinkRateScale: 2 }).blink], [2, speech]]) {
    for (let t = 0, was = sample(0); t < last; t += .002) {
      const is = sample(t + .002);
      // Closing takes a tenth of a second and opening longer.
      assert.ok(is - was < .035 && was - is < .02, `the lid jumps from ${was} to ${is} at ${t}`);
      was = is;
    }
  }
});

test('eye life holds fixations between short saccades and blinks at irregular intervals', () => {
  const eye = t => sampleEyeLife(t, { seed: 'a' });
  const closes = [];
  let previous = eye(0), jumps = 0, still = 0;
  for (let i = 1; i <= 1600; i++) {
    const f = eye(i / 100);
    const speed = Math.abs(f.eyes.yaw - previous.eyes.yaw) * 100;
    if (speed > 10) jumps++;
    if (speed < .3) still++;
    if (f.blink === 1 && previous.blink < 1) closes.push(i);
    assert.ok(f.blink >= 0 && f.blink <= 1 && Math.abs(f.eyes.yaw) <= 1 && Math.abs(f.eyes.pitch) <= .55);
    previous = f;
  }
  assert.ok(still > 1400 && jumps >= 10);
  assert.ok(closes.length >= 3 && closes.length < 9);
  assert.notEqual(closes[2] - closes[1], closes[1] - closes[0]);
  for (const i of closes) {
    const t = i / 100;
    assert.equal(sampleEyeLife(t, { seed: 'a', blinkRateScale: 0 }).blink, 0);
    assert.equal(sampleEyeLife(t, { seed: 'a', blinkRateScale: 2 }).blink, 1);
    assert.ok(eye(t - .05).blink < eye(t + .05).blink);
  }
  assert.notDeepEqual(eye(2), sampleEyeLife(2, { seed: 'b' }));
});

test('the eyes lead, the head catches up, the look holds through a nod then releases', () => {
  const a = createPortraitAttention({ seed: 7 });
  const b = createPortraitAttention({ seed: 7 });
  for (const c of [a, b]) c.setViewer(0, viewer);
  const hold = b.sample(2.2);
  const phases = new Set();
  let first, blink = 0, nod = 0;
  for (let i = 0; i <= 700; i++) {
    const f = a.sample(i / 100);
    phases.add(f.phase);
    if (!first && f.eyes.yaw > 10) first = f;
    blink = Math.max(blink, f.blink);
    assert.ok(Math.abs(f.eyes.yaw) <= 32 && Math.abs(f.eyes.pitch) <= 26);
    if (f.phase === 'hold') {
      near(f.eyes.yaw + f.head.yaw, viewer.yaw);
      near(f.eyes.pitch + f.head.pitch, viewer.pitch);
      assert.ok(f.smile > 0);
      nod = Math.max(nod, Math.abs(f.head.pitch - hold.head.pitch));
    }
  }
  assert.deepEqual([...phases], ['rest', 'turn', 'hold', 'away']);
  assert.ok(first.head.yaw < 1 && nod > .5);
  assert.equal(blink, 1);
  assert.deepEqual(a.sample(2.2), hold);
  assert.equal(a.sample(7).weight, 0);
  assert.ok(Array.from({ length: 20 }, (_, i) => a.sample(i + 8)).some(f => f.phase === 'hold'));
});

test('continuous orbit releases once, another settled position can attract attention', () => {
  const a = createPortraitAttention();
  a.setViewer(0, viewer);
  const before = a.sample(2);
  a.setViewer(2, { ...viewer, yaw: -30 });
  assert.deepEqual(a.sample(2).head, before.head);
  for (let i = 1; i <= 12; i++) a.setViewer(2 + i / 20, { ...viewer, yaw: -30 });
  assert.equal(a.sample(2.6).weight, 0);
  assert.equal(a.sample(3).weight, 0);
  assert.ok(a.sample(4.8).head.yaw < 0);
  a.setViewer(5, null);
  assert.equal(a.sample(7).weight, 0);
  assert.throws(() => a.sample(4), /Replay/);
  a.reset();
  assert.equal(a.sample(0).phase, 'rest');
});

test('reject invalid views, ignore distant viewers, rear views and extreme elevations', () => {
  const a = createPortraitAttention();
  for (const patch of [{ distance: 6 }, { yaw: 161 }, { pitch: -61 }]) {
    a.setViewer(0, { ...viewer, ...patch });
    assert.equal(a.sample(2).weight, 0);
  }
  for (const patch of [{ distance: -1 }, { yaw: Infinity }, { pitch: NaN }]) {
    assert.throws(() => a.setViewer(0, { ...viewer, ...patch }));
  }
  assert.throws(() => sampleEyeLife(NaN));
});
