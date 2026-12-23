import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { band, seen } from './support/mouth.mjs';

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => /^(female|male)_base\.glb$/.test(name)) : [];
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
}
