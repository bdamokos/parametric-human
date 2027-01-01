// The time of a small thing that a hand takes from where it is worn to a hold
// before the chest, or brings back the same way. While it leaves its place the
// hand follows the thing, then the thing follows the hand.
import { Quaternion } from 'three';
import { poseInSteps } from '../shared/pose-grid.mjs';
import { ease, vec } from './habit-body.mjs';
import { keepingBefore, pointsOf } from './habit-carry.mjs';

// `path` tells how the worn thing has moved after a share of its way off: a turn
// and a shift in the space of the head. It goes on beyond 1 at an even pace.
export function* planningTake({ human, touch, under }, { off, hand, start, reach, hold, leave, slide, carry, grip = .1, over = .62, beyond = 0, taken, path, thing, shown, nod, way, soft = null }) {
  const side = hand[0], name = 'hand_' + side, { bones } = human, bone = bones[name];
  const rests = typeof hold === 'number' ? hold : 0, whole = grip + slide * over + carry;
  // The way off counts from the grip. On the way back the same clock runs down.
  const contact = off ? start + reach : start + (hold === true ? 0 : reach + rests) + whole;
  const times = off ? { start, reach, hold: grip + .15, leave: slide + carry } : { start: contact - slide - .3, reach: slide + .3, hold: grip, leave };
  const plan = yield* touch.planning({ hand, ...times, place: { ...taken.hand, way }, using: { patch: 'index.tip', approach: .02 }, nod }, { pose: under });
  const [track] = plan.tracks, { dent, ...firm } = { ...track.keys[0], weight: 1 }, wrist = vec(firm.position), palm = new Quaternion(...firm.quaternion);
  const onWay = share => {
    const { turn, shift } = path(share), combed = Math.max(0, 1 - 12 * share);
    return { ...firm, ...(dent.length && combed && { dent: [{ parts: dent, share: combed }] }), position: wrist.clone().applyQuaternion(turn).add(shift).toArray(), quaternion: turn.clone().multiply(palm).toArray() };
  };
  yield* poseInSteps(human, plan.pose(off ? contact : track.release));
  const offset = thing.offset(bone);

  // The hand that keeps it before the chest.
  yield* poseInSteps(human, under(start));
  yield;
  const inHand = offset.clone().multiply(thing.parent.matrixWorld.clone().invert()).multiply(bones.head.matrixWorld), all = pointsOf(human, shown, 'head'), step = Math.max(1, Math.floor(all.length / 70));
  const things = all.filter((_, i) => i % step === 0).map(q => q.applyMatrix4(inHand)), { parts } = yield* touch.resolving(touch.anchor('sternum', side), side, {}, .4);
  const kept = yield* keepingBefore(human, { side, things, digits: firm.digits, parts }), keep = { ...kept.spec, weight: 1 };

  const total = off ? contact + whole : contact + grip, end = off ? hold === true ? total : total + rests + leave : track.end;
  const clock = t => off ? t - contact : contact - t + grip;
  const course = t => {
    const u = clock(t), share = ease(u, grip, grip + slide) * (1 + beyond), w = ease(u, grip + slide * over, whole);
    return w <= 0 ? onWay(share) : w >= 1 ? keep : { ...keep, weight: w, under: onWay(share) };
  };
  // The arm that hangs keeps its fingers closed round the thing.
  const hanging = weight => weight >= 1 ? keep : { ...keep, weight: Math.max(1e-4, weight), shares: { shoulder: 1, forearm: 1, wrist: 1, fingers: 1 / Math.max(1e-4, weight) } };
  const hands = t => {
    if (off ? t < contact : t > contact) return null;
    if (off) return t < total || hold === true ? course(t) : hanging(1 - ease(t, total + rests, end));
    return hold === true || t >= contact - whole ? course(t) : hanging(ease(t, start, start + reach));
  };
  const held = t => off ? t >= contact : t < contact;
  return {
    duration: Math.max(end, plan.duration), tracks: plan.tracks,
    pose(t, entry = under(t)) {
      const met = plan.pose(t, entry), spec = hands(t), out = soft ? soft(clock(t) - grip, met) : met;
      return spec ? { ...out, hands: { ...out.hands, [name]: spec } } : out;
    },
    carry(t) { held(t) ? thing.hold(bone, offset) : thing.wear(); },
    held, marks: { contact, whole, total, taken, kept },
  };
}
