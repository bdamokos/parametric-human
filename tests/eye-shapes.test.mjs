// Folds of the lids, shapes of the eyes by name, and how they vary among sampled people.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from 'parametric-human/population/bodies';
import { samplePeople } from 'parametric-human/population';
import { applyFace, readFace } from '../src/face-shape.mjs';
import { childForm } from '../src/minors/form.mjs';
import { eyeShape } from '../src/optics/anatomy.mjs';
import { rimLines } from '../src/optics/lidline.mjs';
import { lookOf } from '../src/population/looks.mjs';
import { frontView } from './support/front.mjs';
import { clearance, eyes, lidRegion, lidShape } from './support/lids.mjs';

const { eyes: shapes, traits } = contract.face, { eyeAim } = contract.pose;

// A name that is dropped in silence leaves a page with the eyes of the base.
test('named shapes add up to traits, and a trait beside them wins', () => {
  for (const [name, set] of Object.entries(shapes)) {
    assert.deepEqual(readFace({ eyes: name }), set);
    for (const [trait, value] of Object.entries(set)) assert.ok(traits.includes(trait) && Math.abs(value) <= 1, name + ' sets ' + trait);
  }
  assert.equal(readFace({ eyes: { single_lid: .5 } }).lid_crease, .5 * shapes.single_lid.lid_crease);
  assert.equal(readFace({ eyes: { upturned: 1, almond: 1 } }).eye_tilt, 1);
  assert.deepEqual(readFace({ eyes: 'hooded', lid_hood: .2, lips: .5 }), { ...shapes.hooded, lid_hood: .2, lips: .5 });
  assert.equal(readFace({ eyes: { round: 0 } }), null);
  assert.throws(() => readFace({ eyes: 'squinting' }), /Unknown shape of the eyes squinting/);
  assert.throws(() => readFace({ eyes: { round: 1.2 } }), /round from 0 to 1/);
  assert.throws(() => readFace({ eyes: ['round'] }), /name or an object/);
});

// The lids of children have no folds of their own, so a name would draw an adult's shape badly.
test('children refuse named shapes', () => {
  assert.throws(() => applyFace({ form: childForm }, {}, {}, { eyes: 'single_lid' }).next(), /adult figures/);
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? ['female_base.glb', 'male_base.glb'] : []) {
  const base = await loadHuman(join(folder, file)), body = human => human.lod[0].find(mesh => /_body$/.test(mesh.name));
  const { meta } = assembleHuman(base, { level: 'live' }), [[line]] = rimLines([base.scene.getObjectByName('LOD0_body')], ['l', 'r'].map(side => new Vector3(...meta.eyes[side])), eyeShape(meta.eyes).radius);
  const shapeOf = face => {
    const human = assembleHuman(base, { level: 'live', face });
    human.setPose({});
    const lid = lidShape(human, line), inner = lid.upper[0], outer = lid.upper.at(-1);
    // How far the skin above the margin stands in front of a straight line up to the brow.
    const full = (a, up) => {
      const at = t => lid.depth(a, lid.over(a) + t);
      return at(up) - at(.5) - (at(12) - at(.5)) * (up - .5) / 11.5;
    };
    // What a fold covers of the way from the inner corner.
    let seen = inner.x + .2;
    while (seen < 0 && lid.depth(seen, (lid.over(seen) + lid.under(seen)) / 2) > (lid.upper.find(p => p.x >= seen).z + lid.lower.find(p => p.x >= seen).z) / 2 + .4) seen += .1;
    const out = { open: Math.max(...[-4, -2, 0, 2, 4].map(a => lid.over(a) - lid.under(a))), wide: outer.distanceTo(inner), tilt: Math.atan2(outer.y - inner.y, outer.x - inner.x) * 180 / Math.PI, covered: seen - inner.x - .2, crease: full(0, 2), hollow: full(0, 4), temple: full(9, 2) };
    human.dispose();
    return out;
  };

  // Each of these shapes once differed from the next only on paper.
  test(file + ' shows what each shape of the eyes says', () => {
    const plain = shapeOf(undefined), found = Object.fromEntries(Object.keys(shapes).map(name => [name, shapeOf({ eyes: name })])), { almond, round, upturned, downturned, deep_set: deep, prominent } = found, all = JSON.stringify({ plain, ...found });
    assert.ok(round.open > plain.open + 1 && round.open / round.wide > 1.2 * plain.open / plain.wide, 'round eyes are not rounder ' + all);
    assert.ok(almond.wide > plain.wide + 1 && almond.open / almond.wide < .95 * plain.open / plain.wide, 'almond eyes are not longer ' + all);
    assert.ok(upturned.tilt > plain.tilt + 4 && downturned.tilt < plain.tilt - 4, 'corners do not turn ' + all);
    assert.ok(deep.hollow < plain.hollow - .8 && prominent.hollow > plain.hollow + .5, 'depth of the eyes ' + all);
    // Adults of several peoples were measured between 7.5 and 13 mm open and 25 to 35 mm wide, with corners from -4 to 13 degrees.
    for (const [name, { open, wide, tilt }] of Object.entries({ plain, ...found })) assert.ok(open > 7.5 && open < 13 && wide > 25 && wide < 35 && tilt > -4.5 && tilt < 13, name + ' leaves what was measured ' + all);
  });

  // Without a crease a slit ran along the lid, and a low one looked like a high one.
  test(file + ' folds each lid where its traits say', () => {
    const [plain, single, low, hooded] = [undefined, { lid_crease: -1 }, { lid_crease: -.5 }, { lid_hood: .9 }].map(shapeOf), all = JSON.stringify({ plain, single, low, hooded });
    for (const lid of [single, low, hooded]) assert.ok(lid.hollow > plain.hollow + 1, 'the lid stays hollow under the brow ' + all);
    // A low crease is a ledge close to the lashes. Without a crease there is none, and a hood hangs over it at the temple.
    assert.ok(low.crease > .5 && Math.abs(single.crease) < .4 && hooded.temple > .4 && hooded.temple > plain.temple + .8, 'folds in the wrong place ' + all);
  });

  // The fold was a dent beside the corner that covered nothing.
  test(file + ' covers the inner corner by degrees', () => {
    const covered = [0, .3, .6, 1].map(inner_fold => shapeOf({ inner_fold, lips: .01 }).covered);
    assert.ok(covered[0] < .3 && covered[3] > 3 && covered[3] < 5.5, covered.join());
    covered.slice(1).forEach((mm, i) => assert.ok(mm > covered[i] + .5, 'no more than before ' + covered));
  });

  // The fold stood open in front of a shut eye, with a dark pocket behind it.
  test(file + ' shuts the inner corner cleanly behind a fold', () => {
    for (const lid of [{ lips: .01 }, { eyes: 'single_lid' }]) {
      const [plain, folded] = [lid, { ...lid, inner_fold: .7 }].map(face => {
        const human = assembleHuman(base, { level: 'live', face });
        human.setPose({ morphs: { blink: 1 } });
        const shape = lidShape(human, line);
        human.dispose();
        return shape;
      }), corner = plain.upper[0];
      let apart = 0;
      for (let a = -2; a < 7; a += .5) for (let b = -3; b < 5; b += .5) apart += Math.abs(folded.depth(corner.x + a, corner.y + b) - plain.depth(corner.x + a, corner.y + b)) < .5 ? 0 : .25;
      assert.ok(apart < 4, apart + ' mm2 stand apart from a shut eye without a fold, ' + JSON.stringify(lid));
    }
  });

  // Skin that folds can turn over, open a slit to its lining or sink into the ball that turns behind it.
  test(file + ' keeps folded lids whole over a turning eye', () => {
    for (const face of [...['hooded', 'single_lid', 'low_crease', 'round', 'prominent', 'deep_set'].map(eyes => ({ eyes })), { inner_fold: .4 }, { eyes: 'single_lid', inner_fold: 1 }, { eyes: { hooded: 1, upturned: 1 }, eye_depth: 1 }]) for (const recipe of face.inner_fold === 1 ? [{}, { morphs: { face_narrow: 1 } }, { age: 78 }] : [{}]) {
      const human = assembleHuman(base, { level: 'live', face, ...recipe }), shape = eyeShape(human.meta.eyes);
      human.setPose({});
      const region = lidRegion(body(human), eyes(human, shape));
      for (const blink of [0, .5, 1]) for (const gaze of blink === 1 ? [{}] : [{}, { yaw: eyeAim.yaw }, { yaw: -eyeAim.yaw }, { pitch: eyeAim.down }, { pitch: -eyeAim.up }]) {
        human.setPose({ eyes: { yaw: 0, pitch: 0, ...gaze }, morphs: { blink } });
        const label = JSON.stringify({ ...recipe, face, blink, gaze }), { eyeball, backs } = frontView(human, 0, 'l');
        assert.ok(clearance(body(human), eyes(human, shape), region) > 0, 'skin inside the eye at ' + label);
        assert.ok(backs <= 3, backs.toFixed(1) + ' mm2 of the back of a lid at ' + label);
        if (blink === 1) assert.ok(eyeball <= .5, eyeball.toFixed(1) + ' mm2 of eyeball at ' + label);
      }
      human.dispose();
    }
  });

  // Their tips stood out of the skin of the fold as loose dashes. On a lid that shuts, a gap
  // in the row left a dark hole beside the inner corner, where the fold had drawn back.
  test(file + ' has no lashes behind a fold, and all of them on a shut lid', () => {
    const count = (face, blink) => {
      const human = assembleHuman(base, { level: 'live', face });
      human.setPose({ morphs: { blink } });
      const { index, attributes: { position } } = human.lod[0].find(mesh => mesh.material.name === 'Human_lash_fibres').geometry, a = new Vector3(), b = new Vector3();
      let drawn = 0;
      for (let i = 0; i < index.count; i += 3) if (a.fromBufferAttribute(position, index.getX(i)).distanceTo(b.fromBufferAttribute(position, index.getX(i + 2))) > 1e-6) drawn++;
      human.dispose();
      return drawn;
    };
    const [none, full, shut] = [[undefined, 0], [{ inner_fold: 1 }, 0], [{ inner_fold: 1 }, .6]].map(args => count(...args));
    assert.ok(full < .98 * none && full > .75 * none && shut > .99 * none, [none, full, shut].join());
  });
}

const facesOf = (code, sex) => samplePeople({ count: 1200, seed: 5, sex, age: [20, 60], look: lookOf(code) }).map(person => ({ look: person.look, ...appearanceOf(person).face }));
const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;

// Lids without a crease as Lu, Kadir and Ngeow counted them among Chinese adults, and hardly any elsewhere.
test('lids without a crease are as common as they were counted', () => {
  for (const [sex, expected] of [['female', .19], ['male', .41]]) {
    const single = code => mean(facesOf(code, sex).map(face => +(face.lid_crease < -.7)));
    assert.ok(Math.abs(single('KOR') - expected) < .05, sex + ' ' + single('KOR'));
    assert.ok(single('BEL') < .04 && single('NGA') < .05, sex + ' elsewhere');
  }
});

// One number for a region gave everybody there the same eye.
test('fold, crease, hood and tilt of the eyes do not come as a set', () => {
  const people = facesOf('KOR', 'female').filter(face => face.look.folded), names = ['inner_fold', 'lid_crease', 'lid_hood', 'eye_tilt', 'eye_opening', 'nose_root'];
  assert.ok(people.length > 500);
  const columns = names.map(name => {
    const values = people.map(face => face[name]), middle = mean(values), spread = Math.sqrt(mean(values.map(v => (v - middle) ** 2)));
    assert.ok(spread > .15, name + ' is the same for everybody: ' + spread);
    return values.map(v => (v - middle) / spread);
  });
  columns.forEach((a, i) => columns.slice(0, i).forEach((b, k) => {
    const r = mean(a.map((v, j) => v * b[j]));
    assert.ok(Math.abs(r) < .35, names[i] + ' goes with ' + names[k] + ': ' + r);
  }));
  // From a trace to a full one, and few at the ends.
  const folds = people.map(face => face.inner_fold), share = test => mean(folds.map(v => +test(v)));
  assert.ok(Math.min(...folds) >= .1 && share(v => v < .3) > .05 && share(v => v > .8) > .03 && share(v => v > .8) < .2, 'the folds');
});
