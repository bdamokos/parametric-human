/**
 * Which joint a point of the skin belongs to: the one that moves it most. The joint half-way
 * in a wrist is neither hand nor forearm, so what it moves most goes with the larger of those two.
 * Returns (skinIndex, skinWeight, i) => the number of the joint in `bones`.
 */
export function leadingJoint(bones) {
  const at = name => bones.findIndex(bone => bone.name === name), halves = new Map();
  for (const s of ['l', 'r']) {
    const half = at('hand_half_' + s);
    if (half >= 0) halves.set(half, { hand: at('hand_' + s), forearm: at('lowerarm_' + s), fore: new Set(bones.flatMap((bone, i) => /^lowerarm_/.test(bone.name) ? [i] : [])) });
  }
  return (skinIndex, skinWeight, i) => {
    let most = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
    const joint = skinIndex.getComponent(i, most), between = halves.get(joint);
    if (!between) return joint;
    let lean = 0;
    for (let k = 0; k < 4; k++) if (k !== most) lean += skinWeight.getComponent(i, k) * (between.fore.has(skinIndex.getComponent(i, k)) ? -1 : 1);
    return lean > 0 ? between.hand : between.forearm;
  };
}
