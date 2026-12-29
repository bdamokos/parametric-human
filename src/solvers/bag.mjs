// A bag that is carried by its loop, and that stands on the floor before its
// owner while they wait in line. When the line moves they push it on with the
// foot that steps. Where it is at any second comes from the plan alone.
import { Quaternion, Vector3 } from 'three';
import { sampleMotorNoise } from './motor-variability.mjs';
import { sampleAt, walkAt } from './track.mjs';
import { clamp, smoothstep as ease } from './vectors.mjs';

// Seconds in which the hand goes down to the loop or comes back up without it,
// and in which the bag is lifted or set down.
const REACH = 1, LIFT = 1.1;
export const HANDLING = REACH + LIFT + .15;
// Air between the toes and the bag, in metres.
export const GAP = .025;
const STEP = 1 / 80;

const mix = (a, b, u) => a + (b - a) * u, up = new Vector3(0, 1, 0);
const ending = ({ start, plan, late }) => (start === -Infinity ? -Infinity : start + plan.duration + (late?.(Infinity) ?? 0));
// Whether the bag stands on the floor once a walk is over.
const stands = ({ bag }) => bag === 'floor' || bag === 'push';

// In reach of the carrying hand, or between the shoes when either can push.
const spots = new WeakMap();
function spotOf({ person: { outline: { foot }, bag: { record, hand }, lifts, seed = 0 } }, { plan, sets }) {
  if (spots.has(plan)) return spots.get(plan);
  const { feet, yaw } = sampleAt(plan, plan.duration), c = Math.cos(yaw), s = Math.sin(yaw), k = hand === 'left' ? 1 : -1;
  const [left, right] = ['left', 'right'].map(side => [feet[side].x * c + feet[side].z * s, feet[side].z * c - feet[side].x * s]);
  const byHand = sets || lifts;
  const x = (left[0] + right[0]) / 2 + (byHand ? .05 * k : .025 * Math.sign(left[1] - right[1]));
  const z = Math.max(left[1], right[1]) + foot.toe + GAP + record.size[2] / 2;
  const spot = { x: x * c - z * s, z: x * s + z * c, yaw: yaw + (byHand ? .09 : .025) * sampleMotorNoise(3.1 * plan.targetPos.z, { seed, channel: 261 }).value };
  spots.set(plan, spot);
  return spot;
}

// How far the toes have pushed the bag at each moment of a walk, from 0 to 1.
const pushes = new WeakMap();
function pushed(track, i, time) {
  const walk = track.walks[i], { plan } = walk;
  if (!pushes.has(plan)) {
    const a = spotOf(track, track.walks[i - 1]), b = spotOf(track, walk), { outline: { foot: { toe } }, bag: { record } } = track.person;
    // At shoe height the pack has its shell and the ends of its straps behind
    // it. The pocket accounts for the rest of the depth, on the far side.
    const back = record.size[2] * (record.id === 'travel_pack' ? .44 : .5);
    const reach = ({ x, z, yaw }, spot) => (z + toe * Math.cos(yaw) - spot.z) * Math.cos(spot.yaw) - (x - toe * Math.sin(yaw) - spot.x) * Math.sin(spot.yaw) + back;
    // Include both ends exactly, even if the landing is late in a short walk.
    const n = Math.ceil(plan.duration / STEP), list = [];
    let most = -Infinity;
    for (let k = 0; k <= n; k++) {
      const { feet } = sampleAt(plan, k / n * plan.duration);
      for (const foot of [feet.left, feet.right]) {
        // Signed distance past the two rear faces. Keep the standing gap
        // until a toe actually closes it, then follow that shoe, never back.
        const from = reach(foot, a), to = reach(foot, b);
        most = Math.max(most, from / Math.max(.05, from - to));
      }
      list.push(most);
    }
    // The last shove slides the pack a few centimetres beyond the landing toe.
    const end = list.at(-1), land = list.indexOf(end) / n * plan.duration;
    const from = Math.max(0, land - .08), until = Math.min(plan.duration, land + .1);
    pushes.set(plan, list.map((p, k) => Math.min(1, p + Math.max(0, 1 - end) * ease((k / n * plan.duration - from) / (until - from)))));
  }
  const list = pushes.get(plan), x = clamp(time / plan.duration, 0, 1) * (list.length - 1), k = Math.min(Math.floor(x), list.length - 2);
  return Math.max(0, mix(list[k], list[k + 1], x - k));
}

// In the hand: beside the thigh, along the way.
function carried({ person: { outline: { leg }, bag: { record, hand, high, out } } }, { x, z, yaw }) {
  const k = hand === 'left' ? 1 : -1, aside = k * Math.max(out, leg.x + leg.r + record.size[2] / 2);
  return { x: x + aside * Math.cos(yaw), z: z + aside * Math.sin(yaw), yaw, turn: -k * Math.PI / 2, y: high };
}

/**
 * The bag of the person of a track at a second: its place on the floor `x`,
 * `z`, its height `y` and its `yaw`. `held` is how firmly the hand has it, from
 * 0 to 1, and `off` how far it is from where it stands to where it is carried.
 */
export function bagAt(track, t) {
  const walk = walkAt(track, t), i = track.walks.indexOf(walk), next = track.walks[i + 1], time = walk.start === -Infinity ? 0 : t - walk.start - (walk.late?.(t) ?? 0), end = ending(walk), k = track.person.bag.hand === 'left' ? 1 : -1;
  let off = 0, held = 0;
  if (time < walk.plan.duration && walk.start > -Infinity) {
    if (walk.bag === 'push') {
      const a = spotOf(track, track.walks[i - 1]), b = spotOf(track, walk), p = pushed(track, i, time);
      return { x: mix(a.x, b.x, p), z: mix(a.z, b.z, p), y: 0, yaw: a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)) * p, held, off, pushes: true };
    }
    off = held = 1;
  } else if (!stands(walk)) off = held = 1;
  else {
    // Set down after the walk, or lifted before the next one.
    const down = walk.sets ? t - end - .1 : Infinity, left = next && !stands(next) || next?.sets ? next.start - .05 - t : Infinity;
    off = Math.max(1 - ease(down / LIFT), 1 - ease(left / LIFT));
    held = Math.max(1 - ease((down - LIFT) / REACH), 1 - ease((left - LIFT) / REACH));
  }
  const state = sampleAt(walk.plan, Math.min(time, walk.plan.duration)), hand = carried(track, state);
  if (off === 1) return { x: hand.x, z: hand.z, y: hand.y, yaw: hand.yaw + hand.turn, held, off };
  const spot = spotOf(track, walk);
  if (!off) return { x: spot.x, z: spot.z, y: 0, yaw: spot.yaw, held, off };
  // Past the shoe on the outside, then in before the toes.
  const c = Math.cos(state.yaw), s = Math.sin(state.yaw), local = ({ x, z }) => [(x - state.x) * c + (z - state.z) * s, (z - state.z) * c - (x - state.x) * s];
  const [a, b] = [local(spot), local(hand)], ahead = ease(1.5 * (1 - off)), aside = ease(1.5 * (1 - off) - .5), x = mix(b[0], a[0], aside), z = mix(b[1], a[1], ahead);
  return { x: state.x + x * c - z * s, z: state.z + x * s + z * c, y: hand.y * ease(off), yaw: mix(state.yaw + hand.turn, spot.yaw, aside), held, off };
}

// How far somebody bends down at a moment, from 0 to 1, for their outline.
export const bent = ({ held, off }) => ease(held) * (1 - off);

/** The bag for `moveAid`. */
export function bagThing(track, t) {
  const { x, y, z, yaw, held } = bagAt(track, t);
  return { position: new Vector3(x, y, z), quaternion: new Quaternion().setFromAxisAngle(up, -yaw), yaw, held, wheels: {} };
}
