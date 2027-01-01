// Limb frames, lengths and sole heights of any skeleton with the contract's joint names.
import { Euler, Quaternion, Vector3 } from 'three';
import { turnFolds } from './hinge-fold.mjs';
import { shoulderGirdle } from './shoulder-girdle.mjs';
import { soleProfile, toesUnder } from './sole-profile.mjs';

export const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const down = new Vector3(0, -1, 0);
export const sides = ['left', 'right'];
export const rotation = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
const cache = new WeakMap();

// Inverse binds carry arbitrary rig roll and a mesh-space scale. Recover
// segment directions there, but measure actual lengths on the live rig.
function calibrate(skeleton, scale) {
  function bone(name) {
    const b = skeleton.getBoneByName(name);
    if (!b) throw new Error('Missing locomotion bone ' + name);
    return b;
  }
  const bind = new Map();
  skeleton.bones.forEach((b, i) => {
    const p = new Vector3(), q = new Quaternion();
    skeleton.boneInverses[i].clone().invert().decompose(p, q, new Vector3());
    bind.set(b, { p, q: q.normalize() });
  });
  const direction = (a, b) => bind.get(b).p.clone().sub(bind.get(a).p).normalize();
  const link = (b, next) => {
    const q = bind.get(b).q.clone();
    if (next) q.premultiply(new Quaternion().setFromUnitVectors(direction(b, next), down));
    const half = next && skeleton.getBoneByName(b.name.replace(/_([lr])$/, '_half_$1'));
    const local = a => bind.get(a.parent).q.clone().invert().multiply(bind.get(a).q);
    return { b, q, half, skeleton, rest: half && local(b), halfRest: half && local(half) };
  };
  const pelvis = link(bone('pelvis'));
  const spine = ['spine_01', 'spine_02', 'spine_03'].map(name => link(bone(name)));
  const optional = name => skeleton.getBoneByName(name) && link(bone(name));
  const rig = { pelvis, spine, neck: optional('neck_01'), head: optional('head'), scale, legLength: 0 };
  for (const side of sides) {
    const get = name => bone(name + '_' + side[0]);
    const [hip, knee, foot, toe, upper, lower, hand] =
      ['thigh', 'calf', 'foot', 'ball', 'upperarm', 'lowerarm', 'hand'].map(get);
    const a = scale * knee.position.length(), b = scale * foot.position.length();
    const ball = toe.position.clone().multiplyScalar(scale).applyQuaternion(bind.get(foot).q);
    const sole = soleProfile(skeleton, foot, toe, bind.get(foot).p, ball, scale);
    const height = sole ? sole(0, 0).height : -ball.y + .0125 * (a + b);
    const heel = new Vector3(0, -height, -.23 * ball.z);
    const offset = hip.position.clone().multiplyScalar(scale).applyQuaternion(pelvis.q);
    const middle = skeleton.getBoneByName('middle_01_' + side[0]);
    const handLink = link(hand, middle);
    const index = skeleton.getBoneByName('index_01_' + side[0]), pinky = skeleton.getBoneByName('pinky_01_' + side[0]);
    if (middle && index && pinky) {
      const across = direction(pinky, index).applyQuaternion(bind.get(hand).q.clone().invert()).applyQuaternion(handLink.q);
      handLink.normal = down.clone().cross(across).normalize().multiplyScalar(side === 'left' ? 1 : -1);
    }
    rig[side] = { a, b, height, heel, ball, sole, toes: sole?.toes ?? toesUnder, offset,
      hip: link(hip, knee), knee: link(knee, foot), foot: link(foot), toe: link(toe),
      arm: link(upper, lower), forearm: link(lower, hand), hand: handLink, knuckle: middle };
    rig.legLength += (a + b) / 2;
  }
  // Relative breadth is independent of uniform scaling and identity.
  const span = (a, b) => bind.get(a.b).p.distanceTo(bind.get(b.b).p);
  rig.breadth = span(rig.left.hip, rig.right.hip) / span(rig.left.arm, rig.right.arm);
  cache.set(skeleton, rig);
  return rig;
}

export function rigFor(skeleton) {
  const pelvis = skeleton.getBoneByName('pelvis');
  if (!pelvis) throw new Error('Missing locomotion bone pelvis');
  const scale = pelvis.getWorldScale(new Vector3());
  if (scale.x <= 0 || Math.max(Math.abs(scale.x - scale.y), Math.abs(scale.z - scale.y)) > 1e-5)
    throw new RangeError('Locomotion requires positive uniform scale');
  const rig = cache.get(skeleton);
  return rig && Math.abs(rig.scale - scale.y) < 1e-6 ? rig : calibrate(skeleton, scale.y);
}

export function setWorld(link, frame) {
  const { b, q, half, skeleton } = link;
  const parent = b.parent.getWorldQuaternion(new Quaternion()).normalize();
  b.quaternion.copy(parent.invert()).multiply(frame).multiply(q).normalize();
  if (half) {
    const swing = new Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(link.rest),
      Y.clone().applyQuaternion(b.quaternion));
    half.quaternion.identity().slerp(swing, .5).multiply(link.halfRest);
  }
  turnFolds(skeleton, b);
}

// Turn an upper arm like setWorld, on the collarbone and blade that belong to
// it. The pose before then leaves no trace in the shoulder. `controls` lift the
// shoulder or bring it forward, in degrees.
export function carryArm(skeleton, side, link, frame, controls) {
  const girdle = shoulderGirdle(skeleton), s = side[0];
  link.b.parent.parent.parent.updateWorldMatrix(true, false);
  girdle.pose(s, girdle.read(s, frame.clone().multiply(link.q)), controls ?? girdle.controls[s]);
  girdle.drive(s);
}

const DEG = Math.PI / 180;

// Turn a thigh about the axis of its knee, on top of the hip controls it has.
// The shin and the foot follow with a bend of the same size. The controls
// { raise, abduct, twist } go in and come out, in degrees. Adding to `raise`
// does the same only for a thigh without twist: when somebody sits, abduct and
// twist turn about nearly the same axis and hold large angles that all but
// cancel, and one more degree of raise then goes sideways, or even down.
const euler = new Euler();
// The angle that is a whole number of turns from x and closest to y.
const near = (x, y) => x + 360 * Math.round((y - x) / 360);

const hipTurn = ({ raise = 0, abduct = 0, twist = 0 }, sign) => rotation(Z, sign * abduct * DEG).multiply(rotation(X, -raise * DEG)).multiply(rotation(Y, sign * twist * DEG));

// `sign` is 1 for the left hip and -1 for the right one. A positive angle
// lifts the knee of somebody who sits.
export function raiseThigh(hip = {}, sign, angle) {
  const { raise = 0, abduct = 0, twist = 0 } = hip;
  if (!angle) return { raise, abduct, twist };
  const { x, y, z } = euler.setFromQuaternion(hipTurn(hip, sign).multiply(rotation(X, -angle * DEG)), 'ZXY'), before = [raise, abduct, twist];
  // Straight ahead only the difference of the other two counts, and three.js
  // gives it all to one of them.
  const ways = !y && Math.abs(x) > 89.97 * DEG ? [[-x / DEG, near(sign * z / DEG - Math.sign(x) * twist, abduct), twist]]
    : [[-x, z, y], [Math.PI + x, z + Math.PI, y + Math.PI]].map(([r, a, t]) => [near(r / DEG, raise), near(sign * a / DEG, abduct), near(sign * t / DEG, twist)]);
  const far = way => way.reduce((sum, value, i) => sum + Math.abs(value - before[i]), 0);
  const [r, a, t] = ways.reduce((best, way) => far(way) < far(best) ? way : best);
  return { raise: r, abduct: a, twist: t };
}

// How far such a turn lifts a point, in metres for each radian. `arm` goes from
// the hip to the point, in the figure's own directions.
export const liftOf = (hip = {}, sign, arm) => -new Vector3(1, 0, 0).applyQuaternion(hipTurn(hip, sign)).cross(arm).y;
