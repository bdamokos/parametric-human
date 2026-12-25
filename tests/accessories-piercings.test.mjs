import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract, definePlugin, pierces } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { adultsOnly } from '../src/accessories/pierces.mjs';
import { parts } from '../src/accessories/piercings.mjs';
import { samplePeople } from '../src/population/index.mjs';
import { appearanceOf } from '../src/population/appearance.mjs';
import { piercingRates, piercingsOf } from '../src/population/piercings.mjs';
import { skinOf } from '../src/accessories/skin-anchor.mjs';
import { PARTS, skinLayers, skinSurface } from '../src/skin/layers.mjs';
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

const place = { position: [0, 1.6, .08], normal: [0, 0, 1], tangent: [0, 1, 0], biteMm: 8, bone: 'head' }, bar = { kind: 'curved_barbell' };
for (const file of young.slice(0, 2)) test(file + ' takes no piercing at a site of its own either', async () => {
  const base = await loadChild(join(folder, file)), child = assembleChild(base, {}), before = child.lod.map(list => list.length), refusal = { name: 'RangeError', message: /adult figures only.*child/ };
  // The refusal comes before a look at the rest of the call.
  assert.throws(() => pierces(child, { site: place, hardware: bar }), refusal);
  assert.throws(() => pierces(child, {}), refusal);
  assert.throws(() => pierces.paint({ figure: child, tone: { melanin: 1 } }, { site: place }), refusal);
  assert.deepEqual(child.lod.map(list => list.length), before);
  const own = definePlugin({ id: 'own', install: ({ figure }) => void pierces(figure, { site: place, hardware: bar }) });
  assert.throws(() => own.install({ figure: child }), refusal);
  child.dispose();
  // A child takes no plugins at all, and an adult base no age below 18 with this one.
  assert.throws(() => assembleChild(base, {}, { plugins: [own] }), /plugins/);
  assert.throws(() => assembleHuman(syntheticHuman(), { age: 17 }, { plugins: [own] }), { name: 'RangeError', message: /age 17/ });
});

test('a site or hardware that makes no sense is refused', () => {
  const human = assembleHuman(syntheticHuman(), {}), count = human.lod[0].length;
  for (const [site, message] of [[{ normal: [0, 0, 2] }, /normal as a unit vector/], [{ tangent: [0, 0, 1] }, /tangent across/], [{ bone: 'nose' }, /Unknown joint nose/], [{ biteMm: 25 }, /1 to 20/], [{ biteMm: .008 }, /1 to 20/], [{ hight: 1 }, /Unknown site field hight/]]) {
    assert.throws(() => pierces(human, { site: { ...place, ...site }, hardware: bar }), { name: 'RangeError', message });
  }
  assert.throws(() => pierces(human, { site: { ...place, position: [0, NaN, 0] }, hardware: bar }), TypeError);
  for (const [hardware, message] of [[{ kind: 'hook' }, /kind from ring/], [{ kind: 'ring', diameter: 2 }, /diameter from 4/], [{ kind: 'stud', gem: 'blue' }, /#rrggbb/], [{ kind: 'stud', metal: 'tin' }, /metal from gold/]]) {
    assert.throws(() => pierces(human, { site: place, hardware }), { name: 'RangeError', message });
  }
  const young = assembleHuman(syntheticHuman(), { age: 17 });
  assert.throws(() => pierces(young, { site: place, hardware: bar }), { name: 'RangeError', message: /age 17/ });
  assert.equal(human.lod[0].length, count);
  human.dispose();
  young.dispose();
});

test('where there is no skin the joint carries the piece', () => {
  const human = assembleHuman(syntheticHuman(), {}), at = new Vector3(), off = { ...place, position: [0, 1.7, .3] };
  human.setPose({ joints: { head: { pitch: 30 } } });
  const piece = pierces(human, { site: off, hardware: { kind: 'barbell' } }), { head } = human.bones;
  // Pierced in a pose, it still goes where the site is in the bind pose.
  const k = human.skeleton.bones.indexOf(head), rest = new Vector3(...off.position).applyMatrix4(human.skeleton.boneInverses[k]);
  assert.ok(head.worldToLocal(piece.object.getWorldPosition(at)).distanceTo(rest) < 1e-5);
  human.dispose();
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

test('sampled people take piercings and tattoos when asked, and stay who they are', () => {
  const group = { count: 60, seed: 5, age: [18, 24] }, plain = samplePeople(group), marked = samplePeople({ ...group, piercings: true, tattoos: true });
  assert.deepEqual(marked.map(({ piercings, tattoos, ...person }) => person), plain);
  assert.ok(plain.every(person => !('piercings' in person || 'tattoos' in person)));
  const pierced = person => appearanceOf(person).accessories.filter(entry => parts[entry.id]).length, inked = person => appearanceOf(person).skin.tattoos?.length ?? 0;
  assert.ok(plain.every(person => !pierced(person) && !inked(person)));
  assert.ok(marked.some(pierced) && marked.some(inked));
  assert.deepEqual(appearanceOf(marked[0], { piercings: false, tattoos: false }), appearanceOf(plain[0]));
});

for (const file of grown) test(file + ' marks lie at the holes', async () => {
  const base = await loadHuman(join(folder, file));
  for (const person of people) {
    const human = assembleHuman(base, { level: 'live', ...person, accessories: worn }), skin = human.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
    human.setPose({});
    const own = skinLayers(skinSurface(skin, human.skeleton), [...human.plugins.values()].flatMap(hook => hook.mark ?? [])), at = new Vector3(), { points } = skinOf(human, 0);
    assert.ok(own.windows.length <= PARTS);
    for (const [id, { anchor, mark, rings }] of human.plugins) if (mark) {
      assert.ok(mark.holes.length, id);
      // One end is where the piece sits on the skin. The septum has its holes inside.
      at.set(0, 0, 0);
      if (!/septum|navel|eyebrow/.test(id)) {
        const { ends } = anchor.levels[0];
        ends[0].ids.forEach((v, i) => at.addScaledVector(new Vector3().fromArray(points, 3 * v), ends[0].share[i]));
        assert.ok(mark.holes[0].point.distanceTo(at) < .0003, id + ' ' + JSON.stringify(person));
        at.set(0, 0, 0);
      }
      for (const { point, normal, foot } of mark.holes) {
        assert.ok(mark.spots.some(([x, y, z, reach]) => point.distanceTo(at.set(x, y, z)) < reach - .0035), id + ' lies in the painted part');
        at.set(0, 0, 0);
        const out = new Float64Array(7);
        mark.paint(point.toArray(), normal.toArray(), out);
        assert.ok(out[0] > .2 && out[1] > .1 && out[3] < 0, id + ' ' + foot);
      }
      assert.equal(rings.length > 0, /ring|horseshoe/.test(id));
    }
    human.dispose();
  }
});

for (const file of grown) test(file + ' takes a second brow piercing after it was made, and lets go of it', async () => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', accessories: ['eyebrow_barbell'] }), meshes = human.lod[0].length, at = new Vector3();
  const [a, b] = human.plugins.get('accessories/eyebrow_barbell@eyebrow_l').holes.map(({ point }) => new Vector3(...point));
  const site = { position: a.clone().lerp(b, .5).add(new Vector3(.006, 0, -.002)), normal: [0, 0, 1], tangent: a.clone().sub(b).normalize(), biteMm: 1000 * a.distanceTo(b), bone: 'head' };
  // In a pose and with an expression, the holes are those of the resting face.
  human.setPose({ joints: { head: { pitch: 20 } }, morphs: { expr_brow_raise: 1 } });
  const late = pierces(human, { site, hardware: { ...bar, ball: 2.5 } }), moved = late.object.getWorldPosition(new Vector3());
  human.setPose({ joints: { head: { pitch: 20 } } });
  assert.ok(late.object.getWorldPosition(at).distanceTo(moved) > .001, 'it goes with the brow');
  const first = late.holes.map(({ point }) => point);
  late.remove();
  assert.equal(human.lod[0].length, meshes);
  const again = pierces(human, { site, hardware: bar });
  again.holes.forEach(({ point }, i) => assert.ok(new Vector3(...point).distanceTo(at.set(...first[i])) < 1e-6));
  again.remove();
  again.remove();
  human.dispose();
});

const rings = Object.keys(parts).filter(id => /ring|horseshoe/.test(id));
for (const file of grown) test(file + ' rings pass through the flesh at their hole and nowhere else', async t => {
  const base = await loadHuman(join(folder, file)), closest = new Vector3(), failed = [];
  for (const person of [{}, { face: { lips: 1, nose_width: 1 } }, { face: { lips: -1, nose_width: -1 } }]) for (const set of [rings.filter(id => id !== 'septum_horseshoe'), ['septum_horseshoe']]) {
    const human = assembleHuman(base, { level: 'live', ...person, accessories: set.map(id => ({ id, ...parts[id].sockets[1] && { socket: parts[id].sockets.at(-1) } })) });
    const skin = human.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin), { index } = skinOf(human, 0);
    for (const morphs of [{}, { expr_smile_duchenne: 1 }, { expr_lip_pucker: 1 }, { jaw_open: 1 }]) {
      human.setPose({ morphs });
      human.root.updateMatrixWorld(true);
      const points = Array.from({ length: skin.geometry.attributes.position.count }, (_, i) => skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld));
      for (const [id, hook] of human.plugins) if (hook.rings?.length) {
        const mesh = hook.anchor.object.children[0], [{ pivot, centre, across, radius }] = hook.rings, middle = mesh.localToWorld(new Vector3(...pivot).multiplyScalar(.001)), faces = [];
        for (let k = 0; k < index.length; k += 3) {
          const corners = [0, 1, 2].map(i => points[index[k + i]]);
          if (corners[0].distanceTo(middle) > .025) continue;
          const triangle = new Triangle(...corners);
          if (triangle.getArea() > 1e-13) faces.push({ triangle, normal: triangle.getNormal(new Vector3()) });
        }
        // The middle of the wire, 72 places round the ring from the hole.
        const arm = new Vector3(...pivot).sub(new Vector3(...centre)).setLength(radius), axis = new Vector3(...across), wire = Array.from({ length: 72 }, (_, j) => {
          const p = mesh.localToWorld(arm.clone().applyAxisAngle(axis, j * Math.PI / 36).add(new Vector3(...centre)).multiplyScalar(.001));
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
          if (d < 0 && !inside) parts.push([0, 0]);
          if (d < 0) parts.at(-1)[0] = Math.min(parts.at(-1)[0], d), parts.at(-1)[1]++;
          inside = d < 0;
        }
        parts.sort(([a], [b]) => a - b);
        const label = [id.slice(12), JSON.stringify(person.face ?? {}), Object.keys(morphs)[0] ?? 'rest', (2 * radius) + ' mm'].join(' ');
        t.diagnostic(label + ': ' + parts.map(([d, n]) => d.toFixed(2) + ' over ' + 5 * n + ' degrees').join(', '));
        // The septum's holes are behind the skin that is modelled.
        if (parts[1]?.[0] < -.5) failed.push(label + ' ' + parts[1][0].toFixed(2));
      }
    }
    human.dispose();
  }
  assert.deepEqual(failed, []);
});

for (const file of grown) test(file + ' rings hang from the skin', async t => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', accessories: ['septum_ring', 'nostril_ring', 'helix_ring'] });
  const turn = pose => {
    human.setPose(pose);
    return [...human.plugins.values()].filter(hook => hook.anchor).map(hook => 360 / Math.PI * Math.acos(Math.min(1, Math.abs(hook.anchor.object.children[0].quaternion.w))));
  };
  const rest = turn({}), down = turn({ joints: { head: { pitch: 35 } } }), back = turn({ joints: { head: { pitch: -35 } } });
  t.diagnostic([rest, down, back].map(list => list.map(v => v.toFixed(1)).join(' ')).join(' / '));
  assert.ok(Math.abs(down[0] - back[0]) > 1 || Math.abs(down[0] - rest[0]) > 5);
  for (const list of [rest, down, back]) {
    assert.ok(list[0] < 46, 'septum');
    assert.ok(list[1] < 24 && list[2] < 24, 'the others');
  }
  human.dispose();
});
