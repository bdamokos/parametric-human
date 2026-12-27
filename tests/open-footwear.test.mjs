import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { Group, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createFootwear, openShoes } from 'parametric-human/footwear';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { firstCrossing } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES, bases = {};
const skip = folder ? false : 'set HUMAN_BASES to a folder with the adult bases';

async function setup(t, family = 'female', recipe = {}) {
  const base = await (bases[family] ??= loadHuman(join(folder, family + '_base.glb')));
  const figure = assembleHuman(base, { family, level: 'crowd', feet: {}, pose: { surfaceY: 0 }, ...recipe });
  const scene = new Group();
  scene.add(figure.root);
  const controller = createFootwear(figure, { parent: scene });
  t.after(() => {
    controller.dispose();
    figure.dispose();
  });
  return { figure, controller };
}

const finite = n => Number.isFinite(n);
function grounded(foot, bare = false, floor = 0) {
  assert.ok(Math.abs((bare ? foot.skinFloor : foot.shoeFloor) - floor) < .0008, JSON.stringify(foot));
}

test('the open footwear catalog has its own entry point and the controller requires an adult', async () => {
  const adult = await import('parametric-human');
  assert.equal(adult.createFootwear, undefined);
  assert.deepEqual(Object.keys(openShoes), ['sandal', 'slipper', 'flip_flop', 'mule', 'mary_jane', 'slingback']);
  assert.throws(() => createFootwear(), /assembled adult/);
});

test('each shoe is separately meshed and grounded, and the complete foot can come back out', { skip }, async t => {
  const { figure, controller } = await setup(t, 'female', { feet: { arch: .6, bunion: { l: .4 }, toes: 'greek' } });
  const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), source = skin.geometry;
  const sizes = new Set();
  for (const style of Object.keys(openShoes)) {
    const shoe = controller.makeShoe(style, 'left', style === 'mary_jane' ? { upperOpacity: .45 } : {}), meshCount = shoe.root.children.length;
    assert.ok(meshCount > 2);
    sizes.add(meshCount);
    if (style === 'mary_jane') assert.ok(shoe.root.children.some(child => child.material?.name === 'Upper' && child.material.opacity === .45));
    const origin = shoe.root.getWorldPosition(new Vector3());
    controller.wear(shoe);
    const view = controller.update();
    grounded(view.feet.left);
    grounded(view.feet.right, true);
    assert.equal(skin.geometry.index, source.index);
    assert.equal(skin.geometry.attributes.position.count, source.attributes.position.count);
    shoe.root.traverse(object => {
      if (object.isMesh) assert.ok(object.geometry.attributes.position.array.every(finite), object.name);
    });
    controller.setDown(shoe, { position: origin });
    grounded(controller.update().feet.left, true);
    controller.remove(shoe);
    assert.equal(shoe.root.parent, null);
  }
  assert.ok(sizes.size >= 4);
  controller.dispose();
  assert.equal(skin.geometry, source);
});

test('a changing heel raises and bends its leg independently of the bare support foot', { skip }, async t => {
  const { controller } = await setup(t, 'male', { heightScale: 1.09, feet: { swelling: .42 } });
  const shoe = controller.makeShoe('slingback', 'right', { soleHeight: .014, heelHeight: 0 });
  controller.wear(shoe);
  let previous;
  for (let i = 0; i <= 8; i++) {
    controller.adjust(shoe, { soleHeight: .014 + .001 * i, heelHeight: .008 * i });
    const output = controller.update(), left = output.feet.left, right = output.feet.right;
    grounded(left, true);
    grounded(right);
    assert.equal(left.plantarflexion, 0);
    if (previous) {
      const old = previous.feet.right;
      assert.ok(right.plantarflexion > old.plantarflexion);
      assert.ok(right.mtp > old.mtp && right.achillesTension > old.achillesTension);
      assert.ok(right.ankle.y - old.ankle.y < .014);
      assert.ok(right.knee.distanceTo(old.knee) < .027);
      assert.ok(output.pelvis.distanceTo(previous.pelvis) < .015);
    }
    previous = output;
  }
  assert.ok(previous.feet.right.plantarflexion > .28);
  assert.throws(() => controller.adjust(shoe, { heelHeight: NaN }), /heelHeight/);
});

test('open backs lag in swing, heel separation closes under load, and the locomotion sample is repeatable', { skip }, async t => {
  const { figure, controller } = await setup(t);
  const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 3.2 }, speed: 1.14 });
  const step = plan.steps.filter(step => step.side === 'left')[2];
  const sample = (time, coupling = 1) => {
    const walk = evaluateLocomotionPose(figure.skeleton, plan, time, { arms: false });
    return controller.update({ walk, coupling }).feet.left;
  };
  const time = step.lift + .31 * (step.land - step.lift);
  const gaps = {};
  for (const style of ['mule', 'flip_flop', 'mary_jane']) {
    const shoe = controller.makeShoe(style, 'left');
    controller.wear(shoe);
    const free = sample(time);
    if (style === 'mule') {
      const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
      const vamp = shoe.root.getObjectByName('Vamp and toe box');
      assert.ok(vamp);
      assert.equal(firstCrossing([skin], [vamp]), null);
    }
    const carried = sample(time, 0);
    gaps[style] = free.heelGap - carried.heelGap;
    assert.ok(free.skinFloor >= -.0008 && free.shoeFloor >= -.0008, JSON.stringify(free));
    const plant = sample(step.land + .12);
    grounded(plant);
    assert.ok(plant.heelGap < free.heelGap, style);
    assert.ok(sample(time).ankle.distanceTo(free.ankle) < 1e-8, style);
    controller.remove(shoe);
  }
  assert.ok(gaps.mule > .009 && gaps.flip_flop > .013 && gaps.mary_jane < gaps.mule, JSON.stringify(gaps));
});

test('a tipped shoe rolls onto the floor and stays detachable across a repeatable step in and out', { skip }, async t => {
  const { figure, controller } = await setup(t);
  const shoe = controller.makeShoe('sandal', 'left'), q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 1.24);
  const position = figure.bones.foot_l.getWorldPosition(new Vector3()).add(new Vector3(.012, 0, .235));
  controller.setDown(shoe, { position, rotation: q });
  const putOn = controller.planTransfer(shoe);
  const first = controller.update({ transfer: putOn, time: 0 });
  grounded(first.feet.left);
  assert.ok(shoe.root.quaternion.angleTo(q) < 1e-7);
  const push = controller.update({ transfer: putOn, time: .20 * putOn.duration });
  assert.equal(push.phase, 'right-shoe');
  assert.ok(shoe.root.quaternion.angleTo(q) > .3);
  assert.ok(push.feet.left.ankle.distanceTo(first.feet.left.ankle) > .02);
  grounded(push.feet.left);
  const late = controller.update({ transfer: putOn, time: .80 * putOn.duration });
  grounded(late.feet.right, true);
  assert.equal(late.phase, 'lower-heel');
  assert.ok(shoe.root.quaternion.angleTo(new Quaternion()) < 1e-6);
  assert.ok(controller.update({ transfer: putOn, time: .20 * putOn.duration }).feet.left.ankle.distanceTo(push.feet.left.ankle) < 1e-8);
  const on = controller.finishTransfer(putOn);
  assert.ok(controller.update().feet.left.ankle.distanceTo(on.feet.left.ankle) < .0008);
  const takeOff = controller.planTransfer(shoe, { action: 'doff' });
  assert.ok(controller.update({ transfer: takeOff, time: 0 }).feet.left.ankle.distanceTo(on.feet.left.ankle) < .0008);
  const off = controller.finishTransfer(takeOff);
  const after = controller.update();
  assert.ok(after.feet.left.ankle.distanceTo(off.feet.left.ankle) < .0008);
  assert.ok(after.feet.left.ankle.distanceTo(on.feet.left.ankle) > .04);
  grounded(after.feet.left, true);
  assert.ok(Math.abs(shoe.root.getWorldPosition(new Vector3()).y) < .0008);
});
