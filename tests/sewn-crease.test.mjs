// The front of a simulated shirt between a trunk that leans and the lap.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { parseGLB } from 'parametric-human/node';
import { enableSeatedFolds } from 'parametric-human/wardrobe/seated-folds';
import { release } from './support/release.mjs';
import { insideOut } from './support/showing.mjs';

enableSeatedFolds();
const families = ['female', 'male'], file = family => join(process.env.HUMAN_BASES ?? '', family + '_base.glb');
const options = { skip: !(process.env.HUMAN_BASES && families.every(family => existsSync(file(family)))) && 'needs the human bases' };
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });

// The trunk used to push the front down through the thighs, and it came out again in the
// wrong order: 16 to 158 cm2 of it. The inside of the hem over a gap between the thighs may show.
test('the front of the shirt does not turn its inside out as the trunk comes down on the lap', options, async t => {
  const lean = (raise, by) => ({ seat: true, surfaceY: .45, joints: { ...both('hip', { raise, abduct: 7 }), ...both('knee', { flex: raise + 2 }), ...both('shoulder', { abduct: 14, raise: 18 }), ...both('elbow', { flex: 45 }), spine: { lean: by } } });
  for (const family of families) {
    const human = assembleHuman(await parseGLB(await readFile(file(family))), { family, level: 'live', wardrobe: ['oxford_shirt', 'chinos', 'derby'] }), cloth = human.lod[0].find(mesh => mesh.userData.sewn), rest = cloth.geometry.attributes.position.array.slice(), hips = human.bones.pelvis.getWorldPosition(new Vector3()).y, areas = {};
    release(human);
    for (const [name, pose] of Object.entries({ upright: lean(88, 0), leaning: lean(88, 30), 'knees up': lean(105, 0), 'knees up, leaning': lean(105, 20) })) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      areas[name] = insideOut(cloth, human.lod[0].filter(mesh => mesh.visible), 25, i => rest[3 * i + 2] > 0 && Math.abs(rest[3 * i]) < .2 && Math.abs(rest[3 * i + 1] - hips) < .3);
      t.diagnostic(`${family} ${name}: ${areas[name].toFixed(1)} cm2`);
    }
    for (const [name, area] of Object.entries(areas)) assert.ok(area < 5, `${family} ${name}: ${area.toFixed(1)} cm2 of the inside shows`);
  }
});
