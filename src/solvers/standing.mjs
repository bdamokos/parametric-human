// Move the pelvis over two feet that stay where they are. Closed form, so a
// frame needs nothing but its own numbers. Controls as in the pose bridge:
// lengths in metres, angles in degrees, +X left, +Z forward.
import { atan2, cos, length, sin } from './exact-math.mjs';

const degrees = 180 / Math.PI;
const straight = { thigh: .49, shank: .51 };

// A pelvis-frame offset after `trunk` controls { lean, twist, side }.
function tilt([x, y, z], { lean = 0, twist = 0, side = 0 }) {
  const s = sin(-side / degrees), c = cos(side / degrees), x1 = x * c - y * s, y1 = x * s + y * c;
  const st = sin(twist / degrees), ct = cos(twist / degrees), x2 = x1 * ct + z * st, z2 = z * ct - x1 * st;
  const sl = sin(lean / degrees), cl = cos(lean / degrees);
  return [x2, y1 * cl - z2 * sl, y1 * sl + z2 * cl];
}

// `legs` comes from measureLegs, or is a bare length: then the knees stay
// straight and the pelvis level. `ease` is how far, in metres, the pelvis
// stays below the height that would lock a knee. `apart` is how far the left
// foot stands ahead of the right one.
export function solveStanding(legs, { x = 0, z = 0, pelvis = {}, ease = 0, apart = 0 } = {}) {
  const measured = typeof legs === 'object';
  const parts = [['l', 1], ['r', -1]].map(([name, sign]) => {
    const { thigh, shank } = measured ? legs : { thigh: straight.thigh * legs, shank: straight.shank * legs };
    let dx = x, dy = 0, dz = z - sign * apart / 2;
    if (measured) {
      const hip = legs.hips[name], moved = tilt(hip, pelvis);
      dx += moved[0] - hip[0];
      dy = moved[1] - hip[1];
      dz += moved[2] - hip[2];
    }
    const reach = thigh + shank, across = dx * dx + dz * dz;
    // Written so that nothing is lost for tiny offsets.
    return { name, sign, thigh, shank, reach, dx, dz, dy, top: -across / (reach + Math.sqrt(reach * reach - across)) - dy };
  });
  const [a, b] = parts, gap = a.top - b.top;
  const y = measured ? (a.top + b.top - Math.sqrt(gap * gap + 4 * ease * ease)) / 2 : a.top;
  const joints = {};
  for (const { name, sign, thigh, shank, reach, dx, dz, dy } of parts) {
    // From the hip to its ankle.
    const down = reach + y + dy, plane = length(dx, down), span = dx * dx + dz * dz + down * down;
    const half = Math.sqrt(Math.max(0, measured ? (reach * reach - span) / (4 * thigh * shank) : 0));
    const bend = 2 * atan2(half, Math.sqrt(1 - half * half));
    const swing = atan2(-dz, plane) + atan2(shank * sin(bend), thigh + shank * cos(bend));
    const open = atan2(-dx, down) * degrees * sign;
    joints['hip_' + name] = { abduct: open, raise: swing * degrees };
    joints['knee_' + name] = { flex: bend * degrees };
    joints['ankle_' + name] = { flex: (swing - bend) * degrees, invert: open };
  }
  return { y, joints };
}
