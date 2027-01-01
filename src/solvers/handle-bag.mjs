// A backpack swung on or off: one hand has it by the loop on top, the other arm goes
// through its strap, it swings round to the back, the second arm goes through the
// second strap, and both hands pull the straps tight. Off is the same way back.
// To `adjust` it, the hands only do the last part: the pack hops up while they pull.
// The straps are ropes that lie on the arms and the trunk (strap-lead.mjs).
// Metres at the size of the base and seconds.
import { Matrix4, Quaternion } from 'three';
import { barTurn, fitBar } from './bar-grip.mjs';
import { DEG, ease, vec } from './habit-body.mjs';
import { about, keyed, parts as split, planningHandling, rigid } from './handling.mjs';
import { evenly } from './strap-rope.mjs';
import { takingBag, flowing, gripAt, placeOn, pointsFrom, relaxed, through } from './strap-lead.mjs';

const mm = (x, y, z) => vec(x, y, z).multiplyScalar(.001);
// In short steps, which leave the figure in any pose.
export function* planningBackpack(scene, { off = false, adjust = false, hand, start, reach = .7, leave = .8 }) {
  const { human, under } = scene, { skeleton } = human, held = yield* takingBag(scene, 'backpack', start), { base, worn, reach: size } = held;
  // `m` is 1 where the right arm goes first, as the numbers below have it, and -1 for its mirror image.
  const first = hand === 'left' ? 'l' : 'r', other = first === 'r' ? 'l' : 'r', m = first === 'r' ? 1 : -1;
  const back = base.clone().invert().multiply(worn), spot = split(back).p;
  // A place of the pack seen from the neck: x to the side of the hand on the loop, `round` degrees about the body from the back over the first arm to the front.
  const stand = ([x, y, z, round, nod = 0, roll = 0]) => base.clone().multiply(rigid(vec(m * x * size, y * size, z * size), new Quaternion().setFromAxisAngle(vec(0, 1, 0), m * round * DEG).multiply(split(back).q).multiply(new Quaternion().setFromAxisAngle(vec(1, 0, 0), nod * DEG)).multiply(new Quaternion().setFromAxisAngle(vec(0, 0, 1), m * roll * DEG))));
  const T = { thread: 1.5, hung: 2.9, let: 2.5, second: 3.4, on: 4.8, grab: 5.3, tight: 6, free: 6.1 }, zero = adjust ? start - T.grab + reach : start, from = adjust ? zero + T.grab : zero, at = t => t - zero;
  if (adjust) { T.tight = T.grab + 1; T.free = T.grab + 1.1; }
  const home = [m * spot.x / size, spot.y / size, spot.z / size];
  const way = flowing([
    [0, .25, -.72, .04, 270], [.85, .05, -.36, .30, 190], [1.5, -.09, -.30, .30, 150], [2.05, -.24, -.15, .17, 100], [2.5, -.27, -.07, .0, 55],
    [2.95, -.08, home[1] - .065, home[2] - .012, 6, 0, -3], [T.second + .3, -.06, home[1] - .07, home[2] - .012, 3, 0, -3], [T.on, 0, home[1] - .03, home[2] - .004, 0], [T.grab + .15, 0, home[1] - .03, home[2] - .004, 0], [T.tight, ...home, 0],
  ]);
  const hop = flowing([[T.grab, 0], [T.grab + .3, -.012], [T.grab + .55, .024], [T.tight, 0]]), hopped = t => stand([home[0], home[1] + hop(at(t))[0], home[2], 0]);
  const packAt = t => at(t) >= T.tight || adjust && at(t) <= T.grab ? worn.clone() : adjust ? hopped(t) : at(t) >= T.tight ? worn.clone() : stand(way(at(t)));

  // The fist round the loop, and round the loose end of each strap.
  const loopAt = mm(0, 36, 27), fist = fitBar(skeleton, other === 'l' ? 'left' : 'right', .0095), lifted = gripAt(fist, loopAt, barTurn(vec(1, 0, 0), vec(0, -1, 0))), axis = vec(1, 0, 0);
  // Both hands take the loose ends of the straps and draw them down.
  const tug = side => {
    const f = held.bag.frameAt(held.bag.straps[side === 'l' ? 3 : 10].frames, .55), into = held.inRoot().invert(), k = side === 'l' ? 1 : -1, grip = fitBar(skeleton, side === 'l' ? 'left' : 'right', .007);
    const p = f.p.clone().addScaledVector(f.out, .004).applyMatrix4(into), along = f.along.clone().transformDirection(into), out = f.out.clone().transformDirection(into), up = keyed([[0, .035], [T.tight, 0, T.tight - T.grab - .1]]);
    const hand = gripAt(grip, p, barTurn(along.clone().multiplyScalar(k), out.clone().negate()));
    return { side, from: zero + T.grab, to: zero + T.free, reach: side === other && !adjust ? 0 : reach, leave, digits: grip.held.values, way: [0, 0, 0], lift: .02, wide: 80,
      free: (t, by) => about(p, along, k * by * DEG).multiply(hand).premultiply(new Matrix4().makeTranslation(...along.clone().multiplyScalar(-up(at(t))).toArray())) };
  };
  const arm = (side, keys) => { const path = through(human, held, side, m, keys, [-1, 0, 0]); return (t, turn) => path(at(t), turn); };
  const holds = [
    { side: other, from: -Infinity, to: zero + T.let, drop: true, leave: 0, digits: fist.held.values, way: [0, 0, 0], grip: (_t, by) => about(loopAt, axis, by * DEG).multiply(lifted), wide: 60 },
    { side: first, from: zero + .75, to: zero + T.hung + .1, reach: .75, leave: .8, digits: relaxed(human, first), way: [0, 0, 0], wide: 80,
      free: arm(first, [[.75, -.17, -.47, .20, .9, -.15, .4], [1.5, -.01, -.47, .29, .85, -.05, .5], [2.05, -.12, -.33, .47, .2, 0, 1], [2.5, -.2, -.34, .4, 0, -.3, 1], [3.0, -.27, -.52, .22, 0, -.9, .5]]) },
    { side: other, from: zero + 3.0, to: zero + T.on - .1, leave: 0, digits: relaxed(human, other), way: [0, 0, 0], lift: 0, wide: 80,
      free: arm(other, [[3.0, .28, -.55, .0, 0, -1, -.1], [T.second, .26, -.49, -.17, -.02, -.5, -.86], [T.second + .3, .25, -.46, -.2, 0, -.45, -.9], [T.on - .5, .36, -.42, -.03, .15, -.95, .1], [T.on - .1, .33, -.44, .17, 0, -.6, .8]]) },
    ...['l', 'r'].map(tug),
  ].slice(adjust ? -2 : 0);
  const slack = adjust ? keyed([[0, 0], [T.grab + .35, .035, .3], [T.tight, 0, .5]]) : keyed([[0, .05], [T.grab + .1, .05, .1], [T.tight, 0, T.tight - T.grab - .1]]);
  // The second strap gives a little more while the hand goes through.
  const given = keyed([[0, 0], [T.second - .2, .12, .3], [T.on - .3, 0, .6]]);
  const legs = [{ frame: 'spine_03', from: -Infinity, to: Infinity, at: packAt, loose: -Infinity }], total = zero + T.free;
  // The trunk goes along: it turns with the pack and gives way to the arm behind it.
  const sway = flowing([[0, 0, 0, 0], [.6, 0, 3, 14], [1.5, -3, 1, 16], [2.5, -9, -3, 4], [T.second + .3, 7, -5, 2], [T.on, -1, 1, 0], [T.grab, 0, 0, 5], [T.free, 0, -1, 4], [T.free + leave, 0, 0, 0]]);
  const body = (t, entry) => {
    const [twist, side, nod] = adjust ? [0, 0, 5 * (ease(at(t), T.grab - .5, T.grab) - ease(at(t), T.free, T.free + leave))] : sway(at(t)), { spine = {}, head = {} } = entry.joints ?? {};
    return { ...entry, joints: { ...entry.joints, spine: { ...spine, twist: (spine.twist ?? 0) + m * twist, side: (spine.side ?? 0) + m * side }, head: { ...head, pitch: (head.pitch ?? 0) + nod } } };
  };
  held.quiet();
  const plan = yield* planningHandling(scene, { legs, holds, body, from, to: total, thing: { wear() {}, show() {} } });

  // How far each loop is along its arm: 0 off the fingertips, 1 at the wrist, 2 at the elbow, 3 at the shoulder.
  const along = [flowing([[.9, -.4], [1.5, 1], [2.1, 2], [T.let + .1, 2.8]]), flowing([[T.second, -.45], [T.second + .3, .9], [T.on - .75, 2], [T.on - .3, 2.85]])];
  // A loop from the pack round that place of the arm.
  const around = (rods, side, far, top, low, length) => {
    const n = side === 'l' ? 0 : 3, bones = [rods[n + 2], rods[n + 1], rods[n]], thick = [2, 1, 0].map(k => held.solid.thick[n + k]), on = far < 1 ? 0 : far < 2 ? 1 : 2, [from, to] = [bones[on][1], bones[on][0]];
    // Over the wrist and the elbow the loop turns from one bone to the next, not at once.
    const joint = far < 1.5 ? 1 : 2, turned = ease(far, joint - .35, joint + .35), [before, after] = [joint - 1, joint].map(k => bones[k][0].clone().sub(bones[k][1]).normalize());
    const c = from.clone().lerp(to, far - on), line = before.lerp(after, turned).normalize(), out = c.clone().sub(top).addScaledVector(top.clone().sub(low), .5);
    out.addScaledVector(line, -out.dot(line)).normalize();
    // An arm stays on its own side of the loop, whichever way the pack hangs.
    const v = out.clone().cross(line).multiplyScalar(side === 'l' ? -1 : 1), room = thick[joint - 1] + (thick[joint] - thick[joint - 1]) * turned + .02;
    // What the strap has to spare hangs down below the arm.
    const loop = slack => [top, ...[[.9, .2], [.8, .8], [0, 1], [-.8, .8], [-.9, .2]].map(([a, b], i) => c.clone().addScaledVector(v, a * room).addScaledVector(out, b * room).setY(c.y + a * room * v.y + b * room * out.y - (i > 2 ? slack : 0))), low];
    let less = 0, more = .3;
    for (let k = 0; k < 9; k++) { const half = (less + more) / 2, points = loop(half); if (points.reduce((sum, p, i) => sum + (i ? p.distanceTo(points[i - 1]) : 0), 0) < .97 * length) less = half; else more = half; }
    return pointsFrom(evenly(loop(less), 24));
  };
  const ahead = vec(0, 0, 1).applyQuaternion(split(base).q);
  // The straps: the top and the lower end of each on the pack.
  const roots = k => [mm(-k * 52, -14, 4), mm(-k * 123, -356, 18)], local = vec(), hint = vec();
  const paths = yield* held.run(plan, {
    from, seconds: total - from,
    first(j, pack, { chest }) { if (adjust) return held.rest[j].map(p => p.clone().applyMatrix4(chest)); const [a, b] = roots(j ? -1 : 1); return [a, a.clone().lerp(b, .5).add(vec(0, 0, -.2)), b].map(p => p.applyMatrix4(pack)); },
    // Not into the pack.
    meet(pack) {
      const into = pack.clone().invert(), { elements: g } = pack;
      return (x, k) => {
        local.set(x[k], x[k + 1], x[k + 2]).applyMatrix4(into);
        if (Math.abs(local.x) < .15 && local.y < .01 && local.y > -.43 && local.z > .002 && local.z < .1) for (let c = 0; c < 3; c++) x[k + c] += (.002 - local.z) * g[8 + c];
      };
    },
    pull(j, second, { bag: pack, rods, chest }) {
      const t = at(second), k = j ? -1 : 1, early = (first === 'r') === Boolean(j), length = held.lengths[j] * (1 + slack(t) + (early ? 0 : given(t))), [top, low] = roots(k), ends = [top, low].map(p => p.clone().applyMatrix4(pack)), bow = .33 * length;
      const open = 1 - ease(t, ...(early ? [.7, 1] : [T.second - .35, T.second - .1])), settles = early ? T.hung : T.on - .05, rests = ease(t, settles - .4, settles), round = adjust ? 0 : .08 * (1 - ease(t, settles + .05, settles + .4));
      // Before the arm comes the padding holds the loop open: a bow towards the wearer, or out to the side and back.
      const [side, down, deep] = early ? [.35, 0, -.85] : [.75, -.3, .25], ring = around(rods, early ? first : other, along[early ? 0 : 1](t), ...ends, length);
      // Between a hanging arm and the trunk is no room to meet both.
      return { length, ends, past: t > (early ? 2.3 : settles + .4) ? j : undefined, draw(s, out) {
        const h = Math.sin(Math.PI * s ** .85) * bow;
        local.copy(top).lerp(low, s ** 1.15).add(hint.set(-k * side * h, down * h, deep * h)).applyMatrix4(pack).lerp(placeOn(ring, s, hint), 1 - open);
        // Round the front of the shoulder to its place on the chest.
        if (rests) local.lerp(placeOn(held.rest[j], s, hint).addScaledVector(ahead, round * Math.sin(Math.PI * s)).applyMatrix4(chest), rests);
        local.toArray(out);
        return .05 + .3 * (1 - open) * (1 - rests) + .07 * rests;
      } };
    },
  });
  const { pose, carry } = held.led(plan, { from, seconds: total - from, paths, on: adjust, share: t => ease(at(t), T.tight - .5, T.tight) + (adjust ? 1 - ease(at(t), T.grab, T.grab + .3) : 0) }), end = total + leave, turned = t => off ? start + end - t : t;
  return { ...plan, duration: end, pose: (t, entry = under(t)) => pose(turned(t), entry), carry: t => carry(turned(t)) };
}
