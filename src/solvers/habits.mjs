// Small habits of the hands, over any pose and with what the figure really wears:
// a look at the watch, glasses off and on, earbuds in and out, hair behind the
// ear. A plan measures the figure once. After that it is a pure function of time.
import { adultsOnly } from '../shared/grown.mjs';
import { finish, made, poseInSteps } from '../shared/pose-grid.mjs';
import { inTurn, lasting } from '../shared/spare-time.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { createTouch } from './touch.mjs';
import { wearAll } from './habit-carry.mjs';
import { planningAdjust, planningEarbud } from './habit-earbud.mjs';
import { planningGlasses } from './habit-glasses.mjs';
import { planningFold } from './handle-glasses.mjs';
import { planningBackpack } from './handle-bag.mjs';
import { planningFront } from './handle-front.mjs';
import { planningHeadphones } from './handle-headphones.mjs';
import { planningSling } from './handle-sling.mjs';
import { planningTuck } from './habit-hair.mjs';
import { planningWatch, watchHand } from './habit-watch.mjs';

const common = ['habit', 'hand', 'start', 'reach', 'hold', 'leave'];
const push = { place: 'glasses', using: 'index', path: [[0, 0], [0, .005]], cycles: .5, period: .7, hold: .15 };
// What each habit takes besides, the hand that does it, and its plan.
const KINDS = {
  watch: { hand: (human, hand) => watchHand(human, hand), plan: planningWatch },
  glasses_off: { plan: (scene, options) => planningGlasses(scene, { off: true, ...options }) },
  glasses_on: { plan: (scene, options) => planningGlasses(scene, { off: false, ...options }) },
  glasses_away: { options: ['to', 'pocket'], plan: (scene, options) => planningFold(scene, { away: true, ...options }) },
  glasses_out: { options: ['to', 'pocket'], plan: (scene, options) => planningFold(scene, { away: false, ...options }) },
  headphones_off: { plan: (scene, { hand: _, ...options }) => planningHeadphones(scene, { from: 'ears', to: 'hands', ...options }) },
  headphones_on: { plan: (scene, { hand: _, ...options }) => planningHeadphones(scene, { from: 'hands', to: 'ears', ...options }) },
  headphones_down: { plan: (scene, { hand: _, ...options }) => planningHeadphones(scene, { from: 'ears', to: 'neck', ...options }) },
  headphones_up: { plan: (scene, { hand: _, ...options }) => planningHeadphones(scene, { from: 'neck', to: 'ears', ...options }) },
  headphones_adjust: { plan: (scene, { hand: _, ...options }) => planningHeadphones(scene, { from: 'ears', to: 'ears', ...options }) },
  backpack_on: { plan: (scene, options) => planningBackpack(scene, { off: false, ...options }) },
  backpack_off: { plan: (scene, options) => planningBackpack(scene, { off: true, ...options }) },
  backpack_adjust: { plan: (scene, options) => planningBackpack(scene, { adjust: true, ...options }) },
  bag_on: { plan: (scene, { hand: _, ...options }) => planningSling(scene, { off: false, ...options }) },
  bag_off: { plan: (scene, { hand: _, ...options }) => planningSling(scene, { off: true, ...options }) },
  bag_adjust: { plan: (scene, { hand: _, ...options }) => planningSling(scene, { adjust: true, ...options }) },
  jacket_close: { plan: (scene, options) => planningFront(scene, { off: false, ...options }) },
  jacket_open: { plan: (scene, options) => planningFront(scene, { off: true, ...options }) },
  earbud_in: { plan: (scene, options) => planningEarbud(scene, { off: false, ...options }) },
  earbud_out: { plan: (scene, options) => planningEarbud(scene, { off: true, ...options }) },
  earbud_adjust: { plan: planningAdjust },
  hair_tuck: { options: ['keep'], plan: planningTuck },
  glasses_push: { plan: ({ touch, under }, { hand, ...times }) => touch.planning({ ...push, hand, ...times }, { pose: under }) },
};
export const HABITS = Object.keys(KINDS);

export const planHabit = (human, options, more) => finish(planning(human, options, more));

/**
 * The same plan, made between the frames of a page for up to `budget` milliseconds
 * at a time. The figure takes up one pose after the other meanwhile: keep it out of
 * sight until this resolves to the plan. Rejects with the reason of `signal` when
 * that is aborted, and the figure stands as before.
 */
export const prepareHabit = (human, options, { budget, signal, wait, ...more } = {}) => inTurn(lasting(human, planning(human, options, more)), { budget, signal, wait });

function* planning(human, options, { pose, ...others } = {}) {
  checkObjectOptions(others, ['pose']);
  const kind = KINDS[options?.habit];
  if (!kind) throw new RangeError(`Unknown habit ${options?.habit}. Expected one of ${HABITS.join(', ')}`);
  checkObjectOptions(options, [...common, ...kind.options ?? []]);
  const { habit, hand, start = 0, ...rest } = options;
  if (hand !== undefined && hand !== 'left' && hand !== 'right') throw new RangeError('Expected left or right as the hand');
  if (!Number.isFinite(start)) throw new RangeError('Expected `start` in seconds');
  for (const name of ['reach', 'leave']) if (rest[name] !== undefined && !(rest[name] > 0 && rest[name] < Infinity)) throw new RangeError(`Expected \`${name}\` in seconds, above zero`);
  if (rest.hold !== undefined && typeof rest.hold !== 'boolean' && !(rest.hold >= 0 && rest.hold < Infinity)) throw new RangeError('Expected `hold` in seconds, zero or more');
  if (rest.keep !== undefined && !(rest.keep >= 0)) throw new RangeError('Expected `keep` in seconds, zero or more');
  adultsOnly(human, 'Personal habits');
  const touch = createTouch(human), stands = pose ?? touch.bare(), under = typeof stands === 'function' ? stands : () => stands, before = human.state?.pose ?? {}, back = wearAll(human);
  let done = false;
  try {
    yield;
    const plan = yield* made(kind.plan({ human, touch, under }, { hand: kind.hand ? kind.hand(human, hand) : hand ?? 'right', start, ...rest }));
    yield* poseInSteps(human, before);
    done = true;
    return { habit, show(t) { wearAll(human); plan.ready?.(t); human.setPose(plan.pose(t)); plan.carry?.(t); }, ...plan };
  } finally {
    if (!done && !human.disposed) {
      // Nothing that a plan was busy with stays in its hands.
      wearAll(human);
      human.setPose(before);
    }
    back();
  }
}
