// Open shoes on a raised heel.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Group, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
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
