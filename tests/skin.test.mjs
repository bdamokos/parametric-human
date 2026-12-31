import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Color, MeshStandardMaterial, ShaderLib, Triangle, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { rigFigure } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { sampleBloodFlow, stepBloodFlow } from 'parametric-human/solvers/blood-flow';
import { detailSettings, faceMaterial } from '../src/detail.mjs';
import { fittedPositions } from '../src/garment.mjs';
import { bloodFlow, personOf, skinTraits } from '../src/skin.mjs';
import { chartAt, onHead, uvAt, WINDOW } from '../src/skin/chart.mjs';
import { ageAmounts } from '../src/ageing/amounts.mjs';
import { SMILE, creaseHeights, isFirm, lasting } from '../src/skin/creases.mjs';
import { paintedSkin } from '../src/skin/film.mjs';
import { GRAIN, grainHeights } from '../src/skin/patterns.mjs';
import { readTexture } from '../src/shared/read.mjs';
import { skinShader } from '../src/skin/shader.mjs';
import { cloudy, labOf, lightReach, living, palmar, pigments, rgbOf, shift } from '../src/skin/tone.mjs';
import { waist } from '../src/wardrobe/patterns.mjs';
import { skinFields } from '../src/skin/fields.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, a + ' is not ' + b);

test('pore rims break up highlights without a field of steep cracks between them', () => {
  const size = 512, [pores, lines] = grainHeights(size);
  // Measure the same centred differences the texture passes to the shader.
  // A flat tile also removes cracks, but loses the texture of the highlight.
  function slopes(h) {
    let energy = 0, steep = 0;
    const at = (x, y) => h[(y + size) % size * size + (x + size) % size];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const slope = Math.hypot(at(x + 1, y) - at(x - 1, y), at(x, y + 1) - at(x, y - 1)) * size / (2 * GRAIN);
      energy += slope * slope;
      if (slope > .2) steep++;
    }
    return { rms: Math.sqrt(energy / h.length), steep: steep / h.length };
  }
  const pits = slopes(pores), grooves = slopes(lines);
  assert.ok(pits.rms > .03 && pits.rms < .09 && pits.steep > .005, JSON.stringify(pits));
  assert.ok(grooves.rms > .03 && grooves.rms < .09 && grooves.steep < .01, JSON.stringify(grooves));
});

test('skin traits and blood reject what they cannot draw', () => {
  assert.throws(() => skinTraits({ freckle: 1 }), /Unknown skin trait/);
  assert.throws(() => skinTraits({ freckles: 1.5 }), RangeError);
  assert.throws(() => skinTraits({ oil: NaN }), TypeError);
  assert.throws(() => bloodFlow({ blush: 2 }), RangeError);
  assert.throws(() => bloodFlow({ red: 1 }), /Unknown blood flow/);
});

test('freckles and moles belong to the person, unless a seed says otherwise', () => {
  const recipe = { family: 'adult', variant: 'female', skinHex: '#e8b99c', morphs: { curvy: .2, height_delta: -.1 }, face: { nose_width: .5, eye_size: .1 } };
  const seed = change => skinTraits({}, personOf({ ...recipe, ...change })).seed, one = seed();
  assert.equal(skinTraits({ oil: 1 }, personOf(recipe)).seed, one);
  // The same person written another way, older, heavier or trained.
  for (const same of [{ skinHex: '#E8B99C' }, { morphs: { height_delta: -.1, muscle: 0, curvy: .2, shoulder_width: 0 } }, { face: { eye_size: .1, nose_width: .5, jaw_width: 0 } },
    { age: 44, morphs: { ...recipe.morphs, weight: .4, muscle: .3, body_fat_soft: .2 } }, { build: 'soft', age: 72 }]) assert.equal(seed(same), one, JSON.stringify(same));
  for (const other of [{ skinHex: '#e8b99d' }, { variant: 'male' }, { face: { nose_width: .4 } }, { morphs: { curvy: .3 } }, { asymmetry: { seed: 4 } }]) assert.notEqual(seed(other), one, JSON.stringify(other));
  assert.equal(skinTraits({ seed: 7 }, 'anyone').seed, 7);
});

test('the smile fold of a relaxed face is hardly there in the young and deepens with age', () => {
  const [young, middle, old] = [19, 50, 75].map(age => lasting(.09, .53, ageAmounts({ age }).lines)[1]);
  assert.ok(young < .07 && middle > 3 * young && old > 1.3 * middle && old < .7, [young, middle, old].join());
});

test('a young smile folds softly beside the mouth, without the fine lines of old skin', () => {
  assert.deepEqual([19, 25, 30, 45, 70].map(age => isFirm(ageAmounts({ age })?.lines)), [true, true, true, false, false]);
  const size = 512, heights = firm => {
    const [across, down] = creaseHeights(size, firm), at = (s, y) => {
      const [u, v] = uvAt(s, y);
      return Math.floor((v - WINDOW.v) / WINDOW.size * size) * size + Math.floor((u - WINDOW.u) / WINDOW.size * size);
    };
    let rough = 0;
    // The middle of the cheek, away from every fold.
    for (let s = .16; s < .2; s += .002) for (let y = .45; y < .52; y += .002) rough = Math.max(rough, Math.abs(across[at(s, y)]), Math.abs(down[at(s, y)]));
    return {
      rough,
      beside: Math.min(...[.106, .11, .114, .118].map(s => down[at(s, .55)])),
      tuck: Math.min(...[.062, .065, .068].map(s => down[at(s, .582)])),
      corner: Math.min(...[.08, .084, .088].map(s => down[at(s, .626)])),
    };
  };
  const young = heights(true), old = heights(false);
  assert.ok(young.rough < .01 && old.rough > .03, 'fine lines on the cheek: ' + [young.rough, old.rough]);
  assert.ok(Math.abs(young.beside) < .01 && old.beside < -.2, 'no drawn smile line on firm skin; aged skin carries the fold: ' + [young.beside, old.beside]);
  assert.ok(Math.abs(young.tuck) < .01 && Math.abs(young.corner) < .01, 'firm skin has no drawn tuck or corner line: ' + [young.tuck, young.corner]);
  assert.ok(Math.abs(old.tuck) < .08 && old.corner < -.2, 'old skin drops tuck while keeping aged corner fold: ' + [old.tuck, old.corner]);
});

test('the smile fold runs on round the corner of the mouth and fades there', () => {
  // The corner of the mouth lies at a height of .583.
  const size = 1024, down = creaseHeights(size, false)[1], lines = ageAmounts({ age: 74 }).lines;
  for (const side of [-1, 1]) {
    const depths = [];
    for (let y = .5; y < .672; y += .012) {
      const k = SMILE.findIndex(([, end]) => y < end), [[a, from], [b, to]] = [SMILE[k - 1], SMILE[k]], s = side * (a + (b - a) * (y - from) / (to - from));
      let deepest = 0;
      for (let off = -.006; off <= .006; off += .0005) {
        const [u, v] = uvAt(s + off, y);
        deepest = Math.min(deepest, down[Math.floor((v - WINDOW.v) / WINDOW.size * size) * size + Math.floor((u - WINDOW.u) / WINDOW.size * size)]);
      }
      depths.push(-deepest * lasting(s, y, lines)[1]);
    }
    const said = depths.map(x => x.toFixed(3)).join(), at = y => depths[Math.round((y - .5) / .012)];
    assert.ok(at(.583) > .55 * at(.5) && at(.62) > .3 * at(.5) && depths.at(-1) < .3 * at(.5), said);
    for (let i = 1; i < depths.length; i++) assert.ok(Math.abs(depths[i] - depths[i - 1]) < .3 * at(.5), 'no step on the way: ' + said);
  }
});

test('two pigments rebuild every skin tone, and palms stay natural without melanin', () => {
  for (const hex of ['#f1cdb8', '#c79071', '#854f39', '#3a2219']) {
    const rgb = new Color(hex).toArray(), { melanin, blood, filter } = pigments(rgb);
    const bare = [0, 1, 2].map(c => rgb[c] * shift(-.9 * melanin, 0, c, filter));
    // Bare skin is light, and red leads green and green leads blue.
    assert.ok(bare[0] > bare[1] && bare[1] > bare[2] && bare[2] > .1, hex + ' ' + bare);
    assert.ok(blood > 0);
  }
});

// Backs of hands and the palms of the same people, as L* without the reflection of
// the surface: means of 50, 66 and 155 people in Lu et al. 2025 (Sci Data 12:487).
test('palms are lighter than the back of a dark hand by as much as in life, and alike on a light one', () => {
  for (const [back, palm] of [[[25, 11.5, 15], 45.2], [[39.5, 13.7, 21.8], 52.5], [[62, 11.5, 17], 62.8]]) {
    const rgb = rgbOf(back), { melanin, filter } = pigments(rgb), [l] = labOf(rgb.map((c, i) => c * shift(palmar(melanin) - melanin, 0, i, filter)));
    close(l, palm, 3.5);
  }
});

test('an uneven place is darker or lighter than the skin round it, not another colour', () => {
  for (const hex of ['#96643f', '#855536', '#66412b', '#4b2b20', '#34231b']) {
    const rgb = living(new Color(hex).toArray()), cloud = cloudy(pigments(rgb).melanin), [dark, light] = [.08, -.08].map(more => labOf(rgb.map((c, i) => c * Math.exp(-more * cloud[i]))));
    const hue = ([, a, b]) => Math.atan2(b, a) * 180 / Math.PI;
    assert.ok(light[0] - dark[0] > .05 * light[0], hex + ' is all alike');
    assert.ok(Math.abs(hue(light) - hue(dark)) < 1.6, `${hex} turns by ${hue(dark) - hue(light)} degrees`);
    assert.ok(Math.hypot(dark[1], dark[2]) < Math.hypot(light[1], light[2]), hex + ' has darker places of a stronger colour');
  }
});

// `RANDOM_WALK_SKIN` of Cycles shortens the radius for light colours by itself
// (`bssrdf_setup_radius`). The share that is left was fitted to such walks.
test('light spreads further in fair skin than in dark skin, and red light furthest', () => {
  const spread = hex => {
    const rgb = living(new Color(hex).toArray());
    return lightReach(pigments(rgb).melanin).map((r, i) => r * (.3664 - .5561 * rgb[i] + .2317 * rgb[i] ** 2));
  };
  const all = ['#e8b99c', '#96643f', '#66412b', '#34231b'].map(spread);
  for (const [r, g, b] of all) assert.ok(r > 2 * g && g > 1.2 * b, [r, g, b].join());
  for (let i = 1; i < all.length; i++) for (const c of [0, 1, 2]) assert.ok(all[i][c] < all[i - 1][c], `channel ${c} of skin ${i}: ${all[i][c]} after ${all[i - 1][c]}`);
});

test('wet tissue reflects like its film of saliva, without a second reflection of its own', () => {
  const shine = (name, ior) => {
    const { ior: n, specularIntensity, clearcoat } = faceMaterial(new MeshStandardMaterial({ name }), detailSettings({ level: 'live' }, { appearance: { quality: 'studio' } }).detail), film = (1.336 - 1) ** 2 / (1.336 + 1) ** 2;
    const inner = ((n - 1) / (n + 1)) ** 2 * specularIntensity;
    close(.04 * clearcoat, film, .001);
    close(inner, ((ior - 1.336) / (ior + 1.336)) ** 2, .001);
  };
  shine('Human_teeth', 1.62);
  for (const name of ['Human_gums', 'Human_tongue', 'Human_throat']) shine(name, 1.4);
});

test('any swatch becomes a colour that people have, and theirs stay as they are', () => {
  const seen = hex => labOf(living(new Color(hex).toArray()));
  for (const hex of ['#ffffff', '#f1cdb8', '#d9a588', '#a56b4c', '#854f39', '#3a2219', '#000000', '#ff0000', '#00ff00']) {
    const [l, a, b] = seen(hex);
    assert.ok(l > 14.9 && l < 72.1 && a > 5.2 && a < 16.8 && b > 7.9 && b < 26.1, hex + ' ' + [l, a, b]);
  }
  // Lighter swatches stay lighter from black to white, so three light ones are three people.
  for (let l = 1, last = 0; l <= 100; l++) {
    const now = labOf(living(rgbOf([l, 9, 14])))[0];
    assert.ok(now > last + .005, `L* ${l} gives ${now} after ${last}`);
    last = now;
  }
  const six = ['#f1cdb8', '#e0b394', '#d9a588', '#c79071', '#b57f5f', '#a56b4c'].map(seen);
  six.slice(1).forEach((lab, i) => assert.ok(Math.hypot(...lab.map((v, j) => v - six[i][j])) > 1.2, 'swatch ' + i + ' and the next look the same'));
  for (const lab of [[59, 12, 17.5], [50, 13.5, 20.5], [31, 13, 17], [21, 10.5, 13]]) {
    const rgb = rgbOf(lab);
    labOf(rgb).forEach((v, i) => close(v, lab[i], .05));
    assert.deepEqual(living(rgb), rgb);
  }
});

test('blood takes seconds to rise and longer to leave, at any frame rate', () => {
  const state = { emotion: 'flared_anger', arousal: 1 }, goal = sampleBloodFlow(state);
  assert.ok(goal.blush > .5 && !goal.pallor);
  assert.ok(sampleBloodFlow({ emotion: 'apprehensive_fear', arousal: 1 }).pallor > .5);
  assert.ok(sampleBloodFlow({ exertion: 1 }).heat > .9);
  let slow = {}, fast = {};
  for (let i = 0; i < 10; i++) slow = stepBloodFlow(slow, 1, state);
  for (let i = 0; i < 600; i++) fast = stepBloodFlow(fast, 1 / 60, state);
  for (const key of Object.keys(goal)) close(slow[key], fast[key]);
  assert.ok(slow.blush > .7 * goal.blush && slow.blush < goal.blush);
  assert.ok(stepBloodFlow(slow, 6, {}).blush > .7 * slow.blush);
  assert.throws(() => stepBloodFlow({}, -1), RangeError);
});

test('the shader fits the standard and the physical material of three.js', () => {
  for (const fine of [false, true]) {
    const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
    skinShader(shader, { skinGive: { value: 1 } }, fine);
    assert.ok(shader.uniforms.skinGive && shader.fragmentShader.includes('SKIN_FINE') && shader.vertexShader.includes('strainOf'));
    assert.equal(shader.fragmentShader.includes('#define SKIN_FINE'), fine);
  }
});

const folder = process.env.HUMAN_BASES;
if (folder) test('living skin on a real base', async t => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  const make = recipe => assembleHuman(base, { wardrobe: ['basic_top', 'trousers'], ...recipe });
  const bodyOf = h => h.lod[0].find(m => m.material.name === 'Human_skin');

  await t.test('low draws the plain material', () => {
    const h = make({ level: 'crowd' }), body = bodyOf(h);
    assert.equal(h.skin, undefined);
    assert.ok(!Object.keys(body.geometry.attributes).some(name => /^skin(Zone|Fold|Flow|Mark|Place)$/.test(name)));
    h.dispose();
  });

  await t.test('the light skin of a palm stays off the back of the hand and ends softly at the wrist', t => {
    const h = make({ level: 'live', skinHex: '#4b2b20' }), body = bodyOf(h), { position, normal } = body.geometry.attributes, p = new Vector3(), n = new Vector3();
    t.after(() => h.dispose());
    const { palm: bare } = skinFields(body);
    const at = name => new Vector3().setFromMatrixPosition(body.skeleton.boneInverses[body.skeleton.bones.findIndex(b => b.name === name)].clone().invert());
    const wrist = at('hand_l'), along = at('middle_01_l').sub(wrist), length = along.length(), out = at('pinky_01_l').sub(at('index_01_l')).cross(along).normalize();
    const palm = [], back = [], edge = [];
    for (let i = 0; i < position.count; i++) {
      const v = p.fromBufferAttribute(position, i).sub(wrist).dot(along) / length ** 2, side = n.fromBufferAttribute(normal, i).dot(out);
      if (p.length() > 1.3 * length || v < -.3 || v > .9) continue;
      if (side > .8) (palm[Math.floor(10 * v) + 3] ??= []).push(bare.get(i));
      if (side < -.35) back.push(bare.get(i));
      if (Math.abs(side - .2) < .1 && v > .3) edge.push(bare.get(i));
    }
    assert.ok(back.length > 100 && Math.max(...back) < .1, 'light on the back of the hand: ' + Math.max(...back));
    const sides = edge.reduce((sum, v) => sum + v) / edge.length;
    assert.ok(sides > .1 && sides < .4, 'at the edge of the hand: ' + sides);
    const mean = palm.map(row => row.reduce((sum, v) => sum + v) / row.length), steps = mean.slice(1).map((v, i) => v - mean[i]);
    assert.ok(mean[1] < .02 && Math.min(...mean.slice(6)) > .9, 'from the wrist to the fingers: ' + mean.map(v => v.toFixed(2)));
    // Rows are a tenth of the palm, 9 mm.
    assert.ok(Math.max(...steps) < .65, 'a cuff at the wrist: ' + mean.map(v => v.toFixed(2)));
  });

  await t.test('the skin of the head runs into that of the neck where their maps are cut', () => {
    const h = make({ level: 'live', skinHex: '#d9a588' }), { position, uv, color } = bodyOf(h).geometry.attributes, fields = skinFields(bodyOf(h)), heads = new Map();
    const key = i => [position.getX(i), position.getY(i), position.getZ(i)].map(x => Math.round(1e6 * x)).join();
    const face = i => onHead(uv.getX(i), uv.getY(i)), inMouth = i => uv.getX(i) > .75 && uv.getY(i) > .86;
    for (let i = 0; i < position.count; i++) if (face(i)) heads.set(key(i), i);
    let met = 0;
    for (let i = 0; i < position.count; i++) {
      const other = !face(i) && !inMouth(i) ? heads.get(key(i)) : undefined;
      if (other === undefined) continue;
      met++;
      for (let c = 0; c < 3; c++) close(color.getComponent(i, c), color.getComponent(other, c), .004);
      // Half a step of a byte on either side.
      for (const name of ['pores', 'lines', 'oil', 'fuzz', 'blush', 'heat', 'thin', 'freckle']) close(fields[name].get(i), fields[name].get(other), .0141);
    }
    assert.ok(met > 100, met + ' vertices on the cut');
    h.dispose();
  });

  await t.test('folds open where an expression presses the skin, and only there', async () => {
    // A layer of lines, across the face (0) or down it (1), and a box of the face map.
    const places = { forehead: [0, [0, .15], [.1, .25]], frown: [1, [0, .035], [.24, .32]], eye: [0, [.165, .22], [.3, .4]], fold: [1, [.06, .14], [.46, .56]], lips: [1, [0, .05], [.5, .62]] };
    const own = { expr_brow_raise: ['forehead'], expr_brow_furrow: ['frown'], expr_lip_pucker: ['lips', 'fold'], expr_nose_wrinkle: ['fold'], expr_smile_duchenne: ['fold', 'eye'], expr_upper_lip_raise_l: ['fold'] };
    for (const source of [base, await loadHuman(join(folder, 'male_base.glb'))]) {
      const h = assembleHuman(source, { level: 'live', wardrobe: ['basic_top', 'trousers'] }), { uv } = bodyOf(h).geometry.attributes;
      const { index, attributes: { position } } = bodyOf(h).geometry, area = new Float64Array(position.count), face = new Triangle();
      for (let k = 0; k < index.count; k += 3) {
        const ids = [0, 1, 2].map(j => index.getX(k + j)), share = face.setFromAttributeAndIndices(position, ...ids).getArea() / 3;
        for (const i of ids) area[i] += share;
      }
      // The pressure that a twentieth of the skin there exceeds, however close its vertices are.
      const pressed = morphs => {
        h.setPose({ morphs });
        const [strain] = h.skin.strain();
        return Object.fromEntries(Object.entries(places).map(([name, [layer, [s0, s1], [y0, y1]]]) => {
          const found = [];
          // Corners that subdivision adds come last and have no strain of their own.
          for (let i = 0; 3 * i < strain.length; i++) {
            if (!onHead(uv.getX(i), uv.getY(i))) continue;
            const [s, y] = chartAt(uv.getX(i), uv.getY(i));
            if (Math.abs(s) >= s0 && Math.abs(s) <= s1 && y >= y0 && y <= y1) found.push([strain[3 * i + layer], area[i]]);
          }
          let left = found.reduce((sum, [, size]) => sum + size, 0) / 20;
          return [name, found.sort(([a], [b]) => b - a).find(([, size]) => (left -= size) < 0)[0]];
        }));
      };
      // Resting lids are a little closed already, which hardly presses.
      const rest = pressed({});
      assert.ok(Object.values(rest).every(v => v < .02), JSON.stringify(rest));
      for (const [name, open] of Object.entries(own)) {
        const full = pressed({ [name]: 1 }), half = pressed({ [name]: .5 });
        for (const [place, v] of Object.entries(full)) {
          if (open.includes(place)) assert.ok(v > .05, `${name} leaves ${place} at ${v}`);
          // A raised lip straightens its line, which takes a twentieth of its length and more in places.
          else assert.ok(v < .085, `${name} presses ${place} by ${v}`);
          close(half[place], (rest[place] + v) / 2, .01);
        }
      }
      h.dispose();
    }
  });

  await t.test('dark skin has light palms and nails, and fair skin hardly differs', () => {
    const contrast = skinHex => {
      const h = make({ level: 'live', skinHex }), { color, uv } = bodyOf(h).geometry.attributes, { palm: bare } = skinFields(bodyOf(h));
      let palm = 0, palms = 0, thumb = 1, nail;
      for (let i = 0; i < color.count; i++) if (bare.get(i) > .95) {
        palm += color.getY(i);
        palms++;
      }
      for (let i = 0; i < color.count; i++) {
        const far = Math.hypot(uv.getX(i) - .537, uv.getY(i) - .943);
        if (far < thumb) [thumb, nail] = [far, color.getY(i)];
      }
      h.dispose();
      assert.ok(palms > 50);
      return Math.min(palm / palms, nail);
    };
    assert.ok(contrast('#3a2219') > 2);
    assert.ok(contrast('#f1cdb8') < 1.2);
  });

  await t.test('tone varies in broad patches that belong to the person', () => {
    const cheeks = seed => {
      const h = make({ level: 'live', skin: { seed } }), list = Array.from(bodyOf(h).geometry.attributes.color.array);
      h.dispose();
      return list;
    };
    const [a, again, b] = [cheeks(1), cheeks(1), cheeks(2)];
    assert.deepEqual(a, again);
    const apart = a.reduce((sum, x, i) => sum + Math.abs(x - b[i]), 0) / a.length;
    assert.ok(apart > .015 && apart < .12, 'patches differ by ' + apart);
  });

  await t.test('a file for other programs has the tone of every region in its colour map', () => {
    const h = make({ level: 'live', skinHex: '#5c3a2a' }), body = bodyOf(h), { material, geometry: { attributes: { color, uv } } } = body, { materials, parts, textures } = rigFigure(h, { expressions: false });
    const part = parts.find(({ material: id }) => materials[id].name === 'Human_skin'), { base_color: colour } = materials[part.material].surface, { data, width } = textures[colour.texture];
    assert.ok(!part.color && !materials[part.material].vertex_color);
    const plain = readTexture(material.map), linear = v => (v / 255 <= .04045 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4), ratios = [];
    const red = (pixels, side, size, i) => linear(pixels[size * (Math.floor(uv.getY(i) * side) * side + Math.floor(uv.getX(i) * side))]);
    for (let i = 0; i < color.count; i += 7) ratios.push(red(data, width, 4, i) / (red(plain.data, plain.width, plain.channels.length, i) * material.color.r * color.getX(i)));
    ratios.sort((a, b) => a - b);
    // Marks and uneven pigment move single points.
    assert.ok(Math.abs(ratios[ratios.length >> 1] - 1) < .03, 'colour is off by ' + ratios[ratios.length >> 1]);
    assert.ok(ratios[Math.floor(.1 * ratios.length)] > .85 && ratios[Math.floor(.9 * ratios.length)] < 1.15);
    h.dispose();
  });

  const uniformsOf = ({ material }) => {
    const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
    material.onBeforeCompile(shader);
    return shader.uniforms;
  };

  await t.test('the shader gets every expression at work, and only those', () => {
    const h = make({ level: 'live' }), body = bodyOf(h), { skinWork } = uniformsOf(body);
    const at = contract.targets.expression.map(name => body.morphTargetDictionary[name]), first = Math.min(...at);
    for (const morphs of [{ expr_brow_raise: .5, expr_lip_pucker: .25 }, {}]) {
      h.setPose({ morphs });
      const list = [...skinWork.value], end = list.findIndex((w, i) => i % 2 && !w), seen = new Map();
      for (let i = 0; i < end - 1; i += 2) seen.set(first + list[i], list[i + 1]);
      assert.deepEqual(at.map(i => seen.get(i) ?? 0), at.map(i => Math.fround(body.morphTargetInfluences[i])));
    }
    h.dispose();
  });

  await t.test('people leave no textures behind', () => {
    const alive = new Set(), texturesOf = mesh => Object.values(uniformsOf(mesh)).map(({ value }) => value).filter(value => value?.isTexture);
    const draw = h => texturesOf(bodyOf(h)).forEach(texture => {
      alive.add(texture);
      texture.addEventListener('dispose', () => alive.delete(texture));
    });
    const visit = face => {
      const h = make({ level: 'live', face });
      draw(h);
      return h;
    };
    const twins = [visit(), visit()], count = alive.size;
    twins[0].dispose();
    assert.equal(alive.size, count, 'the twin still needs its texture');
    twins[1].dispose();
    assert.equal(alive.size, count - 2, 'the picture of the skin and the table of its targets go with the last twin');
    for (const nose_width of [-.4, .2, .8]) visit({ nose_width }).dispose();
    assert.equal(alive.size, count - 2);
  });

  await t.test('blood moves the uniforms of one figure and rests by default', () => {
    const a = make({ level: 'live' }), b = make({ level: 'live' });
    a.setPose({ blood: { blush: 1 } });
    assert.ok(a.skin.uniforms.skinBlood.value.x > .3 && !b.skin.uniforms.skinBlood.value.x);
    a.setPose({});
    assert.equal(a.skin.uniforms.skinBlood.value.x, 0);
    a.dispose();
    b.dispose();
  });

  await t.test('the painted skin continues under the waistband of shorts', () => {
    const h = make({ level: 'preview', wardrobe: ['basic_shorts'] }), body = bodyOf(h);
    const { attributes: { uv }, index, userData: { fullIndex, sourceIndex, sourceFull } } = body.geometry;
    // Film rounds the original faces. Even the highest corner of a removed
    // triangle needs to lie inside the shorts, clear of the upper edge.
    const drawn = new Set(sourceIndex.array), fitted = fittedPositions(body), top = waist(h);
    let gap = Infinity;
    for (let k = 0; k < sourceFull.count; k += 3) {
      const face = sourceFull.array.subarray(k, k + 3);
      if (face.some(i => !drawn.has(i))) for (const i of face) gap = Math.min(gap, top - fitted[3 * i + 1]);
    }
    const visible = new Set(index.array), covered = [...new Set(fullIndex.array)].filter(i => !visible.has(i));
    const belt = Math.max(...covered.map(i => fitted[3 * i + 1]));
    // Sample the strip just beyond the last drawn triangles. A change in
    // blood must reach it too, even where the garment hides it at rest.
    const width = 1024, paint = () => paintedSkin(body, h.skin.uniforms, null, h.skin.tone, { width });
    const calm = paint();
    h.setPose({ blood: { heat: 1 } });
    const warm = paint(), strip = covered.filter(i => fitted[3 * i + 1] > belt - .025);
    const changed = strip.filter(i => {
      const green = 4 * (Math.floor(uv.getY(i) * width) * width + Math.floor(uv.getX(i) * width)) + 1;
      return warm.image.data[green] < calm.image.data[green];
    });
    calm.dispose();
    warm.dispose();
    h.dispose();
    assert.ok(strip.length > 10 && changed.length > .95 * strip.length, `${changed.length} of ${strip.length} points took the flush`);
    assert.ok(gap > .01 && gap < .06, `skin ends ${gap * 1000} mm inside the waistband`);
  });

  await t.test('a path tracer gets the folds of the pose, the blood of the moment and down that lies on the skin', () => {
    const h = make({ level: 'preview' }), body = bodyOf(h), { film } = body.userData;
    const pressed = () => [film.displacement].flat().find(({ map }) => map.name === 'Skin_folds').map.image.data;
    h.setPose({});
    const rest = pressed();
    h.setPose({ morphs: { expr_smile_duchenne: 1 } });
    const folds = pressed(), at = folds.reduce((least, v, i) => v < folds[least] ? i : least, 0);
    assert.ok(folds[at] < -.0001 && folds[at] > -.0015 && folds[at] < 3 * rest[at], 'a smile presses folds of a fraction of a millimetre into young skin: ' + [rest[at], folds[at]]);
    const calm = film.surface;
    assert.equal(film.surface, calm);
    h.setPose({ blood: { blush: 1 } });
    assert.notEqual(film.surface, calm);
    const { points, counts, radius, space } = film.strands(), { position } = body.geometry.attributes;
    assert.equal(space, 'bind');
    assert.equal(points.length, 3 * radius.length);
    assert.ok(counts.length > 1e4 && counts.length < 1.4e5);
    // Every thousandth root lies within the reach of a triangle.
    for (let k = 0; k < counts.length; k += 1000) {
      let near = 1;
      for (let i = 0; i < position.count; i++) near = Math.min(near, Math.hypot(points[12 * k] - position.getX(i), points[12 * k + 1] - position.getY(i), points[12 * k + 2] - position.getZ(i)));
      assert.ok(near < .02);
    }
    h.dispose();
    assert.ok(!('displacement' in film));
  });

  await t.test('old skin stays drier than young skin in every pose', () => {
    const [young, old] = [25, 80].map(age => make({ level: 'live', age })), shine = h => h.skin.uniforms.skinWet.value.y;
    for (const pose of [{}, { blood: { heat: 1 } }]) {
      for (const h of [young, old]) h.setPose(pose);
      assert.ok(shine(old) < shine(young) - .1, JSON.stringify(pose));
    }
    for (const h of [young, old]) h.dispose();
  });

  await t.test('studio keeps the folds on the refined body and gives everything back', () => {
    const original = base.scene.getObjectByName('LOD0_body').geometry, names = Object.keys(original.attributes);
    const h = make({ level: 'preview' }), { position } = bodyOf(h).geometry.attributes, { strain } = skinFields(bodyOf(h));
    assert.equal(strain.count, position.count);
    for (let i = original.attributes.position.count; i < strain.count; i++) {
      const rows = [strain.get(i, 0), strain.get(i, 1)];
      assert.ok(rows.every(Number.isInteger));
    }
    h.dispose();
    assert.deepEqual(Object.keys(original.attributes), names);
  });
});
