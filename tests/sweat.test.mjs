import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { ShaderLib } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { sweating, sweatRates, sweatZones } from 'parametric-human/sweat';
import { bloodFlow } from '../src/skin.mjs';
import { readSweat } from '../src/sweat/index.mjs';
import { wetness } from '../src/sweat/rates.mjs';
import { sweatLayer } from '../src/sweat/shader.mjs';

const zoneOf = name => sweatZones.indexOf(name);

test('sweat rejects what it cannot draw', () => {
  assert.throws(() => readSweat({ levle: 1 }), /Unknown levle/);
  assert.throws(() => readSweat({ level: 1.5 }), RangeError);
  assert.throws(() => readSweat({ zones: { knee: 1 } }), /Unknown knee/);
  assert.throws(() => readSweat({ zones: { neck: NaN } }), TypeError);
  assert.throws(() => readSweat({ cloth: { chest: 1 } }), /Unknown chest/);
  assert.throws(() => readSweat([]), TypeError);
  assert.throws(() => bloodFlow({ regions: { knee: 1 } }), /Unknown knee/);
  assert.throws(() => bloodFlow({ regions: { face: 2 } }), RangeError);
});

test('one level wets every zone by its rate, and a zone of its own overrides it', () => {
  const { skin } = readSweat({ level: .5 });
  assert.ok(skin[zoneOf('forehead')] > skin[zoneOf('chest')] && skin[zoneOf('upper_back')] > skin[zoneOf('chest')] && skin[zoneOf('chest')] > skin[zoneOf('arms')], skin.join());
  for (const level of [.1, .4, .8]) wetness(level).forEach((wet, z) => assert.ok(wet > 0 && wet <= wetness(level + .2)[z] && wet <= 1));
  const own = readSweat({ level: .5, zones: { forehead: 0, legs: 1 } });
  assert.equal(own.skin[zoneOf('forehead')], 0);
  assert.equal(own.skin[zoneOf('legs')], 1);
  assert.equal(own.skin[zoneOf('chest')], skin[zoneOf('chest')]);
  for (const zone of sweatZones) assert.ok(sweatRates.female[zone] < sweatRates.male[zone]);
});

test('clothes get as wet as the skin below them, unless the pose says otherwise', () => {
  const sweat = { level: .6, zones: { chest: 1 } };
  assert.deepEqual(readSweat(sweat).cloth, readSweat(sweat).skin);
  assert.ok(readSweat({ ...sweat, cloth: 0 }).cloth.every(wet => wet === 0));
  const own = readSweat({ ...sweat, cloth: { zones: { underarms: .7 } } }).cloth;
  assert.deepEqual(own.map((wet, z) => wet > 0 && sweatZones[z]).filter(Boolean), ['underarms']);
});

test('sweat stands on its own beside children', async () => {
  const folder = new URL('../src/sweat/', import.meta.url);
  for (const name of await readdir(folder)) assert.doesNotMatch(await readFile(new URL(name, folder), 'utf8'), /children/, name);
});

test('a drop turns towards the eye, and a film of water leaves dark skin dark', () => {
  const { fragmentHead, surface, light } = sweatLayer({}), clamp = (x, a, b) => Math.min(b, Math.max(a, x)), smoothstep = (a, b, x) => (x = clamp((x - a) / (b - a), 0, 1)) * x * (3 - 2 * x);
  // Seen from the side, the far slope of a drop has a normal that points away from the eye, and would mirror what lies behind it.
  const [, least] = /vec3 sweatFacing\(vec3 n\) \{[^}]*normalize\(n \+ eye \* max\(0\.0, ([\d.]+) - dot\(n, eye\)\)\)/.exec(fragmentHead);
  assert.match(surface, /vec3 dome = sweatFacing\(/);
  for (let away = -1; away <= 1; away += .1) {
    const lean = Math.max(0, least - away), facing = (away + lean) / Math.hypot(Math.sqrt(Math.max(0, 1 - away * away)), away + lean);
    assert.ok(facing >= .35, away + ' → ' + facing);
    if (away > least) assert.ok(Math.abs(facing - away) < 1e-9);
  }
  // What the water mirrors at its brightest, by the share of melanin.
  const [, rule] = /material\.clearcoatF90 = ([^;]+);/.exec(light), mirror = (melanin, drop) => Function('mix', 'smoothstep', 'max', 'skinWet', 'dropCover', 'runCover', 'return ' + rule)((a, b, t) => a + (b - a) * t, smoothstep, Math.max, { w: .028 * melanin }, drop, 0);
  assert.ok(mirror(1, 0) < .2 && mirror(0, 0) > .5 && mirror(0, 0) < .7, [mirror(1, 0), mirror(0, 0)].join());
  for (let m = 0; m < 1; m += .1) assert.ok(mirror(m + .1, 0) <= mirror(m, 0));
  for (const melanin of [0, 1]) assert.equal(mirror(melanin, 1), 1);
  // Skin that is drawn without a clear coat keeps the same veil away, and a bead on it still gleams at its rim.
  const plain = light.split('#else')[1], [, veil] = /material\.specularF90 = ([^;]+);/.exec(plain), [, glint] = /sweatGlint = vec3\(([^;]+)\);/.exec(plain), blend = (a, b, t) => a + (b - a) * t;
  const side = (sweatDark, sweatWet) => Function('mix', 'sweatDark', 'sweatWet', 'sweatBead', 'return ' + veil)(blend, sweatDark, sweatWet, 0), bead = (ring, dark = 0, lit = 1) => Function('mix', 'dropRing', 'sweatDark', 'dropLit', 'return ' + glint)(blend, ring, dark, lit);
  assert.ok(side(1, 0) === 1 && side(1, 1) < .2 && side(0, 1) > .5, [side(1, 0), side(1, 1), side(0, 1)].join());
  assert.ok(bead(1) > 1.5 * bead(0) && bead(0) > .04, [bead(0), bead(1)].join());
  // On dark skin its middle is as clear as the film, or it would look like a flake of dry skin, and only its upper edge gleams.
  assert.ok(bead(0, 1) < .02 && bead(1, 1) > .06 && bead(1, 1, 0) < .03, [bead(0, 1), bead(1, 1), bead(1, 1, 0)].join());
  // Straight ahead the film mirrors half as much there, and lies level over veins that would break its gleam into pale patches.
  const [, film] = /vec3 sweatFilm = (.+?), sweatGlint/.exec(plain), ahead = dark => Function('mix', 'vec3', 'sweatDark', 'return ' + film)((a, b, t) => a.map((v, i) => blend(v, b[i], t)), (...v) => v.length > 1 ? v : [v[0], v[0], v[0]], dark);
  assert.ok(Math.max(...ahead(1)) < .5 * Math.min(...ahead(0)), [ahead(0), ahead(1)].join());
  assert.match(surface, /normal = normalize\(mix\(normal, nonPerturbedNormal, [\d.]+ \* dark\)\)/);
  // A thread that ran through a gleam as smooth as a drop would cut a dark slit into it.
  const [, rough] = /sweatRough = ([^;]+);/.exec(surface), gleam = (drops, thread) => Function('mix', 'smoothstep', 'sqrt', 'film', 'drops', 'thread', 'dropLost', 'dropTurn', 'return ' + rough)((a, b, t) => a + (b - a) * t, smoothstep, Math.sqrt, .7, drops, thread, 0, .1);
  assert.ok(gleam(1, 0) < .5 * gleam(0, 0) && gleam(1, 1) > .8 * gleam(0, 0), [gleam(0, 0), gleam(1, 0), gleam(1, 1)].join());
});

const folder = process.env.HUMAN_BASES;
for (const variant of ['female', 'male']) test('sweat and flush on the ' + variant + ' base', { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const base = await loadHuman(join(folder, variant + '_base.glb')), make = plugins => assembleHuman(base, { level: 'preview', wardrobe: ['basic_top', 'trousers'] }, { plugins });
  const bodyOf = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const program = ({ material }) => {
    const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { vertexShader, fragmentShader, uniforms: {} };
    material.onBeforeCompile(shader);
    return shader;
  };
  const plain = make([]), human = make([sweating()]), body = bodyOf(human), before = bodyOf(plain);
  const same = () => {
    assert.equal(body.material.customProgramCacheKey(), before.material.customProgramCacheKey());
    assert.deepEqual(Object.keys(body.geometry.attributes), Object.keys(before.geometry.attributes));
    assert.equal(body.material.clearcoat, before.material.clearcoat);
    for (const part of ['vertexShader', 'fragmentShader']) assert.equal(program(body)[part], program(before)[part]);
  };
  // Dry skin at rest is the skin without the plugin: the same program, the same attributes.
  same();
  human.setPose({ sweat: { level: 0 }, blood: { regions: { face: 0 }, sunburn: 0 } });
  same();

  human.setPose({ sweat: { level: .7, time: 3 }, blood: { regions: { neck: .8 } } });
  const key = body.material.customProgramCacheKey(), wet = program(body);
  assert.notEqual(key, before.material.customProgramCacheKey());
  // WebGL 2 promises 16 attributes, and 16 pictures in the fragment shader.
  const attributes = new Set([...(wet.vertexShader.match(/^\s*attribute [^;]+;/gm) ?? [])].flatMap(line => line.replace(/^\s*attribute \w+ /, '').replace(';', '').split(/,\s*/)));
  assert.ok(attributes.has('skinZones') && attributes.size + 5 <= 16, [...attributes].join());
  const [zones] = human.skin.zones().values();
  assert.equal(body.geometry.attributes.skinZones.array.byteLength, 16 * zones.count);

  // Every spot of the skin belongs to its zones as a whole, and each zone lies where its name says.
  const { position } = body.geometry.attributes, sums = sweatZones.map(() => [0, 0, 0, 0]);
  let off = 0;
  for (let i = 0; i < zones.count; i++) {
    let whole = 0;
    for (let z = 0; z < sweatZones.length; z++) {
      const share = zones.at(i, z);
      whole += share;
      if (share > .5) [share, position.getX(i), position.getY(i), position.getZ(i)].forEach((x, k) => { sums[z][k] += k ? share * x : x; });
    }
    if (Math.abs(whole - 1) > .03) off++;
  }
  assert.ok(off < zones.count * .002, off + ' of ' + zones.count + ' vertices belong to no zone');
  const [head, face, neck, chest, abdomen, upper, lower, pits, , legs] = sums.map(([n, x, y, z]) => ({ x: x / n, y: y / n, z: z / n }));
  assert.ok(head.y > face.y && face.y > neck.y && neck.y > chest.y && chest.y > abdomen.y && abdomen.y > legs.y, JSON.stringify([head, face, neck, chest, abdomen, legs]));
  assert.ok(upper.y > lower.y && chest.z > upper.z && abdomen.z > lower.z);
  assert.ok(Math.abs(pits.x) < .01 && pits.y > abdomen.y && pits.y < neck.y);

  // A sweaty figure dries completely.
  human.setPose({});
  assert.equal(body.material.customProgramCacheKey(), key);
  const { skinSweat, skinGlaze } = program(body).uniforms;
  assert.ok([...skinSweat.value, ...skinGlaze.value].every(value => value === 0));
  human.dispose();
  plain.dispose();
});
