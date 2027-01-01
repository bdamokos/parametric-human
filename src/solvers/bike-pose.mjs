// A figure and a bicycle that hold on to each other, as one moment of a ride, of
// getting on or off, or of a walk beside it. Metres, seconds, radians.
import { Quaternion, Vector3 } from 'three';
import { steered } from '../shared/bicycle.mjs';
import { hold, setHips } from './activity-pose.mjs';
import { clamp, degree } from './footstep-plan.mjs';
import { rotation, setWorld, sides, X, Y, Z } from './locomotion-rig.mjs';
import { giveBack } from './loan.mjs';

const down = new Vector3(0, -1, 0);

// Somebody on foot beside a bicycle, with both hands on its grips. Where the middle
// between the feet is from the crank axle, aside and ahead in leg lengths, how the bicycle
// leans towards them, and how chest and head turn away from it, tip away and lean forward,
// in degrees. The fists are turned about the grips, in radians.
export const BESIDE = { aside: .47, ahead: .005, lean: 10, chest: [-10, 1, 11], head: [6, 0, 8], near: 1.1, far: .65, elbow: [.63, -.6, -.38] };
// Turned to the right, tipped to the left and leant forward by degrees, or for `k` -1 the other way round.
export const leaning = ([yaw, list, lean], k = 1) => rotation(Y, -k * yaw * degree).multiply(rotation(Z, -k * list * degree)).multiply(rotation(X, lean * degree));
// Where the elbows point: the near one out and down, clear of the belly, the far one out over the bicycle.
export const elbowPole = (near, k, [x, y, z] = BESIDE.elbow) => near ? new Vector3(k * x, y, z) : new Vector3(-k * .17, .1, -.4);

// Leaned over by `roll` to its right about the middle of its tyres. `position` is the
// ground below the crank axle and `heading` the way it points.
export function tipped({ axle, tyre }, position, heading, roll) {
  const q = heading.clone().multiply(rotation(Z, roll));
  return { q, at: local => local.clone().add(new Vector3(0, axle - tyre, 0)).applyQuaternion(q).add(position).add(new Vector3(0, tyre, 0)) };
}

// A fork that slopes lifts the front wheel a little as it turns. The bicycle nods
// about its rear axle until both wheels are on the road.
export function bicycleAt(plan, { position, heading, roll, steer }) {
  const { bike, joints, tyre } = plan, cycle = tipped(plan, position, heading, roll);
  const hub = cycle.at(steered(joints, bike.front, steer)), across = X.clone().applyAxisAngle(joints.axis, -steer).applyQuaternion(cycle.q), rear = cycle.at(bike.rear);
  const float = hub.y - position.y - tyre - (bike.wheelRadius - tyre) * Math.hypot(across.x, across.z);
  cycle.q.multiply(rotation(X, float / (bike.front.z - bike.rear.z)));
  cycle.at = local => local.clone().sub(bike.rear).applyQuaternion(cycle.q).add(rear);
  return cycle;
}
export const barTurn = ({ joints }, q, steer) => q.clone().multiply(new Quaternion().setFromAxisAngle(joints.axis, -steer));

// A leg from hip to ankle. The knee comes forward the way `yaw` says, or towards
// `pole` as far as `free` goes from 0 to 1: a leg swung over a saddle bends sideways.
export function legAt({ a, b }, { hip, ankle, facing, pole, free = 0 }) {
  const axis = ankle.clone().sub(hip), far = axis.length();
  axis.divideScalar(far);
  const along = (far * far + a * a - b * b) / (2 * far), out = Z.clone().applyQuaternion(facing);
  if (free) out.lerp(pole, free);
  out.projectOnPlane(axis).normalize();
  const knee = hip.clone().addScaledVector(axis, along).addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along)));
  return { far, axis, out, knee, flex: Math.acos(clamp((far * far - a * a - b * b) / (2 * a * b), -1, 1)) };
}
const level = new Quaternion();
export function placeLeg(leg, foot) {
  const { yaw = 0, knees = yaw, pitch = 0, toeBend = 0, lay } = foot;
  const facing = foot.facing ?? rotation(Y, -(knees + .55 * (yaw - knees))), { knee, out, flex } = legAt(leg, { ...foot, facing });
  const aim = (link, from, to) => {
    const way = to.clone().sub(from).normalize(), plain = facing.clone().multiply(new Quaternion().setFromUnitVectors(down, way.clone().applyQuaternion(level.copy(facing).invert())));
    // The same bone, turned about its own length until the knee faces where it bends.
    if (foot.free) { const front = Z.clone().applyQuaternion(plain).projectOnPlane(way), face = out.clone().projectOnPlane(way), angle = Math.atan2(front.clone().cross(face).dot(way), front.dot(face)); plain.premultiply(rotation(way, angle * foot.free)); }
    setWorld(link, plain);
  };
  aim(leg.hip, foot.hip, knee);
  aim(leg.knee, knee, foot.ankle);
  const flat = foot.sole ?? rotation(Y, -yaw).multiply(lay ?? level.identity()).multiply(rotation(X, -pitch));
  setWorld(leg.foot, flat);
  setWorld(leg.toe, flat.clone().multiply(rotation(X, -toeBend)));
  return Object.assign(foot, { knee, kneeFlex: flex });
}

// The trunk bends further towards a grip that an arm cannot reach, as on a low bar.
const REACH = .985;
function bowed(rig, fits, fists, turn, chest) {
  const at = b => b.getWorldPosition(new Vector3()), bent = chest.clone();
  for (let i = 0; i < 16; i++) {
    rig.spine.forEach((link, n) => setWorld(link, turn.clone().slerp(bent, (n + 1) / rig.spine.length)));
    rig.pelvis.b.updateWorldMatrix(true, true);
    const way = new Vector3(), low = at(rig.spine[0].b); let most = 0;
    for (const side of sides) {
      if (fists[side].lift) continue;
      const { b } = rig[side].arm, shoulder = at(b), elbow = at(b.children.find(c => c.name.startsWith('lowerarm'))), hand = at(rig[side].hand.b), wrist = fits[side].position.clone().applyQuaternion(fists[side].turn).add(fists[side].center);
      const long = REACH * (shoulder.distanceTo(elbow) + elbow.distanceTo(hand)), short = wrist.distanceTo(shoulder) - long;
      if (short <= 0) continue;
      const lever = shoulder.sub(low); way.addScaledVector(lever.clone().cross(wrist.sub(low).sub(lever)).normalize(), short / lever.length()); most = Math.max(most, short);
    }
    if (most < 2e-6) break;
    bent.premultiply(rotation(way.clone().normalize(), Math.min(.3, way.length())));
  }
  return bent;
}

// Hips, trunk, legs and hands, and what a drawn bicycle reads. A fist has the middle
// of its grip as `center`, and `lift` for a hand that lets go.
export function poseOnBike({ rig, fits }, { time, cycle, steer, angle, wheelAngle, lean, speed, brake, center, turn, chest: upright, head, pedals, pedalPitch, feet, fists, down }) {
  giveBack(rig.pelvis.skeleton);
  const pelvis = setHips(rig, center, turn), chest = bowed(rig, fits, fists, turn, upright);
  if (rig.neck) setWorld(rig.neck, chest.clone().slerp(head, .5));
  if (rig.head) setWorld(rig.head, head);
  rig.pelvis.b.updateWorldMatrix(true, true);
  for (const side of sides) placeLeg(rig[side], feet[side]);
  const hands = {};
  for (const side of sides) {
    const fist = fists[side], now = fist.lift ? { ...fist, ...fist.lift(rig[side].arm.b.getWorldPosition(new Vector3())) } : fist;
    hands[side] = hold(rig, side, { ...fits[side], values: now.values, contacts: now.contacts ?? fits[side].contacts }, now.center, now.turn, now.pole);
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { time, origin: cycle.at(new Vector3()), orientation: cycle.q, angle, wheelAngle, steer, lean, speed, brake, pelvis, pedals, pedalPitch, feet, hands, down };
}
