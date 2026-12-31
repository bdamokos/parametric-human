// Closed shoes as they come, without the creases and foam of enableFootwearResponse().
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';

const folder = process.env.HUMAN_BASES, skip = folder ? false : 'set HUMAN_BASES to the adult bases', DEG = Math.PI / 180;
registerWorkwear(library);

// Fault: a shoe folded at the joint of the toes like a hinge. On somebody who knelt the sole had a corner, the vamp a
// notch, and the shoe stood on its tip.
test('a shoe bends over the ball of a kneeling foot, and its heel and toe cap keep their shape', { skip }, async t => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  for (const id of ['oxford_shoes', 'chelsea_boot', 'shoes', 'work_boot']) {
    const figure = assembleHuman(base, { family: 'female', wardrobe: [id], pose: { surfaceY: 0 } }), mesh = figure.lod[0].find(({ material }) => material.name === 'Garment_feet'), { position } = mesh.geometry.attributes;
    t.after(() => figure.dispose());
    const p = new Vector3(), { foot_l: foot, ball_l: ball } = figure.bones;
    const seen = bone => {
      figure.root.updateMatrixWorld(true);
      const inverse = bone.matrixWorld.clone().invert();
      return i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
    };
    figure.root.updateMatrixWorld(true);
    const joint = ball.getWorldPosition(new Vector3()), stand = foot.matrixWorld.clone(), heel = [], cap = [], under = [];
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (p.x <= 0) continue;
      const ahead = p.z - joint.z;
      if (ahead < -.055 && p.y < .035) heel.push(i);
      if (ahead > .065) cap.push(i);
      // The outsole, one centimetre after another.
      const row = Math.round(ahead / .01) + 7;
      if (p.y < .03 && row >= 0 && row < 13 && !(under[row]?.y <= p.y)) under[row] = { i, y: p.y };
    }
    const line = under.filter(Boolean), shape = () => [[foot, heel], [ball, cap]].map(([bone, ids]) => ids.map(seen(bone)));
    // Which way each centimetre of the sole points as if the foot stood flat.
    const ways = () => {
      const at = seen(foot), points = line.map(({ i }) => at(i).applyMatrix4(stand));
      return points.slice(1).map((q, i) => Math.atan2(q.y - points[i].y, q.z - points[i].z) / DEG);
    };
    const cut = shape(), straight = ways(), posture = createFloorPosture(figure, { posture: 'one_knee', side: 'right' });
    posture.pose();
    for (const [part, k] of [['heel', 0], ['toe cap', 1]]) {
      const now = shape()[k], most = Math.max(...now.map((q, i) => q.distanceTo(cut[k][i])));
      assert.ok(now.length > 50, `${id}: found the ${part}`);
      assert.ok(most < 2e-4, `${id}: the ${part} is ${(1e3 * most).toFixed(2)} mm out of shape`);
    }
    const bent = ways().map((way, i) => way - straight[i]), corner = Math.max(...bent.slice(1).map((way, i) => way - bent[i]));
    assert.ok(bent.at(-1) - bent[0] > 40, `${id}: the sole bends by ${(bent.at(-1) - bent[0]).toFixed(0)} degrees`);
    assert.ok(corner < 25, `${id}: a corner of ${corner.toFixed(0)} degrees in the sole`);
    // Toes bend back by 58 degrees at most, and this foot stands steeper.
    const [back, front] = [line.at(-5), line.at(-1)].map(({ i }) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)), tilt = Math.atan2(back.y - front.y, Math.hypot(back.x - front.x, back.z - front.z)) / DEG;
    assert.ok(tilt < 25, `${id}: the front of the sole is ${tilt.toFixed(0)} degrees off the floor`);
    posture.dispose();
  }
});

// Fault: straight steps from row to row of the last gave the toe a bevelled edge all the way round, like a cut stone.
test('the toe of a leather shoe is round', { skip }, async t => {
  for (const family of ['female', 'male']) {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { family, wardrobe: ['oxford_shoes'] }), { geometry: { index, attributes: { position } } } = figure.lod[0].find(({ material }) => material.name === 'Garment_feet');
    t.after(() => figure.dispose());
    const edges = new Map(), welt = .03;
    let most = 0, tip = -Infinity;
    for (let i = 0; i < position.count; i++) if (position.getX(i) > 0) tip = Math.max(tip, position.getZ(i));
    for (let k = 0; k < index.count; k += 3) {
      const ids = [0, 1, 2].map(j => index.getX(k + j)), [a, b, c] = ids.map(i => new Vector3().fromBufferAttribute(position, i));
      if (![a, b, c].every(p => p.x > 0 && p.y > welt && p.z > tip - .045)) continue;
      const way = b.sub(a).cross(c.sub(a)).normalize();
      if (!way.lengthSq()) continue;
      ids.forEach((i, j) => {
        const l = ids[(j + 1) % 3], key = Math.min(i, l) + '-' + Math.max(i, l), other = edges.get(key);
        if (other) most = Math.max(most, way.angleTo(other) / DEG);
        else edges.set(key, way);
      });
    }
    assert.ok(edges.size > 200, `${family}: found the toe`);
    assert.ok(most < 15, `${family}: an edge of ${most.toFixed(0)} degrees on the toe`);
  }
});
