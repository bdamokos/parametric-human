// The hands of somebody who waits: together in front, on the belly, behind the
// back, or with a phone. Each stance is solved once for a figure and kept as
// turns of its joints, so it goes along with every breath, sway and step.
import { Quaternion, Vector3 } from 'three';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';
import { createPhoneInteraction } from './phone-interaction.mjs';

// How far before the neck a phone is, as a share of the arm's length: closer
// than with nobody ahead.
const CLOSE = .6;
const v = (...xyz) => new Vector3(...xyz), mirror = v(-1, 1, 1);

// The hand below, for the left side: metres from the middle of the hips, and
// how far beyond the clothes there it lies.
const stances = {
  clasp: { x: .055, y: -.03, off: .035, palm: [-.1, -.1, -1], fingers: [-.75, -.65, .1], pole: [.3, -.3, -.12] },
  belly: { x: .05, y: .1, off: .04, palm: [-.1, -.3, -1], fingers: [-1, -.18, .05] },
  behind: { x: .05, y: .0, off: -.03, palm: [.1, -.1, -1], fingers: [-.55, -.84, 0], pole: [.3, -.35, -.2] },
};

// Both hands together, `under` against the body and the other one on it.
function together(human, kind, under, { trunk, hips, head }) {
  // Small arms and hands need smaller distances.
  const size = Math.min(1, head.high / 1.5), { bones, skeleton } = human, k = under === 'left' ? 1 : -1, hip = bones.pelvis.getWorldPosition(v()), { x, y, off, palm, fingers, pole } = stances[kind];
  const surface = kind === 'behind' ? hips.z - hips.r : kind === 'belly' ? trunk.z + trunk.r : hips.z + hips.r;
  const flip = (p, k) => (k < 0 ? p.multiply(mirror) : p), normal = v(...palm).normalize(), solve = (side, k, lift) => {
    const shoulder = bones['upperarm_' + side[0]].getWorldPosition(v()), out = size * lift * (kind === 'behind' ? 1 : -1);
    const position = flip(v(size * x, size * y, 0), k).add(hip).setZ(hip.z + surface + size * off).addScaledVector(flip(normal.clone(), k), out);
    solveHandChain(skeleton, side, { position, palmNormal: flip(normal.clone(), k), fingerDir: flip(v(...fingers), k).normalize(), grasp: { type: 'relaxed' }, ...pole && { elbowPole: flip(v(...pole), k).add(shoulder) } }, { spine: false });
  };
  solve(under, k, 0);
  solve(under === 'left' ? 'right' : 'left', -k, .034);
  for (const side of ['left', 'right']) solveFingerGrasp(skeleton, side, 'relaxed');
}

/**
 * Stances of `human` for a list of waits. Comes back as `pose(wait)`, called on
 * the posed figure. `phone` is a phone as from `createPhone`, or null.
 */
export function createWaitingHands(human, outline, waits, { phone = null, seed = 0 } = {}) {
  const arms = [];
  for (const side of ['l', 'r']) human.bones['clavicle_' + side].traverse(bone => { if (bone.isBone) arms.push(bone); });
  const kept = new Map(), key = ({ kind, side }) => kind + side, upright = { surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } };
  for (const wait of waits) {
    if (kept.has(key(wait)) || wait.kind === 'phone' && !phone) continue;
    human.setPose(upright);
    let centre;
    if (wait.kind === 'phone') ({ centre } = createPhoneInteraction(human, phone, { seed, hand: wait.side, mode: 'read', distance: CLOSE }).sample(0, { pose: upright }));
    else {
      human.root.updateMatrixWorld(true);
      together(human, wait.kind, wait.side, outline);
    }
    kept.set(key(wait), { turns: arms.map(bone => bone.quaternion.clone()), centre: centre?.clone() });
  }
  if (phone) phone.root.visible = false;
  return {
    // Where the eyes find the phone, seen from the place of the figure.
    phoneAt: wait => wait && kept.get(key(wait))?.centre,
    pose(wait) {
      const stance = wait && kept.get(key(wait));
      if (phone) phone.root.visible = Boolean(stance?.centre) && wait.weight > .3;
      if (!stance) return;
      arms.forEach((bone, i) => bone.quaternion.slerp(stance.turns[i], wait.weight));
      human.root.updateMatrixWorld(true);
    },
  };
}
