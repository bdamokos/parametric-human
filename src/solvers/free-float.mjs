// A relaxed, slightly asymmetric neutral body posture in weightlessness.
// Travel is prescribed in free space. There are no plants or ground forces.
import { Matrix4, Vector3 } from 'three';
import { X, Z, sides, rotation, face, rigFor, setWorld, carryArm } from './locomotion-rig.mjs';

const DEG = Math.PI / 180;
const place = ({ x = 0, y = 0, z = 0 }) => new Vector3(x, y, z);

export function planFreeFloat({ skeleton, legLength, startPos = {}, targetPos = startPos,
  startYaw = 0, targetYaw = startYaw, speed = .25, armSwing = true }) {
  const rig = skeleton && rigFor(skeleton);
  const L = rig?.legLength ?? legLength;
  if (!(Number.isFinite(L) && L > 0) || !(Number.isFinite(speed) && speed > 0))
    throw new RangeError('Free float requires positive legLength and speed');
  const height = L + (rig ? (rig.left.height + rig.right.height) / 2 : .08 * L);
  const start = place(startPos), target = place(targetPos);
  if (![...start, ...target, startYaw, targetYaw].every(Number.isFinite))
    throw new RangeError('Expected finite free-float coordinates and yaw');
  start.y += height;
  target.y += height;
  const distance = start.distanceTo(target), turn = Math.atan2(Math.sin(targetYaw - startYaw), Math.cos(targetYaw - startYaw));
  return { kind: 'float', gravity: new Vector3(), duration: Math.max(distance / speed, Math.abs(turn) / .65), distance, speed,
    startPos: start, targetPos: target, startYaw, targetYaw, turn, armSwing, legLength: L,
    steps: [], apa: null, arrival: null };
}

export function sampleFreeFloat(plan, t) {
  const time = Math.max(0, Math.min(t, plan.duration));
  const share = plan.duration ? time / plan.duration : 0;
  const position = plan.startPos.clone().lerp(plan.targetPos, share);
  const yaw = plan.startYaw + share * plan.turn;
  return { time, position, x: position.x, y: position.y, z: position.z, yaw, feet: {}, doubleSupport: false };
}

export function poseFreeFloat(skeleton, plan, t, arms) {
  const frame = sampleFreeFloat(plan, t), { position, yaw, time } = frame, rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw new RangeError('Replan for this skeleton scale');
  const heading = face(yaw), drift = Math.sin(.85 * time);
  const body = heading.clone().multiply(rotation(X, (-7 + 2 * drift) * DEG)).multiply(rotation(Z, (5 + 2 * drift) * DEG));
  const pelvis = rig.pelvis.b;
  pelvis.parent.updateWorldMatrix(true, false);
  pelvis.position.copy(position).applyMatrix4(new Matrix4().copy(pelvis.parent.matrixWorld).invert());
  setWorld(rig.pelvis, body);
  rig.spine.forEach((link, i) => setWorld(link, body.clone().multiply(rotation(X, (i + 1) * 2 * DEG))));
  if (rig.neck) setWorld(rig.neck, body.clone().slerp(heading, .50));
  if (rig.head) setWorld(rig.head, body.clone().slerp(heading, .64));

  for (const [i, side] of sides.entries()) {
    const leg = rig[side], sign = i ? -1 : 1;
    const thigh = body.clone().multiply(rotation(Z, sign * 8 * DEG)).multiply(rotation(X, -(29 + sign * (6 + 3 * drift)) * DEG));
    const shin = thigh.clone().multiply(rotation(X, (43 + sign * 5) * DEG));
    const foot = shin.clone().multiply(rotation(X, -9 * DEG));
    setWorld(leg.hip, thigh);
    setWorld(leg.knee, shin);
    setWorld(leg.foot, foot);
    setWorld(leg.toe, foot);
    frame.feet[side] = { planted: false, ankle: leg.foot.b.getWorldPosition(new Vector3()), kneeFlex: (43 + sign * 5) * DEG, yaw };
    if (!arms || plan.armSwing === false || plan.armSwing[side] === false) continue;
    const upper = body.clone().multiply(rotation(Z, sign * (24 + 3 * drift) * DEG)).multiply(rotation(X, -(13 + sign * 7) * DEG));
    carryArm(skeleton, side, leg.arm, upper);
    const lower = upper.clone().multiply(rotation(X, -(54 + sign * (8 - 3 * drift)) * DEG));
    setWorld(leg.forearm, lower);
    setWorld(leg.hand, lower.clone().multiply(rotation(X, 6 * DEG)));
  }
  pelvis.updateWorldMatrix(true, true);
  return { ...frame, pelvis: position, pelvisYaw: yaw, chestYaw: yaw, headYaw: yaw, gazeYaw: yaw,
    sway: 0, apa: 0, clearance: frame.feet.left.ankle.distanceTo(frame.feet.right.ankle) };
}
