// The way from one handshape to another. Digits that close last leave first: a
// thumb across a fist lifts off, goes round the fingers and lets them open. The
// two hands open no further than they need to pass from one to the other. The
// whole way is planned before it is used, so any moment can be asked for, in
// any order.
import { handModel, namedAngles } from '../shared/hand-model.mjs';
import { buried, handSkin, overlap, relax } from '../shared/hand-contact.mjs';
import { planHandshape, readHandshape } from './handshapes.mjs';

const DEG = Math.PI / 180, { max, min } = Math;
// Steps along the way: one for every two degrees that the busiest joint turns.
const most = 96, least = 12;
// A pose on the way holds the angles, then how far digits and the palm may be
// pressed in there. A clenched hand lets go of that as it opens.
const pressed = (values, { digits = 0, palm = 0 } = {}, share = 1) => Float64Array.of(...values, share * digits, share * palm);
// Every digit clear of the others and of the palm, but for a slight press.
// `depths` keeps how deep the digits and their nails are.
const clear = (skin, pose, depths, i, slack = 0) => {
  const { digits, palm, nails } = overlap(skin, pose), [softDigits, softPalm] = pose.slice(-2);
  if (depths) depths[i] = max(digits - softDigits, nails);
  return digits < .0005 + softDigits + slack && nails < .0005 && palm < .0014 + softPalm && buried(skin) < .0003;
};
const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
const span = (a, b) => a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0);

// From a finished handshape to one with every digit free, by steps that never
// pass through each other.
function opening(skin, closed, { lead, press, brief, contacts = [] }, fists) {
  const { model } = skin, way = [pressed(closed, press)], values = Float64Array.from(closed);
  // The fingers let go of each other once the thumb is off them.
  let held = 1;
  const go = (change, count, hold = 0) => {
    const before = held;
    held = hold;
    const from = way.at(-1), to = Float64Array.from(from);
    for (const a of model.angles) {
      const value = change(a, from[a.index]);
      if (value !== undefined) to[a.index] = Math.max(a.low, Math.min(a.high, value));
    }
    // One short step at a time, so that the way between two of them is free too.
    for (let k = 1; k < 90; k++) {
      const share = Math.max(hold, before * (1 - 2 * k / count)), soft = press && { digits: share * press.digits, palm: share * press.palm };
      relax(skin, values, mix(from, to, Math.min(1, k / count)), [], { easy: true, steps: 1, loose: .6, stride: .03, press: soft });
      const pose = pressed(values, soft), step = span(pose, way.at(-1));
      way.push(pose);
      if (k >= count && step < .004) break;
    }
  };
  const thumb = spot => ({ digit, control }) => digit === 'thumb' && control in spot ? spot[control] * DEG : undefined;
  const last = lead && !lead.includes('thumb');
  if (last) {
    go(thumb(brief ? { abduct: 20, flex: 12, mcp: 12, ip: 12 } : { abduct: 20, flex: -16, mcp: 0, ip: 0 }), 24, 1);
  }
  // On a brief way, fingers stay closed that are closed in both shapes, and so do
  // closed ones beside fingers that stand up. Where the thumb has to come out
  // from under a finger, it leaves to the side and the fingers let it go.
  const under = contacts.some(({ a, b }) => /^thumb\..*back$/.test(a) && fists.includes(b.split('.')[0]));
  const free = thumb(brief ? { abduct: 20, flex: under ? 0 : 14, mcp: 10, ip: 10 } : { abduct: 20, flex: -12, roll: 0, mcp: 0, ip: 0 });
  const bends = model.angles.filter(({ digit, control }) => digit !== 'thumb' && control === 'pip'), up = brief && bends.some(({ index }) => closed[index] < .8);
  const stay = new Set([...under ? [] : fists, ...up ? bends.filter(({ index }) => closed[index] > 1.5).map(({ digit }) => digit) : []]);
  go((a, now) => {
    if (a.digit === 'thumb') return free(a);
    if (stay.has(a.digit)) return undefined;
    if (a.control === 'mcp') return .35 * now;
    if (a.control === 'pip' || a.control === 'dip') return .4 * now;
    if (a.control === 'spread') return ({ index: 9, middle: 1, ring: -7, pinky: -16 })[a.digit] * DEG;
  }, 24, stay.size ? 1 : 0);
  return way;
}

// Thumb and fingers go at the same time, or the thumb slips in or out while the
// fingers are half open: when it starts and ends, and how many degrees it lifts.
const together = [[0, 1, 0], [.2, .8, 0], [.3, .9, 7], [.1, .7, 7], [.2, .8, 10], [0, 1, 7]];
// Else the fingers go straight from one shape to the other while the thumb stands a
// little off them: degrees to the side and back, and how far the parts overlap.
// Fingers that brush each other on the way are parted later. Ways where they
// hardly do come first.
const lifts = [[0, 0], [6, 8], [14, 14], [4, 26], [22, 24]].flatMap(([abduct, flex]) => [.3, .12].map(overlap => ({ abduct: abduct * DEG, flex: flex * DEG, overlap })));
const brushes = [.0008, .0025];
const eased = u => { u = max(0, min(1, u)); return u * u * (3 - 2 * u); };
function* lifted(skin, one, two) {
  const { angles } = skin.model, steps = Math.max(16, Math.ceil(span(one, two) / (2 * DEG)));
  const ways = [], passes = (way, by) => way.slice(1, -1).every(pose => clear(skin, pose, null, 0, by));
  for (const [from, to, lift] of together) {
    const way = Array.from({ length: steps + 1 }, (_, k) => {
      const t = k / steps, thumb = (t - from) / (to - from), off = lift * DEG * 4 * eased(thumb) * (1 - eased(thumb));
      return one.map((value, i) => {
        const { digit, control, low, easy } = angles[i] ?? {}, now = value + (two[i] - value) * eased(digit === 'thumb' ? thumb : t);
        return digit === 'thumb' && off ? max(low, min(max(easy, now), control === 'abduct' ? now + off : control === 'flex' ? now - off : now)) : now;
      });
    });
    ways.push(way);
  }
  for (const { abduct, flex, overlap: over } of lifts) {
    const off = angles.map(({ digit, control, low, easy }, i) => digit !== 'thumb' ? null : max(low, min(max(easy, one[i], two[i]), control === 'abduct' ? max(one[i], two[i]) + abduct : control === 'flex' ? min(one[i], two[i]) - flex : control === 'roll' ? (one[i] + two[i]) / 2 : min(one[i], two[i]))));
    const way = Array.from({ length: steps + 1 }, (_, k) => {
      const t = k / steps, out = eased(t / .4), back = eased((t - .6) / .4), fingers = eased((t - .4 + over) / (.2 + 2 * over));
      return one.map((value, i) => {
        if (off[i] === undefined || off[i] === null) return value + (two[i] - value) * fingers;
        return value + (off[i] - value) * out + (two[i] - off[i]) * back;
      });
    });
    ways.push(way);
  }
  for (const by of brushes) for (const [i, way] of ways.entries()) if (way && passes(way, by)) {
    ways[i] = null;
    yield way;
  }
}

// A handshape that was solved before brings its `values`.
const finished = (skeleton, side, shape) => shape.values ?? planHandshape(skeleton, side, shape).values;
const known = new WeakMap();
function wayOut(skeleton, side, shape, fists) {
  const model = handModel(skeleton, side), key = readHandshape(shape);
  // A hand that holds nothing is open already.
  if (!key.contacts && !key.press && !key.lead) return [pressed(finished(skeleton, side, shape))];
  if (!known.has(model)) known.set(model, new WeakMap());
  const ways = known.get(model);
  if (!ways.has(key)) ways.set(key, new Map());
  const outs = ways.get(key), name = fists.join();
  if (!outs.has(name)) outs.set(name, opening(handSkin(skeleton, side), finished(skeleton, side, shape), key, fists));
  return outs.get(name);
}

// `from` and `to` are names of handshapes or handshapes. `at(u)` gives the
// joint angles for u from 0 to 1, `apply(u)` poses the hand. `length` is how far
// the busiest joint turns on the way, in radians, sideways swings counted more. A `brief` way first tries to
// pass with no more than a lift of the thumb.
export function planHandTransition(skeleton, side, from, to, { brief = false } = {}) {
  const model = handModel(skeleton, side), skin = handSkin(skeleton, side), ends = [from, to].map(shape => pressed(finished(skeleton, side, shape), readHandshape(shape).press));
  const fists = brief ? model.angles.filter(({ control, index }) => control === 'pip' && ends.every(end => end[index] > 1.5)).map(({ digit }) => digit) : [];
  // Two fingers may still be in each other once a way is smooth. Then another one
  // is tried, and the way where they press least is taken.
  let best = null;
  if (skin && brief) for (const way of lifted(skin, ...ends)) {
    const plan = smoothed(model, skin, way, ends, brief);
    if (!best || plan.worst < best.worst) best = plan;
    if (best.worst < fine) break;
  }
  if (best?.worst < rough) return best;
  // Most hands get from one to the other straight away. The rest open first, as
  // little as they need to.
  let way = skin ? null : ends;
  const parts = 12, part = (list, share) => list.slice(0, 1 + Math.round(share * (list.length - 1)));
  for (let k = 0; k <= parts && !way; k++) {
    const [a, b] = k ? [from, to].map(shape => part(wayOut(skeleton, side, shape, fists), k / parts)) : ends.map(end => [end]), one = a.at(-1), two = b.at(-1);
    const steps = Math.max(2, Math.ceil(span(one, two) / (3 * DEG))), between = [];
    let free = true;
    for (let i = 1; i < steps && free; i++) {
      between.push(mix(one, two, i / steps));
      free = clear(skin, between.at(-1));
    }
    if (free) way = [...a, ...between, ...b.reverse()];
    else if (k === parts) way = [...a, ...b.reverse()];
  }
  const plan = smoothed(model, skin, way, ends, brief);
  return best && best.worst <= plan.worst ? best : plan;
}

// How deep fingers may be in each other on a smooth way, beyond what they press:
// good enough to stop looking, and too much to be shown.
const fine = .0006, rough = .001;
function smoothed(model, skin, way, ends, brief) {
  // Even steps along the way, with its corners rounded off. A finger that swings
  // sideways past its neighbour takes its time.
  const weights = Array.from(ends[0], (_, i) => model.angles[i]?.control === 'spread' ? 2.5 : 1), turn = (a, b) => a.reduce((most, value, i) => max(most, weights[i] * Math.abs(value - b[i])), 0);
  const length = [0];
  for (let i = 1; i < way.length; i++) length.push(length[i - 1] + Math.max(1e-9, turn(way[i - 1], way[i])));
  const along = distance => {
    let i = 1;
    while (i < way.length - 1 && length[i] < distance) i++;
    return mix(way[i - 1], way[i], Math.min(1, (distance - length[i - 1]) / (length[i] - length[i - 1])));
  };
  let samples = max(least, min(most, Math.ceil(length.at(-1) / (2 * DEG))));
  let path = Array.from({ length: samples + 1 }, (_, i) => along(length.at(-1) * i / samples));
  // Try the roundest first: it is nearly always free.
  const depths = [[], []];
  for (const passes of [8, 4, 2, 1]) {
    let round = path;
    for (let pass = 0; pass < passes; pass++) round = round.map((p, i) => i && i < samples ? p.map((v, j) => .25 * round[i - 1][j] + .5 * v + .25 * round[i + 1][j]) : p);
    const deep = [];
    if (skin && !round.every((p, i) => clear(skin, p, deep, i))) continue;
    path = round;
    depths[0] = deep;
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
  // Fingers on their way into a fist press late: halfway they lie at another
  // angle, where flesh gives less.
  const tightest = max(...ends.map(end => end.at(-2)));
  // A shape may press less than it is allowed to. Then the way does so too.
  const deepest = skin && brief ? max(...ends.map(end => overlap(skin, end).digits)) : Infinity;
  const soft = pose => tightest && min(deepest, pose.at(-2) ** 2 / tightest);
  // Part any two digits that still press into each other, there or halfway to
  // the next sample.
  const deep = (half, i) => depths[half][i] ??= (pose => { const { digits, nails } = overlap(skin, pose); return max(digits - soft(pose), nails); })(half ? curve(i, .5) : path[i]);
  // Two fingers may press past each other within a single degree, so that a brief
  // way, which lets them brush, is looked at twice as often.
  if (skin && brief && samples > least) {
    path = Array.from({ length: 2 * samples + 1 }, (_, i) => i % 2 ? curve(i >> 1, .5) : path[i >> 1]);
    depths[0] = depths[0].flatMap(deep => [deep, undefined]);
    samples *= 2;
  }
  if (skin) for (let round = 0; round < 3; round++) {
    const tight = path.map((p, i) => i > 0 && i < samples && deep(0, i) > .0003);
    for (let i = 0; i < samples; i++) if (deep(1, i) > .0004) tight[i] = tight[i + 1] = true;
    tight[0] = tight[samples] = false;
    if (!tight.some(Boolean)) break;
    path = path.map((p, i) => tight[i] ? relax(skin, Float64Array.from(p), p, [], { easy: true, steps: 4, press: { digits: soft(p), palm: p.at(-1) } }) : p);
    // Only what moved, and the curve beside it, needs another look.
    tight.forEach((moved, i) => {
      if (!moved) return;
      delete depths[0][i];
      for (let k = i - 2; k <= i + 1; k++) delete depths[1][k];
    });
  }
  const worst = skin && brief ? path.reduce((most, _, i) => max(most, i && i < samples ? deep(0, i) : 0, i < samples ? deep(1, i) : 0), 0) : 0;
  function at(u) {
    const t = max(0, min(1, u)), s = samples * t * t * (.25 * (3 - 2 * t) + .75 * t * (t * (6 * t - 15) + 10)), i = min(samples - 1, Math.floor(s));
    return curve(i, s - i).slice(0, -2);
  }
  return { model, at, worst, length: length.at(-1), angles: u => namedAngles(model, at(u)), apply(u) { model.apply(at(u)); } };
}
