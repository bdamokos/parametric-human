// Where a speaker's hands go. A hand leaves its resting place, prepares,
// strokes on the accent, holds, and goes on to the next stroke or sinks to the
// waist. It returns to rest only when the talk leaves time for it.
//
// A pose lists 13 numbers. The first three place the wrist, in arm lengths from
// the shoulder: out from the midline, up and ahead. The next three turn the
// hand on the forearm, in degrees: roll (0 thumb up, 90 palm up, -90 palm down),
// flex towards the palm and bend towards the thumb. Then the reach of the
// thumb and the four fingers, from -1 (closed) over 0 (relaxed) to 1 (open),
// how far they spread, and how far thumb and index finger pinch.
import { conversationEase, lastAt, randomOf } from './conversation-timing.mjs';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const lerp = (a, b, w) => a + (b - a) * w;
const mix = (a, b, w) => a.map((x, i) => lerp(x, b[i], w));
export const otherHand = side => side === 'l' ? 'r' : 'l';

// Metres in one arm length, for speeds. An adult's arm from shoulder to wrist.
const ARM = .54;
// The wrist follows the arm, and the fingers follow the wrist. Seconds.
const TRAIL = .045;
// Half the distance between the shoulders in arm lengths.
const MIDLINE = -.325;
// Strokes drawn before the least familiar one is taken.
const TRIES = 12;

// Seconds for one movement. Its middle is 1.9 times as fast as its average.
// Longer movements take longer and also go faster: about 0.7 m/s over 20 cm
// and 1.3 m/s over 60 cm. A forearm turns at up to 400 degrees a second.
function seconds(a, b, pace = 1) {
  const d = ARM * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const reach = 1.875 * d / (.42 + 1.4 * d);
  return Math.max(.2, reach, 1.875 * Math.abs(b[3] - a[3]) / 400, 1.875 * Math.abs(b[4] - a[4]) / 330) / pace;
}

const digits = (open, fan, random) => [open * .8, open + fan * .22, open + fan * .06, open - fan * .14, open - fan * .3]
  .map(x => clamp(x + .16 * (random() - .5), -1, 1));
const pose = (place, turn, fingers, spread = 0, pinch = 0) => [...place, ...turn, ...fingers, spread, pinch];

const hanging = [.15, -.975, .06], clasped = [-.13, -.88, .3];

// Hands that wait stay in front of the waist, one over the other when both are up.
function waiting(random, { pair, over }) {
  const place = pair
    ? over ? [MIDLINE + .15, -.6, .5] : [MIDLINE + .17, -.7, .44]
    : [-.06, -.68, .42];
  const roll = pair ? over ? -34 : 24 : -14;
  return pose([place[0] + .06 * (random() - .5), place[1] + .08 * (random() - .5), place[2] + .06 * (random() - .5)],
    [roll + 24 * (random() - .5), 6 + 12 * random(), -4 + 8 * random()], digits(.05 - .22 * random(), .3 * random(), random));
}

// Each form draws the wind-up and the end of a stroke from a range of places,
// directions, turns of the palm and fingers. `s` scales the way between the two.
// `both` is how readily the second hand takes part.
const FORMS = {
  // Down on the accent, or slanting out and ahead.
  beat: { both: .3, often: 1, draw(r, s, at) {
    const slant = -.5 + 1.5 * r(), roll = -46 + 76 * r(), open = -.3 + .7 * r(), fan = -.3 + r();
    return [
      pose([at[0] - .06 * s * slant, at[1] + s * (.17 + .1 * r()), at[2] - .07 * s * slant], [roll + 14 * r(), -14 - 16 * r(), 6 * r()], digits(open - .12, fan, r), .1 * r()),
      pose([at[0] + .07 * s * slant, at[1] - .03, at[2] + .1 * s * slant], [roll, 8 + 14 * r(), -8 * r()], digits(open + .2, fan, r), .2 * r()),
    ];
  } },
  // The palm turns up and moves towards the listener.
  present: { both: .42, often: .9, draw(r, s, at) {
    const out = .05 + .15 * r(), open = .15 + .45 * r(), fan = -.2 + .6 * r(), roll = 44 + 38 * r();
    return [
      pose([at[0] - s * out * .7, at[1] + .05 * s, at[2] - s * (.1 + .05 * r())], [roll - 55 - 25 * r(), 12 * r(), 0], digits(open - .5, fan, r)),
      pose([at[0] + s * out * .7, at[1] - .02 + .07 * s * r(), at[2] + s * (.06 + .1 * r())], [roll, 8 - 18 * r(), -6 + 10 * r()], digits(open, fan, r), .15 * r()),
    ];
  } },
  // Across and out with the palm down, over the whole of something.
  sweep: { both: .3, often: .45, draw(r, s, at) {
    const roll = -80 + 36 * r(), open = .1 + .5 * r(), rise = -.05 + .1 * r();
    return [
      pose([at[0] - .17 * s, at[1] + .03, at[2] - .03], [roll + 24, 10 * r(), 8 * r()], digits(open - .3, .1, r)),
      pose([at[0] + (.1 + .11 * r()) * s, at[1] + rise * s, at[2] + .05 * s * r()], [roll, 8 - 14 * r(), -12 * r()], digits(open, -.1 + .3 * r(), r), .15 * r()),
    ];
  } },
  // Two palms set something down between them.
  frame: { both: 1, often: .5, draw(r, s, at) {
    const wide = MIDLINE + .2 + .24 * r() * s, roll = 2 + 30 * r(), open = .1 + .5 * r(), set = .1 + .1 * r();
    return [
      pose([wide - .05 * r(), at[1] + set * s, at[2] - .05], [roll - 12, -12 * r(), 4], digits(open + .1, .2, r), .1 * r()),
      pose([wide + .04 * s, at[1] - .05 * s, at[2] + .05 * s], [roll, 7 * r(), -5 * r()], digits(open - .1, .2 * r(), r), .15 * r()),
    ];
  } },
  // From the side to the middle, with the fingers closing.
  gather: { both: .5, often: .4, draw(r, s, at) {
    const roll = -20 + 60 * r();
    return [
      pose([at[0] + .16 * s, at[1] + .06 * s, at[2] + .07 * s], [roll - 20, -10, 0], digits(.4 + .3 * r(), .2, r), .25 * r()),
      pose([Math.max(MIDLINE + .13, at[0] - .13 * s), at[1] - .02, at[2] - .05 * s], [roll + 16, 12 + 8 * r(), 4], digits(-.25 - .3 * r(), .2, r)),
    ];
  } },
  // Thumb and index finger hold a small point.
  pinch: { both: .12, often: .5, draw(r, s, at) {
    const roll = -48 + 50 * r(), rest = -.35 + .7 * r(), hold = .72 + .25 * r();
    return [
      pose([at[0] - .03, at[1] + .1 + .1 * s, at[2] - .03], [roll + 10, -16 * r(), 6], digits(rest, -.5, r), .1, hold * .75),
      pose([at[0] + .05 * s * r(), at[1] + .02 - .03 * s, at[2] + .06 * s], [roll, 8 + 8 * r(), -5 * r()], digits(rest, -.6, r), .15 * r(), hold),
    ];
  } },
  // The forearm rolls outwards while the wrist hardly travels.
  turn: { both: .25, often: .7, draw(r, s, at) {
    const roll = 26 + 44 * r(), open = .1 + .5 * r(), fan = .5 * r();
    return [
      pose([at[0] - .03, at[1] + .04 * s, at[2] - .03], [roll - 62 - 20 * r(), 10, 0], digits(open - .3, fan, r)),
      pose([at[0] + .06 * s, at[1] + .03 * s * r(), at[2] + .04 * s], [roll, -8 * r(), -8 * r()], digits(open, fan, r), .2 * r()),
    ];
  } },
  // Round and forward: something goes on.
  circle: { both: .22, often: .3, draw(r, s, at) {
    const roll = -10 + 40 * r(), open = .1 + .4 * r();
    return [
      pose([at[0] - .1 * s, at[1] + .02, at[2] - .09 * s], [roll - 18, 14, 6], digits(open - .2, .1, r)),
      pose([at[0] + .07 * s, at[1] - .03 * s, at[2] + .1 * s], [roll + 14, -6, -6], digits(open, .3 * r(), r), .1),
      pose([at[0] - .02 * s, at[1] + .17 * s, at[2] + .02 * s], [roll, 4, 0], digits(open, .1, r)),
    ];
  } },
};
export const GESTURE_FORMS = Object.keys(FORMS);

const COUNTING = { thumb: [0, 1, 2, 3, 4], index: [1, 2, 3, 4, 0], pinky: [4, 3, 2, 1, 0] };
function counted(count, first) {
  const fingers = [-1, -1, -1, -1, -1];
  for (const digit of COUNTING[first].slice(0, count)) fingers[digit] = 1.3;
  return fingers;
}

// Unlike the strokes a viewer may still remember: another way to go, another
// palm, other fingers.
function novelty(stroke, memory) {
  const [from, to] = stroke.poses;
  let least = 9;
  for (const old of memory) {
    if (stroke.at - old.at > 60) continue;
    const [a, b] = old.poses, now = 1 + (stroke.at - old.at) / 25;
    const way = Math.hypot(...[0, 1, 2].map(i => (to[i] - from[i]) - (b[i] - a[i]))) * 3.2;
    const place = Math.hypot(...[0, 1, 2].map(i => to[i] - b[i])) * 2.2;
    const hand = Math.abs(to[3] - b[3]) / 60 + Math.abs(to[4] - b[4]) / 60 + Math.hypot(...[6, 7, 8, 9, 10, 11, 12].map(i => to[i] - b[i])) * .5;
    least = Math.min(least, now * (way + place + hand + (old.form === stroke.form ? 0 : .5) + (old.hand === stroke.hand ? 0 : .3) + (!old.two === !stroke.two ? 0 : .4)));
  }
  return least;
}

// One hand's visits away from rest. Movements add up, so one may begin before
// the last one ends, and the way between two poses bends without a stop.
function createHand(hand) {
  const spans = [];
  let open = null;
  const last = () => open.moves.at(-1)?.pose ?? open.start;
  return {
    hand, spans,
    get up() { return !!open; },
    get pose() { return open ? last() : null; },
    get ready() { return open ? open.moves.at(-1)?.to ?? open.up : spans.at(-1)?.to ?? -Infinity; },
    raise(start, from, up) {
      open = { hand, from, up, start, moves: [] };
    },
    move(from, to, pose) {
      const before = open.moves.at(-1);
      from = Math.max(from, before?.from ?? open.from);
      open.moves.push({ from, to: Math.max(to, before?.to ?? -Infinity, from + .1), pose });
    },
    lower(down, to) {
      spans.push(Object.assign(open, { down, to }));
      open = null;
    },
  };
}

/**
 * Plan both hands of one person over all their turns. `strokes` are accents
 * and cues in time order: { t, turn, kind, strength, nuclear, automatic, small }.
 * A small one only dips a hand that is up already.
 * `restAt(t)` tells how far the resting hands are clasped, 0 to 1.
 */
export function planHands(person, strokes, { seed, restAt }) {
  const style = randomOf(seed, person.id, 'hands');
  // How long the hands stay up without a stroke, how often both are up, and
  // how fast this person moves.
  const patience = 4.4 + 3 * style(), pairs = .45 + .4 * style(), tempo = .94 + .16 * style();
  const hands = { l: createHand('l'), r: createHand('r') }, memory = [], gestures = [];
  const free = ['l', 'r'].filter(side => !person.occupied.includes(side));
  // Next to a hand with something in it, the free one keeps to its own side.
  const beside = person.occupied.length ? .14 : 0, clear = p => beside ? p.with(0, Math.max(p[0], .02)) : p;
  const waitAt = (random, options) => clear(waiting(random, options));
  const raised = () => free.filter(side => hands[side].up);
  const small = strokes.filter(stroke => stroke.small);
  // The strokes since the hands came up, and the last of them.
  let unit = null, last = null;

  const restPlace = t => mix(hanging, clasped, restAt(t));
  const fromRest = (t, to, pace) => clamp(seconds([...restPlace(t), 0, 0], to, pace), .5, .95);

  // From when a hand may move again: one on its way to rest arrives first.
  const freed = side => hands[side].up ? -Infinity : hands[side].ready + .12;

  function draw(stroke, random, room) {
    const { kind, strength, hand, automatic } = stroke, fixed = kind === 'point' || kind === 'count';
    const near = free.filter(side => freed(side) < stroke.t - 1.2), able = near.length ? near : free;
    const lively = Math.min(1.35, person.size * (.62 + .55 * strength) * (.84 + .32 * random()));
    let best = null;
    for (let i = fixed ? TRIES - 1 : 0; i < TRIES; i++) {
      const lead = free.includes(hand) ? hand : unit && random() < .8 ? unit.lead
        : able.includes(person.hand) && random() < .84 ? person.hand : able[Math.floor(random() * able.length)];
      let form = kind === 'shrug' ? 'present' : kind;
      if (automatic) {
        const weights = GESTURE_FORMS.map(name => name === 'frame' && free.length < 2 ? 0
          : FORMS[name].often * (!stroke.nuclear ? name === 'beat' ? 1.3 : .7 : name === 'beat' ? .8 : 1.2));
        let x = random() * weights.reduce((sum, w) => sum + w, 0);
        form = GESTURE_FORMS[Math.max(0, weights.findIndex(w => (x -= w) < 0))];
      }
      const two = free.length === 2 && !hand && !fixed && (kind === 'shrug' || random() < FORMS[form].both * (.75 + .5 * strength));
      let poses;
      if (form === 'point') {
        const fingers = stroke.style === 'open' ? [.4, .8, .8, .7, .6] : [-.5, 1.35, -1, -1, -1];
        poses = [pose([.12, -.32, .5], [-40, -8, 0], fingers), pose([.16, -.12, .8], [-60, 0, 0], fingers)];
      } else if (form === 'count') {
        const fingers = counted(stroke.count, person.countFrom), lean = 12 * random();
        poses = [pose([.08, -.4, .44], [-52 - lean, -8, 0], fingers), pose([.1, -.22, .47], [-66 - lean, 2, 0], fingers)];
      } else if (kind === 'shrug') {
        const wide = .12 + .16 * random(), low = -.56 + .12 * random();
        poses = [pose([wide - .1, low - .03, .42], [10, 10, 0], digits(.1, 0, random)),
          pose([wide + .1, low + .08, .5], [70 + 16 * random(), -14, -6], digits(.75, .1, random), .3)];
      } else {
        // Loud strokes go higher and further from the body.
        poses = FORMS[form].draw(random, lively, [beside - .16 + .24 * random() + .05 * lively,
          -.6 + (.12 + .2 * random()) * lively, .47 + .12 * random() + .04 * lively]).map(clear);
      }
      if (room < 1 && hands[lead].up) poses = poses.map(p => mix(hands[lead].pose, p, room));
      const found = { at: stroke.t, form, hand: lead, two, poses };
      found.value = novelty(found, memory) + .35 * random();
      if (!best || found.value > best.value) best = found;
    }
    return best;
  }

  // The second hand is no mirror: it is lower, smaller and later.
  function second(poses, random) {
    const share = .62 + .3 * random(), low = .03 + .09 * random(), aside = .08 * (random() - .5);
    const roll = 26 * (random() - .5), open = .3 * (random() - .5), middle = mix(poses[0], poses[1], .5);
    return poses.map(p => p.map((x, i) => i < 3 ? middle[i] + share * (x - middle[i]) + [aside, -low, 0][i]
      : i === 3 ? x + roll : i > 5 && i < 11 ? clamp(x + open, -1, 1) : x));
  }

  // Seconds for wind-up and stroke from where the hand is now. The stroke
  // begins before the wind-up has quite ended.
  function timing(side, poses, pace, t) {
    const [wind, end, over] = poses;
    const stroke = clamp(seconds(wind, end, pace * 1.12) + (over ? seconds(wind, over, 1.5) : 0), .2, .7);
    return { stroke, overlap: .24 * stroke, prepare: hands[side].up ? seconds(hands[side].pose, wind, tempo * 1.06) : fromRest(t, wind, tempo) };
  }
  const starts = (at, { stroke, overlap, prepare }) => at - stroke + overlap - prepare;
  const prepared = (at, times, start) => ({ ...times, prepare: at - times.stroke + times.overlap - start });

  // Lift with the palm down or inwards and roll the forearm on the way.
  function lift(side, start, up, to, target) {
    const first = target.slice();
    first[3] = clamp(target[3], -40, 0);
    for (let i = 6; i < 13; i++) first[i] *= .3;
    hands[side].raise(first, start, up);
    hands[side].move(start + .38 * (up - start), to, target);
  }

  function strike(side, poses, at, { stroke, overlap }, start) {
    const hand = hands[side], [wind, end, over] = poses, begin = at - stroke;
    if (hand.up) hand.move(start, begin + overlap, wind);
    else lift(side, start, begin + overlap, begin + overlap, wind);
    if (over) hand.move(begin, at - .42 * stroke, over);
    hand.move(over ? at - .62 * stroke : begin, at, end);
    unit.poses[side] = poses;
  }

  // A hand in the air drifts, and dips on the accents without a stroke.
  function linger(side, until, random) {
    const hand = hands[side], [wind, end] = unit.poses[side] ?? [], own = side === unit.lead ? 1 : .45;
    const way = wind ? [0, 1, 2].map(i => end[i] - wind[i]) : [0, -1, 0], length = Math.hypot(...way) || 1;
    const drift = p => p.map((x, i) => i < 3 ? x + .05 * (random() - (i === 1 ? .7 : .5)) : i === 3 ? x + 12 * (random() - .5) : i === 4 ? x * .8 + 5 * random()
      : i > 5 && i < 11 ? clamp(.86 * x + .14 * (random() - .6), -1.35, 1.35) : i > 10 ? .7 * x : x);
    // The longer it stays, the more it sinks towards the waist.
    const home = waitAt(random, { pair: raised().length > 1, over: own === 1 });
    const sink = to => mix(drift(hand.pose), home, clamp(.42 * (to - hand.ready - .2), 0, .6));
    for (const { t, strength } of small) {
      if (t < hand.ready + .1 || t > until - .15) continue;
      const by = own * (.03 + .05 * strength) * (.6 + .8 * random()) / length, next = sink(t + .3);
      hand.move(t - .16 - .06 * random(), t - .015, hand.pose.map((x, i) => i < 3 ? x + by * way[i] : i === 4 ? x + 7 * own * random() : x));
      hand.move(t - .04, t + .26 + .14 * random(), next);
    }
    if (until - hand.ready > .3) hand.move(hand.ready - .1, until, sink(until));
  }

  // After the end of a stroke a hand gives a little.
  function settle(side, until, random) {
    const hand = hands[side], end = hand.pose, wind = unit.poses[side]?.[0] ?? end, give = .06 + .1 * random();
    hand.move(last.at - .03, last.at + .26 + .1 * random(), end.map((x, i) => i < 3 ? x - give * (x - wind[i]) : i === 4 ? x * .6 : x));
    linger(side, until, random);
  }

  // Sink to the waist between strokes that lie far apart.
  function wait(side, from, latest, random) {
    const hand = hands[side], home = waitAt(random, { pair: raised().length > 1, over: side === unit.lead });
    const near = mix(hand.pose, home, .7 + .3 * random());
    hand.move(from, Math.min(from + seconds(hand.pose, near, .8), latest), near);
    unit.poses[side] = null;
    if (latest < Infinity) linger(side, latest, random);
  }

  function retire(side, down, random) {
    const hand = hands[side], loose = hand.pose.slice();
    down = Math.max(down, hand.ready - .12);
    // Turn the palm back on the way down.
    loose[3] = clamp(loose[3], -40, 4);
    loose[4] = 6;
    // Hands on their way to a clasp come from both sides, not past each other.
    if (restAt(down + .8) > .5) loose[0] = Math.max(loose[0], -.06 + .06 * random());
    for (let i = 6; i < 13; i++) loose[i] = 0;
    const length = clamp(seconds(hand.pose, [...restPlace(down + .8), 0, 0], .78 * tempo), .62, 1.1) * (1 + .08 * random());
    hand.move(down, down + .6 * length, loose);
    hand.lower(down, down + length);
  }

  // Hold the last stroke, then let the hands go in good time for the next one.
  function finish(next, random) {
    const talk = last.turn.to - last.at;
    const hold = Math.min(talk < 1.4 ? Math.max(.38, talk - .15 + .45 * random()) : .4 + .5 * random(), next - last.at - 2.6);
    let until = last.at + hold;
    for (const side of raised()) {
      const hand = hands[side], still = .3 + .25 * random();
      settle(side, last.at + Math.min(hold, still), random);
      // A long hold loses its tension before the hand drops.
      if (hold > still + .25) {
        const home = waitAt(random, { pair: raised().length > 1, over: side === unit.lead });
        hand.move(last.at + still, until + .1, mix(hand.pose, home, .25 + .3 * random()));
      }
    }
    // While the turn goes on, the hands wait at the waist before they drop.
    if (last.turn.to - until > 1.1 && next - until > 3.4) {
      for (const side of raised()) wait(side, until + (side === unit.lead ? 0 : .1 * random()), Infinity, random);
      until = Math.min(Math.max(last.turn.to + .1, until), Math.max(...raised().map(side => hands[side].ready)) + .6 + 1.6 * random(), next - 2.7);
    }
    for (const side of raised()) linger(side, until, random);
    last.gesture.release = last.at + hold;
    const order = raised().sort((a, b) => Number(b === unit.lead) - Number(a === unit.lead));
    order.forEach((side, i) => retire(side, until + i * (.06 + .3 * random()), random));
    last.gesture.to = Math.max(...order.map(side => hands[side].spans.at(-1).to));
    unit = null;
  }

  // Raise one more finger where the hand is.
  function countOn({ count }, apex) {
    const hand = hands[last.gesture.hand], end = hand.pose.slice(), up = end.slice(), fingers = counted(count, person.countFrom);
    const length = Math.min(.34, .8 * (apex - last.at));
    fingers.forEach((x, i) => {
      up[6 + i] = lerp(end[6 + i], x, .5);
      end[6 + i] = x;
    });
    up[1] += .05;
    hand.move(apex - length, apex - .35 * length, up);
    hand.move(apex - .5 * length, apex, end);
    last.gesture.counts.push({ count, at: apex });
    last.gesture.release = last.gesture.to = apex + .3;
    last.at = apex;
  }

  for (const stroke of strokes.filter(stroke => !stroke.small)) {
    const { t, turn, kind, automatic, strength } = stroke, random = randomOf(seed, person.id, t, automatic ? 'accent' : kind);
    const apex = t - .008 - .033 * random(), pace = tempo * (.9 + .22 * strength), idle = last ? apex - last.at : Infinity;
    if (!automatic && idle < .18) throw new RangeError('Give consecutive gesture cues more time');
    if (!free.length) {
      // The shoulders can still answer for hands that are full.
      if (kind !== 'shrug') continue;
      gestures.push({ kind, hand: null, from: apex - .5, stroke: apex - .3, apex, release: apex + .25, to: apex + .8, accent: t });
      last = { gesture: gestures.at(-1), turn, at: apex };
      continue;
    }
    if (kind === 'count' && last?.gesture.kind === 'count' && unit && idle <= 1.6 && (!stroke.hand || stroke.hand === last.gesture.hand)) {
      countOn(stroke, apex);
      continue;
    }
    // Hands without anything to do for a while go to rest, if there is time to
    // get there and back.
    if (unit && idle > (turn === last.turn ? patience : 2.9)) finish(apex, random);

    const after = unit ? last.at + .07 : -Infinity;
    let chosen, times, start, least;
    for (const room of unit ? [1, .72, .5, .34, .22] : [1]) {
      chosen = draw(stroke, randomOf(seed, person.id, t, 'form', room), room);
      times = timing(chosen.hand, chosen.poses, pace, apex);
      start = starts(apex, times);
      least = Math.max(after, freed(chosen.hand));
      if (start >= least) break;
    }
    if (start < least) {
      // Little time: hurry a little, or leave the accent to the head.
      const share = (apex - least) / (apex - start);
      if (automatic && share < (hands[chosen.hand].up ? .72 : .93)) continue;
      if (apex - least < .11) throw new RangeError('Give consecutive gesture cues more time');
      times = { stroke: times.stroke * share, overlap: times.overlap * share, prepare: times.prepare * share };
      start = least;
    }
    const { form, hand: lead, two, poses } = chosen, mate = otherHand(lead);
    // Clasped hands part together.
    const pair = !unit && free.length === 2 && (restAt(start) > .02 || random() < pairs);

    if (unit) {
      // Hold what was said. With time to spare, go on holding or rest at the waist.
      const held = Math.min(start - last.at, .22 + .5 * random() + .25 * (last.strength ?? 1)), spare = start - last.at - held;
      if (spare > .5 && (turn !== last.turn || random() < .4 + .4 * (spare - .5))) {
        for (const side of raised()) {
          settle(side, last.at + held, random);
          wait(side, last.at + held + (side === unit.lead ? 0 : .05 + .16 * random()), start, random);
        }
        if (hands[lead].up) {
          times = timing(lead, poses, pace, apex);
          start = Math.max(last.at + held + .45, starts(apex, times));
        }
      } else {
        // Some preparations wait for their word. Most take their time.
        if (random() < .8) start -= clamp(start - last.at - .6 * held, 0, .35 * times.prepare);
        for (const side of raised()) settle(side, start, random);
      }
      times = prepared(apex, times, start);
      last.gesture.release = Math.min(last.at + held, start);
      last.gesture.to = start;
    } else {
      if (random() < .25) start = Math.max(least, start - .06 - .2 * random());
      unit = { lead, poses: {} };
    }
    strike(lead, poses, apex, times, start);
    const late = .03 + .1 * random();
    let joins = false;
    if (two) {
      const same = second(poses, random), at = apex + late, mine = timing(mate, same, pace, at);
      const from = Math.max(hands[mate].ready + (hands[mate].up ? -.1 : .1), Math.min(start + late, starts(at, mine)));
      joins = prepared(at, mine, from).prepare > (hands[mate].up ? .55 : .93) * mine.prepare;
      if (joins) strike(mate, same, at, mine, from);
    }
    if (!joins && hands[mate].up) {
      // The other hand turns to the waist, goes along a little, and drops to
      // rest after a while.
      const hand = hands[mate], way = .1 + .12 * random(), from = start + .15 * random();
      const home = mix(hand.pose, waitAt(random, { pair: false }), .8 + .2 * random());
      const awaited = strokes.some(next => !next.automatic && next.t >= t && next.t < t + 3.2);
      if (random() < .4 && !awaited && !restAt(from + 1)) {
        retire(mate, from, random);
      } else {
        if (unit.poses[mate] || hand.pose[3] > 10) hand.move(from, from + seconds(hand.pose, home, .85), home);
        hand.move(Math.max(hand.ready - .1, apex - .8 * times.stroke + late), apex + late + .06,
          hand.pose.map((x, i) => i < 3 ? x + way * (poses[1][i] - poses[0][i]) : x));
      }
      unit.poses[mate] = null;
    } else if (!joins && pair) {
      const home = waitAt(random, { pair: true, over: false }), from = Math.max(hands[mate].ready + .1, start + .04 + .18 * random());
      const length = fromRest(apex, home, .86 * tempo);
      lift(mate, from, from + length, from + length + .1, home);
    }
    unit.lead = lead;
    const gesture = { kind: kind === 'shrug' ? kind : form, hand: lead, ...joins && { support: { hand: mate } },
      from: start, stroke: apex - times.stroke, apex, release: apex + .3, to: apex + .3, accent: t,
      ...form === 'point' && { target: stroke.target, style: stroke.style },
      ...form === 'count' && { counts: [{ count: stroke.count, at: apex }] } };
    gestures.push(gesture);
    last = { gesture, turn, at: apex, strength };
    memory.push(chosen);
  }
  if (unit) finish(Infinity, randomOf(seed, person.id, 'last rest'));
  return { gestures, hands: { l: hands.l.spans, r: hands.r.spans } };
}

/** The pose of one hand in a span, by the movements that have begun. */
export function sampleHand({ start, moves }, t) {
  let i = lastAt(moves, t), first = i;
  while (first >= 0 && moves[first].to + TRAIL > t) first--;
  const pose = (first < 0 ? start : moves[first].pose).slice();
  for (let k = first + 1; k <= i; k++) {
    const { from, to } = moves[k], before = k ? moves[k - 1].pose : start, after = moves[k].pose;
    const arm = conversationEase((t - from) / (to - from)), hand = conversationEase((t - from - TRAIL) / (to - from));
    for (let j = 0; j < pose.length; j++) pose[j] += (j < 4 ? arm : hand) * (after[j] - before[j]);
  }
  return pose;
}

/** How far a hand is away from rest, 0 to 1. */
export function handShare(span, t) {
  return conversationEase((t - span.from) / (span.up - span.from)) * (1 - conversationEase((t - span.down) / (span.to - span.down)));
}

export function spanAt(spans, t) {
  const span = spans[lastAt(spans, t)];
  return span && t < span.to ? span : null;
}
