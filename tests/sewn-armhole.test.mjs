// The armhole of the sewn shirt under raised arms.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { parseGLB } from 'parametric-human/node';
import { release } from './support/release.mjs';

const families = ['female', 'male'], file = family => join(process.env.HUMAN_BASES ?? '', family + '_base.glb');
const options = { skip: !(process.env.HUMAN_BASES && families.every(family => existsSync(file(family)))) && 'needs the human bases' };
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const poses = {
  'arms up': { joints: both('shoulder', { raise: 168, abduct: 8 }) },
  'arms out': { joints: both('shoulder', { abduct: 90 }) },
  'one arm up, bent': { joints: { shoulder_l: { raise: 150, abduct: 10 }, elbow_l: { flex: 100 } } },
};
async function dressed(family) {
  const base = await parseGLB(await readFile(file(family))), figure = assembleHuman(base, { family, level: 'live', wardrobe: ['oxford_shirt', 'chinos'] });
  release(figure);
  const shirt = figure.lod[0].find(mesh => mesh.userData.sewn), { parts } = base.scenes.find(({ name }) => name === 'clothes').getObjectByName('shirt').userData;
  const stands = shirt.geometry.attributes.position.array.slice();
  return { figure, shirt, stands, part: name => parts.find(part => part.name === name), points() {
    figure.root.updateMatrixWorld(true);
    return Array.from({ length: shirt.geometry.attributes.position.count }, (_, i) => shirt.getVertexPosition(i, new Vector3()));
  } };
}

for (const family of families) test('thread stays narrow and on the cloth round a raised arm, ' + family, options, async t => {
  // Fails if seams tear open or sink into the cloth when an arm goes up, or if the thread is left out.
  const { figure, shirt, part, points } = await dressed(family), index = shirt.geometry.index.array, thread = part('stitch'), cloth = part('cloth');
  const strips = new Set();
  let drawn = 0;
  for (let k = thread.start; k < thread.start + thread.count; k += 3) if (index[k] !== index[k + 1]) { drawn++; strips.add(index[k]); }
  assert.ok(drawn > .99 * thread.count / 3, drawn + ' of ' + thread.count / 3 + ' pieces of thread are drawn');
  for (const [name, pose] of Object.entries(poses)) {
    figure.setPose(pose);
    const p = points(), joint = figure.bones.upperarm_l.getWorldPosition(new Vector3()), near = [], middle = new Vector3(), on = new Vector3();
    assert.ok(p.every(({ x, y, z }) => Number.isFinite(x + y + z)), name + ': every point has a place');
    for (let k = cloth.start; k < cloth.start + cloth.count; k += 3) if (p[index[k]].distanceTo(joint) < .16) near.push(new Triangle(p[index[k]], p[index[k + 1]], p[index[k + 2]]));
    let wide = 0, off = [];
    for (const a of strips) {
      wide = Math.max(wide, p[a].distanceTo(p[a + 1]), p[a + 2].distanceTo(p[a + 3]));
      middle.addVectors(p[a], p[a + 1]).multiplyScalar(.5);
      if (middle.distanceTo(joint) > .13) continue;
      off.push(near.reduce((least, face) => Math.min(least, face.closestPointToPoint(middle, on).distanceTo(middle)), 1));
    }
    off = off.sort((a, b) => a - b);
    t.diagnostic(`${name}: thread up to ${(1e3 * wide).toFixed(1)} mm wide, ${off.length} ends up to ${(1e3 * off.at(-1)).toFixed(1)} mm off the cloth, most ${(1e3 * off[Math.floor(.95 * off.length)]).toFixed(1)}`);
    assert.ok(wide < .003, `${name}: thread is ${wide} m wide`);
    assert.ok(off.length > 20 && off[Math.floor(.95 * off.length)] < .003, `${name}: thread lies ${off[Math.floor(.95 * off.length)]} m off the cloth`);
  }
});

for (const family of families) test('no shelf crosses the back under raised arms, ' + family, options, async t => {
  // Fails if the fold that an arm draws over the spine is a level ridge, or if those of both arms add up to one.
  const { figure, shirt, stands, part, points } = await dressed(family), index = shirt.geometry.index.array, { start, count } = part('cloth'), spine = new Set();
  figure.setPose({});
  const top = figure.bones.upperarm_l.getWorldPosition(new Vector3()).y, hangs = points(), { normal } = shirt.geometry.attributes;
  for (let k = start; k < start + count; k++) { const i = index[k]; if (Math.abs(stands[3 * i]) < .03 && normal.getZ(i) < -.3 && hangs[i].y > top - .4 && hangs[i].y < top - .06) spine.add(i); }
  for (const [name, pose] of Object.entries({ 'arms up': poses['arms up'], 'one arm up': { joints: { shoulder_l: { raise: 155, abduct: 12 } } } })) {
    figure.setPose(pose);
    const p = points(), run = [...spine].map(i => p[i]), low = Math.min(...run.map(({ y }) => y)) + .04, high = Math.max(...run.map(({ y }) => y)) - .04;
    // How far back the cloth lies at a height.
    const back = height => {
      let sum = 0, all = 0;
      for (const { y, z } of run) { const share = Math.exp(-(((y - height) / .008) ** 2)); sum -= share * z; all += share; }
      return sum / all;
    };
    let most = 0;
    for (let y = low; y < high; y += .004) most = Math.max(most, back(y) - (back(y - .03) + back(y + .03)) / 2);
    t.diagnostic(`${name}: ${run.length} points, a ridge of ${(1e3 * most).toFixed(1)} mm`);
    assert.ok(run.length > 50 && most < .0045, `${name}: a ridge of ${most} m`);
  }
});
