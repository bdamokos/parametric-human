import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { ShaderLib, Vector3 } from 'three';
import { assembleHuman, definePlugin } from 'parametric-human';
import { assembleBaby } from 'parametric-human/babies';
import { assembleChild } from 'parametric-human/children';
import { finishes, makeup, makeupProducts, readMakeup } from 'parametric-human/makeup';
import { loadBaby, loadChild, loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { eyePainter, facePainter } from '../src/makeup/face.mjs';
import { COVER, SIZE } from '../src/makeup/film.mjs';
import { faceGuides, lidded, restOf } from '../src/makeup/guides.mjs';
import { WINDOWS } from '../src/makeup/picture.mjs';
import { chartAt, onHead, uvAt } from '../src/skin/chart.mjs';
import { raster } from '../src/skin/raster.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const without = name => !folder ? 'Set HUMAN_BASES' : !existsSync(join(folder, name + '.glb')) && 'no ' + name + '.glb';
const everything = { ...Object.fromEntries(makeupProducts.map(name => [name, true])), chapped: .6, balm: .3, smudge: .3, wear: .2 };

test('a look is checked and completed', () => {
  assert.deepEqual(readMakeup(), { chapped: 0, balm: 0, wear: 0, smudge: 0 });
  const { lipstick } = readMakeup({ lipstick: { color: '#AA2233', finish: 'matte' } });
  assert.equal(lipstick.color, '#aa2233');
  assert.ok(lipstick.coverage > 0 && lipstick.coverage <= 1);
  assert.deepEqual(readMakeup(readMakeup(everything)), readMakeup(everything));
  assert.equal(readMakeup({ blush: false }).blush, undefined);
  for (const [given, error, says] of [[[], TypeError, /object/], [{ rouge: true }, RangeError, /blush/], [{ lipstick: 'red' }, TypeError, /lipstick/], [{ lipstick: { colour: '#aa2233' } }, RangeError, /color/],
    [{ lipstick: { color: 'red' } }, TypeError, /rrggbb/], [{ lipstick: { finish: 'velvet' } }, RangeError, new RegExp(finishes.join(', '))], [{ blush: { amount: 2 } }, RangeError, /0 to 1/], [{ chapped: -1 }, RangeError, /chapped/], [{ balm: NaN }, TypeError, /balm/]]) {
    assert.throws(() => readMakeup(given), problem => problem instanceof error && says.test(problem.message), JSON.stringify(given));
    assert.throws(() => makeup(given), error);
  }
});

test('nobody under 18 gets makeup', async () => {
  const adult = syntheticHuman();
  for (const age of [2, 13, 17, 17.99]) assert.throws(() => assembleHuman(adult, { age, level: 'crowd' }, { plugins: [makeup()] }), /18 years/);
  // Also when a plugin after it makes the person young, or it is handed the meta of another base.
  const later = definePlugin({ id: 'younger', recipe: recipe => ({ ...recipe, age: 16 }) });
  assert.throws(() => assembleHuman(adult, { level: 'crowd' }, { plugins: [makeup({ chapped: 1 }), later] }), /18/);
  for (const meta of [{ stage: 'child' }, { stage: 'adult', kind: 'child' }, {}]) for (const hook of ['recipe', 'install']) assert.throws(() => makeup({ balm: 1 })[hook](hook === 'recipe' ? {} : { meta, recipe: {}, figure: {} }, { meta }), RangeError);
  assembleHuman(adult, { age: 18, level: 'crowd' }, { plugins: [makeup()] }).dispose();

  // Nothing of it leads to children, and a crowd with children in it never brings a look.
  const source = new URL('../src/makeup/', import.meta.url);
  for (const name of await readdir(source)) assert.doesNotMatch(await readFile(new URL(name, source), 'utf8'), /from '[^']*children/, name);
  const people = samplePeople({ count: 40, seed: 3, children: { share: .6, ages: [3.5, 17.9] } });
  assert.ok(people.some(({ age }) => age < 13) && people.some(({ age }) => age > 14 && age < 18));
  assert.doesNotMatch(JSON.stringify(people), /makeup|lipstick/);
});

for (const base of ['02', '04', '07', '10', '13', '15_female', '15_male', '17_female', '17_male']) test('the base of a child of ' + base.replace('_', ' years, ') + ' turns makeup away', { skip: without('child_' + base) }, async () => {
  const source = await loadChild(join(folder, 'child_' + base + '.glb')), meta = source.scene.userData.parametricHuman;
  for (const look of [{}, { balm: 1 }, { chapped: 1 }, everything]) {
    const plugin = makeup(look);
    assert.throws(() => assembleChild(source, { level: 'crowd' }, { plugins: [plugin] }), /plugins/);
    assert.throws(() => assembleHuman(source, { level: 'crowd' }, { plugins: [plugin] }), /adult|human base/);
    assert.throws(() => plugin.recipe({ family: meta.family }, { meta }), /18 years/);
    assert.throws(() => plugin.install({ figure: {}, meta, recipe: { age: 30 } }), /18 years/);
  }
  const child = assembleChild(source, { level: 'crowd' });
  for (const look of [{}, { balm: 1 }, everything]) assert.throws(() => child.setPose({ makeup: look }), /adults/);
  child.dispose();
});

test('the base of a baby turns makeup away', { skip: without('baby') }, async () => {
  const source = await loadBaby(join(folder, 'baby.glb')), meta = source.scene.userData.parametricHuman, plugin = makeup({ balm: 1 });
  assert.throws(() => assembleBaby(source, {}, { plugins: [plugin] }), /plugins/);
  assert.throws(() => assembleHuman(source, { level: 'crowd' }, { plugins: [plugin] }), /adult|human base/);
  assert.throws(() => plugin.recipe({ family: meta.family }, { meta }), /18 years/);
  assert.throws(() => plugin.install({ figure: {}, meta, recipe: { age: 30 } }), /18 years/);
  const baby = assembleBaby(source, { level: 'crowd' });
  for (const look of [{}, { balm: 1 }, everything]) assert.throws(() => baby.setPose({ makeup: look }), /adults/);
  baby.dispose();
});

test('foundation lets the skin through by its coverage, on every tone', () => {
  const at = coverage => {
    const film = new Float64Array(SIZE);
    facePainter(readMakeup({ foundation: { coverage } }), { lips: null, skin: [.4, .2, .13], melanin: 1 })(.12, .42, [.04, 1.6, .1], film);
    return film[COVER];
  };
  assert.ok(at(.2) > .1 && at(.2) < .3 && at(.5) > at(.2) + .15 && at(1) > .8 && at(1) < .97, [.2, .5, 1].map(at).join());
});

test('eyeliner runs out to a point at the outer corner and leaves the lower lid bare', () => {
  // An open eye 30 mm wide on a flat face, on which the map lies like a sheet of paper.
  const down = y => .34 - (y - 1.6) / .333, lid = high => Array.from({ length: 33 }, (_, i) => [.018 + .03 * i / 32, 1.6 + high * Math.sin(Math.PI * i / 32), .1]), upper = lid(.006), lower = lid(-.004);
  const eye = { sign: 1, upper, lower, upperAt: upper.map(p => down(p[1])), lowerAt: lower.map(p => down(p[1])) };
  for (const wing of [0, .2, .8]) {
    const paint = eyePainter(readMakeup({ eyeliner: { width: .6, wing, amount: 1 } }), { brows: new Map(), skin: [.4, .2, .13] }, eye);
    const at = (x, y) => {
      const film = new Float64Array(SIZE);
      paint([.001 * x, 1.6 + .001 * y, .1], film, down(1.6 + .001 * y));
      return film[COVER];
    };
    assert.ok(at(36, 6) > .8, 'no line over the pupil');
    for (let x = 38; x < 52; x += .25) {
      const edge = x < 48 ? -4 * Math.sin(Math.PI * (x - 18) / 30) : 0;
      for (const below of [.3, .8]) assert.ok(at(x, edge - below) < .3, ['paint under the eye at', x, edge - below, at(x, edge - below)].join(' '));
    }
    // The line fades beyond the corner or a wing goes on from it. It never stops at a straight cut.
    for (let x = 46; x < 50; x += .05) for (let y = .5; y < 3; y += .25) assert.ok(Math.abs(at(x, y) - at(x + .05, y)) < .3, ['a cut at', x, y, 'with wing', wing, at(x, y), at(x + .05, y)].join(' '));
  }
});

const read = ({ material }, base = ShaderLib[material.isMeshPhysicalMaterial ? 'physical' : 'standard']) => {
  const shader = { vertexShader: base.vertexShader, fragmentShader: base.fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader, {});
  return { key: material.customProgramCacheKey(), ...shader };
};
const samplers = ({ fragmentShader }) => [...fragmentShader.matchAll(/^\s*uniform (?:\w+ )?[iu]?sampler\w+ ([^;]+);/gm)].flatMap(([, names]) => names.split(',')).length;
const bodies = human => human.lod.flat().filter(mesh => mesh.material.name === 'Human_skin');
for (const variant of ['female', 'male']) test('a look on the ' + variant + ' base', { skip: without(variant + '_base') }, async () => {
  const source = await loadHuman(join(folder, variant + '_base.glb')), make = plugins => assembleHuman(source, { level: 'live', wardrobe: ['basic_top', 'trousers'] }, { plugins });
  const bare = make([]), human = make([makeup()]), lashes = ({ lod }) => lod[0].find(mesh => mesh.material.name === 'Human_lash_fibres'), hair = ({ lod }) => lod[0].find(mesh => mesh.material.name === 'Human_brow_fibres').material.color.toArray();
  const names = mesh => Object.keys(mesh.geometry.attributes).sort();
  const same = () => {
    bodies(human).forEach((mesh, i) => {
      const other = bodies(bare)[i], [a, b] = [read(mesh), read(other)];
      assert.deepEqual([a.key, a.vertexShader, a.fragmentShader], [b.key, b.vertexShader, b.fragmentShader]);
      assert.equal(mesh.material.clearcoat, other.material.clearcoat);
      assert.deepEqual(names(mesh), names(other));
      assert.deepEqual(mesh.geometry.attributes.color?.array, other.geometry.attributes.color?.array);
    });
    for (const name of ['position', 'normal', 'color', 'strand']) assert.deepEqual(lashes(human).geometry.attributes[name].array, lashes(bare).geometry.attributes[name].array, name);
    assert.deepEqual(hair(human), hair(bare));
    assert.equal(human.lod.flat().length, bare.lod.flat().length);
  };
  for (const figure of [bare, human]) figure.setPose({ surfaceY: 0 });
  same();

  human.setPose({ surfaceY: 0, makeup: { ...everything, browFill: { color: '#804020' } } });
  const [body] = bodies(human), dressed = read(body), plain = read(bodies(bare)[0]);
  // One picture more, and no attribute.
  assert.equal(samplers(dressed), samplers(plain) + 1);
  bodies(human).forEach((mesh, i) => assert.deepEqual(names(mesh).filter(name => name !== 'color'), names(bodies(bare)[i]).filter(name => name !== 'color')));
  assert.notEqual(dressed.key, plain.key);
  const { image } = dressed.uniforms.skinFace.value;
  assert.equal(image.depth, 8);
  // Three.js keeps the uniforms of the last program it built, also for one it built before, so each has to carry them all.
  assert.ok(dressed.uniforms.skinCrease.value.isTexture);

  // Colour sits where it belongs: the lips take the red and nothing outside them does.
  human.setPose({ surfaceY: 0, makeup: { lipstick: { color: '#c00010', coverage: 1 } } });
  const lips = read(body).uniforms, { data, width } = lips.skinFace.value.image, [{ x: u0, y: v0, z: scale }] = lips.makeParts.value, cover = (s, y) => {
    const { uv } = body.geometry.attributes;
    let least = Infinity, best;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i), [a, b] = chartAt(u, v), d = (a - s) ** 2 + (b - y) ** 2;
      if (onHead(u, v) && d < least) [least, best] = [d, [u, v]];
    }
    const [x, z] = [Math.floor((best[0] - u0) * scale * width), Math.floor((best[1] - v0) * scale * width)];
    return data[4 * (z * width + x) + 3] / 255;
  };
  for (const s of [-.03, 0, .03]) {
    assert.ok(cover(s, .562) > .8 && cover(s, .605) > .8, 'lips at ' + s + ': ' + [cover(s, .562), cover(s, .605)]);
    assert.ok(cover(s, .51) < .06 && cover(s, .655) < .06, 'skin at ' + s + ': ' + [cover(s, .51), cover(s, .655)]);
  }

  // The line along the lashes ends at the inner corner. The same row of the flat map runs on over the nose, where it left two dark marks.
  human.setPose({ surfaceY: 0, makeup: { eyeliner: { wing: .5, lower: .5 } } });
  const { image: line } = read(body).uniforms.skinFace.value, { uv } = body.geometry.attributes, place = restOf(body), dots = [0, 0];
  raster(uv, body.geometry.index.array, WINDOWS.eye_l, line.width, (at, t, w) => { if (line.data[4 * at + 3] > 8) dots[Math.abs(t.reduce((x, i, k) => x + w[k] * place.getX(i), 0)) < .01 ? 0 : 1]++; });
  assert.ok(!dots[0] && dots[1] > 500, dots + ' dots of eyeliner on the nose and round the eye');
  // Near the corners the lids are so close that the line of the upper one came out on the lower one as well.
  human.setPose({ surfaceY: 0, makeup: { eyeliner: { lower: 0 } } });
  const upper = read(body).uniforms.skinFace.value.image, { lower } = faceGuides(body, human.meta).eyes[0], closing = lidded(body), below = [0, 0];
  raster(uv, body.geometry.index.array, WINDOWS.eye_l, upper.width, (at, t, w) => {
    const [x, y, z] = [0, 1, 2].map(c => t.reduce((sum, i, k) => sum + w[k] * closing[3 * i + c], 0)), k = lower.findIndex((p, i) => i && p[0] > x), rim = lower[k];
    if (k > 3 && k < 29 && y < rim[1] - .0004 && y > rim[1] - .002 && Math.abs(z - rim[2]) < .002) below[upper.data[4 * at + 3] > 60 ? 0 : 1]++;
  });
  assert.ok(below[0] < .01 * below[1] && below[1] > 100, below + ' dots of the lower lid with and without the line of the upper one');

  human.setPose({ surfaceY: 0, makeup: { lipstick: { color: '#c00010', coverage: 1 } } });
  // Exports and crowds get it in the map of all colours, and everything else in the map stays.
  const maps = [human, bare].map(figure => bodies(figure)[0].userData.wholeColour(1024).image), texel = ({ data, width }, s, y) => {
    const [u, v] = uvAt(s, y), at = 4 * (Math.floor(v * width) * width + Math.floor(u * width));
    return [...data.subarray(at, at + 3)];
  };
  const [painted, plainLip] = maps.map(map => texel(map, .02, .605));
  assert.ok(painted[0] > 170 && painted[1] < 60 && plainLip[1] > 80, [painted, plainLip].join(' | '));
  for (const at of [[.15, .4], [0, .3]]) assert.deepEqual(texel(maps[0], ...at), texel(maps[1], ...at));

  // Eyeliner stays on the lids. The rows of the map that carry its edge go on over the bridge of the nose.
  for (const width of [.35, 1]) {
    human.setPose({ surfaceY: 0, makeup: { eyeliner: { width } } });
    const { skinFace, makeParts } = read(body).uniforms, { data, width: size } = skinFace.value.image, side = { nose: 0, lid: 0 };
    makeParts.value.forEach(({ x: u0, y: v0, z: scale, w: kind }, part) => {
      if (kind === .5) for (let i = 0; i < size * size; i++) {
        const u = u0 + (i % size + .5) / size / scale, v = v0 + (Math.floor(i / size) + .5) / size / scale;
        if (!onHead(u, v) || data[4 * (2 * part * size * size + i) + 3] < 8) continue;
        const [s, y] = chartAt(u, v);
        if (y > .22 && y < .45) side[Math.abs(s) < .05 ? 'nose' : 'lid']++;
      }
    });
    assert.ok(side.lid > 1000 && side.nose === 0, width + ': ' + JSON.stringify(side));
  }

  // Mascara keeps every root where it was and makes the lashes longer and darker.
  const reach = figure => {
    const { position } = lashes(figure).geometry.attributes, [steps, sides] = figure.atLeast('eyes', 'fine') ? [7, 4] : [5, 3], row = (steps + 1) * sides, a = new Vector3(), b = new Vector3(), out = [];
    for (let i = 0; i < position.count; i += row) out.push(a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(position, i + steps * sides)));
    return out;
  };
  human.setPose({ surfaceY: 0, makeup: { mascara: { amount: 1, length: 1 } } });
  const [coated, own] = [reach(human), reach(bare)], mean = list => list.reduce((sum, x) => sum + x, 0) / list.length;
  assert.ok(mean(coated) > 1.1 * mean(own) && mean(coated) < 1.5 * mean(own), mean(coated) + ' against ' + mean(own));
  assert.ok(mean([...lashes(human).geometry.attributes.color.array]) < mean([...lashes(bare).geometry.attributes.color.array]));

  human.setPose({ surfaceY: 0 });
  same();
  assert.ok('skinFace' in read(body).uniforms);
  // Another plugin may wrap the material on the outside or put back what it found, and the look goes on once.
  const { material } = body, { onBeforeCompile, customProgramCacheKey } = material;
  material.onBeforeCompile = (shader, renderer) => onBeforeCompile.call(material, shader, renderer);
  human.setPose({ makeup: { balm: 1 } });
  assert.equal(read(body).fragmentShader.split('MAKE_PARTS 1').length, 2);
  Object.assign(material, { onBeforeCompile: () => {}, customProgramCacheKey });
  delete material.customProgramCacheKey;
  human.setPose({ makeup: { balm: .5 } });
  assert.match(material.customProgramCacheKey(), /makeup1/);
  human.dispose();
  bare.dispose();
});

test('a person of a crowd wears it in the colours of the vertices', { skip: without('female_base') }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { level: 'crowd' }, { plugins: [makeup({ lipstick: { color: '#c00010', coverage: 1 } })] });
  human.setPose({});
  const [mesh] = bodies(human), { color, uv } = mesh.geometry.attributes, reds = [];
  for (let i = 0; i < uv.count; i++) if (onHead(uv.getX(i), uv.getY(i))) {
    const [s, y] = chartAt(uv.getX(i), uv.getY(i));
    if (Math.abs(s) < .03 && ((y > .555 && y < .568) || (y > .6 && y < .612))) reds.push(color.getX(i) / color.getY(i));
  }
  assert.ok(reds.length && reds.every(red => red > 5), reds.join());
  human.setPose({ makeup: {} });
  assert.notEqual(mesh.geometry.attributes.color, color);
  human.dispose();
});
