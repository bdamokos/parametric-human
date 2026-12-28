import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { slackOf } from '../src/mouth/smile.mjs';
import { band, body, seen, through } from './support/mouth.mjs';
import { skinFields } from '../src/skin/fields.mjs';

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
  const base = await loadHuman(join(folder, file));
  const human = assembleHuman(base, { level: 'live' });
  const corners = (morphs, level) => {
    human.setPose({ morphs });
    const seam = band(human, -1.5, 1.5, undefined, level);
    return [1, -1].map(side => seam.reduce((a, b) => side * b.x > side * a.x ? b : a));
  };

  test(file + ' the corners of the mouth stay up in a laugh', () => {
    for (const level of [0, 1]) {
      const smile = corners({ expr_smile_duchenne: 1 }, level), open = corners(laugh, level), shout = corners({ jaw_open: .35 }, level), rest = corners({}, level);
      for (const i of [0, 1]) {
        const drop = 1000 * (smile[i].y - open[i].y), loose = 1000 * (rest[i].y - shout[i].y);
        assert.ok(loose > 3.5 && drop < .4 * loose, 'corner ' + i + ' at level ' + level + ' drops ' + drop + ' mm, without a smile ' + loose);
      }
    }
  });

  test(file + ' a felt smile bares the teeth evenly, a posed or sealed one keeps them covered', () => {
    const gap = w => {
      human.setPose({ morphs: { expr_smile_duchenne: w } });
      return human.mouth.opening;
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

  test(file + ' cheek normal smoothing leaves resting normals exact and smooths beside the mouth in a laugh', () => {
    const body = human.lod[0].find(m => m.material.name === 'Human_skin');
    human.setPose({});
    const restNormals = body.geometry.attributes.normal.array.slice();
    const { lips } = skinFields(body);

    human.setPose({ morphs: laugh });
    const laughNormals = body.geometry.attributes.normal.array.slice();
    let cheekChanged = 0, lipMaxDiff = 0;
    for (let i = 0; i < lips.count; i++) {
      const diff = Math.hypot(
        laughNormals[3 * i] - restNormals[3 * i],
        laughNormals[3 * i + 1] - restNormals[3 * i + 1],
        laughNormals[3 * i + 2] - restNormals[3 * i + 2],
      );
      if (lips.get(i) <= 8) lipMaxDiff = Math.max(lipMaxDiff, diff);
      else if (diff > 1e-4) cheekChanged++;
    }
    assert.ok(cheekChanged > 100, 'expected beside-mouth cheek normals to blend during laugh: ' + cheekChanged);
    assert.equal(lipMaxDiff, 0, 'lip-edge normals must stay untouched: ' + lipMaxDiff);

    human.setPose({});
    const afterRest = body.geometry.attributes.normal.array;
    let restMaxDiff = 0;
    for (let i = 0; i < restNormals.length; i++) restMaxDiff = Math.max(restMaxDiff, Math.abs(afterRest[i] - restNormals[i]));
    assert.equal(restMaxDiff, 0, 'returning to rest must restore exact resting normals: ' + restMaxDiff);
  });

  // Smoothing shading normals can hide a steep wall in soft light. Measure
  // how far the drawn triangles turn, and how much skin turns away from a
  // light above and to the side of each cheek.
  test(file + ' a broad laugh lifts the older cheek without a shelf beside the nose', t => {
    const older = assembleHuman(base, {
      age: 75, level: 'live', face: { cheeks: .5, cheekbones: .5, mouth_width: .8 },
      morphs: { face_narrow: .5, weight: 1, body_fat_soft: 1 },
    });
    t.after(() => older.dispose());
    const skin = body(older), { index, attributes: { position, normal } } = skin.geometry, { lips } = skinFields(skin);
    const start = [position, normal].map(attr => attr.array.slice());
    const eye = side => older.bones['eye_' + side].getWorldPosition(new Vector3());
    const centre = eye('l').lerp(eye('r'), .5);
    const at = i => skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld).sub(centre).multiplyScalar(1000);
    const rest = new Map(), moved = new Map();
    for (let i = 0; i < position.count; i++) {
      if (lips.get(i) <= 8.5) continue;
      const p = at(i), x = Math.abs(p.x);
      if (x > 21 && x < 55 && p.y < -25 && p.y > -72 && p.z > -12) rest.set(i, p);
    }
    older.setPose({ morphs: { expr_smile_duchenne: 1, expr_laugh: 1, expr_jaw_drop: .5, expr_lid_tighten: .55 } });
    let lift = 0, count = 0;
    for (const [i, p] of rest) {
      const q = at(i);
      moved.set(i, q);
      // The apple of the cheek under the outer half of the eye still rises.
      if (Math.abs(p.x) >= 32 && Math.abs(p.x) < 50 && p.y < -30 && p.y >= -48 && p.z > 0) {
        lift += q.y - p.y;
        count++;
      }
    }
    assert.ok(lift / count > 6, `cheek rose ${lift / count} mm`);
    let worst = 1, area = 0, away = 0;
    for (let k = 0; k < index.count; k += 3) {
      const a = index.getX(k), b = index.getX(k + 1), c = index.getX(k + 2);
      if (!rest.has(a) || !rest.has(b) || !rest.has(c)) continue;
      const before = new Triangle(rest.get(a), rest.get(b), rest.get(c));
      const after = new Triangle(moved.get(a), moved.get(b), moved.get(c));
      const n = after.getNormal(new Vector3());
      worst = Math.min(worst, before.getNormal(new Vector3()).dot(n));
      area += after.getArea();
      if (n.dot(new Vector3(Math.sign(after.a.x) * 2.2, 1.85, 1.35)) < 0) away += after.getArea();
    }
    assert.ok(worst > .4, `steepest facet turned ${Math.acos(worst) * 180 / Math.PI} degrees`);
    assert.ok(away / area < .12, `${100 * away / area}% turns away from the light`);
    older.setPose({});
    for (const [k, attr] of [position, normal].entries()) assert.ok(start[k].every((v, i) => v === attr.array[i]), 'changed at rest');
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
