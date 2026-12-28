import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createFluidMesh, figureOpenings, figureSurface } from '../src/physiology/fluid-mesh.mjs';
import { arterialPressure, bloodLook, bloodOf, bloodStage, bruiseAbsorption, bruisePigments, planBleeding, woundFlow } from '../src/solvers/bleeding.mjs';
import { viscosityAt } from '../src/solvers/biofluids.mjs';
import { planeSurface } from '../src/solvers/fluid-surface.mjs';
import { woundStage } from '../src/shared/healing.mjs';
import { asPigments, labOf, pigments, shift, veinTint } from '../src/skin/tone.mjs';
import { skinTraits } from '../src/skin.mjs';

test('blood is as thick as measured, more so when slow, cold or rich in cells', () => {
  const at = (rate, options) => viscosityAt(bloodOf({ temperature: 37, ...options }), rate);
  // Merrill 1969: 3 to 5 mPa s at high shear, several times that near rest.
  assert.ok(at(200) > .003 && at(200) < .0055, String(at(200)));
  assert.ok(at(1) > 2 * at(200));
  assert.ok(at(100, { haematocrit: .6 }) > at(100) && at(100, { temperature: 20 }) > at(100));
  assert.throws(() => bloodOf({ haematocrit: .9 }), RangeError);
});

test('an artery spurts with the heart, a vein flows evenly, and a hand stops both', () => {
  const beats = kind => Array.from({ length: 60 }, (_, i) => woundFlow(kind, i / 60, { beatsPerMinute: 60 }).speed), swing = list => (Math.max(...list) - Math.min(...list)) / Math.max(...list);
  assert.ok(swing(beats('arterial')) > .4 && swing(beats('venous')) < .15);
  const phases = Array.from({ length: 100 }, (_, i) => arterialPressure(i / 100));
  assert.ok(Math.abs(Math.min(...phases) - 78) < 2 && Math.abs(Math.max(...phases) - 122) < 2);
  assert.ok(Math.abs(arterialPressure(.9999) - arterialPressure(0)) < .5);
  const pressed = [10, 400];
  assert.ok(woundFlow('venous', 20, { pressed }).flow < 1e-12);
  assert.ok(woundFlow('venous', 401, { pressed }).flow < 1e-12);
  assert.ok(woundFlow('venous', 401, { pressed: [10, 40] }).flow > 0);
});

test('a film of blood sets in minutes, dries from its thin edge and turns brown', () => {
  assert.ok(bloodStage(30).gel < .05 && bloodStage(900).gel > .9);
  assert.ok(bloodStage(900, { height: 2e-5 }).dry > .95 && bloodStage(900, { height: 4e-4 }).dry < .05);
  assert.ok(bloodStage(900, { clotting: 0 }).gel === 0);
  const wet = bloodLook(1e-4, bloodStage(5)), old = bloodLook(1e-4, bloodStage(20000)), light = c => labOf(c.rgb)[0];
  assert.ok(light(old) < light(wet) - 8 && old.roughness > wet.roughness + .3);
  assert.ok(light(bloodLook(1e-4, {}, { oxygen: .97 })) > light(bloodLook(1e-4, {}, { oxygen: .65 })) + 4);
});

test('a wound that seeps runs down, clots and stops', () => {
  const plan = options => planBleeding({ kind: 'nosebleed', at: [0, 1, 0], surfaces: [planeSurface({ normal: [0, 0, 1], rough: 4e-5 })], duration: 60, ...options }), way = p => p.runs[0].points[0][1] - p.runs[0].points.at(-1)[1];
  assert.ok(way(plan()) > .05);
  assert.ok(way(plan({ kind: 'capillary' })) < way(plan()));
  const small = plan({ kind: 'capillary', duration: 600 });
  // A graze sends down a few centimetres, on blood thinners more.
  assert.ok(way(small) > .005 && way(small) < .12, String(way(small)));
  assert.ok(way(plan({ kind: 'capillary', duration: 600, clotting: .2 })) > way(small));
  assert.throws(() => plan({ kind: 'internal' }), /not one of arterial/);
});

// Fitzpatrick I to VI.
const SKINS = ['#f3d5c0', '#e0b394', '#c79071', '#a56b4c', '#6b4630', '#3a2219'].map(hex => pigments([1, 3, 5].map(i => {
  const x = parseInt(hex.slice(i, i + 2), 16) / 255;
  return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
})));
const bruised = (skin, days) => {
  const { melanin, blood, vein } = asPigments(bruiseAbsorption(days, { amount: 2 }), skin), tint = veinTint(skin.melanin);
  return labOf(skin.rgb.map((x, k) => x * shift(melanin, Math.min(1, blood), k, skin.filter) * Math.exp(-vein * tint[k])));
};

test('the pigments of a bruise follow one another and none comes from nowhere', () => {
  let green = 0, yellow = 0;
  for (let d = 0; d <= 30; d += .25) {
    const p = bruisePigments(d);
    assert.ok(p.haemoglobin + p.biliverdin + p.bilirubin <= 1 + 1e-9);
    for (const x of Object.values(p)) assert.ok(x >= -1e-9);
    if (p.biliverdin > bruisePigments(green).biliverdin) green = d;
    if (p.bilirubin > bruisePigments(yellow).bilirubin) yellow = d;
  }
  assert.ok(green > .5 && green < yellow && yellow < 9, green + ' ' + yellow);
  // Langlois and Gresham 1991: no yellow before 18 hours.
  assert.ok(bruisePigments(.75).bilirubin < .06);
});

test('bruises turn from red over blue to yellow on every skin, and show less the darker it is', () => {
  let before = Infinity;
  for (const skin of SKINS) {
    const own = labOf(skin.rgb), off = d => bruised(skin, d).map((x, i) => x - own[i]), size = d => Math.hypot(...off(d));
    assert.ok(off(.1)[1] > off(3)[1] && off(.1)[1] > 0, 'red first');
    assert.ok(off(1.5)[2] < off(7)[2], 'blue before yellow');
    assert.ok(size(2) > 3 && size(2) < before && size(25) < .35 * size(2), skin.melanin + ' ' + size(2));
    before = size(2);
  }
});

test('a graze oozes, crusts over, and the crust falls off new skin', () => {
  assert.equal(woundStage(0).wet, 1);
  assert.ok(woundStage(3).crust > .9 && woundStage(3).wet === 0);
  assert.ok(woundStage(15).crust === 0 && woundStage(15).pink > .9 && woundStage(70).pink === 0);
  assert.equal(skinTraits({ marks: [{ id: 'scrape' }] }).marks[0].days, 0);
  assert.equal(skinTraits({ marks: [{ id: 'bruise' }] }).marks[0].days, 3);
  assert.equal(skinTraits({ marks: [{ id: 'cut', days: 4 }] }).marks[0].days, 4);
  assert.throws(() => skinTraits({ marks: [{ id: 'keloid', days: 4 }] }), /field of a keloid days/);
});

const folder = process.env.HUMAN_BASES;
for (const family of ['female', 'male']) test(`a nosebleed on the ${family} base crosses the lips, reaches the chin and moves with the head`, { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { level: 'live' });
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const open = figureOpenings(human);
  for (const name of ['mouth', 'nostril', 'eye']) assert.ok(open[name + '_l'].at[0] > .005 && open[name + '_r'].at[0] < -.005, name);
  assert.ok(open.eye_l.at[1] > open.nostril_l.at[1] && open.nostril_l.at[1] > open.mouth.at[1] + .012);
  const { at } = open.nostril_l, skin = figureSurface(human, { near: { at, reach: .16 } }), plan = planBleeding({ kind: 'nosebleed', at, surfaces: [skin], duration: 60 }), [run] = plan.runs;
  assert.ok(at[1] - Math.min(...run.points.map(p => p[1])) > .045, 'ends above the chin');
  // Nowhere more than the gap between the lips away from the skin.
  for (const p of run.points) assert.ok(skin.closest(p, .006), String(p));
  const blood = createFluidMesh(plan), film = blood.object.getObjectByName('Fluid_film'), place = () => film.geometry.attributes.position.array.slice();
  blood.update(50);
  const before = place();
  human.setPose({ surfaceY: 0, joints: { head: { yaw: 30 } } });
  human.root.updateMatrixWorld(true);
  blood.update(50, { skin: skin.read() });
  const after = place(), turned = figureSurface(human, { near: { at, reach: .2 } });
  let moved = 0;
  for (let i = 0; i < after.length; i += 300) {
    moved = Math.max(moved, Math.hypot(...[0, 1, 2].map(k => after[i + k] - before[i + k])));
    // The drop under the chin hangs down by as much as 5 mm.
    assert.ok(turned.closest([...after.slice(i, i + 3)], .006), 'off the skin');
  }
  assert.ok(moved > .01);
  blood.dispose();
  human.dispose();
});
