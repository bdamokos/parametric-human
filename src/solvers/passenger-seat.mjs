// A person who rides in a vehicle on wheels of their own: a wheelchair, a power
// chair or a scooter with its brakes on. Metres, seconds, radians.
// Method: docs/passengers.md.
import { Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { reflexOf } from '../shared/pose-names.mjs';
import { X, Y, Z, rigFor, rotation } from './locomotion-rig.mjs';
import { RADIUS, besideSeat, holdTarget } from './hand-holds.mjs';
import { parkThing } from './parked.mjs';
import { readPusher } from './push-force.mjs';
import { measureArms } from './push-plan.mjs';
import { carryRider, fitRider, planRide, rideHands, ridePose } from './ride.mjs';
import { table } from './rolling.mjs';
import { degree } from './footstep-plan.mjs';

const sign = side => side === 'left' ? 1 : -1;
// Share of a push on the trunk that a hand takes, and the trunk's part of the body.
const SHARE = { pole: .5, rail: .4 }, UPPER = .55;
// People lean into a push that lasts: after so many seconds the muscles of the
// trunk hold this share of it.
const LEAN = { after: .3, share: .55 }, HZ = 60;
// Some of the trunk's lean reaches the head after the neck gives.
const HEAD = { lag: .18, follow: .55 };

export function planSeated({ human, own, duration, seat, hold = null, hand, hands, board = false, person, seed, gravity }) {
  const thing = readAid(seat, 'seat', 'wheels'), rig = rigFor(human.skeleton), arms = measureArms(human.skeleton, rig), { mass } = readPusher(rig.legLength, person);
  const rests = hold ? { [hand === 'left' ? 'right' : 'left']: thing.seat.arms ? 'armrests' : 'lap', ...hands, [hand]: 'free' } : hands;
  const fit = fitRider(human, thing, { hands: rests }), shoulder = human.bones['upperarm_' + (hold?.hand ?? hand)[0]].getWorldPosition(new Vector3());
  const held = typeof hold === 'string' ? besideSeat(hold, hand, shoulder, arms, thing) : hold && { hand, radius: RADIUS[hold.type], ...hold };
  if (held) {
    const short = new Vector3(...held.at).distanceTo(shoulder) - .97 * (arms.upper + arms.fore) - arms.palm;
    if (short > 0) throw RangeError(`Expected a hold within reach: the ${held.type} is ${Math.ceil(short * 100)} cm too far from this person's ${held.hand} hand`);
  }
  const share = held ? SHARE[held.type] : 0, parked = parkThing(thing, { load: mass, board, motion: own, duration, gravity }), lists = { x: [], z: [] };
  for (const [key, list] of Object.entries(lists)) for (let i = 0, now = 0; i <= Math.ceil(duration * HZ); i++) list.push(now += ((own(i / HZ)[key] ?? 0) - now) / (HZ * LEAN.after));
  const slow = Object.fromEntries(Object.entries(lists).map(([key, list]) => [key, table(list, 1 / HZ)])), rest = (t, key, a = 0) => (1 - share) * (a - LEAN.share * slow[key](t));
  // Rides count what is across to the right.
  const ride = planRide({ motion: t => { const { x, z } = own(t); return { along: rest(t, 'z', z), across: -rest(t, 'x', x) }; }, duration, seed });
  return { thing, fit, ride, parked, hold: held, arms, margins: parked.margins, pull: t => ({ x: share * UPPER * mass * slow.x(t), z: share * UPPER * mass * slow.z(t) }) };
}

export function evaluateSeated(human, plan, time, { position, quaternion, pose, life, clock }) {
  const { fit, ride, parked, hold, arms } = plan, rock = parked.lean(time), object = { position, quaternion: quaternion.clone().multiply(rotation(X, rock.z)).multiply(rotation(Z, -rock.x)) };
  const seated = ridePose(fit, ride, time), given = Object.entries(pose.joints ?? {}).filter(([name]) => !/^(hip|knee|ankle|pelvis|spine)/.test(name));
  const { head, spine } = seated.joints, late = time - HEAD.lag;
  head.pitch = -spine.lean + .1 * fit.pose.joints.spine.lean + HEAD.follow * ride.lean(late) / degree;
  head.tilt = -spine.side - HEAD.follow * ride.side(late) / degree;
  const reflex = reflexOf(pose);
  const entry = { ...pose, ...seated, joints: { ...seated.joints, ...Object.fromEntries(given) }, ...reflex !== undefined && { reflex } }, result = {};
  const targets = ({ bones }) => {
    const out = rideHands(fit, ride, time);
    for (const side of ['left', 'right']) if (pose.joints?.['shoulder_' + side[0]]) delete out[side];
    if (hold) {
      // The hold stands in the vehicle and the seat rocks.
      const seat = quaternion.clone().invert().multiply(object.quaternion).multiply(rotation(Y, fit.turned)).invert(), still = v => v.applyQuaternion(seat);
      out[hold.hand] = holdTarget(hold, still(new Vector3(...hold.at)), still(new Vector3(...hold.axis).normalize()), bones['upperarm_' + hold.hand[0]].getWorldPosition(new Vector3()), arms);
      result.hold = { point: new Vector3(...hold.at).applyQuaternion(quaternion).add(position), position, quaternion };
    }
    return out;
  };
  const hands = carryRider(human, fit, life ? life.sample(clock, { pose: entry, stance: false }).pose : entry, object, targets);
  return { time, hands, thing: object, lean: { x: -ride.side(time) / degree, z: ride.lean(time) / degree }, force: hold ? { [hold.hand]: plan.pull(time) } : {}, ...result };
}
