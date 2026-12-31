// The head on a loose fist, with the elbow on top of a backrest. The fist lies where it
// fits the temple, and the head tilts until that leaves the elbow on the cushion.
import { Vector3 } from 'three';
import { createTouch } from './touch.mjs';

const { abs, max, min, sqrt } = Math, v = (...a) => new Vector3(...a);
const MOST = 24, LEAST = 3;

// How low the arm and its sleeve reach around the elbow.
function lowest(human, at, near) {
  const p = v();
  let low = at.y;
  human.root.traverse(mesh => {
    if (!mesh.isMesh || !mesh.visible) return;
    for (let i = 0, { count } = mesh.geometry.attributes.position; i < count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (p.y < low && p.distanceTo(at) < near) low = p.y;
    }
  });
  return low;
}

// `top` is a point on the front edge of the top of the backrest and `across` its direction to
// the side of the arm, both in the room. `give` is how far the cushion yields to the elbow.
// Changes the head and the lean of the trunk in `pose`. Returns the pose with the hand in it,
// and whether it is `reached`.
export function propHead(human, pose, { side, top, across, give, scale, yaw = 9 }) {
  const name = side === 'left' ? 'l' : 'r', sign = name === 'l' ? 1 : -1, { bones } = human, touch = createTouch(human), { head, spine } = pose.joints;
  const at = joint => v().setFromMatrixPosition(bones[joint + name].matrixWorld), show = entry => { human.setPose(entry); human.root.updateMatrixWorld(true); };
  Object.assign(head, { yaw: sign * yaw, tilt: sign * 15 });
  let lean = 6, thick = .06 * scale, fist, held, last, off;
  spine.side += sign * lean;
  for (let pass = 0; pass < 12; pass++) {
    show(pose);
    // The fist at the temple, wherever that leaves the elbow.
    if (pass < 2) fist = touch.hold({ hand: side, place: 'temple', using: 'knuckles', along: [0, 0, 1], offset: [.016, .006], nod: false }, { pose, rounds: 2 }).spec;
    show(pose);
    // The same with the elbow over the backrest. How high it is depends on where the head is.
    const shoulder = at('upperarm_'), upper = shoulder.distanceTo(at('lowerarm_')), goal = v(top.x, top.y + thick, top.z);
    goal.addScaledVector(across, shoulder.clone().sub(goal).dot(across));
    goal.addScaledVector(across, sqrt(max(.01, upper ** 2 - goal.distanceToSquared(shoulder))));
    const { position, quaternion, digits, frame } = fist, elbow = bones.spine_03.worldToLocal(goal.clone()).toArray();
    held = touch.hold({ hand: side, place: { frame, position, quaternion, digits, elbow, fixed: true }, nod: false }, { pose, rounds: 1 });
    show(held.pose);
    // It sinks into the cushion a little.
    const bend = at('lowerarm_'), tilt = sign * head.tilt;
    if (pass < 3) thick = bend.y - lowest(human, bend, .07 * scale) - .25 * give;
    off = bend.y - top.y - thick;
    if (pass > 1 && abs(off) < .002) break;
    // The head tilts first. Past what a neck does at ease the trunk leans, too.
    const slope = last && abs(last.tilt - tilt) > .05 ? max(-.01, min(-.002, (off - last.off) / (tilt - last.tilt))) : -.004, next = max(LEAST, min(MOST, tilt - off / slope));
    last = { off, tilt };
    if (next === tilt) {
      const more = max(-2, min(14, lean + (off > 0 ? 4 : -4)));
      if (more === lean) break;
      spine.side += sign * (more - lean);
      lean = more;
      last = null;
    }
    head.tilt = sign * next;
  }
  return { pose: held.pose, reached: held.reached && abs(off) < .01 };
}
