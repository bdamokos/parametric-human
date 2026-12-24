// A laugh over time. Bursts throw the air out, a group of them on one breath,
// and a quick intake starts the next group. The first group is the loudest.
// Every group has its own slot of time and is drawn by its number, so any
// second can be sampled by itself.
import { draw } from './seeded.mjs';

const unit = x => Math.max(0, Math.min(1, x));
function ramp(from, to, t) {
  const x = unit((t - from) / (to - from));
  return x * x * (3 - 2 * x);
}

const START = .62;  // Seconds of smile and breath before the first burst.
const INTAKE = .42;
const READY = .1;   // The mouth opens this long before the voice, still on the breath in.
// `slot` is the time from one group to the next, `beat` from one burst to the
// next, in seconds. Each beat of a group takes `slower` longer than the last.
export const laughs = Object.freeze({
  belly_laugh: { slot: 2.3, beat: .195, slower: .008, most: 7, loud: 1 },
  nervous_laughter: { slot: 1.8, beat: .165, slower: .006, most: 5, loud: .6 },
});

function group({ slot, beat, slower, most, loud }, key, k) {
  if (k < 0) return { at: -Infinity, loud: .4 * loud, bursts: 0, length: 0 };
  const mirth = draw(key, k, 0), size = k ? .35 + .6 * mirth * mirth : 1;
  const bursts = Math.round(2 + (most - 2) * size);
  return { at: START + slot * (k + (k ? .12 * draw(key, k, 1) - .06 : 0)), loud: loud * size, bursts,
    length: bursts * (beat + .5 * slower * bursts) };
}

// All from 0 to 1: `pulse` is the burst of this moment, `voice` how far the
// group holds the mouth open, `air` what is left of the breath, `gasp` the open
// mouth of the intake and `mirth` how hard the face laughs altogether. `shut`
// is how far the first bursts of a loud group squeeze the eyes shut.
export function sampleLaugh(t, key, style = laughs.belly_laugh) {
  let k = Math.floor((t - START) / style.slot + .5), now = group(style, key, k);
  if (t < now.at) now = group(style, key, --k);
  const next = group(style, key, k + 1), { beat, slower } = style, { loud, bursts, length } = now, age = t - now.at;
  const intake = ramp(next.at - INTAKE, next.at - .04, t);
  let pulse = 0, spent = .7;
  if (bursts) {
    const beats = Math.min(bursts, (Math.sqrt(beat * beat + 2 * slower * age) - beat) / slower);
    // No burst comes quite on the beat, and some are half swallowed.
    const start = n => n > 0 && n < bursts ? n + .32 * draw(key, k, 20 + n) - .16 : n;
    let n = Math.min(bursts - 1, Math.floor(beats));
    if (beats < start(n)) n--;
    else if (n < bursts - 1 && beats >= start(n + 1)) n++;
    const x = (beats - start(n)) / (start(n + 1) - start(n));
    pulse = loud * (1 - .6 * n / bursts) * (n ? .55 + .45 * draw(key, k, 2 + n) : 1) * ramp(0, .35, x) * (1 - ramp(.35, 1, x));
    spent = .9 * (n + ramp(0, .8, x)) / bursts;
  }
  const opens = (at, t) => ramp(at - READY, at + .14, t);
  const squeeze = ramp(.55, .95, loud), tighter = ramp(.55, .95, next.loud);
  return {
    pulse, air: 1 - spent * (1 - intake),
    voice: Math.max(bursts ? loud * opens(now.at, t) * (1 - ramp(length - .25, length + .3, age)) : 0, next.loud * opens(next.at, t)),
    // The mouth that opened for the breath stays open for the first burst.
    gasp: ramp(next.at - INTAKE, next.at - .4 * INTAKE, t) * (1 - opens(next.at, t)) + (age < .14 && bursts ? 1 - opens(now.at, t) : 0),
    shut: Math.max(bursts ? squeeze * opens(now.at, t) * (1 - ramp(.35 * length, .85 * length, age)) : 0, tighter * opens(next.at, t)),
    mirth: loud * (bursts ? 1 - .3 * ramp(length, length + .8, age) : 1) * (1 - intake) + next.loud * intake,
  };
}
