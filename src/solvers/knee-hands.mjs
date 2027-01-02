// Hands on crossed legs: over the upper knee and the shin that lies across, or both
// on the upper knee, one on the back of the other. The palm lies on top and the
// fingers bend down round the leg, each until it touches the cloth. The contact is
// that of touch.mjs, read off as joint angles, so the pose needs no solver afterwards.
import { Quaternion, Vector3 } from 'three';
import { handSkin } from '../shared/hand-contact.mjs';
import { handModel, namedAngles } from '../shared/hand-model.mjs';
import { createArmReader } from './standing-hands.mjs';
import { createTouch } from './touch.mjs';
import { GRIPS } from './touch-grips.mjs';

const v = (...a) => new Vector3(...a), signOf = side => side === 'left' ? 1 : -1;
const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, spread });

// A hand that hangs over something round, before it meets it. The little finger
// is bent the most, and the thumb lies loose beside the palm.
const DRAPED = { ...GRIPS.palm, loose: 2.2, turn: 24, wide: .03, lie: ['index', 'middle', 'ring', 'pinky'].flatMap(name => [{ patch: name + '.distal.pad', weight: 1 }, { patch: name + '.middle.pad', weight: .6 }]),
  angles: { index: finger(24, 30, 15, 3), middle: finger(27, 33, 17, 0), ring: finger(30, 36, 18, -3), pinky: finger(32, 38, 19, -8), thumb: { abduct: 2, flex: 0, roll: 6, mcp: 8, ip: 12 } } };
// An arm out of the way of the other hand.
const aside = s => ({ ['shoulder_' + s]: { raise: -25, abduct: 30 }, ['elbow_' + s]: { flex: 30 } });

// `spots` says for each hand where its palm lies, as { bone, to, share, along }: how
// far down the leg from one joint to the next, and where the fingers point, seen
// from the figure: to its left, up and ahead. `front` moves the palm from the top
// towards the front. 'hand' is the back of the hand before.
// Returns the pose with the joints and the fingers of those arms, and whether all
// of them got there. `bare` is false where the clothes have no skin under them, as
// those of the young: a hand has nothing to feel for there.
export function layHands(human, pose, spots, { scale, yaw = 0 }) {
  const { bones, skeleton } = human;
  // A stand-in without the skin of its fingers keeps its hands in the lap.
  if (!Object.keys(spots).every(side => handSkin(skeleton, side)?.members.every(list => list.length))) return { reached: false, pose };
  const touch = createTouch(human), read = createArmReader(skeleton), facing = new Quaternion().setFromAxisAngle(v(0, 1, 0), yaw);
  const bind = name => { const p = v(), q = new Quaternion(); skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert().decompose(p, q, v()); return { p, q }; };
  human.setPose(pose);
  human.root.updateMatrixWorld(true);
  const wanted = Object.entries(spots).map(([hand, spot]) => {
    if (spot === 'hand') return { hand, place: 'middle.proximal.back', using: 'clasp', nod: false };
    const { bone, to, share, along, front = 0 } = spot;
    // From the room to the leg as it hangs in the bind pose, where a touch looks for its place.
    const { p, q } = bind(bone), back = q.clone().multiply(bones[bone].getWorldQuaternion(new Quaternion()).invert());
    const line = bones[to].getWorldPosition(v()).sub(bones[bone].getWorldPosition(v())).normalize(), up = v(0, 1, front).normalize().applyQuaternion(facing);
    up.addScaledVector(line, -line.dot(up)).normalize().applyQuaternion(back);
    // A thin shin lies further below that place than a touch looks.
    const [place] = [.065, .04].map(out => p.clone().lerp(bind(to).p, share).addScaledVector(up, out * scale)).sort((a, b) => !touch.skinAt(a) - !touch.skinAt(b)), way = v(...along).applyQuaternion(facing).applyQuaternion(back);
    return { hand, place: place.toArray(), using: DRAPED, along: [signOf(hand) * way.x, way.y, way.z], nod: false };
  });
  if (wanted.some(({ place }) => Array.isArray(place) && !touch.skinAt(v(...place)))) return { reached: false, bare: false, pose };
  let entry = { ...pose, joints: { ...pose.joints, ...wanted.length > 1 && aside(wanted[1].hand[0]) } }, reached = true;
  const joints = {}, fingers = {};
  for (const wish of wanted) {
    const s = wish.hand[0], held = touch.hold(wish, { pose: entry, rounds: 2 });
    human.setPose(held.pose);
    human.root.updateMatrixWorld(true);
    Object.assign(joints, read(s));
    fingers[wish.hand] = namedAngles(handModel(skeleton, wish.hand), held.spec.digits);
    reached &&= held.reached;
    // The next hand meets this one where it lies.
    entry = { ...pose, joints: { ...pose.joints, ...joints }, fingers: { ...pose.fingers, ...fingers } };
  }
  return { reached, pose: entry };
}

// Which hand goes where. The upper knee lies on the side of the lower leg, or far out
// on its own.
export function spotsOn({ over, under }, across, vary, skirt) {
  const upper = over[0], out = signOf(over);
  if (across) return {
    [over]: { bone: 'thigh_' + upper, to: 'calf_' + upper, share: vary(23, .92, .01, .9, .94), along: [.1 * out, 0, .8], front: -.3 },
    [under]: { bone: 'calf_' + upper, to: 'foot_' + upper, share: vary(24, .48, .03, .42, .54), along: [.5 * out, 0, 1], front: .6 },
  };
  // On a skirt a little towards the front, where the fingers bend down round the knee. Right on top
  // they can lie flat on it, and the other hand finds no hold on them but the tips of its own.
  return {
    [under]: { bone: 'thigh_' + upper, to: 'calf_' + upper, share: vary(26, .92, .02, .88, .95), along: [.55 * out, 0, .8], front: skirt ? .25 : 0 },
    [over]: 'hand',
  };
}
