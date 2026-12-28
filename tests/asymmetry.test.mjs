import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from 'parametric-human/population/bodies';
import { samplePeople } from 'parametric-human/population';
import { pullSmile, unevenFace } from '../src/asymmetry.mjs';
import { eyeShape } from '../src/optics/anatomy.mjs';
import { rimLines } from '../src/optics/lidline.mjs';
import { sampleStance } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());

test('asymmetry refuses unknown parts and sizes, and zero changes nothing', () => {
  const make = asymmetry => () => assembleHuman(syntheticHuman(), { asymmetry }).dispose();
  assert.throws(make({ ears: 1 }), /Unknown asymmetry ears/);
  assert.throws(make({ shoulders: 1.5 }), /from -1 to 1/);
  assert.throws(make({ seed: 'a' }), /seed/);
  const human = assembleHuman(syntheticHuman(), { asymmetry: { seed: 4, face: 0, shoulders: 0 } });
  assert.deepEqual(human.meta.targets.identity.filter(name => /face$|proportions/.test(name)), syntheticHuman().meta?.targets?.identity.filter(name => /face$/.test(name)) ?? []);
  human.dispose();
});

test('people prefer the leg they are said to prefer, and use both without a habit', () => {
  const mean = habit => {
    let sum = 0;
    for (let seed = 0; seed < 40; seed++) for (let t = 0; t < 120; t += 3) sum += sampleStance(t, { seed, habit }).load;
    return sum / 1600;
  };
  assert.ok(Math.abs(mean(0)) < .06, 'without a habit ' + mean(0));
  assert.ok(mean(.6) > .1 && mean(-.6) < -.1, [mean(.6), mean(-.6)].join());
  assert.throws(() => sampleStance(0, { habit: 2 }), /habit/);
});

test('everyone sampled is a little uneven, no two alike', () => {
  const all = samplePeople({ count: 200, seed: 6 }).map(person => ({ ...appearanceOf(person).asymmetry, sex: person.sex }));
  assert.ok(new Set(all.map(a => a.seed)).size > 198);
  assert.ok(all.every(a => a.face > .3 && a.face <= 2 && Math.abs(a.shoulders) <= .9));
  const share = all.filter(a => Math.abs(a.shoulders) * 25 > 20).length / all.length;
  assert.ok(share < .15, 'shoulders more than 2 cm apart: ' + share);
});

test('the lids at rest and the pull of a smile are spread over a crowd, to both sides alike', () => {
  const crowd = samplePeople({ count: 1500, seed: 2 }).filter(person => person.age >= 18).map(person => appearanceOf(person).asymmetry);
  const spread = values => {
    const mean = values.reduce((a, b) => a + b) / values.length;
    return [mean, Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length)];
  };
  const [lid, lids] = spread(crowd.map(a => 2 * unevenFace(a).lid));
  assert.ok(Math.abs(lid) < .06 && lids > .55 && lids < .75, `left lid ${lid} mm higher, SD ${lids}`);
  // Polite and felt smiles, as the share of a full one by which the left corner goes further.
  for (const smile of [{ expr_smile_social_l: .8, expr_smile_social_r: .8 }, { smile: .8 }]) {
    const [pull, pulls] = spread(crowd.map(a => {
      const frame = pullSmile({ expr_smile_social_l: 0, expr_smile_social_r: 0, ...smile }, a.smile);
      return frame.expr_smile_social_l - frame.expr_smile_social_r;
    }));
    assert.ok(Math.abs(pull) < .02 && pulls > .08 && pulls < .15, `${Object.keys(smile)[0]} pulls by ${pull}, SD ${pulls}`);
  }
});

// Ju et al. 2024: the upper lids of 301 adults differ by about .6 mm, and more with age.
test('one eye of most people opens a little wider, and more so in old age', () => {
  const people = samplePeople({ count: 1500, seed: 2 }).filter(person => person.age >= 18);
  const gap = (from, to) => {
    const all = people.filter(p => p.age >= from && p.age < to).map(p => Math.abs(2 * unevenFace(appearanceOf(p).asymmetry).lid));
    return all.reduce((sum, v) => sum + v, 0) / all.length;
  };
  assert.ok(gap(18, 120) > .45 && gap(18, 120) < .65, 'lids differ by ' + gap(18, 120));
  assert.ok(gap(60, 120) > 1.1 * gap(18, 40), [gap(18, 40), gap(60, 120)].join());
});

test('uneven lids open as far apart as drawn, and both close', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const base = await loadHuman(process.env.HUMAN_BASES + '/female_base.glb'), v = new Vector3();
  const openings = (asymmetry, morphs) => {
    const human = assembleHuman(base, { level: 'crowd', asymmetry }), { eyes } = human.meta, body = human.lod[0].find(mesh => /_body$/.test(mesh.name));
    human.setPose({ morphs });
    // From the middle of the upper rim to the middle of the lower one.
    const rims = rimLines(human.lod.map(level => level.find(mesh => /_body$/.test(mesh.name))), ['l', 'r'].map(side => new Vector3(...eyes[side])), eyeShape(eyes).radius)[0];
    const middle = row => row[row.length >> 1].reduce((y, [i, w]) => y + w * body.getVertexPosition(i, v).y, 0);
    const result = rims.map(({ upper, lower }) => 1000 * (middle(upper) - middle(lower)));
    human.dispose();
    return result;
  };
  const even = openings({ seed: 1, face: 0, smile: .1 }, {});
  assert.ok(Math.abs(even[0] - even[1]) < .02, 'without a difference ' + even);
  for (const seed of [1, 2, 3, 4]) {
    const wanted = 2 * unevenFace({ seed, face: 1.4 }).lid, [l, r] = openings({ seed, face: 1.4 }, {});
    assert.ok(Math.abs(l - r - wanted) < .25, seed + ': ' + (l - r) + ' instead of ' + wanted);
    const shut = openings({ seed, face: 1.4 }, { blink: 1 });
    assert.ok(Math.max(...shut) < .6, 'closed ' + shut);
  }
});

test('one shoulder hangs lower with its arm, the head tilts and hair parts on the other side', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const base = await loadHuman(process.env.HUMAN_BASES + '/male_base.glb');
  const even = assembleHuman(base, { hair: 'side_part' });
  const human = assembleHuman(base, { hair: { id: 'side_part', mirror: true }, asymmetry: { seed: 3, face: 1, shoulders: .8, head: -1, smile: 1 } });
  for (const h of [even, human]) {
    h.setPose({});
    h.root.updateMatrixWorld(true);
  }
  const drop = (h, joint) => at(h, joint + '_l').y - at(h, joint + '_r').y;
  for (const joint of ['upperarm', 'hand']) assert.ok(Math.abs(drop(human, joint) - drop(even, joint) - .02) < .002, joint + ' ' + drop(human, joint));
  for (const joint of ['foot', 'ball', 'thigh']) assert.ok(at(human, joint + '_l').distanceTo(at(even, joint + '_l')) < 1e-3, joint);
  // Read from the joint, as the eyes of this face aren't level either.
  const across = h => new Vector3(1, 0, 0).transformDirection(h.bones.head.matrixWorld), angle = across(human).angleTo(across(even)) * 180 / Math.PI;
  assert.ok(Math.abs(angle - 3) < .3 && across(human).y > across(even).y, 'head at ' + angle);

  // The mirrored cards face out of the head like the others.
  const outward = h => {
    const { position, normal } = h.lod[0].find(m => m.name === 'LOD0_hair_side_part').geometry.attributes, p = new Vector3(), n = new Vector3();
    let sum = 0, side = 0;
    for (let i = 0; i < position.count; i++) {
      sum += Math.sign(p.fromBufferAttribute(position, i).sub(new Vector3(0, .08, 0)).dot(n.fromBufferAttribute(normal, i)));
      side += p.x;
    }
    return [sum / position.count, side / position.count];
  };
  const [a, b] = [outward(even), outward(assembleHuman(base, { hair: { id: 'side_part', mirror: true } }))];
  assert.ok(Math.abs(a[0] - b[0]) < .003 && Math.abs(a[1] + b[1]) < 1e-5, JSON.stringify([a, b]));
  assert.ok(outward(human)[1] * a[1] < 0);

  // The smile pulls to the left and never on a closed or speaking mouth.
  const weight = name => human.lod[0][0].morphTargetInfluences[human.lod[0][0].morphTargetDictionary[name]];
  human.setPose({ morphs: { smile: 1 } });
  assert.ok(weight('expr_smile_social_l') > .2 && !weight('expr_smile_social_r'));
  // A polite smile starts on both sides, a smirk on one.
  human.setPose({ morphs: { expr_smile_social_l: .6, expr_smile_social_r: .6 } });
  assert.ok(weight('expr_smile_social_l') === .6 && weight('expr_smile_social_r') < .42, 'a polite smile is the same on both sides');
  human.setPose({ morphs: { expr_smile_social_r: .6 } });
  assert.equal(weight('expr_smile_social_r'), .6);
  human.setPose({ morphs: { jaw_open: .3 } });
  assert.equal(weight('expr_smile_social_l'), 0);
  [even, human].forEach(h => h.dispose());
});
