// Moving hair against the surface of the cloth, straps and packs under it.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MathUtils, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers/hair-physics';
import { firstCrossing } from './support/clearance.mjs';
import { head, outfits, relaxed } from './support/worn.mjs';

const folder = process.env.HUMAN_BASES, files = (folder ? await readdir(folder) : []).filter(file => file.endsWith('_base.glb'));
// A loaded base is over 100 MB. Go through all checks of one before the next.
let loaded;
async function baseOf(file) {
  if (loaded?.file !== file) loaded = { file, base: await loadHuman(join(folder, file)) };
  return loaded.base;
}

// Check actual skinned vertices. A guide may slide smoothly while a
// corner of the card it carries switches sides of the backpack seam.
function turnOverStrap(human, physics, lengths) {
  function pose(i) {
    const turn = MathUtils.smootherstep(i, 66, 96), arm = { abduct: 12 }, elbow = { flex: 7 };
    return { surfaceY: 0, joints: { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow,
      head: { yaw: 50 * MathUtils.smootherstep(i, 12, 42) - 95 * turn, pitch: 4 * (1 - turn) } } };
  }
  human.setPose(pose(0));
  physics.settle();
  const p = new Vector3(), sample = lengths.filter(m => m.geometry.userData.guide).map(mesh => {
    const size = mesh.geometry.attributes.position.count * 3;
    return { mesh, last: new Float32Array(size), prior: new Float32Array(size) };
  });
  assert.ok(sample.length);
  let peak = 0;
  for (let i = 1; i <= 126; i++) {
    human.setPose(pose(i));
    physics.step(1 / 60);
    if (i < 65) continue;
    for (const { mesh, last, prior } of sample) {
      for (let j = 0; j < last.length; j += 3) {
        mesh.getVertexPosition(j / 3, p);
        if (i > 66) {
          const x = p.x - 2 * last[j] + prior[j];
          const y = p.y - 2 * last[j + 1] + prior[j + 1];
          const z = p.z - 2 * last[j + 2] + prior[j + 2];
          peak = Math.max(peak, x * x + y * y + z * z);
        }
        prior[j] = last[j]; prior[j + 1] = last[j + 1]; prior[j + 2] = last[j + 2];
        p.toArray(last, j);
      }
    }
  }
  // A contact may redirect a lock, but should never kick it halfway
  // across a skin cell in a single 60 Hz frame.
  assert.ok(Math.sqrt(peak) < .018, 'seam kick of ' + (Math.sqrt(peak) * 1000).toFixed(1) + ' mm/frame²');
}

// A capsule can miss a folded seam or the card between neighbouring
// guides. Compare triangles of the moving mesh with the worn surface.
const surfaces = [
  ['ponytail', 'blazer', /^Garment_/],
  ['long', 'blazer', /^Garment_/],
  ['lob', 'field_jacket', /^Garment_/],
  ['ponytail', 'field_jacket', /^Garment_/],
  ['long', 'hoodie', /^Garment_/],
  ['lob', 'hoodie', /^Garment_/],
  ['shoulder_layers', 'hoodie', /^Garment_/],
  ['shoulder_layers', 'scarf', /knit_scarf/],
  ['shoulder_layers', 'crossbody', /strap/],
  ['long', 'backpack', /strap|canvas/],
  ['long_straight', 'backpack', /strap|canvas/],
];

function assertWornSurfaceClear(human, label) {
  const meshes = [...new Set(human.lod[0])];
  const worn = meshes.filter(mesh => [mesh.material].flat().some(({ name }) => /^(Garment_|Accessory_)/.test(name)));
  const hair = meshes.filter(mesh => mesh.userData.hair);
  assert.ok(worn.length && hair.some(mesh => mesh.material.name.endsWith('_cards')));
  human.root.updateMatrixWorld(true);
  const hit = firstCrossing(worn, hair);
  if (hit) {
    const surface = hit.meshA.name || [hit.meshA.material].flat().map(({ name }) => name).join(', ');
    assert.fail(label + ': ' + hit.meshB.name + ' crosses ' + surface +
      ' at ' + hit.point.toArray().map(v => v.toFixed(3)));
  }
}

function backpackPose(seat, twist, lean) {
  const hip = { raise: 90 }, knee = { flex: 90 };
  const legs = seat ? { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } : {};
  return { seat, surfaceY: seat ? .45 : 0, joints: { ...relaxed, ...legs, spine: { twist, lean } } };
}

// A clear garment can still tear a ribbon where the head hands motion to
// the lengths. Inspect every edge, including those across the grain and
// those shared by two triangles on opposite sides of the binding boundary.
function checkStretch(mesh, label) {
  const { index, attributes: { position } } = mesh.geometry;
  const posed = Array.from({ length: position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  const a = new Vector3(), b = new Vector3();
  let largest = 0;
  for (let k = 0; k < index.count; k++) {
    const i = index.getX(k), j = index.getX(k % 3 === 2 ? k - 2 : k + 1);
    const rest = a.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix)
      .distanceTo(b.fromBufferAttribute(position, j).applyMatrix4(mesh.bindMatrix));
    if (rest > 1e-6) largest = Math.max(largest, posed[i].distanceTo(posed[j]) / rest);
  }
  assert.ok(largest > 0 && largest < 2.5, label + ' stretched an edge by ' + largest.toFixed(2) + ' times');
}

for (const file of files) {
  test(file + ' hair cards and backing clear the outer cloth', async t => {
    const base = await baseOf(file);
    for (const [hair, look, pattern] of surfaces) {
      await t.test(hair + ' over ' + look, () => {
        const outfit = outfits[look] ?? { wardrobe: ['field_jacket', 'cargo_pants', 'hiking_boot'] };
        const human = assembleHuman(base, { hair, ...outfit, quality: 'standard' });
        human.setPose({ joints: relaxed });
        const meshes = [...new Set(human.lod[0])];
        const worn = meshes.filter(m => pattern.test(m.material.name));
        const lengths = meshes.filter(m => m.userData.hair);
        assert.ok(worn.length && lengths.some(m => m.material.name.endsWith('_cards')));
        function clear(label) {
          human.root.updateMatrixWorld(true);
          const hit = firstCrossing(worn, lengths);
          if (hit) assert.fail(label + ': ' + hit.meshB.name + ' crosses ' + hit.meshA.material.name +
            ' at ' + hit.point.toArray().map(v => v.toFixed(3)));
        }
        // The tied tail should already hang behind the jacket before motion.
        if (hair === 'ponytail') {
          clear('styled');
          // A reversed collar normal can spin a lock through its own
          // centre. No ribbon edge in the middle of the tail should
          // traverse even the radius of the bundle in one span.
          const { index, attributes, userData } = lengths.find(m => m.geometry.userData.guide &&
            m.material.name.endsWith('_cards')).geometry;
          const { along } = userData.guide;
          for (let i = 0; i < index.count; i++) {
            const a = index.getX(i), b = index.getX(i % 3 === 2 ? i - 2 : i + 1);
            if (along[a] < .25 || along[a] > .8 || Math.abs(along[a] - along[b]) < .001) continue;
            const span = Math.abs(attributes.position.getX(a) - attributes.position.getX(b));
            assert.ok(span < .015, 'tail twisted across ' + span * 1000 + ' mm at ' + along[a]);
          }
        }
        const physics = createHairPhysics(human);
        try {
          // A still renderer can draw the attached mesh before the first tick.
          clear('attached');
          for (const [yaw, pitch, tilt] of [[0, 0, 0], [50, 4, 0], [-45, 0, 0], [0, 0, 16], [-35, 20, 15], [0, 20, 0]]) {
            human.setPose({ joints: { ...relaxed, head: { yaw, pitch, tilt } } });
            physics.settle();
            clear('settled at ' + [yaw, pitch, tilt]);
          }
          // An idle frame immediately after settling must not introduce a
          // second skin correction. Check the actual card tips as well as guides.
          const cards = lengths.find(m => m.material.name.endsWith('_cards'));
          const read = () => Array.from({ length: 32 }, (_, i) =>
            cards.getVertexPosition(Math.floor(i * cards.geometry.attributes.position.count / 32), new Vector3()));
          const settled = read();
          physics.step(1 / 60);
          assert.ok(read().every((p, i) => p.distanceTo(settled[i]) < .00015), 'hair moved after settling');
          // Catch a lock passing through the garment between two clear poses.
          for (let i = 1; i <= 30; i++) {
            human.setPose(head(50 * i / 30, 20 * (1 - i / 30)));
            physics.step(1 / 60);
            if (i % 10 === 0) clear('turn frame ' + i);
          }
          assert.ok(read().some((p, i) => p.distanceTo(settled[i]) > .01), 'hair failed to wake on a turn');
          if (look === 'backpack') turnOverStrap(human, physics, lengths);
        } finally {
          physics.dispose();
          human.dispose();
        }
      });
    }
  });

  test(file + ' long hair settles outside clothing at extreme head turns', async t => {
    const base = await baseOf(file);
    for (const look of ['blazer', 'hoodie', 'implant']) {
      await t.test(look, () => {
        const human = assembleHuman(base, { hair: 'long', ...outfits[look], quality: 'standard', pose: head(0) });
        const physics = createHairPhysics(human);
        try {
          for (const angle of [60, 65, 70, 75]) for (const yaw of [angle, -angle]) {
            human.setPose(head(yaw));
            physics.settle();
            assertWornSurfaceClear(human, 'settled at ' + yaw + '° yaw');
          }
        } finally {
          physics.dispose();
          human.dispose();
        }
      });
    }
  });

  test(file + ' long hair clears the refitted backpack while the spine moves', async t => {
    const base = await baseOf(file);
    for (const hair of ['long', 'long_straight']) {
      const recipe = { hair, ...outfits.backpack, quality: 'standard' };
      await t.test(hair + ' attaches clear of a backpack in a twisted seated pose', () => {
        const human = assembleHuman(base, { ...recipe, pose: backpackPose(true, 20, -10) });
        const physics = createHairPhysics(human);
        try {
          assertWornSurfaceClear(human, 'attached when seated with 20° twist and −10° lean');
          physics.step(1 / 60);
          assertWornSurfaceClear(human, 'first step when seated with 20° twist and −10° lean');
        } finally {
          physics.dispose();
          human.dispose();
        }
      });

      await t.test(hair, () => {
        const human = assembleHuman(base, recipe);
        const physics = createHairPhysics(human);
        try {
          for (const seat of [false, true]) {
            const path = seat ? [[20, 10], [-20, 10], [-20, -10], [20, -10], [0, 0]] : [[20, 0], [-20, 0], [0, 0]];
            const label = seat ? 'seated' : 'standing';
            human.setPose(backpackPose(seat, 0, 0));
            physics.settle();
            assertWornSurfaceClear(human, label + ' at rest');
            let twist = 0, lean = 0;
            for (const [nextTwist, nextLean] of path) {
              for (let frame = 1; frame <= 18; frame++) {
                const blend = MathUtils.smootherstep(frame, 0, 18);
                human.setPose(backpackPose(seat, MathUtils.lerp(twist, nextTwist, blend), MathUtils.lerp(lean, nextLean, blend)));
                physics.step(1 / 60);
                assertWornSurfaceClear(human, label + ' moving from ' + [twist, lean] + ' to ' + [nextTwist, nextLean] + ' frame ' + frame);
              }
              twist = nextTwist;
              lean = nextLean;
            }
          }
        } finally {
          physics.dispose();
          human.dispose();
        }
      });
    }
  });

  test(file + ' the crown and hanging cards stay joined through a reversal over cloth', async () => {
    const base = await baseOf(file);
    for (const [hair, outfit] of [['long', 'hoodie'], ['long_straight', 'backpack']]) {
      const arm = { abduct: 12 }, elbow = { flex: 7 };
      const pose = yaw => head(yaw, 0, { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow });
      const human = assembleHuman(base, { hair, ...outfits[outfit], pose: pose(0) });
      const physics = createHairPhysics(human);
      const cards = human.lod[0].find(m => m.geometry.userData.guide && m.material.name.endsWith('_cards'));
      physics.settle();
      let previous = 0;
      for (const yaw of [50, -45, 0]) {
        for (let i = 1; i <= 42; i++) {
          human.setPose(pose(MathUtils.lerp(previous, yaw, MathUtils.smootherstep(i, 0, 30))));
          physics.step(1 / 60);
          if (i === 18 || i === 42) checkStretch(cards, outfit + ' turning to ' + yaw);
        }
        previous = yaw;
      }
      physics.dispose();
      human.dispose();
    }
  });
}
