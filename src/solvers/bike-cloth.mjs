// A skirt or a long coat on a bicycle: the cloth of cloth-over.mjs over saddle, frame and
// rear wheel, through getting on, a ride and getting off. The cloth starts on somebody who
// stands beside the bicycle, and goes over it with the leg.
import { Vector3 } from 'three';
import { bikeSolids } from '../shared/bicycle.mjs';
import { evaluateBikeMount, mountedAt } from './bike-mount.mjs';
import { riddenAt, evaluateBikeRide } from './bike-ride.mjs';

// `plans` come one after the other: getting on, the ride and, if you like, getting off.
// What it returns goes to `prepareClothOver`, with `frame(seconds)` for the drawn bicycle.
export function bikeMotion(human, plans) {
  const { skeleton } = human, [first] = plans;
  if (!first?.ride || first.off) throw new TypeError('Expected the plan of getting on first: the cloth starts on somebody who stands');
  let from = 0;
  const parts = plans.map(plan => ({ plan, from, to: from += plan.duration })), duration = from;
  const at = seconds => { const own = parts.find(({ to }) => seconds < to) ?? parts.at(-1); return [own.plan, seconds - own.from]; };
  const pose = seconds => { const [plan, t] = at(seconds); human.setPose({ surfaceY: first.ride.lift }); return (plan.ride ? evaluateBikeMount : evaluateBikeRide)(skeleton, plan, t); };
  const place = seconds => { const [plan, t] = at(seconds), { q, at: local } = (plan.ride ? mountedAt : riddenAt)(plan, t); return { position: local(new Vector3()).toArray(), quaternion: q.toArray() }; };
  return { motion: { duration, sample: pose, ends: 'seated' }, solids: bikeSolids(first.ride.bike), where: seconds => ({ bicycle: place(seconds) }) };
}
