// Sight lines through the pose bridge's spine, neck and head rotations.
// Subtracting Euler angles loses the tilt and is noticeably off for a target
// above and to one side. Degrees, yaw to the figure's left and pitch down.
import { atan2, cos, length, sin } from './exact-math.mjs';
const degrees = 180 / Math.PI;
function rotate(v, i, j, angle) {
  const c = cos(angle / degrees), s = sin(angle / degrees), first = c * v[i] - s * v[j];
  v[j] = s * v[i] + c * v[j];
  v[i] = first;
}
const both = ({ head = {}, neck = {} }, key) => (head[key] ?? 0) + (neck[key] ?? 0);

const vector = ({ yaw = 0, pitch = 0 }) => {
  const y = yaw / degrees, p = pitch / degrees;
  return [cos(p) * sin(y), -sin(p), cos(p) * cos(y)];
};
const angles = v => ({ yaw: degrees * atan2(v[0], v[2]), pitch: -degrees * atan2(v[1], length(v[0], v[2])) });

// Direction in the body's frame to eye angles relative to the head.
export function throughHead(joints = {}, direction) {
  const { spine = {} } = joints, v = vector(direction);
  rotate(v, 1, 2, -(spine.lean ?? 0));
  rotate(v, 2, 0, -(spine.twist ?? 0));
  rotate(v, 0, 1, spine.side ?? 0);
  rotate(v, 1, 2, -both(joints, 'pitch'));
  rotate(v, 2, 0, -both(joints, 'yaw'));
  rotate(v, 0, 1, both(joints, 'tilt'));
  return angles(v);
}

// Eye angles relative to the head to a direction in the body's frame.
export function sight(joints = {}, eyes) {
  const { spine = {} } = joints, v = vector(eyes);
  rotate(v, 0, 1, -both(joints, 'tilt'));
  rotate(v, 2, 0, both(joints, 'yaw'));
  rotate(v, 1, 2, both(joints, 'pitch'));
  rotate(v, 0, 1, -(spine.side ?? 0));
  rotate(v, 2, 0, spine.twist ?? 0);
  rotate(v, 1, 2, spine.lean ?? 0);
  return angles(v);
}
