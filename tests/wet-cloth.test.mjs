import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { fittedPositions, triangleGrid } from '../src/garment.mjs';
import { ZONES } from '../src/skin/zones.mjs';
import { wetCloth } from '../src/sweat/cloth.mjs';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES, file = family => join(folder ?? '', family + '_base.glb');
const options = { skip: !(folder && existsSync(file('female')) && existsSync(file('male'))) && 'needs the human bases' };
const names = ['wetArrival', 'wetPlace', 'wetSkin'], all = value => new Float32Array(ZONES.length).fill(value);

for (const family of ['female', 'male']) test('sweat spreads through the clothes of the ' + family + ' figure', options, async () => {
  const figure = assembleHuman(await loadHuman(file(family)), { family, level: 'live', wardrobe: ['basic_top', 'chinos'] });
  release(figure);
  const worn = figure.lod.flat().filter(mesh => /^Garment_(top|bottom)/.test(mesh.material.name)), look = mesh => [Object.keys(mesh.geometry.attributes), mesh.material.version, mesh.material.onBeforeCompile, mesh.material.customProgramCacheKey()];
  const before = worn.map(look), patches = wetCloth(figure).next().value;
  patches.update(all(0));
  assert.deepEqual(worn.map(look), before, 'dry clothes are left alone');
  patches.update(all(.5));
  assert.ok(patches.meshes.length >= 4, 'both garments get wet at both levels');

  const pelvis = figure.skeleton.bones.findIndex(bone => bone.name === 'pelvis'), at = name => new Vector3().setFromMatrixPosition(figure.skeleton.boneInverses[figure.skeleton.bones.findIndex(bone => bone.name === name)].clone().invert());
  assert.ok(pelvis >= 0);
  for (const mesh of patches.meshes.filter(({ material }) => material.name === 'Garment_top')) {
    const { wetArrival, position } = mesh.geometry.attributes, shoulder = at('upperarm_l'), pit = shoulder.clone().add(new Vector3(-.02, -.075, 0)), p = new Vector3();
    // The earliest arrival of any zone near a place on the shirt.
    const near = (place, reach) => {
      let sum = 0, count = 0;
      for (let i = 0; i < position.count; i++) {
        if (p.fromBufferAttribute(position, i).distanceTo(place) > reach) continue;
        sum += Math.max(...ZONES.map((_, zone) => wetArrival.getComponent(i, zone >> 2) >>> 8 * (zone & 3) & 255));
        count++;
      }
      assert.ok(count, 'no cloth there');
      return sum / count;
    };
    const armpit = near(pit, .045), flank = near(pit.clone().add(new Vector3(-.01, -.16, 0)), .06), top = near(shoulder.clone().add(new Vector3(0, .05, 0)), .05);
    assert.ok(armpit > flank + 25 && flank > top + 10, `armpit ${armpit}, flank ${flank}, top of the shoulder ${top}`);
  }

  // Clinging cloth stays off the skin, also when folds have moved it.
  for (const pose of [{}, { joints: { shoulder_l: { raise: 80, abduct: 20 }, hip_r: { raise: 30 }, knee_r: { flex: 40 } } }]) {
    figure.setPose(pose);
    for (const mesh of patches.meshes) {
      const body = figure.lod[figure.lod[0].includes(mesh) ? 0 : 1].find(({ material }) => material.name === 'Human_skin'), nearest = triangleGrid(body, fittedPositions(body), (body.geometry.userData.fullIndex ?? body.geometry.index).array, .025);
      const { position, wetSkin, wetArrival } = mesh.geometry.attributes, p = new Vector3(), way = new Vector3();
      let least = Infinity, moved = 0;
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i);
        way.fromBufferAttribute(wetSkin, i);
        const high = way.dot(p) - wetSkin.getW(i), pull = Math.max(0, Math.min(.55 * high, .006, high - .0015)) * (wetArrival.getZ(i) >>> 16 & 255) / 255;
        if (!pull) continue;
        p.addScaledVector(way, -pull);
        moved = Math.max(moved, pull);
        least = Math.min(least, nearest(p, .1)?.point.distanceTo(p) ?? Infinity);
      }
      assert.ok(moved > .002, mesh.material.name + ' does not cling');
      assert.ok(least >= .001, mesh.material.name + ' comes within ' + (1000 * least).toFixed(2) + ' mm of the skin');
    }
  }
  assert.ok(patches.meshes.every(({ geometry }) => names.every(name => geometry.attributes[name])));
  patches.dispose();
  worn.map(look).forEach(([attributes, , patch, key], i) => assert.deepEqual([attributes, patch, key], [before[i][0], before[i][2], before[i][3]]));
});
