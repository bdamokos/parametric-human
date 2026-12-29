// The lower hem of a plain top, and the waistband of plain trousers under it. Their joints come from
// the skin, where a point keeps no more than four: one stitch over the groin moves with the thigh and
// the next one does not, which draws the edge into a tooth on a sitter. Here the joints change evenly
// from stitch to stitch.
import { MathUtils } from 'three';

const TRUNK = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'thigh_half_l', 'thigh_half_r', 'thigh_l', 'thigh_r'], N = TRUNK.length, REACH = .035, THIGHS = TRUNK.indexOf('thigh_half_l');

// `inset` is the way from each vertex to the nearest hem, `from` how far forward the change of joints starts.
export function evenHem({ bones }, { attributes: { position: { array: at }, skinIndex, skinWeight } }, inset, from = -Infinity) {
  const slots = bones.map(({ name }) => TRUNK.indexOf(name)), joints = TRUNK.map(name => Math.max(0, bones.findIndex(bone => bone.name === name)));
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
  const even = new Float64Array(N), rise = new Float64Array(N);
  for (const i of hem) {
    const [x, y, z] = [at[3 * i], at[3 * i + 1], at[3 * i + 2]], near = (1 - MathUtils.smoothstep(inset[i], .025, .065)) * MathUtils.smoothstep(z, from, from + .05);
    if (!near) continue;
    even.fill(0), rise.fill(0);
    let all = 0, up = 0, square = 0;
    for (let a = cell(x) - 1; a <= cell(x) + 1; a++) for (let b = cell(y) - 1; b <= cell(y) + 1; b++) for (let c = cell(z) - 1; c <= cell(z) + 1; c++) for (const j of cells.get((a << 16) + (b << 8) + c) ?? []) {
      const far = ((at[3 * j] - x) ** 2 + (at[3 * j + 1] - y) ** 2 + (at[3 * j + 2] - z) ** 2) / REACH ** 2, over = inset[j] - inset[i];
      if (far >= 1) continue;
      const by = (1 - far) ** 2;
      all += by, up += by * over, square += by * over ** 2;
      for (let k = 0; k < N; k++) even[k] += by * shares[N * j + k], rise[k] += by * over * shares[N * j + k];
    }
    // All neighbours of the hem lie above it, where the cloth moves more with the ribs. A plain mean
    // would lift the hem off the hips of somebody who leans, so this is the line through them.
    const spread = all * square - up ** 2;
    for (let k = 0; k < N; k++) even[k] = spread > 1e-9 * all ** 2 ? Math.max(0, (square * even[k] - up * rise[k]) / spread) : even[k] / all;
    // Where no thigh pulls at the cloth, its joints stay as they are.
    const pull = near * MathUtils.smoothstep(even[THIGHS] + even[THIGHS + 1] + even[THIGHS + 2] + even[THIGHS + 3], .01, .08);
    const most = joints.map((joint, k) => [MathUtils.lerp(shares[N * i + k], even[k], pull), joint]).sort((p, q) => q[0] - p[0]).slice(0, 4), sum = most.reduce((sum, [by]) => sum + by, 0);
    most.forEach(([by, joint], k) => { skinIndex.setComponent(i, k, joint); skinWeight.setComponent(i, k, by / sum); });
  }
}
