import { MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { DEG, X, Y, Z, finite, turn, worldPoint, worldRotation } from './math.mjs';

// People do not look along the axis of the pupil. The fovea lies off centre, so
// the line of sight runs towards the nose from it, by angle kappa. Gharaee et
// al. (2015) measured 5.0 ± 1.4° in 977 adults, on an instrument that reads a
// little high. Every yaw and pitch here is that of the line of sight.
const { eyeAim, kappa } = contract.pose;

// Yaw is positive to the figure's left and pitch is positive downwards, in radians.
export function aimAngles(direction) {
  const d = direction.clone().normalize();
  return { yaw: Math.atan2(d.x, d.z), pitch: -Math.asin(MathUtils.clamp(d.y, -1, 1)) };
}

export function gazeOf(entry) {
  const { gaze } = entry;
  if (gaze == null) return null;
  const { target, headShare = 1, headTarget = target, weight, headWeight, headOffset, eyeOffset, steady = 0, line } = Array.isArray(gaze) || gaze.isVector3 ? { target: gaze } : gaze;
  const [point, headPoint] = [target, headTarget].map(p => p?.isVector3 ? p.clone() : new Vector3().fromArray(p ?? []));
  for (const p of [point, headPoint]) [p.x, p.y, p.z].forEach(v => finite(v, 'gaze target'));
  for (const [name, share] of Object.entries({ headShare, weight: weight ?? 1, headWeight: headWeight ?? 1, steady })) {
    if (!(share >= 0 && share <= 1)) throw new RangeError('Expected ' + name + ' from 0 to 1');
  }
  return { target: point, headTarget: headPoint, headShare, weight, headWeight, headOffset, eyeOffset, steady, line };
}

// Eye angles that keep their sight line while the head turns from one frame to
// another. Beyond a glance the eyes give in and travel with it. `line` names
// the sight line itself where the eyes were on it before an earlier turn.
export function steadyEyes({ yaw = 0, pitch = 0 } = {}, from, to, share, line) {
  const look = ({ yaw = 0, pitch = 0 }) => Z.clone().applyQuaternion(turn(Y, yaw * DEG).multiply(turn(X, pitch * DEG)));
  const ahead = line ? look(line) : look({ yaw, pitch }).applyQuaternion(from);
  const next = aimAngles(ahead.applyQuaternion(to.clone().invert()));
  const hold = x => share * 20 * x / Math.hypot(20, x);
  return { yaw: yaw + hold(next.yaw / DEG - yaw), pitch: pitch + hold(next.pitch / DEG - pitch) };
}

// Eyeball aiming about the two gaze pivots. Create it in the bind pose, with
// the root untransformed. Returns null for a figure without pivots.
// `squint` turns one eye away from the other, in degrees, as { l: { yaw, pitch } }.
export function createGazeDriver({ bones, squint = {} }) {
  const { head, eye_l, eye_r } = bones;
  if (!head || !eye_l || !eye_r) return null;
  const headBind = worldRotation(head), toHead = headBind.clone().invert();
  const pivots = Object.entries({ l: eye_l, r: eye_r }).map(([side, bone]) => {
    const bind = worldRotation(bone);
    const ahead = new Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(bind).normalize(), Z).multiply(bind);
    // The pupil sits this far towards the temple while the eye looks ahead.
    ahead.premultiply(turn(Y, (side === 'l' ? kappa : -kappa) * DEG));
    if (squint[side]) ahead.premultiply(turn(Y, (squint[side].yaw ?? 0) * DEG).multiply(turn(X, (squint[side].pitch ?? 0) * DEG)));
    return { side, bone, ahead, rest: bone.quaternion.clone() };
  });

  function set(pivot, yaw, pitch) {
    const y = MathUtils.clamp(yaw, -eyeAim.yaw * DEG, eyeAim.yaw * DEG);
    const p = MathUtils.clamp(pitch, -eyeAim.up * DEG, eyeAim.down * DEG);
    pivot.bone.quaternion.copy(toHead).multiply(turn(Y, y)).multiply(turn(X, p)).multiply(pivot.ahead).normalize();
    pivot.bone.updateMatrixWorld(true);
    return { yaw: y / DEG, pitch: p / DEG, reached: Math.abs(y - yaw) < 1e-9 && Math.abs(p - pitch) < 1e-9 };
  }

  const each = solve => Object.fromEntries(pivots.map(pivot => [pivot.side, solve(pivot)]));
  return {
    reset() {
      for (const { bone, rest } of pivots) bone.quaternion.copy(rest);
    },
    setAngles({ yaw = 0, pitch = 0 }) {
      finite(yaw, 'eye yaw');
      finite(pitch, 'eye pitch');
      return each(pivot => set(pivot, yaw * DEG, pitch * DEG));
    },
    // With angles, the eyes stop part way from there to the target. With an offset, they look past it.
    lookAt(target, { angles: { yaw: fromYaw = 0, pitch: fromPitch = 0 } = {}, offset: { yaw: pastYaw = 0, pitch: pastPitch = 0 } = {}, weight = 1 } = {}) {
      finite(pastYaw, 'eye yaw');
      finite(pastPitch, 'eye pitch');
      const toBody = worldRotation(head).multiply(toHead).invert();
      return each(pivot => {
        const { yaw, pitch } = aimAngles(target.clone().sub(worldPoint(pivot.bone)).applyQuaternion(toBody));
        return set(pivot, fromYaw * DEG + weight * (yaw + (pastYaw - fromYaw) * DEG), fromPitch * DEG + weight * (pitch + (pastPitch - fromPitch) * DEG));
      });
    },
  };
}
