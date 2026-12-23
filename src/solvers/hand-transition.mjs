// The way from one handshape to another. Digits that close last leave first: a
// thumb across a fist lifts off, goes round the fingers and lets them open. The
// two hands open no further than they need to pass from one to the other. The
// whole way is planned before it is used, so any moment can be asked for, in
// any order.
import { handModel, namedAngles } from '../shared/hand-model.mjs';
import { buried, handSkin, overlap, relax } from '../shared/hand-contact.mjs';
import { planHandshape, readHandshape } from './handshapes.mjs';

const DEG = Math.PI / 180, { max, min } = Math;
const samples = 96;
// A pose on the way holds the angles, then how far digits and the palm may be
// pressed in there. A clenched hand lets go of that as it opens.
const pressed = (values, { digits = 0, palm = 0 } = {}, share = 1) => Float64Array.of(...values, share * digits, share * palm);
// Every digit clear of the others and of the palm, but for a slight press.
const clear = (skin, pose) => {
  const { digits, palm } = overlap(skin, pose), [softDigits, softPalm] = pose.slice(-2);
  return digits < .0005 + softDigits && palm < .0014 + softPalm && buried(skin) < .0003;
};
const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
const span = (a, b) => a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0);

// From a finished handshape to one with every digit free, by steps that never
// pass through each other.
function opening(skin, closed, { lead, press }) {
  const { model } = skin, way = [pressed(closed, press)], values = Float64Array.from(closed);
  const go = (change, count) => {
    const tight = way.length === 1;
    const from = way.at(-1), to = Float64Array.from(from);
    for (const a of model.angles) {
      const value = change(a, from[a.index]);
      if (value !== undefined) to[a.index] = Math.max(a.low, Math.min(a.high, value));
    }
    // One short step at a time, so that the way between two of them is free too.
    for (let k = 1; k < 90; k++) {
      const share = tight ? Math.max(0, 1 - 2 * k / count) : 0, soft = press && { digits: share * press.digits, palm: share * press.palm };
      relax(skin, values, mix(from, to, Math.min(1, k / count)), [], { steps: 1, loose: .6, stride: .03, press: soft });
      const pose = pressed(values, soft), step = span(pose, way.at(-1));
      way.push(pose);
      if (k >= count && step < .004) break;
    }
  };
  const thumb = spot => ({ digit, control }) => digit === 'thumb' && control in spot ? spot[control] * DEG : undefined;
  const last = lead && !lead.includes('thumb');
  if (last) {
    go(thumb({ abduct: 42, flex: -16, mcp: 0, ip: 0 }), 24);
    go(thumb({ abduct: -8, flex: -24, roll: 0 }), 24);
  }
  const free = thumb({ abduct: 30, flex: -12, roll: 0, mcp: 0, ip: 0 });
  go((a, now) => {
    if (a.digit === 'thumb') return last ? undefined : free(a);
    if (a.control === 'mcp') return .35 * now;
    if (a.control === 'pip' || a.control === 'dip') return .4 * now;
    if (a.control === 'spread') return ({ index: 9, middle: 1, ring: -7, pinky: -16 })[a.digit] * DEG;
  }, 24);
  return way;
}

const known = new WeakMap();
function wayOut(skeleton, side, shape) {
  const model = handModel(skeleton, side), skin = handSkin(skeleton, side), wanted = readHandshape(shape);
  if (typeof shape !== 'string') return opening(skin, planHandshape(skeleton, side, shape).values, wanted);
  if (!known.has(model)) known.set(model, new Map());
  const ways = known.get(model);
  if (!ways.has(shape)) ways.set(shape, opening(skin, planHandshape(skeleton, side, shape).values, wanted));
  return ways.get(shape);
}

// `from` and `to` are names of handshapes or handshapes. `at(u)` gives the
// joint angles for u from 0 to 1, `apply(u)` poses the hand.
export function planHandTransition(skeleton, side, from, to) {
  const model = handModel(skeleton, side), skin = handSkin(skeleton, side);
  let way;
  if (!skin) way = [from, to].map(shape => pressed(planHandshape(skeleton, side, shape).values));
  else {
    const ways = [from, to].map(shape => wayOut(skeleton, side, shape)), parts = 12;
    const part = (list, share) => list.slice(0, 1 + Math.round(share * (list.length - 1)));
    for (let k = 0; k <= parts && !way; k++) {
      const [a, b] = ways.map(list => part(list, k / parts)), one = a.at(-1), two = b.at(-1);
      const steps = Math.max(2, Math.ceil(span(one, two) / (3 * DEG))), between = [];
      let free = true;
      for (let i = 1; i < steps && free; i++) {
        between.push(mix(one, two, i / steps));
        free = clear(skin, between.at(-1));
      }
      if (free) way = [...a, ...between, ...b.reverse()];
    }
    way ??= [...ways[0], ...ways[1].slice().reverse()];
  }
  // Even steps along the way, with its corners rounded off.
  const length = [0];
  for (let i = 1; i < way.length; i++) length.push(length[i - 1] + Math.max(1e-9, span(way[i - 1], way[i])));
  const along = distance => {
    let i = 1;
    while (i < way.length - 1 && length[i] < distance) i++;
    return mix(way[i - 1], way[i], Math.min(1, (distance - length[i - 1]) / (length[i] - length[i - 1])));
  };
  let path = Array.from({ length: samples + 1 }, (_, i) => along(length.at(-1) * i / samples));
  // Try the roundest first: it is nearly always free.
  for (const passes of [8, 4, 2, 1]) {
    let round = path;
    for (let pass = 0; pass < passes; pass++) round = round.map((p, i) => i && i < samples ? p.map((v, j) => .25 * round[i - 1][j] + .5 * v + .25 * round[i + 1][j]) : p);
    if (skin && !round.every(p => clear(skin, p))) continue;
    path = round;
    break;
  }
  const sampleAt = i => path[max(0, min(samples, i))];
  // A smooth curve through the samples, `f` of the way from one to the next.
  const curve = (i, f) => {
    const [a, b, c, d] = [-1, 0, 1, 2].map(k => sampleAt(i + k));
    return b.map((v, j) => {
      const { low = 0, high = 1 } = model.angles[j] ?? {};
      const value = v + .5 * f * (c[j] - a[j] + f * (2 * a[j] - 5 * v + 4 * c[j] - d[j] + f * (3 * (v - c[j]) + d[j] - a[j])));
      return max(low, min(high, value));
    });
  };
  // Part any two digits that still press into each other, there or halfway to
  // the next sample.
  const depths = [[], []], deep = (half, i) => depths[half][i] ??= (pose => overlap(skin, pose).digits - pose.at(-2))(half ? curve(i, .5) : path[i]);
  if (skin) for (let round = 0; round < 3; round++) {
    const tight = path.map((p, i) => i > 0 && i < samples && deep(0, i) > .0003);
    for (let i = 0; i < samples; i++) if (deep(1, i) > .0004) tight[i] = tight[i + 1] = true;
    tight[0] = tight[samples] = false;
    if (!tight.some(Boolean)) break;
    path = path.map((p, i) => tight[i] ? relax(skin, Float64Array.from(p), p, [], { steps: 4, press: { digits: p.at(-2), palm: p.at(-1) } }) : p);
    // Only what moved, and the curve beside it, needs another look.
    tight.forEach((moved, i) => {
      if (!moved) return;
      delete depths[0][i];
      for (let k = i - 2; k <= i + 1; k++) delete depths[1][k];
    });
  }
  function at(u) {
    const t = max(0, min(1, u)), s = samples * t * t * (.25 * (3 - 2 * t) + .75 * t * (t * (6 * t - 15) + 10)), i = min(samples - 1, Math.floor(s));
    return curve(i, s - i).slice(0, -2);
  }
  return { model, at, angles: u => namedAngles(model, at(u)), apply(u) { model.apply(at(u)); } };
}
