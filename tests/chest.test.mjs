import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract, definePlugin, fittedPositions } from 'parametric-human';
import { assembleChild, childRecipe, drawChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';
import { eachFace, firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { traits } = contract.chest, folder = process.env.HUMAN_BASES, files = folder ? await readdir(folder) : [];
const skinOf = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
const clothesOf = (figure, level = 0) => figure.lod[level].filter(mesh => mesh.material.name.startsWith('Garment_'));
// A round spot, the plainest thing that a plugin could put there.
const spot = (reach = 14) => definePlugin({ id: 'spot', skin: () => ['l', 'r'].map(side => ({ at: 'chest_apex_' + side, reach,
  paint: (x, y) => Math.hypot(x, y) < reach - 3 ? { melanin: 1.2, height: .5 } : null })) });

test('a chest takes known traits from -1 to 1', () => {
  const base = syntheticHuman(), make = chest => () => assembleHuman(base, { chest }).dispose();
  assert.throws(make({ colour: .5 }), /Unknown chest trait colour/);
  assert.throws(make({ size: 1.2 }), /from -1 to 1/);
  assert.throws(make({ size: '1' }), /chest\.size/);
  assert.throws(make([1]), /object of traits/);
  assert.throws(make({ size: 1 }), /no chest to shape/);
  make({ size: 0 })();
  assert.throws(() => assembleHuman(base, { asymmetry: { chest: 2 } }), /chest from -1 to 1/);
});

test('patches of a plugin are checked', () => {
  const base = syntheticHuman(), make = skin => () => assembleHuman(base, {}, { plugins: [definePlugin({ id: 'paint', skin })] }).dispose();
  assert.throws(make(() => ({})), /must return a list/);
  assert.throws(make(() => [{ at: 'nowhere', reach: 5, paint() {} }]), /paint\.at is nowhere/);
  assert.throws(make(() => [{ at: 'chest_apex_l', reach: 0, paint() {} }]), /reach above 0/);
  assert.throws(make(() => [{ at: 'chest_apex_l', reach: 5 }]), /paint must be a function/);
  assert.throws(make(() => [{ at: 'chest_apex_l', reach: 5, paint() {}, colour: 1 }]), /has no colour/);
});

test('sampled children have no chest traits, adults do', () => {
  const people = samplePeople({ count: 60, seed: 3 });
  for (const person of people) assert.ok(Object.keys(appearanceOf(person).chest).every(name => traits.includes(name)));
  const u = () => .4;
  for (const ages of [[3.5, 6], [6, 10], [10, 13], [13.5, 17.9]]) assert.doesNotMatch(JSON.stringify(childRecipe(drawChild(u, { ages }))), /chest/);
});

for (const file of files.filter(name => /^child_.*\.glb$/.test(name))) test(file + ' refuses every part of it', async () => {
  const base = await loadChild(join(folder, file)), { age, nativeHeight } = Object.values(base.scene.userData).find(meta => meta?.kind === 'child'), tall = age > 13.5 && { stature: nativeHeight }, make = (recipe, options) => () => assembleChild(base, { ...tall, ...recipe }, options).dispose();
  assert.throws(make({ chest: { size: .1 } }), /chest/);
  assert.throws(make({ chest: {} }), /chest/);
  assert.throws(make({ asymmetry: { chest: .1 } }), /for adult figures/);
  assert.throws(make({}, { plugins: [spot()] }), /plugins/);
  assert.throws(() => assembleHuman(base, {}, { plugins: [spot()] }), TypeError);
  const child = assembleChild(base, { ...tall });
  assert.equal(child.chest, undefined);
  assert.ok(clothesOf(child).length, 'dressed');
  child.dispose();
});

const ends = [
  { size: -1 }, { size: 1 }, { droop: -1 }, { droop: 1 }, { size: 1, droop: 1 }, { size: -1, droop: 1 }, { fullness: -1 }, { fullness: 1 }, { projection: -1 }, { projection: 1 },
  { spacing: -1 }, { spacing: 1 }, { splay: -1 }, { splay: 1 }, { pectoral: -1 }, { pectoral: 1 },
  { size: 1, droop: 1, spacing: -1, splay: -1, projection: 1, fullness: -1 }, { size: 1, droop: .5, spacing: 1, splay: 1, projection: 1, fullness: 1, pectoral: 1 },
];
const bodies = [{}, { morphs: { weight: 1, body_fat_soft: .6 } }, { morphs: { weight: -1 } }, { morphs: { muscle: 1, muscle_upper: 1, height_delta: 1 } }];

for (const file of files.filter(name => name.endsWith('_base.glb'))) {
  const base = await loadHuman(join(folder, file)), female = file.startsWith('female');

  test(file + ' keeps its plain chest without the field', () => {
    const plain = assembleHuman(base, { level: 'crowd' }), same = assembleHuman(base, { level: 'crowd', chest: { size: 0 }, asymmetry: { chest: 0 } });
    assert.ok(!('chest' in skinOf(same).morphTargetDictionary));
    assert.deepEqual(fittedPositions(skinOf(same)), fittedPositions(skinOf(plain)));
    // Coltman et al. 2022: .37 l with a deviation of .17.
    const { l, r } = plain.chest.volume;
    if (female) assert.ok(l > .3 && l < .43, 'volume ' + l);
    assert.ok(Math.abs(l / r - 1) < .02, 'both sides alike');
    plain.dispose();
    same.dispose();
  });

  test(file + ' every trait at both ends: whole, smooth, in place, and the fold never cuts in', () => {
    for (const [n, more] of bodies.entries()) {
      const plain = assembleHuman(base, { ...more, level: 'crowd' }), before = [0, 1].map(level => fittedPositions(skinOf(plain, level))), { bones } = plain;
      const y = name => bones[name].getWorldPosition(new Vector3()).y, own = plain.chest.volume.l;
      // The meshes hold points as they were bound, the joints as posed on the floor.
      const lift = plain.root.position.y, low = y('spine_01') - lift, high = y('neck_01') - lift;
      const old = firstCrossing([skinOf(plain)], [skinOf(plain)]);
      for (const chest of ends) {
        const name = JSON.stringify({ ...more.morphs, ...chest }), figure = assembleHuman(base, { ...more, chest, level: 'crowd' }), { volume } = figure.chest;
        if (female && !chest.size && !chest.pectoral) assert.ok(Math.abs(volume.l / own - 1) < .03, name + ' volume ' + volume.l + ' from ' + own);
        if (chest.size) assert.ok(chest.size > 0 ? volume.l > 1.6 * own : volume.l < (female ? .12 : .75) * own, name + ' volume ' + volume.l + ' from ' + own);
        for (const level of [0, 1]) {
          const now = fittedPositions(skinOf(figure, level)), was = before[level];
          let most = 0;
          for (let i = 0; i < now.length; i += 3) {
            const d = Math.hypot(now[i] - was[i], now[i + 1] - was[i + 1], now[i + 2] - was[i + 2]);
            assert.ok(Number.isFinite(d), name + ' has a point nowhere');
            if (d > 1e-5) assert.ok(was[i + 1] > low && was[i + 1] < high && was[i + 2] > -.06, name + ' moves skin at ' + was.slice(i, i + 3));
            most = Math.max(most, d);
          }
          assert.ok(most > (female ? .002 : .001) && most < .21, name + ' moves by ' + most);
        }
        if (!old) {
          const hit = firstCrossing([skinOf(figure)], [skinOf(figure)]);
          assert.ok(!hit, name + ' folds through itself at ' + hit?.point.toArray());
        }
        figure.dispose();
      }
      plain.dispose();
      if (!process.env.HUMAN_SWEEP && n === 1) break;
    }
  });

  test(file + ' goes from flat to full', () => {
    const volumes = [-1, -.5, 0, .5, 1].map(size => {
      const figure = assembleHuman(base, { chest: { size }, level: 'crowd' }), { l } = figure.chest.volume, { normal } = figure.chest.apex('l');
      assert.ok(normal.z > .5, 'apex of size ' + size + ' faces ' + normal.toArray());
      figure.dispose();
      return l;
    });
    assert.ok(volumes.every((v, i) => !i || v > volumes[i - 1]), volumes.join());
    // Less than a tenth of a litre is flat, more than .9 a full breast, on either base.
    assert.ok(volumes[0] < (female ? .04 : .16) && volumes[4] > .9, volumes.join());
  });

  test(file + ' droop lowers the apex, age does so by itself, and one side can be larger', () => {
    const at = recipe => {
      const figure = assembleHuman(base, { ...recipe, level: 'crowd' }), [l, r] = ['l', 'r'].map(side => figure.chest.apex(side).position.y - figure.bones.neck_01.getWorldPosition(new Vector3()).y), { volume } = figure.chest;
      figure.dispose();
      return { l, r, volume };
    };
    const [firm, some, much] = [0, .5, 1].map(droop => at({ chest: { size: .3, droop } }).l);
    assert.ok(firm - some > .009 && some - much > .009, [firm, some, much].join());
    const [young, old] = [25, 75].map(age => at({ age, chest: { size: .3 }, ageing: { stoop: -1 } }).l);
    assert.ok(young - old > (female ? .02 : .0015), 'age lowers it by ' + (young - old));
    const uneven = at({ chest: { size: .3 }, asymmetry: { chest: 1 } }), even = at({ chest: { size: .3 } });
    const share = uneven.volume.l / uneven.volume.r - 1, both = (uneven.volume.l + uneven.volume.r) / (even.volume.l + even.volume.r);
    assert.ok(share > .15 && share < .5, 'left larger by ' + share);
    assert.ok(Math.abs(both - 1) < .04 && uneven.l < uneven.r, 'same in all, larger one lower');
  });

  const poses = { standing: { surfaceY: 0, joints: { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 } } },
    raised: { surfaceY: 0, joints: { shoulder_l: { raise: 150 }, shoulder_r: { abduct: 95 }, spine: { side: 15 } } },
    bent: { surfaceY: 0, joints: { spine: { lean: 35, twist: 25 }, shoulder_l: { raise: 70 }, shoulder_r: { raise: 40 } } } };
  test(file + ' the apex and what a plugin paints there follow every shape and pose', () => {
    for (const [k, chest] of [undefined, { size: -1 }, { size: 1, droop: 1 }, { spacing: 1, splay: 1 }, { spacing: -1, droop: .6, pectoral: 1 }].entries()) {
      const recipe = { ...chest && { chest }, ...k === 2 && { asymmetry: { chest: 1 }, age: 70, proportions: { chest: { width: 1.15 } } }, skinHex: '#d9a27d' };
      const bare = assembleHuman(base, { ...recipe, level: 'live' }), figure = assembleHuman(base, { ...recipe, level: 'live' }, { plugins: [spot()] }), label = file + ' ' + JSON.stringify(chest);
      assert.equal(figure.skin.traits.moles, bare.skin.traits.moles);
      const skin = skinOf(figure), [with_, without] = [skin, skinOf(bare)].map(mesh => mesh.userData.wholeColour(2048));
      for (const [name, pose] of Object.entries(poses)) {
        figure.setPose(pose);
        for (const side of ['l', 'r']) {
          const { position, normal, right, up, uv } = figure.chest.apex(side), near = new Vector3(), triangle = new Triangle();
          let gap = Infinity, facing = 0;
          eachFace(skin, face => {
            if (face[0].distanceToSquared(position) > .0016) return;
            triangle.set(...face).closestPointToPoint(position, near);
            const d = near.distanceTo(position);
            if (d < gap) [gap, facing] = [d, triangle.getNormal(new Vector3()).dot(normal)];
          });
          assert.ok(gap < .001 && facing > .6, `${label} ${name} ${side}: ${1000 * gap} mm off the skin, normals ${facing}`);
          assert.ok(Math.abs(right.dot(up)) + Math.abs(right.dot(normal)) + Math.abs(up.dot(normal)) < 1e-6 && Math.abs(up.length() - 1) < 1e-6);
          if (name !== 'standing') continue;
          const read = (map, [u, v]) => {
            const { data, width, height } = map.image, o = 4 * (Math.floor(v * height) * width + Math.floor(u * width));
            return data[o] + data[o + 1] + data[o + 2];
          };
          assert.ok(read(with_, uv) < .7 * read(without, uv), label + ' spot on the apex');
          // Nothing of it 30 mm further up.
          const out = position.clone().addScaledVector(up, .03 * figure.root.scale.x), { index, attributes } = skin.geometry;
          let best = Infinity, there;
          for (let i = 0; i < attributes.position.count; i++) {
            const d = skin.getVertexPosition(i, near).applyMatrix4(skin.matrixWorld).distanceToSquared(out);
            if (d < best) [best, there] = [d, [attributes.uv.getX(i), attributes.uv.getY(i)]];
          }
          assert.ok(index && Math.abs(read(with_, there) - read(without, there)) < 12, label + ' plain beside it');
        }
      }
      bare.dispose();
      figure.dispose();
    }
  });

  test(file + ' paint of a plugin reaches the film skin as colour and relief', () => {
    const figure = assembleHuman(base, { chest: { size: .5, droop: .5 }, level: 'still' }, { plugins: [spot()] }), { film } = skinOf(figure).userData;
    const maps = [film.displacement].flat(), high = maps.some(({ map }) => map.name.startsWith('Skin_relief') && map.image.data.some(v => v > 4e-4));
    assert.ok(high, 'raised by half a millimetre');
    figure.dispose();
  });

  test(file + ' tops clear every chest', () => {
    const wardrobes = [['basic_top', 'trousers'], ['oxford_shirt', 'jeans'], ['rib_turtleneck', 'jeans'], ['jacket', 'trousers'], female ? ['wrap_dress'] : ['pique_polo', 'chinos'], ['oxford_shirt', 'blazer', 'chinos']];
    const chests = [{ size: 1 }, { size: 1, droop: 1 }, { size: -1 }, { size: .5, droop: 1, splay: 1, spacing: 1 }, { size: .6, projection: 1, spacing: -1 }, { pectoral: 1, size: .3 }];
    for (const [k, wardrobe] of wardrobes.entries()) for (const j of process.env.HUMAN_SWEEP ? chests.keys() : [k % chests.length, (k + 1) % chests.length]) {
      const more = { wardrobe, ...j === 1 && { age: 70, morphs: { weight: .8 } }, level: 'live' }, figure = assembleHuman(base, { ...more, chest: chests[j] });
      // Skin of the trunk above the lowest ribs. An arm may press on the clothes and a raised shoulder on a collar.
      const through = (figure, pose) => {
        const skin = skinOf(figure), { skinIndex, skinWeight } = skin.geometry.attributes, trunk = Array.from({ length: skinIndex.count }, (_, i) =>
          [0, 1, 2, 3].reduce((sum, k) => sum + (/^(spine|clavicle|scapula)/.test(skin.skeleton.bones[skinIndex.getComponent(i, k)].name) && skinWeight.getComponent(i, k)), 0) > .5);
        figure.setPose(pose);
        const { y } = figure.bones.spine_03.getWorldPosition(new Vector3());
        return firstCrossing([skin], clothesOf(figure).filter(mesh => !/feet/.test(mesh.material.name)), { includeA: (mesh, ids, face) => face[0].y > y && ids.every(i => trunk[i]) });
      };
      for (const [name, pose] of Object.entries(poses)) {
        const hit = through(figure, pose);
        if (!hit) continue;
        // A wide twist can open a neckline on any chest.
        const plain = assembleHuman(base, more), before = through(plain, pose);
        plain.dispose();
        assert.ok(before, `${wardrobe} ${JSON.stringify(chests[j])} ${name}: skin through ${hit.meshB.material.name} at ${hit.point.toArray().map(v => v.toFixed(3))}`);
      }
      figure.dispose();
    }
  });
}
