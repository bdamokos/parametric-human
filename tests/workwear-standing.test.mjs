import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife, planStanding } from 'parametric-human/solvers';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

// How far the vest climbs up the neck, and the longest edge of its cloth.
function measure(human) {
  human.root.updateMatrixWorld(true);
  const mesh = human.lod[0].find(m => m.material.name === 'Accessory_hi_vis_vest_shell'), { index, attributes: { position } } = mesh.geometry;
  const points = Array.from({ length: position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  const climbs = Math.max(...points.map(p => p.y)) - human.bones.neck_01.getWorldPosition(new Vector3()).y;
  let longest = 0;
  for (let k = 0; k < index.count; k++) longest = Math.max(longest, points[index.getX(k)].distanceTo(points[index.getX(k % 3 === 2 ? k - 2 : k + 1)]));
  return { climbs, longest };
}

// With the weight on one leg the chest leans over it. The neckline then climbed
// the neck in a spike, and the cloth tore open at an armhole. Folded arms did the same.
for (const file of bases) test(file + ' the vest stays whole at the neck and the armholes with the weight on one leg or folded arms', async t => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['basic_top', 'cargo_pants'], accessories: ['hi_vis_vest'] });
  t.after(() => human.dispose());
  for (const [seed, uses, most] of [[3, 0, .015], [4, 0, .015], [5, 0, .015], [6, 0, .015], [5, ['crossed'], .025], [9, ['crossed'], .025]]) {
    const standing = planStanding(human, { seed, uses });
    human.setPose(createIdleLife({ seed, standing, way: uses ? 1 : undefined }).sample(3, { pose: { surfaceY: 0 } }).pose);
    const { climbs, longest } = measure(human);
    assert.ok(climbs < most, `seed ${seed}: the neckline climbs ${(1000 * climbs).toFixed()} mm up the neck`);
    assert.ok(longest < .05, `seed ${seed}: the cloth is pulled ${(1000 * longest).toFixed()} mm long`);
  }
});

// The vest was hung over the raised sleeves, and its shoulders stood beside the
// head as two torn horns.
for (const file of bases) test(file + ' the shoulders of the vest stay beside the neck with both arms overhead', async t => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['basic_top', 'cargo_pants'], accessories: ['hi_vis_vest'] });
  t.after(() => human.dispose());
  human.setPose({ joints: { shoulder_l: { raise: 168, abduct: 8 }, shoulder_r: { raise: 168, abduct: 8 } } });
  const { climbs, longest } = measure(human);
  assert.ok(climbs < .06, `the shoulders climb ${(1000 * climbs).toFixed()} mm up the neck`);
  assert.ok(longest < .05, `the cloth is pulled ${(1000 * longest).toFixed()} mm long`);
});

// The neckline started between two rows of the cloth, and a slit stood open below
// it down the middle of the back.
for (const file of bases) test(file + ' the halves of the vest meet down the middle of the back', async t => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['basic_top', 'cargo_pants'], accessories: ['hi_vis_vest'] });
  t.after(() => human.dispose());
  human.root.updateMatrixWorld(true);
  // Front and back of the left side, then of the right one, with the same points in each.
  const mesh = human.lod[0].find(m => m.material.name === 'Accessory_hi_vis_vest_shell'), n = mesh.geometry.attributes.position.count / 4;
  const waist = human.bones.spine_01.getWorldPosition(new Vector3()).y, pairs = Array.from({ length: n }, (_, i) => [n + i, 3 * n + i].map(k => mesh.getVertexPosition(k, new Vector3()).applyMatrix4(mesh.matrixWorld)));
  // Above the waist, as the rounded edge of the hem ends in a point of its own.
  const seam = pairs.filter(([a]) => a.y > waist).map(([a, b]) => a.distanceTo(b)).filter(gap => gap < .005), widest = Math.max(...seam);
  assert.ok(seam.length >= 20, `only ${seam.length} points meet`);
  assert.ok(widest < .0003, `the back stands open by ${(1000 * widest).toFixed(1)} mm`);
});

// Folded arms roll the shoulders forward. A strap of the apron then lay out on
// the sleeve and ended there in the air, and the other stood beside the jaw.
for (const file of bases) test(file + ' the straps of the apron stay between the neck and the shoulders when the arms are folded', async t => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['basic_top', 'jeans'], accessories: ['bib_apron'] });
  t.after(() => human.dispose());
  const mesh = human.lod[0].find(m => m.material.name === 'Accessory_bib_apron_ties'), p = new Vector3(), neck = new Vector3();
  // How far the straps climb above the neck, and lie to its side at the height of
  // the shoulders. Upright it is 11 and 128 mm.
  const reach = pose => {
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    const chest = human.bones.spine_03;
    chest.worldToLocal(human.bones.neck_01.getWorldPosition(neck));
    let up = -1, wide = 0;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      chest.worldToLocal(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld)).sub(neck);
      if (p.y < -.07) continue;
      up = Math.max(up, p.y);
      wide = Math.max(wide, Math.abs(p.x));
    }
    return { up, wide };
  };
  const wrong = [];
  for (const [seed, uses, time] of [[1, undefined, 3], [2, undefined, 3], [5, ['crossed'], 3], [5, ['crossed'], 8.4], [9, ['crossed'], 3]]) {
    const { up, wide } = reach(createIdleLife({ seed, standing: planStanding(human, { seed, uses }), way: uses && 1 }).sample(time, { pose: { surfaceY: 0 } }).pose);
    if (up > .02 || wide > .175) wrong.push(`seed ${seed} at ${time} s: ${(1000 * up).toFixed()} mm up and ${(1000 * wide).toFixed()} mm out`);
  }
  assert.deepEqual(wrong, []);
});
