// Braces: their options, how they sit on the crowns and how the lips lie over them.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { articulate } from 'parametric-human/solvers';
import { braces } from '../src/mouth/braces.mjs';
import { bracket, elastic, hook, molarTube, steelTie } from '../src/mouth/braces/bracket.mjs';
import { readBraces } from '../src/mouth/braces/options.mjs';
import { depth, distance, named, seen, surface, through } from './support/mouth.mjs';

test('wrong options of braces are refused, and one colour becomes a list', () => {
  assert.deepEqual(readBraces({ ties: '#2f7fd0' }).ties, ['#2f7fd0']);
  assert.equal(readBraces({ ties: 'steel' }).ties, 'steel');
  assert.deepEqual([readBraces().ties, readBraces({ brackets: 'ceramic' }).ties], [['#8d9299'], 'clear']);
  for (const [bad, says] of [[{ jaws: 'left' }, /braces\.jaws/], [{ ties: 'blue' }, /#rrggbb/], [{ ties: [] }, /#rrggbb/], [{ bands: 1 }, /true or false/], [{ colour: '#ffffff' }, /Unknown option/], [{ elastics: 'class1' }, /class2/], [null, /object/]]) {
    assert.throws(() => braces(bad), says);
  }
});

test('the closed parts of a bracket face outwards', () => {
  for (const [name, list] of Object.entries({ wings: bracket(3.2, .2).slice(0, 2), ring: elastic(3.2, 0, .2), wire: steelTie(3.2, 0, .2), hook: [hook(1, 1.4)], tube: [molarTube(3.8, 0)] })) {
    for (const [points, faces] of list) {
      const volume = faces.reduce((sum, [a, b, c]) => sum + new Vector3().crossVectors(points[a], points[b]).dot(points[c]) / 6, 0);
      assert.ok(volume > .02, name + ' ' + volume);
      const edges = new Set(faces.flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]].map(String)));
      assert.ok(faces.every(([a, b, c]) => [[b, a], [c, b], [a, c]].every(edge => edges.has(String(edge)))), name + ' has a hole');
    }
  }
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => /^(fe)?male_base\.glb$/.test(name)) : [];
const PARTS = ['LOD0_braces_metal', 'LOD0_braces_plain'];

for (const file of files) {
  test(file + ' braces lie on the teeth, move with both jaws and leave with the figure', async () => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base, {}, { plugins: [braces({ elastics: 'class2' })] });
    if (!named(human, 'LOD0_teeth')) return human.dispose();
    for (const morphs of [{}, { jaw_open: .7 }]) {
      human.setPose({ morphs });
      const teeth = surface(named(human, 'LOD0_teeth')), metal = surface(named(human, PARTS[0]));
      assert.ok(depth(metal.points, teeth) < .3, 'the wire or a base cuts into a crown');
      assert.ok(metal.points.every(p => distance(p, teeth) < 4), 'something hangs in the air');
    }
    human.setLOD(1);
    assert.ok(human.lod[0].filter(mesh => mesh.name.includes('braces')).every(mesh => !mesh.visible));
    human.dispose();
  });

  test(file + ' lips close over braces and no metal comes through the skin', async () => {
    const base = await loadHuman(join(folder, file));
    for (const recipe of [{}, { face: { lips: -1 } }, { age: 65, morphs: { face_narrow: 1 } }]) {
      const human = assembleHuman(base, recipe, { plugins: [braces()] });
      if (!named(human, 'LOD0_teeth')) return human.dispose();
      for (const [name, pose] of Object.entries({ rest: {}, PP: articulate({ PP: 1 }), FF: articulate({ FF: 1 }), smile: { morphs: { expr_smile_duchenne: 1, jaw_open: .1 } }, wide: { morphs: { jaw_open: .9 } } })) {
        human.setPose(pose);
        const label = JSON.stringify(recipe) + ' ' + name;
        if (name === 'rest' || name === 'PP') assert.deepEqual(seen(human, 0), ['skin'], label);
        assert.equal(through(human), 0, label);
      }
      human.dispose();
    }
  });
}
