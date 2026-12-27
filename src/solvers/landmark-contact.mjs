// Ways to touch, press, brush and hold the landmarks of a body. Each has a hand
// of its own and a few to fall back on. createTouch solves the contact on what
// is worn there, and the drawn result decides which way is kept.
import { createTouch } from './touch.mjs';
import { GRIPS } from './touch-grips.mjs';
import { meet } from './touch-settle.mjs';
import { DIGITS } from '../shared/hand-model.mjs';

const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, spread });
const lay = (...patches) => patches.map(patch => ({ patch, weight: 1.5 }));
const make = (base, more) => ({ ...GRIPS[base], ...more });

// Hands at ease: fingers side by side, each a little further bent than the last.
const closed = { index: finger(10, 11, 5, 1), middle: finger(11, 12, 5, 0), ring: finger(12, 13, 6, -2), pinky: finger(13, 14, 6, -4), thumb: { abduct: -12, flex: 2, roll: 4, mcp: 8, ip: 14 } };
const cupped = { index: finger(16, 20, 9, 1), middle: finger(18, 22, 10, 0), ring: finger(20, 24, 11, -2), pinky: finger(22, 26, 12, -4), thumb: { abduct: 2, flex: 0, roll: 6, mcp: 4, ip: 8 } };
const two = { index: finger(38, 26, 12, 0), middle: finger(42, 28, 13, 0), ring: finger(66, 80, 42, -1), pinky: finger(70, 82, 42, -3), thumb: { abduct: 14, flex: 14, roll: 20, mcp: 24, ip: 24 } };
const four = ['index', 'middle', 'ring', 'pinky'].flatMap(digit => [{ patch: digit + '.distal.pad', weight: 1 }, { patch: digit + '.middle.pad', weight: .6 }]);
// The thumb lies along the hand and is not drawn to the surface by itself, and
// the little finger does not dive over an edge beside it.
const palm = make('palm', { angles: closed, loose: .8, lie: [...four.map(({ patch, weight }) => ({ patch, weight: patch.startsWith('pinky') ? .3 * weight : weight })), { patch: 'thumb.distal.pad', weight: .06 }] }), pads = make('pads', { angles: closed, loose: 1.3 });
// Beside a cheek the thumb goes under the jaw.
const cradle = make('palm', { loose: 1.2, lie: [...four, { patch: 'thumb.distal.pad', weight: 1 }], angles: { ...closed, thumb: { abduct: 24, flex: 20, roll: 14, mcp: 12, ip: 12 } } });
const tips = make('fingers', { angles: two, lie: lay('index.tip') });
// The chin between the thumb on one side and the bent index finger on the other.
const chinHold = make('pinch', { holds: false, along: [-.45, .8, -.4],
  angles: { index: finger(46, 58, 24, 6), middle: finger(58, 76, 36, 2), ring: finger(66, 84, 42, -2), pinky: finger(72, 88, 42, -4), thumb: { abduct: 36, flex: 4, roll: 34, mcp: 10, ip: 18 } } });
// One finger out, the others closed under the thumb.
const point = make('index', { angles: { ...GRIPS.index.angles, middle: finger(70, 90, 46, 0), ring: finger(74, 94, 48, -1), pinky: finger(76, 92, 46, -2), thumb: { abduct: 12, flex: 26, roll: 24, mcp: 36, ip: 38 } } });
// One finger laid across the lips.
const hush = make('index', { patch: 'index.distal.pad', along: [-.1, 1, -.1], face: .7, turn: 14 });
const clasp = make('clasp', {});
const grasp = make('clasp', { loose: 3, angles: { index: finger(46, 54, 28, 1), middle: finger(50, 56, 29, 0), ring: finger(52, 58, 30, -2), pinky: finger(54, 58, 30, -5), thumb: { abduct: 10, flex: 16, roll: 20, mcp: 14, ip: 18 } } });
// One hand in the other, its thumb beside the index finger.
const nest = make('clasp', { angles: { ...GRIPS.clasp.angles, thumb: { abduct: -8, flex: 14, roll: 14, mcp: 14, ip: 16 } } });
const brows = make('pads', { angles: { ...cupped, thumb: closed.thumb }, loose: 2.4 });

const way = (using, along, more) => ({ using: along ? { ...using, along } : using, ...more });
const firm = { press: .0018 };
// The other hand, held out in front for this one: palm up, or its back up.
const offered = make('flat', { along: [-1, .1, .5], angles: cupped, match: false });
const palmUp = { place: { before: 'sternum', distance: .22, at: [-.02, -.1], facing: [0, -1, -.25] }, using: offered };
const backUp = { place: { before: 'sternum', distance: .21, at: [-.02, -.1], facing: [0, 1, .15] }, using: offered };

// Each landmark: its place, and for each action the ways to do it, best first.
// `offers` is how the other hand waits, `path` how a brush runs.
const face = (place, ways) => ({ place: () => place, ...ways });
const other = side => side === 'l' ? 'r' : 'l';
const temple = way(tips, [-.3, .85, -.3]), cheek = way(tips, [-.25, .8, -.5]), brow = way(tips, [-.8, .3, -.4], { offset: [.022, 0], turn: 25 }), wipe = way(brows, [-1, .3, 0], { offset: [0, .006], turn: 18 });
const lips = way(tips, [-.5, .8, -.3]), chin = way(tips, [-.6, .6, -.5]), front = way(pads, [-1, .35, 0], { offset: [.02, 0] }), heart = way(palm, null, { turn: 22 });
const bodies = {
  nose: face('nose', { touch: [way(point)], press: [way(point, null, firm)], brush: [way(point, null, { path: [[0, .008], [0, -.002]] })], hold: [way('pinch', null, { place: 'nose_bridge' }), way('pinch'), way('index')] }),
  chin: face('chin', { touch: [chin], press: [way(chinHold, null, firm), chin], brush: [way(chinHold, null, { path: [[0, .002], [0, -.01]] }), chin], hold: [way(chinHold), way('knuckles', null, { place: 'under_chin' })] }),
  cheek: face('cheek', { touch: [cheek], press: [{ ...cheek, ...firm }], brush: [{ ...cheek, path: [[.008, .01], [-.004, -.016]] }], hold: [way(cradle, [.05, .7, -.7], { turn: 18 }), way(palm)] }),
  forehead: face('forehead', { touch: [brow], press: [{ ...wipe, ...firm }], brush: [{ ...wipe, path: [[-.018, 0], [.022, 0]] }], hold: [wipe] }),
  temple: face('temple', { touch: [temple], press: [{ ...temple, ...firm }], brush: [{ ...temple, path: [[0, .005], [.005, 0], [0, -.005], [-.005, 0], [0, .005]], loop: true }], hold: [temple] }),
  lips: face('lips', { touch: [lips], press: [way(hush)], brush: [{ ...lips, path: [[.008, 0], [-.01, 0]] }], hold: [way(hush), lips] }),
  sternum: face('sternum', { touch: [way(pads, [-.8, .6, 0])], press: [way(palm, [-.8, .6, 0], firm)], brush: [way(palm, [-.8, .6, 0], { path: [[0, .015], [0, -.03]] })], hold: [way(palm, [-.8, .6, 0])] }),
  // On the far side of the chest, where the hand comes to lie over the heart.
  chest: { place: side => 'chest_' + other(side), offset: [.056, .02], touch: [way(pads, null, { turn: 22 })], press: [{ ...heart, ...firm }, way(palm, null, firm)], brush: [{ ...heart, path: [[-.01, .02], [.01, -.025]] }], hold: [heart, way(palm)] },
  shoulder: { place: side => 'shoulder_' + other(side), touch: [front], press: [{ ...front, ...firm }], brush: [{ ...front, path: [[-.02, 0], [.025, 0]] }], hold: [way(clasp, [-1, .3, 0]), front] },
  opposite_palm: { place: () => 'palm', offers: palmUp, touch: [way(tips)], press: [way(point, null, firm)], brush: [way(tips, null, { path: [[-.012, 0], [.014, 0]] })], hold: [way(nest, [-1, 0, 1.4]), way(clasp)] },
  opposite_fingers: { place: () => 'middle.middle.pad', offers: palmUp, touch: [way(tips)], press: [way(point, null, firm)], brush: [way(pads, null, { path: [[-.012, 0], [.012, 0]] })], hold: [way(pads), way(clasp)] },
  opposite_wrist: { place: side => 'wrist_' + other(side), offers: backUp, touch: [way(tips)], press: [way(tips, null, firm)], brush: [way(pads, null, { path: [[0, .02], [0, -.012]] })], hold: [way(grasp, null, { offset: [0, .025] }), way(clasp), way(pads)] },
};
export const LANDMARKS = Object.keys(bodies);
export const LANDMARK_ACTIONS = ['touch', 'press', 'brush', 'hold'];

const TIMES = ['start', 'reach', 'hold', 'leave', 'cycles', 'period'];
const OWN = ['hand', 'landmark', 'action', 'offer', 'offset', 'along', 'using', 'press', 'path', 'nod', ...TIMES];
const letter = hand => {
  if (['l', 'left'].includes(hand)) return 'l';
  if (['r', 'right'].includes(hand)) return 'r';
  throw new RangeError('Expected the left or right hand');
};
const oneOf = (name, list, what) => {
  if (!list.includes(name)) throw new RangeError(`Unknown ${what} ${name}. Expected one of ${list.join(', ')}`);
};
const onlyKnown = (options, names) => {
  if (options === null || typeof options !== 'object') throw new RangeError('Expected a contact, such as { landmark: \'chin\' }');
  const name = Object.keys(options).find(name => !names.includes(name));
  if (name) throw new RangeError(`Unknown option ${name}. Expected one of ${names.join(', ')}`);
};

// The touches that a request stands for, best first.
function ways(request) {
  onlyKnown(request, OWN);
  const { hand = 'right', landmark, action = 'touch', offer = true, offset: aside = [0, 0], using, ...rest } = request, side = letter(hand);
  oneOf(landmark, LANDMARKS, 'landmark');
  oneOf(action, LANDMARK_ACTIONS, 'action');
  if (!Array.isArray(aside) || aside.length !== 2 || !aside.every(Number.isFinite)) throw new RangeError('Expected `offset` as [across, up] in metres');
  const body = bodies[landmark], from = body.offset ?? [0, 0], own = using === undefined ? body[action] : [{ ...body[action][0], using }];
  const touches = own.map(({ offset = [0, 0], ...one }) => ({ hand, place: body.place(side), ...one, ...rest, offset: offset.map((x, k) => x + from[k] + aside[k]) }));
  // A last resort where a thick collar or a cuff keeps the hand from lying as asked.
  if (using === undefined) touches.push({ ...touches[0], using: 'fingers', offset: from.map((x, k) => x + aside[k]), turn: undefined });
  for (const touch of touches) {
    if (touch.turn === undefined) delete touch.turn;
    if (rest.path) delete touch.loop;
  }
  return { side, landmark, action, touches, offered: offer && body.offers ? { ...body.offers, hand: side === 'l' ? 'right' : 'left' } : null };
}

export function createLandmarkContact(human, { sink: deepest = .002, hover: highest = .001 } = {}) {
  const touch = createTouch(human);

  // The hand on show against everything around it, seen from where it came down.
  function report({ side, landmark, action }, { place, using }, out, reached) {
    const { now, skin, at, sink } = touch.measure(side, place, out), rests = new Set(), things = new Map();
    let least = Infinity, on = null;
    meet(skin, now.parts, at, .02, (part, gap, _normal, _point, hand) => {
      const { mesh: { material: { name } }, kind } = part;
      if (kind === 'hard') return name.startsWith('Accessory_') && things.set(name, Math.min(things.get(name) ?? Infinity, gap));
      if (gap < least) { least = gap; on = part; }
      if (gap < .001) rests.add(DIGITS[skin.region[hand[0][0]]] ?? 'palm');
    });
    const hover = Math.max(0, least), clear = Object.fromEntries(things), ok = reached && sink.depth <= deepest && hover <= highest;
    return { landmark, action, hand: side === 'l' ? 'left' : 'right', reached: ok, sink: sink.depth, hover, surface: on && { kind: on.kind, material: on.mesh.material.name }, rests: [...rests], clear, using };
  }

  // Try the ways to meet a landmark until one lies as it should.
  function find(request, { pose } = {}) {
    const asked = ways(request);
    let best = null;
    for (const one of asked.touches) {
      const { start, reach, hold, leave, cycles, period, path, loop, ...still } = one, stands = human.state?.pose;
      let track, shown;
      if (asked.offered) {
        const plan = touch.plan([asked.offered, still], { ...(pose && { pose }) });
        track = plan.tracks[1];
        shown = plan.pose((track.contact + track.release) / 2);
        track = { reached: plan.tracks.every(({ reached }) => reached), way: track.solved[0].way };
      } else {
        track = touch.hold(still, { ...(pose && { pose }) });
        shown = track.pose;
      }
      human.setPose(shown);
      const seen = report(asked, one, track.way, track.reached);
      human.setPose(stands ?? {});
      const miss = (seen.reached ? 0 : 1) + (track.reached ? 0 : 1) + 100 * (Math.max(0, seen.sink - deepest) + Math.min(.02, Math.max(0, seen.hover - highest)));
      if (!best || miss < best.miss) best = { miss, seen, touch: one, pose: shown };
      if (seen.reached) break;
    }
    return { ...best, offered: asked.offered };
  }

  // One contact held still.
  function solve(request, options = {}) {
    onlyKnown(options, ['pose']);
    const { seen, pose } = find(request, options);
    return { ...seen, pose };
  }

  // Contacts in time, one after the other or with both hands.
  function plan(requests, options = {}) {
    onlyKnown(options, ['pose']);
    const { pose } = options, still = typeof pose === 'function' ? pose(0) : pose, list = [requests].flat(), found = list.map(request => find(request, { pose: still }));
    const touches = found.flatMap(({ touch: one, offered }) => offered ? [{ ...offered, ...(one.start && { start: one.start }) }, one] : [one]);
    return { ...touch.plan(touches, { ...(pose && { pose }) }), contacts: found.map(({ seen }) => seen) };
  }

  return { solve, plan };
}
