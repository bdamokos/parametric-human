// The safety vest beside raised arms.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { placed } from './support/showing.mjs';

const bases = process.env.HUMAN_BASES, skip = !bases && 'set HUMAN_BASES to a folder of generated bases';

test('behind raised arms a vest has no cloth inside out, and its shoulders stay below the chin', { skip }, async () => {
  registerWorkwear(library);
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), way = new Vector3();
  for (const sex of ['male', 'female']) {
    const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), { wardrobe: ['oxford_shirt', 'chinos', 'derby'], accessories: ['hi_vis_vest'] });
    const shell = human.lod[0].find(mesh => /hi_vis_vest_shell/.test(mesh.material.name)), index = shell.geometry.index.array;
    for (const turn of [{ raise: 90 }, { raise: 165 }, { abduct: 165 }]) {
      human.setPose({ joints: { shoulder_l: turn, shoulder_r: turn } });
      human.root.updateMatrixWorld(true);
      const p = placed(shell), n = new Float32Array(p.length), faces = [];
      for (let k = 0; k < index.length; k += 3) {
        const at = [index[k], index[k + 1], index[k + 2]];
        a.fromArray(p, 3 * at[0]); b.fromArray(p, 3 * at[1]).sub(a); c.fromArray(p, 3 * at[2]).sub(a);
        const face = b.clone().cross(c);
        faces.push([at, face]);
        for (const i of at) way.fromArray(n, 3 * i).add(face).toArray(n, 3 * i);
      }
      // The way out of the cloth round every face. One that faces the other way lies in a fold.
      for (let pass = 0; pass < 6; pass++) {
        const was = n.slice();
        for (const [at] of faces) for (const i of at) for (const j of at) if (i !== j) for (let e = 0; e < 3; e++) n[3 * i + e] += was[3 * j + e];
      }
      const back = faces.filter(([at, face]) => way.fromArray(n, 3 * at[0]).dot(face) < 0).reduce((sum, [, face]) => sum + face.length() / 2, 0);
      assert.ok(back < 5e-5, `${sex}, ${JSON.stringify(turn)}: ${(1e4 * back).toFixed(1)} cm2 inside out`);
      const top = Math.max(...Array.from(p).filter((_, i) => i % 3 === 1)), neck = human.bones.neck_01.getWorldPosition(way).y;
      assert.ok(top < neck + .095, `${sex}, ${JSON.stringify(turn)}: the shoulders are ${(1000 * (top - neck)).toFixed(0)} mm above the neck`);
    }
  }
});
