import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, fittedPositions } from 'parametric-human';
import { assembleBaby } from 'parametric-human/babies';
import { assembleChild, childRecipe, drawChild } from 'parametric-human/children';
import { loadBaby, loadChild, loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';
import { solveChestMotion } from 'parametric-human/solvers';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { underlayers, surgery, sides } = contract.chest, folder = process.env.HUMAN_BASES, files = folder ? await readdir(folder) : [];
const scars = ['mastectomy_scar', 'chest_masculinisation_scar', 'inframammary_scar', 'anchor_scar', 'lollipop_scar', 'abdominal_scar', 'caesarean_scar'];
const skinOf = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
const topOf = figure => figure.lod[0].filter(mesh => /^Garment_(top|outerwear)/.test(mesh.material.name));
const arms = { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 } };
const lying = { standing: {}, forward: { pitch: 90 }, back: { pitch: -90 }, side: { pitch: -90, roll: 90 } };

test('support and operations take known names, for adults', () => {
  const base = syntheticHuman(), make = recipe => () => assembleHuman(base, recipe).dispose();
  assert.throws(make({ underlayer: 'corset' }), /Unknown underlayer corset/);
  assert.throws(make({ chest: { implant: 'l' } }), /chest\.implant as one of left, right, both/);
  assert.throws(make({ chest: { implant: 'both', mastectomy: 'left' } }), /Two operations/);
  for (const recipe of [{ underlayer: 'sports' }, { chest: { flap: 'left' } }, { skin: { marks: [{ id: 'anchor_scar' }] } }]) assert.throws(make({ ...recipe, age: 17.9 }), /for adult figures/);
  make({ underlayer: 'none' })();
});

test('operations and underlayers are drawn only on demand, and never for a child', () => {
  const plain = samplePeople({ count: 40, seed: 5 }), asked = samplePeople({ count: 40, seed: 5, surgery: true });
  assert.deepEqual(asked.map(({ surgery: _, ...person }) => person), plain);
  for (const person of plain) assert.doesNotMatch(JSON.stringify(appearanceOf(person)), /underlayer|implant|mastectomy|flap|caesarean|anchor_scar/);
  const women = samplePeople({ count: 3000, seed: 8, sex: 'female', age: [18, 85], surgery: true }).map(person => appearanceOf(person, { underlayers: true }));
  const share = found => women.filter(found).length / women.length, marked = id => ({ skin }) => skin.marks?.some(mark => mark.id === id);
  assert.ok(Math.abs(share(({ chest }) => surgery.some(name => chest[name])) - .035) < .02, 'operated ' + share(({ chest }) => surgery.some(name => chest[name])));
  assert.ok(share(marked('caesarean_scar')) > .12 && share(marked('caesarean_scar')) < .3, 'caesarean ' + share(marked('caesarean_scar')));
  assert.ok(share(({ underlayer }) => underlayer === 'everyday') > .4 && share(({ underlayer }) => !underlayer) > .05);
  assert.throws(() => samplePeople({ surgery: -1 }), /surgery/);
  for (const child of samplePeople({ count: 60, seed: 3, children: 1, surgery: 50 })) assert.ok(child.surgery === undefined && !/underlayer|scar"|chest/.test(JSON.stringify(childRecipe(child)).replace(/bcg[a-z_]*scar"/g, '')));
  const u = () => .4;
  for (const ages of [[3.5, 6], [6, 10], [10, 13]]) assert.doesNotMatch(JSON.stringify(childRecipe(drawChild(u, { ages }))), /underlayer|mastectomy|implant/);
});

for (const file of files.filter(name => /^child_.*\.glb$/.test(name))) test(file + ' refuses support, operations and their scars', async () => {
  const base = await loadChild(join(folder, file)), { age, nativeHeight } = Object.values(base.scene.userData).find(meta => meta?.kind === 'child'), tall = age > 13.5 && { stature: nativeHeight }, make = recipe => () => assembleChild(base, { ...tall, ...recipe }).dispose();
  for (const underlayer of underlayers) assert.throws(make({ underlayer }), /underlayer/);
  for (const name of surgery) for (const side of sides) assert.throws(make({ chest: { [name]: side } }), /chest/);
  for (const id of scars) assert.throws(make({ skin: { marks: [{ id }] } }), /for adult figures/);
  const child = assembleChild(base, { ...tall });
  assert.equal(child.chest, undefined);
  child.setPose({ root: { pitch: 90 } });
  for (const mesh of child.lod.flat()) assert.ok(!Object.keys(mesh.morphTargetDictionary ?? {}).some(name => name.startsWith('chest')), 'no load');
  child.dispose();
});

if (files.includes('baby.glb')) test('baby.glb refuses support, operations and their scars', async () => {
  const base = await loadBaby(join(folder, 'baby.glb'));
  for (const recipe of [{ underlayer: 'none' }, { chest: { implant: 'both' } }, { skin: { marks: [{ id: 'mastectomy_scar' }] } }]) assert.throws(() => assembleBaby(base, recipe), /the recipe of a baby/);
  const baby = assembleBaby(base);
  assert.equal(baby.chest, undefined);
  for (const mesh of baby.lod.flat()) assert.ok(!Object.keys(mesh.morphTargetDictionary ?? {}).some(name => name.startsWith('chest')), 'no load');
  baby.dispose();
});

for (const file of files.filter(name => name.endsWith('_base.glb'))) {
  const base = await loadHuman(join(folder, file)), female = file.startsWith('female'), full = { size: .6, droop: .3 };
  // The apex in the axes of the trunk, in millimetres.
  const apexes = figure => {
    const spine = figure.bones.spine_03, at = spine.getWorldPosition(new Vector3()), back = figure.root.quaternion.clone().invert();
    return ['l', 'r'].map(side => figure.chest.apex(side).position.sub(at).applyQuaternion(back).multiplyScalar(1000));
  };

  test(file + ' underlayers lift, gather and flatten, and keep the volume', () => {
    const at = {};
    for (const underlayer of underlayers) {
      const figure = assembleHuman(base, { chest: full, underlayer, level: 'crowd' });
      at[underlayer] = { apex: apexes(figure)[0], volume: figure.chest.volume.l, swing: figure.chest.swing };
      figure.dispose();
    }
    const { none, bralette, everyday, sports, binder } = at;
    for (const [name, { volume }] of Object.entries(at)) assert.ok(Math.abs(volume / none.volume - 1) < .05, name + ' has ' + volume + ' of ' + none.volume);
    assert.ok(everyday.apex.y - none.apex.y > 12 && everyday.apex.y > bralette.apex.y && bralette.apex.y > none.apex.y, 'lifted');
    assert.ok(everyday.apex.x < none.apex.x - 3, 'gathered');
    assert.ok(none.apex.z - sports.apex.z > 4 && none.apex.z - binder.apex.z > 18, `flat by ${none.apex.z - sports.apex.z} and ${none.apex.z - binder.apex.z} mm`);
    assert.ok(binder.swing.damping > sports.swing.damping && sports.swing.damping > everyday.swing.damping && everyday.swing.damping > none.swing.damping);
  });

  test(file + ' gives way to gravity in every posture, less so with support or an implant', () => {
    const ways = {};
    for (const [name, recipe] of Object.entries({ plain: { chest: full }, sports: { chest: full, underlayer: 'sports' }, implant: { chest: { ...full, implant: 'left' } } })) {
      const figure = assembleHuman(base, { ...recipe, level: 'live' }), skin = skinOf(figure), before = skin.morphTargetInfluences.length;
      figure.setPose({ joints: arms });
      assert.equal(figure.chest.load, null);
      assert.equal(skin.morphTargetInfluences.length, before, 'nothing to draw while upright');
      const [standing] = apexes(figure), own = ways[name] = {};
      for (const [posture, root] of Object.entries(lying)) {
        figure.setPose({ root, joints: arms });
        own[posture] = apexes(figure).map((p, i) => i ? p : p.sub(standing));
      }
      figure.setPose({ root: { pitch: 90 }, joints: arms });
      figure.chest.settle({ on: 'front' });
      own.front = apexes(figure)[0].sub(standing);
      // Back upright it is the same as before.
      figure.setPose({ joints: arms });
      assert.ok(apexes(figure)[0].distanceTo(standing) < 1e-6);
      figure.dispose();
    }
    const { plain, sports, implant } = ways;
    assert.ok(plain.forward[0].z > (female ? 6 : 3) && plain.forward[0].y > 8, 'hangs forward ' + plain.forward[0].toArray());
    assert.ok(plain.back[0].z < -9 && plain.back[0].x > 6 && plain.back[0].y > 8, 'flat and to the side ' + plain.back[0].toArray());
    assert.ok(plain.side[0].x > 6, 'to the side ' + plain.side[0].toArray());
    assert.ok(plain.front.z < plain.forward[0].z - 15, 'pressed ' + plain.front.toArray());
    for (const posture of ['forward', 'back', 'side']) for (const less of [sports, implant]) assert.ok(less[posture][0].length() < .75 * plain[posture][0].length(), posture);
  });

  test(file + ' loses one side alone, or both', () => {
    for (const [mastectomy, flat] of [['left', ['l']], ['right', ['r']], ['both', ['l', 'r']]]) {
      const figure = assembleHuman(base, { chest: { ...full, mastectomy }, level: 'crowd' }), { volume } = figure.chest;
      for (const side of ['l', 'r']) assert.ok(flat.includes(side) ? volume[side] < (female ? .02 : .16) : volume[side] > .6, mastectomy + ' ' + side + ' ' + volume[side]);
      figure.dispose();
    }
  });

  test(file + ' skin stays whole and under its clothes in every posture', () => {
    const wardrobes = [['basic_top', 'trousers'], ['oxford_shirt', 'jeans'], ['long_sleeve', 'trousers'], female ? ['wrap_dress'] : ['jacket', 'trousers']];
    const chests = [{ chest: { size: .6, droop: .3 } }, { chest: { size: 1, droop: .6 } }, { chest: full, underlayer: 'everyday' }, { chest: { ...full, mastectomy: 'left' }, underlayer: 'binder' }];
    for (const [k, wardrobe] of wardrobes.entries()) for (const j of process.env.HUMAN_SWEEP ? chests.keys() : [k]) {
      const figure = assembleHuman(base, { ...chests[j], wardrobe, level: 'live' }), skin = skinOf(figure);
      const trunk = Array.from({ length: skin.geometry.attributes.skinIndex.count }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + (/^(spine|clavicle|scapula)/.test(skin.skeleton.bones[skin.geometry.attributes.skinIndex.getComponent(i, k)].name) && skin.geometry.attributes.skinWeight.getComponent(i, k)), 0) > .5);
      const low = figure.bones.spine_03.getWorldPosition(new Vector3()).y, rest = fittedPositions(skin), above = Array.from({ length: rest.length / 3 }, (_, i) => rest[3 * i + 1] > low - .02);
      const through = () => firstCrossing([skin], topOf(figure), { includeA: (mesh, ids) => ids.every(i => trunk[i] && above[i]) });
      for (const [posture, root] of Object.entries(lying)) {
        figure.setPose({ root, joints: arms });
        const now = through();
        // What the pose does by itself to the cloth isn't the matter here.
        figure.chest.clear();
        const before = now && through();
        assert.ok(!now || before, `${wardrobe} ${JSON.stringify(chests[j])} ${posture}: skin through ${now?.meshB.material.name} at ${now?.point.toArray().map(v => v.toFixed(3))}`);
      }
      figure.dispose();
    }
  });

  test(file + ' bends clothes and skin of every build to real places', () => {
    const builds = Object.keys(contract.presets.build);
    for (const recipe of [...builds.map(build => ({ build })), { build: 'soft', age: 78 }, { pregnancy: 36 }]) {
      const figure = assembleHuman(base, { ...recipe, wardrobe: ['basic_top', 'trousers'] });
      figure.setPose({ joints: { ...arms, spine: { lean: 28 } } });
      for (const mesh of figure.lod.flat()) for (const kind of ['position', 'normal']) for (const { name, array } of mesh.geometry.morphAttributes[kind] ?? []) {
        assert.ok(array.every(Number.isFinite), JSON.stringify(recipe) + ' ' + mesh.material.name + ' ' + kind + ' ' + name);
      }
      figure.dispose();
    }
  });

  test(file + ' swings when it runs, and support takes most of that', () => {
    const range = {};
    for (const underlayer of ['none', 'everyday', 'sports', 'binder']) {
      const figure = assembleHuman(base, { chest: full, underlayer, level: 'live' });
      figure.setPose({ joints: arms });
      // Ten kilometres an hour: 2.7 steps a second, and the trunk goes up and down by 9 cm.
      const rate = 2.7, high = .045, w = 2 * Math.PI * rate, ends = [Infinity, -Infinity];
      let previous;
      for (let i = 0; i < 180; i++) {
        const t = i / 60;
        previous = solveChestMotion(figure.skeleton, { swing: figure.chest.swing, previous, acceleration: [0, -high * w * w * Math.sin(w * t), 0] }, i ? 1 / 60 : 0);
        figure.chest.settle({ motion: previous });
        if (t < 1.5) continue;
        const { y } = apexes(figure)[0];
        ends[0] = Math.min(ends[0], y);
        ends[1] = Math.max(ends[1], y);
      }
      range[underlayer] = ends[1] - ends[0];
      figure.dispose();
    }
    const { none, everyday, sports, binder } = range;
    assert.ok(none > (female ? 45 : 25) && none < 110, 'free ' + none + ' mm');
    assert.ok(everyday < .8 * none && sports < .6 * none && binder <= sports, JSON.stringify(range));
  });

  test(file + ' scars of operations show on light and dark skin', () => {
    for (const skinHex of ['#f0cdb4', '#5a3a28']) for (const id of scars) {
      const colour = marks => {
        const figure = assembleHuman(base, { chest: { size: .3, ...id === 'mastectomy_scar' && { mastectomy: 'both' } }, skinHex, skin: { marks }, level: 'live' }), map = skinOf(figure).userData.wholeColour(1024).image;
        figure.dispose();
        return map.data;
      };
      const [without, fresh, old] = [[], [{ id, months: 1 }], [{ id, months: 120 }]].map(colour);
      const changed = data => { let n = 0; for (let i = 0; i < data.length; i += 4) n += Math.abs(data[i] - without[i]) + Math.abs(data[i + 1] - without[i + 1]) > 8; return n; };
      assert.ok(changed(fresh) > 8 && changed(old) > 4, `${id} on ${skinHex}: ${changed(fresh)} and ${changed(old)} texels`);
    }
  });
}
