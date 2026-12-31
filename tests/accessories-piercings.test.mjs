import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Triangle, Vector3 } from 'three';
import { assembleHuman, contract, pierces } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { adultsOnly } from '../src/accessories/pierces.mjs';
import { parts } from '../src/accessories/piercings.mjs';
import { samplePeople } from '../src/population/index.mjs';
import { appearanceOf } from '../src/population/appearance.mjs';
import { piercingRates, piercingsOf } from '../src/population/piercings.mjs';
import { skinOf } from '../src/accessories/skin-anchor.mjs';
import { skinLayers, skinSurface } from '../src/skin/layers.mjs';
import { paintTiles, planTiles } from '../src/skin/tiles.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const everything = Object.entries(parts).flatMap(([id, part]) => part.sockets.map(socket => ({ id, socket })));
const worn = [...everything, { id: 'lobe_stud', hole: 1 }, { id: 'lobe_stud', hole: 3 }];
const folder = process.env.HUMAN_BASES, files = folder ? await readdir(folder) : [];
const grown = files.filter(file => /^(fe)?male_base\.glb$/.test(file));

test('piercings are refused below 18', () => {
  assert.throws(() => assembleHuman(syntheticHuman(), { age: 17, accessories: ['nostril_stud'] }), { name: 'RangeError', message: /18/ });
  assert.throws(() => adultsOnly({ meta: { stage: 'adult' }, recipe: { age: 17 } }), { name: 'RangeError', message: /adults only: age 17/ });
  assert.throws(() => piercingRates({ sex: 'female', age: 17 }), RangeError);
  assert.deepEqual(piercingsOf({ sex: 'female', age: 17 }, 1), []);
});

const place = { position: [0, 1.6, .08], normal: [0, 0, 1], tangent: [0, 1, 0], biteMm: 8, bone: 'head' }, bar = { kind: 'curved_barbell' };
test('a site or hardware that makes no sense is refused', () => {
  const human = assembleHuman(syntheticHuman(), {}), count = human.lod[0].length;
  for (const [site, message] of [[{ normal: [0, 0, 2] }, /normal as a unit vector/], [{ tangent: [0, 0, 1] }, /tangent across/], [{ bone: 'nose' }, /Unknown joint nose/], [{ biteMm: 25 }, /1 to 20/], [{ biteMm: .008 }, /1 to 20/], [{ hight: 1 }, /Unknown site field hight/]]) {
    assert.throws(() => pierces(human, { site: { ...place, ...site }, hardware: bar }), { name: 'RangeError', message });
  }
  assert.throws(() => pierces(human, { site: { ...place, position: [0, NaN, 0] }, hardware: bar }), TypeError);
  for (const [hardware, message] of [[{ kind: 'hook' }, /kind from ring/], [{ kind: 'ring', diameter: 2 }, /diameter from 4/], [{ kind: 'stud', gem: 'blue' }, /#rrggbb/], [{ kind: 'stud', metal: 'tin' }, /metal from gold/]]) {
    assert.throws(() => pierces(human, { site: place, hardware }), { name: 'RangeError', message });
  }
  // The assembly refuses this age by itself. Whoever writes it into a figure is refused here.
  human.recipe.age = 17;
  assert.throws(() => pierces(human, { site: place, hardware: bar }), { name: 'RangeError', message: /age 17/ });
  assert.equal(human.lod[0].length, count);
  human.dispose();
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

for (const file of grown) test(file + ' a septum ring hangs in the middle, not from one nostril', async () => {
  const base = await loadHuman(join(folder, file));
  for (const face of [{}, { nose_width: -1, nostrils: -1 }, { nose_length: 1, nostrils: 1 }]) {
    const human = assembleHuman(base, { level: 'live', face, accessories: ['septum_ring'], wardrobe: [], hair: null }), metal = human.lod[0].find(mesh => mesh.userData.ring), p = new Vector3();
    human.setPose({});
    let left = 0, right = 0;
    for (let i = 0; i < metal.geometry.attributes.position.count; i++) {
      const { x } = metal.getVertexPosition(i, p).applyMatrix4(metal.matrixWorld);
      left = Math.max(left, x);
      right = Math.max(right, -x);
    }
    assert.ok(Math.min(left, right) > .0035 && Math.abs(left - right) < .0012, JSON.stringify(face) + ' ' + left + ' ' + right);
    human.dispose();
  }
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
    const all = [...human.plugins.values()].flatMap(hook => hook.mark ?? []), own = skinLayers(skinSurface(skin, human.skeleton), all), at = new Vector3(), { points } = skinOf(human, 0);
    if (person === people[0]) {
      // Each hole is dark in the picture, where the finished skin has it.
      const plan = planTiles(all), { texture: { image: { data, width } }, share } = paintTiles(own, plan, plan.width, 1);
      assert.ok(data.length <= 2 ** 21, data.length + ' bytes');
      for (const { close } of all) for (const { point } of close) {
        const { flat, near } = skinOf(human, 0), place = near(point, .006).map(face => [face, new Triangle(...face.corners).closestPointToPoint(point, new Vector3()).distanceTo(point)]).sort((a, b) => a[1] - b[1])[0][0], [u, v] = flat(place, point);
        const i = plan.parts.findIndex(({ x, y, z }) => Math.min(u - x, v - y) > 0 && Math.max(u - x, v - y) * z < 1);
        assert.ok(i >= 0, 'a tile has the hole');
        const { x, y, z } = plan.parts[i], cell = i % plan.side ** 2, on = (q, k) => Math.floor((q * z + k) * share * width), at = 2 * Math.floor(i / plan.side ** 2) * width * width + on(v - y, Math.floor(cell / plan.side)) * width + on(u - x, cell % plan.side);
        assert.ok(data[4 * at] > 134, 'dark at the hole: ' + data[4 * at]);
      }
    }
    for (const [id, { anchor, mark, rings }] of human.plugins) if (mark) {
      assert.ok(mark.holes.length, id);
      if (/helix_ring/.test(id)) assert.equal(mark.holes.length, 2, 'in at the front of the rim and out behind it');
      // One end is where the piece sits on the skin. The septum has its holes inside, and
      // the lips still close after they were painted.
      at.set(0, 0, 0);
      if (!/septum|navel|eyebrow/.test(id)) {
        const { ends } = anchor.levels[0];
        ends[0].ids.forEach((v, i) => at.addScaledVector(new Vector3().fromArray(points, 3 * v), ends[0].share[i]));
        assert.ok(mark.holes[0].point.distanceTo(at) < (/lip/.test(id) ? .002 : .0006), id + ' ' + JSON.stringify(person));
        at.set(0, 0, 0);
      }
      for (const { point, normal, foot } of mark.holes) {
        assert.ok(mark.spots.some(([x, y, z, reach]) => point.distanceTo(at.set(x, y, z)) < reach - .001 * (foot + 2.4)), id + ' lies in the painted part ' + JSON.stringify(person) + [...mark.spots.map(spot => 1000 * point.distanceTo(at.fromArray(spot)))]);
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
  // A short bar, clear of the skin over the eye, which the lid itself moves.
  const site = { position: a.clone().lerp(b, .5).add(new Vector3(.006, .0015, -.002)), normal: [0, 0, 1], tangent: a.clone().sub(b).normalize(), biteMm: 600 * a.distanceTo(b), bone: 'head' };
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
        const mesh = hook.anchor.object.children[0], [{ pivot, path, radius, wire: gauge }] = hook.rings, middle = mesh.localToWorld(new Vector3(...pivot).multiplyScalar(.001)), faces = [];
        for (let k = 0; k < index.length; k += 3) {
          const corners = [0, 1, 2].map(i => points[index[k + i]]);
          if (corners[0].distanceTo(middle) > .025) continue;
          const triangle = new Triangle(...corners);
          if (triangle.getArea() > 1e-13) faces.push({ triangle, normal: triangle.getNormal(new Vector3()) });
        }
        // The middle of the wire, from inside the flesh round to inside it again.
        const line = path.map(p => mesh.localToWorld(new Vector3(...p).multiplyScalar(.001))), wire = line.map(p => {
          let least = Infinity, side = 0;
          for (const { triangle, normal } of faces) {
            triangle.closestPointToPoint(p, closest);
            const d = closest.distanceTo(p), s = p.clone().sub(closest).dot(normal);
            if (d < least - 1e-7) [least, side] = [d, s];
            else if (d < least + 1e-7 && Math.abs(s) > Math.abs(side)) side = s;
          }
          if (id.includes('lip')) {
            // Closed lips overlap a little, so the nearest face may be one of the other lip. A
            // ray to the front leaves the flesh once more than it enters it, if it starts inside.
            const ray = new Ray(p, new Vector3(0, 0, 1).transformDirection(mesh.matrixWorld)), left = faces.reduce((sum, { triangle: { a, b, c }, normal }) => sum + (ray.intersectTriangle(a, b, c, false, closest) ? Math.sign(normal.dot(ray.direction)) : 0), 0);
            side = left > 0 ? -1 : 1;
          }
          return Math.sign(side) * least * 1000;
        });
        const out = wire.findIndex(d => d > 0), back = wire.findLastIndex(d => d > 0), label = [id.slice(12), JSON.stringify(person.face ?? {}), Object.keys(morphs)[0] ?? 'rest', (2 * radius) + ' mm'].join(' ');
        const deepest = Math.min(...wire.slice(out, back + 1)), way = [0];
        for (let i = 1; i < line.length; i++) way.push(way[i - 1] + 1000 * line[i].distanceTo(line[i - 1]));
        // From a gauge beyond the hole the wire is off the skin, up to where it goes back.
        const free = wire.filter((d, i) => way[i] > way[out] + 1.3 * gauge && way[i] < way[back] - 1.6 * gauge - (id.includes('lip') ? 1.5 : 0));
        t.diagnostic(label + ': ends ' + wire[0].toFixed(2) + ' ' + wire.at(-1).toFixed(2) + ', deepest between ' + deepest.toFixed(2) + ', free from ' + Math.min(...free).toFixed(2));
        // Neither end shows.
        if (!(wire[0] < -.3 && wire.at(-1) < -.3)) failed.push(label + ' ends ' + wire[0].toFixed(2) + ' ' + wire.at(-1).toFixed(2));
        // Between closed lips the wire presses into the upper one, out of sight.
        const most = id.includes('lip_ring') && !(morphs.jaw_open || morphs.expr_smile_duchenne) ? 1.1 : .5;
        if (deepest < -most) failed.push(label + ' ' + deepest.toFixed(2));
        if (most === .5 && Math.min(...free) < gauge / 2 - .05) failed.push(label + ' touches ' + Math.min(...free).toFixed(2));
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
