import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { CylinderGeometry, MeshStandardMaterial, Ray, Raycaster, SkinnedMesh, Uint16BufferAttribute, Float32BufferAttribute, Vector3 } from 'three';
import { assembleHuman, createHelperDriver, definePlugin } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { motionPanels } from '../src/shared/cloth.mjs';
import { handSkin, patch, patchPoint, poseSkin } from '../src/shared/hand-contact.mjs';
import { crossings, crossingTest, eachFace, firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { digitDepth } from './support/digits.mjs';
import { release } from './support/release.mjs';

const panel = (figure, kind) => motionPanels(figure).find(p => p.kind === kind && p.mesh.visible);
const at = bone => bone.getWorldPosition(new Vector3());

// A pose-only offset would be unchanged when the insert moves. Force a
// local contact after preparing the controller and check the wool follows.
test('a raised shirt front lifts the rolled lapels without moving the fastening', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['blazer', 'oxford_shirt'] });
  release(figure);
  const motion = createGarmentMotion(figure);
  const { mesh, data: { layers, belt, sy, throat } } = panel(figure, 'lapels');
  const wool = mesh.geometry.attributes.position, cotton = layers[0].geometry.attributes.position;
  const original = wool.array.slice();
  motion.settle();
  const rest = wool.array.slice();
  for (let i = 0; i < cotton.count; i++) {
    const height = (cotton.getY(i) - belt) / sy;
    if (height > throat + .05 && height < .36) cotton.setZ(i, cotton.getZ(i) + .014);
  }
  motion.step(1 / 60);
  let lift = 0;
  for (let i = 0; i < wool.count; i++) {
    const dz = wool.getZ(i) - rest[3 * i + 2];
    if (wool.getY(i) < belt + .12 * sy) assert.equal(dz, 0);
    lift = Math.max(lift, dz);
  }
  assert.ok(lift > .003 && lift < .014, 'local support ' + lift);
  motion.reset();
  assert.deepEqual(wool.array, original);
});

// A smock from the thigh to the shoulder, cut by someone else. Every triangle
// has corners of its own, and an index may join those in the same place.
function smock(rows, joined, top = Infinity) {
  const geometry = new CylinderGeometry(.2, .22, .8, 24, rows, true).translate(0, 1, 0).toNonIndexed(), { position } = geometry.attributes;
  const places = Array.from({ length: position.count }, (_, i) => [0, 1, 2].map(a => position.getComponent(i, a).toFixed(5)).join());
  const low = k => [0, 1, 2].every(n => position.getY(k - k % 3 + n) < top);
  if (joined) geometry.setIndex(places.map(place => places.indexOf(place)).filter((_, k) => low(k)));
  const original = position.array.slice();
  const plugin = definePlugin({ id: 'smock', install({ figure, addMesh }) {
    const pelvis = figure.skeleton.bones.indexOf(figure.bones.pelvis), each = value => Array.from({ length: 4 * position.count }, (_, k) => k % 4 ? 0 : value);
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(each(pelvis), 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(each(1), 4));
    addMesh(new SkinnedMesh(geometry, new MeshStandardMaterial({ name: 'Garment_outerwear' })));
  } });
  const figure = assembleHuman(syntheticHuman(), {}, { plugins: [plugin] });
  release(figure);
  figure.setPose({ joints: { hip_l: { raise: 80 }, hip_r: { raise: 80 } } });
  const moved = position.array.map((v, i) => v - original[i]);
  assert.ok(moved.every(Number.isFinite));
  return moved;
}

test('a custom coat without an index clears the lap like one with joined corners', () => {
  const joined = smock(16, true), loose = smock(16, false);
  assert.ok(joined.some(d => Math.abs(d) > .01), 'the lap lifts the smock');
  assert.ok(loose.every((d, i) => Math.abs(d - joined[i]) < 1e-6));
});

test('a custom coat may have no rows between the hem and the shoulder', () => {
  assert.ok(smock(1, true).every(d => !d));
  // Only a narrow band at the hem is left to hang a net from.
  smock(40, true, .63);
});

const stride = r => ({ joints: {
  hip_l: { raise: r }, hip_r: { raise: -.45 * r }, knee_l: { flex: .5 * r }, knee_r: { flex: .9 * r },
  shoulder_l: { abduct: 19, raise: -14 }, shoulder_r: { abduct: 19, raise: 22 }, elbow_r: { flex: 24 },
} });

function separated(a, b, label) {
  const hit = firstCrossing(a, b);
  if (hit) assert.fail(label + ' at ' + hit.point.toArray());
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  const base = await loadHuman(join(folder, file));
  test(file + ' both hands work the blazer button and the fronts stay open through a seat', () => {
    const figure = assembleHuman(base, { wardrobe: ['blazer', 'oxford_shirt', 'chinos'], level: 'live' });
    release(figure);
    const motion = createGarmentMotion(figure);
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      figure.setPose({});
      const shapes = () => meshes.map(m => m.geometry.attributes.position.array.slice()), untouched = shapes();
      motion.settle();
      const { mesh, data: { layers, forepart, closure } } = panel(figure, 'lapels');
      const { first, rows, cols } = forepart, button = closure.buttons.at(-1);
      const world = id => mesh.localToWorld(mesh.getVertexPosition(id, new Vector3()));
      const closed = world(button.anchor);
      // Bent far over the lap, a closed jacket folds in deeper than the shirt
      // lies under it. So the part that only an open one shows is not drawn.
      const { geometry: linen } = layers[0], { position: cotton } = linen.attributes;
      const below = () => linen.index.array.some(i => Math.abs(cotton.getX(i)) < .06 && cotton.getY(i) < button.pivot.y - .02);
      assert.ok(!below(), 'a part of the shirt that nobody sees is drawn');
      // The fronts are sewn to the quarters below them, a lap of wool apart.
      const tail = panel(figure, 'tails');
      const sewn = () => Array.from({ length: cols + 1 }, (_, k) =>
        tail.mesh.localToWorld(tail.mesh.getVertexPosition(tail.data.forepart.first + k, new Vector3())).distanceTo(world(first + k)));
      const lapped = sewn();
      const hands = ['l', 'r'].map(s => figure.bones['index_03_' + s]);
      const resting = hands.map(at);
      for (const time of [.29, .32, .40, .45, .46, .47, .51, .55, .63, .73]) {
        const { eye, horn, hand } = motion.unbutton(time);
        const hit = firstCrossing([mesh], [mesh], {
          includeA: (_, ids) => ids.every(i => i >= first && i < first + (cols + 1) * (rows + 1))
            || ids.every(i => i >= button.eye && i < button.first),
          includeB: (_, ids) => ids.every(i => i >= button.first && i < button.end),
        });
        assert.ok(!hit, 'button caught in wool at ' + time);
        if (time === .40) assert.ok(horn.z > eye.z + .005);
        if (time === .51) assert.ok(horn.z < eye.z - .005);
        for (const [i, tip] of hands.entries()) {
          const steady = hand === (i ? -1 : 1);
          // One hand pinches the edge above the eye, clear of the other.
          const away = at(tip).distanceTo(steady ? eye : horn);
          assert.ok(away < (steady ? .075 : .05), `a hand is ${(100 * away).toFixed(1)} cm from its target at ${time}`);
        }
        if (!level && [.29, .40, .55, .73].includes(time)) for (const side of ['left', 'right']) {
          const { depth, pair } = digitDepth(figure.skeleton, side);
          assert.ok(depth < .0005, `${side} ${pair} by ${depth} at ${time}`);
        }
      }
      // As soon as the fronts part, the shirt is what shows between them.
      const body = meshes.find(m => m.uuid === mesh.userData.coatInsert), ray = new Ray(new Vector3(), new Vector3(0, 0, -1)), spot = new Vector3();
      for (const time of [.62, .66]) {
        motion.unbutton(time);
        assert.ok(below(), 'the open front shows no shirt below the button at ' + time);
        const hits = [mesh, ...layers.slice(0, 1), body].map(m => {
          const near = [], found = new Map();
          eachFace(m, face => { if (face.some(p => p.z > 0 && Math.abs(p.x) < .06 && Math.abs(p.y - closed.y - .10) < .08)) near.push(face.map(p => p.clone())); });
          for (let x = -.04; x <= .04; x += .004) for (let y = .05; y < .16; y += .01) {
            ray.origin.set(x, closed.y + y, .6);
            for (const face of near) if (ray.intersectTriangle(...face, false, spot)) found.set(x + ' ' + y, Math.max(spot.z, found.get(x + ' ' + y) ?? -Infinity));
          }
          return found;
        });
        let parted = 0;
        for (const [key, z] of hits[1]) if (!hits[0].has(key)) {
          parted++;
          assert.ok(!(hits[2].get(key) > z), `the coat shows between its fronts at ${time}, ${key}`);
        }
        assert.ok(parted, 'the fronts have not parted at ' + time);
      }
      // Half open and open, they come no further apart.
      for (const time of [.45, .62, 1]) {
        motion.unbutton(time);
        assert.ok(sewn().every((d, k) => d < lapped[k] + .001), 'the front tore from its quarter at ' + time);
      }
      // Between the open fronts the shirt runs down into the trousers. It may
      // stand over the waistband a little, not end above it like a shelf, and
      // no other cloth of the coat runs across.
      const waist = closed.y, seen = new Ray(new Vector3(), new Vector3(0, 0, -1)), hit = new Vector3(), faces = [];
      for (const m of meshes) if (m.visible && /^(Garment_|Human_skin)/.test(m.material.name)) eachFace(m, face => {
        if (face.some(p => p.z > 0 && Math.abs(p.x) < .03 && p.y < waist + .06 && p.y > waist - .20)) faces.push([m, face.map(p => p.clone())]);
      });
      for (const x of [-.015, 0, .015]) for (let y = waist + .02, above = null; ; y -= .002) {
        seen.origin.set(x, y, .6);
        let first, z = -Infinity;
        for (const [m, face] of faces) if (seen.intersectTriangle(...face, false, hit) && hit.z > z) [first, z] = [m, hit.z];
        assert.ok(y > waist - .16 && first && first.material.name !== 'Human_skin', 'no shirt or trousers at ' + y);
        if (first.material.name === 'Garment_bottom') {
          assert.ok(above !== null && above - z < .010, `the shirt ends ${(1000 * (above - z)).toFixed(1)} mm in front of the waistband`);
          break;
        }
        assert.ok(layers.includes(first), 'the coat runs across the opening at ' + y);
        above = z;
      }
      // Each front ends on its quarter, in one line from the lapel to the hem.
      const { data: { edges, forepart: lap }, mesh: { geometry: { attributes: { position: p } } } } = tail;
      const strip = mesh.geometry.attributes.position, corner = (position, i) => new Vector3().fromBufferAttribute(position, i);
      for (const end of [corner(strip, closure.facing), corner(p, lap.first + lap.rows * (lap.cols + 1))]) {
        const line = edges.filter((_, k) => !(k % 2)).map(i => corner(p, i)).filter(e => e.x * end.x > 0);
        const [next] = line.sort((a, b) => Math.abs(a.y - end.y) - Math.abs(b.y - end.y));
        assert.ok(Math.abs(next.z - end.z) < .004 && Math.abs(next.x - end.x) < .006, 'a step in the front edge ' + end.sub(next).toArray());
      }
      const seated = { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } };
      for (const joints of [seated, {}]) {
        figure.setPose({ joints });
        motion.settle();
        motion.step(1 / 60);
        const horn = world(button.anchor), eye = world(button.eye);
        assert.ok(Math.abs(horn.x - eye.x) > .10, 'pose change fastened the blazer');
        const ray = new Raycaster(new Vector3(0, horn.y, .5), new Vector3(0, 0, -1));
        const [front] = ray.intersectObjects(meshes.filter(m => m.material.name.startsWith('Garment_')), false);
        assert.ok(layers.includes(front?.object), 'Oxford hidden behind a closed front');
      }
      const { horn, eye } = motion.fasten(.5);
      assert.ok(horn.z < eye.z);
      motion.fasten(1);
      assert.ok(world(button.anchor).distanceTo(closed) < .0001);
      for (const [i, tip] of hands.entries()) assert.ok(at(tip).distanceTo(resting[i]) < .0001);
      // Nothing of the open coat stays behind in the cloth.
      motion.reset();
      assert.ok(!below(), 'the shirt is still drawn under the fastened jacket');
      for (const [m, shape] of shapes().entries()) assert.deepEqual(shape, untouched[m], meshes[m].material.name + ' is not as it was');
    }
  });

  // Hands that hover beside a button that turns by itself look like a mime.
  test(file + ' fingers hold the button until it is through, and the edge until the fronts are open', () => {
    const figure = assembleHuman(base, { wardrobe: ['blazer', 'oxford_shirt', 'chinos'], level: 'live' });
    release(figure);
    const motion = createGarmentMotion(figure), skin = figure.lod[0].find(m => m.material.name === 'Human_skin'), { skinIndex, skinWeight } = skin.geometry.attributes;
    const { mesh, data: { forepart: { first, rows, cols }, closure } } = panel(figure, 'lapels'), button = closure.buttons.at(-1);
    const world = (m, i) => m.localToWorld(m.getVertexPosition(i, new Vector3()));
    const tips = Object.fromEntries(['thumb', 'index'].flatMap(digit => ['l', 'r'].map(s => {
      const bone = figure.skeleton.bones.indexOf(figure.bones[digit + '_03_' + s]);
      return [digit + s, Array.from({ length: skinIndex.count }, (_, i) => i).filter(i => [0, 1, 2, 3].some(k => skinIndex.getComponent(i, k) === bone && skinWeight.getComponent(i, k) > .4))];
    })));
    for (const time of [.27, .33, .40, .47, .53, .62, .70, .76]) {
      const { hand } = motion.unbutton(time), [helper, other] = hand > 0 ? ['l', 'r'] : ['r', 'l'];
      const disc = Array.from({ length: button.end - button.disc }, (_, i) => world(mesh, button.disc + i));
      if (time < .54 || time > .75) for (const digit of ['thumb', 'index']) {
        const gap = tips[digit + other].reduce((least, i) => { const p = world(skin, i); return disc.reduce((near, q) => Math.min(near, p.distanceTo(q)), least); }, Infinity);
        assert.ok(gap < .002, `${digit} ${(1000 * gap).toFixed(1)} mm from the button at ${time}`);
      }
      // The cloth lies between the pads of the hand that holds it.
      const side = helper === 'l' ? 'left' : 'right', held = handSkin(figure.skeleton, side);
      poseSkin(held, held.model.measure());
      const [thumb, index] = ['thumb', 'index'].map(digit => figure.bones['hand_' + helper].localToWorld(patchPoint(held, patch(held, digit + '.pad')).clone()));
      const ray = new Ray(thumb, index.clone().sub(thumb).normalize()), spot = new Vector3();
      let between = false;
      eachFace(mesh, (face, box, ids) => {
        if (ids.every(i => i >= first && i < first + (cols + 1) * (rows + 1)) && ray.intersectTriangle(...face, false, spot) && spot.distanceTo(thumb) < thumb.distanceTo(index)) between = true;
      });
      assert.ok(between && thumb.distanceTo(index) < .010, `the edge is not held at ${time}`);
    }
  });

  for (const coat of ['blazer', 'peacoat']) {
    test(file + ' ' + coat + ' keeps the fastening above the underlap and below the roll', () => {
      const figure = assembleHuman(base, { wardrobe: [coat, 'oxford_shirt', 'chinos'], level: 'live' });
      release(figure);
      const motion = createGarmentMotion(figure);
      for (const [level, meshes] of figure.lod.entries()) {
        figure.setLOD(level);
        let facing;
        const { mesh, data: { forepart, panels } } = panel(figure, 'lapels');
        const { mesh: tail, data: { forepart: lower } } = panel(figure, 'tails');
        const shell = meshes.find(m => m.uuid === mesh.userData.coatInsert);
        const onFace = (ids, { first, cols, rows }) =>
          ids.every(i => i >= first && i < first + (cols + 1) * (rows + 1));
        const seat = (raise, flex, lean) => ({
          hip_l: { raise, abduct: 8 }, hip_r: { raise, abduct: 8 },
          knee_l: { flex }, knee_r: { flex }, spine: { lean },
        });
        const reach = { shoulder_l: { raise: 60, abduct: 20 }, elbow_l: { flex: 61 } };
        for (const joints of [{}, reach, seat(90, 90, 0), seat(100, 110, 13)]) {
          figure.setPose({ joints });
          motion.settle();
          const hit = firstCrossing([mesh], [shell, mesh], {
            includeA: (_, ids) => onFace(ids, forepart),
            includeB: (m, ids) => m === shell || panels.some(leaf => onFace(ids, leaf)),
          });
          assert.ok(!hit, 'forepart crossing at LOD' + level + ' ' + hit?.point.toArray());
          // On a horizontal lap, a depth offset along the standing
          // front no longer separates the two layers below the waist.
          const lap = firstCrossing([tail], [tail], {
            includeA: (_, ids) => onFace(ids, lower),
            includeB: (_, ids) => ids.every(i => i < lower.first),
          });
          assert.ok(!lap, 'lower overlap crossing at LOD' + level + ' ' + lap?.point.toArray());
          if (joints.hip_l) {
            separated([tail], meshes.filter(m => m.material.name === 'Garment_bottom'), 'coat against lap');
          }

          // An overlap entirely buried under the shell also passes the
          // crossing test. Probe the actual depth at both button rows, square
          // to the cloth, since the lower row may lie flat on the lap or fold
          // over the crease of the hip, whose tip takes two rows. The first pose
          // stands, which tells the face of the cloth from its back.
          const { first, cols, rows } = forepart;
          const world = id => mesh.localToWorld(mesh.getVertexPosition(id, new Vector3()));
          for (const y of [.15, .38]) for (const x of [.25, .6, .9]) {
            const id = first + Math.round(y * rows) * (cols + 1) + Math.round(x * cols);
            const p = world(id), across = world(id + 1).sub(world(id - 1));
            const inward = across.cross(world(id + 2 * (cols + 1)).sub(world(id - 2 * (cols + 1)))).normalize();
            facing ??= Math.sign(inward.z);
            const ray = new Raycaster(p, inward.multiplyScalar(-facing));
            const [inner] = ray.intersectObject(shell, false);
            assert.ok(inner?.distance > .0003 && inner.distance < .012, 'unseated overlap at ' + p.toArray());
          }
        }
      }
    });
  }

  for (const top of ['cable_sweater', 'oxford_shirt']) {
    test(file + ' ' + top + ' leaves the beads free without drawing up the other cuff', () => {
      const figure = assembleHuman(base, {
        level: 'live', wardrobe: [top], accessories: [{ id: 'beaded_bracelet', socket: 'wrist_l' }],
      });
      release(figure);
      const motion = createGarmentMotion(figure);
      const beads = figure.socket('wrist_l').children.filter(m => m.isMesh);
      assert.ok(beads.length);
      for (const [level, meshes] of figure.lod.entries()) {
        figure.setLOD(level);
        const sleeves = meshes.filter(m => m.material.name === 'Garment_top');
        for (const joints of [{}, { shoulder_l: { raise: 45, twist: -30 }, elbow_l: { flex: 95 } }]) {
          figure.setPose({ joints });
          const crosses = crossingTest(beads);
          assert.ok(!crosses(sleeves), 'beads through the cuff at level ' + level);
          motion.settle();
          assert.ok(!crosses(sleeves), 'beads through the settled cuff at level ' + level);
        }
        const wrist = at(figure.bones.hand_r), axis = wrist.clone().sub(at(figure.bones.lowerarm_r)).normalize();
        const p = new Vector3();
        let edge = -Infinity;
        for (const mesh of sleeves) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
          mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(wrist);
          if (p.length() < .06) edge = Math.max(edge, p.dot(axis));
        }
        assert.ok(edge > -.02, 'bare cuff pulled back at level ' + level);
      }
    });
  }

  for (const [top, side] of [['oxford_shirt', 'r'], ['blazer', 'l'], ['peacoat', 'r']]) {
    test(file + ' ' + top + ' clears a sports watch at rest and on a reach', () => {
      const socket = 'wrist_' + side;
      const figure = assembleHuman(base, {
        wardrobe: top === 'oxford_shirt' ? [top] : [top, 'oxford_shirt'],
        accessories: [{ id: 'multisport_watch', socket }], level: 'live',
      });
      release(figure);
      const motion = createGarmentMotion(figure);
      const watch = figure.socket(socket).children.filter(o => o.isMesh);
      assert.ok(watch.length);
      for (const [level, meshes] of figure.lod.entries()) {
        figure.setLOD(level);
        const clothes = meshes.filter(m => m.material.name.startsWith('Garment_'));
        for (const raise of [0, 60, 125]) {
          figure.setPose({ joints: { ['shoulder_' + side]: { raise, abduct: 20 },
            ['elbow_' + side]: { flex: raise ? 72 : 0 } } });
          const check = crossingTest(watch);
          assert.ok(!check(clothes), 'watch through the fitted cuff');
          motion.step(1 / 60);
          assert.ok(!check(clothes), 'watch through the moving cuff');
          if (top === 'oxford_shirt') continue;
          const { mesh, data: { layers, panels, belt, sy, throat } } = panel(figure, 'lapels');
          const { position } = mesh.geometry.attributes;
          // The returns turn under the shirt. Only test the visible face
          // of the wool above the crossing of the two break lines.
          const outer = (_, ids) => panels.some(({ first, rows, cols }) => ids.every(i =>
            i >= first && i < first + (rows + 1) * (cols + 1) && position.getY(i) > belt + sy * (throat + .035)));
          assert.ok(!crossingTest(layers)([mesh], outer), 'shirt through wool on reach ' + raise);
        }
      }
    });
  }

  for (const skirt of ['a_line_skirt', 'maxi_skirt']) {
    test(file + ' ' + skirt + ' spans both legs clear of the coat and shoes on long strides', () => {
      const layers = skirt === 'maxi_skirt' ? ['peacoat', skirt] : [skirt, 'peacoat'];
      const figure = assembleHuman(base, { wardrobe: [...layers, 'derby'], level: 'live' });
      release(figure);
      const motion = createGarmentMotion(figure);
      for (const [level, meshes] of figure.lod.entries()) {
        figure.setLOD(level);
        const { mesh, data: { cloth, fit } } = panel(figure, 'skirt');
        const coat = panel(figure, 'tails').mesh;
        const feet = meshes.filter(m => m.material.name === 'Garment_feet');
        const skin = meshes.find(m => m.material.name === 'Human_skin');
        assert.ok(feet.length && skin);
        const hem = cloth.filter(v => v.d > fit.length - .02);
        const p = new Vector3();
        for (const r of [25, 45, 55, 60]) {
          figure.setPose(stride(r));
          const fitted = mesh.geometry.attributes.position.array.slice();
          motion.settle();
          const test = crossingTest([mesh]);
          const hit = test([...feet, skin, coat]);
          if (hit) assert.fail(r + ' degrees, ' + hit.meshB.material.name + ' at ' + hit.point.toArray());
          if (r === 45) {
            const knee = at(figure.bones.calf_l).applyMatrix4(mesh.bindMatrixInverse);
            let front = -Infinity, highest = -Infinity;
            for (const { id } of hem) {
              mesh.getVertexPosition(id, p);
              if (p.z > knee.z) highest = Math.max(highest, p.y);
              front = Math.max(front, p.z);
            }
            assert.ok(front > knee.z + .08 && highest < knee.y - .068, 'the hem should hang below the advancing knee');
          }
          figure.setPose(stride(r));
          assert.deepEqual(mesh.geometry.attributes.position.array, fitted);
        }
      }
    });
  }

  test(file + ' the skirt follows a translated walk under the lining', () => {
    const figure = assembleHuman(base, { wardrobe: ['peacoat', 'maxi_skirt', 'derby'] });
    release(figure);
    const motion = createGarmentMotion(figure), helpers = createHelperDriver(figure);
    const { skeleton } = figure;
    figure.setLOD(1);
    const { mesh } = panel(figure, 'skirt'), coat = panel(figure, 'tails').mesh;
    const positions = mesh.geometry.attributes.position.array;
    let reference;
    for (const x of [0, 4]) {
      const plan = planFootsteps({ skeleton, startPos: { x, z: 0 }, targetPos: { x, z: 5 }, speed: 1.35 });
      const start = plan.steps[4].land, cycle = plan.steps[6].land - start;
      for (let i = 0; i <= 5; i++) {
        figure.setPose({ surfaceY: 0 });
        evaluateLocomotionPose(skeleton, plan, start + cycle * i / 16);
        helpers();
        if (i) motion.step(cycle / 16);
        else motion.settle();
        if (!x) {
          reference = positions.slice();
          break;
        }
        // Translation is already in the skeleton. Applying any part
        // of it again to the bind-space hem pulls the skirt sideways.
        if (!i) assert.ok(positions.every((p, k) => Math.abs(p - reference[k]) < 1e-5));
        assert.ok(positions.every(Number.isFinite));
        separated([mesh], [coat], 'skirt through the lining at step ' + i);
      }
    }
  });

  const build = file === 'female_base.glb' ? 'soft' : 'muscular';
  test(file + ' trousers stay behind a walking coat', () => {
    const figure = assembleHuman(base, { build, wardrobe: ['peacoat', 'chinos'], level: 'live' });
    release(figure);
    const motion = createGarmentMotion(figure), { skeleton } = figure;
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      figure.setPose({});
      const trousers = meshes.filter(m => m.material.name === 'Garment_bottom');
      const { mesh: coat } = panel(figure, 'tails'), cut = coat.geometry.attributes.position.array.slice();
      // The turned hem folds round its own edge. The cloth starts above it.
      const hem = cut.reduce((low, y, i) => i % 3 === 1 ? Math.min(low, y) : low, Infinity) + .03;
      const plan = planFootsteps({ skeleton, targetPos: { x: .6, z: 3 } }), start = plan.steps[2].land;
      const dt = (plan.steps[4].land - start) / 48;
      for (let i = -6; i <= 48; i++) {
        evaluateLocomotionPose(skeleton, plan, start + i * dt);
        motion.step(dt);
        if (i < 0 || i % 12) continue;
        const hit = firstCrossing(trousers, [coat], { includeB: (_, ids) => ids.every(v => cut[3 * v + 1] > hem) });
        assert.ok(!hit, 'trousers through LOD' + level + ' at step ' + i + ' ' + hit?.point.toArray());
      }
    }
  });

  test(file + ' the hem of a walking coat rides over the creases of wide trousers', () => {
    const figure = assembleHuman(base, { build: 'broad', wardrobe: ['oxford_shirt', 'peacoat', 'wide_leg_trousers'], level: 'live' });
    release(figure);
    figure.setLOD(1);
    const trousers = figure.lod[1].filter(m => m.material.name === 'Garment_bottom'), coat = panel(figure, 'tails').mesh;
    const motion = createGarmentMotion(figure), { skeleton } = figure;
    const plan = planFootsteps({ skeleton, targetPos: { x: .6, z: 3 } }), start = plan.steps[2].land, dt = (plan.steps[4].land - start) / 20;
    for (let i = 0; i < 20; i++) {
      evaluateLocomotionPose(skeleton, plan, start + i * dt);
      motion.step(dt);
      if (i % 4 > 1) continue;
      const hit = firstCrossing(trousers, [coat]);
      assert.ok(!hit, 'crease through the hem at step ' + i + ' ' + hit?.point.toArray());
    }
  });
  test(file + ' a seated coat depends on the pose alone', () => {
    const seated = { joints: { hip_l: { raise: 90 }, hip_r: { raise: 86 }, knee_l: { flex: 90 }, knee_r: { flex: 88 } } };
    const [first, second] = [[seated], [{}, stride(30), seated]].map(poses => {
      const figure = assembleHuman(base, { wardrobe: ['peacoat', 'oxford_shirt', 'jeans'], pose: poses[0] });
      release(figure);
      for (const pose of poses) figure.setPose(pose);
      return panel(figure, 'tails').mesh.geometry.attributes.position.array;
    });
    assert.deepEqual(first, second);
  });

  if (file === 'female_base.glb') test('the coat covers the widest hip of the soft build', () => {
    const figure = assembleHuman(base, { build: 'soft', wardrobe: ['peacoat', 'trousers'] });
    release(figure);
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      const trousers = meshes.filter(m => m.material.name === 'Garment_bottom');
      assert.ok(trousers.length);
      const skin = meshes.filter(m => m.material.name === 'Human_skin');
      const arms = { shoulder_l: { abduct: 13 }, shoulder_r: { abduct: 13 } };
      const hip = { raise: 100, abduct: 8 }, knee = { flex: 110 };
      // Free arms come to rest on the lap.
      const seated = { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee };
      for (const pose of [{}, { joints: arms }, { seat: true, surfaceY: .45, joints: seated }]) {
        figure.setPose(pose);
        const { mesh: coat } = panel(figure, 'tails');
        separated(trousers, [coat], 'trousers through coat');
        // A hand at rest presses a little into the wool.
        const hand = Math.max(0, ...crossings(skin, [coat]).map(hit => hit.depth));
        assert.ok(hand < (pose.seat ? .002 : 1e-6), 'hand ' + hand + ' through coat at LOD' + level);
      }
    }
  });
}
