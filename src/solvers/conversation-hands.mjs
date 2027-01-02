// The places in which the hands of one figure rest, for the rests that
// conversation-rest.mjs plans.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { FINGERS, anglesOf, handModel, namedAngles } from '../shared/hand-model.mjs';
import { holdLap } from '../shared/lap-hands.mjs';
import { rigFor } from '../shared/limb-rig.mjs';
import { clothedBody, patchGap } from '../shared/seat-contact.mjs';
import { conversationEase, lastAt } from './conversation-timing.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';

const Y = new Vector3(0, 1, 0), DEG = Math.PI / 180, sides = [['l', 'left'], ['r', 'right']];
const vector = values => new Vector3().fromArray(values);
const place = bone => bone.getWorldPosition(new Vector3());

// Metres by which the wrist of a hand on the thigh goes down.
const HEEL = .012;
// Along the thigh from the hip, metres towards the other leg, and degrees by
// which the fingers turn inwards.
const THIGHS = [{ along: .6, inward: .006, turn: 13 }, { along: .49, inward: .014, turn: 24 }];

// Fingers laid on the other hand bend further from the index to the little one,
// as the back of the hand below falls away: knuckle, middle and end joint.
const LAID = { index: [23, 23, 8], middle: [28, 27, 10], ring: [28, 34, 12], pinky: [32, 38, 15] };
const curled = (more, thumb) => Object.fromEntries(Object.entries(HANDSHAPES.relaxed.angles).map(([digit, joints]) => {
  if (digit === 'thumb') return [digit, { ...joints, ...thumb }];
  const [mcp, pip, dip] = LAID[digit].map((angle, i) => angle + more[i]);
  return [digit, { ...joints, mcp, pip, dip, spread: 0 }];
}));
const LOWER = curled([4, 27, 14], {}), UPPER = curled([8, 16, 8], { abduct: 6, flex: 8 });
// Before they close over the hand below.
const STRAIGHT = curled([-16, -14, -4], { abduct: 6, flex: 8 });

// Bend the fingers of a hand on the lap to other angles, each as far as what lies
// under it lets it. A finger that would sink in even so comes up from the knuckle.
// `air` is what stays between them, in metres. Returns by how many degrees the
// four of them came up on average.
function bend(skeleton, side, change, surface, air = -.0015) {
  const model = handModel(skeleton, side), from = namedAngles(model, model.measure()), shares = {}, lifts = {};
  const goal = Object.fromEntries(Object.entries(from).map(([digit, joints]) => {
    shares[digit] = 1;
    lifts[digit] = 0;
    return [digit, { ...joints, ...change(digit, joints) }];
  }));
  for (let k = 0, deep = true; deep && k < 7; k++) {
    model.apply(anglesOf(model, Object.fromEntries(Object.entries(from).map(([digit, joints]) => [digit,
      Object.fromEntries(Object.entries(joints).map(([key, angle]) => [key, angle + shares[digit] * (goal[digit][key] - angle) - (key === 'mcp' ? lifts[digit] : 0)]))]))));
    deep = false;
    for (const digit in shares) {
      const gap = ['_02_', '_03_'].reduce((least, joint) => patchGap(skeleton, digit + joint + side[0], surface, least), Infinity);
      if (gap >= air) continue;
      if (shares[digit]) shares[digit] = Math.max(0, shares[digit] - .34);
      else lifts[digit] += Math.min(12, (air - gap) / .07 / DEG);
      deep = true;
    }
  }
  return FINGERS.reduce((sum, digit) => sum + lifts[digit], 0) / 4;
}
// Fingers that lie on cloth are closer together than it leaves them, and bend
// more at the middle joint. The thumb goes a share of the way to where it hangs.
const eased = (mcp, pip, dip, apart, thumb) => (digit, joints) => digit === 'thumb'
  ? Object.fromEntries(Object.entries(HANDSHAPES.relaxed.angles.thumb).map(([key, angle]) => [key, joints[key] + thumb * (angle - joints[key])]))
  : { mcp: Math.max(-14, joints.mcp + mcp), pip: Math.min(42, joints.pip + pip), dip: Math.min(24, joints.dip + dip), spread: joints.spread * apart };
const PALM = ['', 'index_01_', 'middle_01_', 'ring_01_', 'pinky_01_'];

/** Lay the hands of a seated figure in each of its rests and note where they lie. */
export function measureLap(figure) {
  const pose = figure.state?.pose, { bones, skeleton } = figure;
  const posed = pose?.handRest || Object.keys(pose?.joints ?? {}).some(name => /^(shoulder|elbow|wrist)_/.test(name));
  if (!pose?.seat || posed) return null;
  // Lengths are for a leg of 82 cm. A hold counts in the space of the thigh.
  const rig = rigFor(skeleton), size = rig.legLength / .82, own = size / rig.scale;
  const hip = side => place(bones['thigh_' + side[0]]), knee = side => place(bones['calf_' + side[0]]);
  const apart = hip('left').lerp(knee('left'), .47).distanceTo(hip('right').lerp(knee('right'), .47));
  const lay = rest => {
    const held = holdLap(skeleton, rest);
    return sides.every(([, side]) => held[side].held) ? held : null;
  };
  const ground = (side, on) => clothedBody(skeleton).thigh(place(bones['hand_' + side[0]]),
    Y.clone().projectOnPlane(knee(on ?? side).sub(hip(on ?? side)).normalize()).normalize(), rig.legLength, on);
  const frame = (side, numbers) => {
    const turn = new Quaternion().fromArray(numbers, 3), along = new Vector3(0, -1, 0).applyQuaternion(turn);
    return { turn, along, palm: rig[side].hand.normal.clone().applyQuaternion(turn), wrist: vector(numbers) };
  };
  const keepFingers = (side, numbers) => {
    numbers.length = 8;
    const { hand } = handModel(skeleton, side);
    hand.traverse(b => { if (b.isBone && b !== hand) numbers.push(...b.quaternion.toArray()); });
  };

  const alone = THIGHS.map(rest => {
    const held = lay({ left: rest, right: rest });
    if (held) for (const [, side] of sides) {
      // Rest the heel of the hand as well, about the knuckles.
      const numbers = held[side].held, { turn, along, palm, wrist } = frame(side, numbers);
      wrist.addScaledVector(palm, HEEL * own).toArray(numbers);
      new Quaternion().setFromUnitVectors(along, along.clone().multiplyScalar(.09).addScaledVector(palm, -HEEL).normalize()).multiply(turn).toArray(numbers, 3);
      bend(skeleton, side, eased(-6, 12, 6, .6, .3), ground(side));
      keepFingers(side, numbers);
    }
    return held;
  });
  // One hand on a thigh, with the palm of the other one over its knuckles.
  const [l, r] = sides.map(([, over]) => {
    const under = over === 'left' ? 'right' : 'left', held = lay({ [under]: { along: .5, inward: .375 * apart, turn: 62 }, [over]: { along: .45, turn: 62, on: under } });
    if (!held) return null;
    // The legs move a little on their own, so the fingers stay off the other one.
    // Where that one is higher, the hand tips up with them.
    const settle = () => bend(skeleton, under, eased(-4, 18, 10, .35, .8), ground(under), .002), tip = Math.min(16, settle()) * DEG;
    if (tip > .03) {
      const { turn, along, palm } = frame(under, held[under].held);
      new Quaternion().setFromUnitVectors(along, along.clone().multiplyScalar(Math.cos(tip)).addScaledVector(palm, -Math.sin(tip))).multiply(turn).toArray(held[under].held, 3);
      holdLap(skeleton, held);
      settle();
    }
    keepFingers(under, held[under].held);
    const lower = frame(under, held[under].held), upper = frame(over, held[over].held), model = handModel(skeleton, over);
    const wrist = lower.wrist.addScaledVector(lower.along.sub(upper.along).normalize(), .16 * own).addScaledVector(lower.palm, -.05 * own);
    // The second time it lies there.
    let surface;
    for (let k = 0; k < 3; k++) {
      wrist.toArray(held[over].held);
      holdLap(skeleton, held);
      model.apply(anglesOf(model, STRAIGHT));
      surface = ground(over, under);
      const gap = PALM.reduce((least, key) => patchGap(skeleton, key + over[0], surface, least), Infinity);
      if (k < 2 && Number.isFinite(gap)) wrist.addScaledVector(lower.palm, gap / rig.scale);
    }
    bend(skeleton, over, digit => UPPER[digit], surface);
    keepFingers(over, held[over].held);
    return held;
  });
  figure.setPose(pose);
  return alone.every(Boolean) ? { apart: alone, l, r } : null;
}

// One hand in the other, below the belt, with the arms nearly long.
function clasp({ left, forward, scale, fold: { hip, belly } }, over, t, seed) {
  const sign = over === 'r' ? 1 : -1, across = vector(left).multiplyScalar(sign), front = vector(forward);
  const at = (aside, up, ahead) => across.clone().multiplyScalar(aside).addScaledVector(Y, up).addScaledVector(front, ahead);
  const stir = (k, slowest, fastest) => sampleMotorNoise(t, { seed, channel: k, slowest, fastest }).value;
  const palm = at(-.1, -.1, -1).normalize(), frame = new Matrix4().fromArray(belly);
  const under = vector(hip).add(at(.062, .02, .2).multiplyScalar(scale));
  // They shift together, and a little on each other.
  under.add(at(.007 * stir(320, .1, .7), .007 * stir(321, .1, .7), .004 * stir(322, .1, .7)));
  const upper = under.clone().add(at(-.14, 0, 0).addScaledVector(palm, -.034).multiplyScalar(scale)).add(at(.0015 * stir(330, .2, 1.2), .0015 * stir(331, .2, 1.2), 0));
  const target = (position, fingers, angles) => ({ frame: 'spine_02', position: position.applyMatrix4(frame).toArray(), palmNormal: palm.clone().transformDirection(frame).toArray(),
    fingerDir: fingers.normalize().transformDirection(frame).toArray(), grasp: { type: 'angles', angles }, contact: 1 });
  return { ['hand_' + (over === 'r' ? 'l' : 'r')]: target(under, at(-.8, -.7, .1), LOWER), ['hand_' + over]: target(upper, at(.8, -.7, .1), UPPER) };
}

/** How an arm hangs beside somebody who talks: a little bent, and not twice in the same way. */
export function looseArm(side, person, t) {
  const i = lastAt(person.rests, t, 'at'), now = person.rests[i], before = person.rests[i - 1] ?? person.rest;
  const place = now ? before[side] + (now[side] - before[side]) * conversationEase((t - now.at) / .9) : person.rest[side];
  return { ['elbow_' + side]: { flex: 4 + 5 * place }, ['wrist_' + side]: { twist: -4 - 6 * place } };
}

/** What the arms do in a rest, as a frame for a mixer. */
export function restFrame(rig, rest, t, seed) {
  if (rig.lap) {
    const lap = rest.over && rig.lap[rest.over];
    return { handRest: lap || Object.fromEntries(sides.map(([s, side]) => [side, rig.lap.apart[rest[s]][side]])) };
  }
  return rest.over ? { hands: clasp(rig, rest.over, t, seed) } : {};
}
