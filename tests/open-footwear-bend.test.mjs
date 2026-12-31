// Open shoes on a raised heel, and on people who kneel or sit.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Group, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, evaluateSitToStandPose, planFootsteps, planSitting, planSitToStand } from 'parametric-human/solvers';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { raiseHeels } from 'parametric-human/solvers/foot-biomechanics';
import { createFootwear } from 'parametric-human/wardrobe/footwear';
import { firstCrossing } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES, skip = folder ? false : 'set HUMAN_BASES to the adult bases';

// The front of the sole that touches the ground, ahead of the bend: the height of its highest point, and how far ahead it lies.
function front(shoe) {
  const pad = shoe.root.getObjectByName('Forefoot sole contact pad'), { position, uv } = pad.geometry.attributes, p = new Vector3();
  let high = -Infinity, ahead = 0, count = 0;
  for (let i = 0; i < position.count; i++) if (uv.getY(i) > .5 && uv.getY(i) < .95) {
    p.fromBufferAttribute(position, i).applyMatrix4(pad.matrixWorld);
    high = Math.max(high, p.y);
    ahead += p.z;
    count++;
  }
  return { high, ahead: ahead / count };
}

// Fault: soles were as stiff as wood. Whoever stood on the balls of their feet in sandals, and everybody at the end of a
// step, balanced on the tips of the soles with the toes in the air.
test('open shoes bend at the ball and stay flat on the floor under the toes of a raised heel', { skip }, async t => {
  for (const [family, styles] of [['female', ['sandal', 'slingback']], ['male', ['flip_flop', 'slipper']]]) {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { family, level: 'live', feet: {}, wardrobe: ['basic_top', 'bermuda_shorts'], pose: { surfaceY: 0 } });
    const scene = new Group();
    scene.add(figure.root);
    const controller = createFootwear(figure, { parent: scene }), skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
    t.after(() => { controller.dispose(); figure.dispose(); });
    for (const style of styles) {
      const shoes = ['left', 'right'].map(side => controller.makeShoe(style, side));
      shoes.forEach(shoe => controller.wear(shoe));
      const uppers = shoes.flatMap(shoe => shoe.root.children.filter(mesh => mesh.material?.name === 'Upper'));
      figure.setPose({ surfaceY: 0 });
      raiseHeels(figure, { l: 35, r: 35 });
      const { feet } = controller.update();
      for (const shoe of shoes) {
        const { high } = front(shoe);
        assert.ok(high < .003, `${family}, ${style} on tiptoe: the front of the ${shoe.side} sole is ${(1e3 * high).toFixed(1)} mm up`);
      }
      assert.ok(feet.left.ankle.y > .13, `${family}, ${style}: the heel is up`);
      // The bones push the skin under the ball out of a bent foot, which held the rest of the foot 7 mm above the insole.
      assert.ok(feet.left.heelGap < .005, `${family}, ${style} on tiptoe: the foot hovers ${(1e3 * feet.left.heelGap).toFixed(1)} mm above the insole`);
      const hit = firstCrossing([skin], uppers);
      assert.ok(!hit, `${family}, ${style} on tiptoe: ${hit?.meshB.name} cuts the skin`);
      // The front of a sole that carries somebody doesn't slide while the heel goes up behind it.
      const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 3.2 }, speed: 1.2 }), step = plan.steps.filter(({ side }) => side === 'left')[2], places = [];
      for (let k = 0; k < 7; k++) {
        const walk = evaluateLocomotionPose(figure.skeleton, plan, step.lift - .3 + .04 * k, { arms: false });
        controller.update({ walk });
        places.push(front(shoes[0]).ahead);
      }
      const slid = Math.max(...places) - Math.min(...places);
      assert.ok(slid < .006, `${family}, ${style}: the front of the sole slides ${(1e3 * slid).toFixed(1)} mm`);
      shoes.forEach(controller.remove);
    }
  }
});

// Fault: the sandals and mules of whoever knelt or sat lifted the whole body as if it stood on them. The knee hung 30 to
// 60 mm above the floor, people on a chair rose off it, and a shoe in the air under crossed legs was turned upright.
test('open shoes leave a knee on the floor and a sitter on the seat', { skip }, async t => {
  const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { family: 'female', level: 'live', feet: {}, wardrobe: ['basic_top', 'bermuda_shorts'], pose: { surfaceY: 0 } });
  const scene = new Group(), p = new Vector3();
  scene.add(figure.root);
  const controller = createFootwear(figure, { parent: scene }), skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), { position } = skin.geometry.attributes;
  t.after(() => { controller.dispose(); figure.dispose(); });
  const knees = ['left', 'right'].map(side => [...new Set(skin.geometry.index.array)].filter(i => (position.getX(i) > 0) === (side === 'left') && Math.abs(position.getX(i)) < .35 && position.getY(i) > .38 && position.getY(i) < .6));
  const low = (side = 0) => Math.min(...knees[side].map(i => skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).y));
  const at = name => figure.bones[name].getWorldPosition(new Vector3());
  const poses = {
    'on one knee': () => { const floor = createFloorPosture(figure, { posture: 'one_knee', side: 'right' }); floor.pose(); floor.dispose(); },
    'on a chair': () => figure.setPose(planSitting(figure, { seat: .45, legs: 'knee_over_knee', cross: 'left' }).pose),
    'cross-legged': () => { const floor = createFloorPosture(figure, { posture: 'cross_legged' }); floor.pose(); floor.dispose(); },
  };
  for (const [name, pose] of Object.entries(poses)) {
    figure.setPose({ surfaceY: 0 });
    pose();
    figure.root.updateMatrixWorld(true);
    const before = { knee: low(), hips: at('pelvis'), foot: at('foot_l') };
    for (const style of ['sandal', 'mule']) {
      const shoes = ['left', 'right'].map(side => controller.makeShoe(style, side));
      shoes.forEach(shoe => controller.wear(shoe));
      const { feet } = controller.update();
      figure.root.updateMatrixWorld(true);
      const rise = at('pelvis').y - before.hips.y, lifted = low() - before.knee, moved = at('foot_l').distanceTo(before.foot);
      assert.ok(Math.abs(lifted) < .008, `${name} in ${style}s: the left knee goes ${(1e3 * lifted).toFixed(1)} mm up`);
      if (name === 'on one knee') assert.ok(feet.left.heelGap < .005, `${name} in ${style}s: the foot hovers ${(1e3 * feet.left.heelGap).toFixed(1)} mm above the insole`);
      else {
        assert.ok(Math.abs(rise) < .001, `${name} in ${style}s: the hips go ${(1e3 * rise).toFixed(1)} mm up`);
        assert.ok(moved < .015, `${name} in ${style}s: the foot in the air moves ${(1e3 * moved).toFixed(1)} mm`);
      }
      shoes.forEach(controller.remove);
      controller.update();
    }
  }
  // Fault: a movement that ends or begins on a chair says nothing about a seat, and its sitter hung 47 mm above it.
  const chair = planSitToStand({ skeleton: figure.skeleton, direction: 'rise' }), mules = ['left', 'right'].map(side => controller.makeShoe('mule', side));
  mules.forEach(shoe => controller.wear(shoe));
  const lift = time => {
    figure.setPose({ surfaceY: 0 });
    evaluateSitToStandPose(figure.skeleton, chair, time);
    const { y } = at('pelvis');
    controller.update();
    return at('pelvis').y - y;
  };
  const [seated, standing] = [0, chair.duration].map(lift);
  assert.ok(Math.abs(seated) < .002, `about to rise from a chair in mules: the hips are ${(1e3 * seated).toFixed(1)} mm above the seat`);
  assert.ok(standing > .03, `risen from a chair in mules: the hips are only ${(1e3 * standing).toFixed(1)} mm higher than barefoot`);
  mules.forEach(controller.remove);
  // Fault: whoever knelt to buckle one sandal stood on the tip of the other, straight up behind them.
  figure.setPose({ surfaceY: 0 });
  const [left, right] = ['left', 'right'].map(side => controller.makeShoe('sandal', side));
  controller.wear(right);
  controller.setDown(left, { position: at('foot_l').add(new Vector3(.012, 0, .2)).setY(0) });
  const transfer = controller.planTransfer(left), { buckle } = controller.update({ transfer, time: .72 * transfer.duration }), { high } = front(right);
  assert.ok(buckle?.reached, 'both hands are at the buckle');
  assert.ok(high < .003, `kneeling to buckle a sandal: the front of the other sole is ${(1e3 * high).toFixed(1)} mm up`);
  assert.ok(low(1) < .02, `kneeling to buckle a sandal: the knee is ${(1e3 * low(1)).toFixed(1)} mm up`);
});
