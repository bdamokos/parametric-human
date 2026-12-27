// What sampled people wear on their faces and backs.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf, fitPerson } from 'parametric-human/population/bodies';

const id = part => part.id ?? part, folder = process.env.HUMAN_BASES;
const glasses = /wire|acetate|cat_eye|browline|rimless|glasses/, bags = /bag|backpack/;

test('beards, glasses and bags are as common as the surveys counted them', () => {
  const share = (sex, age, wears) => {
    const people = samplePeople({ count: 900, seed: 8, sex, age, aids: false }).map(person => appearanceOf(person));
    return 100 * people.filter(wears).length / people.length;
  };
  const bearded = look => look.facialHair, wearing = pattern => look => look.accessories.some(part => pattern.test(id(part)));
  for (const [sex, age, wears, expected, label] of [
    ['male', [18, 25], bearded, 62, 'young men with facial hair'], ['male', [55, 65], bearded, 44, 'older men with facial hair'],
    ['male', [18, 40], look => look.facialHair?.id === 'moustache', 2, 'young men with a moustache only'], ['female', [18, 90], bearded, 0, 'women with facial hair'],
    ['female', [18, 30], wearing(glasses), 20, 'young women in glasses'], ['male', [65, 90], wearing(glasses), 52, 'old men in glasses'],
    ['female', [18, 90], wearing(bags), 32, 'women with a bag'], ['male', [18, 90], wearing(bags), 18, 'men with a bag'],
  ]) {
    const found = share(sex, age, wears);
    assert.ok(Math.abs(found - expected) <= 4, label + ': ' + found.toFixed(1) + '%, expected ' + expected);
  }
});

test('nobody in a small group is dressed like another', () => {
  for (let seed = 0; seed < 20; seed++) for (const sex of ['female', 'male']) {
    const group = samplePeople({ count: 12, seed, sex }).map(person => appearanceOf(person, { seed }));
    assert.equal(new Set(group.map(look => look.wardrobe.map(id).join())).size, 12, sex + ', seed ' + seed);
  }
});

test('groups with neighbouring seeds have no people in common', () => {
  const group = seed => Array.from({ length: 41 }, (_, id) => JSON.stringify(appearanceOf({ id, sex: 'male', age: 40 }, { seed }).face)), first = group(92);
  for (const seed of [93, 94, 124, 348]) assert.deepEqual(group(seed).filter(face => first.includes(face)), [], 'seeds 92 and ' + seed);
});

test('traits of a face vary on their own, and no two people share a face or a look at rest', () => {
  const looks = samplePeople({ count: 400, seed: 3, age: [20, 80] }).map(person => appearanceOf(person)), names = contract.face.traits.filter(name => !name.startsWith('skull')); // fitPerson sets those
  const columns = names.map(name => {
    const values = looks.map(({ face }) => face[name] ?? 0), mean = values.reduce((a, b) => a + b) / values.length, spread = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
    assert.ok(spread > .25, name + ' hardly differs: ' + spread);
    assert.ok(values.filter(v => Math.abs(v) > .98).length < 40, name + ' piles up at its ends');
    return values.map(v => (v - mean) / spread);
  });
  columns.forEach((a, i) => columns.slice(0, i).forEach((b, k) => {
    const r = a.reduce((sum, v, j) => sum + v * b[j], 0) / a.length;
    assert.ok(Math.abs(r) < .7, names[i] + ' goes with ' + names[k] + ': ' + r);
  }));
  const moods = looks.map(({ morphs }) => JSON.stringify(Object.entries(morphs).filter(([name]) => name.startsWith('expr_'))));
  assert.ok(new Set(moods).size > 390, 'the same expression at rest');
});

test('a group rests calm rather than cross, and its look reaches the faces', () => {
  const drawn = look => samplePeople({ count: 200, seed: 6, look }).map(person => appearanceOf(person)), mean = (group, of) => group.reduce((sum, one) => sum + of(one), 0) / group.length;
  const [plain, folded] = [0, 1].map(share => drawn({ fair: 0, coiled: 0, folded: share }));
  const cross = mean(plain, ({ morphs }) => +((morphs.expr_brow_furrow ?? 0) > .05 || (morphs.expr_lid_tighten ?? 0) > .1));
  assert.ok(cross > .05 && cross < .4, 'cross at rest: ' + cross);
  assert.ok(mean(folded, ({ face }) => face.inner_fold) - mean(plain, ({ face }) => face.inner_fold) > .8, 'folded eyes');
  const root = person => appearanceOf(person).face.nose_root, unfolded = samplePeople({ count: 200, seed: 6, look: { fair: 0, coiled: 0, folded: .6 } }).filter(({ look }) => !look.folded);
  const [low, usual] = [true, false].map(broad => unfolded.filter(({ look }) => !!look.broad === broad));
  assert.ok(low.length > 25 && usual.length > 15 && mean(usual, root) - mean(low, root) > .4, 'a low nose without the fold');
});

test('a fold of the eyes changes nobody but in the face, the body hair and the colour of hair and eyes', () => {
  const [plain, folded] = [0, 1].map(share => samplePeople({ count: 60, seed: 6, children: .3, look: { folded: share } }));
  const body = ({ look, ...person }) => ({ ...person, look: { ...look, folded: null, broad: null } }), clothes = ({ face, morphs, irisHex, brows, hair, facialHair, bodyHair, shaving, ...recipe }) => ({ ...recipe, hair: hair?.id, density: brows.density, beard: facialHair?.id === 'wisps' ? undefined : facialHair?.id });
  assert.deepEqual(folded.map(body), plain.map(body));
  const [worn, usual] = [folded, plain].map(group => group.filter(({ look }) => look).map(one => clothes(appearanceOf(one))));
  assert.deepEqual(worn, usual);
});

const crowd = samplePeople({ count: 200, seed: 12, women: .5, look: { tones: [1, 1, 1, 1, 1] } }), shoes = /boot|loafer|sneaker|derby|runner|high_top|heel/;

test('without a presentation or a hormone everybody has the usual one of the body', () => {
  for (const person of crowd) {
    const { ageing: { hormone, ...ageing }, ...look } = appearanceOf({ ...person, ...person.sex === 'female' ? { presentation: 'feminine', hormone: 'estrogen' } : { hormone: 'testosterone', ...!appearanceOf(person).facialHair && { presentation: 'masculine' } } });
    assert.deepEqual({ ...look, ageing }, { ...appearanceOf(person) });
  }
});

test('the same person with another presentation keeps everything but clothes, hairstyle, shaving, frames, bag and nails', () => {
  const kept = ({ wardrobe, hair, accessories, nails, toenails, facialHair, shaving, ...look }) => ({ ...look, color: hair?.color, parting: hair?.mirror, glasses: accessories.some(part => glasses.test(id(part))), watch: accessories.find(part => /watch/.test(id(part))) });
  let changed = 0;
  for (const person of crowd) {
    const usual = appearanceOf(person), other = person.sex === 'female' ? 'masculine' : 'feminine';
    for (const presentation of [other, 'neutral']) {
      const look = appearanceOf({ ...person, presentation }), expected = kept(usual), found = kept(look);
      // A shaved head without a shadow has no hair to take a colour from.
      if (!usual.hair) delete expected.color, delete expected.parting, delete found.color, delete found.parting;
      assert.deepEqual(found, expected);
      assert.deepEqual(look.facialHair, presentation === 'feminine' ? undefined : usual.facialHair);
      if (presentation === 'feminine') assert.ok(look.hair && look.hair.id !== 'shaved');
      for (const part of look.wardrobe) assert.equal(part.cut, presentation === 'neutral' || shoes.test(part.id) ? undefined : presentation === 'feminine' ? 'fitted' : 'straight', part.id);
      changed += look.wardrobe.map(id).join() !== usual.wardrobe.map(id).join();
    }
  }
  assert.ok(changed > 300, 'clothes changed for ' + changed + ' of 400');
  assert.throws(() => appearanceOf({ ...crowd[0], presentation: 'plain' }), /feminine, masculine, neutral/);
});

test('clothes of the caller keep a cut of their own', () => {
  const pieces = ['oxford_shirt', { id: 'jeans', cut: 'straight' }, { id: 'my_coat' }, 'runner'];
  const { wardrobe } = appearanceOf({ sex: 'male', age: 30, presentation: 'feminine' }, { outfits: { female: [[1, pieces]], male: [[1, ['jeans']]] } });
  assert.deepEqual(wardrobe, [{ id: 'oxford_shirt', cut: 'fitted' }, ...pieces.slice(1)]);
});

test('women and men who share a presentation are not dressed alike', () => {
  for (let seed = 0; seed < 20; seed++) for (const presentation of ['feminine', 'neutral', 'masculine']) {
    const group = samplePeople({ count: 8, seed, women: .5, presentation }).map(person => appearanceOf(person, { seed }).wardrobe.map(id).join());
    assert.ok(new Set(group).size >= 7, `${presentation}, seed ${seed}: ${new Set(group).size} outfits for 8`);
  }
});

test('testosterone brings a beard, body hair and hair loss to a female body, estrogen none of them to a male one', () => {
  const women = samplePeople({ count: 900, seed: 8, sex: 'female', age: [40, 60], aids: false }), share = (person, has) => women.filter(one => has(appearanceOf({ ...one, ...person }))).length / women.length;
  const bearded = look => look.facialHair && look.facialHair.id !== 'wisps', shaven = look => !look.hair || look.hair.id === 'shaved';
  const beards = share({ hormone: 'testosterone' }, bearded), men = share({ sex: 'male' }, bearded);
  assert.ok(Math.abs(beards - men) < .06, beards + ' with a beard, ' + men + ' of men');
  assert.ok(share({ hormone: 'testosterone' }, shaven) > .05);
  assert.equal(share({ hormone: 'testosterone', presentation: 'feminine' }, look => bearded(look) || shaven(look)), 0);
  assert.equal(share({ presentation: 'masculine' }, look => bearded(look) || shaven(look)), 0);
  assert.equal(share({ sex: 'male', hormone: 'estrogen' }, bearded), 0);
  assert.ok(share({ sex: 'male', hormone: 'estrogen' }, shaven) < share({ sex: 'male' }, shaven));
  const amount = person => women.reduce((sum, one) => sum + (appearanceOf({ ...one, ...person }).bodyHair.chest ?? 0), 0) / women.length;
  assert.equal(amount({ hormone: 'testosterone' }), amount({ sex: 'male' }));
  assert.equal(amount({ sex: 'male', hormone: 'estrogen' }), amount({}));
  // Who shaves goes by the presentation, and a neutral one lies between the two.
  const legs = person => share(person, look => look.shaving?.legs !== undefined), [feminine, neutral, masculine] = ['feminine', 'neutral', 'masculine'].map(presentation => legs({ presentation }));
  assert.ok(feminine > neutral + .2 && neutral > masculine + .2, [feminine, neutral, masculine].join());
  assert.equal(share({ hormone: 'testosterone', presentation: 'feminine' }, look => look.shaving?.face !== undefined), 1);
  const rest = ({ hair, facialHair, bodyHair, shaving, brows, ageing: { hormone, ...ageing }, ...look }) => ({ ...look, ageing, brow: brows.color });
  for (const person of crowd) assert.deepEqual(rest(appearanceOf({ ...person, hormone: person.sex === 'female' ? 'testosterone' : 'estrogen' })), rest(appearanceOf(person)));
  assert.throws(() => appearanceOf({ ...crowd[0], hormone: 'none' }), /estrogen or testosterone/);
});

test('a group takes its presentations in the given shares and stays the same people', () => {
  const options = { count: 600, seed: 4, children: .2 }, plain = samplePeople(options), mixed = samplePeople({ ...options, presentation: { feminine: 5, neutral: 2, masculine: 3 } });
  assert.deepEqual(mixed.map(({ presentation, ...person }) => person), plain);
  const adults = mixed.filter(person => person.age >= 18), share = name => adults.filter(person => person.presentation === name).length / adults.length;
  assert.ok(mixed.length > adults.length && mixed.every(person => person.age < 18 === !person.presentation), 'a child with a presentation');
  for (const [name, expected] of [['feminine', .5], ['neutral', .2], ['masculine', .3]]) assert.ok(Math.abs(share(name) - expected) < .06, name + ' ' + share(name));
  assert.ok(samplePeople({ count: 9, presentation: 'neutral' }).every(person => person.presentation === 'neutral'));
  assert.equal(samplePeople({ count: 3, presentation: 'neutral', accept: person => person.presentation === 'neutral' }).length, 3);
  for (const presentation of ['plain', { femme: 1 }, null]) assert.throws(() => samplePeople({ presentation }), { name: 'RangeError', message: /feminine, masculine, neutral/ });
  for (const presentation of [{ neutral: -1 }, { neutral: 0 }, {}]) assert.throws(() => samplePeople({ presentation }), /shares of feminine/);
});

const options = { skip: !folder && 'Set HUMAN_BASES to a folder with the adult bases' };

test('people with another presentation can wear all they are given', options, async () => {
  const base = { female: await loadHuman(join(folder, 'female_base.glb')), male: await loadHuman(join(folder, 'male_base.glb')) };
  for (const person of samplePeople({ count: 2, seed: 3, women: .5 })) for (const presentation of ['neutral', person.sex === 'female' ? 'masculine' : 'feminine']) {
    const { recipe } = fitPerson(base[person.sex], person, { recipe: appearanceOf({ ...person, presentation }) });
    assembleHuman(base[person.sex], recipe).dispose();
  }
});

test('a beard turns white before the head, and the brows after it', options, async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  // Share of the hairs that are light, on somebody whose hair was black. The
  // hairs of a beard are in its texture.
  const fibres = (pixels, tint) => {
    let all = 0, light = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] > 250) all++, light += tint * (pixels[i] / 255) ** 2.2 > .15;
    return light / all;
  };
  const white = ({ material, geometry: { attributes: { color } } }) => material.map ? fibres(material.map.image.data, material.color.r) : Array.from({ length: color.count }, (_, i) => material.color.r * color.getX(i) > .15).filter(Boolean).length / color.count;
  for (const age of [25, 58, 70]) {
    const human = assembleHuman(base, { level: 'preview', age, hair: { id: 'short', color: '#222222' }, facialHair: 'trim', brows: { color: '#222222' } }), { grey } = human.years;
    const [beard, brows] = [/facial_hair/, /brow_fibres/].map(name => white(human.lod[0].find(mesh => name.test(mesh.name))));
    if (age === 25) assert.equal(beard + brows + grey, 0);
    else assert.ok(beard > grey + .1 && brows < grey - .02 && brows > .02, `at ${age}: beard ${beard}, head ${grey}, brows ${brows}`);
    human.dispose();
  }
});

test('brows take their colour and fullness from the recipe', options, async () => {
  const base = await loadHuman(join(folder, 'male_base.glb')), hairs = [];
  for (const density of [.5, 1, 1.5]) {
    const human = assembleHuman(base, { level: 'preview', hair: { id: 'short', color: '#222222' }, brows: { color: '#a07040', density } });
    const [fibres, card] = [/brow_fibres/, /^LOD0_brows$/].map(name => human.lod[0].find(mesh => name.test(mesh.name)));
    const shader = { uniforms: {}, fragmentShader: '' };
    card.material.onBeforeCompile(shader);
    for (const color of [fibres.material.color, shader.uniforms.browTint.value]) assert.equal(color.getHexString(), 'a07040');
    hairs.push(fibres.geometry.index.count);
    human.dispose();
  }
  assert.ok(Math.abs(hairs[0] / hairs[1] - .5) < .01 && Math.abs(hairs[2] / hairs[1] - 1.5) < .01, 'hairs ' + hairs);
  for (const brows of [{ density: 9 }, { color: 'brown' }, { shape: 1 }]) assert.throws(() => assembleHuman(base, { brows }), /brows/);
});
