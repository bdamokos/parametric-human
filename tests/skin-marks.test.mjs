import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Color, ShaderLib, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { rigFigure } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from '../src/population/appearance.mjs';
import { markRates, marksOf } from '../src/population/marks.mjs';
import { skin as skinFeature } from '../src/features/skin.mjs';
import { skinDefaults, skinTraits } from '../src/skin.mjs';
import { BLOODY, PARTS, layerTexture, skinLayers, skinSurface, vertexPaint } from '../src/skin/layers.mjs';
import { paintedSkin } from '../src/skin/film.mjs';
import { paintConditions, paintMarks, skinConditions, skinMarkIds } from '../src/skin/marks.mjs';
import { face, frameAt, middlePlaces, pairedPlaces } from '../src/skin/places.mjs';
import { pigments } from '../src/skin/tone.mjs';
import { paintVeins, veinLines } from '../src/skin/veins.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const named = 'healed_self_harm_scars';

test('marks reject what they cannot place or draw', () => {
  const mark = (fields, error) => assert.throws(() => skinTraits({ marks: [fields] }), error);
  mark({ id: 'tattoo' }, /not one of port_wine_stain/);
  mark({ id: 'keloid', at: 'nowhere' }, /not one of forehead/);
  mark({ id: 'keloid', at: 'jaw', side: 'l' }, /left, right/);
  mark({ id: 'keloid', at: 'chin', side: 'left' }, /middle/);
  mark({ id: 'keloid', wide: 3 }, /Unknown field of a keloid wide/);
  mark({ id: 'keloid', months: 3 }, /field of a keloid months. Expected id, at/);
  mark({ id: 'surgical_scar', days: 3 }, /Unknown field of a surgical_scar days/);
  mark({ id: 'keloid', size: 0 }, RangeError);
  mark({ id: 'keloid', shift: [1] }, RangeError);
  assert.throws(() => skinTraits({ marks: {} }), TypeError);
});

test('sampled people carry marks as often as the surveys say, and keep them', () => {
  const groups = [['female', 23, 1], ['male', 40, 3], ['female', 70, 5]], n = 4000;
  for (const [sex, age, tone] of groups) {
    // Nobody has vitiligo by chance. A recipe asks for it.
    const rates = { ...markRates({ sex, age, tone }), vitiligo: 0 }, found = Object.fromEntries(Object.keys(rates).map(name => [name, 0]));
    let faces = 0;
    for (let i = 0; i < n; i++) {
      const skin = marksOf({ sex, age, tone }, Math.imul(i, 2654435761) >>> 0), ids = new Set((skin.marks ?? []).map(({ id }) => id));
      skinTraits(skin);
      if (skin.marks?.some(({ id, at }) => id.endsWith('_scar') && /forehead|chin|cheek|jaw/.test(at))) faces++;
      for (const name in rates) if (skin[name] || ids.has(name) || (name === 'scar' && [...ids].some(id => id.endsWith('_scar')))) found[name]++;
    }
    for (const [name, share] of Object.entries(rates)) assert.ok(Math.abs(found[name] / n - share) <= 4 * Math.sqrt(share * (1 - share) / n), `${name}: ${found[name] / n}, not ${share}`);
    assert.ok(faces > 0 && faces < .1 * n, faces + ' faces with a scar');
  }
  const person = { id: 'a', sex: 'male', age: 50 };
  assert.deepEqual(appearanceOf(person).skin, appearanceOf(person).skin);
});

test('only a recipe that names healed self-harm scars gets them, on an adult', () => {
  assert.ok(!skinConditions.includes(named) && !Object.hasOwn(skinDefaults, named));
  assert.deepEqual(skinDefaults.marks, []);
  assert.deepEqual(skinTraits().marks, []);
  for (const sex of ['female', 'male']) for (let age = 18; age < 90; age += 3) for (let id = 0; id < 60; id++) {
    assert.ok(!JSON.stringify(appearanceOf({ id, sex, age })).includes('self_harm'));
  }
  const skin = { marks: [{ id: named }] };
  assert.equal(skinTraits(skin).marks[0].id, named);
  const child = syntheticHuman();
  child.scene.userData.parametricHuman.stage = 'child';
  assert.throws(() => assembleHuman(child, { skin }, { registry: { variant() {}, get: () => ({ stage: 'child' }) } }), /adult/);
});

// The same check runs for children and teenagers. A young raised scar is red, as a wound is.
test('a raised scar is for adults', () => {
  const asked = { skin: { marks: [{ id: 'raised_scar', at: 'forearm' }] } };
  skinFeature.read.marks({ ...asked, age: 30 }, { adult: true });
  for (const [age, adult] of [[8, false], [16, false], [16, true]]) assert.throws(() => skinFeature.read.marks({ ...asked, age }, { adult }), { name: 'RangeError', message: 'raised_scar is for adult figures' });
});

const folder = process.env.HUMAN_BASES;
if (folder) test('veins and marks on a real base', async t => {
  const base = await loadHuman(join(folder, 'male_base.glb')), human = assembleHuman(base, { level: 'live' });
  const mesh = human.lod[0].find(m => m.material.name === 'Human_skin'), surface = skinSurface(mesh, mesh.skeleton);
  await t.test('every place lies on the skin, on the side that its name says', () => {
    for (const name of [...middlePlaces, ...pairedPlaces.flatMap(name => [name + '_l', name + '_r'])]) {
      const { point, n, x, y } = frameAt(surface, name);
      if (/_l$/.test(name)) assert.ok(point.x > .01, name);
      if (/_r$/.test(name)) assert.ok(point.x < -.01, name);
      assert.ok(Math.abs(n.dot(x)) + Math.abs(n.dot(y)) + Math.abs(x.dot(y)) < 1e-6, name);
      let near = Infinity;
      for (let i = 0; i < surface.points.length; i += 3) near = Math.min(near, Math.hypot(surface.points[i] - point.x, surface.points[i + 1] - point.y, surface.points[i + 2] - point.z));
      assert.ok(near < .02, name + ' ' + near);
    }
  });
  await t.test('veins belong to the person, and the left side has its own', () => {
    const lines = seed => veinLines(surface, { amount: 1, seed }), key = list => list.map(({ points }) => points[0].toArray().map(x => x.toFixed(4)).join()).join(' ');
    const one = lines(1), hands = way => one.flatMap(({ points }) => points.filter(p => way * p.x > .3).map(p => way * p.x));
    assert.equal(key(one), key(lines(1)));
    assert.notEqual(key(one), key(lines(2)));
    assert.notDeepEqual(hands(1).slice(0, 30), hands(-1).slice(0, 30));
    assert.ok(veinLines(surface, { amount: .15, seed: 1 }).length < one.length / 2);
    for (const { points } of one) for (let i = 1; i < points.length; i++) assert.ok(points[i].distanceTo(points[i - 1]) < .025);
  });
  // One straight stroke down the side of the face reads as a drawn line.
  await t.test('the veins at the temple wind and fork', () => {
    for (let seed = 1; seed <= 12; seed++) for (const way of [1, -1]) {
      const { point } = frameAt(surface, way > 0 ? 'temple_l' : 'temple_r'), found = veinLines(surface, { amount: 1, seed }).map(({ points }) => points).filter(points => points.some(p => p.distanceTo(point) < .03));
      const long = points => points.slice(1).reduce((sum, p, i) => sum + p.distanceTo(points[i]), 0), [main] = found.toSorted((a, b) => long(b) - long(a));
      assert.ok(found.some(points => points !== main && Math.min(...main.map(p => p.distanceTo(points[0]))) < .003), `person ${seed} has no fork`);
      // How often the line changes from a bend to the left to one to the right, over chords of 6 mm.
      const { n } = frameAt(surface, main[main.length >> 1]), bends = [];
      for (let i = 4; i + 4 < main.length; i++) bends.push(main[i].clone().sub(main[i - 4]).normalize().cross(main[i + 4].clone().sub(main[i]).normalize()).dot(n));
      const clear = bends.filter(x => Math.abs(x) > .12);
      assert.ok(clear.some(x => x > 0) && clear.some(x => x < 0), `person ${seed}: ${bends.map(x => x.toFixed(2))}`);
    }
  });
  // Paint taken at the vertices alone misses a patch that lies between them, or doubles it.
  await t.test('a patch keeps its place and size on the far version of the body', () => {
    const coarse = human.lod[1].find(m => m.material.name === 'Human_skin'), far = skinSurface(coarse, coarse.skeleton), { points, index } = far, corner = i => new Vector3().fromArray(points, 3 * i);
    for (const radius of [.018, .025]) for (const name of ['cheek_l', 'forehead', 'forearm_r', 'back_of_hand_l', 'shin_l', 'neck_r', 'belly']) {
      const { point } = frameAt(far, name), inside = p => Math.hypot(p[0] - point.x, p[1] - point.y, p[2] - point.z) < radius;
      const colour = new Float32Array(points.length).fill(1), wanted = [0, new Vector3()], drawn = [0, new Vector3()];
      vertexPaint(far, [{ spots: [[...point.toArray(), radius]], paint: (p, n, out) => { if (inside(p)) out[0] += 1; } }], colour, [0, 0, 0], [1, 1, 1]);
      for (let f = 0; f < index.count; f += 3) {
        const ids = [0, 1, 2].map(k => index.getX(f + k)), [a, b, c] = ids.map(corner), area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 200;
        if (a.distanceTo(point) > .15) continue;
        // The amount of paint and where its middle lies, asked for and drawn.
        for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
          let [u, v] = [(i + .5) / 10, (j + .5) / 10];
          if (u + v > 1) [u, v] = [1 - u, 1 - v];
          const p = a.clone().multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v), given = 1 - (colour[3 * ids[0]] * (1 - u - v) + colour[3 * ids[1]] * u + colour[3 * ids[2]] * v);
          for (const [sum, amount] of [[wanted, inside(p.toArray()) ? 1 - Math.exp(-1) : 0], [drawn, given]]) {
            sum[0] += area * amount;
            sum[1].addScaledVector(p, area * amount);
          }
        }
      }
      const share = drawn[0] / wanted[0], moved = 1000 * drawn[1].divideScalar(drawn[0] || 1).distanceTo(wanted[1].divideScalar(wanted[0]));
      assert.ok(share > .8 && share < 1.35 && moved < 7, `${name}, ${2000 * radius} mm: ${share.toFixed(2)} of the paint, ${moved.toFixed(1)} mm away`);
    }
  });
  await t.test('everything at once fits the shader and stays in range', () => {
    const skin = { melanin: 2.8, blood: .2 }, items = [...paintMarks(surface, skinTraits({ marks: skinMarkIds.map(id => ({ id })) }).marks, { seed: 3, skin, apex: side => ({ point: human.chest.middle(side), down: 60 }) }), ...paintConditions(surface, Object.fromEntries(skinConditions.map(name => [name, 1])), { seed: 3, skin })];
    const { windows, scan } = skinLayers(surface, items, skin.melanin);
    assert.ok(windows.length <= PARTS);
    const low = Array(9).fill(Infinity), high = Array(9).fill(-Infinity);
    for (const window of windows) scan(window, 128, (_, out) => out.forEach((x, k) => {
      low[k] = Math.min(low[k], x);
      high[k] = Math.max(high[k], x);
    }));
    assert.ok(low.concat(high).every(Number.isFinite));
    assert.ok(low[0] >= -skin.melanin && low[3] > -.002 && high[3] < .006, low + ' / ' + high);
  });
  await t.test('fourteen small marks far apart each get a picture of their own', () => {
    const places = [...pairedPlaces.flatMap(name => [name + '_l', name + '_r']), ...middlePlaces].map(name => frameAt(surface, name).point);
    // From the first place on, always the one farthest from those before.
    const far = [places[0]], gap = p => Math.min(...far.map(q => q.distanceTo(p)));
    while (far.length < 14) far.push(places.reduce((a, b) => gap(b) > gap(a) ? b : a));
    const layers = skinLayers(surface, far.map(p => ({ spots: [[...p.toArray(), .004]], paint: (_, n, out) => { out[1] += 1; } })), 1), { windows } = layers;
    assert.ok(windows.length > 12 && windows.length <= PARTS, windows.length + ' parts');
    const { texture, slopes } = layerTexture(layers, 32), { data, depth } = texture.image, layer = data.length / depth;
    assert.deepEqual([depth, slopes.length], [2 * windows.length, windows.length]);
    // Every picture holds some of the blood that was painted.
    windows.forEach((_, part) => assert.ok(data.subarray(2 * part * layer, (2 * part + 1) * layer).some((x, i) => i % 4 === 1 && BLOODY * (x / 127.5 - 1) ** 2 > .7 && x > 128), 'part ' + part + ' is empty'));
  });
  await t.test('plain skin pays nothing, and a scar keeps the brow away', () => {
    const key = figure => figure.lod[0].find(m => m.material.name === 'Human_skin').material.customProgramCacheKey(), scar = assembleHuman(base, { level: 'live', skin: { marks: [{ id: 'wide_scar', at: 'brow', side: 'left', size: 25 }] } });
    // Shaders that differ need keys that differ, or one figure draws with the program of another.
    assert.match(key(human), /\bskin(:|$)/);
    assert.notEqual(key(scar), key(human));
    assert.equal(human.skin.bald, null);
    const count = figure => figure.lod[0].find(m => m.material.name === 'Human_brow_fibres').geometry.index.count;
    assert.ok(count(scar) < .97 * count(human) && count(scar) > .5 * count(human));
    scar.dispose();
  });
  await t.test('a painted map lightens dark skin evenly, also where triangles meet', () => {
    const { uniforms } = human.skin, tone = pigments(new Color('#3a2219').toArray()), { point } = frameAt(surface, 'cheek_l');
    const pale = { spots: [[...point.toArray(), .03]], paint: (p, n, out) => { out[0] -= 1; } }, map = layers => paintedSkin(mesh, uniforms, layers, tone, { width: 1024 });
    const layers = skinLayers(surface, [pale]), bare = map(null), lit = map(layers), linear = v => new Color().setStyle(`rgb(${v},${v},${v})`).r, wanted = Math.exp(tone.filter[1]);
    let seen = 0, off = 0;
    layers.scan({ u: 0, v: 0, size: 1 }, 1024, (at, [melanin]) => {
      const [before, after] = [bare, lit].map(({ image, userData }) => linear(image.data[4 * at + 1]) * userData.factor[1]);
      if (!melanin || before < .02) return;
      seen++;
      if (Math.abs(after / before / wanted - 1) > .06) off++;
    });
    assert.ok(seen > 500 && off < .01 * seen, `${off} of ${seen} texels are off`);
  });
  human.dispose();
});

if (folder) test('marks and plasters show on the figure', async t => {
  const base = await loadHuman(join(folder, 'female_base.glb')), human = assembleHuman(base, { level: 'live' });
  const mesh = human.lod[0].find(m => m.material.name === 'Human_skin'), surface = skinSurface(mesh, mesh.skeleton);
  await t.test('each condition, mark and vein leaves its colour', () => {
    const skin = { melanin: .6, blood: .25 }, out = new Float64Array(7), p = [0, 0, 0], n = [0, 0, 0];
    // The share of the skin around each vertex, in cm2. Each counts by that, or skin with more points
    // would seem to have more colour.
    const area = new Float64Array(surface.points.length / 3), corners = [0, 1, 2].map(() => new Vector3());
    for (let f = 0; f < surface.index.count; f += 3) {
      const ids = corners.map((corner, k) => (corner.fromArray(surface.points, 3 * surface.index.getX(f + k)), surface.index.getX(f + k))), [a, b, c] = corners;
      const share = 1e4 * b.sub(a).cross(c.sub(a)).length() / 6;
      for (const i of ids) area[i] += share;
    }
    // The sums of melanin, blood, vein, height and gloss over the skin of the body.
    const total = items => {
      const sum = Array(5).fill(0);
      for (let i = 0; i < surface.points.length; i += 3) {
        for (let k = 0; k < 3; k++) [p[k], n[k]] = [surface.points[i + k], surface.normals[i + k]];
        out.fill(0);
        for (const { spots, paint } of items) {
          let near;
          for (let j = 0; j < spots.length; j++) {
            const [x, y, z, far] = spots[j];
            if ((p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2 < far * far) (near ??= []).push(j);
          }
          if (near) paint(p, n, out, near);
        }
        for (let k = 0; k < 5; k++) sum[k] += area[i / 3] * (k === 3 ? 1000 * Math.abs(out[k]) : out[k]);
      }
      return sum;
    };
    const MELANIN = 0, BLOOD = 1, VEIN = 2, RELIEF = 3, condition = name => total(paintConditions(surface, { [name]: 1 }, { seed: 3, skin }));
    const scar = months => total(paintMarks(surface, skinTraits({ marks: [{ id: 'surgical_scar', at: 'cheek', side: 'left', size: 60, months }] }).marks, { seed: 3, skin }));
    const veins = clear => total(paintVeins(surface, { amount: .8, seed: 3, raise: .6, clear }));
    // Few vertices lie on the thin bands of stretch marks.
    for (const [name, sum, channel, low, high] of [
      ['acne', condition('acne'), BLOOD, .5, 90], ['acne scars', condition('acne_scars'), RELIEF, .1, 100], ['rosacea', condition('rosacea'), BLOOD, 3, 62], ['eczema', condition('eczema'), BLOOD, 3, 1200],
      ['psoriasis', condition('psoriasis'), BLOOD, 17, 8000], ['vitiligo', condition('vitiligo'), MELANIN, -2000, -1], ['stretch marks', condition('stretch_marks'), RELIEF, .15, 7e4],
      ['a fresh scar', scar(1), BLOOD, .07, 120], ['an old scar', scar(120), BLOOD, -120, .01], ['veins', veins(1), VEIN, 10, 25e3],
    ]) assert.ok(sum[channel] > low && sum[channel] < high, name + ' ' + sum);
  });
  await t.test('vitiligo never draws a white mask round the eyes and mouth', () => {
    const at = face(surface), out = new Float64Array(7), dark = { melanin: 2.8, blood: .4 };
    // The share of a line round each eye and the mouth that has lost its colour.
    const rings = [[.105, .345, .055, .04], [-.105, .345, .055, .04], [0, .585, .08, .05]].map(([s, y, wide, tall]) => Array.from({ length: 24 }, (_, i) => {
      const { point, n } = frameAt(surface, at([s + wide * Math.cos(i * Math.PI / 12), y + tall * Math.sin(i * Math.PI / 12)]));
      return [point.toArray(), n.toArray()];
    }));
    let reached = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const items = paintConditions(surface, { vitiligo: 1 }, { seed, skin: dark });
      const [left, right, mouth] = rings.map(ring => ring.filter(([p, n]) => {
        out.fill(0);
        for (const { paint } of items) paint(p, n, out);
        return out[0] < -.5 * dark.melanin;
      }).length / ring.length);
      assert.ok(Math.min(left, right) < .5 && Math.max(left, right) < .95 && mouth < .7, `person ${seed}: ${[left, right, mouth]}`);
      reached = Math.max(reached, Math.min(mouth, Math.max(left, right)));
    }
    assert.ok(reached > .25, 'the lines lie where the patches are ' + reached);
  });
  await t.test('a white fingertip has a pale nail', () => {
    const figure = assembleHuman(base, { level: 'live', skinHex: '#4a2d20', skin: { vitiligo: .6, seed: 4 } }), nails = figure.lod[0].find(m => m.material.name === 'Human_nails'), { uv, position } = nails.geometry.attributes, { image } = nails.material.map;
    const green = { true: [], false: [] };
    for (let i = 0; i < uv.count; i++) {
      const v = uv.getY(i);
      if (v > .4 && v < .6) green[!!figure.skin.white({ x: position.getX(i), y: position.getY(i), z: position.getZ(i) })].push(image.data[4 * (Math.floor(v * image.height) * image.width + Math.floor(uv.getX(i) * image.width)) + 1]);
    }
    const mean = list => list.reduce((sum, x) => sum + x, 0) / list.length;
    assert.ok(mean(green.true) > 1.6 * mean(green.false), mean(green.true) + ' and ' + mean(green.false));
    figure.dispose();
  });
  await t.test('vaccination scars lie on the left upper arm: two are sunken in one place, one is many dots', () => {
    const shape = id => {
      const [{ point, n, paint }] = paintMarks(surface, skinTraits({ marks: [{ id, strength: 1 }] }).marks, { seed: 5, skin: { melanin: .6, blood: .25 } }), out = new Float64Array(7);
      assert.ok(point.x > .1 && point.distanceTo(surface.joints.get('upperarm_l')) < .25 && point.distanceTo(surface.joints.get('lowerarm_l')) < .25);
      const u = n.clone().cross(new Vector3(0, 1, 0)).normalize(), v = n.clone().cross(u), side = 81, dent = [], heights = [];
      for (let i = 0; i < side * side; i++) {
        const q = point.clone().addScaledVector(u, (i % side - 40) / 2000).addScaledVector(v, (Math.floor(i / side) - 40) / 2000);
        out.fill(0);
        paint(q.toArray(), n.toArray(), out);
        heights.push(1000 * out[3]);
        dent.push(heights.at(-1) < -.12);
      }
      // Count the dents by filling one after the other.
      let dents = 0;
      dent.forEach((on, i) => {
        if (!on || !dent[i]) return;
        dents++;
        for (const open = [i]; open.length;) {
          const k = open.pop();
          if (dent[k]) open.push(k - 1, k + 1, k - side, k + side);
          dent[k] = false;
        }
      });
      return { dents, top: Math.max(...heights), low: Math.min(...heights) };
    };
    const [bcg, stamp, smallpox] = ['bcg_scar', 'bcg_multipuncture_scar', 'smallpox_scar'].map(shape);
    assert.ok(bcg.dents <= 6 && bcg.low < -.12, JSON.stringify(bcg));
    assert.ok(smallpox.dents === 1 && smallpox.low < 2 * bcg.low && smallpox.top < .4, JSON.stringify(smallpox));
    assert.ok(stamp.dents >= 10 && stamp.dents <= 18, JSON.stringify(stamp));
  });
  // It healed long ago, and yet it stands up from the skin. An ordinary scar of that age is flat.
  await t.test('a raised scar stays raised and keeps to its wound', () => {
    const profile = id => {
      const [{ point, n, paint }] = paintMarks(surface, skinTraits({ marks: [{ id, at: 'forearm', side: 'left', size: 60, months: 72, strength: 1 }] }).marks, { seed: 4, skin: { melanin: 1.2, blood: .25 } }), { x, y } = frameAt(surface, 'forearm_l'), out = new Float64Array(9), at = (a, b) => {
        out.fill(0);
        paint(point.clone().addScaledVector(x, .001 * a).addScaledVector(y, .001 * b).toArray(), n.toArray(), out);
        return 1000 * out[3];
      };
      return { top: Math.max(...Array.from({ length: 41 * 21 }, (_, i) => at((i % 21 - 10) / 2, 2 * Math.floor(i / 21) - 40))), beside: Math.max(...[-12, 12].flatMap(a => [-20, 0, 20].map(b => at(a, b)))), beyond: Math.max(at(0, 36), at(0, -36)) };
    };
    const raised = profile('raised_scar'), flat = profile('surgical_scar');
    assert.ok(raised.top > .8 && raised.top < 2.5 && flat.top < .1, JSON.stringify([raised, flat]));
    assert.ok(Math.abs(raised.beside) + Math.abs(raised.beyond) < .02, JSON.stringify(raised));
  });
  // Burns on dark skin came out as sharp blotches under a net of drawn lines, and keloids shone like wet pebbles.
  await t.test('a healed burn is calm and soft on dark skin, and a keloid is not wet', () => {
    const { x, y } = frameAt(surface, 'forearm_l'), skin = { melanin: 3, blood: .25 }, across = 101;
    for (const seed of [1, 2, 3, 4]) {
      const [burn, keloid] = [['burn_scar', 70, { months: 60 }], ['keloid', 34, {}]].map(([id, size, more]) => {
        const [{ point, n, paint }] = paintMarks(surface, skinTraits({ marks: [{ id, at: 'forearm', side: 'left', size, strength: 1, seed, ...more }] }).marks, { seed, skin });
        return Array.from({ length: across ** 2 }, (_, i) => {
          const out = new Float64Array(9);
          paint(point.clone().addScaledVector(x, .001 * (i % across - 50)).addScaledVector(y, .001 * (Math.floor(i / across) - 50)).toArray(), n.toArray(), out);
          return out;
        });
      });
      const inside = burn.filter(out => out[5] > .98).map(out => out[0]), mean = inside.reduce((sum, v) => sum + v) / inside.length;
      const mottled = Math.sqrt(inside.reduce((sum, v) => sum + (v - mean) ** 2, 0) / inside.length) / skin.melanin;
      const steep = Math.max(...burn.map((out, i) => i % across ? 1000 * Math.abs(out[3] - burn[i - 1][3]) : 0)), shine = Math.max(...keloid.map(out => out[4]));
      assert.ok(inside.length > 400 && mottled > .03 && mottled < .13, `seed ${seed}: the melanin of a burn varies by ${mottled.toFixed(2)} of the skin's`);
      assert.ok(steep > .05 && steep < .35, `seed ${seed}: the cords of a burn rise ${steep.toFixed(2)} mm in one`);
      assert.ok(shine > .15 && shine < .45, `seed ${seed}: a keloid shines by ${shine.toFixed(2)}`);
    }
  });
  await t.test('fat blurs the veins', () => {
    const colour = morphs => {
      const figure = assembleHuman(base, { level: 'live', morphs, skin: { veins: .8, seed: 7 } }), { material } = figure.lod[0].find(m => m.material.name === 'Human_skin'), shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
      material.onBeforeCompile(shader);
      const { data, width, height } = shader.uniforms.skinOwn.value.image, layer = 4 * width * height;
      let sum = 0;
      // The veins are in the third channel of every other layer, as roots around 128.
      for (let i = 2; i < data.length; i += 4) if (Math.floor(i / layer) % 2 === 0) sum += Math.max(0, data[i] - 128) ** 2;
      figure.dispose();
      return sum;
    };
    const lean = colour({}), heavy = colour({ weight: 1, body_fat_soft: 1 });
    assert.ok(lean > 0 && heavy > .1 * lean && heavy < .7 * lean, lean + ' and ' + heavy);
  });
  await t.test('a large mark also colours a figure of a crowd', () => {
    const colours = marks => {
      const figure = assembleHuman(base, { level: 'crowd', skin: { marks } }), { color } = figure.lod.at(-1).find(m => m.material.name === 'Human_skin').geometry.attributes;
      figure.dispose();
      return color && Array.from(color.array);
    };
    const plain = colours([]), marked = colours([{ id: 'port_wine_stain', at: 'cheek', side: 'left', size: 90 }]);
    assert.ok(marked && marked.filter((x, i) => Math.abs(x - (plain?.[i] ?? 1)) > .03).length > 10);
  });
  human.dispose();
});

if (folder) test('a plaster lies whole at every place, one at a time', async () => {
  const middle = middlePlaces.map(at => ({ at })), all = [...middle, ...pairedPlaces.flatMap(at => ['left', 'right'].map(side => ({ at, side })))];
  // How far a point of the picture lies outside a strip of 72 mm.
  const beyond = (u, v) => Math.hypot(Math.max(0, 74 * Math.abs(u - .5) - 26.5), 21 * (v - .5)) - 9.5;
  // On the lean man the middle of the belly lies on an edge between two triangles.
  for (const [family, build, places] of [['female', {}, all], ['male', { build: 'lean' }, middle]]) {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { ...build, level: 'live', skin: { marks: places.map(place => ({ id: 'plaster', ...place })) } });
    figure.setPose({});
    for (const level of figure.lod) {
      const strips = level.filter(m => m.name.endsWith('_plaster'));
      assert.equal(strips.length, places.length);
      strips.forEach(({ visible, geometry: { index, attributes: { uv } } }, k) => {
        assert.equal(visible, level === figure.lod[0]);
        const { array } = uv, grid = new Uint8Array(40 * 10), finger = /finger|thumb/.test(places[k].at);
        for (let f = 0; f < index.count; f += 3) {
          const [[a, b], [c, d], [e, g]] = [0, 1, 2].map(j => [uv.getX(index.getX(f + j)), uv.getY(index.getX(f + j))]), size = (d - g) * (a - e) + (e - c) * (b - g);
          grid.forEach((_, i) => {
            const x = (i % 40 + .5) / 40 - e, y = (Math.floor(i / 40) + .5) / 10 - g, u = ((d - g) * x + (e - c) * y) / size, v = ((g - b) * x + (a - e) * y) / size;
            if (u > -1e-6 && v > -1e-6 && u + v < 1 + 1e-6) grid[i]++;
          });
        }
        // Nothing is left beyond the round ends, where a picture would smear from afar.
        for (let n = 0; n < array.length; n += 2) assert.ok(beyond(array[n], array[n + 1]) < .01, Object.values(places[k]).join(' ') + ' reaches ' + beyond(array[n], array[n + 1]) + ' mm too far');
        // Round a finger it closes to a ring.
        const strip = grid.filter((_, i) => beyond((i % 40 + .5) / 40, (Math.floor(i / 40) + .5) / 10) < -.3), [share, twice] = [1, 2].map(n => strip.filter(x => x >= n).length / strip.length);
        assert.ok(share > (finger ? .5 : .97) && twice < (finger ? .4 : .03), family + ' ' + Object.values(places[k]).join(' ') + ' ' + share + ', twice ' + twice);
      });
    }
    // A file holds what is drawn: the near strip alone.
    assert.equal(rigFigure(figure).parts.filter(({ name }) => /plaster(_\d+)?$/.test(name)).length, places.length);
    figure.dispose();
  }
});
