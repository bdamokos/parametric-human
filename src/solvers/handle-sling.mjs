// A bag on a strap across the body, slung on or off with one hand on the strap: the other
// arm goes through the loop, the strap comes to lie on that shoulder, goes on over the head
// and down on the shoulder across from the bag. Off is the same way back.
// To `adjust` it, the hand on the strap lifts it off the shoulder and lays it down again.
// Metres at the size of the base and seconds.
import { Matrix4, Quaternion } from 'three';
import { barTurn, fitBar } from './bar-grip.mjs';
import { DEG, ease, vec } from './habit-body.mjs';
import { about, parts as split, planningHandling, rigid } from './handling.mjs';
import { takingBag, flowing, gripAt, NODES, placeOn, relaxed, through } from './strap-lead.mjs';

const times = { thread: .6, over: 1.25, near: 1.65, lift: 2.05, high: 2.45, down: 3.15, free: 3.4 };
// In short steps, which leave the figure in any pose.
export function* planningSling(scene, { off = false, adjust = false, start, reach = adjust ? .75 : .6, leave = .8 }) {
  const T = { ...times, free: adjust ? times.down + 1 : times.free };
  const { human, under } = scene, { skeleton } = human, held = yield* takingBag(scene, ['crossbody_bag', 'messenger_bag', 'document_bag'], start), { base, worn, reach: size, rest: [rest], lengths: [length] } = held;
  // The numbers are for a bag on the left hip and the right hand. `m` is -1 for the mirror image.
  const m = held.bag.side, lifts = m > 0 ? 'r' : 'l', other = m > 0 ? 'l' : 'r', zero = adjust ? start + reach - T.down : start, from = adjust ? zero + T.down : start, at = t => t - zero, neck = base.clone().invert(), seat = split(neck.clone().multiply(worn)), hung = length / 2 - .05;
  // The hand holds the strap where it lies a hand's breadth before the top of the shoulder.
  const top = rest.reduce((best, p, i) => p.clone().applyMatrix4(neck).y > rest[best].clone().applyMatrix4(neck).y ? i : best, 0), node = Math.max(6, top - Math.round((adjust ? .18 : .09) / (length / (NODES - 1))));
  const own = i => rest[i].clone().applyMatrix4(neck), end = own(node), run = own(node + 2).sub(own(node - 2)).normalize(), flat = vec(0, 0, -1).addScaledVector(run, run.z).normalize(), key = v => [m * v.x, v.y, v.z];
  const lift = adjust ? flowing([[T.down, 0], [T.down + .45, 1], [T.free, 0]]) : () => [0];
  const way = flowing([
    [0, -.17, -.50, .22, 1, 0, 0, 0, -1, 0], [T.thread + .2, .06, -.20, .36, 1, 0, 0, 0, -1, 0], [T.over, .13, -.09, .27, .8, 0, -.6, 0, -1, 0], [T.near, .15, .03, .08, .1, .1, -1, 0, -1, 0],
    [T.lift, .15, .17, .10, 0, .1, -1, 0, -1, 0], [T.high, .02, .32, .08, -.1, .2, -1, 0, -1, -.1], [2.8, -.13, .18, .08, 0, .5, -.8, 0, -.7, -.7], [T.down, ...key(end.multiplyScalar(1 / size)), ...key(run), ...key(flat)],
  ]);
  const face = Math.atan2(m * vec(0, 0, 1).applyQuaternion(seat.q).x, vec(0, 0, 1).applyQuaternion(seat.q).z) / DEG;
  const drop = hung / size, course = flowing([
    [0, -.17, -.50 - drop, .24, 8], [T.thread + .2, .06, -.20 - drop, .34, 0], [T.over, .15, -.10 - drop, .26, 25], [T.near, .20, .02 - drop, .19, 55], [T.lift, .19, .14 - drop, .21, 45],
    [T.high, .16, .30 - drop, .23, 38], [2.8, .15, -.36, .2, 42], [T.down, m * seat.p.x / size, seat.p.y / size, seat.p.z / size, face],
  ]);
  const bagAt = t => { if (at(t) >= T.down) return worn.clone().premultiply(new Matrix4().makeTranslation(0, .016 * lift(at(t))[0], 0)); const [x, y, z, turn] = course(at(t)); return base.clone().multiply(rigid(vec(m * x, y, z).multiplyScalar(size), new Quaternion().setFromAxisAngle(vec(0, 1, 0), m * (turn - face) * DEG).multiply(seat.q))); };

  const fist = fitBar(skeleton, lifts === 'l' ? 'left' : 'right', .007), centre = gripAt(fist, vec(), new Quaternion()).invert();
  const grasp = (t, by) => {
    const [x, y, z, a, b, c, d, e, f] = way(at(t)), [up] = lift(at(t)), p = vec(m * x, y + .03 * up, z + .025 * up).multiplyScalar(size), along = vec(m * a, b, c).normalize();
    return base.clone().multiply(about(p, along, m * by * DEG)).multiply(gripAt(fist, p, barTurn(along.clone().multiplyScalar(m), vec(m * d, e, f))));
  };
  const arm = through(human, held, other, m, [[T.thread, .20, -.46, .16, -.2, -.05, 1], [.85, .13, -.45, .26, -.1, 0, 1], [T.over, .16, -.32, .45, 0, .1, 1], [T.near, .22, -.32, .44, 0, -.1, 1], [T.lift, .30, -.46, .22, 0, -.8, .6], [T.high, .31, -.53, .08, 0, -1, .2]], [-1, 0, 0]);
  const holds = [
    { side: lifts, from: adjust ? from : -Infinity, to: zero + T.free, ...adjust && { reach }, leave, digits: fist.held.values, way: [0, 0, 0], free: grasp, wide: 60 },
    { side: other, from: zero + T.thread, to: zero + T.high, reach: Math.min(reach, T.thread), leave, digits: relaxed(human, other), way: [0, 0, 0], free: (t, by) => arm(at(t), by), wide: 80 },
  ].slice(0, adjust ? 1 : 2);
  // The head bows and leans away from the strap that comes over it.
  const sway = flowing([[0, 0, 0, 0, 0], [T.thread, 0, 0, 14, 0], [T.near, 6, -2, 10, -4], [T.high, 0, 2, 20, -8], [2.8, -4, 3, 14, 0], [T.free, 0, 0, 0, 0]]);
  const body = (t, entry) => {
    const [twist, side, nod, tilt] = adjust ? [0, 2 * lift(at(t))[0], 0, -5 * lift(at(t))[0]] : sway(at(t)), { spine = {}, head = {}, neck: throat = {} } = entry.joints ?? {}, plus = (x, by) => (x ?? 0) + by;
    return { ...entry, joints: { ...entry.joints, spine: { ...spine, twist: plus(spine.twist, m * twist), side: plus(spine.side, m * side) }, neck: { ...throat, pitch: plus(throat.pitch, nod / 2) }, head: { ...head, pitch: plus(head.pitch, nod / 2), tilt: plus(head.tilt, m * tilt) } } };
  };
  held.quiet();
  const plan = yield* planningHandling(scene, { legs: [{ frame: 'spine_03', from: -Infinity, to: Infinity, at: bagAt, loose: -Infinity }], holds, body, from, to: zero + T.free, thing: { wear() {}, show() {} } });

  // The strap: from the front ring through the hand and round to the ring behind.
  const roots = [rest[0], rest.at(-1)].map(p => p.clone().applyMatrix4(worn.clone().invert())), hint = vec(), spot = vec();
  const paths = yield* held.run(plan, {
    from, seconds: zero + T.free - from,
    first: (_j, bag, { hands, chest }) => { if (adjust) return rest.map(p => p.clone().applyMatrix4(chest)); const { p, q } = hands[lifts], [a, b] = roots.map(root => root.clone().applyMatrix4(bag)); return [a, vec().applyMatrix4(centre).applyQuaternion(q).add(p), b]; },
    meet: () => () => {},
    pull(_j, second, { bag, rods, chest, hands }) {
      const t = at(second), ends = roots.map(p => p.clone().applyMatrix4(bag)), hand = vec().applyMatrix4(centre).applyMatrix4(hands[lifts]), on = node / (NODES - 1), rests = adjust ? 1 : ease(t, T.down - .2, T.free - .05), over = ease(t, T.near + .1, T.lift) * (1 - rests), wide = ends[0].clone().sub(ends[1]).normalize();
      const [low, high] = rods[6], head = low.clone().lerp(high, .5), ahead = vec(0, 0, 1).applyQuaternion(split(chest).q.multiply(split(neck).q.invert()));
      // Open for the arm, then one half before the face and the other behind the head.
      const mids = [1, -1].map((way, i) => ends[i].clone().lerp(hand, .5).addScaledVector(wide, .06 * way).lerp(vec(head.x, Math.min(head.y, .4 * ends[i].y + .6 * hand.y), head.z).addScaledVector(ahead, way * .17), over));
      return { length: length * (1 + .05 * over), ends, pins: t < T.free - .1 ? [[node, hand]] : [], draw(s, out) {
        const front = s < on, u = front ? s / on : (1 - s) / (1 - on), i = front ? 0 : 1;
        spot.copy(ends[i]).multiplyScalar((1 - u) ** 2).addScaledVector(mids[i], 2 * u * (1 - u)).addScaledVector(hand, u * u);
        if (rests) spot.lerp(placeOn(rest, s, hint).applyMatrix4(chest), rests);
        spot.toArray(out);
        return .05 + .07 * Math.max(rests, over);
      } };
    },
  });
  const total = zero + T.free + leave, { pose, carry } = held.led(plan, { from, seconds: zero + T.free - from, paths, on: adjust, share: t => ease(at(t), T.free - .35, T.free) + (adjust ? 1 - ease(at(t), T.down, T.down + .25) : 0) }), turned = t => off ? start + total - t : t;
  return { ...plan, duration: total, pose: (t, entry = under(t)) => pose(turned(t), entry), carry: t => carry(turned(t)) };
}
