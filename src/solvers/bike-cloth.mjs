// A skirt or a long coat on a bicycle: the cloth of cloth-over.mjs over saddle, frame and
// rear wheel, while somebody pushes it, gets on, rides and gets off. The cloth starts on
// somebody who stands beside the bicycle, and goes over it with the leg.
import { Vector3 } from 'three';
import { bikeSolids } from '../shared/bicycle.mjs';
import { evaluateBikeMount, mountedAt } from './bike-mount.mjs';
import { riddenAt, evaluateBikeRide } from './bike-ride.mjs';
import { evaluateBikeWalk, pushedAt } from './bike-walk.mjs';

// Plans of pushing and of getting on and off hold that of the ride.
const kindOf = plan => plan.walk ? [evaluateBikeWalk, pushedAt] : plan.ride ? [evaluateBikeMount, mountedAt] : [evaluateBikeRide, riddenAt];

// `plans` come one after the other: getting on, the ride and, if you like, getting off, and
// pushing before and after that.
// What it returns goes to `prepareClothOver`, with `frame(seconds)` for the drawn bicycle.
export function bikeMotion(human, plans) {
  const { skeleton } = human, [first] = plans;
  if (!first?.ride || first.off) throw new TypeError('Expected the plan of getting on or of pushing first: the cloth starts on somebody who stands');
  let end = 0;
  // After a rolling start the ride carries on from the second that it joins. It ends where a rolling way off leaves it.
  const parts = plans.map((plan, i) => { const skip = plan.ride ? 0 : plans[i - 1]?.joins ?? 0, from = end - skip, last = plan.ride ? plan.duration : plans[i + 1]?.leaves ?? plan.duration; return { plan, from, to: end = from + last }; }), duration = end;
  const at = seconds => { const own = parts.find(({ to }) => seconds < to) ?? parts.at(-1); return [own.plan, seconds - own.from]; };
  const pose = seconds => { const [plan, t] = at(seconds); human.setPose({ surfaceY: first.ride.lift }); return kindOf(plan)[0](skeleton, plan, t); };
  const place = seconds => { const [plan, t] = at(seconds), { q, at: local } = kindOf(plan)[1](plan, t); return { position: local(new Vector3()).toArray(), quaternion: q.toArray() }; };
  return { motion: { duration, sample: pose, ends: 'seated' }, solids: bikeSolids(first.ride.bike), where: seconds => ({ bicycle: place(seconds) }) };
}
