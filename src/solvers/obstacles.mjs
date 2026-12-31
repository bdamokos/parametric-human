// Walls, rails and furniture close to somebody who loses the balance: feet keep clear of them, and hands go there.
// Only a scene that has some needs this. The rest of a recovery: recovery.mjs. Method and sources: docs/recovery.md.
import { measureArms } from './push-plan.mjs';
import { keepOff, placeHands } from './recovery-hands.mjs';
import { beside, blocked, clearFoot, readRoom, wayOut } from './recovery-room.mjs';

/**
 * Reads what stands around for the `obstacles` of `planBalanceRecovery()`: walls and rails `{ from, to }`, round things
 * `{ x, z, radius }` and square ones `{ x, z, size: [w, d], yaw }`, each with the `height` of its top, and `rail: true` for one that a hand can close on.
 */
export function readObstacles(list) {
  const room = readRoom(list);
  return Object.freeze({
    clearFoot: (p, ahead, from) => clearFoot(room, p, ahead, from),
    wayOut: (p, from) => wayOut(room, p, from),
    blocked: path => blocked(room, path),
    begin: state => beside(room, state),
    // The shoulders of somebody who stands: how far each is from the middle, how high, and how long the arms are to the palm.
    arms(skeleton, rig, gives) {
      const { half, upper, fore, links } = measureArms(skeleton, rig);
      return { half, reach: upper + fore + .05, gives, height: rig.left.height + rig.legLength + links.reduce((sum, [y]) => sum + y, 0) };
    },
    tell: (hands, floor) => hands.map(({ side, from, touch, leave, at, y, out, way }) => ({ side, from, touch, leave, at: { x: at[0], y: y + (floor?.height(at[0], at[1]) ?? 0), z: at[1] }, out: { x: out[0], z: out[1] }, way })),
    pose(skeleton, { hands }, t, yaw, body) { placeHands(skeleton, { hands }, t, yaw); keepOff(skeleton, { room, hands }, t, body); },
  });
}
