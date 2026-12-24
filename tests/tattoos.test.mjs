import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ShaderLib } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { appearanceOf } from '../src/population/appearance.mjs';
import { tattooRates } from '../src/population/tattoos.mjs';
import { skinTraits } from '../src/skin.mjs';
import { ageInk, clearInk, drawArt, drawTattoos, inkFilter, placeInk, skinTattoo } from '../src/skin/ink.mjs';
import { labOf, pigments } from '../src/skin/tone.mjs';
import { tattooArt } from '../src/skin/tattoo-art.mjs';
import { skinSurface } from '../src/skin/layers.mjs';

const total = ({ data, cell }) => data.reduce((sum, x, i) => sum + (i % 4 === 3 ? x : 0), 0) * cell * cell;
const bar = { size: [20, 20], shapes: [{ line: [[-8, 0], [8, 0]], width: .6 }] };
// The cover across the middle of a drawing, from bottom to top.
const across = ({ w, h, data }) => Array.from({ length: h }, (_, j) => data[4 * (j * w + (w >> 1)) + 3]);

test('a recipe says what is wrong with a tattoo', () => {
  const bad = (fields, error) => assert.throws(() => skinTraits({ tattoos: [{ art: 'rose', ...fields }] }), error);
  bad({ art: 'skull' }, /art is not a drawing/);
  bad({ at: 'nowhere' }, /not one of/);
  bad({ at: 'belly', side: 'left' }, /middle/);
  bad({ at: 'belly', wrap: true }, /arm or a leg/);
  bad({ years: -1 }, /years from 0/);
  bad({ removal: 2 }, /removal from 0 to 1/);
  bad({ ink: 'gold' }, /Unknown ink/);
  bad({ colour: 'red' }, /colour/);
  assert.throws(() => skinTraits({ tattoos: {} }), TypeError);
  assert.deepEqual(skinTraits().tattoos, []);
});

test('every drawing stays inside its size and has solid and open parts', () => {
  for (const art of Object.keys(tattooArt)) {
    const grid = drawArt(art, skinTattoo({ art }, 0)), { w, h, data } = grid, cover = data.filter((_, i) => i % 4 === 3);
    assert.ok(data.every(x => x >= 0 && x <= 1.0001), art);
    assert.ok(cover.some(x => x > .95) && cover.some(x => x === 0), art);
    for (let i = 0; i < w; i++) assert.ok(!cover[i] && !cover[(h - 1) * w + i], art + ' is cut off');
    if (!grid.wrap) for (let j = 0; j < h; j++) assert.ok(!cover[j * w] && !cover[j * w + w - 1], art + ' is cut off');
  }
});

test('a picture becomes ink the right way up', () => {
  const data = new Uint8Array(4 * 16);
  for (let i = 0; i < 4; i++) data.set([200, 20, 20, 255], 4 * i);
  const { w, h, data: out } = drawArt({ image: { data, width: 4, height: 4 } }, { size: 40 }), at = y => out[4 * (Math.floor(y * h) * w + (w >> 1)) + 3];
  assert.ok(at(.85) > .9 && at(.3) === 0);
});

test('ink spreads and fades over the years without a jump', () => {
  const fresh = drawArt(bar, { size: 20 }), ages = [0, .25, 1, 5, 10, 25, 40, 50].map(years => ageInk(fresh, years, 4));
  // Hardly any time: nothing gets lost by the blur itself.
  assert.ok(Math.abs(total(ages[0]) / total(fresh) - 1) < .002);
  let before = { wide: 0, top: 2, sum: Infinity };
  for (const grid of ages) {
    const line = across(grid), top = Math.max(...line), wide = line.filter(x => x > top / 2).length, sum = total(grid);
    assert.ok(wide >= before.wide && top < before.top && sum <= before.sum + 1e-6);
    before = { wide, top, sum };
  }
  assert.ok(before.wide * fresh.cell > 1 && before.sum > .55 * total(fresh), before.wide * fresh.cell + ' mm');
  const lost = ink => total(ageInk(drawArt(bar, { size: 20, ink }), 15, 4));
  assert.ok(lost('yellow') < lost('black'));
});

test('a laser takes shading first and leaves nothing in the end', () => {
  const shade = { size: [20, 20], shapes: [{ fill: [[-8, -8], [8, -8], [8, 8], [-8, 8]], sharp: true, opacity: .25 }] }, heavy = { size: [20, 20], shapes: [{ line: [[-8, 0], [8, 0]], width: 2 }] };
  const left = art => {
    const grid = drawArt(art, { size: 20 }), all = total(grid);
    return [0, .2, .4, .6, .8, 1].map(removal => total(clearInk(grid, removal, 7)) / all);
  };
  const [soft, dense] = [left(shade), left(heavy)];
  for (const list of [soft, dense]) for (let i = 1; i < list.length; i++) assert.ok(list[i] < list[i - 1] || list[i] === 0);
  assert.ok(dense[3] > .1 && dense[3] < .6 && soft[3] < .05 && dense[5] === 0, dense + ' / ' + soft);
});

test('dark skin mutes red ink, and black ink is never a hole', () => {
  const seen = (hex, ink) => {
    const tone = pigments(hex), [{ grid }] = drawTattoos([skinTattoo({ art: { size: [20, 20], shapes: [{ circle: [0, 0], r: 8, ink }] }, years: 1 }, 0)], 1), o = 4 * ((grid.h >> 1) * grid.w + (grid.w >> 1)), a = grid.data[o + 3];
    return hex.map((v, c) => v * (1 - a) + inkFilter(tone)[c] * grid.data[o + c]);
  };
  const fair = [.75, .53, .42], dark = [.06, .03, .018], chroma = rgb => Math.hypot(...labOf(rgb).slice(1)), light = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
  assert.ok(chroma(seen(dark, 'red')) < .6 * chroma(seen(fair, 'red')));
  assert.ok(light(seen(fair, 'black')) > .025 && light(seen(fair, 'black')) < .06);
});

test('sampled adults have tattoos as often as the survey says, when somebody asks', () => {
  for (const [sex, age] of [['female', 24], ['male', 40], ['female', 72]]) {
    const { any } = tattooRates({ sex, age }), n = 1500;
    let found = 0;
    for (let id = 0; id < n; id++) {
      const plain = appearanceOf({ id, sex, age }), asked = appearanceOf({ id, sex, age }, { tattoos: true }), { tattoos = [], ...skin } = asked.skin;
      assert.ok(!plain.skin.tattoos);
      assert.deepEqual({ ...asked, skin }, plain);
      skinTraits({ tattoos });
      assert.ok(tattoos.every(({ years }) => years <= age - 18));
      if (tattoos.length) found++;
    }
    assert.ok(Math.abs(found / n - any) < 4 * Math.sqrt(any * (1 - any) / n), found / n + ', not ' + any);
  }
  assert.equal(tattooRates({ sex: 'male', age: 17 }).any, 0);
});

const folder = process.env.HUMAN_BASES;
if (folder) for (const family of ['female', 'male']) test('tattoos on the ' + family + ' base', async t => {
  const base = await loadHuman(join(folder, family + '_base.glb')), skinOf = human => human.lod[0].find(m => m.material.name === 'Human_skin');
  const build = (skin, more) => assembleHuman(base, { level: 'live', skin, ...more });
  const compiled = mesh => {
    const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
    mesh.material.onBeforeCompile(shader);
    return shader;
  };
  const plain = build({}), inked = build({ tattoos: [{ art: 'rose', at: 'forearm' }] });
  t.after(() => [plain, inked].forEach(human => human.dispose()));
  await t.test('skin without ink has no trace of it', () => {
    const none = compiled(skinOf(plain)), some = compiled(skinOf(inked));
    assert.ok(!/skinInk|SKIN_INK/.test(none.fragmentShader) && !none.uniforms.skinInk);
    assert.match(some.fragmentShader, /SKIN_INK/);
    assert.notEqual(skinOf(plain).material.customProgramCacheKey(), skinOf(inked).material.customProgramCacheKey());
    const { image } = some.uniforms.skinInk.value;
    assert.ok(image.data.some(x => x > 0));
  });
  await t.test('the colour map for other renderers holds the same ink', () => {
    const [none, some] = [plain, inked].map(human => skinOf(human).userData.wholeColour(1024).image.data);
    let dark = 0, light = 0;
    for (let i = 1; i < none.length; i += 4) {
      if (some[i] < .7 * none[i]) dark++;
      if (some[i] > none[i] + 12) light++;
    }
    assert.ok(dark > 100 && !light, dark + ' / ' + light);
  });
  await t.test('a wide drawing keeps its width around the forearm', () => {
    const mesh = skinOf(plain), surface = skinSurface(mesh, mesh.skeleton), place = placeInk(surface, skinTattoo({ art: 'compass', at: 'forearm', size: 60 }, 0), [60, 60]), { index, points, normals } = surface;
    // Walk along the level of the drawing's middle, over every triangle that it cuts.
    let way = 0;
    for (const f of place.faces) {
      const cut = [], corner = [0, 1, 2].map(k => {
        const i = index.getX(f + k), p = points.subarray(3 * i, 3 * i + 3);
        return { p, q: place.map(p, normals.subarray(3 * i, 3 * i + 3)) };
      });
      if (corner.some(({ q }) => !q)) continue;
      for (let k = 0; k < 3; k++) {
        const a = corner[k], b = corner[(k + 1) % 3];
        if (a.q[1] <= 0 === b.q[1] <= 0) continue;
        const s = a.q[1] / (a.q[1] - b.q[1]);
        cut.push({ x: a.q[0] + s * (b.q[0] - a.q[0]), p: [0, 1, 2].map(c => a.p[c] + s * (b.p[c] - a.p[c])) });
      }
      if (cut.length < 2 || Math.abs(cut[0].x - cut[1].x) > 40) continue;
      const [a, b] = cut.sort((m, n) => m.x - n.x), low = Math.max(-30, a.x), high = Math.min(30, b.x);
      if (high > low) way += 1000 * Math.hypot(...a.p.map((v, c) => v - b.p[c])) * (high - low) / (b.x - a.x);
    }
    assert.ok(Math.abs(way - 60) < 3, way + ' mm');
  });
  await t.test('a coarse body carries the ink in its vertex colours', () => {
    const [none, some] = [undefined, { tattoos: [{ art: 'armband', at: 'upper_arm' }] }].map(skin => build(skin, { level: 'crowd' })), colours = human => human.lod[0].find(m => m.material.name === 'Human_skin').geometry.attributes.color?.array ?? [];
    const before = colours(none), after = colours(some);
    assert.ok([...after].filter((x, i) => x < .8 * (before[i] ?? 1)).length > 20);
    none.dispose();
    some.dispose();
  });
  await t.test('nobody below 18 has one', async () => {
    assert.throws(() => build({ tattoos: [{ art: 'rose' }] }, { age: 17 }), /18/);
    const child = await loadChild(join(folder, 'child_10.glb'));
    assert.throws(() => assembleChild(child, { skin: { tattoos: [{ art: 'rose' }] } }), { name: 'RangeError', message: /adult/ });
  });
});
