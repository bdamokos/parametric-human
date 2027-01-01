// Joint angles of one hand. Angles are anatomical and in radians: 0 is a digit
// in line with the bone before it, flexion is positive, spread is positive
// towards the thumb. A knuckle flexes first and carries the spread with it, so
// spread still moves a bent finger sideways. Everything here works in the frame of the hand joint.
import { Matrix4, Quaternion, Vector3 } from 'three';

const DEG = Math.PI / 180, { cos, sin } = Math;
export const FINGERS = ['index', 'middle', 'ring', 'pinky'];
export const DIGITS = ['thumb', ...FINGERS];

// Active range of healthy adults in degrees. docs/hands.md lists the sources.
const finger = { spread: [-20, 20], mcp: [-25, 90], pip: [0, 108], dip: [-8, 80] };
export const HAND_LIMITS = {
  thumb: { abduct: [-32, 44], flex: [-24, 40], roll: [-12, 80], mcp: [-8, 60], ip: [-15, 82] },
  index: finger, middle: { ...finger, spread: [-14, 14] }, ring: { ...finger, cup: [0, 10] },
  pinky: { ...finger, spread: [-28, 22], mcp: [-25, 94], cup: [0, 25] },
};
// Handshapes lift the thumb no further than this. A thumb that goes round an
// object or reaches over a screen goes on to its limit.
const EASY = { thumb: { abduct: 20 } };
const axes = { spread: 'z', mcp: 'x', pip: 'x', dip: 'x', cup: 'x', abduct: 'z', flex: 'x', roll: 'y', ip: 'x' };
const layout = {
  thumb: [['thumb_01', ['abduct', 'flex', 'roll']], ['thumb_02', ['mcp']], ['thumb_03', ['ip']]],
  ...Object.fromEntries(FINGERS.map(name => [name, [
    ...(name === 'ring' || name === 'pinky' ? [[name + '_metacarpal', ['cup']]] : []),
    [name + '_01', ['mcp', 'spread']], [name + '_02', ['pip']], [name + '_03', ['dip']],
  ]])),
};

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1), unitAxis = { x: X, y: Y, z: Z };
const twist = (q, axis) => q.w < 0 ? 2 * Math.atan2(-q[axis], -q.w) : 2 * Math.atan2(q[axis], q.w);
const turn = (axis, angle) => new Quaternion().setFromAxisAngle(unitAxis[axis], angle);
const cache = new WeakMap();

/** How much of the skin on a joint counts as the palm and back of a hand. The joint half-way in the wrist carries both. */
export const palmShare = (name, side) => name === 'hand_' + side ? 1 : name === 'hand_half_' + side ? .5 : 0;

// The neutral hand hangs with a cascade: each finger bends a little more
// than the one before it, and the thumb rests beside the index finger.
export function handModel(skeleton, side) {
  const s = side[0];
  if (s !== 'l' && s !== 'r') throw new RangeError('Expected left or right hand');
  let pair = cache.get(skeleton);
  if (!pair) cache.set(skeleton, pair = {});
  return pair[s] ??= build(skeleton, s);
}

function build(skeleton, s) {
  const sign = s === 'l' ? 1 : -1, at = {}, bones = {};
  skeleton.bones.forEach((bone, i) => {
    bones[bone.name] = bone;
    at[bone.name] = i;
  });
  const hand = bones['hand_' + s];
  if (!hand) throw new Error('Missing hand_' + s);
  const toHand = skeleton.boneInverses[at[hand.name]], bind = {};
  function read(name) {
    const i = at[name + '_' + s];
    if (i === undefined) return null;
    const p = new Vector3(), q = new Quaternion();
    toHand.clone().multiply(skeleton.boneInverses[i].clone().invert()).decompose(p, q, new Vector3());
    return bind[name] = { p, q: q.normalize(), bone: bones[name + '_' + s], index: i };
  }
  const hinges = [], angles = [], digits = {};
  let saddle;
  for (const digit of DIGITS) for (const [name] of layout[digit]) read(name);
  const palm = {};
  if (bind.middle_01 && bind.index_01 && bind.pinky_01) {
    palm.along = bind.middle_01.p.clone().normalize();
    palm.radial = bind.index_01.p.clone().sub(bind.pinky_01.p);
    palm.radial.addScaledVector(palm.along, -palm.radial.dot(palm.along)).normalize();
    palm.normal = palm.along.clone().cross(palm.radial).multiplyScalar(sign);
  }
  for (const digit of DIGITS) {
    const chain = layout[digit].filter(([name]) => bind[name]);
    if (!palm.normal || chain.length < 3) continue;
    digits[digit] = [];
    let parent = -1;
    for (const [name, controls] of chain) {
      const { p, q, bone, index } = bind[name], up = parent < 0 ? null : hinges[parent];
      const from = up ? up.bindQ : new Quaternion();
      const hinge = {
        name, digit, bone, index, parent, controls: [], bindP: p, bindQ: q,
        rest: from.clone().invert().multiply(q),
        offset: p.clone().sub(up ? up.bindP : new Vector3()).applyQuaternion(from.clone().invert()),
        p: new Vector3(), q: new Quaternion(), local: new Quaternion(),
        helper: bones[name + '_half_' + s], helperIndex: at[name + '_half_' + s], half: new Quaternion(),
        pad: bones[name + '_pad_' + s], padIndex: at[name + '_pad_' + s],
      };
      hinge.pre = new Quaternion();
      hinge.post = new Quaternion();
      const zero = {};
      if (name.endsWith('_01') && digit !== 'thumb') {
        // Measure from the finger lying straight in the plane of the palm.
        const x = palm.along.clone().cross(palm.normal);
        const flat = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, palm.along, palm.normal));
        const own = flat.clone().invert().multiply(q), y = Y.clone().applyQuaternion(own);
        zero.mcp = Math.atan2(y.z, y.y);
        zero.spread = Math.asin(-y.x);
        hinge.pre.copy(from).invert().multiply(flat);
        hinge.post.copy(turn('x', zero.mcp).multiply(turn('z', zero.spread)).invert().multiply(own));
        zero.spread *= sign;
      } else if (name === 'thumb_01' || name.endsWith('_metacarpal')) {
        hinge.pre.copy(hinge.rest);
      } else {
        const bent = twist(hinge.rest, 'x');
        zero[controls[0]] = bent;
        hinge.pre.copy(hinge.rest).multiply(turn('x', -bent));
      }
      for (const control of controls) {
        const axis = axes[control];
        let sense = 1;
        if (axis === 'z' && digit !== 'thumb') sense = sign;
        if (control === 'abduct') sense = Math.sign(palm.normal.dot(new Vector3(-1, 0, 0).applyQuaternion(q)));
        if (control === 'roll') sense = -Math.sign(palm.normal.dot(X.clone().applyQuaternion(q)));
        const [low, high] = HAND_LIMITS[digit][control], easy = EASY[digit]?.[control] ?? high;
        const entry = { digit, control, axis, sense, hinge: hinges.length, low: low * DEG, high: high * DEG, easy: easy * DEG, zero: zero[control] ?? 0,
          index: angles.length, line: new Vector3() };
        hinge.controls.push(entry);
        angles.push(entry);
      }
      // What moves this joint, for slopes: its own angles, and at the root and
      // knuckle of the thumb the roll that they share.
      hinge.turns = [...hinge.controls];
      if (name === 'thumb_01') {
        saddle = { controls: hinge.controls, share: {}, sense: hinge.controls[2].sense };
        hinge.turns = saddle.root = hinge.controls.map(({ index }) => ({ index, line: new Vector3() }));
      } else if (name === 'thumb_02') {
        saddle.knuckle = saddle.controls.map(({ index }) => ({ index, line: new Vector3() }));
        hinge.turns.push(...saddle.knuckle);
      }
      parent = hinges.push(hinge) - 1;
      digits[digit].push(hinge);
    }
  }
  const find = Object.fromEntries(angles.map(a => [a.digit + '.' + a.control, a]));
  const scratch = new Quaternion();
  const shareOf = (values, { controls: [abduct, flex, roll], share } = saddle) => shareRoll(values[abduct.index], values[flex.index], values[roll.index], share);

  // Positions and rotations of every joint, and the axis of every angle.
  function solve(values) {
    for (const hinge of hinges) {
      const up = hinge.parent < 0 ? null : hinges[hinge.parent];
      hinge.local.copy(hinge.pre);
      for (const c of hinge.controls) {
        c.line.copy(unitAxis[c.axis]).multiplyScalar(c.sense).applyQuaternion(hinge.local);
        if (up) c.line.applyQuaternion(up.q);
        hinge.local.multiply(scratch.setFromAxisAngle(unitAxis[c.axis], c.sense * (c.control === 'roll' ? shareOf(values).base : values[c.index])));
      }
      if (hinge.turns === saddle?.root) hinge.controls.forEach(({ control, line }, i) => {
        // `line` of the roll is its axis, and the other angles take it along.
        const { line: axis } = hinge.controls[2], turn = saddle.root[i].line.copy(axis).multiplyScalar(saddle.share[control]);
        if (control !== 'roll') turn.add(line);
      });
      else if (hinge.name === 'thumb_02') {
        const { share, sense, controls, knuckle } = saddle;
        scratch.setFromAxisAngle(Y, sense * (values[controls[2].index] - share.base));
        controls.forEach(({ control }, i) => knuckle[i].line.copy(Y).multiplyScalar(sense * ((control === 'roll' ? 1 : 0) - share[control])).applyQuaternion(hinge.local).applyQuaternion(up.q));
        hinge.local.multiply(scratch);
      }
      hinge.local.multiply(hinge.post).normalize();
      hinge.p.copy(hinge.offset);
      hinge.q.copy(hinge.local);
      if (up) {
        hinge.p.applyQuaternion(up.q).add(up.p);
        hinge.q.premultiply(up.q);
      }
    }
  }

  function apply(values) {
    solve(values);
    for (const { bone, local } of hinges) {
      bone.quaternion.copy(local);
    }
    syncHelpers(hinges);
    hand.updateWorldMatrix(false, true);
    return angles.length;
  }

  // Recover the angles from the skeleton as it stands.
  function measure() {
    const values = new Float64Array(angles.length), own = new Quaternion();
    for (const hinge of hinges) {
      own.copy(hinge.pre).invert().multiply(hinge.bone.quaternion).multiply(scratch.copy(hinge.post).invert());
      const controls = Object.fromEntries(hinge.controls.map(c => [c.control, c]));
      const y = Y.clone().applyQuaternion(own);
      if (controls.mcp && controls.spread) {
        values[controls.spread.index] = controls.spread.sense * Math.asin(Math.max(-1, Math.min(1, -y.x)));
        values[controls.mcp.index] = Math.atan2(y.z, y.y);
      } else if (controls.abduct) {
        const swing = Math.atan2(-y.x, y.y), flex = Math.atan2(y.z, Math.hypot(y.x, y.y));
        values[controls.abduct.index] = controls.abduct.sense * swing;
        values[controls.flex.index] = flex;
        own.premultiply(turn('z', swing).multiply(turn('x', flex)).invert());
        values[controls.roll.index] = controls.roll.sense * twist(own, 'y');
      } else if (hinge.name === 'thumb_02') {
        const bent = Math.atan2(y.z, y.y);
        values[hinge.controls[0].index] = bent;
        values[saddle.controls[2].index] += saddle.sense * twist(own.premultiply(turn('x', -bent)), 'y');
      } else values[hinge.controls[0].index] = twist(own, 'x');
    }
    return values;
  }

  const rest = Float64Array.from(angles, a => a.zero);
  return { side: s, sign, hand, bones, skeleton, bind, toHand, hinges, digits, angles, find, palm, rest, solve, apply, measure,
    complete: DIGITS.every(d => digits[d]) };
}

// The helper takes half of the rotation of its joint, twist included.
export function halfTurn(helper, rest, limb) {
  const s = rest.dot(limb) < 0 ? -1 : 1;
  return helper.set(rest.x + s * limb.x, rest.y + s * limb.y, rest.z + s * limb.z, rest.w + s * limb.w).normalize();
}

// The round head of the metacarpal pushes the skin up as a finger folds over
// it. The helper of the knuckle moves out by this much, in metres.
export function knuckleRise(rest, limb) {
  const angle = 2 * Math.acos(Math.min(1, Math.abs(rest.dot(limb)))), t = Math.min(1, Math.max(0, (angle - .2) / 1.1));
  return .0036 * t * t * (3 - 2 * t);
}

// Flesh on the palm side of the first link of a finger bulges by this much, in
// metres, as the middle link folds onto it.
export function fleshRise(rest, limb) {
  const angle = 2 * Math.acos(Math.min(1, Math.abs(rest.dot(limb)))), t = Math.min(1, Math.max(0, (angle - .5) / 1.25));
  return .0075 * t * t * (3 - 2 * t);
}

const outward = new Vector3();
export function followKnuckle(helper, rest, limb) {
  if (helper.name.includes('_pad_')) {
    helper.position.copy(limb.position);
    helper.position.z += fleshRise(rest, limb.quaternion);
    return;
  }
  halfTurn(helper.quaternion, rest, limb.quaternion);
  if (!/^(index|middle|ring|pinky)_01_/.test(helper.name)) return;
  helper.position.copy(limb.position).addScaledVector(outward.set(0, 0, -1).applyQuaternion(helper.quaternion), knuckleRise(rest, limb.quaternion));
}

export function syncHelpers(hinges) {
  for (const { helper, rest, bone, parent } of hinges) {
    if (helper) followKnuckle(helper, rest, bone);
    if (hinges[parent]?.pad) followKnuckle(hinges[parent].pad, rest, bone);
  }
}

// Point every phalanx along a direction in palm coordinates, given the
// hand's own `dir` to the fingers and palm `normal`. Each segment carries its
// axial roll on from the one before it. The thumb turns about its own axis,
// at its root and its knuckle, until it bends in the plane of the directions.
export function pointDigits(model, { dir, normal }, directions, strength = 1) {
  const cross = (a, b) => new Vector3().crossVectors(a, b), about = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
  const across = cross(dir, normal);
  for (const [i, name] of DIGITS.entries()) {
    const chain = model.digits[name];
    if (!chain) continue;
    let parent = new Quaternion(), rest = 0;
    const links = chain.filter(h => !h.name.endsWith('_metacarpal'));
    const wanted = links.map((_, j) => {
      const [x, y, z] = directions[3 * i + j];
      return across.clone().multiplyScalar(x).addScaledVector(normal, -y).addScaledVector(dir, z).normalize();
    });
    for (const hinge of chain) {
      const j = links.indexOf(hinge), local = hinge.rest.clone();
      const inHand = parent.clone().multiply(hinge.rest);
      if (j >= 0) {
        inHand.premultiply(turnTo(Y.clone().applyQuaternion(inHand), wanted[j], normal));
        if (name === 'thumb' && !j) {
          const axis = cross(wanted[0], wanted[1]);
          if (axis.length() < .05) axis.crossVectors(wanted[1], wanted[2]);
          if (axis.length() > .05) {
            const own = X.clone().applyQuaternion(inHand), angle = Math.atan2(cross(own, axis).dot(wanted[0]), own.dot(axis));
            const eased = Math.abs(angle) > Math.PI / 2 ? angle - Math.sign(angle) * Math.PI : angle;
            const { low, high, sense } = model.find['thumb.roll'], roll = Math.min(high, Math.max(low, sense * eased));
            const y = Y.clone().applyQuaternion(hinge.pre.clone().invert().multiply(inHand)), lift = model.find['thumb.abduct'].sense * Math.atan2(-y.x, y.y);
            const { base } = shareRoll(lift, Math.atan2(y.z, Math.hypot(y.x, y.y)), roll);
            inHand.premultiply(about(wanted[0], sense * base));
            rest = sense * (roll - base);
          }
        } else if (name === 'thumb' && j === 1) inHand.premultiply(about(wanted[1], rest));
        local.copy(parent).invert().multiply(inHand);
      }
      hinge.bone.quaternion.copy(hinge.rest).slerp(local, strength);
      parent = inHand;
    }
  }
  syncHelpers(model.hinges);
}

// The shortest turn, except that a finger curls through the palm side when it
// points nearly backwards.
function turnTo(from, to, palm) {
  if (from.dot(to) > -.98) return new Quaternion().setFromUnitVectors(from, to);
  const side = palm.clone().addScaledVector(from, -from.dot(palm)).normalize();
  return new Quaternion().setFromUnitVectors(side, to).multiply(new Quaternion().setFromUnitVectors(from, side));
}

// Angles by name in degrees, for example { index: { mcp: 40 }, thumb: { roll: 20 } }.
export function anglesOf(model, shape, base = model.rest) {
  const values = Float64Array.from(base);
  for (const [digit, controls] of Object.entries(shape)) {
    if (!DIGITS.includes(digit)) throw new RangeError('Unknown digit ' + digit);
    for (const [control, value] of Object.entries(controls)) {
      const entry = model.find[digit + '.' + control];
      if (!entry) throw new RangeError('Unknown hand angle ' + digit + '.' + control);
      if (!Number.isFinite(value)) throw new TypeError('Expected a finite angle for ' + digit + '.' + control);
      values[entry.index] = Math.min(entry.high, Math.max(entry.low, value * DEG));
    }
  }
  return values;
}

// Bone lengths as fractions of the palm. Two hands with the same numbers take
// the same angles, whatever their size.
export function handLengths(model) {
  const size = model.bind.middle_01.p.length();
  return model.hinges.map(h => h.offset.length() / size);
}

export function namedAngles(model, values) {
  const result = {};
  for (const { digit, control, index } of model.angles) (result[digit] ??= {})[control] = values[index] / DEG;
  return result;
}

// Fingers do not move alone. Their long tendons cross the wrist, so a loose
// hand curls as the wrist bends back and opens as it drops, and tendons and
// muscles of neighbours are joined, so a finger that bends takes them along.
// Angles are in radians and in the order of a hand model's `angles`.
const { max, min } = Math;
const bends = ['mcp', 'pip', 'dip'];
const add = (values, { index, low, high }, more) => {
  const now = values[index];
  // An angle that is past its limit already goes no further.
  values[index] = min(max(high, now), max(min(low, now), now + more));
};

// Flexion for each degree by which the wrist bends back, from the passive hands
// of 50 people between 60 degrees either way, where it is close to a straight
// line (Su et al. 2005, Clin Biomech, doi.org/10.1016/j.clinbiomech.2005.01.002).
const PASSIVE = { mcp: .3, pip: .425, dip: .158 }, WRIST = 60;

/** How much further each joint of a loose finger bends once the wrist is bent back by `extension`, all in degrees. */
export function looseCurl(extension) {
  const back = max(-WRIST, min(WRIST, extension));
  return { mcp: PASSIVE.mcp * back, pip: PASSIVE.pip * back, dip: PASSIVE.dip * back };
}

/** The angles of a loose hand whose wrist bends back by `extension`. */
export function looseFingers(model, values, extension) {
  if (!extension) return values;
  const out = Float64Array.from(values), curl = looseCurl(extension / DEG);
  for (const digit of FINGERS) for (const name of bends) {
    const angle = model.find[digit + '.' + name];
    if (angle) add(out, angle, curl[name] * DEG);
  }
  return out;
}

const dir = new Vector3(), palm = new Vector3(), swing = new Quaternion();
/**
 * How far the wrist bends back. `along` and `normal` point along the straight
 * hand and out of its palm, and `turn` takes the hand from there. Bending
 * towards the thumb or the little finger does not count.
 */
export function wristExtension(along, normal, turn) {
  dir.copy(along).applyQuaternion(turn);
  palm.copy(normal).applyQuaternion(turn).applyQuaternion(swing.setFromUnitVectors(dir, along));
  const cos = max(-1, min(1, dir.dot(along)));
  dir.addScaledVector(along, -cos);
  const sin = dir.length();
  return sin < 1e-9 ? 0 : -Math.acos(cos) * dir.dot(palm) / sin;
}

// How far a finger goes along with a neighbour that bends, as a share of that
// bend. The middle finger follows the index by .26 in the young and .47 at 68 to
// 84 years (van Beek et al. 2019, Exp Brain Res, doi.org/10.1007/s00221-019-05487-1),
// here between 25 and 76. Little and ring finger depend on each other the most;
// their share and that of the next finger but one are our choice.
const INDEX = [.26, .47], YEARS = [25, 76], OUTER = .45, NEXT = .1;
function dragged(a, b, age) {
  const apart = Math.abs(a - b);
  if (apart > 1) return apart === 2 ? NEXT : 0;
  if (min(a, b)) return OUTER;
  return INDEX[0] + (INDEX[1] - INDEX[0]) * max(0, min(1, (age - YEARS[0]) / (YEARS[1] - YEARS[0])));
}

/**
 * One finger, `digit`, bends from the hand `from` to the hand `to`: the other
 * fingers of `to` go along by their share of each joint. `age` is in years.
 * Fingers in `held` hold or touch something and keep their place. The thumb
 * goes its own way.
 */
export function dragNeighbours(model, from, to, digit, { age = YEARS[0], held = [] } = {}) {
  const mover = FINGERS.indexOf(digit), out = Float64Array.from(to);
  if (mover < 0) return out;
  FINGERS.forEach((name, i) => {
    const share = i === mover || held.includes(name) ? 0 : dragged(mover, i, age);
    if (share) for (const bend of bends) {
      const lead = model.find[digit + '.' + bend], angle = model.find[name + '.' + bend];
      if (lead && angle) add(out, angle, share * (to[lead.index] - from[lead.index]));
    }
  });
  return out;
}

// The saddle joint at the root of the thumb. It turns about two axes that do not
// cross: the metacarpal flexes about one in the trapezium and leaves the palm
// about one in its own base. Neither stands square to the bone, so the thumb
// turns its pad towards the fingers by itself as it bends and lifts, and away
// from them as it spreads. The joint is loose enough to turn some way further
// about the length of the bone, and the thumb knuckle does the rest.
//
// Axes as measured in 44 people: Crisco et al. 2015, J Hand Surg Am 40(2),
// doi.org/10.1016/j.jhsa.2014.10.062. Hollister et al. 1992, J Orthop Res 10(3),
// doi.org/10.1002/jor.1100100319 found the same two fixed axes.

// In the frame of a right thumb bone: x out of the palm, y along the bone and z
// out of the pad. Flexion is positive about the first axis and a lift out of the
// palm is negative about the second.
export const SADDLE = {
  flexion: new Vector3(cos(21 * DEG) * sin(63 * DEG), -sin(21 * DEG), -cos(21 * DEG) * cos(63 * DEG)),
  abduction: new Vector3(-cos(25 * DEG) * sin(4 * DEG), sin(25 * DEG), cos(25 * DEG) * cos(4 * DEG)),
};

/** The turn of a right metacarpal that bends by `flexion` and lifts by `abduction` about the two axes, in radians. */
export const saddleTurn = (flexion, abduction) => new Quaternion().setFromAxisAngle(SADDLE.flexion, flexion)
  .multiply(new Quaternion().setFromAxisAngle(SADDLE.abduction, -abduction));

// The turn about the bone that comes with where the bone points. Over the whole
// range this stays within 5 degrees of the two axes.
const LIFT = .447, BEND = .209, BOTH = -.937;
export const saddleRoll = (abduct, flex) => LIFT * abduct + BEND * flex + BOTH * abduct * flex;

// How far the loose joint turns past that, either way. From a flat hand to a
// pinch the root of the thumb then turns by 40 to 50 degrees, as the studies say
// that Kuo et al. 2014 quote, BioMed Res Int 157295, doi.org/10.1155/2014/157295.
export const PLAY = 30 * DEG;

/**
 * Splits `roll` over the root of the thumb and its knuckle. Both turn together
 * and neither stops short. `out` gets the turn of the root, `base`, and how it
 * goes along with each angle.
 */
export function shareRoll(abduct, flex, roll, out = {}) {
  const own = saddleRoll(abduct, flex), x = (roll - own) / PLAY, soft = 1 + Math.abs(x) ** 3;
  const give = soft ** (-4 / 3);
  out.base = own + PLAY * x * soft ** (-1 / 3);
  out.roll = give;
  out.abduct = (1 - give) * (LIFT + BOTH * flex);
  out.flex = (1 - give) * (BEND + BOTH * abduct);
  return out;
}
