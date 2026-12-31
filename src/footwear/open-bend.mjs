// How open shoes give at the ball when toes bend back, so that the front of the sole stays flat on the floor under a
// raised heel. Shoes are cut and sewn as if the foot stood flat: its skin is straightened for that, and whatever has
// been built is bent afterwards.
import { MathUtils, Vector3 } from 'three';

// Half of the length of sole that takes the bend, in metres.
const HALF = .024;

/** The bend of a shoe by `angle`, which turns whatever lies ahead of the joint of the toes just as the bones turn the toes. Nothing for a shoe that is flat. */
export function bendOf({ joint, scale }, seat, angle) {
  if (!(angle > 1e-4)) return undefined;
  const half = HALF * scale, start = joint.z - half, level = joint.y + seat(joint.z), radius = half / Math.tan(angle / 2), centre = level + radius, c = Math.cos(angle), s = Math.sin(angle);
  return {
    angle,
    /** How far the sole turns at `z` of the straight shoe. */
    turn: z => angle * MathUtils.clamp((z - start) / (2 * half), 0, 1),
    /** Bend a point of the straight shoe. Returns how far whatever is there turns. */
    on(p) {
      const z = p.z - start, up = p.y - level, ahead = p.z - joint.z;
      if (z <= 0) return 0;
      if (ahead >= half) {
        p.y = level + up * c + ahead * s;
        p.z = joint.z + ahead * c - up * s;
        return angle;
      }
      const turn = angle * z / (2 * half), far = Math.max(.2 * radius, radius - up);
      p.y = centre - far * Math.cos(turn);
      p.z = start + far * Math.sin(turn);
      return turn;
    },
    /** Where a point of the bent foot is in the straight shoe. */
    off(p) {
      const z = p.z - start, up = p.y - level, ahead = p.z - joint.z, along = ahead * c + up * s;
      if (along >= half) {
        p.y = level + up * c - ahead * s;
        p.z = joint.z + along;
      } else if (z > 0 && p.y < centre) {
        p.z = start + 2 * half * Math.atan2(z, centre - p.y) / angle;
        p.y = centre - Math.hypot(z, centre - p.y);
      }
      return p;
    },
  };
}

// Two bones alone fold the skin at the ball, which then bulges up to 14 mm out of the bent foot below and caves in above.
// This moves skin at rest so that the bones carry it onto the bend. `toe` says from 0 to 1 how far a point goes with the toes.
const bare = () => 0;
export const bends = ({ joint, scale }, z, toe) => z > joint.z + HALF * scale ? toe < 1 : z > joint.z - HALF * scale || toe > 0;
export function skinBend(last, angle) {
  const bend = bendOf(last, bare, angle), { y, z } = last.joint, c = Math.cos(angle) - 1, s = Math.sin(angle);
  /** Moves the point `p` and returns how far its normal turns. */
  return bend && ((p, toe) => {
    const turn = bend.on(p), up = p.y - y, ahead = p.z - z, a = 1 + toe * c, b = toe * s, size = a * a + b * b;
    p.y = y + (up * a - ahead * b) / size;
    p.z = z + (ahead * a + up * b) / size;
    return turn - Math.atan2(b, a);
  });
}

const X = new Vector3(1, 0, 0), p = new Vector3(), n = new Vector3();
/** Bend the vertices of a mesh with their normals. */
export function bendMesh({ attributes: { position, normal } }, bend) {
  for (let i = 0; i < position.count; i++) {
    const turn = bend.on(p.fromBufferAttribute(position, i));
    if (!turn) continue;
    position.setXYZ(i, p.x, p.y, p.z);
    n.fromBufferAttribute(normal, i).applyAxisAngle(X, -turn);
    normal.setXYZ(i, n.x, n.y, n.z);
  }
}
