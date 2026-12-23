import assert from 'node:assert/strict';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

// Probe the finished outfit. A shirt, stud or bow buried in another
// layer can have perfectly valid skin weights and material assignments.
for (const family of ['male', 'female']) {
  test(family + ' dinner jacket keeps a rolled shawl, tied bow and one fastening at both LODs', () => {
    const figure = assembleHuman(syntheticHuman({ family }), { level: 'crowd', wardrobe: ['dinner_jacket'] });
    release(figure);
    const waist = figure.bones.spine_01.getWorldPosition(new Vector3());
    const neck = figure.bones.neck_01.getWorldPosition(new Vector3());
    const height = neck.y - waist.y;
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      const coat = meshes.filter(m => m.material.name === 'Garment_outerwear');
      const sample = (x, y) => {
        const start = waist.clone().add(new Vector3(x, y, .42));
        const hits = new Raycaster(start, new Vector3(0, 0, -1)).intersectObjects(coat, false);
        assert.ok(hits.length, 'empty front at ' + [level, x, y]);
        return hits;
      };
      const wool = sample(-.104, .16)[0].object.material;
      const bib = sample(.018, .69 * height)[0];
      assert.ok(bib.object.geometry.attributes.color.getY(bib.face.a) > .5, 'bib covered by the coat');
      const { metalness } = bib.object.geometry.attributes;
      const studs = [];
      for (let i = 0; i < metalness.count; i++) {
        if (!metalness.getX(i)) continue;
        const p = bib.object.getVertexPosition(i, new Vector3()).applyMatrix4(bib.object.matrixWorld);
        const y = p.y - waist.y;
        if (!studs.some(row => Math.abs(row - y) < .02)) studs.push(y);
      }
      assert.equal(studs.length, 3, 'missing formal stud');
      for (const y of studs) {
        const hit = sample(0, y)[0];
        assert.ok(hit.object === bib.object && metalness.getX(hit.face.a) &&
          bib.object.geometry.attributes.color.getY(hit.face.a) < .1, 'onyx face hidden');
      }
      const silk = sample(0, .98 * height)[0].object.material;
      assert.equal(new Set([wool, bib.object.material, silk]).size, 3, 'missing facing or shirt');
      // The placket must disappear under the crossing, without leaving
      // a white tab below the V. Two separate layers of the square
      // should show above the welt, with room for a shadow between them.
      assert.equal(sample(0, .30 * height)[0].object.material, silk, 'exposed placket end');
      assert.equal(sample(0, .33 * height)[0].object, bib.object, 'V closes above the roll');
      for (const x of [.106, .122]) {
        const [square, ...behind] = sample(x, .588 * height);
        assert.ok(square.object === bib.object && square.object.geometry.attributes.color.getY(square.face.a) > .5,
          'hidden pocket square');
        assert.ok(behind.some(h => h.object === square.object && h.distance - square.distance > .0005 &&
          h.distance - square.distance < .003), 'missing second fold of the square');
      }
      for (const side of [-1, 1]) {
        for (const [x, y] of [[.044, .58], [.073, .73], [.092, .91]]) {
          const hits = sample(side * x, height * y);
          assert.equal(hits[0].object.material, silk, 'break in the shawl');
          const shell = hits.find(h => h.object.material === wool);
          const lift = shell.distance - hits[0].distance;
          assert.ok(lift > .003 && lift < .029, 'lapel flattened or floating above the chest');
        }
        const wing = sample(side * .046, .98 * height);
        assert.equal(wing[0].object.material, silk);
        assert.ok(wing.some(h => h.object === wing[0].object && h.distance > wing[0].distance + .006),
          'bow wing lacks a folded return');
      }

      // The leading edge lies beyond centre on the opposite side to
      // the button bearer, while the covered button stays on centre.
      const edge = family === 'male' ? -1 : 1;
      const overlap = x => {
        const hits = sample(x, .064);
        return hits.some(h => h.object !== hits[0].object && h.distance - hits[0].distance < .006);
      };
      assert.ok(overlap(edge * .026) && !overlap(edge * .039) && overlap(-edge * .039), 'wrong overlap');
      const crown = sample(0, .208 * height)[0], rim = [-.009, .009].map(x => sample(x, .208 * height)[0]);
      assert.ok(crown.object.material === silk && rim.every(h => h.object === crown.object),
        'missing covered waist button');
      assert.ok((rim[0].distance + rim[1].distance) / 2 - crown.distance > .001, 'button is flat');
      assert.equal(sample(0, .036)[0].object.material, wool, 'second button below the waist fastening');
    }
  });
}
