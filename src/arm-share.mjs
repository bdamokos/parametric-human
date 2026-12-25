// An arm on its way between hanging freely and the caller's controls. Pose it
// both ways and stop part way, bone by bone, so taking an arm over or letting
// it go never jumps. Costs a second pass while a share is in between.
const names = ['shoulder_', 'elbow_', 'wrist_'];
const part = /^(?:clavicle|scapula|upperarm|upperarm_half|upperarm_twist_0[12]|lowerarm|hand|(?:thumb|index|middle|ring|pinky)_0[123])_([lr])$/;

export function shareArms(bones, apply, settleArms, turnElbow) {
  const limb = { left: [], right: [] };
  for (const [name, bone] of Object.entries(bones)) {
    const side = part.exec(name)?.[1];
    if (side) limb[side === 'l' ? 'left' : 'right'].push(bone);
  }
  let shared = [];
  const turns = side => limb[side].map(b => b.quaternion.clone());
  function blend() {
    for (const s of shared) {
      s.free = turns(s.side);
      limb[s.side].forEach((b, i) => b.quaternion.slerp(s.held[i], s.share));
      turnElbow(s.side);
      limb[s.side][0].parent.updateMatrixWorld(true);
    }
  }
  return {
    apply(entry) {
      shared = [];
      for (const [side, share] of Object.entries(entry.armShare ?? {})) {
        if (!limb[side]) throw new RangeError('Expected armShare for left or right');
        if (!(share >= 0 && share <= 1)) throw new RangeError('Expected armShare from 0 to 1');
        if (share < 1 && names.some(name => entry.joints?.[name + side[0]])) shared.push({ side, share });
      }
      if (!shared.length) return apply(entry);
      if (shared.some(s => s.share)) apply(entry);
      for (const s of shared) s.held = turns(s.side);
      const joints = { ...entry.joints }, fingers = { ...entry.fingers };
      for (const { side } of shared) {
        for (const name of names) delete joints[name + side[0]];
        delete fingers[side];
      }
      const state = apply({ ...entry, joints, fingers });
      blend();
      return state;
    },
    settleArms(drapeClothes) {
      if (!shared.length) return settleArms(drapeClothes);
      const level = drapeClothes();
      for (const s of shared) limb[s.side].forEach((b, i) => b.quaternion.copy(s.free[i]));
      settleArms(() => level);
      blend();
      return true;
    },
  };
}
