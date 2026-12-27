// Teeth that differ: options, the frames of the crowns, how a row stands and what
// the lips make of it.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { articulate } from 'parametric-human/solvers';
import { dentition } from '../src/mouth/dentition.mjs';
import { around, faceOf, readCrowns } from '../src/mouth/dentition/crowns.mjs';
import { SHADES, toneOf } from '../src/mouth/dentition/shades.mjs';
import { fitted } from '../src/mouth/fitted.mjs';
import { band, depth, distance, named, seen, surface, through } from './support/mouth.mjs';

// The teeth and gums at rest in bind space, where the crowns are read.
const resting = (human, name, keep) => {
  const mesh = named(human, name), points = fitted(mesh, human.meta.targets.identity);
  return surface({ geometry: mesh.geometry, matrixWorld: new Matrix4(), getVertexPosition: (i, target) => target.fromArray(points, 3 * i) }, keep);
};
const crownsOf = human => {
  const mesh = named(human, 'LOD0_teeth');
  return readCrowns(mesh, fitted(mesh, human.meta.targets.identity));
};
const solid = (human, { first, count }) => {
  const whole = resting(human, 'LOD0_teeth', i => i >= first && i < first + count);
  return { faces: whole.faces, grid: whole.grid, points: whole.points.slice(first, first + count) };
};

test('wrong wishes for teeth are refused in plain words', () => {
  for (const [options, error, words] of [
    [{ shade: 'A9' }, RangeError, /Unknown shade A9/], [{ colour: 'A1' }, RangeError, /Unknown dentition option colour/], [{ gap: '2' }, TypeError, /gap as a number/],
    [{ crowding: 2 }, RangeError, /crowding from 0 to 1/], [{ missing: [18] }, RangeError, /Unknown tooth 18/], [{ missing: 14 }, TypeError, /as a list/], [{ rotate: { 12: 200 } }, RangeError, /from -90 to 90/],
    [{ shift: { 12: { up: 1 } } }, RangeError, /Unknown shift up/], [{ fillings: [{ tooth: 11, material: 'amalgam' }] }, RangeError, /chewing face/], [{ retainer: 'left' }, RangeError, /upper, lower or both/],
  ]) assert.throws(() => dentition(options), thrown => thrown instanceof error && words.test(thrown.message), JSON.stringify(options));
});

test('shades get darker down their group and canines are darker than incisors', () => {
  const light = (shade, kind, share = .3) => { const { r, g, b } = toneOf({ shade, warmth: 0, age: null, years: 0 }, { kind }, () => .5)(share); return .2126 * r + .7152 * g + .0722 * b; };
  for (const group of ['A', 'B', 'C', 'D']) {
    const row = Object.keys(SHADES).filter(name => name[0] === group).map(name => light(name, 'central'));
    assert.ok(row.every((value, i) => !i || value < row[i - 1]), group);
  }
  assert.ok(light('A2', 'canine') < light('A2', 'central') && light('A2', 'central', 1) < light('A2', 'central'));
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => /^(fe)?male_base\.glb$/.test(name)) : [];
const rows = [{ crowding: 1, seed: 1 }, { crowding: 1, seed: 6 }, { gap: 3 }, { overbite: -4 }, { overbite: 3, overjet: 3 }, { overjet: -5 }, { missing: [11, 12, 24, 41], shade: 'A3', age: 70 }];

for (const file of files) {
  test(file + ' without options nothing changes, and disposing gives everything back', async () => {
    const base = await loadHuman(join(folder, file)), plain = assembleHuman(base, { age: 60 }, { plugins: [dentition()] }), before = assembleHuman(base, { age: 60 });
    for (const name of ['LOD0_teeth', 'LOD0_gums', 'LOD1_mouth']) {
      assert.deepEqual(named(plain, name).geometry.attributes.position.array, named(before, name).geometry.attributes.position.array, name);
      assert.equal(named(plain, name).material.customProgramCacheKey(), named(before, name).material.customProgramCacheKey(), name);
    }
    const shared = named(before, 'LOD0_teeth').geometry, human = assembleHuman(base, {}, { plugins: [dentition({ shade: 'B3', crowding: 1, missing: [14], retainer: 'both' })] }), mesh = named(human, 'LOD0_teeth');
    const points = shared.attributes.position.array.slice();
    assert.ok(mesh.geometry.attributes.position !== shared.attributes.position);
    human.dispose();
    assert.ok(mesh.geometry.attributes.position === shared.attributes.position);
    assert.deepEqual(shared.attributes.position.array, points);
    before.dispose();
    plain.dispose();
  });

  test(file + ' each crown has its number, its frame and points on its lip side', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { morphs: { face_narrow: .7, height_delta: -.6 } }, { plugins: [dentition({ missing: [36] })] }), crowns = crownsOf(human);
    assert.deepEqual(crowns.map(c => c.number).sort(), [1, 2, 3, 4].flatMap(tens => [1, 2, 3, 4, 5, 6, 7].map(k => 10 * tens + k)));
    assert.deepEqual(crowns.filter(c => c.missing).map(c => c.number), [36]);
    for (const crown of crowns) {
      const { number, jaw, side, centre, out, up, along, width } = crown;
      assert.equal(side, [2, 3].includes(Math.floor(number / 10)) ? 'l' : 'r');
      assert.equal(Math.sign(centre.x), side === 'l' ? 1 : -1, number + ' stands on the wrong side');
      assert.ok(jaw * up.y > .8 && Math.max(...[out.dot(up), out.dot(along), up.dot(along)].map(Math.abs)) < 1e-6 && width > .004 && width < .012, String(number));
      if (crown.missing) continue;
      const enamel = solid(human, crown), { point, normal } = faceOf(crown, 0, .5);
      assert.ok(distance(point, enamel) < .05 && normal.dot(out) > .9, String(number));
      assert.ok(faceOf(crown, .8, .5).point.sub(faceOf(crown, -.8, .5).point).dot(along) > .5 * width, String(number));
      assert.ok(faceOf(crown, 0, .9).point.sub(faceOf(crown, 0, .1).point).dot(up) > .5 * crown.height, String(number));
    }
    human.dispose();
  });

  test(file + ' teeth move as rigid pieces, neighbours stay apart and the gums hold them', async () => {
    const base = await loadHuman(join(folder, file)), even = assembleHuman(base, {}, { plugins: [dentition({ shade: 'A2' })] }), first = crownsOf(even);
    const bare = human => { const gums = resting(human, 'LOD0_gums'); return crownsOf(human).filter(c => !c.missing).map(c => Math.max(...[.1, .25, .4, .75].map(turn => distance(around(c, 1.2, turn), gums)))); };
    const usual = Math.max(...bare(even));
    for (const options of rows) {
      const human = assembleHuman(base, {}, { plugins: [dentition(options)] }), crowns = crownsOf(human), label = JSON.stringify(options);
      crowns.forEach((crown, k) => {
        if (!options.age) assert.ok(Math.abs(crown.width - first[k].width) < 2e-5 && Math.abs(crown.height - first[k].height) < 2e-5, crown.number + ' changed its form: ' + label);
        const next = crowns[k + 1];
        if (!next || k % 7 === 6 || crown.missing || next.missing) return;
        const usually = depth(solid(even, first[k + 1]).points, solid(even, first[k]));
        const deep = depth(solid(human, next).points, solid(human, crown));
        assert.ok(deep < usually + .45, next.number + ' stands ' + deep.toFixed(2) + ' mm in ' + crown.number + ': ' + label);
      });
      const upper = crowns.filter(c => c.jaw > 0 && !c.missing), lower = crowns.filter(c => c.jaw < 0 && !c.missing && c.number % 10 < 4);
      for (const low of lower) for (const up of upper) if (up.number % 10 < 4 && up.centre.distanceTo(low.centre) < .014) {
        const deep = depth(solid(human, low).points, solid(human, up));
        assert.ok(deep < .4, low.number + ' bites ' + deep.toFixed(2) + ' mm into ' + up.number + ': ' + label);
      }
      const open = Math.max(...bare(human));
      assert.ok(open < usual + 1.2, 'a root stands ' + open.toFixed(2) + ' mm from the gum, ' + usual.toFixed(2) + ' in an even row: ' + label);
      human.dispose();
    }
    even.dispose();
  });

  test(file + ' lips close over every row, reach it for F and stay in front of it', async () => {
    const base = await loadHuman(join(folder, file));
    for (const options of rows) {
      const human = assembleHuman(base, {}, { plugins: [dentition(options)] }), label = JSON.stringify(options);
      for (const pose of [{}, articulate({ PP: 1 }), { morphs: { jaw_open: .2, expr_lip_seal: 1 } }]) {
        human.setPose(pose);
        for (const level of [0, 1]) assert.deepEqual(seen(human, level), ['skin'], label + JSON.stringify(pose) + level);
      }
      human.setPose(articulate({ FF: 1 }));
      const teeth = surface(named(human, 'LOD0_teeth')), lip = band(human, -14, 12, true).filter(p => Math.abs(p.x) < .015);
      // Where the incisors are gone the lip finds the ones that are left, and an open bite is out of its reach.
      if (!(options.overbite < 0)) assert.ok(Math.min(...lip.map(p => distance(p, teeth))) < .6, 'F misses the teeth: ' + label);
      for (const morphs of [{ expr_smile_duchenne: 1, jaw_open: .1 }, { expr_lip_tuck: 1 }, { jaw_open: .5 }, { expr_lip_stretch: 1, expr_lower_lip_depress: .5 }]) {
        human.setPose({ morphs });
        const deep = depth(band(human, -20, 12), surface(named(human, 'LOD0_teeth')));
        assert.ok(deep < .6, 'the lips enter the teeth by ' + deep.toFixed(2) + ' mm: ' + label + JSON.stringify(morphs));
        const out = through(human);
        assert.ok(out < .3, 'the mouth comes ' + out.toFixed(2) + ' mm through the skin: ' + label + JSON.stringify(morphs));
      }
      human.dispose();
    }
  });
}
