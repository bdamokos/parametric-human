import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { firstCrossing } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES;
function raiseArms(raise, twist = 0, abduct = 0) {
  const arm = { raise, twist, abduct };
  return { joints: { shoulder_l: arm, shoulder_r: arm } };
}

function shoulderPatch(mesh) {
  const rest = fittedPositions(mesh), { skinIndex, skinWeight } = mesh.geometry.attributes;
  const helpers = mesh.skeleton.bones.map(b => b.name.startsWith('upperarm_half_'));
  const inside = Array.from({ length: skinIndex.count }, (_, i) =>
    [0, 1, 2, 3].some(j => helpers[skinIndex.getComponent(i, j)] && skinWeight.getComponent(i, j) > .005));
  const triangle = new Triangle();
  const area = ids => triangle.set(...ids.map(i => new Vector3().fromArray(rest, 3 * i))).getArea();
  return raise => {
    const ratios = [];
    const includes = (_, ids) => ids.some(i => inside[i]);
    const hit = firstCrossing([mesh], [mesh], {
      includeA(m, ids, points) {
        if (!includes(m, ids)) return false;
        ratios.push(triangle.set(...points).getArea() / area(ids));
        return true;
      },
      includeB: includes,
    });
    if (hit) assert.fail(mesh.name + ' shoulder intersection at ' + raise + '°, ' + hit.point.toArray());
    // An inside-out fold can also collapse without intersecting a second
    // face. Track the low tail across all faces touching the helper patch.
    ratios.sort((a, b) => a - b);
    assert.ok(ratios.length > 200 && ratios[Math.floor(ratios.length * .05)] > .35,
      mesh.name + ' lost shoulder surface area at ' + raise + '°, 5th percentile area ratio ' + ratios[Math.floor(ratios.length * .05)]);
  };
}

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  const source = await loadHuman(join(folder, file));
  // Half of a rotation has two branches. A sign change mid-reach can move the
  // skin by centimetres even though the input changes by just one degree. The
  // helpers may turn faster than the arm where the blade and the roll join in.
  // Lifting forwards rolls the arm outward by up to a quarter turn on its own, so
  // with more twist the reach ends earlier, where a real shoulder stops.
  test(file + ' helper rotation stays continuous through a twisted forward reach', () => {
    const h = assembleHuman(source);
    const joints = Object.values(h.bones).filter(b => /^(clavicle|scapula|upperarm_(half|twist))_/.test(b.name));
    for (const [twist, abduct] of [[-90, 0], [0, 0], [45, -15], [50, 0], [60, 0], [75, 0], [90, 0]]) {
      h.setPose(raiseArms(0, twist, abduct));
      for (let raise = 1; raise <= Math.min(180, 300 - 2 * twist); raise++) {
        const prev = joints.map(j => j.quaternion.clone());
        h.setPose(raiseArms(raise, twist, abduct));
        for (const [i, joint] of joints.entries()) {
          assert.ok(prev[i].angleTo(joint.quaternion) < 2 * Math.PI / 180,
            joint.name + ' flipped at ' + raise + '°, twist ' + twist + '°, abduction ' + abduct + '°');
        }
      }
    }
    h.dispose();
  });

  for (const build of [undefined, ...Object.keys(contract.presets.build)]) {
    test(file + ' ' + (build ?? 'standard') + ' shoulders clear a forward overhead reach', () => {
      const h = assembleHuman(source, { build });
      const check = h.lod.map(level => shoulderPatch(level.find(m => m.material.name === contract.asset.materials.skin)));
      const step = process.env.HUMAN_SWEEP ? 1 : 15;
      for (let raise = 0; raise <= 180; raise += step) {
        // Start relaxed so the upper arm clears the ribs. The arm is
        // straight forward at 90° and remains in that plane overhead.
        const abduct = 13 * Math.min(1, Math.max(0, (90 - raise) / 25));
        h.setPose(raiseArms(raise, 0, abduct));
        for (const testPatch of check) testPatch(raise);
      }
      h.dispose();
    });
  }
}
