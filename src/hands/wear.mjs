// Hands that have aged and worked: the bony nodes of worn finger joints, and
// calluses. The nodes change the skin of this one figure where it rests, so
// they bend with their joints, and rings and gloves lie over them.
import { Matrix4, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { finite } from '../math.mjs';
import { definePlugin } from '../plugins.mjs';
import { createRandom, mixSeed } from '../population/math.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { DIGITS, handModel } from '../shared/hand-model.mjs';
import { skinSurface } from '../skin/layers.mjs';
import { frameAt } from '../skin/places.mjs';
import { handJoints, handUnit } from './landmarks.mjs';
import { moveSkin } from './move-skin.mjs';
import { closeFolds } from './nail-sore.mjs';

const { abs, atan2, cos, exp, floor, max, min, PI } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The joints of each digit that can wear out, as the number of the bone behind
// them, and how readily each does so next to the others. The last joints go
// first, then the base of the thumb, then the middle joints.
const JOINTS = {
  thumb: { base: [0, .85], ip: [2, .7] },
  index: { pip: [1, .62], dip: [2, 1] }, middle: { pip: [1, .7], dip: [2, .95] },
  ring: { pip: [1, .5], dip: [2, .62] }, pinky: { pip: [1, .42], dip: [2, .8] },
};
// Degrees that an end joint gives way sideways at most.
const LEAN = 13;
const SIDES = ['l', 'r'];

const share = (value, name) => {
  if (finite(value, name) < 0 || value > 1) throw new RangeError(`Expected ${name} from 0 to 1`);
  return value;
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// How far each joint has worn, as { index_l: { pip, dip } }. One number gives
// every joint its own share of it. Joints that are named get what they are told.
function readJoints(given, seed) {
  const each = Object.fromEntries(SIDES.flatMap(side => DIGITS.map(digit => [digit + '_' + side, Object.fromEntries(Object.keys(JOINTS[digit]).map(joint => [joint, 0]))])));
  if (!object(given)) {
    const all = share(given, 'arthritis');
    if (all) SIDES.forEach((side, s) => DIGITS.forEach((digit, d) => Object.entries(JOINTS[digit]).forEach(([joint, [bone, often]]) => {
      const random = createRandom(mixSeed(seed, 100 * s + 10 * d + bone));
      each[digit + '_' + side][joint] = min(1, all * often * (.5 + .7 * random()));
    })));
    return each;
  }
  for (const [name, value] of Object.entries(given)) {
    const digit = name.split('_')[0], names = DIGITS.includes(name) ? SIDES.map(side => name + '_' + side) : [name];
    if (!each[names[0]]) throw new RangeError(`Unknown digit ${name} in arthritis. Expected ${DIGITS.join(', ')}, or one of a side such as index_l`);
    const joints = object(value) ? value : Object.fromEntries(Object.keys(JOINTS[digit]).map(joint => [joint, value]));
    for (const [joint, much] of Object.entries(joints)) {
      if (!Object.hasOwn(JOINTS[digit], joint)) throw new RangeError(`Unknown joint ${joint} in arthritis.${name}. Expected ${Object.keys(JOINTS[digit]).join(' or ')}`);
      share(much, `arthritis.${name}.${joint}`);
      // A digit of one side goes before the same digit of both.
      for (const one of names) if (one === name || !given[one]) each[one][joint] = much;
    }
  }
  return each;
}

const PARTS = ['palm', 'fingers', 'pen'];
function readCalluses(given) {
  if (!object(given)) return Object.fromEntries(PARTS.map(part => [part, share(given, 'calluses')]));
  for (const [part, value] of Object.entries(given)) {
    if (!PARTS.includes(part)) throw new RangeError(`Unknown part ${part} in calluses. Expected ${PARTS.join(', ')}`);
    share(value, 'calluses.' + part);
  }
  return Object.fromEntries(PARTS.map(part => [part, given[part] ?? 0]));
}

const mark = (id, at, side, size, strength, seed, more) => ({ id, at, side: side === 'l' ? 'left' : 'right', size, strength: min(1, strength), seed, ...more });
const placeOf = digit => digit === 'thumb' ? digit : digit + '_finger';

// Where a handle or a bar presses: hardest below the middle and the ring finger.
const GRIP = { index: .66, middle: 1, ring: .9, pinky: .55 };
function callusMarks({ palm, fingers, pen }, writes, seed) {
  const marks = [];
  SIDES.forEach((side, s) => {
    const random = createRandom(mixSeed(seed, 900 + s)), off = far => [far * (2 * random() - 1), far * (2 * random() - 1)];
    // The hand that works more has more of them.
    const busy = side === writes ? 1 : .85;
    for (const [digit, press] of Object.entries(GRIP)) {
      const here = busy * press * (.85 + .25 * random()), size = 6.5 + 6 * press + 2.5 * random() + 1 * palm, shift = off(1.4), turn = 34 * (random() - .5), own = floor(1e6 * random());
      if (palm) marks.push(mark('callus', 'below_' + placeOf(digit), side, size, palm * here, own, { shift, turn }));
      if (fingers) for (const [k, inside] of ['_inside', '_middle_inside'].entries()) {
        marks.push(mark('callus', placeOf(digit) + inside, side, (k ? 6.5 : 8) + 2.5 * random(), fingers * here * (k ? .25 : .4), own + 1 + k, { shift: off(1), turn: 40 * (random() - .5) }));
      }
    }
    if (fingers) marks.push(mark('callus', 'thumb_inside', side, 9, .35 * fingers * busy, 7 + s, { shift: off(1) }));
    if (pen && side === writes) marks.push(mark('callus', 'middle_finger_pen_rest', side, 8.5, pen, floor(1e6 * random()), { turn: 90 }));
  });
  return marks;
}

function jointMarks(worn, seed) {
  const names = { dip: '_end_joint', ip: '_end_joint', pip: '_middle_joint', base: '_base' }, sizes = { dip: 15, ip: 18, pip: 19, base: 24 };
  return Object.entries(worn).flatMap(([name, joints], i) => {
    const [digit, side] = name.split('_');
    return Object.entries(joints).filter(([, much]) => much > .02).map(([joint, much], k) => mark('swollen_joint', (joint === 'base' ? digit : placeOf(digit)) + names[joint], side, sizes[joint], (joint === 'base' ? .4 : .8) * much, mixSeed(seed, 300 + 2 * i + k) >>> 0));
  });
}

// What the bone adds round one joint. Places are in millimetres of a hand of
// middle size: `y` along the finger from the joint, `turn` round it from the
// middle of the back, positive towards the thumb, and `r` from its axis.
function nodes(digit, joint, much, random) {
  const some = () => .72 + .5 * random(), knob = (at, y, tall, wide, long) => (turn, r, s) => tall * exp(-((((turn - at) * r / wide) ** 2 + ((s - y) / long) ** 2) ** 1.1));
  const list = [];
  if (joint === 'pip') {
    // Rounder and wider: the joint swells as a spindle, to the sides and not to the palm.
    const tall = 1.1 * much * some(), up = .6 * (random() - .5);
    list.push((turn, r, s) => tall * exp(-(((s - up) / 8.5) ** 2)) * (.6 - .4 * cos(2 * turn)) * smooth(-.8, .35, cos(turn)));
    for (const way of [1, -1]) list.push(knob(way * (.95 + .3 * random()), 3 * (random() - .5), 2.1 * much * (.5 + .6 * random()), 5.2, 6.4));
  } else {
    // The joint widens gradually to both sides, and on it stand two smooth swellings
    // beside the middle line with a shallow dip between them.
    const thumb = digit === 'thumb' ? 1.2 : 1, tall = 2.3 * much ** .8 * thumb, one = random() < .5 ? 1 : -1;
    list.push((turn, r, s) => 1.15 * much ** .8 * thumb * exp(-((s / (7 * thumb)) ** 2)) * (.6 - .4 * cos(2 * turn)) * smooth(-.8, .3, cos(turn)));
    list.push((turn, r, s) => -.35 * much * exp(-((turn * r / 2.2) ** 2) - (s / 4.5) ** 2));
    for (const way of [1, -1]) list.push(knob(way * (.85 + .12 * random()), .9 * (random() - .5), tall * (way === one ? .95 + .15 * random() : .78 + .12 * random()), 3.9 * thumb, 5.4 * thumb));
  }
  return (turn, r, s) => list.reduce((sum, bump) => sum + bump(turn, r, s), 0);
}

// Everything that changes on one hand, measured on its joints.
function plan(skeleton, side, worn, seed) {
  const model = handModel(skeleton, side), joints = handJoints(model), { radial, normal } = model.palm;
  return { side, model, unit: handUnit(model), digits: DIGITS.map((digit, d) => Object.entries(worn[digit + '_' + side]).filter(([, much]) => much > 0).map(([joint, much]) => {
    const random = createRandom(mixSeed(seed, 500 + 20 * d + (side === 'l' ? 0 : 10) + JOINTS[digit][joint][0])), at = joints[digit][JOINTS[digit][joint][0]], toThumb = Math.sign(at.across.dot(radial)) || 1;
    if (joint === 'base') {
      // The foot of the first bone slides out of its saddle and squares the hand.
      const out = at.pad.clone().multiplyScalar(-1).addScaledVector(radial, .5).addScaledVector(normal, -.25).normalize();
      return { joint, much, at, out, tall: 3.6 * much * (.8 + .4 * random()) };
    }
    // The first two fingers lean towards the little finger, the outer two towards the middle one.
    const usual = digit === 'ring' || digit === 'pinky' ? 1 : -1, lean = joint === 'pip' ? 0 : LEAN * PI / 180 * much ** 1.2 * (.5 + .5 * random()) * (random() < .85 ? usual : -usual);
    return { joint, much, at, toThumb, lean, bump: nodes(digit, joint, much, random) };
  })) };
}

// The skin of one mesh over the worn joints of one hand.
function* shapeHand(mesh, hand, points, ways) {
  const { geometry: { attributes: { skinIndex, skinWeight, handSkin } }, skeleton, bindMatrix } = mesh, { model, unit, digits, side } = hand;
  const toHand = model.toHand.clone().multiply(bindMatrix), back = new Matrix4().copy(toHand).invert(), p = new Vector3(), q = new Vector3(), move = new Vector3(), radius = new Vector3();
  const digitOf = skeleton.bones.map(({ name }) => name.endsWith('_' + side) ? DIGITS.findIndex(digit => name.startsWith(digit + '_')) : -1), palmOf = skeleton.bones.map(({ name }) => name === 'hand_' + side);
  const count = points.length / 3;
  for (let i = 0; i < count; i++) {
    if (i % 16384 === 16383) yield;
    const held = [0, 0, 0, 0, 0];
    let palm = 0;
    for (let k = 0; k < 4; k++) {
      const bone = skinIndex.getComponent(i, k), weight = skinWeight.getComponent(i, k);
      if (digitOf[bone] >= 0) held[digitOf[bone]] += weight;
      else if (palmOf[bone]) palm += weight;
    }
    if (palm + held[0] + held[1] + held[2] + held[3] + held[4] < .02) continue;
    p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit);
    move.set(0, 0, 0);
    let calm = 0, deep = 0;
    for (let d = 0; d < 5; d++) for (const { joint, much, at, out, tall, toThumb, lean, bump } of digits[d]) {
      const own = joint === 'base' ? smooth(.1, .6, held[0] + palm) : smooth(.2, .8, held[d]);
      if (!own) continue;
      q.copy(p).sub(at.p);
      const y = q.dot(at.along);
      if (joint === 'base') {
        // A broad, low shelf on the back of the hand.
        const aside = q.lengthSq() - q.dot(out) ** 2, over = smooth(2, 9, q.dot(out));
        move.addScaledVector(out, own * over * tall * exp(-((aside / 95) ** 1.2)));
        continue;
      }
      if (abs(y) < 24) {
        radius.copy(q).addScaledVector(at.along, -y);
        const r = max(1, radius.length()), turn = atan2(radius.dot(at.across) * toThumb, -radius.dot(at.pad));
        move.addScaledVector(radius, own * bump(turn, r, y) / r);
        const back = own * much * exp(-((y / 7) ** 2)) * smooth(-.2, .5, cos(turn));
        if (joint === 'pip') deep = max(deep, back);
        else calm = max(calm, back);
      }
      // The end of the finger leans to one side, from the joint on.
      if (lean) {
        q.add(move).applyAxisAngle(at.pad, -toThumb * lean * own * smooth(-6, 6, y));
        move.copy(q).add(at.p).sub(p);
      }
    }
    // Folds have no room on skin that is stretched over a hard bump. Over the
    // middle joint they lie deeper, in ovals of loose skin.
    if (max(calm, deep) > .01 && handSkin) {
      const part = handSkin.getW(i), half = floor(.5 * part);
      handSkin.setW(i, part - 2 * half + 2 * Math.round(half * (1 - .75 * calm + .7 * deep)));
    }
    const far = move.length() * unit;
    if (far > 1e-6) ways.set(i, move.clone().transformDirection(back).multiplyScalar(far));
  }
  if (handSkin) handSkin.needsUpdate = true;
}

// The lines of the hand wear away under a callus.
function wearLines(mesh, spots, points) {
  const { handSkin } = mesh.geometry.attributes;
  if (!handSkin) return;
  for (let i = 0; i < handSkin.count; i++) for (const { x, y, z, reach, much } of spots) {
    const far = Math.hypot(points[3 * i] - x, points[3 * i + 1] - y, points[3 * i + 2] - z) / reach;
    if (far > 1.2) continue;
    const part = handSkin.getW(i), half = floor(.5 * part);
    handSkin.setW(i, part - 2 * half + 2 * Math.round(half * (1 - .8 * much * smooth(1.2, .4, far))));
  }
  handSkin.needsUpdate = true;
}

// The plates go along with the ends of the fingers.
function leanNails(nails, hands) {
  const { geometry: { attributes: { position, normal, skinIndex } }, bindMatrix } = nails, p = new Vector3();
  for (const { model, unit, digits } of hands) {
    const toHand = model.toHand.clone().multiply(bindMatrix), back = toHand.clone().invert();
    for (const { at, lean, toThumb } of digits.flat()) if (lean) for (let i = 0; i < position.count; i++) {
      if (skinIndex.getX(i) !== at.hinge.index) continue;
      p.fromBufferAttribute(position, i).applyMatrix4(toHand).divideScalar(unit).sub(at.p).applyAxisAngle(at.pad, -toThumb * lean).add(at.p).multiplyScalar(unit).applyMatrix4(back);
      position.setXYZ(i, p.x, p.y, p.z);
      p.fromBufferAttribute(normal, i).transformDirection(toHand).applyAxisAngle(at.pad, -toThumb * lean).transformDirection(back);
      normal.setXYZ(i, p.x, p.y, p.z);
    }
  }
  position.needsUpdate = normal.needsUpdate = true;
}

/**
 * Worn joints and calluses for an adult.
 *
 * `arthritis` from 0 to 1 gives every joint its own share, seeded, or takes joints
 * by name: `{ index_l: { dip: 1, pip: .5 }, thumb: { base: .7 } }`. `calluses` from
 * 0 to 1, or `{ palm, fingers, pen }`. `writes` is the hand that holds the pen.
 */
export function handDetails({ arthritis = 0, calluses = 0, writes = 'right', seed = 0, ...rest } = {}) {
  const [unknown] = Object.keys(rest);
  if (unknown) throw new RangeError(`Unknown option ${unknown} of handDetails. Expected arthritis, calluses, writes or seed`);
  if (writes !== 'left' && writes !== 'right') throw new RangeError('Expected writes as left or right');
  finite(seed, 'seed');
  const worn = readJoints(arthritis, seed), hard = callusMarks(readCalluses(calluses), writes[0], seed).filter(({ strength }) => strength > .02), marks = [...jointMarks(worn, seed), ...hard];
  const swollen = Object.values(worn).some(joints => Object.values(joints).some(much => much > 0));
  return definePlugin({
    id: 'hands/details', needs: ['skin', 'hands', 'nails'],
    recipe: recipe => marks.length ? { ...recipe, skin: { ...recipe.skin, marks: [...recipe.skin?.marks ?? [], ...marks] } } : recipe,
    install({ figure }) {
      adultsOnly(figure, 'handDetails');
      if (!marks.length || !figure.bones.thumb_03_l) return {};
      if (Object.isFrozen(figure.reshape)) throw new RangeError('Put handDetails before plugins for hair and accessories, which are laid on the finished hand');
      const skin = figure.lod[0].find(({ material }) => material.name === 'Human_skin');
      if (hard.length && figure.atLeast('skin', 'mapped')) {
        const surface = skinSurface(skin, skin.skeleton), spots = hard.map(({ at, side, shift, size, strength }) => ({ ...frameAt(surface, at + '_' + side[0], { shift }).point, reach: .0005 * size, much: strength }));
        figure.reshape.push(function* (mesh) { if (mesh === skin) wearLines(mesh, spots, fittedPositions(mesh)); });
      }
      closeFolds(figure);
      if (!swollen) return {};
      const hands = SIDES.map(side => plan(figure.skeleton, side, worn, seed));
      figure.reshape.push(function* (mesh) {
        const points = fittedPositions(mesh), ways = new Map();
        for (const hand of hands) {
          yield* shapeHand(mesh, hand, points, ways);
          yield;
        }
        yield* moveSkin(mesh, ways, points, false);
      });
      const nails = figure.lod[0].find(({ name }) => name === 'LOD0_nails');
      if (nails) leanNails(nails, hands);
      return {};
    },
  });
}
