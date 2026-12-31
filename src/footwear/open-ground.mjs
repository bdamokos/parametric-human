// What an open shoe stands on. A walk or a stance on steps, slopes or cobbles tells how each foot lies on them. The ankle
// of a bare foot is as high over its sole as on a level floor, so that is how far below the ankle the ground is.
import { MathUtils, Vector3 } from 'three';
import { Y } from '../shared/limb-rig.mjs';

const { smoothstep } = MathUtils;

/**
 * The plane under a foot, turned `up` and `level` far from the origin. `over` says how far straight up a point is from it.
 * The bare foot is `free` above it, and from 0 to 1 the shoe is `held` as low as the foot.
 */
function plane(up, level, free, held) {
  const over = ({ x, y, z }) => (up.x * x + up.y * y + up.z * z - level) / up.y;
  /** How far a shoe has to go down whose lowest point, seen from its `origin`, is `bottom` along `up`. */
  const down = (origin, bottom, hold = held) => {
    const gap = over(origin) + bottom / up.y;
    return gap > free ? (gap - free) * hold : Math.min(0, gap);
  };
  return { up, over, down };
}
export const flat = (floor, planted) => plane(Y, floor, 0, Number(planted));

/** Under a foot on real ground, with the bare ankle in the world and the `sole` of its leg. Nothing on a level floor. */
export function groundOf(foot, ankle, sole) {
  if (!foot?.normal || !sole) return undefined;
  const { normal, yaw, pitch, toeBend = 0, swing, clearance = 0, lift = 0 } = foot, up = normal.clone().applyAxisAngle(Y, -yaw);
  // A swinging shoe comes no closer to what is in its way than the walk lets the bare foot come.
  const away = swing > 0 ? smoothstep(Math.min(swing, 1 - swing), 0, .25) : smoothstep(lift, 0, .02), free = swing > 0 ? clearance * away : lift;
  return plane(up, up.dot(ankle) - sole(pitch, toeBend).height - free * up.y, free, 1 - away);
}
