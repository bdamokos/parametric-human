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
// Free strokes stay below this height and this far out, in arm lengths from
// the shoulder. Beyond it they give way.
const HIGH = -.22, WIDE = .16;
// Metres from the wrist to the fingertips, and what a leaning trunk adds.
const REACH = .27;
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

// Fingers in the air are straighter than on a hand that hangs, which would
// look like a claw up there. `open` runs from -1 (a loose fist) to 1.
const digits = (open, fan, random) => [open * .8, open + fan * .22, open + fan * .06, open - fan * .14, open - fan * .3]
  .map(x => clamp(.36 + .64 * x + .14 * (random() - .5), -1, 1));
const pose = (place, turn, fingers, spread = 0, pinch = 0) => [...place, ...turn, ...fingers, spread, pinch];

const hanging = [.15, -.975, .06], clasped = [-.13, -.88, .3];

// Hands that wait stay in front of the waist, one higher than the other and
// clear of it when both are up.
function waiting(random, { pair, over }) {
  const place = pair
    ? over ? [MIDLINE + .21, -.58, .47] : [MIDLINE + .23, -.7, .42]
    : [-.15 + .12 * random(), -.63 + .1 * random(), .45];
  const roll = pair ? over ? -26 : 8 : -26 + 34 * random();
  return pose([place[0] + .06 * (random() - .5), place[1] + .08 * (random() - .5), place[2] + .06 * (random() - .5)],
    [roll + 18 * (random() - .5), 2 + 9 * random(), -4 + 8 * random()], digits(.24 - .2 * random(), .3 * random(), random));
}

// A hand with the palm down keeps its wrist up. One on its edge may give a little.
const droop = (roll, r) => roll < -14 ? -9 + 10 * r() : -2 + 10 * r();

// Each form draws the wind-up and the end of a stroke from a range of places,
// directions, turns of the palm and fingers. `s` scales the way between the two.
// `both` is how readily the second hand takes part.
const FORMS = {
  // Down on the accent, or slanting out and ahead.
  beat: { both: .3, often: 1, draw(r, s, at) {
    const slant = -.5 + 1.5 * r(), roll = -30 + 66 * r(), open = .02 + .56 * r(), fan = -.3 + r(), high = .1 + .15 * r() * r();
    return [
      pose([at[0] - .06 * s * slant, at[1] + s * high, at[2] - .07 * s * slant], [roll + 14 * r(), -12 - 14 * r(), 6 * r()], digits(open - .12, fan, r), .1 * r()),
      pose([at[0] + .07 * s * slant, at[1] - .03, at[2] + .1 * s * slant], [roll, droop(roll, r), -8 * r()], digits(open + .2, fan, r), .2 * r()),
    ];
  } },
  // The palm turns up and moves towards the listener.
  present: { both: .42, often: .9, draw(r, s, at) {
    const out = .05 + .15 * r(), open = .15 + .45 * r(), fan = -.2 + .6 * r(), roll = 44 + 38 * r();
    return [
      pose([at[0] - s * out * .7, at[1] + .05 * s, at[2] - s * (.1 + .05 * r())], [roll - 55 - 25 * r(), 12 * r(), 0], digits(open - .35, fan, r)),
      pose([at[0] + s * out * .7, at[1] - .02 + .07 * s * r(), at[2] + s * (.06 + .1 * r())], [roll, 8 - 18 * r(), -6 + 10 * r()], digits(open, fan, r), .15 * r()),
    ];
  } },
  // Across and out with the palm down, over the whole of something.
  sweep: { both: .12, often: .45, draw(r, s, at) {
    const roll = -80 + 36 * r(), open = .1 + .5 * r(), rise = -.05 + .1 * r();
    return [
      pose([at[0] - .17 * s, at[1] + .03, at[2] - .03], [roll + 24, 10 * r(), 8 * r()], digits(open - .3, .1, r)),
      pose([at[0] + (.1 + .11 * r()) * s, at[1] + rise * s, at[2] + .05 * s * r()], [roll, 2 - 12 * r(), -12 * r()], digits(open, -.1 + .3 * r(), r), .15 * r()),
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
      pose([Math.max(MIDLINE + .13, at[0] - .13 * s), at[1] - .02, at[2] - .05 * s], [roll + 16, 5 + 8 * r(), 4], digits(-.05 - .28 * r(), .2, r)),
    ];
  } },
  // Thumb and index finger hold a small point.
  pinch: { both: .12, often: .5, draw(r, s, at) {
    const roll = -28 + 44 * r(), rest = .05 + .4 * r(), hold = .72 + .25 * r();
    return [
      pose([at[0] - .03, at[1] + .1 + .1 * s, at[2] - .03], [roll + 10, -16 * r(), 6], digits(rest, -.5, r), .1, hold * .75),
      pose([at[0] + .05 * s * r(), at[1] + .02 - .03 * s, at[2] + .06 * s], [roll, droop(roll, r), -5 * r()], digits(rest, -.6, r), .15 * r(), hold),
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
    // Two ways up from rest show more than two strokes in the air.
    least = Math.min(least, (old.opens && stroke.opens ? .6 : 1) * now * (way + place + hand + (old.form === stroke.form ? 0 : .5) + (old.hand === stroke.hand ? 0 : .3) + (!old.two === !stroke.two ? 0 : .4)));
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
  const patience = 3 + 2.2 * style(), pairs = .06 + .16 * style(), tempo = .94 + .16 * style();
  const hands = { l: createHand('l'), r: createHand('r') }, memory = [], gestures = [];
  const free = ['l', 'r'].filter(side => !person.occupied.includes(side));
  // Next to a hand with something in it, the free one keeps to its own side.
  const beside = person.occupied.length ? .2 : 0, { room } = person;
  // Below the shoulder, and on this side of the middle between two people.
  function clear(side, p) {
    const out = p.slice(), sign = side === 'l' ? 1 : -1;
    if (beside) out[0] = Math.max(out[0], out[1] < -.45 ? .2 : .1);
    if (out[1] > HIGH) out[1] = HIGH + .35 * (out[1] - HIGH);
    if (out[0] > WIDE) out[0] = WIDE + .4 * (out[0] - WIDE);
    // Towards the listener, not folded back to the own shoulder.
    const high = clamp((out[1] + .55) / .22, 0, 1), near = lerp(.4, .52, high);
    if (out[2] < near) out[2] = near - .35 * (near - out[2]);
    if (room) {
      const over = out[2] * room.ahead + sign * (out[0] - MIDLINE) * room.left - (room.metres - REACH) / ARM;
      if (over > 0) {
        out[2] -= over * room.ahead;
        out[0] = Math.max(MIDLINE + .06, out[0] - sign * over * room.left);
      }
    }
    // The forearm of a high hand is steep, and in front of the chest it points
    // inwards. A palm turned down would face ahead like a stop sign there, and
    // one turned up would face the speaker.
    const inward = clamp((.15 - out[0]) / .3, 0, 1);
    out[3] = clamp(out[3], lerp(-85, lerp(-16, -42, inward), high), lerp(95, lerp(45, -12, inward), high));
    // With the palm down the wrist holds the hand up.
    out[4] = Math.min(out[4], lerp(12, -13, clamp((-out[3] - 4) / 32, 0, 1)));
    return out;
  }
  const waitAt = (side, random, options) => clear(side, waiting(random, options));
  const raised = () => free.filter(side => hands[side].up);
  const small = strokes.filter(stroke => stroke.small);
  // The strokes since the hands came up, and the last of them.
  let unit = null, last = null;

  const restPlace = t => mix(hanging, clasped, restAt(t));
  const fromRest = (t, to, pace) => clamp(seconds([...restPlace(t), 0, 0], to, (.88 - .16 * restAt(t)) * pace), .58 + .17 * restAt(t), 1.1);

  // From when a hand may move again: one on its way to rest arrives first.
  const freed = side => hands[side].up ? -Infinity : hands[side].ready + .12;

  function draw(stroke, random, share) {
    const { kind, strength, hand, automatic } = stroke, fixed = kind === 'point' || kind === 'count';
    const near = free.filter(side => freed(side) < stroke.t - 1.2), able = near.length ? near : free;
    const lively = Math.min(1.35, person.size * (.62 + .55 * strength) * (.84 + .32 * random()) * (.74 + .5 * (stroke.lively ?? .6))) * (unit || !automatic ? 1 : .82);
    let best = null;
    for (let i = fixed ? TRIES - 1 : 0; i < TRIES; i++) {
      // After two strokes with one hand the other one takes over or joins in.
      const alone = Math.max(0, (unit?.alone ?? 0) - 1), other = unit && otherHand(unit.lead);
      const lead = free.includes(hand) ? hand : unit && random() < .8 ? alone && able.includes(other) && random() < .3 ? other : unit.lead
        : able.includes(person.hand) && random() < .84 ? person.hand : able[Math.floor(random() * able.length)];
      let form = kind === 'shrug' ? 'present' : kind;
      if (automatic) {
        const weights = GESTURE_FORMS.map(name => name === 'frame' && free.length < 2 ? 0
          : FORMS[name].often * (!stroke.nuclear ? name === 'beat' ? 1.3 : .7 : name === 'beat' ? .8 : 1.2));
        let x = random() * weights.reduce((sum, w) => sum + w, 0);
        form = GESTURE_FORMS[Math.max(0, weights.findIndex(w => (x -= w) < 0))];
      }
      // A hand that is up already joins in more readily.
      const two = free.length === 2 && !hand && !fixed && (kind === 'shrug' || random() < FORMS[form].both * (.75 + .5 * strength) + (hands[otherHand(lead)].up ? .3 : .3 * alone));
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
          -.6 + (.12 + .2 * random()) * lively, .47 + .12 * random() + .04 * lively]).map(p => clear(lead, p));
      }
      if (share < 1 && hands[lead].up) poses = poses.map(p => mix(hands[lead].pose, p, share));
      const found = { at: stroke.t, form, hand: lead, two, poses, opens: !unit };
      found.value = novelty(found, memory) + .35 * random();
      if (!best || found.value > best.value) best = found;
    }
    return best;
  }

  // The second hand is no mirror: it is lower, smaller and later.
  function second(side, poses, random) {
    const share = .62 + .3 * random(), low = .03 + .09 * random(), aside = .08 * (random() - .5);
    const roll = 20 * (random() - .5), open = .3 * (random() - .5), middle = mix(poses[0], poses[1], .5);
    return poses.map(p => clear(side, p.map((x, i) => i < 3 ? middle[i] + share * (x - middle[i]) + [aside, -low, 0][i]
      : i === 3 ? x + roll : i > 5 && i < 11 ? clamp(x + open, -1, 1) : x)));
  }

  // Now and then a speaker beats once or twice more with the same shape in the
  // same place.
  function echo(side, random) {
    const end = unit.poses[side][1].map((x, i) => i < 3 ? x + .04 * (random() - .5) : i < 6 ? x + 8 * (random() - .5) : x), high = .07 + .07 * random();
    return [end.map((x, i) => i < 3 ? x + [-.02, high, -.05][i] : i === 4 ? x - 10 : x), end].map(p => clear(side, p));
  }

  // Seconds for wind-up and stroke from where the hand is now. The stroke
  // begins before the wind-up has quite ended.
  function timing(side, poses, pace, t) {
    const [wind, end, over] = poses;
    const stroke = clamp(over ? Math.max(seconds(wind, end, pace) + seconds(wind, over, 1.5), seconds(over, end, pace) / .62) : seconds(wind, end, pace * 1.12), .2, .8);
    if (!hands[side].up) return { stroke, overlap: .24 * stroke, prepare: fromRest(t, wind, tempo) };
    // By then the hand may have sunk towards the waist.
    const now = hands[side].pose, sunk = mix(now, [-.15, -.6, .45, ...now.slice(3)], clamp(.4 * (t - hands[side].ready - .5), 0, .7));
    return { stroke, overlap: .24 * stroke, prepare: Math.max(seconds(now, wind, tempo * .92), seconds(sunk, wind, tempo * .92)) };
  }
  const starts = (at, { stroke, overlap, prepare }) => at - stroke + overlap - prepare;
  const prepared = (at, times, start) => ({ ...times, prepare: at - times.stroke + times.overlap - start });

  // Lift with the palm down or inwards and roll the forearm on the way.
  function lift(side, start, up, to, target) {
    const first = target.slice();
    first[3] = clamp(target[3], -40, 0);
    for (let i = 6; i < 13; i++) first[i] *= .6;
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

  // A hand in the air keeps time: it beats lightly on the accents without a
  // stroke of their own, and drifts in between.
  function linger(side, until, random, beats = small) {
    const hand = hands[side], [wind, end] = unit.poses[side] ?? [], own = side === unit.lead ? 1 : .55;
    // Mostly down, and a little along the way of the last stroke.
    const way = wind ? [0, 1, 2].map(i => .5 * (end[i] - wind[i]) + (i === 1 ? -.08 : 0)) : [0, -1, .3], length = Math.hypot(...way) || 1;
    const drift = p => {
      const way = 2 * Math.PI * random(), far = .05 + .05 * random(), aside = [far * Math.cos(way), .7 * far * (Math.sin(way) - .5), far * Math.sin(way)];
      return p.map((x, i) => i < 3 ? x + aside[i] : i === 3 ? x + 14 * (random() - .5) : i === 4 ? x * .7 + 5 * (random() - .4)
      : i > 5 && i < 11 ? lerp(x, .25 + .6 * random(), Math.abs(x) > 1 ? .5 : .2) : i > 10 ? .7 * x : x);
    };
    // The longer it stays, the more it sinks towards the waist.
    const home = waitAt(side, random, { pair: raised().length > 1, over: own === 1 });
    const sink = (to, most = .75) => mix(drift(hand.pose), home, clamp(.85 * (to - hand.ready) + (hand.pose[0] > .1 ? .12 : 0), 0, most));
    const roam = until => {
      while (until - hand.ready > .2) {
        const next = hand.ready + .5 + .4 * random(), to = until - next < .3 ? until : next;
        hand.move(hand.ready - .12, to, sink(to));
      }
    };
    for (const { t, strength } of beats) {
      if (t < hand.ready - .02 || t > until - .12) continue;
      roam(t - .16);
      const by = own * (.065 + .08 * strength) * (.5 + .9 * random()) / length, next = sink(t + .3, .28), flick = own * (4 + 9 * random()) * (hand.pose[3] < -12 ? -.6 : 1);
      hand.move(t - .17 - .07 * random(), t - .015, hand.pose.map((x, i) => i < 3 ? x + by * way[i] : i === 4 ? x + flick : i > 5 && i < 11 ? Math.min(1.35, x + .12 * own) : x));
      hand.move(t - .04, Math.max(t + .2, Math.min(t + .28 + .16 * random(), until)), next);
    }
    roam(until);
  }

  // After the end of a stroke a hand gives, for as long as it holds.
  function settle(side, until, random) {
    const hand = hands[side], end = hand.pose, wind = unit.poses[side]?.[0], give = .32 + .3 * random(), roll = 16 * (random() - .5);
    // A count stays readable. Another hand relaxes: fingers and palm come back.
    const ease = last.gesture.kind === 'count' ? .1 : .15 + .35 * random();
    // A longer hold without an accent gets one light beat of its own.
    const later = randomOf(seed, person.id, last.at, 'after'), after = last.at + .38 + .18 * later();
    let beats = small.filter(({ t }) => t > last.at + .3 && t < until - .12);
    if (!beats.length && until - last.at > .6 && later() < .85) beats = [{ t: after, strength: .35 }];
    const short = .26 + .1 * random();
    hand.move(last.at - .03, last.at + (beats.length ? short : clamp(until - last.at + .1, short, .95)), end.map((x, i) => i < 3 ? x - (wind ? give * (x - wind[i]) : [.05, .08, .06][i]) : i === 3 ? lerp(x, clamp(x, -20, 6), ease) + roll : i === 4 ? x * .6 : i > 5 && i < 11 ? lerp(x, .2, ease) : x));
    linger(side, until, random, beats);
  }

  // Sink to the waist between strokes that lie far apart.
  function wait(side, from, latest, random) {
    const hand = hands[side], home = waitAt(side, random, { pair: raised().length > 1, over: side === unit.lead });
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
    // At the end of a turn the hands start down with the last word.
    // Now and then they wait for the answer, above all with an open palm.
    const palm = unit.poses[unit.lead]?.[1][3] ?? 0, stay = random() < (palm > 20 ? .6 : .15) ? .45 + .8 * random() : -.35 + .35 * random();
    const hold = Math.min(talk < 1.4 ? Math.max(.3, talk + stay) : .4 + .5 * random(), next - last.at - 2.6);
    let until = last.at + hold;
    for (const side of raised()) settle(side, until, random);
    // While the turn goes on, two hands may meet at the waist before they drop.
    // A single one drops at once.
    if (raised().length > 1 && last.turn.to - until > 1.1 && next - until > 3.4 && random() < .4) {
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
    // get there and back. In a quick exchange both may wait in front of the
    // waist until it is this person's turn again.
    const stays = unit && turn !== last.turn && raised().length > 1 && idle < 5.4 && random() < .5;
    if (unit && !stays && idle > (turn !== last.turn ? 2.6 : raised().length > 1 ? patience : 3.3)) finish(apex, random);

    const after = unit ? last.at + .07 : -Infinity;
    let chosen, times, start, least;
    const again = automatic && unit?.poses[unit.lead] && idle < 1.5 && unit.echoes < 2 && !['point', 'count', 'shrug'].includes(last.gesture.kind) && random() < .36;
    for (const share of unit ? [1, .72, .5, .34, .22] : [1]) {
      chosen = again ? { at: t, form: 'beat', hand: unit.lead, two: !!unit.poses[otherHand(unit.lead)], poses: echo(unit.lead, random) }
        : draw(stroke, randomOf(seed, person.id, t, 'form', share), share);
      times = timing(chosen.hand, chosen.poses, pace, apex);
      start = starts(apex, times);
      least = Math.max(after, freed(chosen.hand));
      if (start >= least) break;
    }
    if (start < least) {
      // Little time: hurry a little, or leave the accent to the head.
      const share = (apex - least) / (apex - start);
      if (automatic && share < (hands[chosen.hand].up ? .78 : .93)) {
        small.push(stroke);
        small.sort((a, b) => a.t - b.t);
        continue;
      }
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
      if (spare > .8 && !again && (turn !== last.turn || random() < .4 + .4 * (spare - .8))) {
        for (const side of raised()) {
          settle(side, last.at + held, random);
          wait(side, last.at + held + (side === unit.lead ? 0 : .05 + .16 * random()), start - .25, random);
        }
        if (hands[lead].up) {
          times = timing(lead, poses, pace, apex);
          start = Math.max(hands[lead].ready - .1, starts(apex, times));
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
      unit = { lead, poses: {}, alone: 0, echoes: 0 };
    }
    strike(lead, poses, apex, times, start);
    const late = .03 + .1 * random();
    let joins = false;
    if (two) {
      const same = again ? echo(mate, random) : second(mate, poses, random), at = apex + late, mine = timing(mate, same, pace, at);
      const from = Math.max(hands[mate].ready + (hands[mate].up ? -.1 : .1), Math.min(start + late, starts(at, mine)));
      joins = prepared(at, mine, from).prepare > (hands[mate].up ? .8 : .93) * mine.prepare;
      if (joins) strike(mate, same, at, mine, from);
    }
    unit.idle = joins ? null : unit.idle;
    unit.alone = joins || hands[mate].up ? 0 : unit.alone + 1;
    if (!joins && hands[mate].up) {
      // The other hand drops to rest. If the talk goes straight on, it may go
      // along for one stroke.
      const hand = hands[mate], way = .3 + .3 * random(), from = start + .15 * random();
      const home = mix(hand.pose, waitAt(mate, random, { pair: false }), .5 + .3 * random());
      const awaited = strokes.some(next => !next.automatic && next.t >= t && next.t < t + 3.2);
      const soon = unit.idle !== mate && strokes.some(next => !next.small && next.t > t && next.t < t + 1.6);
      if (!awaited && !(soon && random() < .5)) {
        retire(mate, from, random);
      } else {
        const along = w => clear(mate, home.map((x, i) => i < 3 ? x + w * way * (poses[1][i] - poses[0][i]) : x));
        const begin = Math.max(from + .1, apex - .8 * times.stroke + late), first = along(-.5);
        hand.move(from, Math.max(begin + .06, from + seconds(hand.pose, first, .85)), first);
        if (apex - begin > .16) hand.move(begin, apex + late + .06, along(.6));
      }
      unit.poses[mate] = null;
      unit.idle = mate;
    } else if (!joins && pair) {
      const home = waitAt(mate, random, { pair: true, over: false }), from = Math.max(hands[mate].ready + .1, start + .04 + .18 * random());
      const length = fromRest(apex, home, .86 * tempo);
      lift(mate, from, from + length, from + length + .1, home);
      unit.idle = mate;
    }
    unit.lead = lead;
    unit.echoes = again ? unit.echoes + 1 : 0;
    const gesture = { kind: kind === 'shrug' ? kind : form, hand: lead, ...again && { again }, ...joins && { support: { hand: mate } },
      from: start, stroke: apex - times.stroke, apex, release: apex + .3, to: apex + .3, accent: t,
      ...form === 'point' && { target: stroke.target, style: stroke.style },
      ...form === 'count' && { counts: [{ count: stroke.count, at: apex }] } };
    gestures.push(gesture);
    last = { gesture, turn, at: apex, strength };
    if (!again) memory.push(chosen);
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
