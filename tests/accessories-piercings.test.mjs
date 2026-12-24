import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { adultsOnly, parts } from '../src/accessories/piercings.mjs';
import { piercingRates, piercingsOf } from '../src/population/piercings.mjs';
import { skinOf } from '../src/accessories/skin-anchor.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const everything = Object.entries(parts).flatMap(([id, part]) => part.sockets.map(socket => ({ id, socket })));
const worn = [...everything, { id: 'lobe_stud', hole: 1 }, { id: 'lobe_stud', hole: 3 }];
const folder = process.env.HUMAN_BASES, files = folder ? await readdir(folder) : [];
const grown = files.filter(file => /^(fe)?male_base\.glb$/.test(file)), young = files.filter(file => file.startsWith('child_'));

test('piercings are refused below 18', () => {
  assert.throws(() => assembleHuman(syntheticHuman(), { age: 17, accessories: ['nostril_stud'] }), { name: 'RangeError', message: /18/ });
  assert.throws(() => adultsOnly({ meta: { stage: 'adult' }, recipe: { age: 17 } }), { name: 'RangeError', message: /adults only: age 17/ });
  assert.throws(() => piercingRates({ sex: 'female', age: 17 }), RangeError);
  assert.deepEqual(piercingsOf({ sex: 'female', age: 17 }, 1), []);
});

for (const file of young.slice(0, 2)) test(file + ' takes no piercings', async () => {
  const base = await loadChild(join(folder, file));
  assert.throws(() => assembleChild(base, { accessories: ['nostril_stud'] }), /accessories/);
  const child = assembleChild(base, {});
  for (const [id, part] of Object.entries(parts)) {
    assert.throws(() => part.install({ figure: child, socket: part.sockets[0], options: {} }), { name: 'RangeError', message: /adult figures only.*child/ }, id);
  }
  child.dispose();
});

test('the shares of piercings are those of the survey', () => {
  assert.equal(piercingRates({ sex: 'female', age: 20 }).any, .462);
  for (const [sex, age] of [['female', 20], ['male', 20], ['female', 40]]) {
    const rates = piercingRates({ sex, age }), n = 20000, seen = { navel: 0, eyebrow: 0 };
    for (let i = 0; i < n; i++) for (const { id } of piercingsOf({ sex, age }, i * 7919 + 1)) for (const site in seen) if (id.startsWith(site)) seen[site]++;
    for (const site in seen) assert.ok(Math.abs(seen[site] / n - rates[site]) < .012, [sex, age, site, seen[site] / n, rates[site]].join(' '));
  }
});

const people = [
  {}, { face: { nose_width: 1, mouth_width: 1 } }, { face: { nose_width: -1, mouth_width: -1 } }, { face: { nose_length: 1 } }, { face: { lips: 1 } }, { face: { lips: -1 } }, { face: { jaw_width: 1 } },
  { age: 75 }, { asymmetry: { face: 1, seed: 3 } },
];
const expressions = [{}, ...['expr_smile_duchenne', 'expr_nostril_flare', 'expr_brow_raise', 'expr_lip_pucker', 'jaw_open'].map(name => ({ [name]: 1 }))];

for (const file of grown) test(file + ' piercings stay on the drawn skin', async t => {
  const base = await loadHuman(join(folder, file)), corners = [0, 1, 2].map(() => new Vector3()), near = new Vector3(), at = new Vector3(), triangle = new Triangle(...corners);
  let most = 0;
  for (const person of people) {
    const human = assembleHuman(base, { level: 'live', ...person, accessories: worn }), hooks = [...human.plugins].filter(([, hook]) => hook.anchor);
    assert.equal(hooks.length, worn.length);
    for (const morphs of expressions) for (const level of [0, 1]) {
      human.setPose({ morphs });
      human.setLOD(level);
      const skin = human.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin), index = skin.geometry.index;
      const points = Array.from({ length: skin.geometry.attributes.position.count }, (_, i) => skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld));
      for (const [id, { anchor }] of hooks) {
        // The frame lies on its only hole. A bar has the skin at both ends.
        const { ends } = anchor.levels[level];
        at.set(0, 0, 0);
        ends.forEach(end => {
          const p = new Vector3();
          end.ids.forEach((v, i) => p.addScaledVector(points[v], end.share[i]));
          at.addScaledVector(p, ends.length > 1 ? .5 : 0);
          if (ends.length === 1) at.copy(p);
        });
        const off = anchor.object.getWorldPosition(near).distanceTo(at);
        most = Math.max(most, off);
        assert.ok(off < .0003, [id, JSON.stringify(person), JSON.stringify(morphs), level, off].join(' '));
      }
      // Read the skin itself too, not only the corners that the anchor holds.
      if (level === 0) for (const [id, { anchor }] of hooks) if (anchor.levels[0].ends.length === 1) {
        anchor.object.getWorldPosition(at);
        let least = Infinity;
        for (let k = 0; k < index.count && least > 1e-4; k += 3) {
          if (points[index.getX(k)].distanceToSquared(at) > 4e-4) continue;
          corners.forEach((c, i) => c.copy(points[index.getX(k + i)]));
          least = Math.min(least, triangle.closestPointToPoint(at, near).distanceTo(at));
        }
        assert.ok(least < .0003, id + ' ' + JSON.stringify(person) + ' ' + JSON.stringify(morphs) + ' ' + least);
      }
    }
    human.dispose();
  }
  t.diagnostic('largest distance ' + (1000 * most).toFixed(4) + ' mm');
});

for (const file of grown) test(file + ' piercings leave with the figure', async () => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { accessories: worn }), meshes = [...new Set(human.lod.flat())].filter(mesh => mesh.material.name.startsWith('Accessory_'));
  let released = 0;
  const owned = new Set(meshes.flatMap(mesh => [mesh.geometry, mesh.material]));
  for (const mesh of meshes) {
    assert.ok(mesh.geometry.index.count > 0 && mesh.parent.name.startsWith('socket_'), mesh.name);
    for (const { array } of Object.values(mesh.geometry.attributes)) assert.ok(array.every(Number.isFinite), mesh.name);
  }
  for (const resource of owned) resource.addEventListener('dispose', () => released++);
  human.dispose();
  assert.equal(released, owned.size);
});

for (const file of grown) test(file + ' rings pass through the flesh at their hole and nowhere else', async t => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { accessories: ['helix_ring', 'nostril_ring', { id: 'nostril_ring', socket: 'nostril_r' }, 'septum_ring'] });
  const skin = human.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin), { index } = skinOf(human, 0), closest = new Vector3();
  const points = Array.from({ length: skin.geometry.attributes.position.count }, (_, i) => skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld));
  for (const [id, hook] of human.plugins) if (hook.rings?.length) {
    const { object } = hook.anchor, middle = object.getWorldPosition(new Vector3()), faces = [];
    for (let k = 0; k < index.length; k += 3) {
      const corners = [0, 1, 2].map(i => points[index[k + i]]);
      if (corners[0].distanceTo(middle) > .025) continue;
      const triangle = new Triangle(...corners);
      if (triangle.getArea() > 1e-13) faces.push({ triangle, normal: triangle.getNormal(new Vector3()) });
    }
    // The middle of the wire, 72 places round the ring.
    const { position } = object.children[0].geometry.attributes, wire = Array.from({ length: 72 }, (_, j) => {
      const p = new Vector3();
      for (let i = 0; i < 14; i++) p.add(closest.fromBufferAttribute(position, 73 * i + j));
      p.divideScalar(14).applyMatrix4(object.matrixWorld);
      let least = Infinity, side = 0;
      for (const { triangle, normal } of faces) {
        triangle.closestPointToPoint(p, closest);
        const d = closest.distanceTo(p), s = p.clone().sub(closest).dot(normal);
        if (d < least - 1e-7) [least, side] = [d, s];
        else if (d < least + 1e-7 && Math.abs(s) > Math.abs(side)) side = s;
      }
      return Math.sign(side) * least * 1000;
    });
    const parts = [], from = wire.findIndex(d => d > 0);
    for (let i = 0, inside = false; i < 72; i++) {
      const d = wire[(from + i) % 72];
      if (d < 0 && !inside) parts.push(0);
      if (d < 0) parts[parts.length - 1] = Math.min(parts.at(-1), d);
      inside = d < 0;
    }
    t.diagnostic(id + ' ' + parts.map(d => d.toFixed(2)));
    parts.sort((a, b) => a - b);
    assert.ok(parts[0] < -.5, id + ' has a hole');
    assert.ok(!(parts[1] < -.5), id + ' cuts the skin ' + parts[1] + ' mm deep elsewhere');
  }
  human.dispose();
});
