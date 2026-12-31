import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { Tube, vec } from '../src/workwear/form.mjs';
import { release } from './support/release.mjs';

registerWorkwear(library);

// The rows of a coat are laid by `ray` and the shirt beneath is found by `locate`. If the
// two disagree in the leaning dome, the coat is cut in one place and lies in another.
test('a place in a leaning dome is found again', () => {
  for (const towards of [vec(0, .24, 0), vec(0, .23, .12), vec(.05, .24, -.04)]) {
    const tube = new Tube({ origin: vec(), up: vec(0, 1, 0), front: vec(0, 0, 1), towards, bends: [{ length: .5 }] }), foot = vec(), way = vec(), out = [0, 0, 0];
    for (let u = 0; u < 180; u += 7) for (let v = 2; v < tube.rows; v += 3) {
      tube.ray(u, v, foot, way);
      const p = foot.addScaledVector(way, .2);
      tube.locate(p.x, p.y, p.z, false, out);
      const turn = Math.abs((out[0] - u + 270) % 180 - 90);
      assert.ok(Math.abs(out[1] - v) < .1 && turn < .3 && Math.abs(out[2] - .2) < 1e-9, `column ${u}, row ${v} comes back as ${out}`);
    }
  }
});

const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value }), arms = { ...both('shoulder', { abduct: 14 }), ...both('elbow', { flex: 10 }) };
const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) if (/^(fe)?male_base\.glb$/.test(file)) {
  // The neck of somebody who leans forward left the middle of the dome over the
  // shoulders. The back of the coat was then cut out below the collar, down to the shirt.
  test(file + ' a lab coat covers the back up to its collar when the wearer leans', async () => {
    const figure = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['oxford_shirt', 'lab_coat', 'trousers'] });
    release(figure);
    figure.setLOD(0);
    for (const spine of [{}, { lean: 20 }, { lean: 35 }, { lean: -12 }, { side: 15 }]) {
      figure.setPose({ joints: { ...arms, spine } });
      figure.root.updateMatrixWorld(true);
      const at = name => figure.bones[name].getWorldPosition(new Vector3()), neck = at('neck_01'), low = at('spine_02'), up = neck.clone().sub(low).normalize();
      const left = at('upperarm_l').sub(at('upperarm_r')).normalize(), back = up.clone().cross(left).normalize(), ray = new Raycaster();
      for (const x of [-.09, -.05, -.02, 0, .02, .05, .09]) for (const y of [-.03, -.05, -.08, -.12]) {
        ray.set(neck.clone().addScaledVector(up, y).addScaledVector(left, x).addScaledVector(back, .4), back.clone().negate());
        const [hit] = ray.intersectObjects(figure.lod[0].filter(mesh => /Garment_top|lab_coat_cloth/.test(mesh.material.name)), false);
        assert.match(hit?.object.material.name ?? 'nothing', /lab_coat/, `${JSON.stringify(spine)}: ${1000 * x} mm to the left and ${-1000 * y} mm below the neck`);
      }
    }
  });
}
