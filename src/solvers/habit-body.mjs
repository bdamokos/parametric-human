// What the small habits share: directions of a body part, a look at a point near
// the body, and times. Metres and degrees.
import { Matrix4, Quaternion, Vector3 } from 'three';

export const DEG = Math.PI / 180;
export const vec = (x = 0, y = 0, z = 0) => Array.isArray(x) ? new Vector3(...x) : new Vector3(x, y, z);
export const clamp = (x, low = 0, high = 1) => Math.max(low, Math.min(high, x));
export const mix = (a, b, t) => a + (b - a) * t;
// From 0 to 1 between two seconds, without a jolt at either end.
export const ease = (t, from, to) => { const u = to > from ? clamp((t - from) / (to - from)) : +(t >= to); return u * u * u * (10 - 15 * u + 6 * u * u); };

const m = new Matrix4();
export const at = bone => vec().setFromMatrixPosition(bone.matrixWorld);
export const turnOf = bone => bone.getWorldQuaternion(new Quaternion());
// The turn that takes the figure's own directions (x to its left, y up, z ahead)
// in the bind pose to where a joint has them now.
export function facing({ skeleton, bones }, name) {
  const bind = new Quaternion();
  m.copy(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])]).invert().decompose(vec(), bind, vec());
  return turnOf(bones[name]).multiply(bind.invert());
}
export const eyesOf = ({ bones }) => at(bones.eye_l).lerp(at(bones.eye_r), .5);
// Pitch down and yaw to the left of a direction, in degrees.
export const angles = d => ({ pitch: -Math.asin(clamp(d.y / d.length(), -1, 1)) / DEG, yaw: Math.atan2(d.x, d.z) / DEG });

// A place of the hand in the space of a joint, from where it is in the world.
export function handIn({ bones }, frame, position, quaternion) {
  const joint = bones[frame];
  return { frame, position: joint.worldToLocal(position.clone()).toArray(), quaternion: turnOf(joint).invert().multiply(quaternion).toArray() };
}

// Turn the head by angles of its own and the eyes to a point that rides on a
// joint, as far as the shares say. What the figure looked at before keeps the rest.
export function lookAt(human, entry, { head = {}, point, frame, headShare = 0, eyeShare = 0 }) {
  if (!headShare && !eyeShare) return entry;
  const { joints = {}, gaze } = entry, known = gaze && (Array.isArray(gaze) || gaze.isVector3 ? { target: gaze } : gaze), free = !joints.head && !joints.neck;
  const own = joints.head ?? {}, neck = joints.neck ?? {};
  const turned = Object.fromEntries(['pitch', 'yaw', 'tilt'].map(key => [key, mix(own[key] ?? 0, (head[key] ?? 0) - (neck[key] ?? 0), headShare)]));
  const spot = () => {
    const there = human.bones[frame].localToWorld(vec(point));
    return known ? resolve(known.target).clone().lerp(there, eyeShare).toArray() : there.toArray();
  };
  return { ...entry, joints: { ...joints, head: turned }, gaze: { ...known, target: spot, weight: mix(known ? known.weight ?? (entry.eyes ? 0 : 1) : 0, 1, eyeShare),
    ...(known ? { headTarget: known.headTarget ?? resolve(known.target).toArray() } : {}), headWeight: known ? (known.headWeight ?? +free) * (1 - headShare) : 0 } };
}
const resolve = target => { const now = typeof target === 'function' ? target() : target; return Array.isArray(now) ? vec(now) : now; };
