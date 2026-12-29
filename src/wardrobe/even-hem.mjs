// The lower hem of a plain top. Its joints come from the skin, where a point keeps no more than
// four: one stitch over the groin moves with the thigh and the next one does not, which draws the
// hem of a sitter into a tooth. Here the joints change evenly from stitch to stitch.
import { MathUtils } from 'three';

const TRUNK = ['pelvis', 'spine_01', 'spine_02', 'thigh_half_l', 'thigh_half_r', 'thigh_l', 'thigh_r'], N = TRUNK.length, REACH = .035;

// `inset` is the way from each vertex to the nearest hem.
export function evenHem({ bones }, { attributes: { position: { array: at }, skinIndex, skinWeight } }, inset) {
  // So near the hips the chest moves as the ribs below it.
  const slots = bones.map(({ name }) => TRUNK.indexOf(name === 'spine_03' ? 'spine_02' : name)), joints = TRUNK.map(name => Math.max(0, bones.findIndex(bone => bone.name === name)));
  const cells = new Map(), cell = v => Math.floor(v / REACH) + 128, hem = [], shares = new Float64Array(N * inset.length);
  for (let i = 0; i < inset.length; i++) {
    if (inset[i] > .1) continue;
    let all = 0;
    for (let k = 0; k < 4; k++) {
      const slot = slots[skinIndex.getComponent(i, k)], by = skinWeight.getComponent(i, k);
      if (slot >= 0) shares[N * i + slot] += by, all += by;
    }
    // Sleeves have a hem of their own.
    if (all < .999) continue;
    const key = (cell(at[3 * i]) << 16) + (cell(at[3 * i + 1]) << 8) + cell(at[3 * i + 2]);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
    hem.push(i);
  }
  const even = new Float64Array(N);
  for (const i of hem) {
    const near = 1 - MathUtils.smoothstep(inset[i], .025, .065), [x, y, z] = [at[3 * i], at[3 * i + 1], at[3 * i + 2]];
    if (!near) continue;
    even.fill(0);
    let all = 0;
    for (let a = cell(x) - 1; a <= cell(x) + 1; a++) for (let b = cell(y) - 1; b <= cell(y) + 1; b++) for (let c = cell(z) - 1; c <= cell(z) + 1; c++) for (const j of cells.get((a << 16) + (b << 8) + c) ?? []) {
      const far = ((at[3 * j] - x) ** 2 + (at[3 * j + 1] - y) ** 2 + (at[3 * j + 2] - z) ** 2) / REACH ** 2;
      if (far >= 1) continue;
      const by = (1 - far) ** 2;
      all += by;
      for (let k = 0; k < N; k++) even[k] += by * shares[N * j + k];
    }
    const most = joints.map((joint, k) => [MathUtils.lerp(shares[N * i + k], even[k] / all, near), joint]).sort((p, q) => q[0] - p[0]).slice(0, 4), sum = most.reduce((sum, [by]) => sum + by, 0);
    most.forEach(([by, joint], k) => { skinIndex.setComponent(i, k, joint); skinWeight.setComponent(i, k, by / sum); });
  }
}
