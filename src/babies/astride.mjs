// A baby astride the hip of an adult: it faces the waist, one leg before it and
// one behind, and sits on the shelf of the pelvis and on one forearm. The other
// arm of the adult is free. Metres and degrees.
import { V, at, bothSides, deg, gaps, into, limb, posed, putDown } from './body.mjs';
import { basis, bringIn, clothedPoints, layHand, measure, seatWays, touch } from './hold.mjs';

// How far round from the front the baby sits, and its hips over those of the adult.
const TURNS = [48, 58], HIGH = [.09, .12];

// Knees up beside the waist, a round back, hands on the clothes in front and a
// look at whatever lies ahead of the adult.
const sitting = (splay, k) => {
  const [hip, knee] = limb([Math.sin(splay * deg), .55, Math.cos(splay * deg)], [.1, -1, -.1], true), [shoulder, elbow] = limb([.30, -.90, .16], [-.12, .80, .42]);
  return { pelvis: { lean: -14 }, spine: { lean: 15 }, neck: { yaw: 14 * k }, head: { pitch: 2, yaw: 24 * k }, ...bothSides({ hip, knee, ankle: { flex: 10 }, shoulder, elbow, wrist: { flex: 8 } }) };
};

export function astride(adult, baby, { style, side, seed }) {
  const k = side === 'left' ? 1 : -1, cloud = clothedPoints(baby);
  let best = null;
  for (const round of TURNS) for (const splay of [52, 60, 68]) for (const tip of [-2, 5]) {
    const place = { bone: 'spine_01', turn: k * round }, kit = measure(adult, baby, side, sitting(splay, k), cloud, place), { chest, own, points } = kit, a = tip * deg;
    const facing = basis(V(0, Math.cos(a), -Math.sin(a)), V(0, -Math.sin(a), -Math.cos(a))), hips = into(chest, at(adult.bones.pelvis));
    kit.pose(own(facing));
    const seat = into({ position: V(0, 0, 0), quaternion: chest.quaternion }, at(baby.bones.pelvis));
    for (const high of HIGH) {
      const placed = bringIn(kit, facing, V(hips.x - seat.x, hips.y + high * chest.scale - seat.y, 0)), bones = [baby.bones.pelvis, baby.bones.neck_01].map(bone => into(chest, at(bone).add(placed.position)).z - hips.z);
      const trunk = gaps(kit.body, kit.read, placed.list.filter((_, i) => points[i].kind === 'trunk'))[0].gap, cost = bones[0] + .5 * bones[1] + trunk + .0006 * Math.abs(splay - 56);
      if (!best || cost < best.cost) best = { cost, place, kit, placed };
    }
  }
  const { place, kit, placed } = best, { body, read, chest, entry, points, shoulder } = kit, frame = { position: placed.position, quaternion: placed.quaternion };
  putDown(baby, entry, frame.position, frame.quaternion);
  const gapOf = touch(baby), hip = at(baby.bones.pelvis), neck = at(baby.bones.neck_01);
  const { target } = layHand(adult, side, seatWays(gapOf, { frame, chest, hip, neck, side, shoulder: shoulder[side] }), frame, chest, gapOf, body.radii);
  const close = gaps(body, read, posed(points));
  return { style, side, seed, seat: place, entry, place: { position: into(chest, frame.position), quaternion: chest.quaternion.clone().invert().multiply(frame.quaternion) },
    hands: { [side]: target }, near: close.slice(0, 140).map(({ index }) => points[index]), cheek: [], clearance: close[0].gap };
}
