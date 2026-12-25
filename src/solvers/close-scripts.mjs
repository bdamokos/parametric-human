// What two people of one height do in a close pose, for close-pose.mjs. Places
// are in shares of that height from the middle between them: `a` stands at -z and
// faces +z, `b` faces `a`. In the frame of a trunk they are [left, up, forward]
// from the middle of the hips. Angles in degrees, positive left and forward.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { claspHands } from './hand-holding.mjs';
import { evaluateSitToStandPose, planSitToStand } from './sit-to-stand.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';

const clamp = x => Math.min(1, Math.max(0, x));
const soft = (t, a, b) => { const u = clamp((t - a) / (b - a)); return u * u * u * (10 + u * (6 * u - 15)); };
const during = (t, a, b, c, d) => soft(t, a, b) - soft(t, c, d);
const hill = (t, a, b) => { const u = clamp((t - a) / (b - a)); return Math.sin(Math.PI * u) ** 2; };

// --- Embrace -----------------------------------------------------------------

function embrace({ duration: D, seed, heights }) {
  const key = keyOf(seed, 7), taller = heights[0] - heights[1], uneven = Math.abs(taller) > .035;
  const start = .29, met = .112, aside = .016;
  const write = i => {
    const sign = i ? 1 : -1, late = (i ? .02 : 0) + .015 * draw(key, i), T = t => t / D - late * during(t / D, 0, .1, .9, 1);
    const tall = i ? taller < 0 : taller > 0;
    // Ahead of the start, in the direction of the look.
    const at = (ahead, left) => ({ x: -sign * left, z: sign * (start - ahead) }), go = start - met;
    const feet = u => {
      const step = (from, to, back, home) => ({ ahead: go * soft(u, from, to) * 1 - go * soft(u, back, home), lift: .022 * (hill(u, from, to) + hill(u, back, home)) });
      const right = step(.09, .22, .83, .95), left = step(.2, .32, .74, .86);
      const near = during(u, .09, .32, .74, .95);
      return { right: { ...at(right.ahead + .035 * near, -.055 - aside * near), lift: right.lift, turn: -6 }, left: { ...at(left.ahead - .045 * near, .055 - aside * near), lift: left.lift, turn: 6 } };
    };
    // Same height: the right arm over, the left one under. Else the taller
    // one has both over the shoulders and the shorter one both round the ribs.
    const over = side => uneven ? tall : side === 'right';
    const arm = side => {
      const s = side === 'left' ? 1 : -1, up = over(side), low = uneven ? side === 'left' ? -.1 : .08 : 0;
      // The partner's left is on my right.
      const on = up ? { bone: 'spine_03', from: [0, .6, 0], out: [0, 0, -1], fingers: [s * .75, -.65, 0], over: uneven ? .02 : .04,
        // Two arms over one back: one hand above the other, each on its own half.
        spots: (uneven ? [[-.4, .5], [-.2, .5]] : [[-.1, .5], [.2, .5], [.2, .66]]).map(([x, y]) => [s * x, y + low, 0]) }
        : { bone: uneven ? 'spine_02' : 'spine_03', from: [-s * .5, (uneven ? .36 : .42) - low, 0], out: [0, 0, -1], fingers: [s * 1, uneven ? -.1 : -.22, 0], slide: 1.22 };
      const beside = up ? [-s * .13, .37, .02] : [-s * .17, .17, .03], behind = up ? [-s * .07, .34, -.09] : [-s * .12, .16, -.08], end = up ? [-s * .07, .27, -.085] : [-s * .1, .14, -.08];
      const pole = up ? [s * .9, uneven ? -.7 : -.45, 0] : [s, uneven ? -.9 : -.5, 0];
      const open = { own: [s * .17, .24, .21], pole: [s * .8, -.8, -.2] }, rest = { own: [s * .14, -.02, .04], pole: [s * .4, -.2, -1] };
      const lag = side === 'right' ? 0 : .01;
      return { on, raise: t => during(T(t), .07 + lag, .2 + lag, .8, .99), lie: t => during(T(t), .32 + lag, .425 + lag, .68, .77 + lag),
        pat: side === (over('right') ? 'right' : 'left') ? t => { const u = T(t); return .022 * (hill(u, .5, .55) + hill(u, .55, .6) + .7 * hill(u, .6, .65)); } : undefined,
        keys: [{ t: 0, ...rest }, { t: .07 * D, ...rest }, { t: .23 * D, ...open }, { t: .34 * D, on: beside, pole }, { t: .39 * D, on: behind, pole }, { t: .43 * D, on: end, pole, rest: true }, { t: .68 * D, on: end, pole, rest: true }, { t: .735 * D, on: behind, pole }, { t: .8 * D, on: beside, pole }, { t: .89 * D, ...open }, { t: .99 * D, ...rest }, { t: D, ...rest }] };
    };
    return { arms: { left: arm('left'), right: arm('right') }, body: t => {
      const u = T(t), close = during(u, .2, .42, .7, .9), ahead = go * during(u, .06, .36, .74, .95), squeeze = hill(u, .43, .56), breath = Math.sin(2 * Math.PI * t / 4.2);
      const lean = 1.5 + (8.5 + (uneven && tall ? 3 : 0)) * close + 1.2 * squeeze + .3 * breath;
      return { ...at(ahead, -aside * close), yaw: i ? 180 : 0, lean, side: -3 * close, drop: .004 + .004 * close, feet: feet(u),
        head: { pitch: 2 * close - 3 * during(u, 0, .1, .3, .4), yaw: -7 * close, tilt: -7 * close }, morphs: { smile: .25 + .35 * during(u, .03, .2, .85, 1) } };
    } };
  };
  return { a: write(0), b: write(1), room: .13, touching: true, contact: .47 * D, contactAt: t => t > .45 * D && t < .69 * D };
}

// --- Up from a chair ---------------------------------------------------------

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const shoulderOf = ({ human, shoulder }, side) => shoulder[side].clone().applyMatrix4(human.bones.spine_03.matrixWorld);
const ground = p => p.setY(0).normalize();

// `b` sits and rises by sit-to-stand.mjs. `a` stands before the chair, one foot
// ahead, knees and hips bent and the back straight, and holds the forearms from
// below while the hands of `b` lie on the forearms of `a`. The one who helps
// goes back with the hips as `b` comes up: weight, not arms, does the work.
function assistedRise({ duration: D, seed, H, seatHeight }) {
  const from = .3 * D, to = .82 * D, key = keyOf(seed, 9), late = .01 * draw(key, 0), up = t => soft(t, from + .3 * (to - from), from + .85 * (to - from));
  const toes = .1, hold = [.17 * D, .31 * D];
  const script = { order: [1, 0], contact: .45 * D, contactAt: t => t > hold[1] };
  // From below and a little from outside, a third of the way from elbow to wrist.
  const under = side => ({ arm: side === 'left' ? 'right' : 'left', world(plan) {
    const { human } = plan.people[1], s = side === 'left' ? 'r' : 'l', elbow = v().setFromMatrixPosition(human.bones['lowerarm_' + s].matrixWorld), wrist = v().setFromMatrixPosition(human.bones['hand_' + s].matrixWorld), axis = elbow.clone().sub(wrist).normalize();
    const middle = v().setFromMatrixPosition(human.bones.spine_03.matrixWorld), aside = elbow.clone().sub(middle).setY(0);
    aside.addScaledVector(axis, -aside.dot(axis)).normalize();
    const out = v(0, -1, 0).addScaledVector(aside, .45);
    out.addScaledVector(axis, -out.dot(axis)).normalize();
    return { bone: 'lowerarm_' + s, from: elbow.clone().lerp(wrist, .36), out, fingers: axis.clone().addScaledVector(aside, -.55), skip: [/^(hand|thumb|index|middle|ring|pinky)_/, /^(neck|head|jaw|eye|tongue)/], press: .004, wide: .15, shape: 'round' };
  } });
  const arm = i => side => {
    const s = side === 'left' ? 1 : -1, rest = { own: [s * .14, -.02, .04], pole: [s * .3, -.5, -1] }, ready = { own: [s * .11, .12, .2], pole: [s * .5, -1, -.4] };
    return { raise: t => soft(t, .06 * D + late * i * D, .2 * D), lie: t => soft(t, ...hold),
      keys: [{ t: 0, ...rest }, { t: .06 * D, ...rest }, { t: .2 * D, ...ready }, { t: D, ...ready, rest: true }],
      // The hands of `b` go over the forearms of `a`, along the line between the
      // shoulders, and tip until they rest there.
      drape: true, held(plan, who, side, t) {
        const across = side === 'left' ? 'right' : 'left', me = plan.people[who], you = plan.people[1 - who], mine = shoulderOf(me, side), yours = shoulderOf(you, across), line = ground(yours.clone().sub(mine));
        const low = Math.min(mine.y, yours.y), high = Math.max(mine.y, yours.y), centre = mine.clone().add(yours).multiplyScalar(.5).setY(.65 * low + .35 * high - (.125 + .02 * up(t)) * plan.height);
        const over = who ? 1 : -1, position = centre.clone().addScaledVector(line, (.045 - .03 * up(t)) * plan.height).add(v(0, over * plan.stack, 0));
        const palm = v(0, -over, 0), aside = v().crossVectors(line, v(0, 1, 0)).multiplyScalar(side === 'left' ? -1 : 1);
        const hinge = v().crossVectors(line, palm), tip = (plan.tips?.[side] ?? 0) * (1 - .5 * up(t));
        return { position, turn: plan.turn(me, side, line.clone().applyAxisAngle(hinge, tip), palm.clone().applyAxisAngle(hinge, tip)), pole: mine.clone().addScaledVector(line, -.05).addScaledVector(aside, .16).setY(centre.y - .15) };
      }, ...i ? {} : { held: undefined, drape: false, on: under(side) } };
  };
  script.a = { arms: { left: arm(0)('left'), right: arm(0)('right') }, body: t => {
    const ready = soft(t, .02 * D, .2 * D), rise = up(t), back = soft(t, from, from + .75 * (to - from)), breath = Math.sin(2 * Math.PI * t / 4);
    return { x: 0, z: -.29 + .02 * ready - .05 * back + .03 * soft(t, .7 * D, .9 * D), yaw: 0, hinge: .85, lean: 2 + 20 * ready - 15 * rise + .3 * breath, drop: .004 + .07 * ready * (1 - .85 * rise),
      feet: { left: { x: .06, z: -.17, turn: 4 }, right: { x: -.065, z: -.37, turn: -14 } }, head: { pitch: 12 * ready * (1 - rise), yaw: 0 }, morphs: { smile: .2 + .3 * rise } };
  } };
  const chair = {};
  script.b = { arms: { left: arm(1)('left'), right: arm(1)('right') }, body: t => {
    const rise = up(t), lean = 6 + 34 * soft(t, from, from + .35 * (to - from)) * (1 - rise);
    return { x: 0, z: toes + .19 * (1 - rise), yaw: 180, lean, drop: .004 + .25 * (1 - rise), feet: { left: { x: -.06, z: toes }, right: { x: .06, z: toes } }, morphs: { smile: .15 + .4 * rise },
      instead(person, now, t) {
        const { human } = person;
        human.setPose({ surfaceY: 0, root: { x: chair.x, z: chair.z, yaw: chair.yaw }, morphs: { smile: .15 + .4 * up(t) } });
        evaluateSitToStandPose(human.skeleton, chair.plan, Math.min(1, Math.max(0, (t - from) / (to - from))) * (to - from));
        human.root.updateMatrixWorld(true);
      } };
  } };
  script.prepare = (plan, turn) => {
    const { at, people } = plan, yaw = (at.yaw + 180) * Math.PI / 180, spot = v(0, 0, toes * H).applyAxisAngle(v(0, 1, 0), at.yaw * Math.PI / 180);
    Object.assign(chair, { x: at.x + spot.x, z: at.z + spot.z, yaw });
    // That solver counts its yaw the other way round.
    chair.plan = planSitToStand({ skeleton: people[1].human.skeleton, position: { x: chair.x, z: chair.z }, yaw: -yaw, duration: to - from, seatHeight });
    plan.seat = { position: chair.plan.seat.toArray(), yaw: at.yaw + 180 };
    plan.turn = turn;
    // The wrist lies over the forearm by the thickness of both.
    plan.stack = .046 * H;
  };
  return script;
}

// --- Dance hold --------------------------------------------------------------

// `a` leads. The box of a slow waltz: ahead, aside, close, back, aside, close.
function danceHold({ duration: D, H, seed }) {
  const unit = D / 9, first = 2.6 * unit, beat = .62 * unit, side = .09, ahead = .1, late = .02 * draw(keyOf(seed, 11), 0);
  const moved = (t, list) => { let x = 0, z = 0, lift = 0; for (const [n, dx, dz] of list) { const a = first + n * beat, u = soft(t, a, a + .85 * beat); x += dx * u; z += dz * u; lift += .009 * hill(t, a, a + .85 * beat); } return { x, z, lift }; };
  const near = [[0, 0, ahead], [2, -side, 0], [4, side, -ahead]], far = [[1, -side, ahead], [3, 0, -ahead], [5, side, 0]];
  const script = { contact: 2.35 * unit, near: .01, contactAt: t => t > 2.2 * unit && t < D - 2 * unit };
  const raise = lag => t => during(t, (.2 + lag) * unit, (1.75 + lag) * unit, D - 1.7 * unit, D - .1 * unit), lie = lag => t => during(t, (1.1 + lag) * unit, (2.1 + lag) * unit, D - 2 * unit, D - 1 * unit);
  const rest = s => ({ own: [s * .14, -.02, .04], pole: [s * .4, -.2, -1] });
  const keys = (s, open, end, pole) => [{ t: 0, ...rest(s) }, { t: .2 * unit, ...rest(s) }, { t: 1.3 * unit, ...open, pole }, { t: 2 * unit, ...end, pole, rest: true }, { t: D - 1.9 * unit, ...end, pole, rest: true }, { t: D - 1.2 * unit, ...open, pole }, { t: D - .1 * unit, ...rest(s) }, { t: D, ...rest(s) }];
  let clasp, way = [.45, .1, 0];
  // The joined hands: beside the two, at the level of the eyes of the shorter one.
  const joined = (plan, who, _, t) => {
    const chests = plan.people.map(({ human }) => v().setFromMatrixPosition(human.bones.spine_03.matrixWorld)), middle = chests[0].clone().add(chests[1]).multiplyScalar(.5), line = ground(chests[1].clone().sub(chests[0])), left = v(line.z, 0, -line.x);
    const centre = middle.addScaledVector(left, .31 * H).setY(plan.eye + .006 * Math.sin(2 * Math.PI * t / (3 * beat)));
    const [aside, ahead, spin] = way, dir = left.clone().multiplyScalar(aside).add(v(0, .85, 0)).addScaledVector(line, ahead).normalize();
    const palm = line.clone().addScaledVector(dir, -dir.dot(line)).normalize().applyAxisAngle(dir, spin), lead = plan.turn(plan.people[0], 'left', dir, palm);
    const own = new Matrix4().compose(centre.addScaledVector(line, -.02).add(v(0, -.05, 0)), lead, v(1, 1, 1)), shoulder = shoulderOf(plan.people[who], who ? 'right' : 'left');
    if (who) own.multiply(clasp.place);
    const position = v().setFromMatrixPosition(own), turn = new Quaternion().setFromRotationMatrix(own);
    return { position, turn, pole: position.clone().add(shoulder).multiplyScalar(.5).add(v(0, -.3, 0)).addScaledVector(line, who ? .1 : -.1) };
  };
  script.a = { arms: {
    left: { raise: raise(0), lie: lie(0), held: joined, keys: keys(1, { own: [.22, .3, .1] }, { own: [.27, .36, .1] }, [.4, -1, 0]) },
    right: { raise: raise(.05), lie: lie(.05), on: { bone: 'spine_03', from: [.6, .66, 0], out: [.25, 0, -1], fingers: [-1, .12, 0] },
      keys: keys(-1, { own: [-.17, .23, .2] }, { on: [.12, .22, -.07] }, [-1, -.35, 0]) } },
  body: body(0) };
  script.b = { arms: {
    right: { raise: raise(.05), lie: lie(0), held: joined, keys: keys(-1, { own: [-.22, .3, .1] }, { own: [-.27, .36, .1] }, [-.4, -1, 0]) },
    left: { raise: raise(.1), lie: lie(.15), keys: keys(1, { own: [.17, .3, .17] }, { on: [-.14, .26, .02] }, [1, -.7, -.1]),
      on: { arm: 'right', world(plan) {
        const { human } = plan.people[0], a = v().setFromMatrixPosition(human.bones.upperarm_r.matrixWorld), b = v().setFromMatrixPosition(human.bones.lowerarm_r.matrixWorld), axis = b.clone().sub(a).normalize();
        const chest = plan.people.map(({ human }) => v().setFromMatrixPosition(human.bones.spine_03.matrixWorld)), line = ground(chest[1].sub(chest[0])), out = v(0, 1, 0).multiplyScalar(.75).addScaledVector(v(-line.z, 0, line.x), .6);
        out.addScaledVector(axis, -out.dot(axis)).normalize();
        return { bone: 'upperarm_r', from: a.lerp(b, .42), out, fingers: axis.clone().multiplyScalar(-.75).addScaledVector(line, -.65), skip: [/^(lowerarm|hand|thumb|index|middle|ring|pinky)_/, /^(neck|head|jaw|eye|tongue)/], wide: .16 };
      } } } },
  body: body(1) };
  function body(i) {
    const sign = i ? 1 : -1;
    return t => {
      const [mine, others] = i ? [far, near] : [near, far], left = moved(t - late * i, mine), right = moved(t - late * i, others), dancing = during(t, 1.7 * unit, 2.7 * unit, D - 2.6 * unit, D - 1.7 * unit), start = during(t, 0, unit, D - unit, D);
      // The weight goes over to the foot that stays.
      const share = right.lift + left.lift ? .5 + 14 * (right.lift - left.lift) : .5, beatWave = Math.sin(2 * Math.PI * (t - first) / (3 * beat)) * dancing, across = -sign * .032;
      const apart = .13, place = (f, s) => ({ x: across - sign * s * .045 + f.x, z: sign * apart + f.z, lift: f.lift, turn: s * 4 });
      const x = (left.x + right.x) / 2 - sign * .05 * (share - .5), z = (left.z + right.z) / 2;
      return { x: across + x, z: sign * apart + z, yaw: i ? 180 : 0, lean: i ? -1.5 : 1, side: 2.2 * sign * beatWave, drop: .006 + .003 * dancing, feet: { left: place(left, 1), right: place(right, -1) },
        head: { yaw: 20 * start, pitch: -3 * start }, morphs: { smile: .3 + .2 * dancing } };
    };
  }
  script.prepare = (plan, turn) => {
    plan.turn = turn;
    plan.eye = Math.min(...plan.people.map(p => p.height)) * .885;
    plan.people.forEach(({ human }) => human.root.updateMatrixWorld(true));
  };
  // Turn the joined hands until both wrists can follow them.
  script.settle = (plan, strain) => {
    let best;
    for (const cross of [50, 80, 110, 140]) {
      const held = claspHands(plan.people[0].human, 'left', plan.people[1].human, 'right', { cross: cross * Math.PI / 180 });
      clasp = held;
      for (const aside of [-.2, .2, .6, 1.1]) for (const ahead of [-.6, 0, .6]) for (const spin of [-1.6, -1.2, -.8, -.4, 0, .4, .8]) {
        way = [aside, ahead, spin];
        const cost = strain(0, 'left') + strain(1, 'right') + .05 * (Math.abs(aside - .3) + Math.abs(ahead) + .3 * Math.abs(spin)) - .01 * held.grip;
        if (!best || cost < best.cost) best = { cost, way, held };
      }
    }
    ({ way, held: clasp } = best);
    script.a.arms.left.values = clasp.angles[0];
    script.b.arms.right.values = clasp.angles[1];
  };
  return script;
}

export const closeScripts = {
  embrace: { write: embrace, duration: 7.5, least: 5, most: 20 },
  dance_hold: { write: danceHold, duration: 9, least: 7, most: 20 },
  assisted_rise: { write: assistedRise, duration: 5, least: 3.5, most: 15 },
};
