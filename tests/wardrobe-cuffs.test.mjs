import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { crossings, eachFace } from './support/clearance.mjs';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES;
const poses = {
  'bent in': { shoulder_l: { raise: 30, abduct: 12 }, elbow_l: { flex: 90 }, wrist_l: { flex: 60 } },
  'bent back': { shoulder_l: { raise: 40, abduct: 12 }, elbow_l: { flex: 95 }, wrist_l: { flex: -55 } },
  'turned aside': { shoulder_l: { raise: 80 }, elbow_l: { flex: 20 }, wrist_l: { abduct: 20, twist: 70 } },
};
const views = 80;

// The left forearm of a posed figure: its axis from the elbow, the skin and
// cloth around the wrist, and the edges where the skin under the sleeve ends.
function forearm(figure, level) {
  figure.root.updateMatrixWorld(true);
  const at = name => new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld);
  const elbow = at('lowerarm_l'), wrist = at('hand_l'), axis = wrist.clone().sub(elbow), length = axis.length();
  axis.normalize();
  const along = p => p.clone().sub(elbow).dot(axis), off = p => p.clone().sub(elbow).addScaledVector(axis, -along(p)).length();
  const skin = figure.lod[level].filter(m => m.material.name === 'Human_skin'), cloth = figure.lod[level].filter(m => /^Garment_(top|outerwear)$/.test(m.material.name));
  const faces = [], edges = new Map(), key = p => p.toArray().map(v => Math.round(v * 1e5)).join();
  for (const mesh of [...skin, ...cloth]) eachFace(mesh, face => {
    if (face.some(p => p.distanceTo(wrist) > .24)) return;
    faces.push(face);
    if (skin.includes(mesh)) face.forEach((p, i) => {
      const q = face[(i + 1) % 3], id = [key(p), key(q)].sort().join();
      edges.set(id, edges.has(id) ? null : p.clone().lerp(q, .5));
    });
  });
  const ends = [...edges.values()].filter(p => p && along(p) > .05 && along(p) < length && off(p) < .045);
  return { wrist, axis, length, along, off, skin, cloth, faces, ends };
}

for (const family of ['female', 'male']) for (const top of ['long_sleeve', 'oxford_shirt', 'peacoat']) {
  test(`a ${family} hand comes out of the ${top} without an end of the arm or a crossing to see`, { skip: !folder && 'needs HUMAN_BASES' }, async () => {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { family, build: 'athletic', wardrobe: [top], level: 'live' });
    release(figure);
    const { cloth, along, off, length } = forearm(figure, 0), p = new Vector3();
    let end = 0;
    for (const mesh of cloth) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (off(p) < .055) end = Math.max(end, along(p));
    }
    assert.ok(end > length - .020 && end < length + .015, `the sleeve ends ${(1000 * (length - end)).toFixed(0)} mm before the wrist`);
    const ray = new Ray(), hit = new Vector3(), side = new Vector3(), up = new Vector3();
    for (const level of [0, 1]) for (const [name, joints] of Object.entries(poses)) {
      figure.setLOD(level);
      figure.setPose({ joints });
      const { wrist, axis, skin, cloth, faces, ends } = forearm(figure, level);
      const through = crossings(skin, cloth).filter(c => c.point.distanceTo(wrist) < .08);
      assert.ok(through.every(c => c.depth < .001), `level ${level}, ${name}: the hand goes through the cuff`);
      side.set(1, 0, 0).cross(axis).normalize();
      up.crossVectors(axis, side);
      assert.ok(ends.length, 'the skin under the sleeve is left out');
      let seen = 0;
      for (const p of ends) for (let i = 0; i < views; i++) {
        const z = 1 - (i + .5) / views, r = Math.sqrt(1 - z * z), a = i * 2.39996;
        ray.direction.copy(axis).multiplyScalar(z).addScaledVector(side, r * Math.cos(a)).addScaledVector(up, r * Math.sin(a));
        ray.origin.copy(p).addScaledVector(ray.direction, 1e-4);
        if (!faces.some(face => ray.intersectTriangle(...face, false, hit))) seen++;
      }
      // Cut off at the hem it shows from a third of all sides.
      assert.ok(seen < .02 * views * ends.length, `level ${level}, ${name}: one sees where the arm ends`);
    }
  });
}
