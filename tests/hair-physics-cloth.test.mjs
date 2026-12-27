// Moving hair against the triangles of the clothes, straps and packs under it.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MathUtils, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { walking } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers/hair-physics';
import { crossingTest } from './support/clearance.mjs';
import { outfits, relaxed } from './support/worn.mjs';

// Loose hair over the highest and sharpest things that people wear. Each figure
// goes through all the checks below.
const surfaces = {
  female: [['lob', 'hoodie', /^Garment_/], ['long_straight', 'backpack', /strap|canvas/], ['shoulder_layers', 'crossbody', /strap/]],
  male: [['long', 'hoodie', /^Garment_/], ['long', 'backpack', /strap|canvas/], ['shoulder_layers', 'scarf', /knit_scarf/]],
};
const turned = (yaw, pitch = 0, tilt = 0) => ({ joints: { ...relaxed, head: { yaw, pitch, tilt } } });
const nudged = by => ({ joints: { ...relaxed, shoulder_l: { abduct: 12 + 3 * by, raise: 4 * by }, shoulder_r: { abduct: 12 - 2 * by } } });
const hip = { raise: 90 }, knee = { flex: 90 };
const seated = (twist, lean) => ({ seat: true, surfaceY: .45, joints: { ...relaxed, hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee, spine: { twist, lean } } });

function wear(base, hair, look, pattern) {
  const human = assembleHuman(base, { hair, ...outfits[look], level: 'live', pose: { joints: relaxed } });
  const meshes = [...new Set(human.lod[0])], worn = meshes.filter(m => pattern.test(m.material.name)), strands = meshes.filter(m => m.userData.hair);
  const cards = strands.find(m => m.geometry.userData.guide && m.material.name.endsWith('_cards')), { count } = cards.geometry.attributes.position;
  assert.ok(worn.length && cards);
  const physics = createHairPhysics(human);
  const clear = label => {
    human.root.updateMatrixWorld(true);
    const hit = crossingTest(worn)(strands);
    if (hit) assert.fail(label + ': ' + hit.meshB.name + ' crosses ' + hit.meshA.material.name + ' at ' + hit.point.toArray().map(v => v.toFixed(3)));
  };
  // Every vertex of the cards that is not fixed to the head, thinned out.
  const p = new Vector3(), read = (step = 19) => {
    const out = new Float32Array(3 * Math.ceil(count / step));
    for (let i = 0; i < count; i += step) cards.getVertexPosition(i, p).toArray(out, 3 * i / step);
    return out;
  };
  return { human, physics, cards, clear, read };
}
const furthest = (a, b) => {
  let most = 0;
  for (let i = 0; i < a.length; i += 3) most = Math.max(most, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]));
  return most;
};

// A lock torn between the front and the back of a shoulder shows as a stripe of
// stretched hair. How far the rows of the cards come apart beyond their length:
// the most, and the share of rows that grow by more than half.
function torn(cards) {
  const { index, attributes: { position } } = cards.geometry, a = new Vector3(), b = new Vector3();
  const now = Array.from({ length: position.count }, (_, i) => cards.getVertexPosition(i, new Vector3()));
  let most = 0, open = 0;
  for (let k = 0; k < index.count; k++) {
    const i = index.getX(k), j = index.getX(k % 3 === 2 ? k - 2 : k + 1);
    const long = a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(position, j)), by = now[i].distanceTo(now[j]) - long;
    most = Math.max(most, by);
    if (by > Math.max(.004, .5 * long)) open++;
  }
  return { most, open: open / index.count };
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  let base;
  for (const [hair, look, pattern] of surfaces[file.split('_')[0]] ?? []) test(file + ' ' + hair + ' moves over the ' + look, async () => {
    base ??= await loadHuman(join(folder, file));
    const { human, physics, cards, clear, read } = wear(base, hair, look, pattern);
    const go = (pose, dt = 1 / 60) => { human.setPose(pose); physics.step(dt); };
    // Before the first step and in settled turns, a tilt and a nod no hair
    // pokes through the cloth and no lock is torn over the shoulder.
    clear('attached');
    for (const angles of [[50, 4], [-45], [-35, 20, 15]]) {
      human.setPose(turned(...angles));
      physics.settle();
      clear('settled at ' + angles);
      const { most, open } = torn(cards);
      assert.ok(most < .04 && open < .004, 'locks torn by ' + (1000 * most).toFixed(0) + ' mm, ' + (100 * open).toFixed(2) + ' % at ' + angles);
    }
    // Settled hair stays where it is.
    const still = read();
    go(turned(-35, 20, 15));
    assert.ok(furthest(read(), still) < 15e-5, 'the hair moves after settling');
    // Back through a full turn. Nothing passes through the cloth on the way, and
    // no lock jumps. Single hairs may, in a turn as fast as this.
    human.setPose(turned(50));
    physics.settle();
    let last = read(), before = last, kick = 0, share = 0;
    for (let i = 1; i <= 60; i++) {
      go(turned(50 - 95 * MathUtils.smootherstep(i, 0, 30)));
      const now = read();
      let kicked = 0;
      if (i > 1) for (let k = 0; k < now.length; k += 3) {
        // What a hair moves that its last step does not lead to. It may slow
        // down or stop, as a lock does that lands on the cloth.
        const step = [0, 1, 2].map(j => now[k + j] - last[k + j]), led = [0, 1, 2].map(j => last[k + j] - before[k + j]);
        const on = MathUtils.clamp((step[0] * led[0] + step[1] * led[1] + step[2] * led[2]) / (led[0] ** 2 + led[1] ** 2 + led[2] ** 2 || 1), 0, 1);
        const by = Math.hypot(...step.map((x, j) => x - on * led[j]));
        kick = Math.max(kick, by);
        if (by > .015) kicked++;
      }
      share = Math.max(share, 3 * kicked / now.length);
      [before, last] = [last, now];
      if (i === 12 || i === 20) clear('turning, frame ' + i);
    }
    assert.ok(kick < .025 && share < .002, (100 * share).toFixed(2) + ' % of the hair is kicked in a frame, by up to ' + (1000 * kick).toFixed(1) + ' mm');
    // Hair that rests on a shoulder rides along with small moves of the arms. It
    // neither jumps nor creeps off. One lock may slip off the edge of a pack.
    human.setPose(nudged(0));
    physics.settle();
    const lying = last = read();
    let jump = 0;
    for (let i = 1; i <= 120; i++) {
      go(nudged(Math.sin(i / 60 * 2 * Math.PI)));
      const now = read();
      jump = Math.max(jump, furthest(now, last));
      last = now;
    }
    for (let i = 0; i < 60; i++) go(nudged(0));
    const end = read();
    let off = 0;
    for (let k = 0; k < end.length; k += 3) if (Math.hypot(end[k] - lying[k], end[k + 1] - lying[k + 1], end[k + 2] - lying[k + 2]) > .015) off += 3 / end.length;
    assert.ok(jump < .006, 'resting hair jumps by ' + (1000 * jump).toFixed(1) + ' mm');
    assert.ok(off < (look === 'backpack' ? .1 : .001), (100 * off).toFixed(1) + ' % of the resting hair creeps off');
    // A pack is fitted to the back again in every pose.
    if (look === 'backpack') {
      for (let i = 1; i <= 40; i++) {
        const u = MathUtils.smootherstep(i, 0, 36);
        go(seated(20 * u, -10 * u));
        if (i === 20) clear('twisting on a seat');
      }
      clear('twisted on a seat');
    }
    if (look === 'backpack' || look === 'crossbody') {
      const walk = walking(human, { speed: 1.25 }), steps = Math.ceil(60 * walk.duration), dt = walk.duration / steps;
      walk.pose(0);
      physics.settle();
      last = read();
      for (let i = 1; i <= 2 * steps; i++) {
        walk.pose(i % steps * dt);
        physics.step(dt);
        const now = read(), moved = furthest(now, last);
        assert.ok(moved < .025, 'a lock jumps ' + (moved * 1000).toFixed(1) + ' mm at walking frame ' + i);
        last = now;
        if (i % Math.ceil(steps / 3) === 0 || i === steps) clear('walking, frame ' + i);
      }
    }
    physics.dispose();
    human.dispose();
  });
}
