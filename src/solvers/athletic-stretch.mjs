// Warming up on the spot. Each goes in slowly, holds while the body breathes and
// sways a little, and comes back. Sources: docs/terrain-athletic.md.
import { Quaternion, Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { REST, armKeys, createBody, mirrorFrame, mix, track } from './athletic-body.mjs';
import { REST as RESTING, WRAP, fitHold, flatSurface, limbSurface } from './limb-hold.mjs';
import { finite, handSide, known } from './vectors.mjs';

const v = (x, y, z) => new Vector3(x, y, z), still = [0, 3, 0];
// How far back the foot goes in a calf stretch, in leg lengths.
const BACK = -.45;
const both = arm => ({ left: arm, right: arm });
const stand = { left: { x: .11, z: .02, out: 8 }, right: { x: -.11, z: 0, out: 9 } }, apart = { left: { x: .17, z: .02, out: 11 }, right: { x: -.17, z: 0, out: 11 } };

// Each for the right leg. `into` is how long it takes to get there, `keys` runs
// from 0 (standing) to 1 (holding).
const KINDS = {
  overhead: { into: 2.1, feet: apart, mass: [[0, [0, .05]], [1, [0, .115]]], dip: [[0, .004], [1, .002]], pelvis: [[0, [0, 2, 0]], [1, [0, -3, 0]]], chest: [[0, still], [1, [0, -7, 0]]], head: [[0, [0, 2, 0]], [1, [0, -15, 0]]], heel: 14,
    arms: both([[0, REST], [.3, { upper: [.55, -.78, .5], fore: [.4, -.4, .85], roll: -5 }], [.62, { upper: [.78, .15, .62], fore: [.42, .8, .42], roll: 10, shrug: 4 }], [1, { upper: [.13, 1, .02], fore: [.02, 1, -.02], roll: 24, wrist: -8, shrug: 13 }]]), flat: 1 },
  hamstring: { into: 2.4, mass: [[0, [0, .05]], [.35, [.085, .03]], [1, [.06, .115]]], dip: [[0, .004], [.45, .03], [1, .03]], pelvis: [[0, [0, 2, 0]], [.4, [-3, 12, 0]], [1, [-8, 72, 0]]], chest: [[0, still], [.4, [-3, 20, 0]], [1, [-20, 102, 2]]], head: [[0, [0, 2, 0]], [.4, [0, 16, 0]], [1, [-3, 58, 0]]],
    arms: both([[0, REST], [.45, { upper: [.2, -1, .16], fore: [.08, -.8, .6] }], [1, { upper: [.12, -1, .62], fore: [.02, -1, .55] }]]) },
  quad: { into: 2.2, mass: [[0, [0, .05]], [.3, [.1, .04]], [1, [.106, .045]]], dip: [[0, .004], [.3, .012], [1, .014]], pelvis: [[0, [0, 2, 0]], [.35, [0, 5, -2]], [1, [0, 0, -4]]], chest: [[0, still], [.5, [10, 4, -6]], [1, [14, -1, -10]]], head: [[0, [0, 2, 0]], [.5, [4, 14, -1]], [1, [0, 3, 0]]],
    arms: { left: [[0, REST], [.4, { upper: [.62, -.8, .25], fore: [.5, -.35, .7], roll: -20 }], [1, { upper: [.95, -.42, .22], fore: [.86, .02, .42], roll: -42, wrist: -6 }]], right: [[0, REST], [.5, { upper: [.24, -1, -.38], fore: [.12, -1, -.2], roll: 12 }], [1, { upper: [.2, -.86, -.62], fore: [.02, -.9, -.45], roll: 20 }]] } },
  // One foot far back with its heel down and the knee straight, the other knee bent.
  // The hands lie on the front thigh, or on a wall.
  calf: { into: 2.6, feet: { left: { x: .1, z: .02, out: 5 }, right: { x: -.1, z: 0, out: 5 } }, mass: [[0, [0, .05]], [.3, [.08, .06]], [.62, [.05, .09]], [1, [.02, .17]]], dip: [[0, .004], [.3, .02], [.62, .05], [1, .002]], pelvis: [[0, [0, 2, 0]], [.4, [2, 8, 0]], [1, [0, 13, 0]]], chest: [[0, still], [.4, [2, 15, 0]], [1, [0, 34, 0]]], head: [[0, [0, 2, 0]], [.4, [0, 12, 0]], [1, [0, 9, 0]]],
    arms: both([[0, REST], [.45, { upper: [.24, -1, .1], fore: [.05, -.62, .75] }], [1, { upper: [.34, -1, .3], fore: [-.12, -.85, .5] }]]) },
  twist: { into: 1.2, feet: apart, mass: [[0, [0, .05]], [1, [0, .06]]], dip: [[0, .006], [1, .03]], pelvis: [[0, [0, 2, 0]], [1, [13, 2, 0]]], chest: [[0, still], [1, [54, 2, 0]]], head: [[0, [0, 2, 0]], [1, [62, 1, 0]]],
    arms: { left: [[0, REST], [1, { upper: [.72, -.28, .72], fore: [-.98, .1, .42], roll: -52 }]], right: [[0, REST], [1, { upper: [.82, -.32, .42], fore: [-.98, .1, .6], roll: -52 }]] } },
};

// `side` is the leg that is stretched, or the way the trunk turns.
export function createStretch(human, options = {}) {
  known(options, ['kind', 'side', 'hold', 'wall', 'position', 'yaw', 'terrain'], 'A stretch');
  const { kind = 'overhead', side = 'right', hold = 4, position, yaw = 0, terrain, wall = false } = options, plan = Object.hasOwn(KINDS, kind) && KINDS[kind];
  if (!plan) throw new RangeError('Unknown stretch ' + kind + '. Expected one of: ' + Object.keys(KINDS).join(', '));
  handSide(side);
  if (!(finite(hold, 'hold') >= .5 && hold <= 60)) throw new RangeError('Expected a hold from 0.5 to 60 s');
  const body = createBody(human, { position, yaw, terrain }), { L, rig } = body, mirror = side === 'left';
  const curves = Object.fromEntries(['mass', 'dip', 'pelvis', 'chest', 'head'].map(name => [name, track(plan[name])]));
  const arms = Object.fromEntries(Object.entries(plan.arms).map(([name, keys]) => [name, armKeys(keys)]));
  const marks = plan.feet ?? stand, face = mark => mirror ? { ...mark, x: -mark.x } : mark, real = name => mirror ? name === 'left' ? 'right' : 'left' : name;
  if (typeof wall !== 'boolean' || wall && kind !== 'calf') throw new TypeError('Only a calf stretch takes a wall: true or false');
  const { into } = plan, t0 = .15, back = .85 * into, duration = t0 + into + hold + back + .2;
  // How far into the stretch, 0 to 1, and how long it has been held.
  const depthAt = t => { const s = clamp((t - t0) / into), e = clamp((t - t0 - into - hold) / back), up = x => x * x * x * (10 + x * (6 * x - 15)); return up(s) - up(e); };
  // How each hand holds on, once the body has been seen in the stretch.
  // `give` leans the trunk to a foot that the arm does not reach.
  let holds = null, give = 0;

  function feetAt(d) {
    const feet = { left: { from: marks.left }, right: { from: marks.right } };
    if (kind === 'overhead') for (const foot of Object.values(feet)) foot.heel = plan.heel * smooth((d - .55) / .45);
    if (kind === 'hamstring') {
      const s = clamp((d - .04) / .36), go = s * s * (3 - 2 * s);
      Object.assign(feet.right, { to: { x: -.1, z: .52, out: 5 }, s: go, lift: .05 * Math.sin(Math.PI * s) ** 2, heel: -24 * smooth((d - .12) / .3), load: 1 - .8 * smooth((d - .04) / .1) * (1 - .4 * smooth((d - .42) / .1)) });
    }
    if (kind === 'calf') {
      const s = clamp((d - .05) / .5), go = s * s * (3 - 2 * s);
      Object.assign(feet.right, { to: { x: -.1, z: BACK, out: 2 }, s: go, lift: .055 * Math.sin(Math.PI * s) ** 2, heel: 34 * smooth((d - .08) / .3) * (1 - smooth((d - .56) / .4)), load: 1 - .8 * smooth((d - .05) / .1) * (1 - smooth((d - .55) / .15)) });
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
      frame.chest[2] -= give * d;
      const near = smooth((d - .6) / .3), shut = smooth((d - .88) / .11);
      // The foot leaves the ground from the toes.
      const off = smooth((d - .06) / .1), grab = smooth((d - .66) / .32);
      hang ??= body.measureHanging(real('right'), body.pose(finishFrame(leaving())).feet[real('right')]);
      if (d > .06) {
        const to = folded((d - .06) / .94);
        frame.feet.right = Object.fromEntries(Object.keys(to).map(key => [key, mix(hang[key], to[key], off)]));
      } else frame.feet.right.heel = 30 * smooth(d / .06);
      if (holds) { frame.goals = { right: () => holds.right.goal(near, .09 * (1 - near)) }; frame.fingers.right = grasp(near, shut); }
    }
    if (kind === 'hamstring' && holds) {
      const near = smooth((d - .55) / .36), shut = smooth((d - .88) / .11), rest = smooth((d - .3) / .45);
      frame.goals = { right: () => holds.right.goal(near, .05 * (1 - near)), left: () => holds.left.goal(rest, .05 * (1 - rest)) };
      frame.fingers = { right: grasp(near, shut), left: grasp(rest, smooth((d - .66) / .12)) };
    }
    if (kind === 'calf') { frame.chest[1] += give * d; frame.pelvis[1] += .4 * give * d; }
    if (kind === 'calf' && holds) {
      // To a wall the hands come up first. On the thigh the second one arrives last.
      const shut = smooth((d - .84) / .13);
      frame.goals = both(null);
      for (const name of ['left', 'right']) {
        const near = wall ? smooth((d - .1) / .54) : smooth((d - (name === 'left' ? .38 : .5)) / .4), gap = wall ? .12 * (1 - smooth((d - .72) / .26)) : .06 * (1 - near);
        frame.goals[name] = () => holds[name].goal(near, gap);
        frame.fingers[name] = grasp(near, shut, 'flat');
      }
    }
    return finishFrame(frame);
  }
  // A hand opens on its way and closes once it is there.
  const grasp = (near, shut, before = 'open') => { const open = near * (1 - near) * 3 * (1 - shut); return { rest: (1 - near) * (1 - open), [before]: open + near * (1 - shut), hold: shut }; };
// The body at the moment at which the foot leaves the ground.
  const leaving = () => {
    const d = .06, frame = Object.fromEntries(Object.entries(curves).map(([name, at]) => [name, at(d)]));
    frame.chest = [frame.chest[0], frame.chest[1], frame.chest[2] - give * d];
    return { ...frame, arms: { left: arms.left(d), right: arms.right(d) }, feet: { left: { from: marks.left }, right: { from: marks.right, heel: 30 } } };
  };
  function finishFrame(frame) {
    const whole = mirror ? mirrorFrame(frame) : frame;
    for (const name of ['left', 'right']) {
      const foot = whole.feet[name];
      if (foot.reach === undefined) foot.place = body.placeOf(name, { ...foot, from: face(foot.from), to: face(foot.to ?? foot.from) });
    }
    return whole;
  }
  const k = mirror ? -1 : 1, out = (x, y, z) => v(k * x, y, z).applyQuaternion(body.facing);
  const spot = bone => bone.getWorldPosition(v()), parts = names => human.skeleton.bones.filter(b => names.test(b.name)), s = name => real(name)[0];
  // The body goes into the stretch once, without its hands. They are fitted to the
  // limb there, over what it wears.
  function measure() {
    const t = t0 + into, state = body.pose(frameAt(t)), fits = {};
    body.finish();
    const shapes = name => body.hands[real(name)].shapes, set = (name, surface, tries, options) => { fits[name] = fitHold(body, real(name), surface, tries, { wish: shapes(name).hook, ...options }); shapes(name).hold = fits[name].values; return fits[name].place; };
    const around = (surface, shares, angles, tilts, allowed) => shares.flatMap(share => angles.flatMap(angle => { const at = surface.spot(share, angle), q = surface.bone.getWorldQuaternion(new Quaternion()).normalize(), price = allowed(at.radial.clone().applyQuaternion(q), share);
      return price === null ? [] : tilts.flatMap(tilt => [1, -1].map(way => ({ point: at.point, out: at.radial, fingers: at.round.clone().multiplyScalar(way * Math.cos(tilt * degree)).addScaledVector(at.way, Math.sin(tilt * degree)), cost: price + .15 * Math.abs(tilt) / 90, way: at.way }))); }));
    const all = Array.from({ length: 24 }, (_, i) => 15 * i * degree), leg = name => ({ hip: rig[real(name)].hip.b, knee: rig[real(name)].knee.b, foot: rig[real(name)].foot.b, toe: rig[real(name)].toe.b });
    if (kind === 'quad') {
      // Round the ankle, from the side of the shin that faces away from the thigh.
      const { hip, knee, foot } = leg('right'), a = spot(knee), b = spot(foot), away = b.clone().sub(spot(hip)).projectOnPlane(b.clone().sub(a).normalize()).normalize();
      const shin = limbSurface(human.skeleton, { a, b, bones: parts(new RegExp('^(calf|foot).*_' + s('right') + '$')), to: knee, from: .5, till: 1.08, most: .08 });
      // With 20° from one tilt to the next, none may suit both the palm and the fingers.
      set('right', shin, around(shin, [.9, .94, .98, 1.02], all, [-50, -40, -30, -20, -10, 10, 20, 30, 40, 50], (out, share) => out.dot(away) < -.2 ? null : .3 * (1 - out.dot(away)) + 12 * (1.02 - share)), { touches: WRAP, away: .87, around: .045 });
    }
    if (kind === 'hamstring') {
      // Over the toes, with the fingers round the tip of the shoe.
      const { hip, knee, foot, toe } = leg('right'), turn = footTurn(state.feet[real('right')]), tip = v(0, 0, .055 * L).applyQuaternion(turn).add(spot(toe)), across = v(1, 0, 0).applyQuaternion(turn), up = v(0, 1, 0).applyQuaternion(turn), ahead = v(0, 0, 1).applyQuaternion(turn);
      const shoe = limbSurface(human.skeleton, { a: tip.clone().addScaledVector(across, -.05 * L), b: tip.clone().addScaledVector(across, .05 * L), bones: parts(new RegExp('^ball_' + s('right') + '$')), to: toe, from: -.6, till: 1.6, most: .075, ends: true });
      set('right', shoe, around(shoe, [.4, .5, .6], all, [-20, 0, 20], out => out.dot(up) < .3 ? null : .6 * (1 - out.dot(up.clone().addScaledVector(ahead, .6).normalize()))).filter(({ fingers }) => fingers.clone().applyQuaternion(toe.getWorldQuaternion(new Quaternion()).normalize()).dot(ahead) > 0), { touches: WRAP, away: .87, around: .032 });
      const { knee: below, foot: end } = leg('left');
      rest('left', { hip: below, knee: end }, .34, .4, null, forward, { touches: WRAP, around: .055 });
    }
    if (kind === 'calf') {
      if (wall) {
        const height = body.point('upperarm_l').lerp(body.point('upperarm_r'), .5), z = height.clone().sub(body.origin).dot(forward) + .62 * L;
        for (const name of ['left', 'right']) {
          const side = name === 'left' ? 1 : -1, at = body.local(side * k * .24, 0, 0).addScaledVector(forward, z).setY(height.y - .02 * L), plane = flatSurface(at, forward.clone().negate());
          set(name, plane, [-20, 0, 20].map(tilt => ({ point: at, out: forward.clone().negate(), fingers: out(-side * Math.sin(tilt * degree), Math.cos(tilt * degree), 0) })), { wish: shapes(name).flat, touches: RESTING });
        }
        state.wall = z;
      } else { const first = rest('left', leg('left'), .72, 1); rest('right', leg('left'), .5, -.8, first); }
    }
    // On a limb from `hip` to `knee`, `to` the outside or the inside of its top, beside the hand
    // that already lies there. Flat, or with another grip.
    function rest(name, { hip, knee }, share, to, beside, top = v(0, 1, 0), grip = { wish: shapes(name).flat, touches: RESTING }) {
      const a = spot(hip), b = spot(knee), thigh = limbSurface(human.skeleton, { a, b, bones: parts(new RegExp('^(thigh|calf).*_' + hip.name.at(-1) + '$')), to: hip, from: .25, till: 1.05 }), up = top.clone().projectOnPlane(b.clone().sub(a).normalize()).normalize();
      const wanted = up.clone().addScaledVector(out(1, 0, 0), to).normalize();
      const tries = around(thigh, beside ? [share - .1, share, share + .1] : [share - .05, share, share + .05, ...top.y ? [] : [share + .15]], all, [0, 20, 40, 60, 80], way => way.dot(wanted) < (beside ? .5 : .8) ? null : 2 * (1 - way.dot(wanted)));
      const size = .1 * L, thumb = real(name) === 'left' ? -1 : 1;
      // The hand as a few points from the wrist to the fingertips, and the thumb.
      const line = ({ point, fingers, out }) => { const side = out.clone().cross(fingers).multiplyScalar(thumb * size); return [[-.6, 0], [-.2, 0], [.2, 0], [.6, 0], [1, 0], [1.4, 0], [.1, .5], [.5, .75]].map(([s, t]) => point.clone().addScaledVector(fingers, s * size).addScaledVector(side, t)); };
      if (beside) for (const one of tries) one.cost += 40 * Math.max(0, size - Math.min(...line(one).flatMap(p => beside.map(q => p.distanceTo(q))))) / size;
      return line(set(name, thigh, tries, grip));
    }
    return Object.assign(fits, { wall: state.wall });
  }
  const forward = v(0, 0, 1).applyQuaternion(body.facing), footTurn = foot => { const leg = rig[foot.side]; return leg.foot.b.getWorldQuaternion(new Quaternion()).normalize().multiply(leg.foot.q.clone().invert()); };
  let disposed = false;
  if (kind !== 'overhead' && kind !== 'twist') holds = measure();
  // An arm that is straight already cannot follow while the body sways.
  const strained = ({ reach, elbow }) => reach > .002 || elbow < 10;
  for (let round = 0; round < 3 && kind === 'quad' && strained(holds.right.arm); round++) { give += Math.min(9, 1 + 1.4 * holds.right.arm.reach / .17 / degree); holds = hang = null; holds = measure(); }
  if (give) { give += 1.5; hang = null; }
  // Straight arms leave no choice of where the elbow is, and a steep forearm folds the
  // wrist to its limit. A hand at a wrong angle rocks on its heel with the fingers in the
  // air. All of them get better as the trunk comes down.
  const bent = () => Math.min(...Object.values(holds).filter(hold => hold?.arm).map(({ arm, off }) => arm.elbow - 300 * arm.reach - 4 * Math.max(0, Math.abs(arm.flex) - 60) - 1000 * Math.max(0, off - .007)));
  if (kind === 'calf' && !wall) for (let round = 0; round < 3 && bent() < 14; round++) { give += Math.min(12, 3 + .35 * (20 - bent())); holds = measure(); }
  return { duration, kind, side, wall: holds?.wall, holds: holds && Object.fromEntries(['left', 'right'].filter(name => holds[name]).map(name => [real(name), holds[name]])), deepest: t0 + into, release: t0 + into + hold, dispose() { disposed = true; }, sample(seconds) {
    if (disposed || human.disposed) throw new Error('The stretch is disposed');
    const t = clamp(finite(seconds, 'seconds'), 0, duration), d = depthAt(t), state = body.pose(frameAt(t));
    const look = kind === 'hamstring' ? body.local(-.1 * k, mix(1.7, .1, d), mix(4, 1, d)) : kind === 'overhead' ? body.local(0, mix(1.7, 2.6, d), 4) : kind === 'twist' ? body.local(-4 * d * k, 1.7, 4 - 2.5 * d) : body.local(0, mix(1.7, 1.45, d), 4);
    body.finish({ target: look.toArray(), weight: 1 });
    return { ...state, time: t, depth: d };
  } };
}
