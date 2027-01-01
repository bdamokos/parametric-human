import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { raisedShape, withRaisedArms } from '../blender/shoulder/raised.mjs';
import { RAISED } from '../src/shared/raised-arm.mjs';

const file = join(process.env.HUMAN_BASES ?? '', 'female_base.glb'), skinOf = figure => figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');

// How much of its resting distance from the bone the front of the upper arm keeps overhead, 2 to 12 cm below the joint.
function thickness(source, side) {
  const figure = assembleHuman(source, { family: 'female' }), skin = skinOf(figure), rest = fittedPositions(skin), { bones, boneInverses } = skin.skeleton;
  const bind = name => new Vector3().setFromMatrixPosition(boneInverses[bones.findIndex(b => b.name === name + side)].clone().invert());
  const S = bind('upperarm_'), down = bind('lowerarm_').sub(S).normalize(), front = [], p = new Vector3();
  for (let i = 0; 3 * i < rest.length; i++) {
    const t = p.fromArray(rest, 3 * i).sub(S).dot(down), r = p.addScaledVector(down, -t).length();
    if (t > .02 && t < .12 && r < .085 && p.z > .7 * r) front.push([i, r]);
  }
  figure.setPose({ joints: Object.fromEntries(['shoulder_l', 'shoulder_r'].map(name => [name, { raise: 168, abduct: 8 }])) });
  figure.root.updateMatrixWorld(true);
  const s = figure.bones['upperarm_' + side].getWorldPosition(new Vector3()), axis = figure.bones['lowerarm_' + side].getWorldPosition(new Vector3()).sub(s).normalize();
  const kept = front.map(([i, r]) => { skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).sub(s); return p.addScaledVector(axis, -p.dot(axis)).length() / r; });
  figure.dispose();
  return kept.reduce((sum, k) => sum + k, 0) / kept.length;
}

// The sharpest angle between two faces on top of the left shoulder with both arms up, in degrees.
function crease(source) {
  const figure = assembleHuman(source, { family: 'female' }), skin = skinOf(figure), rest = fittedPositions(skin), { bones, boneInverses } = skin.skeleton, index = skin.geometry.index.array;
  const S = new Vector3().setFromMatrixPosition(boneInverses[bones.findIndex(b => b.name === 'upperarm_l')].clone().invert()), p = new Vector3(), sides = new Map();
  figure.setPose({ joints: Object.fromEntries(['shoulder_l', 'shoulder_r'].map(name => [name, { raise: 168, abduct: 8 }])) });
  figure.root.updateMatrixWorld(true);
  const place = i => p.fromArray(rest, 3 * i).toArray().map(v => Math.round(1e5 * v)).join(), onTop = i => p.fromArray(rest, 3 * i).y > S.y && p.distanceTo(S) < .09;
  for (let k = 0; k < index.length; k += 3) {
    const face = [...index.subarray(k, k + 3)];
    if (!face.every(onTop)) continue;
    const corners = face.map(place), [a, b, c] = face.map(i => skin.getVertexPosition(i, new Vector3())), out = b.sub(a).cross(c.sub(a)).normalize();
    corners.forEach((corner, j) => { const edge = [corner, corners[(j + 1) % 3]].sort().join(' '); sides.set(edge, [...sides.get(edge) ?? [], out]); });
  }
  figure.dispose();
  return Math.max(...[...sides.values()].map(([one, other]) => other ? one.angleTo(other) * 180 / Math.PI : 0));
}

test('the builder keeps the front of a raised arm full, on both sides, in a base that loads', { timeout: 240e3, skip: !process.env.HUMAN_BASES && 'Set HUMAN_BASES' }, async t => {
  // Fails if the skin falls back into the notch that joints alone leave, if it is pinched into a lump beside the neck,
  // if the right arm is no mirror image or if the file breaks.
  const bytes = await readFile(file), source = await loadHuman(file), names = skinOf(assembleHuman(source, { family: 'female' })).morphTargetDictionary;
  if (names[RAISED.l] !== undefined) return t.skip('This base is finished. The builder writes to one without the targets.');
  const folder = await mkdtemp(join(tmpdir(), 'raised-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const out = withRaisedArms(bytes, raisedShape(source, 'female'));
  await writeFile(join(folder, 'female_base.glb'), out);
  const finished = await loadHuman(join(folder, 'female_base.glb')), before = thickness(await loadHuman(file), 'l'), [l, r] = ['l', 'r'].map(side => thickness(finished, side));
  t.diagnostic(`keeps ${before.toFixed(2)} with joints alone, ${l.toFixed(2)} and ${r.toFixed(2)} with the shape`);
  assert.ok(Math.min(l, r) > .8 && Math.max(l, r) < 1.4, `the front of a raised arm keeps ${l.toFixed(2)} and ${r.toFixed(2)} of its thickness`);
  assert.ok(Math.abs(l - r) < .03, 'the arms differ');
  const fold = crease(finished);
  t.diagnostic(`the sharpest fold on top of the shoulder is ${fold.toFixed(0)} degrees`);
  assert.ok(fold < 70, `the top of a raised shoulder folds by ${fold.toFixed(0)} degrees`);
  assert.ok(out.length - bytes.length < 80e3, 'the targets take ' + (out.length - bytes.length) + ' bytes');
  assert.throws(() => withRaisedArms(out, []), /already/);
});
