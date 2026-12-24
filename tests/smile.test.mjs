import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { slackOf } from '../src/mouth/smile.mjs';
import { band, seen, through } from './support/mouth.mjs';

// A small child has a lip there that already touches its gums at one point.
test('a lip bends evenly beside a point without room behind it', () => {
  const across = Array.from({ length: 21 }, (_, i) => i - 10), mm = across.length;
  // A row of the lower red part, a millimetre from point to point, and the lining five behind it but for one point.
  const rest = Float32Array.from([...across.flatMap(x => [x, 0, -4]), ...across.flatMap(x => [x, x ? 5 : 1, -4])]);
  const chart = { d: [...across.map(() => 4), ...across.map(() => -9)], up: Array(2 * mm).fill(-1), own: Array(2 * mm).fill(1), lining: across.map((_, i) => [mm + i, mm + i]) };
  const room = [...slackOf(chart, rest, new Map())].slice(0, mm);
  assert.ok(room[10] < .5, 'the point itself stays');
  assert.ok(room[0] > 2, 'the far end is free');
  for (let i = 1; i < mm; i++) assert.ok(Math.abs(room[i] - room[i - 1]) < .6, `a step of ${Math.abs(room[i] - room[i - 1]).toFixed(1)} mm`);
});

const folder = process.env.HUMAN_BASES, bases = folder ? await readdir(folder) : [];
const files = bases.filter(name => /^(female|male)_base\.glb$/.test(name));
const laugh = { expr_smile_duchenne: 1, jaw_open: .35, expr_lower_lip_depress: .75, expr_upper_lip_raise_l: .4, expr_upper_lip_raise_r: .4 };

for (const file of files) {
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live' });
  const mouth = (morphs, level) => {
    human.setPose({ morphs });
    const seam = band(human, -1.5, 1.5, undefined, level), sides = [1, -1].map(side => seam.reduce((a, b) => side * b.x > side * a.x ? b : a));
    return { sides, middle: seam.filter(p => Math.abs(p.x) < .004) };
  };

  test(file + ' the corners of the mouth stay up in a laugh', () => {
    for (const level of [0, 1]) {
      const smile = mouth({ expr_smile_duchenne: 1 }, level).sides, open = mouth(laugh, level).sides, shout = mouth({ jaw_open: .35 }, level).sides, rest = mouth({}, level).sides;
      for (const i of [0, 1]) {
        const drop = 1000 * (smile[i].y - open[i].y), loose = 1000 * (rest[i].y - shout[i].y);
        assert.ok(loose > 3.5 && drop < .4 * loose, 'corner ' + i + ' at level ' + level + ' drops ' + drop + ' mm, without a smile ' + loose);
      }
    }
  });

  test(file + ' a felt smile bares the teeth evenly, a posed or sealed one keeps them covered', () => {
    const gap = w => {
      const { middle } = mouth({ expr_smile_duchenne: w }, 0);
      return 1000 * (Math.max(...middle.map(p => p.y)) - Math.min(...middle.map(p => p.y)));
    };
    const gaps = [0, .2, .4, .6, .8, 1].map(gap);
    // No sudden parting between two strengths.
    gaps.slice(1).forEach((g, i) => assert.ok(g > gaps[i] - .3 && g < gaps[i] + 4.5, gaps.join(' ')));
    assert.ok(gaps[5] > gaps[0] + 5, gaps.join(' '));
    assert.ok(seen(human, 0).some(name => /teeth$/.test(name)));
    for (const morphs of [{ smile: 1 }, { expr_smile_duchenne: .2 }, { expr_smile_duchenne: 1, expr_lip_seal: 1 }]) {
      human.setPose({ morphs });
      assert.deepEqual(seen(human, 0), ['skin'], JSON.stringify(morphs));
    }
  });

  test(file + ' a smile stretches the upper lip flat instead of pushing it off the teeth', () => {
    const forward = morphs => {
      human.setPose({ morphs });
      const middle = band(human, 5, 10, false).filter(p => Math.abs(p.x) < .004);
      return 1000 * middle.reduce((sum, p) => sum + p.z / middle.length, 0);
    };
    const rest = forward({});
    for (const morphs of [{ expr_smile_duchenne: 1 }, laugh]) {
      const back = rest - forward(morphs);
      assert.ok(back > 1, back + ' mm back in ' + JSON.stringify(morphs));
    }
  });
}

// A small face has less flesh between its skin and its gums than an adult's.
for (const file of bases.filter(name => /^child_(04|10)\.glb$/.test(name))) test(file + ' smiles and laughs with its gums behind the skin', async () => {
  const human = assembleChild(await loadChild(join(folder, file)));
  for (const morphs of [{ smile: 1 }, { expr_smile_duchenne: .9 }, laugh]) {
    human.setPose({ morphs });
    const depth = through(human);
    assert.ok(depth < .1, depth + ' mm in ' + JSON.stringify(morphs));
  }
});
