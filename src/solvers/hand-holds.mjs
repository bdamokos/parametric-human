// Poles, rails and straps in a vehicle: where they are for a person, and how a
// hand takes hold of them. Metres, radians.
import { Vector3 } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { degree, smooth } from './footstep-plan.mjs';
import { rigFor, sides } from './locomotion-rig.mjs';
import { measureArms } from './push-plan.mjs';

const sign = side => side === 'left' ? 1 : -1;
// A bar lies aslant in the hand, most of all one along the forearm.
const SLANT = { along: 35 * degree, across: 22 * degree, up: 28 * degree };
export const RADIUS = { pole: .0175, rail: .016, strap: .014 };

// A hold in a good place for this person: { type, at, radius, axis, length }.
// `at` is where the hand is, in the frame of the person, who faces +Z. A strap
// hangs `length` below its rail. `aside` keeps the hold at least so far from the
// middle, to pass a pram.
export function standHold({ skeleton }, type = 'pole', options = {}) {
  const { hand = 'right', height, aside = 0, ...own } = options;
  expectOptions(options, ['hand', 'height', 'aside', 'at', 'axis', 'radius', 'length'], 'option for a hold');
  if (!RADIUS[type]) throw RangeError('Expected a pole, a rail or a strap');
  if (!sides.includes(hand)) throw RangeError('Expected hand left or right');
  const rig = rigFor(skeleton), arms = measureArms(skeleton, rig), k = sign(hand), tall = shoulderHeight(rig, arms), arm = arms.upper + arms.fore;
  const y = height ?? { pole: tall - .1 * arm, rail: Math.min(1.95, tall + .62 * arm), strap: Math.min(1.9, tall + .96 * arm) }[type];
  const up = y - tall, flat = Math.sqrt(Math.max(.02, (.8 * (arm + arms.palm)) ** 2 - up * up)), side = Math.max(aside, arms.half * { pole: 1.6, rail: 1.05, strap: 1.1 }[type]);
  return { type, hand, radius: RADIUS[type], axis: type === 'pole' ? [0, 1, 0] : [1, 0, 0], at: [k * side, y, Math.max(.12, Math.min(Math.sqrt(Math.max(0, flat ** 2 - (side - arms.half) ** 2)), { pole: .56, rail: .35, strap: .36 }[type] * arm / .52))], ...type === 'strap' && { length: .32 }, ...own };
}

// Where a hand is on its hold when the body goes far to one side. On a rail it
// slides along, and a strap swings on its `top`: it stays out of the way of the
// head, at most `aside` of an arm past the shoulder, and no further off than the
// arm reaches. `point` is where it would be.
export const ASIDE = .12;
const FAR = .955, EASE = .03;
const over = x => x > 0 ? x * x / (x + EASE) : 0;
export function followArm({ type, hand, length }, point, axis, shoulder, arms, aside, top) {
  if (type === 'pole') return point;
  const arm = arms.upper + arms.fore, k = sign(hand), far = FAR * arm + .7 * arms.palm, from = point.clone().sub(shoulder);
  if (type === 'rail') {
    const way = axis.clone().normalize(), along = from.dot(way), across = Math.sqrt(Math.max(0, from.lengthSq() - along * along)), most = Math.max(0, Math.min(Math.sqrt(Math.max(0, far * far - across * across)), 2.5 * (far - across)));
    let to = along;
    if (Math.abs(way.x) > .5) { const out = k * Math.sign(way.x); to = out * (out * to + over(-aside * arm - out * to)); }
    to = Math.sign(to) * (Math.abs(to) - over(Math.abs(to) - most + EASE));
    return point.clone().addScaledVector(way, to - along);
  }
  // A strap keeps its length.
  const hang = v => v.sub(top).setLength(length).add(top), near = hang(point.clone().setX(point.x + k * over(-aside * arm - k * from.x)));
  if (near.distanceTo(shoulder) <= far) return near;
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) { const mid = (low + high) / 2; if (hang(near.clone().lerp(shoulder, mid)).distanceTo(shoulder) > far) low = mid; else high = mid; }
  return hang(near.lerp(shoulder, high));
}

// Of a person who stands upright.
export const shoulderHeight = (rig, arms) => rig.left.height + rig.legLength + arms.links.reduce((sum, [y]) => sum + y, 0);

// A pole or a rail beside the wheels, within reach of a seated person.
export function besideSeat(type, hand, shoulder, arms, { size }) {
  if (type !== 'pole' && type !== 'rail') throw RangeError('Expected a pole or a rail: a seated person does not reach a ' + type);
  const x = Math.max(1.6 * arms.half, size[0] / 2 + .08), y = type === 'pole' ? shoulder.y - .06 : Math.min(shoulder.y - .22, .95), far = .78 * (arms.upper + arms.fore + arms.palm);
  const z = shoulder.z + Math.sqrt(Math.max(.03, far ** 2 - (x - arms.half) ** 2 - (y - shoulder.y) ** 2));
  return { type, hand, radius: RADIUS[type], axis: type === 'pole' ? [0, 1, 0] : [0, 0, 1], at: [sign(hand) * x, y, z] };
}

// Hand round a bar that runs along `axis`, the way its thumb points. `bend` is
// the angle between the bar's far side and the hand: 90° points along the arm.
// `slant` turns the fingers along the bar. `point` comes between the middle and
// the ring finger, so that the four of them are centred on it.
function handOnBar(point, axis, radius, shoulder, side, palm, bend, slant = 0) {
  const from = point.clone().sub(shoulder), normal = from.addScaledVector(axis, -from.dot(axis)).normalize(), across = side === 'right' ? normal.clone().cross(axis) : axis.clone().cross(normal);
  const dir = across.clone().multiplyScalar(Math.cos(bend)).addScaledVector(normal, Math.sin(bend)).multiplyScalar(Math.cos(slant)).addScaledVector(axis, Math.sin(slant)), inward = normal.multiplyScalar(Math.cos(bend)).addScaledVector(across, -Math.sin(bend));
  const out = radius + .021, sideways = dir.clone().cross(inward);
  return { dir, normal: inward, wrist: point.clone().addScaledVector(dir, -.7 * palm).addScaledVector(inward, -out).addScaledVector(axis, -.17 * palm), bar: { at: [0, out, .7 * palm], axis: [axis.dot(sideways), 0, axis.dot(dir)] } };
}

// The target of a hand that has hold of a pole, a rail or a strap.
export function holdTarget({ type, hand: side, radius }, point, axis, shoulder, arms) {
  // The thumb goes up a pole, towards the other hand on a rail across, and ahead
  // on a rail beside.
  const across = Math.abs(axis.x) > Math.abs(axis.z), thumb = type === 'pole' ? axis : axis.clone().multiplyScalar(across ? -sign(side) * Math.sign(axis.x) : Math.sign(axis.z));
  const { wrist, dir, normal, bar } = handOnBar(point, thumb, radius, shoulder, side, arms.palm, type === 'pole' ? 92 * degree : 58 * degree, SLANT[type === 'pole' ? 'up' : across ? 'across' : 'along']), raised = type === 'pole' ? 0 : smooth((point.y - shoulder.y - .05) / .2);
  // The elbow of a raised arm points out, of a hand on a pole down, and of one
  // on a rail beside back.
  const elbow = (type === 'rail' ? [.5, -.25, -1] : [.45, -1, -.35]).map((x, i) => x + ([.65, -.35, .25][i] - x) * raised);
  return { position: wrist, fingerDir: dir, palmNormal: normal, grasp: { type: 'cylinder', radius, bar }, elbowPole: shoulder.clone().add(new Vector3(elbow[0] * sign(side), elbow[1], elbow[2])) };
}
