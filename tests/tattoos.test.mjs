import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ShaderLib } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { appearanceOf } from '../src/population/appearance.mjs';
import { tattooRates } from '../src/population/tattoos.mjs';
import { skinTraits } from '../src/skin.mjs';
import { ageInk, clearInk, drawArt, drawTattoos, inkFilter, inkWidth, paintingTattoos, placeInk, skinTattoo } from '../src/skin/ink.mjs';
import { labOf, pigments } from '../src/skin/tone.mjs';
import { tattooArt } from '../src/skin/tattoo-art.mjs';
import { skinSurface } from '../src/skin/layers.mjs';
import { finish } from '../src/shared/pose-grid.mjs';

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
  for (const line of ['L 1 2', 'M 1 2 Q 3 4 5 6', 'M 1 2 C 3 4 5', '']) bad({ art: { size: [20, 20], shapes: [{ line }] } }, /path/);
  assert.throws(() => skinTraits({ tattoos: {} }), TypeError);
  assert.deepEqual(skinTraits().tattoos, []);
});

test('the rest of the skin knows tattoos by one name', () => {
  const root = new URL('../src/', import.meta.url), found = readdirSync(root, { recursive: true }).filter(name => name.endsWith('.mjs')).flatMap(name =>
    [...readFileSync(new URL(name.replaceAll('\\', '/'), root), 'utf8').matchAll(/^import (.*) from '.*\/(ink|ink-draw|ink-map|ink-wear|tattoo-art)\.mjs'/gm)].map(([, what, from]) => [name.split(/[\\/]/).at(-1), what, from]));
  for (const [name, what, from] of found) assert.ok(name === 'ink.mjs' || (what === '{ tattooing }' && from === 'ink'), name + ' imports ' + what);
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

test('dots cover as much skin as the shading asks for, without a wash between them', () => {
  for (const grain of ['pepper', 'dots']) for (const tone of [.1, .3, .5]) {
    const side = 20, grid = drawArt({ size: [side, side], shapes: [{ fill: [[-9, -9], [9, -9], [9, 9], [-9, 9]], sharp: true, shade: { from: [0, 0], to: [1, 0], dense: [tone, tone], grain } }] }, { size: side });
    assert.ok(Math.abs(total(grid) / 18 ** 2 / tone - 1) < .15, grain + ' ' + tone + ': ' + total(grid) / 18 ** 2);
    const cover = grid.data.filter((_, i) => i % 4 === 3);
    assert.ok(cover.filter(x => x > .05 && x < .95).length < .75 * cover.filter(x => x > .05).length);
  }
});

test('ink spreads and fades over the years without a jump', () => {
  const fresh = drawArt(bar, { size: 20 }), ages = [0, .25, 1, 5, 10, 25, 40, 50].map(years => ageInk(fresh, years, 4));
  // Hardly any time: nothing gets lost by the blur itself.
  assert.ok(Math.abs(total(ages[0]) / total(fresh) - 1) < .002);
  let before = { wide: 0, top: 2, sum: Infinity };
  for (const grid of ages) {
    const line = across(grid), top = Math.max(...line), wide = grid.cell * line.filter(x => x > top / 2).length, sum = total(grid);
    assert.ok(wide >= before.wide - grid.cell && top < before.top && sum <= before.sum + 1e-6);
    before = { wide, top, sum };
  }
  assert.ok(before.wide > 1 && before.sum > .55 * total(fresh), before.wide + ' mm');
  const lost = ink => total(ageInk(drawArt(bar, { size: 20, ink }), 15, 4));
  assert.ok(lost('yellow') < lost('black'));
});

test('old ink keeps a dark middle where it was packed, while hairlines, gaps and colours go', () => {
  const line = (width, years) => across(ageInk(drawArt({ size: [20, 20], shapes: [{ line: [[-8, 0], [8, 0]], width }] }, { size: 20 }), years, 4)), top = (width, years) => Math.max(...line(width, years));
  assert.ok(top(1.4, 25) > .85 && top(.25, 25) < .45, top(1.4, 25) + ' / ' + top(.25, 25));
  const pair = years => {
    const grid = ageInk(drawArt({ size: [20, 20], shapes: [-.8, .8].map(y => ({ line: [[-8, y], [8, y]], width: 1.2 })) }, { size: 20 }), years, 4);
    return across(grid)[grid.h >> 1] / Math.max(...across(grid));
  };
  assert.ok(pair(1) < .15 && pair(30) > .4, pair(1) + ' / ' + pair(30));
  const field = (ink, years = 25) => total(ageInk(drawArt({ size: [40, 40], shapes: [{ circle: [0, 0], r: 16, ink }] }, { size: 40 }), years, 4));
  assert.ok(field('red') < .85 * field('black'), field('red') / field('black'));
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

test('a laser breaks a thin line into dashes before it clears packed black, and takes black before green', () => {
  const clear = (shape, ink) => {
    const grid = drawArt({ size: [60, 60], shapes: [{ ...shape, ink }] }, { size: 60 }), { w, h, data } = clearInk(grid, .6, 7), row = 4 * (h >> 1) * w, line = Array.from({ length: w }, (_, i) => data[row + 4 * i + 3]).slice(w * .1 | 0, w * .9 | 0);
    return { left: total({ data, cell: grid.cell }) / total(grid), line };
  };
  const thin = { line: [[-28, 0], [28, 0]], width: .5 }, broad = { circle: [0, 0], r: 24 }, dashes = clear(thin, 'black'), packed = clear(broad, 'black');
  const gaps = dashes.line.filter((x, i, all) => x < .05 && all[i - 1] >= .05).length;
  assert.ok(gaps > 6 && dashes.line.some(x => x > .2), gaps + ' gaps');
  assert.ok(dashes.left < .7 * packed.left, dashes.left + ' / ' + packed.left);
  const [red, green] = ['red', 'green'].map(ink => clear(broad, ink).left);
  assert.ok(packed.left < red && red < green, [packed.left, red, green].join(' < '));
});

test('dark skin mutes red ink, and black ink is never a hole', () => {
  const seen = (hex, ink) => {
    const tone = pigments(hex), [{ grid }] = drawTattoos([skinTattoo({ art: { size: [20, 20], shapes: [{ circle: [0, 0], r: 8, ink }] }, years: 1 }, 0)], 1), o = 4 * ((grid.h >> 1) * grid.w + (grid.w >> 1)), a = grid.data[o + 3] / 65535;
    return hex.map((v, c) => v * (1 - a) + inkFilter(tone)[c] * grid.data[o + c] / 65535);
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
    assert.ok(!/skinInk|SKIN_INK/.test(none.fragmentShader) && !Object.keys(none.uniforms).some(name => /skinInk|skinOver/.test(name)));
    assert.ok(!/-ink/.test(skinOf(plain).material.customProgramCacheKey()));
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
  const mesh = skinOf(plain), surface = skinSurface(mesh, mesh.skeleton), { index, points } = surface;
  await t.test('a circle stays a circle along the skin', t => {
    for (const at of ['forearm', 'upper_arm', 'calf', 'shoulder_blade', 'chest']) {
      const place = placeInk(surface, skinTattoo({ art: 'compass', at, size: 60 }, 0), [60, 60]).at;
      // Walk along lines through the middle of the drawing, over every triangle that they cut.
      const across = Array.from({ length: 12 }, (_, d) => {
        const c = Math.cos(d * Math.PI / 12), s = Math.sin(d * Math.PI / 12);
        let way = 0;
        for (let f = 0; f < index.count; f += 3) {
          const cut = [], corner = [0, 1, 2].map(k => {
            const i = index.getX(f + k), x = place[2 * i], y = place[2 * i + 1];
            return { p: points.subarray(3 * i, 3 * i + 3), q: [c * x + s * y, c * y - s * x] };
          });
          if (corner.some(({ q }) => Number.isNaN(q[0]))) continue;
          for (let k = 0; k < 3; k++) {
            const a = corner[k], b = corner[(k + 1) % 3];
            if (a.q[1] <= 0 === b.q[1] <= 0) continue;
            const s = a.q[1] / (a.q[1] - b.q[1]);
            cut.push({ x: a.q[0] + s * (b.q[0] - a.q[0]), p: [0, 1, 2].map(c => a.p[c] + s * (b.p[c] - a.p[c])) });
          }
          if (cut.length < 2) continue;
          const [a, b] = cut.sort((m, n) => m.x - n.x), low = Math.max(-30, a.x), high = Math.min(30, b.x);
          if (high > low) way += 1000 * Math.hypot(...a.p.map((v, c) => v - b.p[c])) * (high - low) / (b.x - a.x);
        }
        return way;
      });
      t.diagnostic(`${at}: ${across[0].toFixed(1)} mm wide, longest to shortest ${(Math.max(...across) / Math.min(...across)).toFixed(3)}`);
      assert.ok(Math.max(...across) / Math.min(...across) < 1.04 && Math.abs(across[0] - 60) < 3, at + ': ' + across.map(x => x.toFixed(1)));
    }
  });
  await t.test('the pictures are fine enough for a needle', () => {
    for (const [at, given] of [['forearm', { art: 'compass', size: 100 }], ['calf', { art: 'compass', size: 100 }], ['upper_arm', { art: 'armband' }]]) {
      const { ink } = finish(paintingTattoos(surface, drawTattoos([skinTattoo({ at, ...given }, 0)], 1), { melanin: 1 }));
      for (const [fine, most] of [[true, .12], [false, .25]]) assert.ok(ink.wide / inkWidth(ink, fine) <= most, at + ' ' + ink.wide / inkWidth(ink, fine));
    }
  });
  await t.test('ink goes on past every seam of the map', () => {
    // Else smaller copies of the picture take in bare skin there, and the band shows a pale, blurred cut.
    const black = { size: [20, 70], wrap: true, shapes: [{ fill: [[-10, -32], [10, -32], [10, 32], [-10, 32]], sharp: true }] }, width = 512;
    const { ink } = finish(paintingTattoos(surface, drawTattoos([skinTattoo({ at: 'upper_arm', art: black, size: 70, wrap: true }, 0)], 1), { melanin: 1 }));
    // A band closes behind the limb, where it is farther round than one drawing is wide.
    const inked = new Set(), all = placeInk(surface, skinTattoo({ at: 'upper_arm', art: black, size: 70, wrap: true }, 0), [20, 70]).at;
    for (let f = 0; f < ink.faces.length; f += 3) inked.add([0, 1, 2].map(k => ink.faces[f + k]).join());
    for (let f = 0; f < index.count; f += 3) {
      const t = [0, 1, 2].map(k => index.getX(f + k));
      assert.ok(inked.has(t.join()) || !t.every(i => Math.abs(all[2 * i + 1]) < 30), 'no ink on triangle ' + t);
    }
    let seams = 0;
    for (const window of ink.windows) {
      const cover = new Float32Array(width * width), { uv } = surface, at = i => [(uv.getX(i) - window.u) / window.size * width, (uv.getY(i) - window.v) / window.high * width];
      ink.scan(window, width, (i, out) => { cover[i] = out[3]; });
      const place = placeInk(surface, skinTattoo({ at: 'upper_arm', art: black, size: 70, wrap: true }, 0), [20, 70]).at, sides = new Map();
      for (let f = 0; f < ink.faces.length; f += 3) for (let k = 0; k < 3; k++) {
        const [a, b, c] = [0, 1, 2].map(n => ink.faces[f + (k + n) % 3]);
        sides.set(a + ' ' + b, [a, b, c]);
      }
      for (const [a, b, c] of sides.values()) {
        if (sides.has(b + ' ' + a) || ![a, b].every(i => Math.abs(place[2 * i + 1]) < 28)) continue;
        const [p, q, r] = [a, b, c].map(at), mid = [0, 1].map(k => (p[k] + q[k]) / 2), long = [q[1] - p[1], p[0] - q[0]], turn = Math.sign(long[0] * (mid[0] - r[0]) + long[1] * (mid[1] - r[1]));
        // Two millimetres out, along the shortest way in millimetres.
        const mm = [window.size * window.mm[0] / width, window.high * window.mm[1] / width], n = [long[0] / mm[0] * mm[1], long[1] / mm[1] * mm[0]], l = Math.hypot(n[0] * mm[0], n[1] * mm[1]);
        for (const s of [.2, .5, .8]) {
          const [x, y] = [0, 1].map(k => Math.floor(p[k] + s * (q[k] - p[k]) + 2 * turn * n[k] / l));
          if (Math.min(x, y) < 0 || Math.max(x, y) >= width) continue;
          seams++;
          assert.ok(cover[y * width + x] > .8, `bare at ${x}, ${y}: ${cover[y * width + x]}`);
        }
      }
    }
    assert.ok(seams > 3, seams + ' places on seams');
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
    const young = readdirSync(folder).filter(file => /^child_1[07]/.test(file));
    assert.ok(young.length);
    for (const file of young) {
      const child = await loadChild(join(folder, file));
      assert.throws(() => assembleChild(child, { skin: { tattoos: [{ art: 'rose' }] } }), { name: 'RangeError', message: /adult/ }, file);
    }
  });
});
