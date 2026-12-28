// Warming up on the spot. Each goes in slowly, holds while the body breathes and
// sways a little, and comes back. Sources: docs/terrain-athletic.md.
import { Vector3 } from 'three';
import { clothedBody } from '../shared/seat-contact.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { REST, armKeys, createBody, mirrorFrame, mix, track } from './athletic-body.mjs';
import { finite, handSide, known } from './vectors.mjs';

const v = (x, y, z) => new Vector3(x, y, z), still = [0, 3, 0];
const both = arm => ({ left: arm, right: arm });
const stand = { left: { x: .11, z: .02, out: 8 }, right: { x: -.11, z: 0, out: 9 } }, apart = { left: { x: .17, z: .02, out: 11 }, right: { x: -.17, z: 0, out: 11 } };

// Each for the right leg. `into` is how long it takes to get there, `keys` runs
// from 0 (standing) to 1 (holding).
const KINDS = {
  overhead: { into: 2.1, feet: apart, mass: [[0, [0, .05]], [1, [0, .115]]], dip: [[0, .004], [1, .002]], pelvis: [[0, [0, 2, 0]], [1, [0, -3, 0]]], chest: [[0, still], [1, [0, -7, 0]]], head: [[0, [0, 2, 0]], [1, [0, -15, 0]]], heel: 14,
    arms: both([[0, REST], [.3, { upper: [.55, -.78, .5], fore: [.4, -.4, .85], roll: -5 }], [.62, { upper: [.78, .15, .62], fore: [.42, .8, .42], roll: 10, shrug: 4 }], [1, { upper: [.13, 1, .02], fore: [.02, 1, -.02], roll: 24, wrist: -8, shrug: 13 }]]), flat: 1 },
  hamstring: { into: 2.4, mass: [[0, [0, .05]], [.35, [.085, .03]], [1, [.06, .05]]], dip: [[0, .004], [.45, .015], [1, .016]], pelvis: [[0, [0, 2, 0]], [.4, [-3, 10, 0]], [1, [-9, 62, 0]]], chest: [[0, still], [.4, [-3, 16, 0]], [1, [-19, 83, 2]]], head: [[0, [0, 2, 0]], [.4, [0, 16, 0]], [1, [-3, 58, 0]]],
    arms: both([[0, REST], [.45, { upper: [.2, -1, .16], fore: [.08, -.8, .6] }], [1, { upper: [.12, -1, .62], fore: [.02, -1, .55] }]]) },
  quad: { into: 2.2, mass: [[0, [0, .05]], [.3, [.1, .04]], [1, [.106, .045]]], dip: [[0, .004], [.3, .012], [1, .014]], pelvis: [[0, [0, 2, 0]], [.35, [0, 5, -2]], [1, [0, 0, -4]]], chest: [[0, still], [.5, [9, 5, -5]], [1, [9, 0, -5]]], head: [[0, [0, 2, 0]], [.5, [4, 14, -1]], [1, [0, 3, 0]]],
    arms: { left: [[0, REST], [.4, { upper: [.62, -.8, .25], fore: [.5, -.35, .7], roll: -20 }], [1, { upper: [.95, -.42, .22], fore: [.86, .02, .42], roll: -42, wrist: -6 }]], right: [[0, REST], [.5, { upper: [.24, -1, -.38], fore: [.12, -1, -.2], roll: 12 }], [1, { upper: [.2, -.86, -.62], fore: [.02, -.9, -.45], roll: 20 }]] } },
  twist: { into: 1.2, feet: apart, mass: [[0, [0, .05]], [1, [0, .06]]], dip: [[0, .006], [1, .03]], pelvis: [[0, [0, 2, 0]], [1, [13, 2, 0]]], chest: [[0, still], [1, [54, 2, 0]]], head: [[0, [0, 2, 0]], [1, [62, 1, 0]]],
    arms: { left: [[0, REST], [1, { upper: [.72, -.28, .72], fore: [-.98, .1, .42], roll: -52 }]], right: [[0, REST], [1, { upper: [.82, -.32, .42], fore: [-.98, .1, .6], roll: -52 }]] } },
};

// `side` is the leg that is stretched, or the way the trunk turns.
export function createStretch(human, options = {}) {
  known(options, ['kind', 'side', 'hold', 'position', 'yaw', 'terrain'], 'A stretch');
  const { kind = 'overhead', side = 'right', hold = 4, position, yaw = 0, terrain } = options, plan = Object.hasOwn(KINDS, kind) && KINDS[kind];
  if (!plan) throw new RangeError('Unknown stretch ' + kind + '. Expected one of: ' + Object.keys(KINDS).join(', '));
  handSide(side);
  if (!(finite(hold, 'hold') >= .5 && hold <= 60)) throw new RangeError('Expected a hold from 0.5 to 60 s');
  const body = createBody(human, { position, yaw, terrain }), { L, rig } = body, mirror = side === 'left', inverse = body.facing.clone().invert();
  const curves = Object.fromEntries(['mass', 'dip', 'pelvis', 'chest', 'head'].map(name => [name, track(plan[name])]));
  const arms = Object.fromEntries(Object.entries(plan.arms).map(([name, keys]) => [name, armKeys(keys)]));
  const marks = plan.feet ?? stand, face = mark => mirror ? { ...mark, x: -mark.x } : mark, real = name => mirror ? name === 'left' ? 'right' : 'left' : name;
  const { into } = plan, t0 = .15, back = .85 * into, duration = t0 + into + hold + back + .2;
  // How far into the stretch, 0 to 1, and how long it has been held.
  const depthAt = t => { const s = clamp((t - t0) / into), e = clamp((t - t0 - into - hold) / back), up = x => x * x * x * (10 + x * (6 * x - 15)); return up(s) - up(e); };
  let palm = null;

  function feetAt(d) {
    const feet = { left: { from: marks.left }, right: { from: marks.right } };
    if (kind === 'overhead') for (const foot of Object.values(feet)) foot.heel = plan.heel * smooth((d - .55) / .45);
    if (kind === 'hamstring') {
      const s = clamp((d - .04) / .36), go = s * s * (3 - 2 * s);
      Object.assign(feet.right, { to: { x: -.1, z: .38, out: 5 }, s: go, lift: .05 * Math.sin(Math.PI * s) ** 2, heel: -24 * smooth((d - .12) / .3), load: 1 - .8 * smooth((d - .04) / .1) * (1 - .4 * smooth((d - .42) / .1)) });
    }
    return feet;
  }
  const reachKnee = flex => Math.sqrt(rig.left.a ** 2 + rig.left.b ** 2 + 2 * rig.left.a * rig.left.b * Math.cos(flex * degree)) / (rig.left.a + rig.left.b);
  // The heel goes to the seat: thigh down, shin folded up behind it.
  const fold = track([[0, 42], [.17, 80], [1, 143]]), swing = track([[0, 17], [.2, 30], [.5, 10], [1, -3]]);
  const folded = d => {
    const { a, b } = rig.left, flex = fold(d) * degree, thigh = swing(d) * degree;
    const y = -a * Math.cos(thigh) - b * Math.cos(flex - thigh), z = a * Math.sin(thigh) - b * Math.sin(flex - thigh);
    return { reach: reachKnee(flex / degree), ahead: Math.atan2(z, -y) / degree, out: 3, heel: (flex - thigh) / degree - 8 + 44 * smooth((d - .2) / .5), turn: 4, toe: -6 };
  };
  let hang = null;
  function frameAt(t) {
    const d = depthAt(t), beat = Math.sin(2 * Math.PI * t / 4.1), sway = d * Math.sin(1.7 * t + .8) * .004;
    const frame = Object.fromEntries(Object.entries(curves).map(([name, at]) => [name, at(d)]));
    frame.mass = [frame.mass[0] + (kind === 'quad' ? sway : 0), frame.mass[1] + sway];
    frame.chest = [frame.chest[0], frame.chest[1] - .8 * beat * d + (kind === 'hamstring' ? 1.5 * d * beat : 0), frame.chest[2]];
    if (kind === 'overhead') { const lean = 17 * smooth((d - .9) / .1) * Math.sin(2 * Math.PI * clamp((t - t0 - into) / hold)); frame.chest[2] += lean; frame.pelvis = [0, frame.pelvis[1], -.3 * lean]; frame.mass[0] -= .0015 * lean; frame.head[2] += .8 * lean; }
    frame.arms = { left: arms.left(d), right: arms.right(d) };
    frame.feet = feetAt(d);
    frame.fingers = plan.flat ? both({ rest: 1 - d, flat: d }) : { left: { rest: 1 - .5 * d, open: .5 * d }, right: { rest: 1 } };
    if (kind === 'quad') {
      // The foot leaves the ground from the toes.
      const off = smooth((d - .06) / .1), grab = smooth((d - .66) / .32);
      hang ??= body.measureHanging(real('right'), body.pose(finishFrame({ ...frame, ...still0(), feet: { left: { from: marks.left }, right: { from: marks.right, heel: 30 } } })).feet[real('right')]);
      if (d > .06) {
        const to = folded((d - .06) / .94);
        frame.feet.right = Object.fromEntries(Object.keys(to).map(key => [key, mix(hang[key], to[key], off)]));
      } else frame.feet.right.heel = 30 * smooth(d / .06);
      frame.goals = { right: feet => instep(feet[real('right')], grab) };
      frame.fingers.right = { rest: 1 - grab, open: .1 * grab, hook: .9 * grab };
    }
    if (kind === 'hamstring') {
      const go = smooth((d - .62) / .37);
      frame.goals = { right: feet => toes(feet[real('right')], go), left: feet => onThigh(feet[real('left')], smooth((d - .3) / .45)) };
      frame.fingers.left = { rest: 1 - go, flat: go };
      frame.fingers.right = { rest: 1 - .5 * go, flat: .5 * go };
    }
    return finishFrame(frame);
  }
  const still0 = () => ({ mass: curves.mass(.06), dip: curves.dip(.06) });
  function finishFrame(frame) {
    const whole = mirror ? mirrorFrame(frame) : frame;
    for (const name of ['left', 'right']) {
      const foot = whole.feet[name];
      if (foot.reach === undefined) foot.place = body.placeOf(name, { ...foot, from: face(foot.from), to: face(foot.to ?? foot.from) });
    }
    return whole;
  }
  const k = mirror ? -1 : 1, out = (x, y, z) => v(k * x, y, z).applyQuaternion(body.facing);
  // The hand comes down beside the foot and its fingers go under the instep.
  function instep(foot, weight) {
    const leg = rig[real('right')], q = footTurn(foot), middle = v(0, -.03 * L, .26 * leg.ball.z).applyQuaternion(q).add(foot.ankle);
    const palm = out(.8, .55, .1).normalize(), fingers = out(.5, -.78, -.22).projectOnPlane(palm).normalize();
    return { position: middle.addScaledVector(palm, -.062 * L).addScaledVector(fingers, -.1 * L), palm, fingers, weight };
  }
  function toes(foot, weight) {
    const leg = rig[real('right')], turn = footTurn(foot), tip = v(0, -.012 * L, leg.ball.z * 1.25).applyQuaternion(turn).add(foot.ankle);
    const fingers = out(.06, -.8, .7).normalize(), palm = out(.1, -.75, -.65).projectOnPlane(fingers).normalize();
    return { position: tip.clone().addScaledVector(fingers, -.185 * L), palm, fingers, weight };
  }
  // The other hand rests above the bent knee, as thick as this thigh is in these clothes.
  function onThigh(foot, weight) {
    const leg = rig[real('left')], hip = leg.hip.b.getWorldPosition(v()), knee = leg.knee.b.getWorldPosition(v()), way = knee.clone().sub(hip).normalize();
    const up = v(0, 1, 0).projectOnPlane(way).normalize(), spot = hip.clone().lerp(knee, .74), fingers = way.clone().addScaledVector(out(-.4, 0, 0), 1).projectOnPlane(up).normalize();
    palm ??= .078 * L;
    const wrist = spot.clone().addScaledVector(up, palm).addScaledVector(fingers, -.085 * L).addScaledVector(up, .012 * L);
    return { position: wrist, palm: up.clone().negate(), fingers: fingers.clone().addScaledVector(up, -.1).normalize(), weight };
  }
  const footTurn = foot => {
    const q = body.facing.clone(), leg = rig[foot.side];
    return leg.foot.b.getWorldQuaternion(q).normalize().multiply(leg.foot.q.clone().invert());
  };
  let disposed = false;
  function measureThigh() {
    // Height of the cloth over the bone, a hand above the knee.
    body.pose(frameAt(t0 + into));
    body.finish();
    const leg = rig[real('left')], hip = leg.hip.b.getWorldPosition(v()), knee = leg.knee.b.getWorldPosition(v()), up = v(0, 1, 0).projectOnPlane(knee.clone().sub(hip).normalize()).normalize();
    const spot = hip.lerp(knee, .74), above = clothedBody(human.skeleton).thigh(spot, up, rig.left.a + rig.left.b)(spot);
    palm = Number.isFinite(above) ? clamp(-above, .03 * L, .16 * L) : .078 * L;
  }
  if (kind === 'hamstring') measureThigh();
  return { duration, kind, side, deepest: t0 + into, release: t0 + into + hold, dispose() { disposed = true; }, sample(seconds) {
    if (disposed || human.disposed) throw new Error('The stretch is disposed');
    const t = clamp(finite(seconds, 'seconds'), 0, duration), d = depthAt(t), state = body.pose(frameAt(t));
    const look = kind === 'hamstring' ? body.local(-.1 * k, mix(1.7, .1, d), mix(4, 1, d)) : kind === 'overhead' ? body.local(0, mix(1.7, 2.6, d), 4) : kind === 'twist' ? body.local(-4 * d * k, 1.7, 4 - 2.5 * d) : body.local(0, mix(1.7, 1.45, d), 4);
    body.finish({ target: look.toArray(), weight: 1 });
    return { ...state, time: t, depth: d };
  } };
}
