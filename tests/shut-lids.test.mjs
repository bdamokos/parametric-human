// How round a shut upper lid is, on the drawn triangles. Set HUMAN_BASES to a folder with bases.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { body, surface } from './support/mouth.mjs';

const folder = process.env.HUMAN_BASES, without = name => !folder ? 'Set HUMAN_BASES' : !existsSync(join(folder, name + '.glb')) && 'no ' + name + '.glb';

/** Angles in degrees between neighbouring faces over the edges that run down the lid, from small to large. */
function facets(human, side) {
  const mesh = body(human), eye = human.bones['eye_' + side].getWorldPosition(new Vector3()), edges = new Map(), turns = [];
  const { points } = surface(mesh, () => false), { faces } = surface(mesh, i => points[i].distanceTo(eye) < .024 && points[i].z > eye.z + .002 && points[i].y > eye.y - .003);
  const key = p => p.toArray().map(v => Math.round(1e6 * v)).join();
  for (const face of faces) {
    const triangle = new Triangle(...face), normal = triangle.getNormal(new Vector3());
    if (normal.z < .2 || triangle.getArea() < 1e-8) continue;
    face.forEach((a, k) => {
      const b = face[(k + 1) % 3], id = [key(a), key(b)].sort().join('|');
      if (Math.abs(a.y - b.y) > Math.abs(a.x - b.x) && edges.has(id)) turns.push(normal.angleTo(edges.get(id)) * 180 / Math.PI);
      edges.set(id, normal);
    });
  }
  return turns.sort((a, b) => a - b);
}

for (const variant of ['female', 'male']) test(variant + ' has round lids when they shut', { skip: without(variant + '_base') }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, variant + '_base.glb')), { level: 'live', wardrobe: [], hair: null });
  assert.ok(human.meta.mouth.rounded, 'this body was built without a finer face');
  for (const blink of [.5, 1]) for (const side of 'lr') {
    human.setPose({ morphs: { blink } });
    const turns = facets(human, side), most = turns[Math.floor(.9 * turns.length)];
    // With points 3 mm apart, one edge in ten turned by 25 to 31 degrees, and crease and rim looked cut with a knife.
    assert.ok(turns.length > 80 && most < 24.5, side + ' at ' + blink + ': ' + most + ' degrees at ' + turns.length + ' edges');
  }
  human.dispose();
});
