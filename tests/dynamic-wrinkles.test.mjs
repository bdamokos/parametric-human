// Lines that a face folds into and the blood that moves in it, on young and old, fair and dark adults.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { sampleBloodFlow } from 'parametric-human/solvers/blood-flow';
import { chartAt, onHead, uvAt } from '../src/skin/chart.mjs';
import { foldPull } from '../src/skin/creases.mjs';
import { skinFields } from '../src/skin/fields.mjs';
import { openings } from '../src/skin/film.mjs';
import { rising } from '../src/skin/flush-tint.mjs';
import { BLOOD, labOf, lossSeen, pigments } from '../src/skin/tone.mjs';

const folder = process.env.HUMAN_BASES, options = { skip: !folder && 'Set HUMAN_BASES' };
const both = (name, w) => ({ [name + '_l']: w, [name + '_r']: w });
// A layer of lines, across the face (0) or down it (1), and a box of the face map on both sides.
const places = {
  forehead: [0, [0, .1], [.16, .23]], frown: [1, [.012, .035], [.265, .315]], crow: [0, [.17, .22], [.32, .38]], lid: [0, [.085, .135], [.375, .395]],
  fold: [1, [.1, .125], [.5, .6]], chin: [0, [0, .035], [.66, .695]],
};
// What opens each place, at a weight from 0 to 1.
const drives = {
  forehead: w => ({ expr_brow_raise: w, expr_inner_brow_raise: w }), frown: w => ({ expr_brow_furrow: w }), crow: w => ({ expr_smile_duchenne: w }),
  lid: w => ({ expr_lid_tighten: w }), fold: w => ({ expr_smile_duchenne: w }), chin: w => ({ expr_chin_frown: w }),
};

// A function from the weights of a face to how far its lines stand open, on average over each place.
function reader(base, age) {
  const human = assembleHuman(base, { level: 'live', age, wardrobe: ['basic_top', 'trousers'] }), body = human.lod[0].find(({ material }) => material.name === 'Human_skin');
  const { uv } = body.geometry.attributes, { creases } = skinFields(body), at = Object.fromEntries(Object.keys(places).map(name => [name, []]));
  const count = human.skin.strain()[0].length / 3;
  for (let i = 0; i < count; i++) if (onHead(uv.getX(i), uv.getY(i))) {
    const [s, y] = chartAt(uv.getX(i), uv.getY(i));
    for (const [name, [, [s0, s1], [y0, y1]]] of Object.entries(places)) if (Math.abs(s) >= s0 && Math.abs(s) <= s1 && y >= y0 && y <= y1) at[name].push(i);
  }
  const read = morphs => {
    human.setPose({ morphs });
    const open = openings(human.skin.strain()[0], creases, human.skin.uniforms.skinGive.value);
    return Object.fromEntries(Object.entries(at).map(([name, list]) => [name, list.reduce((sum, i) => sum + open[2 * i + places[name][0]], 0) / list.length]));
  };
  return Object.assign(read, { human });
}

for (const file of ['female_base', 'male_base']) test('the lines of ' + file + ' follow the muscles, more on an old face than on a young one', options, async () => {
  const base = await loadHuman(join(folder, file + '.glb')), young = reader(base, 22), old = reader(base, 68), rest = { young: young({}), old: old({}) };
  for (const [name, drive] of Object.entries(drives)) {
    const steps = [0, .15, .3, .45, .6, .8, 1], fresh = steps.map(w => young(drive(w))[name]), aged = steps.map(w => old(drive(w))[name]);
    const said = name + ': ' + [fresh, aged].map(list => list.map(x => x.toFixed(2)).join()).join(' and ');
    // At rest and with a hint of an expression a young face stays smooth. The lower lid has its one fine line.
    assert.ok(fresh[0] < (name === 'lid' ? .15 : .06), said);
    assert.ok(fresh[1] < fresh[0] + .1, said);
    // The whole expression draws lines that anyone sees. A young smile folds in its shape and takes less.
    assert.ok(fresh.at(-1) > (name === 'fold' ? .35 : .5), said);
    // Lines of age are there before, deepen from where they are and have room left to do so.
    assert.ok(aged[0] > 3 * fresh[0] && aged[0] > .25, said);
    assert.ok(aged.at(-1) > aged[0] + .15 && aged.at(-1) > 1.3 * fresh.at(-1), said);
    // More of an expression never closes a line, nor does it snap open.
    for (const list of [fresh, aged]) for (let i = 1; i < list.length; i++) {
      assert.ok(list[i] > list[i - 1] - .005, 'closes: ' + said);
      assert.ok(list[i] - list[i - 1] < .45, 'snaps: ' + said);
    }
  }
  // A polite smile leaves the eyes alone, and a frown the forehead of the young.
  const polite = young(both('expr_smile_social', 1)).crow, felt = young(drives.crow(1)).crow;
  assert.ok(polite < .15 && polite < felt / 4, polite + ' against ' + felt);
  assert.ok(young(drives.frown(1)).forehead < .1);
  // The same face has the same lines whatever came before it.
  young(drives.chin(1));
  assert.deepEqual(young({}), rest.young);
  assert.deepEqual(old({}), rest.old);
  young.human.dispose();
  old.human.dispose();
});

test('faces that are not grown get no lines round the eyes, on the forehead or on the chin', () => {
  let grown = 0;
  for (const name of contract.targets.expression) for (let s = -.3; s <= .3; s += .02) for (let y = 0; y < .86; y += .02) {
    assert.deepEqual(foldPull(name, s, y, false, 0), [0, 0], name);
    grown += foldPull(name, s, y, true, 0)[0] > 0;
  }
  assert.ok(grown > 100);
  // Without lines of age the lines open no further than they always could.
  const creases = { get: () => 1 };
  assert.ok(openings(Float32Array.of(1, 1, 0), creases, { x: .04, y: .21, z: 2, w: 0 }).every(open => open === 1.25));
});

const channel = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4, linear = hex => [1, 3, 5].map(i => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
const tones = ['#e0b79f', '#c68e6e', '#a06a4a', '#7a4c36', '#5a3a2c', '#3a2219'];

test('blood that rises looks red on fair skin and deep and warm on dark skin, never pink or grey', () => {
  const turns = tones.map(hex => {
    const skin = linear(hex), { melanin } = pigments(skin), rest = labOf(skin), rise = rising(melanin), [l, a, b] = labOf(skin.map((c, i) => c * Math.exp(-.5 * rise[i])));
    return { hex, darker: rest[0] - l, redder: a - rest[1], colour: Math.hypot(a, b) / Math.hypot(rest[1], rest[2]) };
  });
  const said = JSON.stringify(turns);
  assert.ok(turns[0].redder > 9, said);
  for (const [i, { darker, redder, colour }] of turns.entries()) {
    assert.ok(darker > 1.5 && redder > .4 && colour > .85, said);
    if (i) assert.ok(redder < turns[i - 1].redder + .05 && darker < turns[i - 1].darker + .05, said);
  }
  // Skin that would turn brick red on brown faces.
  assert.ok(turns[3].redder < 4, said);
});

test('a drained face keeps the colour of the person', options, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), lifts = [];
  for (const skinHex of [tones[0], tones[3], tones[5]]) {
    const human = assembleHuman(base, { level: 'live', skinHex, wardrobe: ['basic_top', 'trousers'] }), { tone, uniforms: { skinBlood } } = human.skin;
    human.setPose({ blood: sampleBloodFlow({ emotion: 'apprehensive_fear', cold: 1 }) });
    const rest = labOf(tone.rgb), [l, a, b] = labOf(tone.rgb.map((c, i) => c * Math.exp(skinBlood.value.z * BLOOD[i])));
    lifts.push(l - rest[0]);
    // Chalk has no colour of its own. Without its blood, skin still has that of its pigment.
    assert.ok(l > rest[0] && Math.hypot(a, b) > .78 * Math.hypot(rest[1], rest[2]), skinHex + ' from ' + rest + ' to ' + [l, a, b]);
    human.dispose();
  }
  assert.ok(lifts[0] > lifts[1] && lifts[1] > lifts[2] && lifts[2] < 1.5, 'lighter by ' + lifts);
  assert.ok(lossSeen(.5) > lossSeen(2.5));
});

test('blush, heat and a flushed region of one feeling do not add up to paint', options, async () => {
  const base = await loadHuman(join(folder, 'male_base.glb')), wide = 512, turns = [];
  for (const skinHex of [tones[0], tones[2], tones[4]]) {
    const human = assembleHuman(base, { level: 'live', skinHex, wardrobe: ['basic_top', 'trousers'] }), body = human.lod[0].find(({ material }) => material.name === 'Human_skin');
    // The middle of the cheek in the picture that other programs get, on average over 9 mm.
    const cheek = blood => {
      human.setPose({ blood });
      const { data } = body.userData.wholeColour(wide).image, sum = [0, 0, 0], [u, v] = uvAt(.15, .47), i = Math.floor(u * wide), j = Math.floor(v * wide);
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) for (let c = 0; c < 3; c++) sum[c] += channel(data[4 * ((j + y) * wide + i + x) + c] / 255) / 25;
      return labOf(sum);
    };
    const rest = cheek({}), red = cheek(sampleBloodFlow({ embarrassment: 1, exertion: 1, regional: true }));
    turns.push([red[0] - rest[0], red[1] - rest[1]]);
    human.dispose();
  }
  const said = JSON.stringify(turns);
  assert.ok(turns.every(([light, redder]) => light < -2 && redder > .5), said);
  assert.ok(turns[0][1] > turns[1][1] && turns[1][1] > turns[2][1] && turns[0][1] < 20 && turns[1][1] < 11 && turns[2][1] < 4, said);
});
