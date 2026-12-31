// Fixed contacts for carried objects. Fit the skin in the object's frame
// once, then follow that frame with the shoulder, elbow and wrist.
import { Quaternion, Vector3 } from 'three';
import { handSkin } from '../shared/hand-contact.mjs';
import { anglesOf, DIGITS, handModel } from '../shared/hand-model.mjs';
import { closeFist, closeHand, handTurn, rod } from './control-grip.mjs';
import { preparedWrap } from './handshapes.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { lend } from './loan.mjs';
import { X, Z, rotation, setWorld, rigFor, sides } from './locomotion-rig.mjs';
import { sign } from './footstep-plan.mjs';

export const at = b => b.getWorldPosition(new Vector3());
export const pair = read => ({ left: read('left'), right: read('right') });

export function dimensions(skeleton) {
  const rig = rigFor(skeleton);
  const rest = link => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(link.b)].clone().invert()).multiplyScalar(rig.scale);
  const shoulder = rest(rig.left.arm), hip = rest(rig.left.hip);
  const arm = Math.min(...sides.map(side => (rig[side].forearm.b.position.length() + rig[side].hand.b.position.length()) * rig.scale));
  const chest = rig.spine[2];
  const offset = shoulder.clone().sub(rest(chest)).setX(0).applyQuaternion(chest.q.clone().invert());
  const shoulders = () => at(chest.b).add(offset.clone().applyQuaternion(chest.b.getWorldQuaternion(new Quaternion())));
  return { rig, arm, shoulders, span: Math.abs(shoulder.x), trunk: shoulder.y - hip.y, length: rig.legLength };
}

export function checkTime(skeleton, plan, seconds) {
  if (!Number.isFinite(seconds)) throw TypeError('Expected time in seconds');
  if (rigFor(skeleton) !== plan.rig) throw RangeError('Plan the movement for this skeleton at its current scale');
}

// Place the midpoint between the hip joints. The pelvis origin itself
// can be several centimetres higher, and travels as the pelvis tips.
export function setHips(rig, center, turn) {
  const bone = rig.pelvis.b;
  const offset = rig.left.offset.clone().lerp(rig.right.offset, .5).applyQuaternion(turn);
  const pelvis = center.clone().sub(offset);
  bone.position.copy(bone.parent.worldToLocal(pelvis.clone()));
  setWorld(rig.pelvis, turn);
  return pelvis;
}

export function setTrunk(rig, facing, pelvisTurn, lean, look) {
  const chest = facing.clone().multiply(rotation(X, lean));
  rig.spine.forEach((link, i) => setWorld(link, pelvisTurn.clone().slerp(chest, (i + 1) / rig.spine.length)));
  if (rig.neck) setWorld(rig.neck, facing.clone().multiply(rotation(X, (lean + look) / 2)));
  if (rig.head) setWorld(rig.head, facing.clone().multiply(rotation(X, look)));
  rig.pelvis.b.updateWorldMatrix(true, true);
}

// Orient a crossbar along X or the wall of a carton along the YZ plane.
// The grip can later turn as a unit about the bar or the face normal.
export function fitHand(rig, side, radius) {
  const { skeleton } = rig.pelvis, model = handModel(skeleton, side);
  if (!model.complete) throw RangeError('This grip needs articulated fingers');
  const scale = rig.scale, palm = model.bind.middle_01.p.length() * scale;
  const across = !!radius, k = sign(side);
  const turn = handTurn(model, Z, across ? [0, -1, 0] : [-k, 0, 0]);
  const position = across ? new Vector3(0, radius + .22 * palm, -.87 * palm) : new Vector3(k * .22 * palm, 0, -.62 * palm);
  const curl = { mcp: 62, pip: 85, dip: 50 };
  const values = across ? preparedWrap(model, radius / scale) ?? anglesOf(model, {
    index: curl, middle: curl, ring: curl, pinky: curl, thumb: { abduct: 32, flex: 15, roll: 22, mcp: 21, ip: 30 },
  }) : anglesOf(model, { index: { spread: 5 }, ring: { spread: -4 }, pinky: { spread: -9 }, thumb: { abduct: 27, flex: -10, roll: 7 } }, model.rest.map(() => 0));
  const skin = handSkin(skeleton, side);
  // A joint-only skeleton has no palm surface to fit.
  if (!skin?.members.every(ids => ids.length)) return { position, turn, values, contacts: [] };
  const solid = across ? rod([-.08, 0, 0], [.08, 0, 0], radius) : (p, normal) => {
    normal.set(k, 0, 0);
    return k * p.x;
  };
  const pads = ['index.pad', 'middle.pad', 'ring.pad', 'pinky.pad'];
  // The heel and outer edge support a flat side. The hollow at the centre
  // of a palm need not touch the cardboard to keep a firm grip.
  const patches = across ? ['palm', ...pads, 'thumb.pad'] : ['palm@.32,.42', 'palm@.45,-.65', ...pads];
  const fitted = (across ? closeFist : closeHand)(skin, { position, turn, values, scale, solids: [solid], hold: { shift: .01, turn: .065 },
    touches: patches.map(patch => ({ patch, solid, weight: patch.startsWith('palm') ? .4 : .12, face: .05 })) });
  if (!across) {
    const point = new Vector3(), sample = new Vector3();
    let gap = Infinity;
    for (const i of skin.members[DIGITS.length]) {
      sample.fromArray(skin.posed, 3 * i).multiplyScalar(scale).applyQuaternion(fitted.turn).add(fitted.position);
      if (k * sample.x < gap) { gap = k * sample.x; point.copy(sample); }
    }
    fitted.contacts.push({ patch: 'palm', point, gap });
  }
  return fitted;
}

// Keep the elbow on the same side of the reach circle for the whole
// movement. Searching for the easiest elbow afresh can flip between poses.
export function hold(rig, side, fit, center, turn, pole, force) {
  const { skeleton } = rig.pelvis, model = handModel(skeleton, side);
  const chain = [rig[side].arm.b.parent.parent, rig[side].arm.b.parent, ...model.hinges.map(h => h.bone)];
  const free = chain.map(b => b.quaternion.clone());
  const position = fit.position.clone().applyQuaternion(turn).add(center);
  const quaternion = turn.clone().multiply(fit.turn);
  const arm = solveHandChain(skeleton, side, { position, quaternion, elbowPole: pole, elbowFixed: true, force }, { spine: false });
  model.apply(fit.values);
  model.hand.updateWorldMatrix(true, true);
  lend(skeleton, chain, free);
  // Return the frame the hand actually reached, including any wrist limit.
  const orientation = arm.quaternion.clone().multiply(fit.turn.clone().invert());
  const point = arm.position.clone().sub(fit.position.clone().applyQuaternion(orientation));
  const contacts = fit.contacts.map(c => ({ patch: c.patch, point: c.point.clone().applyQuaternion(orientation).add(point) }));
  return { ...arm, point, orientation, contacts };
}
