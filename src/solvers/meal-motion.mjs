import { Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, positive } from './vectors.mjs';

const down = new Vector3(0, -1, 0);

// Y points back along the handle from the working end. Keep the bowl
// facing up as the hand moves in from the side.
function utensil(x, y, z) {
  const shaft = new Vector3(x, y, z).normalize();
  const across = shaft.clone().cross(down).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(across, shaft, across.clone().cross(shaft)));
}

export function mealPath(motion, hand, ease) {
  const s = hand === 'right' ? -1 : 1;
  if (motion.type === 'cut') {
    const duration = positive(motion.seconds ?? 2.4, 'seconds');
    const knife = utensil(s * .53, .59, -.64), fork = utensil(-s * .58, .74, -.33);
    return {
      // Include both ends of each stroke. At the middle of the action
      // the knife crosses its starting point, well inside the reach limit.
      duration, checkpoints: [0, ...[1, 3, 5, 6, 7, 9, 11].map(i => duration * i / 12), duration],
      at(t) {
        const u = clamp(t / duration, 0, 1);
        const load = ease(u / .18) * ease((1 - u) / .16);
        const stroke = Math.sin(6 * Math.PI * u) * load;
        return { rotation: knife, offset: new Vector3(s * .021, .044 - .028 * load, .032 * stroke),
          support: { rotation: fork, offset: new Vector3(-s * .022, .027 - .019 * ease(u / .13), -.004) },
          effort: .65 * load, stroke, load };
      },
    };
  }
  const { handheld } = motion;
  const lift = 1.17, bite = .61, chew = 3.09, duration = lift + bite + chew;
  const start = handheld ? new Quaternion() : utensil(s * .75, .51, -.18);
  const end = handheld ? new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -1.02)
    : utensil(s * .6, -.08, .85);
  const rest = new Vector3(s * .035, handheld ? .176 : .054, 0);
  return {
    duration, checkpoints: [0, .35, .68, .94, lift, lift + bite, lift + bite + .35, lift + bite + .7, duration],
    at(t) {
      const travel = ease(t / lift) * ease((lift + bite + 1.09 - t) / 1.09);
      const ready = ease(t / (lift - .12)) * ease((lift + bite + .69 - t) / .69);
      const open = ease((t - .39) / .64) * ease((lift + bite - t) / .32);
      const eaten = ease((t - lift - .25) / .25);
      const cycles = clamp((t - lift - bite) / chew, 0, 1);
      const pulse = Math.sin(4 * Math.PI * cycles) ** 2 * (1 - .45 * cycles);
      const rotation = start.clone().slerp(end, travel);
      if (handheld) rotation.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -.55 * s * travel));
      const offset = rest.clone().multiplyScalar(1 - travel);
      const arc = 4 * travel * (1 - travel);
      offset.add(new Vector3(s * .049 * arc, .081 * arc, .046 * arc));
      return { approach: travel, ready, openJaw: open, pulse, eaten, rotation, offset, handheld };
    },
  };
}

export function eating(entry, move) {
  const { openJaw, ready, pulse } = move;
  entry.gaze.headWeight *= 1 - ready;
  entry.gaze.weight *= 1 - ready;
  entry.joints.spine.lean += 6 * ready;
  entry.joints.head = { ...entry.joints.head, pitch: ready * 9 + pulse * 1.6 };
  entry.morphs = { ...entry.morphs, jaw_open: .61 * openJaw + .23 * pulse,
    expr_lip_seal: .9 * move.eaten, expr_lip_part: .25 * openJaw, expr_cheek_puff_l: .18 * pulse };
}

export function meetBite(p, move, lips) {
  const { lower, upper } = lips();
  const point = lower.lerp(upper, .5);
  if (move.handheld) point.sub(new Vector3(0, .133, 0).applyQuaternion(move.rotation));
  point.z -= move.handheld ? .003 : .015;
  p.sub(move.offset).lerp(point, move.approach).add(move.offset);
}
