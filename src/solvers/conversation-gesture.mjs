// Where a speaker's hands go. A hand leaves its resting place, prepares,
// strokes on the accent, holds, and either goes on to the next stroke at once
// or returns to rest. No hand waits in the air for long.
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
// Seconds by which the wrist follows the arm. The fingers go with the wrist but
// one after the other, by this share of a movement.
// Those rolled in beside a pointing finger wait until the arm is on its way down,
// and then take this much longer.
const TRAIL = .045, NEXT = .055, HELD = .3, EASY = 1.6;
// Arm lengths that a stroke covers at least.
const SEEN = .19;
// Half the distance between the shoulders in arm lengths.
const MIDLINE = -.325;
// Free strokes stay below this height and this far out, in arm lengths from
// the shoulder. Beyond it they give way. A hand that waits stays above the last.
const HIGH = -.22, WIDE = .16, LOW = -.64;
// Metres from the wrist to the fingertips, and what a leaning trunk adds.
const REACH = .27;
// Strokes drawn before the least familiar one is taken.
const TRIES = 12;

// Seconds for one movement. Its middle is 1.9 times as fast as its average.
// Longer movements take longer and also go faster: about 0.7 m/s over 20 cm
// and 1.3 m/s over 60 cm. A forearm turns at up to 340 degrees a second.
function seconds(a, b, pace = 1) {
  const d = ARM * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const reach = 1.875 * d / (.42 + 1.4 * d);
  return Math.max(.2, reach, 1.875 * Math.abs(b[3] - a[3]) / 340, 1.875 * Math.abs(b[4] - a[4]) / 330) / pace;
}

/** Degrees by which the chest turns to a target that lies `yaw` degrees aside. */
export const chestTurn = yaw => clamp(.29 * yaw, -23, 23);

// Where a target lies from a shoulder once the chest has turned to it: out from
// the midline, up and ahead, in arm lengths. `facing` is the way the body faces
// before that, in radians.
function targetFrom({ eye, facing }, side, target) {
  if (!eye) return [.6, -.4, 3];
  const x = target[0] - eye[0], z = target[2] - eye[2], aside = Math.atan2(x, z) - facing;
  const turned = facing + chestTurn(Math.atan2(Math.sin(aside), Math.cos(aside)) * 180 / Math.PI) * Math.PI / 180, sin = Math.sin(turned), cos = Math.cos(turned);
  return [((x * cos - z * sin) * (side === 'l' ? 1 : -1)) / ARM + MIDLINE, (target[1] - eye[1] + .22) / ARM, (x * sin + z * cos + .06) / ARM];
}

/**
 * The place of a wrist that points at a target, both in arm lengths from the
 * shoulder, and the direction of the arm. `stretch` runs from 0, ready to point,
 * to 1. The arm points from the shoulder, from the elbow at something close,
 * and from in front of the body at something by the feet. The fingertips stay
 * short of the target.
 */
export function pointingPlace(target, stretch, seated = false) {
  const flat = Math.hypot(target[0], target[2]), aside = clamp(Math.atan2(target[0], target[2]), -1.15, 1.9), far = Math.hypot(flat, target[1]) || 1;
  const near = conversationEase(1.75 - far), low = conversationEase((-target[1] / far - .7) / .25);
  const from = [.3 * Math.max(near, low), -.5 * near, .3 * low], ray = [flat * Math.sin(aside), target[1], flat * Math.cos(aside)].map((x, i) => x - from[i]);
  const length = Math.hypot(...ray) || 1, way = ray.map(x => x / length);
  const reach = Math.max(-.1, Math.min(.92 - .32 * Math.max(near, low), length - .42)) * lerp(.74, 1, stretch);
  const place = way.map((x, i) => from[i] + reach * x);
  place[1] -= .09 * (1 - low) * (1 - stretch);
  // Seated hands stay clear of the lap.
  if (seated) place[1] = Math.max(place[1], -.48 + .16 * low);
  return { place, way };
}
const pointing = (person, side, target, stretch) => pointingPlace(targetFrom(person, side, target), stretch).place;

/** Seconds from the waist to where a hand points, at an easy pace. */
export function pointingTime(person, { hand = person.hand, target }) {
  return seconds([0, -.5, .5, 0, 0], [...pointing(person, hand, target, 1), 0, 0]);
}

// Fingers in the air are straighter than on a hand that hangs, which would
// look like a claw up there. `open` runs from -1 (a loose fist) to 1.
const digits = (open, fan, random) => [open * .8, open + fan * .22, open + fan * .06, open - fan * .14, open - fan * .3]
  .map(x => clamp(.36 + .64 * x + .24 * (random() - .5), -1, 1));
// A loose fist, the fingers rolled in and the thumb beside them.
const rolled = (share, random) => [-.3, -.5, -.6, -.66, -.62].map(x => share * x + .16 * (random() - .5));
const LOOSE = [.3, .3, .26, .22, .2];
const pose = (place, turn, fingers = LOOSE, spread = 0, pinch = 0) => [...place, ...turn, ...fingers, spread, pinch];

// What a hand looks like at the end of a stroke: the reach of the thumb and the
// four fingers, how far they spread, and the pinch of thumb and index finger.
const SHAPES = {
  easy: r => [...digits(.05 + .5 * r(), -.3 + r(), r), .25 * r(), 0],
  // Fingers side by side and nearly straight, as if to cut or to set a limit.
  blade: r => [.1 + .5 * r(), ...[1, 1.06, 1.02, .94].map(x => x - .08 * r()), 0, 0],
  // Spread, the outer fingers a little more bent than the others.
  fan: r => [.98, 1, .95, .86, .78].map(x => x - .12 * r()).concat(.5 + .35 * r(), 0),
  // Round something the size of an apple.
  cup: r => [.5, .22, .08, .02, .06].map(x => x + .16 * (r() - .5)).concat(.1, .12),
  fist: r => [...rolled(1.05, r), 0, 0],
  // The index finger alone, not quite straight.
  index: r => [-.25, .96, -.62, -.78, -.8].map(x => x + .12 * (r() - .5)).concat(0, 0),
  // A small point between thumb and index finger, the others open or rolled in.
  ring: r => [...digits(.45 + .3 * r(), -.6, r), .3 * r(), .8 + .2 * r()],
  tip: r => [.1, .1, -.45, -.62, -.66].map(x => x + .12 * (r() - .5)).concat(0, .85 + .15 * r()),
};
// Draw one of them. What the hands showed last seldom comes again at once.
const AGAIN = [.1, .3, .6];
function shapeOf(odds, shown, random) {
  const names = Object.keys(odds), left = names.map(name => odds[name] * (AGAIN[shown.indexOf(name)] ?? 1));
  let x = random() * left.reduce((sum, odd) => sum + odd, 0);
  return names[Math.max(0, left.findIndex(odd => (x -= odd) < 0))];
}

// Where a hand rests, apart from the other one or together with it.
const HOME = { standing: [[.15, -.975, .06], [-.2, -.93, .3]], seated: [[-.14, -.7, .42], [-.23, -.66, .43]] };
// Seconds of rest that a hand needs between two visits to the air, and what the
// way home, that rest and the way back take together. A cue makes do with less.
const REST = .8, TRIP = 3.3, HURRY = 2.6;
// Strokes that lie further apart than this do not follow each other in the air.
const CHAIN = 2.1;
// Seconds for which one hand, or both, wait for their next stroke after a hold.
const WAIT = .6, BOTH = .25;

// A hand that waits sinks half-way between a gesture and rest, the elbow bent.
// Two of them stay far enough apart that their fingers do not meet.
function waiting(random, { pair, over }) {
  const place = pair
    ? over ? [MIDLINE + .33, -.62, .43] : [MIDLINE + .35, -.69, .37]
    : [-.06 + .1 * random(), -.67 + .08 * random(), .39];
  const roll = pair ? over ? -26 : 8 : -26 + 34 * random();
  return pose([place[0] + .06 * (random() - .5), place[1] + .08 * (random() - .5), place[2] + .06 * (random() - .5)],
    [roll + 18 * (random() - .5), 2 + 9 * random(), -4 + 8 * random()], digits(.24 - .2 * random(), .3 * random(), random));
}

// Hands that wait stay above the belt and off the middle, where they would seem
// to cover something.
function loft(p) {
  const out = p.slice(), low = Math.max(0, LOW - p[1]), edge = lerp(MIDLINE, -.12, clamp((-.42 - p[1]) / .14, 0, 1));
  out[1] += .7 * low;
  out[0] += .7 * Math.max(0, edge - p[0]);
  return out;
}

// A hand with the palm down keeps its wrist up. One on its edge may give a little.
const droop = (roll, r) => roll < -14 ? -9 + 10 * r() : -2 + 10 * r();

// Each form draws the wind-up and the end of a stroke from a range of places,
// directions and turns of the palm. `s` scales the way between the two, `both` is
// how readily the second hand takes part, and `shapes` how often the hand takes
// each shape. It takes the shape on the way, from `opens` or from loose fingers.
const FORMS = {
  // Down on the accent, or slanting out and ahead.
  beat: { both: .3, often: 1, shapes: { easy: 1, blade: 1, fist: .9, index: .8, tip: .7, ring: .4, cup: .4 }, draw(r, s, at, shape) {
    const slant = -.5 + 1.5 * r(), high = .1 + .15 * r() * r();
    // The edge of a blade and the side of an index finger lead down.
    const roll = shape === 'blade' ? -12 + 26 * r() : shape === 'index' ? -58 + 40 * r() : -30 + 66 * r();
    return [
      pose([at[0] - .06 * s * slant, at[1] + s * high, at[2] - .07 * s * slant], [roll + 14 * r(), -12 - 14 * r(), 6 * r()]),
      pose([at[0] + .07 * s * slant, at[1] - .03, at[2] + .1 * s * slant], [roll, droop(roll, r), -8 * r()]),
    ];
  } },
  // The palm turns up and moves towards the listener.
  present: { both: .42, often: .9, shapes: { easy: 1, cup: .9, fan: .7, blade: .4 }, draw(r, s, at) {
    const out = .05 + .15 * r(), roll = 44 + 38 * r();
    return [
      pose([at[0] - s * out * .7, at[1] + .05 * s, at[2] - s * (.1 + .05 * r())], [roll - 28 - 46 * r(), 14 * r(), 0]),
      pose([at[0] + s * out * .7, at[1] - .02 + .07 * s * r(), at[2] + s * (.06 + .1 * r())], [roll, 8 - 18 * r(), -6 + 10 * r()]),
    ];
  } },
  // Across and out with the palm down, over the whole of something.
  sweep: { both: .12, often: .45, shapes: { blade: 1, fan: .7, easy: .6 }, draw(r, s, at) {
    const roll = -80 + 36 * r(), rise = -.05 + .1 * r();
    return [
      pose([at[0] - .17 * s, at[1] + .03, at[2] - .03], [roll + 24, 10 * r(), 8 * r()]),
      pose([at[0] + (.1 + .11 * r()) * s, at[1] + rise * s, at[2] + .05 * s * r()], [roll, 2 - 12 * r(), -12 * r()]),
    ];
  } },
  // Two palms set something down between them.
  frame: { both: 1, often: .5, shapes: { blade: 1, cup: 1, fan: .5 }, draw(r, s, at) {
    const wide = MIDLINE + .2 + .24 * r() * s, roll = 2 + 30 * r(), set = .1 + .1 * r();
    return [
      pose([wide - .05 * r(), at[1] + set * s, at[2] - .05], [roll - 12, -12 * r(), 4]),
      pose([wide + .04 * s, at[1] - .05 * s, at[2] + .05 * s], [roll, 7 * r(), -5 * r()]),
    ];
  } },
  // From the side to the middle, with the fingers closing.
  gather: { both: .5, often: .4, opens: 'fan', shapes: { fist: 1, cup: .6, tip: .7 }, draw(r, s, at) {
    const roll = -20 + 60 * r();
    return [
      pose([at[0] + .16 * s, at[1] + .06 * s, at[2] + .07 * s], [roll - 20, -10, 0]),
      pose([Math.max(MIDLINE + .13, at[0] - .13 * s), at[1] - .02, at[2] - .05 * s], [roll + 16, 5 + 8 * r(), 4]),
    ];
  } },
  // Thumb and index finger hold a small point.
  pinch: { both: .12, often: .5, shapes: { ring: 1, tip: 1 }, draw(r, s, at) {
    const roll = -28 + 44 * r();
    return [
      pose([at[0] - .03, at[1] + .1 + .1 * s, at[2] - .03], [roll + 10, -16 * r(), 6]),
      pose([at[0] + .05 * s * r(), at[1] + .02 - .03 * s, at[2] + .06 * s], [roll, droop(roll, r), -5 * r()]),
    ];
  } },
  // The forearm rolls outwards while the wrist hardly travels.
  turn: { both: .25, often: .7, shapes: { easy: 1, cup: .8, fan: .8 }, draw(r, s, at) {
    const roll = 26 + 44 * r();
    return [
      pose([at[0] - .03, at[1] + .04 * s, at[2] - .03], [roll - 62 - 20 * r(), 10, 0]),
      pose([at[0] + .06 * s, at[1] + .03 * s * r(), at[2] + .04 * s], [roll, -8 * r(), -8 * r()]),
    ];
  } },
  // Round and forward: something goes on.
  circle: { both: .22, often: .3, shapes: { easy: 1, index: .7, blade: .5 }, draw(r, s, at) {
    const roll = -10 + 40 * r();
    return [
      pose([at[0] - .1 * s, at[1] + .02, at[2] - .09 * s], [roll - 18, 14, 6]),
      pose([at[0] + .07 * s, at[1] - .03 * s, at[2] + .1 * s], [roll + 14, -6, -6]),
      pose([at[0] - .02 * s, at[1] + .17 * s, at[2] + .02 * s], [roll, 4, 0]),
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
    const hand = Math.abs(to[3] - b[3]) / 60 + Math.abs(to[4] - b[4]) / 60 + Math.hypot(...[6, 7, 8, 9, 10, 11, 12].map(i => to[i] - b[i])) * .5 + (old.shape === stroke.shape ? 0 : .5);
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
    get left() { return open.from; },
    get risen() { return open.up; },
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
 * `rests` holds the places where the hands rest. `answerAt(t)` tells when
 * somebody else speaks next, and `span` from when to when the talk lasts.
 */
export function planHands(person, strokes, { seed, rests, answerAt, span }) {
  const style = randomOf(seed, person.id, 'hands');
  // How fast this person moves.
  const tempo = .94 + .16 * style();
  const hands = { l: createHand('l'), r: createHand('r') }, memory = [], gestures = [];
  // The shapes of the last strokes, the latest first.
  let shown = [];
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
  const waitAt = (side, random, options) => clear(side, waiting(random, options)), homes = HOME[person.seated ? 'seated' : 'standing'];
  const raised = () => free.filter(side => hands[side].up);
  const small = strokes.filter(stroke => stroke.small);
  // The strokes since the hands came up, and the last of them.
  let unit = null, last = null;

  const restPlace = () => homes[+!!rests.now.over];
  const fromRest = (to, pace) => clamp(seconds([...restPlace(), 0, 0], to, .74 * pace), .72, 1.2);

  // The hand on the side of a target points to it, or the arm would cross the body.
  // Either hand can point straight ahead.
  const closer = ({ target }) => target && free.find(side => {
    const [out, , ahead] = targetFrom(person, side, target);
    return out - MIDLINE > .2 * Math.hypot(out - MIDLINE, ahead);
  });

  // From when a hand may move again. One on its way to rest arrives first, and
  // only a cue calls it back at once.
  const freed = (side, automatic) => hands[side].up ? -Infinity : hands[side].ready + (automatic ? REST : .12);

  function draw(stroke, random, share) {
    const { kind, strength, hand, automatic } = stroke, fixed = kind === 'point' || kind === 'count';
    const near = free.filter(side => freed(side, automatic) < stroke.t - 1.3), able = near.length ? near : free, { over } = rests.now;
    const lively = Math.min(1.35, person.size * (.62 + .55 * strength) * (.84 + .32 * random()) * (.74 + .5 * (stroke.lively ?? .6))) * (unit || !automatic ? 1 : .82);
    let best = null;
    for (let i = fixed ? TRIES - 1 : 0; i < TRIES; i++) {
      // After two strokes with one hand the other one takes over or joins in.
      const alone = Math.max(0, (unit?.alone ?? 0) - 1), other = unit && otherHand(unit.lead);
      // The hand that lies on top goes first.
      const lead = free.includes(hand) ? hand : closer(stroke) ?? (!unit && over ? over : unit && random() < .8 ? alone && able.includes(other) && random() < .3 ? other : unit.lead
        : able.includes(person.hand) && random() < .84 ? person.hand : able[Math.floor(random() * able.length)]);
      let form = kind === 'shrug' ? 'present' : kind;
      if (automatic) {
        const weights = GESTURE_FORMS.map(name => name === 'frame' && free.length < 2 ? 0
          : FORMS[name].often * (!stroke.nuclear ? name === 'beat' ? 1.3 : .7 : name === 'beat' ? .8 : 1.2));
        let x = random() * weights.reduce((sum, w) => sum + w, 0);
        form = GESTURE_FORMS[Math.max(0, weights.findIndex(w => (x -= w) < 0))];
      }
      // A hand that is up already joins in more readily.
      const two = free.length === 2 && !hand && !fixed && (!automatic || near.includes(otherHand(lead))) && (kind === 'shrug' || random() < FORMS[form].both * (.75 + .5 * strength) + (hands[otherHand(lead)].up ? .3 : .3 * alone));
      let poses, shape;
      if (form === 'point') {
        const fingers = stroke.style === 'open' ? [.4, .8, .8, .7, .6] : [-.5, 1.35, -1, -1, -1];
        poses = [pose(pointing(person, lead, stroke.target, 0), [-40, 2, 0], fingers), pose(pointing(person, lead, stroke.target, 1), [-60, 0, 0], fingers)];
      } else if (form === 'count') {
        const fingers = counted(stroke.count, person.countFrom), lean = 12 * random();
        poses = [pose([.08, -.4, .44], [-52 - lean, -8, 0], fingers), pose([.1, -.22, .47], [-66 - lean, 2, 0], fingers)];
      } else if (kind === 'shrug') {
        const wide = .12 + .16 * random(), low = -.56 + .12 * random();
        poses = [pose([wide - .1, low - .03, .42], [10, 10, 0], digits(.1, 0, random)),
          pose([wide + .1, low + .08, .5], [70 + 16 * random(), -14, -6], digits(.75, .1, random), .3)];
      } else {
        // Loud strokes go higher and further from the body.
        const { shapes, opens, draw } = FORMS[form];
        shape = shapeOf(shapes, shown, random);
        const fingers = SHAPES[shape](random), before = mix([...LOOSE, 0, 0], opens ? SHAPES[opens](random) : fingers, opens ? .32 : .3 + .3 * random());
        poses = draw(random, lively, [beside - .16 + .24 * random() + .05 * lively,
          -.6 + (.12 + .2 * random()) * lively, .47 + .12 * random() + .04 * lively], shape).map((p, i) => [...p.slice(0, 6), ...i ? fingers : before]);
        // A wind-up too small to see would look like a hand that waits.
        const [wind, end] = poses, far = Math.max(1, Math.min(2.4, SEEN / Math.hypot(...[0, 1, 2].map(i => end[i] - wind[i]))));
        poses = [wind.map((x, i) => i < 3 ? lerp(end[i], x, far) : x), ...poses.slice(1)].map(p => clear(lead, p));
      }
      if (share < 1 && hands[lead].up) poses = poses.map(p => mix(hands[lead].pose, p, share));
      const found = { at: stroke.t, form, shape, hand: lead, two, poses, opens: !unit };
      found.value = novelty(found, memory) + .35 * random();
      if (!best || found.value > best.value) best = found;
    }
    return best;
  }

  // The second hand is no mirror: it is lower, smaller and later. Only one of
  // them singles something out.
  function second(side, { poses, shape }, random) {
    if (shape === 'index' || shape === 'tip') {
      const fingers = SHAPES.easy(random);
      poses = poses.map(p => [...p.slice(0, 6), ...fingers]);
    }
    const share = .62 + .3 * random(), low = .03 + .09 * random(), aside = .08 * (random() - .5);
    const roll = 32 * (random() - .5), open = .3 * (random() - .5), each = poses[0].map(() => open + .3 * (random() - .5)), middle = mix(poses[0], poses[1], .5);
    return poses.map(p => clear(side, p.map((x, i) => i < 3 ? middle[i] + share * (x - middle[i]) + [aside, -low, 0][i]
      : i === 3 ? x + roll : i > 5 && i < 11 ? clamp(x + each[i], -1, 1) : x)));
  }

  // Now and then a speaker beats once more with the same shape in the same place.
  function echo(side, random) {
    const end = unit.poses[side][1].map((x, i) => i < 3 ? x + .04 * (random() - .5) : i < 6 ? x + 8 * (random() - .5) : x), high = .1 + .07 * random();
    return [end.map((x, i) => i < 3 ? x + [-.02, high, -.05][i] : i === 4 ? x - 10 : x), end].map(p => clear(side, p));
  }

  // Seconds for wind-up and stroke from where the hand is now. The stroke
  // begins before the wind-up has quite ended.
  function timing(side, poses, pace, t) {
    const [wind, end, over] = poses;
    const stroke = clamp(over ? Math.max(seconds(wind, end, pace) + seconds(wind, over, 1.5), seconds(over, end, pace) / .62) : seconds(wind, end, pace * 1.12), .2, .8);
    if (!hands[side].up) return { stroke, overlap: .24 * stroke, prepare: fromRest(wind, tempo) };
    // By then the hand may have sunk towards the waist.
    const now = hands[side].pose, sunk = mix(now, [-.12, -.67, .4, ...now.slice(3)], clamp(.4 * (t - hands[side].ready - .5), 0, .7));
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
    // To another side each time.
    let turned = 2 * Math.PI * random();
    const drift = (p, much) => {
      turned += Math.PI * (.65 + .7 * random());
      const far = much * (.05 + .05 * random()), aside = [far * Math.cos(turned), .7 * far * (Math.sin(turned) - .5), far * Math.sin(turned)];
      return p.map((x, i) => i < 3 ? x + aside[i] : i === 3 ? x + 26 * (random() - .5) : i === 4 ? x * .7 + 7 * (random() - .4)
      : i > 5 && i < 11 ? lerp(x, -.1 + 1.1 * random(), p[7] - p[8] > 1.5 ? .12 : Math.abs(x) > 1 ? .5 : .34) : i > 10 ? .55 * x : x);
    };
    // The longer it stays, the more it sinks towards where it waits.
    const home = waitAt(side, random, { pair: raised().length > 1, over: own === 1 });
    const sink = (to, most = .5) => {
      const share = clamp(.6 * (to - hand.ready) + (hand.pose[0] > .1 ? .12 : 0), 0, most);
      return loft(drift(mix(hand.pose, home, share), 1 - .6 * share));
    };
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
      hand.move(t - .17 - .07 * random(), t - .015, loft(hand.pose.map((x, i) => i < 3 ? x + by * way[i] : i === 4 ? x + flick : i > 5 && i < 11 ? Math.min(1.35, x + .12 * own) : x)));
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

  // Hands take their time on the way down. The palm turns back as they go.
  function retire(side, down, random) {
    const hand = hands[side], loose = hand.pose.slice(), { over } = rests.now, home = homes[+!!over];
    down = Math.max(down, hand.ready - .12);
    loose[3] = person.seated ? clamp(loose[3], -80, -50) : clamp(loose[3], -40, 4);
    loose[4] = person.seated ? -4 : 6;
    // Hands on their way to each other come from both sides, not past each other.
    if (over) loose[0] = Math.max(loose[0], -.06 + .06 * random());
    for (let i = 6; i < 13; i++) loose[i] = 0;
    const length = clamp(seconds(hand.pose, [...home, 0, 0], .6 * tempo), .8, 1.25) * (1 + .08 * random());
    hand.move(down, down + .6 * length, loose);
    hand.lower(down, down + length);
    return down + length;
  }

  // Take the hands to another rest than the last one, one after the other. `first`
  // is the hand that led.
  function goHome(from, random, first, goal = rests.next(from, free.filter(side => hands[side].up), free.filter(side => freed(side, true) < from - .5), random)) {
    const { over } = goal;
    // A hand that rested comes forward to meet the other one.
    if (over) for (const side of free) if (!hands[side].up) rise(side, from - .5, from + .1, random);
    const order = over ? [otherHand(over), over] : raised().sort((a, b) => Number(b === first) - Number(a === first));
    // Where a hand rests only changes while it is up.
    const at = Math.max(from, ...order.map(side => hands[side].risen));
    let to = at;
    order.forEach((side, i) => { to = Math.max(to, retire(side, at + i * (.2 + .3 * random()), random)); });
    // The upper hand comes last.
    if (over) {
      const [low, high] = order.map(side => hands[side].spans.at(-1));
      to = high.to = Math.max(high.to, low.to + .16);
    }
    rests.change(goal, at, to);
    return to;
  }

  // A hand leaves its rest for a moment and stays near.
  function rise(side, from, up, random) {
    const [out, height, ahead] = restPlace(), near = person.seated ? [.02, .1, .03] : [-.1, .14, .24];
    const target = clear(side, pose([out + near[0], height + near[1], ahead + near[2]], [person.seated ? -70 : -14, person.seated ? -6 : 8, 0], digits(-.3, .2, random)));
    lift(side, from, up, up + .1, target);
  }

  // A hand leaves the other one, which goes up for a gesture without it.
  function partFrom(side, from, random) {
    const [apart, together] = homes, [out, height, ahead] = mix(together, apart, .4);
    const target = clear(side, pose([out, height + .05, ahead + .06], [person.seated ? -70 : -10, 4, 0], digits(-.3, .2, random)));
    lift(side, from, from + .5 + .1 * random(), from + .65, target);
  }

  // Between gestures nobody keeps one rest for long.
  function fidget(from, next, random) {
    for (let t = from + 3.5 + 6 * random(); t < next - 3.4;) {
      const goal = rests.shift(t, random);
      if (goal === null) {
        t += 1.3;
        continue;
      }
      const { sides } = goal, lag = .1 + .22 * random();
      // Whatever lies on top moves first.
      const order = [...sides].sort((a, b) => Number(b === rests.now.over) - Number(a === rests.now.over));
      order.forEach((side, i) => rise(side, t + i * lag, t + i * lag + .5 + .15 * random(), random));
      t = goHome(t + .6, random, order[0], goal) + 6 + 9 * random();
    }
  }

  // Hold the last stroke, then let the hands go in good time for the next one.
  function finish(next, random, trip = TRIP) {
    const talk = last.turn.to - last.at;
    // At the end of a turn the hands start down with the last word.
    // Now and then they wait for the answer, above all with an open palm.
    const palm = unit.poses[unit.lead]?.[1][3] ?? 0, silent = Math.min(next, answerAt(last.turn.to)) - last.turn.to > 2.5;
    const stays = random() < (silent ? .8 : palm > 20 ? .6 : .15), stay = stays ? .2 + .4 * random() : -.35 + .35 * random();
    const hold = Math.min(talk < 1 ? Math.max(.3, talk + stay) : .3 + .4 * random(), next - last.at - trip);
    let until = last.at + hold;
    // Whoever gets no answer may hand over the turn with an open palm.
    const opens = Math.max(last.at + .34, last.turn.to - .15 + .3 * random());
    const offers = silent && stays && palm < 25 && opens < last.at + 1.4 && !['point', 'count'].includes(last.gesture.kind) ? opens : Infinity;
    if (offers < Infinity) {
      // The other hand does not wait for that.
      const other = otherHand(unit.lead);
      if (hands[other].up) {
        settle(other, Math.min(until, last.at + .5), random);
        retire(other, Math.min(until, last.at + .5), random);
      }
      until = Math.max(until, Math.min(last.at + 2.3, offers + 1 + .6 * random()));
      settle(unit.lead, offers, random);
      const hand = hands[unit.lead], [out, up, ahead] = hand.pose;
      const palmUp = clear(unit.lead, pose([out + .09 + .07 * random(), Math.min(up, -.38) - .06 * random(), Math.max(ahead, .56) + .07], [46 + 20 * random(), 4, -4 * random()], digits(.25 + .4 * random(), .3 * random(), random), .15 * random()));
      hand.move(offers - .05, offers + 1.1 * seconds(hand.pose, palmUp, .8), palmUp);
      linger(unit.lead, until, random);
    } else for (const side of raised()) settle(side, until, random);
    last.gesture.release = last.at + hold;
    last.gesture.to = goHome(until, random, unit.lead);
    unit = null;
    fidget(last.gesture.to, Math.min(next, span.to + 3), randomOf(seed, person.id, last.at, 'fidget'));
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

  const main = strokes.filter(stroke => !stroke.small);
  // Accents left to the head, for good.
  const passed = new Set();
  const demote = stroke => {
    passed.add(stroke);
    small.push(stroke);
    small.sort((a, b) => a.t - b.t);
  };
  if (free.length) fidget(span.from, Math.min(main[0]?.t ?? Infinity, span.to + 3), randomOf(seed, person.id, 'fidget'));
  for (let i = 0; i < main.length; i++) {
    const stroke = main[i], { t, turn, kind, automatic, strength } = stroke, random = randomOf(seed, person.id, t, automatic ? 'accent' : kind);
    const apex = t - .008 - .033 * random(), pace = tempo * (.9 + .22 * strength), idle = last ? apex - last.at : Infinity;
    if (!free.length) {
      // The shoulders can still answer for hands that are full, and the chest
      // and the eyes can still turn to a target.
      if (kind !== 'shrug' && kind !== 'point') continue;
      gestures.push({ kind, hand: null, from: apex - .5, stroke: apex - .3, apex, release: apex + .25, to: apex + .8, accent: t, ...kind === 'point' && { target: stroke.target } });
      last = { gesture: gestures.at(-1), turn, at: apex };
      continue;
    }
    if (kind === 'count' && last?.gesture.kind === 'count' && unit && idle <= 1.6 && (!stroke.hand || stroke.hand === last.gesture.hand)) {
      countOn(stroke, apex);
      continue;
    }
    // Hands without anything to do go to rest, if there is time to get there,
    // stay a moment and come back. If there is not, another accent on the way
    // gets a stroke as well, or this one is left to the head.
    if (unit && automatic && idle > CHAIN && idle < TRIP) {
      const far = accent => Math.abs(accent.t - (last.at + apex) / 2), least = Math.max(.7, idle - CHAIN + .05);
      const [via] = small.filter(accent => !passed.has(accent) && accent.t > last.at + least && accent.t < apex - least).sort((a, b) => far(a) - far(b));
      if (via) {
        small.splice(small.indexOf(via), 1);
        main.splice(i--, 0, via);
      } else demote(stroke);
      continue;
    }
    if (unit && idle > (automatic ? TRIP : HURRY)) finish(apex, random, automatic ? TRIP : HURRY);

    let chosen, times, start, least, apart;
    const again = automatic && unit?.poses[unit.lead] && idle < 1.5 && unit.echoes < 1 && !['point', 'count', 'shrug'].includes(last.gesture.kind) && random() < .26;
    for (const share of !unit ? [1] : automatic ? [1, .75, .55] : [1, .72, .5, .34, .22]) {
      chosen = again ? { at: t, form: 'beat', hand: unit.lead, two: hands[otherHand(unit.lead)].up && !!unit.poses[otherHand(unit.lead)], poses: echo(unit.lead, random) }
        : draw(stroke, randomOf(seed, person.id, t, 'form', share), share);
      times = timing(chosen.hand, chosen.poses, pace, apex);
      start = starts(apex, times);
      // One hand can go to its target while the other one still points.
      const hand = hands[chosen.hand];
      apart = !!unit && chosen.form === 'point' && chosen.hand !== last.gesture.hand && chosen.hand !== last.gesture.support?.hand;
      const after = !unit ? -Infinity : !apart ? last.at + .07 : Math.max(last.gesture.from + .15, hand.up ? Math.min(hand.ready, hand.left + .3, last.at + .07) : -Infinity);
      least = Math.max(after, freed(chosen.hand, automatic));
      if (start >= least) break;
    }
    if (start < least) {
      // Little time: hurry a little, or leave the accent to the head.
      const share = (apex - least) / (apex - start);
      if (automatic && share < (hands[chosen.hand].up ? .78 : .93)) {
        demote(stroke);
        continue;
      }
      if (apex - least < .11) throw new RangeError('Give consecutive gesture cues more time');
      times = { stroke: times.stroke * share, overlap: times.overlap * share, prepare: times.prepare * share };
      start = least;
    }
    const { form, hand: lead, poses } = chosen, mate = otherHand(lead);
    let { two } = chosen;
    // Hands that lie together part together.
    const parts = !unit && !!rests.now.over;
    // The other hand stays up for a target of its own that comes soon.
    const claimed = strokes.some(next => next.kind === 'point' && next.t > t && next.t < t + 2.2 && (next.hand ?? closer(next)) === mate);

    if (unit) {
      // Hold what was said and go on. A hand that is not needed goes home.
      const held = Math.min(Math.max(apart ? .2 : 0, start - last.at), .22 + .4 * random() + .2 * (last.strength ?? 1));
      // Two hands do not wait together: with time to spare one goes on alone.
      if (automatic && hands[mate].up && start - last.at - held > BOTH) two = false;
      if (!two && !apart && !claimed && hands[mate].up) {
        settle(mate, last.at + held, random);
        retire(mate, last.at + held, random);
      }
      // Some preparations wait for their word. Most take their time.
      if (random() < .8) start -= clamp(start - last.at - .6 * held, 0, .35 * times.prepare);
      start = Math.min(start, last.at + held + (two && hands[mate].up ? BOTH : WAIT));
      for (const side of raised()) if (!apart || side !== lead) settle(side, apart ? last.at + held : start, random);
      times = prepared(apex, times, start);
      last.gesture.release = apart ? last.at + held : Math.min(last.at + held, start);
      last.gesture.to = Math.max(start, last.gesture.release);
    } else {
      if (random() < .25) start = Math.max(least, start - .06 - .2 * random());
      unit = { lead, poses: {}, alone: 0, echoes: 0 };
    }
    strike(lead, poses, apex, times, start);
    const late = .04 + .15 * random();
    let joins = false;
    if (two) {
      const same = again ? echo(mate, random) : second(mate, chosen, random), at = apex + late, mine = timing(mate, same, pace, at);
      const from = Math.max(hands[mate].ready + (hands[mate].up ? -.1 : .1), Math.min(start + late, starts(at, mine)));
      joins = prepared(at, mine, from).prepare > (hands[mate].up ? .8 : .93) * mine.prepare;
      if (joins) strike(mate, same, at, mine, from);
    }
    unit.alone = joins || hands[mate].up ? 0 : unit.alone + 1;
    if (!joins && parts) partFrom(mate, Math.max(hands[mate].ready + .1, start + (mate === rests.now.over ? -.12 : .12 + .16 * random())), random);
    if (parts) rests.part(Math.max(hands[lead].risen, hands[mate].risen));
    if (!joins && hands[mate].up) {
      if (!claimed) retire(mate, parts ? Math.max(hands[lead].risen, hands[mate].risen) : apart ? Math.max(start, last.gesture.release) : start, random);
      unit.poses[mate] = null;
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
    if (chosen.shape) shown = [chosen.shape, ...shown.filter(shape => shape !== chosen.shape)];
  }
  if (unit) finish(Infinity, randomOf(seed, person.id, 'last rest'));
  return { gestures, hands: { l: hands.l.spans, r: hands.r.spans } };
}

/** The pose of one hand in a span, by the movements that have begun. */
export function sampleHand({ start, moves }, t) {
  let i = lastAt(moves, t), first = i;
  while (first >= 0 && moves[first].to + TRAIL + (HELD + 2 * NEXT + EASY - 1) * (moves[first].to - moves[first].from) > t) first--;
  const pose = (first < 0 ? start : moves[first].pose).slice();
  for (let k = first + 1; k <= i; k++) {
    const { from, to } = moves[k], before = k ? moves[k - 1].pose : start, after = moves[k].pose;
    const share = (late, longer = 1) => conversationEase((t - from - late) / (to - from) / longer), arm = share(0), hand = share(TRAIL);
    const held = before[7] - before[8] > 1.5 && after[10] > -.5 ? HELD : 0;
    // Sometimes the thumb leads and sometimes the little finger.
    for (let j = 0; j < pose.length; j++) pose[j] += (j < 4 ? arm : j < 6 || j > 10 ? hand : share(Math.max(0, TRAIL + (to - from) * (held + NEXT * (k % 2 ? j - 8 : 8 - j))), held ? EASY : 1)) * (after[j] - before[j]);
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
