// Normals in a crowd turn with the cloth, also where the joints only move apart.
import assert from 'node:assert/strict';
import test from 'node:test';
import { slopes, steepest } from '../src/crowd/slope.mjs';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => a.map(x => x / Math.hypot(...a));

// A flat piece of cloth, 40 by 20 cm in steps of 4, that follows one joint at the
// left and more and more another to the right. `cut` opens it along the middle, as a texture does.
function cloth(cut) {
  const position = [], joints = [], weights = [], normal = [], index = [], wide = cut ? 12 : 11;
  for (let j = 0; j < 6; j++) for (let i = 0; i < wide; i++) {
    const at = cut && i > 5 ? i - 1 : i, right = 25 + 20 * at;
    position.push(.04 * at, .04 * j, 0);
    joints.push(at > 5 ? 1 : 0, at > 5 ? 0 : 1, 2, 2);
    weights.push(...(at > 5 ? [right, 255 - right] : [255 - right, right]), 0, 0);
    normal.push(0, 0, 127);
  }
  for (let j = 0; j < 5; j++) for (let i = 0; i < wide - 1; i++) {
    if (cut && i === 5) continue;
    const a = j * wide + i;
    index.push(a, a + 1, a + wide, a + 1, a + wide + 1, a + wide);
  }
  return { position: Float32Array.from(position), joints: Uint8Array.from(joints), weights: Uint8Array.from(weights), normal: Int8Array.from(normal), index: Uint16Array.from(index) };
}

// Fails when the light on a skirt over bent knees is that of a skirt that hangs:
// neither thigh joint turns the cloth between them as much as their distance does.
for (const cut of [false, true]) test(`cloth between two joints that move apart leans with them${cut ? ', across a seam of the texture' : ''}`, () => {
  const mesh = cloth(cut), { x, y } = slopes(mesh), n = mesh.position.length / 3, scale = steepest / 32767;
  // The right joint comes forward by 30 cm, and the whole cloth stands 5 m off.
  const moved = [[5, 0, 0], [5, 0, .3], [0, 0, 0]];
  for (let v = 0; v < n; v++) {
    const ways = [[1, 0, 0], [0, 1, 0]].map((way, k) => way.map((d, r) => d + [0, 1, 2, 3].reduce((sum, j) => sum + scale * (k ? y : x)[4 * v + j] * (mesh.position[3 * v + r] + moved[mesh.joints[4 * v + j]][r]), 0)));
    const [nx, ny, nz] = unit(cross(...ways)), [tx, ty, tz] = unit([-.3 * 20 / 255 / .04, 0, 1]), off = Math.acos(Math.min(1, nx * tx + ny * ty + nz * tz)) * 180 / Math.PI;
    assert.ok(off < 2, `the normal at ${mesh.position[3 * v].toFixed(2)}, ${mesh.position[3 * v + 1].toFixed(2)} is ${off.toFixed(1)} degrees off`);
  }
});
