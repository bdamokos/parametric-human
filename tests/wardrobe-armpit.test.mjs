import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion } from 'parametric-human/solvers';
import { firstCrossing } from './support/clearance.mjs';
import { check } from './support/known.mjs';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES, bases = {};
const front = raise => ({ joints: { shoulder_r: { raise, abduct: 14 } } }), side = abduct => ({ joints: { shoulder_r: { abduct } } });
const file = family => join(folder ?? '', family + '_base.glb');
const options = { skip: !(folder && existsSync(file('female')) && existsSync(file('male'))) && 'needs the human bases' };

// A figure in one top at one level, the shell of that top, and its stitches
// as cut, with the shoulder in the same place. The women have a soft build
// unless told another or none, where the hips reach out under the hanging arms.
async function dress(who, level, ...wardrobe) {
  const [family, build = family === 'female' ? 'soft' : 'none'] = who.split(' ');
  const figure = assembleHuman(await (bases[family] ??= loadHuman(file(family))), { family, ...(build !== 'none' && { build }), level: 'live', wardrobe });
  release(figure);
  figure.setLOD(level);
  figure.setPose({});
  const meshes = figure.lod[level].filter(mesh => /^Garment_(top|outerwear)$/.test(mesh.material.name)), [shell] = meshes;
  const cut = shell.geometry.attributes.position.array.slice(), shoulder = new Vector3().setFromMatrixPosition(figure.bones.upperarm_r.matrixWorld);
  const place = mesh => {
    figure.root.updateMatrixWorld(true);
    return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()));
  };
  return { figure, meshes, shell, cut, shoulder, place };
}

test('the cloth of an armpit does not go through itself', options, async t => {
  // Only the side of the raised arm: the other one hangs as it was cut. Most
  // poses lie between the turns at which the cloth is solved.
  const cases = [['female soft', front(90), front(114), front(120), side(150), side(160)], ['female none', front(150)],
    ['male', front(90), front(120), front(147), front(153), side(150)], ['male soft', front(120), front(144)]];
  for (const [who, ...poses] of cases) {
    const { figure, shell, cut } = await dress(who, 0, 'breton', 'trousers'), raised = { includeA: (_, ids) => cut[3 * ids[0]] < 0 };
    for (const pose of poses) {
      figure.setPose(pose);
      const hit = firstCrossing([shell], [shell], raised);
      await check(t, !hit, who + ' folded through itself ' + JSON.stringify(pose.joints.shoulder_r) + ' at ' + hit?.point.toArray());
    }
  }
});

test('a raised arm lifts the side of a shirt, also while the clothes move', options, async () => {
  const { figure, shell, cut, shoulder, place } = await dress('female', 0, 'oxford_shirt', 'trousers');
  const motion = createGarmentMotion(figure), down = place(shell);
  const ids = down.keys().filter(i => cut[3 * i] < -.1 && cut[3 * i] > shoulder.x - .02 && Math.abs(cut[3 * i + 1] - shoulder.y + .25) < .02).toArray();
  assert.ok(ids.length > 20);
  figure.setPose(side(150));
  for (const moving of [false, true]) {
    if (moving) motion.settle();
    const now = place(shell), rise = ids.reduce((sum, i) => sum + now[i].y - down[i].y, 0) / ids.length;
    assert.ok(rise > .02 && rise < .09, 'the side rose ' + rise + (moving ? ' in motion' : ''));
  }
});

// Catches a lined coat whose armpit hangs by its own weight in a deep web while the arm goes up.
test('the armpit of a sewn coat rises with an arm raised to the side', options, async () => {
  for (const [family, coat, least] of [['male', 'blazer', .015], ['female', 'field_jacket', .025]]) {
    const { figure, shell, cut, shoulder, place } = await dress(family, 0, coat, 'trousers'), down = place(shell);
    const ids = down.keys().filter(i => Math.abs(cut[3 * i] - shoulder.x) < .03 && Math.abs(cut[3 * i + 1] - shoulder.y + .13) < .04).toArray();
    assert.ok(ids.length > 40);
    figure.setPose(side(90));
    const now = place(shell), rise = ids.reduce((sum, i) => sum + now[i].y - down[i].y, 0) / ids.length;
    assert.ok(rise > least, `the armpit of the ${coat} rose ${rise}`);
  }
});

test('nothing sewn to a shirt is left behind by a raised arm', options, async () => {
  const { figure, meshes, place } = await dress('female', 0, 'western_shirt', 'trousers');
  const sheets = meshes.filter(mesh => mesh.geometry.index), before = sheets.map(place);
  figure.setPose(side(150));
  sheets.forEach((mesh, m) => {
    const now = place(mesh), { array } = mesh.geometry.index;
    for (let k = 0; k < array.length; k++) {
      const a = array[k], b = array[k - k % 3 + (k + 1) % 3], grown = now[a].distanceTo(now[b]) - before[m][a].distanceTo(before[m][b]);
      assert.ok(grown < .04, 'mesh ' + m + ' torn by ' + grown + ' at ' + before[m][a].toArray());
    }
  });
});

test('the crease under the arm opens to a smooth cloth', options, async () => {
  const { figure, shell, cut, shoulder, place } = await dress('male', 0, 'blazer', 'trousers');
  figure.setPose(front(150));
  const now = place(shell), { array } = shell.geometry.index, beside = now.map(() => new Set()), middle = new Vector3();
  for (let k = 0; k < array.length; k++) beside[array[k]].add(array[k - k % 3 + (k + 1) % 3]).add(array[k - k % 3 + (k + 2) % 3]);
  // How far a stitch stands out from the middle of those round it.
  const ids = beside.keys().filter(i => Math.abs(cut[3 * i] - shoulder.x) < .03 && Math.abs(cut[3 * i + 1] - shoulder.y + .13) < .06 && beside[i].size > 4).toArray();
  assert.ok(ids.length > 40);
  for (const i of ids) {
    middle.set(0, 0, 0);
    for (const j of beside[i]) middle.addScaledVector(now[j], 1 / beside[i].size);
    assert.ok(middle.distanceTo(now[i]) < .013, 'a flap of ' + middle.distanceTo(now[i]) + ' at ' + cut.slice(3 * i, 3 * i + 3));
  }
});

test('the hem of a short sleeve stays round a raised arm', options, async () => {
  const { figure, shell, cut, shoulder, place } = await dress('male', 0, 'athletic_jersey', 'trousers');
  const arm = figure.bones.upperarm_r, held = () => {
    const points = place(shell);
    return points.map(p => arm.worldToLocal(p.applyMatrix4(shell.matrixWorld)));
  };
  const before = held(), sleeve = before.keys().filter(i => cut[3 * i] < shoulder.x - .05).toArray(), reach = Math.max(...sleeve.map(i => before[i].y));
  figure.setPose(front(120));
  const now = held(), hem = sleeve.filter(i => before[i].y > reach - .01);
  assert.ok(hem.length > 20);
  for (const i of hem) assert.ok(now[i].distanceTo(before[i]) < .04, 'hem moved ' + now[i].distanceTo(before[i]) + ' off the arm');
});

test('a sleeve keeps its width round an arm that turns overhead', options, async () => {
  for (const top of ['long_sleeve', 'bomber_jacket']) {
    const { figure, shell, place } = await dress('male', 0, top, 'trousers');
    const { skinIndex, skinWeight } = shell.geometry.attributes, limb = shell.skeleton.bones.map(b => /^(upper|lower)arm.*_r$/.test(b.name));
    // Mean distance of the cloth from the middle of a ring 60 to 100 mm above the elbow.
    const width = pose => {
      figure.setPose(pose);
      const points = place(shell).map(p => p.applyMatrix4(shell.matrixWorld)), elbow = new Vector3().setFromMatrixPosition(figure.bones.lowerarm_r.matrixWorld);
      const up = new Vector3().setFromMatrixPosition(figure.bones.upperarm_r.matrixWorld).sub(elbow).normalize(), ring = [];
      for (const [i, p] of points.entries()) {
        const height = p.sub(elbow).dot(up);
        if (height > .06 && height < .10 && [0, 1, 2, 3].reduce((sum, j) => sum + (limb[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) > .8) ring.push(p.addScaledVector(up, -height));
      }
      assert.ok(ring.length > 20);
      const middle = ring.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(ring.length);
      return ring.reduce((sum, p) => sum + p.distanceTo(middle), 0) / ring.length;
    };
    const elbow_r = { flex: 20 }, hanging = width({ joints: { shoulder_r: { abduct: 14 }, elbow_r } });
    const turned = width({ joints: { shoulder_r: { raise: 155, abduct: 2, twist: 50 }, elbow_r } });
    assert.ok(turned > .9 * hanging, top + ' narrows to ' + turned / hanging);
  }
});

test('an armpit moves in small steps and does not depend on the way there', options, async () => {
  const { figure, shell, cut, shoulder, place } = await dress('female', 1, 'peacoat', 'trousers');
  const body = [...cut.keys()].filter(k => k % 3 === 0 && Math.abs(cut[k]) < Math.abs(shoulder.x)).map(k => k / 3);
  let last, first;
  for (let raise = 100; raise <= 130; raise++) {
    figure.setPose(front(raise));
    const now = place(shell);
    if (last) for (const i of body) assert.ok(now[i].distanceTo(last[i]) < .008, 'jump of ' + now[i].distanceTo(last[i]) + ' at ' + raise + ' degrees');
    last = now;
    first ??= now;
  }
  figure.setPose(front(100));
  place(shell).forEach((p, i) => assert.ok(p.equals(first[i]), 'another shape on the way back'));
});
