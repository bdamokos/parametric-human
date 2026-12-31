import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { fitPerson } from 'parametric-human/population/bodies';
import { createTerminalProps } from 'parametric-human/props/terminal';
import { createScreenTouch } from 'parametric-human/solvers/terminal';
import { posing, smooth, touching } from './support/continuity.mjs';

const folder = process.env.HUMAN_BASES, p = new Vector3(), at = bone => bone.getWorldPosition(new Vector3());
const clothes = { female: ['oxford_shirt', 'chinos', 'penny_loafer'], male: ['hoodie', 'jeans', 'derby'] };

// How far a vertex of a drawn mesh is inside one of the boxes of the machine.
function buried(meshes, solids) {
  let deepest = 0, where = '';
  const boxes = solids.map(mesh => ({ name: mesh.name, half: Object.values(mesh.geometry.parameters).slice(0, 3).map(size => size / 2), into: new Matrix4().copy(mesh.matrixWorld).invert() }));
  for (const mesh of meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 2) {
    const world = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
    for (const { name, half, into } of boxes) {
      p.copy(world).applyMatrix4(into);
      const depth = Math.min(half[0] - Math.abs(p.x), half[1] - Math.abs(p.y), half[2] - Math.abs(p.z));
      if (depth > deepest) { deepest = depth; where = (mesh.material.name || mesh.name) + ' in ' + name; }
    }
  }
  return { deepest, where };
}
const meshesOf = root => { const list = []; root.traverse(o => { if (o.isMesh) list.push(o); }); return list; };

const cases = {
  female: [['ticket', 'standing', 8, 'right'], ['cash', 'wheelchair', 32, 'right'], ['cash', 'standing', 60, 'left'], ['ticket', 'wheelchair', 0, 'left']],
  male: [['ticket', 'standing', 0, 'left'], ['cash', 'standing', 32, 'right'], ['ticket', 'wheelchair', 8, 'right']],
};
for (const family of ['female', 'male']) test(family + ' taps and swipes on ticket and cash machines', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: clothes[family] }), helpers = createHelperDriver(human);
  t.after(() => human.dispose());
  const skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), { skinIndex, skinWeight } = skin.geometry.attributes;
  const tips = Object.fromEntries(['l', 'r'].map(side => {
    const bone = human.skeleton.bones.findIndex(b => b.name === 'index_03_' + side), list = [];
    for (let i = 0; i < skinIndex.count; i++) for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === bone && skinWeight.getComponent(i, k) > .5) list.push(i);
    return [side, list];
  }));
  for (const [i, [kind, stance, tilt, hand]] of cases[family].entries()) {
    const label = [family, kind, stance, tilt + ' degrees', hand].join(' '), props = createTerminalProps({ kind, stance, tilt });
    const motion = createScreenTouch(human, { props, hand, yaw: .5 * i, origin: [i, 0, 0] });
    const show = time => { const frame = motion.sample(time); helpers(); human.root.updateMatrixWorld(true); for (const root of motion.props) root.updateMatrixWorld(true); return frame; };
    const toGlass = () => props.screen.matrixWorld.clone().invert();
    show(0);
    const feet = ['foot_l', 'foot_r', 'ball_l', 'ball_r'].map(name => at(human.bones[name]));
    const [swipe, tap, last] = motion.gestures, across = [];
    // A finger that floats over the glass, sinks into it or leaves it in a swipe.
    for (const { type, down, up } of motion.gestures) for (const u of [0, .2, .4, .6, .8, 1]) {
      const frame = show(down + u * (up - down)), inward = toGlass();
      let gap = Infinity;
      for (const id of tips[hand[0]]) gap = Math.min(gap, -skin.getVertexPosition(id, p).applyMatrix4(skin.matrixWorld).applyMatrix4(inward).z);
      assert.ok(frame.contact && gap > -4e-4 && gap < 6e-4, `${label}: ${type} at ${u}, gap ${gap}`);
      if (type === 'swipe') across.push([frame.touch.u, frame.touch.v, frame.scroll]);
    }
    // A swipe that wanders off its line, stands still or does not take the page along.
    assert.ok(across.every(([u, v, scroll], k) => Math.abs(v - across[0][1]) < .02 && (!k || u < across[k - 1][0]) && Math.abs(scroll - (u - across[0][0])) < .02), label + ': the swipe goes ' + JSON.stringify(across));
    // A tap beside its key.
    assert.equal(show((last.down + last.up) / 2).touch.key, kind === 'ticket' ? 'pay' : 'confirm', label);
    // Between two touches the finger has to be off the glass.
    assert.ok(show((swipe.up + tap.down) / 2).gap > .01, label + ': drags the finger to the next place');

    for (let time = .3; time < motion.duration; time += .17) {
      show(time);
      const figure = meshesOf(human.lod[0][0].parent).filter(mesh => mesh.isSkinnedMesh && human.lod[0].includes(mesh));
      const { deepest, where } = buried([...figure, ...motion.chair ? meshesOf(motion.chair) : []], props.solids);
      assert.ok(deepest < .004, `${label}: ${where}, ${(deepest * 1e3).toFixed(0)} mm deep at ${time.toFixed(2)}`);
      ['foot_l', 'foot_r', 'ball_l', 'ball_r'].forEach((name, k) => assert.ok(at(human.bones[name]).distanceTo(feet[k]) < 1e-3, `${label}: ${name} slides at ${time.toFixed(2)}`));
    }
    if (i < 2) smooth(label, posing(human)(motion.sample), { to: motion.duration, step: 1 / 20, ...touching });
    motion.dispose();
  }
  const props = createTerminalProps({ height: 1.6 });
  assert.throws(() => createScreenTouch(human, { props, forward: 1.3 }), /out of the reach/);
  assert.throws(() => createScreenTouch(human, { props, gestures: [{ type: 'tap', at: [.5, 1.2] }] }), /on the screen/);
  props.dispose();
});

// Keys that are too low for the tall, who bend down until the face is at the glass, and hands of the short that come up through the edge of a screen that lies back.
for (const [family, stature, kind, tilt, hand] of [['female', 1.5, 'ticket', 60, 'left'], ['male', 1.98, 'ticket', 0, 'right']]) test(`somebody of ${stature} m works a machine of the usual height`, { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const base = await loadHuman(join(folder, family + '_base.glb')), { recipe } = fitPerson(base, { sex: family, dimensions: { stature, bmi: 23 } });
  const human = assembleHuman(base, { ...recipe, wardrobe: clothes[family] }), helpers = createHelperDriver(human);
  t.after(() => human.dispose());
  const props = createTerminalProps({ kind, tilt }), motion = createScreenTouch(human, { props, hand }), wrist = human.bones['hand_' + hand[0]];
  t.after(() => motion.dispose());
  for (const { type, down, up } of motion.gestures) for (const u of [0, .5, 1]) {
    const { contact, gap } = motion.sample(down + u * (up - down));
    assert.ok(contact, `the ${type} misses the glass by ${(1e3 * gap).toFixed(1)} mm`);
  }
  for (let i = 0, was; i * .05 < motion.duration; i++) {
    const time = i * .05;
    const { arm, normal } = motion.sample(time);
    helpers();
    human.root.updateMatrixWorld(true);
    const { deepest, where } = i % 2 ? { deepest: 0 } : buried(human.lod[0].filter(mesh => mesh.visible && mesh.isSkinnedMesh), props.solids), now = at(wrist), speed = was ? now.distanceTo(was) / .05 : 0;
    assert.ok(deepest < .006, `${where}, ${(1e3 * deepest).toFixed(0)} mm deep at ${time.toFixed(2)}`);
    const face = at(human.bones.head).sub(at(props.screen)).dot(normal);
    assert.ok(face > .2, `the head comes within ${(1e2 * face).toFixed(0)} cm of the glass at ${time.toFixed(2)}`);
    assert.ok(speed < 4 && !(arm?.elbowFlex > 2.4), `the hand moves at ${speed.toFixed(1)} m/s with the elbow bent by ${arm?.elbowFlex.toFixed(2)} at ${time.toFixed(2)}`);
    was = now;
  }
});
