import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { loadHuman } from 'parametric-human/node';
import { eachFace, firstCrossing } from './support/clearance.mjs';

const bases = process.env.HUMAN_BASES, skip = !bases && 'needs built bases';

test('the polo turns close to the sides of the neck without cutting into it', { skip }, async () => {
  const figure = assembleHuman(await loadHuman(join(bases, 'male_base.glb')), {
    level: 'preview', wardrobe: ['pique_polo'],
    pose: { joints: { head: { yaw: -6, pitch: 2 }, shoulder_l: { abduct: 23 }, shoulder_r: { abduct: 12 } } },
  });
  try {
    const neck = figure.bones.neck_01.getWorldPosition(new Vector3());
    // Look outwards from the throat at several heights. At each angle
    // the roll should come close to the neck somewhere along its turn.
    const probes = [];
    for (const side of [-1, 1]) for (const a of [1.1, 1.4, 1.7, 2]) {
      const direction = new Vector3(side * Math.sin(a), 0, Math.cos(a));
      probes.push(Array.from({ length: 24 }, (_, i) => ({
        ray: new Ray(neck.clone().setY(neck.y - .012 + .002 * i), direction), skin: Infinity, cloth: Infinity,
      })));
    }
    const skin = figure.lod[0].filter(m => m.material.name === 'Human_skin');
    const cloth = figure.lod[0].filter(m => m.material.name === 'Garment_top');
    const hit = new Vector3();
    for (const [layer, meshes] of Object.entries({ skin, cloth })) for (const mesh of meshes) {
      eachFace(mesh, (face, { min, max }) => {
        if (max.y < neck.y - .012 || min.y > neck.y + .034) return;
        for (const profile of probes) for (const probe of profile) {
          const { ray } = probe;
          if (min.y <= ray.origin.y && max.y >= ray.origin.y && ray.intersectTriangle(...face, false, hit)) {
            probe[layer] = Math.min(probe[layer], hit.distanceTo(ray.origin));
          }
        }
      }, true);
    }
    for (const profile of probes) {
      const room = Math.min(...profile.filter(p => Number.isFinite(p.skin)).map(p => p.cloth - p.skin));
      assert.ok(room > 0 && room < .009, 'polo collar clearance ' + room);
    }
    assert.ok(!firstCrossing(skin, cloth, { includeA: (_, ids, face) => face.some(p => p.y > neck.y - .060) }));
  } finally { figure.dispose(); }
});

test('the denim cut for hanging offline matches the straight leg of a short wearer', { skip }, async () => {
  const figure = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), {
    stature: 'short', age: 25, wardrobe: ['breton', 'jeans', 'court_sneaker'],
  });
  try {
    const jeans = figure.lod[0].filter(m => m.material.name === 'Garment_bottom');
    const skin = figure.lod[0].filter(m => m.material.name === 'Human_skin');
    assert.ok(!firstCrossing(skin, jeans), 'body through the denim');
    const { meshes } = describeFigure(figure, { include: mesh => jeans.includes(mesh) });
    // The hem buckles over a shoe. Measure above it, where the cloth
    // should neither bunch nor stretch to fit the posed figure.
    let cut = 0, worn = 0;
    const a = new Vector3(), b = new Vector3();
    for (const { index, position, rest, cutScale = 1 } of meshes) {
      for (let k = 0; k < index.length; k += 3) {
        const i = index[k] * 3, j = index[k + 1] * 3;
        if (rest[i + 1] < .32 || rest[i + 1] > .52) continue;
        cut += a.fromArray(rest, i).distanceTo(b.fromArray(rest, j)) * cutScale;
        worn += a.fromArray(position, i).distanceTo(b.fromArray(position, j));
      }
    }
    assert.ok(Math.abs(cut / worn - 1) < .02, 'denim length relative to leg ' + cut / worn);
  } finally { figure.dispose(); }
});
