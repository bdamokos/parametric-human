import { Quaternion, Vector3 } from 'three';
import { clamp } from './footstep-plan.mjs';
import { plainSole } from './ground.mjs';
import { soleProfile } from './sole-profile.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';

export const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const down = new Vector3(0, -1, 0);
export const sides = ['left', 'right'];
export const rotation = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
export const face = yaw => rotation(Y, -yaw);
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
    return { b, q, half, rest: half && local(b), halfRest: half && local(half) };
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
    const under = sole ?? plainSole(a + b, { height, ball: ball.z });
    rig[side] = { a, b, height, heel, ball, sole, under, offset,
      hip: link(hip, knee), knee: link(knee, foot), foot: link(foot), toe: link(toe),
      arm: link(upper, lower), forearm: link(lower, hand), hand: handLink };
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
  const { b, q, half } = link;
  const parent = b.parent.getWorldQuaternion(new Quaternion()).normalize();
  b.quaternion.copy(parent.invert()).multiply(frame).multiply(q).normalize();
  if (half) {
    const swing = new Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(link.rest),
      Y.clone().applyQuaternion(b.quaternion));
    half.quaternion.identity().slerp(swing, .5).multiply(link.halfRest);
  }
}

// Turn an upper arm like setWorld, on the collarbone and blade that belong to
// it. The pose before then leaves no trace in the shoulder.
export function carryArm(skeleton, side, link, frame) {
  const girdle = shoulderGirdle(skeleton), s = side[0];
  link.b.parent.parent.parent.updateWorldMatrix(true, false);
  girdle.pose(s, girdle.read(s, frame.clone().multiply(link.q)), girdle.controls[s]);
  girdle.drive(s);
}

export function poseLeg(leg, foot, yaw) {
  const { hip, ankle, pitch, toeBend } = foot;
  const axis = ankle.clone().sub(hip), d = axis.length();
  axis.divideScalar(d);
  const along = (d * d + leg.a ** 2 - leg.b ** 2) / (2 * d);
  const across = Math.sqrt(Math.max(0, leg.a ** 2 - along ** 2));
  const facing = face(yaw + .55 * (foot.yaw - yaw));
  const pole = Z.clone().applyQuaternion(facing).projectOnPlane(axis).normalize();
  const knee = hip.clone().addScaledVector(axis, along).addScaledVector(pole, across);
  function aim(link, from, to) {
    const local = to.clone().sub(from).normalize().applyQuaternion(facing.clone().invert());
    setWorld(link, facing.clone().multiply(new Quaternion().setFromUnitVectors(down, local)));
  }
  aim(leg.hip, hip, knee);
  aim(leg.knee, knee, ankle);
  const flat = face(foot.yaw);
  if (foot.lay) flat.multiply(foot.lay);
  setWorld(leg.foot, flat.clone().multiply(rotation(X, -pitch)));
  setWorld(leg.toe, flat.multiply(rotation(X, -pitch - toeBend)));
  foot.knee = knee;
  foot.kneeFlex = Math.acos(clamp((d * d - leg.a ** 2 - leg.b ** 2) / (2 * leg.a * leg.b), -1, 1));
}
