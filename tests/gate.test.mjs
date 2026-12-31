import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { fitPerson } from 'parametric-human/population/bodies';
import { createGateProps } from 'parametric-human/props/gate';
import { evaluateLocomotionPose } from 'parametric-human/solvers';
import { createGateTap } from 'parametric-human/solvers/gate';
import { places, posing, smooth, touching } from './support/continuity.mjs';

const folder = process.env.HUMAN_BASES, p = new Vector3();
const clothes = { female: ['oxford_shirt', 'chinos', 'penny_loafer'], male: ['hoodie', 'jeans', 'derby'] };

// Every drawn vertex of the figure and what it holds, in the frame of the gate.
function drawn(human, gate, visit) {
  const inward = gate.matrixWorld.clone().invert();
  for (const mesh of [...human.lod[0]].filter(mesh => mesh.visible && mesh.isSkinnedMesh)) {
    const { count } = mesh.geometry.attributes.position;
    for (let i = 0; i < count; i += 2) visit(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(inward), mesh);
  }
}
// The gap between the lowest vertex of the device and the reader, measured anew.
function gapOf(device, { reader, normal }) {
  let gap = Infinity;
  device.traverse(o => {
    const vertices = o.geometry?.attributes.position;
    for (let i = 0; vertices && i < vertices.count; i++) gap = Math.min(gap, p.fromBufferAttribute(vertices, i).applyMatrix4(o.matrixWorld).sub(reader).dot(normal));
  });
  return gap;
}

for (const family of ['female', 'male']) test(family + ' taps on the way through a gate', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: clothes[family] }), helpers = createHelperDriver(human);
  t.after(() => human.dispose());
  const cases = family === 'female' ? [['card', 'right', 'right', 0], ['phone', 'right', 'left', 0], ['watch', 'left', 'left', 0], ['card', 'left', 'right', .4]]
    : [['phone', 'right', 'right', 0], ['watch', 'right', 'right', .3], ['card', 'left', 'left', 0]];
  for (const [i, [mode, side, hand, pause]] of cases.entries()) {
    const label = [family, mode, 'reader', side, 'hand', hand, 'pause', pause].join(' ');
    const props = createGateProps({ mode, side }), motion = createGateTap(human, { props, hand, pause, yaw: .4 * i, position: [i, 0, .3] });
    const show = time => { const frame = motion.sample(time); helpers(); human.root.updateMatrixWorld(true); motion.gate.updateMatrixWorld(true); return frame; };
    const { reach, touch, leave, swing, open, pass } = motion.events;

    // A device that floats or sinks into the reader, and a light that is on too soon.
    for (const u of [0, .3, .7, 1]) {
      const frame = show(touch + u * (leave - touch)), gap = gapOf(motion.device, frame);
      assert.ok(frame.contact && Math.abs(gap - frame.gap) < 1e-4, `${label}: gap ${gap}`);
    }
    assert.ok(!show(touch).active && show(leave + .1).active, label + ': the light does not answer the tap');

    // Feet that slide while the hand is busy, or a hand-over that is not the walk itself.
    const bare = time => { human.setPose({}); evaluateLocomotionPose(human.skeleton, motion.walk, time); human.root.updateMatrixWorld(true); return places(human); };
    if (!pause) for (const time of [reach - .05, touch, (touch + leave) / 2, leave + .2, swing + .02]) {
      show(time);
      const now = places(human), then = bare(time), free = time < reach || time > swing;
      // Between the cabinets the arms are tucked in, the one with the device after the tap. The fingers keep hold of the device.
      const tucked = new RegExp('^(upperarm|lowerarm|hand)_' + (time > leave ? '[lr]' : hand === 'left' ? 'r' : 'l'));
      for (const name of Object.keys(now)) if (free ? !tucked.test(name) && !/^(index|thumb|middle|head)/.test(name) : /^(foot|ball)_/.test(name) && !/turn/.test(name) && !(name.startsWith('ball')))
        assert.ok(new Vector3(...then[name].toArray?.() ?? then[name]).distanceTo(new Vector3(...now[name].toArray?.() ?? now[name])) < 1e-3, `${label}: ${name} leaves the walk at ${time}`);
    }

    // A sleeve, a hand or a hip that goes through a cabinet, and a body in a closed wing.
    for (let time = reach; time <= Math.min(motion.duration, pass + .3); time += .12) {
      const frame = show(time);
      let deepest = 0, where;
      drawn(human, motion.gate, (q, mesh) => {
        for (const [low, high] of props.solids) {
          const depth = Math.min(q.x - low[0], high[0] - q.x, q.y - low[1], high[1] - q.y, q.z - low[2], high[2] - q.z);
          if (depth > deepest) { deepest = depth; where = mesh.material.name; }
        }
        if (frame.open < .98 && time < open && q.y > .3 && q.y < .85) assert.ok(q.z < props.wings, `${label}: walks through the closed wings at ${time.toFixed(2)}`);
      });
      assert.ok(deepest < .012, `${label}: ${where} is ${(deepest * 1e3).toFixed(0)} mm inside a cabinet at ${time.toFixed(2)}`);
    }

    // The same second in any order, no jumps, no hand faster than a hand.
    if (i < 2) smooth(label, posing(human)(motion.sample), { from: Math.max(0, reach - .1), to: Math.min(motion.duration, swing + .1), step: 1 / 24, ...touching, fastest: 6 });
    motion.dispose();
  }
  const props = createGateProps({ mode: 'card', height: 1.3, lane: 1.2 });
  assert.throws(() => createGateTap(human, { props, hand: 'left' }), /cannot lay this card/);
  props.dispose();
});

// Arms of the broad that go through the cabinets, readers that are too low for the tall, and a hand that swings into the cabinet after the tap.
for (const [family, stature, bmi, mode, hand, side = 'right'] of [['female', 1.55, 35, 'phone', 'left'], ['male', 1.98, 23, 'phone', 'right'], ['female', 1.82, 22, 'phone', 'right', 'left']]) test(`somebody of ${stature} m and ${bmi} kg/m² taps on the way through`, { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const base = await loadHuman(join(folder, family + '_base.glb')), { recipe } = fitPerson(base, { sex: family, dimensions: { stature, bmi } });
  const human = assembleHuman(base, { ...recipe, wardrobe: clothes[family] }), helpers = createHelperDriver(human);
  t.after(() => human.dispose());
  const props = createGateProps({ mode, side, height: .95 }), motion = createGateTap(human, { props, hand }), { reach, touch, leave, pass } = motion.events;
  t.after(() => motion.dispose());
  for (const u of [0, .5, 1]) assert.ok(motion.sample(touch + u * (leave - touch)).contact, `the ${mode} leaves the reader`);
  for (let time = reach; time < pass + .3; time += time > leave ? .06 : .12) {
    motion.sample(time);
    helpers();
    human.root.updateMatrixWorld(true);
    let deepest = 0, where;
    drawn(human, motion.gate, (q, mesh) => {
      for (const [low, high] of props.solids) {
        const depth = Math.min(q.x - low[0], high[0] - q.x, q.y - low[1], high[1] - q.y, q.z - low[2], high[2] - q.z);
        if (depth > deepest) { deepest = depth; where = mesh.material.name; }
      }
    });
    assert.ok(deepest < .012, `${where} is ${(deepest * 1e3).toFixed(0)} mm inside a cabinet at ${time.toFixed(2)}`);
  }
  smooth(`${stature} m at a gate`, posing(human)(motion.sample), { from: Math.max(0, reach - .8), to: motion.duration, step: 1 / 20, ...touching, fastest: 6 });
});
