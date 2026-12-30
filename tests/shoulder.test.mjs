import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { armShaftWeights, movingArmShaft } from '../src/shared/arm-shaft.mjs';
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

  // A vertex holds four joints. Where the resting and the raised arm need more
  // between them, dropping a heavy one leaves a notch in the skin.
  test(file + ' skin follows a turn of the raised arm without a jump', () => {
    const h = assembleHuman(source), skin = h.lod[0].find(mesh => mesh.material.name === 'Human_skin'), p = new Vector3();
    const drawn = () => Float64Array.from({ length: 3 * skin.geometry.attributes.position.count }, (_, i) => (i % 3 || skin.getVertexPosition(i / 3, p), p.getComponent(i % 3)));
    const far = (a, b) => { let most = 0; for (let i = 0; i < a.length; i += 3) most = Math.max(most, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2])); return most; };
    for (const raise of [120, 150, 175]) {
      const joints = { shoulder_l: { raise }, shoulder_r: { raise } };
      h.setPose({ joints });
      let before = drawn();
      for (let twist = 0; twist <= 60; twist += 2) {
        h.setPose(raiseArms(raise, twist));
        const now = drawn(), step = far(before, now);
        assert.ok(step < (twist ? .008 : 1e-5), 'the skin moves by ' + 1000 * step + ' mm at ' + raise + '° as the twist comes to ' + twist + '°');
        before = now;
      }
    }
    h.dispose();
  });

  test(file + ' skin of a raised arm keeps the joints that carry it', () => {
    const h = assembleHuman(source), skin = h.lod[0].find(m => m.material.name === contract.asset.materials.skin);
    const { attributes } = skin.geometry, points = fittedPositions(skin), round = armShaftWeights(attributes, skin.skeleton, points);
    const moving = movingArmShaft(attributes, skin.skeleton, points);
    for (const side of ['l', 'r']) moving.update(side, 1);
    const read = ({ joints, weights }, i) => {
      const by = new Map();
      for (let j = 0; j < 4; j++) by.set(joints.getComponent(i, j), (by.get(joints.getComponent(i, j)) ?? 0) + weights.getComponent(i, j));
      return by;
    };
    for (let i = 0; i < points.length / 3; i++) {
      const wanted = read(round, i), worn = read(moving, i);
      for (const [joint, weight] of wanted) assert.ok(weight - (worn.get(joint) ?? 0) < .08, skin.skeleton.bones[joint].name + ' lost ' + weight + ' at vertex ' + i);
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
