// Folds of the lids.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eyeShape } from '../src/optics/anatomy.mjs';
import { rimLines } from '../src/optics/lidline.mjs';
import { frontView } from './support/front.mjs';
import { clearance, eyes, lidRegion, lidShape } from './support/lids.mjs';

const { eyeAim } = contract.pose;

const folder = process.env.HUMAN_BASES;
for (const file of folder ? ['female_base.glb', 'male_base.glb'] : []) {
  const base = await loadHuman(join(folder, file)), body = human => human.lod[0].find(mesh => /_body$/.test(mesh.name));
  const { meta } = assembleHuman(base, { level: 'live' }), [[line]] = rimLines([base.scene.getObjectByName('LOD0_body')], ['l', 'r'].map(side => new Vector3(...meta.eyes[side])), eyeShape(meta.eyes).radius);
  const shapeOf = face => {
    const human = assembleHuman(base, { level: 'live', face });
    human.setPose({});
    const lid = lidShape(human, line), inner = lid.upper[0];
    // How far the skin above the margin stands in front of a straight line up to the brow.
    const full = (a, up) => {
      const at = t => lid.depth(a, lid.over(a) + t);
      return at(up) - at(.5) - (at(12) - at(.5)) * (up - .5) / 11.5;
    };
    // What a fold covers of the way from the inner corner.
    let seen = inner.x + .2;
    while (seen < 0 && lid.depth(seen, (lid.over(seen) + lid.under(seen)) / 2) > (lid.upper.find(p => p.x >= seen).z + lid.lower.find(p => p.x >= seen).z) / 2 + .4) seen += .1;
    const out = { covered: seen - inner.x - .2, crease: full(0, 2), hollow: full(0, 4), temple: full(9, 2) };
    human.dispose();
    return out;
  };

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
    for (const face of [{ lid_hood: .9 }, { lid_crease: -1 }, { lid_crease: -.5 }, { inner_fold: .4 }, { lid_crease: -1, inner_fold: 1 }, { lid_hood: 1, eye_tilt: 1, eye_depth: 1 }]) for (const recipe of face.inner_fold === 1 ? [{}, { morphs: { face_narrow: 1 } }, { age: 78 }] : [{}]) {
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
