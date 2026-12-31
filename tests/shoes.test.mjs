import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { footwearResponse } from '../src/footwear/response-hooks.mjs';
import { drapes } from '../src/shared/cloth.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { enableFootwearResponse } from 'parametric-human/wardrobe/footwear';

enableFootwearResponse();

// A turn of the toes about the axis across the world, seen from the foot.
function bendBack(ball, degrees) {
  const foot = ball.parent.getWorldQuaternion(new Quaternion());
  return foot.clone().invert().multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -degrees * Math.PI / 180)).multiply(foot);
}

// The same shoe of leather and foam that don't give: it only bends.
function firm(work) {
  const { give } = footwearResponse;
  footwearResponse.give = (figure, mesh, parts, spec) => give(figure, mesh, parts, { ...spec, leather: { ...spec.leather, depth: 0, ridge: 0 }, foam: 0 });
  try { return work(); } finally { footwearResponse.give = give; }
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' keeps the two shoes independent and the ankle openings clear during flexion', async () => {
    const figure = assembleHuman(await loadHuman(join(folder, file)), { wardrobe: ['shoes'] });
    const pair = figure.lod[0].find(mesh => mesh.material.name === 'Garment_feet');
    const before = Array.from({ length: pair.geometry.attributes.position.count }, (_, i) =>
      pair.getVertexPosition(i, new Vector3()).applyMatrix4(pair.matrixWorld));
    const point = new Vector3();
    // A row index spilling into the other shoe can leave the whole
    // pair looking correct in a neutral stance or a symmetric bend.
    for (const [ankle, flex] of [['ankle_l', 25], ['ankle_r', -20]]) {
      figure.setPose({ joints: { [ankle]: { flex } } });
      const movingLeft = ankle === 'ankle_l';
      let furthest = 0;
      before.forEach((start, i) => {
        pair.getVertexPosition(i, point).applyMatrix4(pair.matrixWorld);
        const travel = point.distanceTo(start);
        if ((start.x > 0) === movingLeft) furthest = Math.max(furthest, travel);
        else assert.ok(travel < 1e-6, 'the other shoe moved');
      });
      assert.ok(furthest > .03, 'the toe stayed behind');
      for (const level of [0, 1]) {
        figure.setLOD(level);
        const skin = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
        const hit = firstCrossing([skin], [pair]);
        if (hit) assert.fail(ankle + ' LOD' + level + ' touches the collar at ' + hit.point.toArray());
      }
    }
    figure.dispose();
  });
  // The lower edge of the lining moved with a ring of the shaft 9 mm above it, and came out through the leather.
  test(file + ' keeps the lining of a boot inside its shaft when the heel comes up', async () => {
    const figure = assembleHuman(await loadHuman(join(folder, file)), { wardrobe: ['bermuda_shorts', 'chelsea_boot'] });
    const boot = figure.lod[0].find(mesh => mesh.material.name === 'Garment_feet'), { index, attributes: { position } } = boot.geometry;
    // Leather and lining are one piece, the largest one. Ribs, seams and the tab lie in the leather by design.
    const root = Uint32Array.from({ length: position.count }, (_, i) => i), of = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
    for (let k = 0; k < index.count; k += 3) for (const j of [1, 2]) root[of(index.getX(k + j))] = of(index.getX(k));
    const size = new Map();
    for (let i = 0; i < position.count; i++) size.set(of(i), (size.get(of(i)) ?? 0) + 1);
    const most = Math.max(...size.values()), top = Math.max(...Array.from({ length: position.count }, (_, i) => position.getY(i)));
    const shaft = (_, ids) => ids.every(i => size.get(of(i)) === most && position.getY(i) > top - .08), touch = () => firstCrossing([boot], [boot], { includeA: shaft, includeB: shaft });
    assert.equal(touch(), null, 'the lining touches the leather at rest');
    figure.setPose({ joints: { ankle_l: { flex: 45 }, ankle_r: { flex: 20 } } });
    figure.root.updateMatrixWorld(true);
    assert.equal(touch()?.point, undefined, 'the lining comes through the shaft');
    figure.dispose();
  });

  test(file + ' leather breaks over the ball as the heel comes up, foam swells above the floor, and both spring back', async () => {
    const base = await loadHuman(join(folder, file)), stand = { surfaceY: 0 };
    const rise = { surfaceY: 0, joints: { hip_l: { raise: 20 }, knee_l: { flex: 45 }, ankle_l: { flex: 10 } } };
    for (const [id, foam] of [['derby', 0], ['runner', .002], ['shoes', .001]]) {
      const bent = figure => {
        const mesh = figure.lod[0].find(m => m.material.name === 'Garment_feet'), { position } = mesh.geometry.attributes;
        figure.setPose(stand);
        const cut = position.array.slice(), ball = figure.bones.ball_l, at = ball.getWorldPosition(new Vector3());
        figure.setPose(rise);
        ball.quaternion.premultiply(bendBack(ball, 32));
        figure.root.updateMatrixWorld(true);
        drapes.get(figure.skeleton).lay();
        return { position, cut, at };
      };
      const figure = assembleHuman(base, { wardrobe: [id] }), { position, cut, at } = bent(figure);
      const other = firm(() => assembleHuman(base, { wardrobe: [id] })), only = bent(other).position.array;
      const low = position.array.map((v, k) => v - only[k]);
      other.dispose();
      let vamp = 0, sole = 0, right = 0;
      for (let i = 0; i < position.count; i++) {
        const move = Math.hypot(low[3 * i], low[3 * i + 1], low[3 * i + 2]);
        if (cut[3 * i] < 0) right = Math.max(right, move);
        else if (cut[3 * i + 1] > .045 && Math.abs(cut[3 * i + 2] - at.z) < .06) vamp = Math.max(vamp, move);
        else if (cut[3 * i + 1] < .008) sole = Math.max(sole, -low[3 * i + 1]);
      }
      assert.ok(vamp > .001 && vamp < .008, id + ' vamp creases by ' + vamp + ' m');
      assert.ok(foam ? sole > foam && sole < .006 : sole < .001, id + ' sole swells by ' + sole + ' m');
      figure.setPose(stand);
      assert.deepEqual(position.array, cut, id + ' keeps the marks of the last pose');
      figure.dispose();
    }
  });
}
