// Body-relative yaw (+left) and pitch (+down), in pose-bridge degrees.
import { blink } from './blink.mjs';
import { length } from './exact-math.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
function ease(x) {
  const u = clamp(x, 0, 1);
  return u * u * (3 - 2 * u);
}

// Address events by index. Skipping frames or seeking never consumes a draw.
function noise(seed) {
  let key = 2166136261;
  for (const c of String(seed)) key = Math.imul(key ^ c.codePointAt(0), 16777619);
  return (slot, channel) => {
    let a = key ^ Math.imul(slot, 0x9e3779b1) ^ Math.imul(channel, 0x85ebca77);
    a = Math.imul(a ^ a >>> 16, 0x7feb352d);
    a = Math.imul(a ^ a >>> 15, 0x846ca68b);
    return ((a ^ a >>> 16) >>> 0) / 4294967296;
  };
}

// Who sits for a portrait keeps looking at one point, with small corrections.
// Who waits with nobody to look at has a look round as well, by `roam` from 0
// to 1: a new place every second or two, a few degrees from the last one.
export function sampleEyeLife(t, { seed = 0, blinkRateScale = 1, roam = 0 } = {}) {
  finite(t);
  finite(roam);
  const draw = noise(seed), rate = clamp(finite(blinkRateScale), 0, 2);
  // Thin a fixed set of candidate blinks. Changing the rate during a scene
  // must not move every past event and make the lids flutter.
  const now = Math.floor(t / 2.2);
  const shut = slot => {
    const age = t - 2.2 * slot - .38 - 1.08 * draw(slot, 1);
    const threshold = (slot & 1) + .88 * draw(slot, 2);
    const strength = ease((rate - threshold) / .12);
    return strength * Math.max(blink(age), draw(slot, 3) < .13 ? .85 * blink(age - .42) : 0);
  };

  // One fixation per window. Jump in 35–60 ms, drift a little between jumps.
  const i = Math.floor(t / .94);
  const jump = ease((t - i * .94 - .12 - .55 * draw(i, 4)) / (.035 + .025 * draw(i, 5)));
  // Half the time the look stays where it is.
  function place(channel, extent) {
    const at = i => { while (i % 4 && draw(i, 8) < .5) i--; return 2 * (draw(i, channel) + draw(i, channel + 1)) - 2; };
    const from = at(i - 1);
    return extent * (from + jump * (at(i) - from));
  }
  function gaze(channel, extent) {
    const from = draw(i - 1, channel), to = draw(i, channel);
    return extent * (2 * (from + jump * (to - from)) - 1);
  }
  const drift = channel => sampleMotorNoise(t, { seed, channel, slowest: .4, fastest: 3.2 }).value;
  return {
    // The last of a double blink reaches into the next slot.
    blink: Math.max(shut(now - 1), shut(now)),
    eyes: { yaw: gaze(6, .82) + .065 * drift(80) + (roam && roam * place(10, 4)), pitch: gaze(7, .45) + .045 * drift(81) + (roam && roam * place(12, 2.4)) },
  };
}

function rest() {
  return { phase: 'rest', weight: 0, head: { yaw: 0, pitch: 0, tilt: 0 }, eyes: { yaw: 0, pitch: 0 }, smile: 0, blink: 0 };
}

// A viewer change starts a period of stillness. Once settled, look across,
// hold, look slightly down and away, then return to the idle pose. With
// `seekable`, every event is kept and any earlier second can be sampled again.
export function createPortraitAttention({ seed = 0, seekable = false } = {}) {
  const draw = noise(seed), settle = .8 + .45 * draw(0, 0);
  const interval = 13 + 6 * draw(0, 1);
  const rested = { changed: -Infinity, viewer: null, release: null };
  let past = [rested];

  function reset() {
    past = [rested];
  }

  function sample(t) {
    let i = past.length - 1;
    while (i && finite(t) < past[i].changed) i--;
    const { changed, viewer, release } = past[i];
    if (finite(t) < changed) throw RangeError('Replay viewer events before sampling earlier times');
    if (release && t < release.end) {
      const w = 1 - ease((t - release.start) / (release.end - release.start));
      const { head, eyes, blink, smile, weight } = release.from;
      return { phase: 'release', weight: weight * w, blink: blink * (1 - ease((t - release.start) / .15)),
        smile: smile * w, head: { yaw: head.yaw * w, pitch: head.pitch * w, tilt: head.tilt * w },
        eyes: { yaw: eyes.yaw * w, pitch: eyes.pitch * w } };
    }
    const elapsed = t - changed - settle;
    if (!viewer || elapsed < 0) return rest();
    const cycle = Math.floor(elapsed / interval);
    const age = elapsed - cycle * interval;
    const { yaw, pitch } = viewer;
    const turn = .43 + .004 * Math.abs(yaw);
    const away = turn + 1.15 + 1.25 * draw(cycle, 2);
    if (age >= away + 1.9) return rest();

    const eyesIn = ease(age / (.06 + .0013 * Math.abs(yaw)));
    const headIn = ease((age - .07) / (turn - .07));
    const eyesOut = ease((age - away) / .12), headOut = ease((age - away - .06) / .67);
    const weight = eyesIn * (1 - ease((age - away - .75) / 1.15));
    const nod = 1.6 * ease((age - turn - .15) / .24) * (1 - ease((age - turn - .39) / .31));
    const head = {
      yaw: clamp(.55 * yaw, -27, 27) * headIn * (1 - .86 * headOut) * weight,
      pitch: (clamp(.42 * pitch, -11, 12) * headIn + nod + 2 * headOut) * weight,
      tilt: (4 * draw(cycle, 3) - 2) * headIn * weight,
    };
    // Compensate for the arriving head and the nod during eye contact.
    const gazeYaw = (yaw - eyesOut * (yaw + Math.sign(yaw) * 5)) * weight;
    const gazePitch = (pitch + eyesOut * (7 - pitch)) * weight;
    const eyes = { yaw: clamp(gazeYaw - head.yaw, -32, 32), pitch: clamp(gazePitch - head.pitch, -23, 26) };
    const close = length(yaw, pitch) > 17 ? Math.max(blink(age), blink(age - away)) : 0;
    const smile = (.08 + .16 * draw(cycle, 4)) * ease((age - .28) / .7) * (1 - headOut);
    return { phase: age < turn ? 'turn' : age < away ? 'hold' : 'away', weight, head, eyes, blink: close, smile };
  }

  function setViewer(t, view) {
    let next = null;
    if (view != null) {
      const { yaw, pitch, distance } = view;
      if (finite(distance) <= 0) throw RangeError('Expected a positive distance');
      finite(yaw);
      finite(pitch);
      if (distance <= 3.5 && distance >= .35 && Math.abs(yaw) <= 58 && pitch >= -31 && pitch <= 34) {
        next = { yaw, pitch };
      }
    }
    const last = past.at(-1);
    if (finite(t) < last.changed) throw RangeError('Replay viewer events in order');
    const from = sample(t);
    // Continuous dragging must not keep restarting a fade at zero speed.
    const release = from.phase === 'release' ? last.release : from.weight ? { start: t, end: t + .58, from } : null;
    const state = { changed: t, viewer: next, release };
    if (seekable) past.push(state);
    else past = [state];
  }
  return { sample, setViewer, reset };
}
