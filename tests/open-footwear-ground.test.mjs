// Open shoes on stairs, slopes and terrain.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Group, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, groundSlope, groundStairs, planFootsteps } from 'parametric-human/solvers';
import { createTerrainStance } from 'parametric-human/solvers/terrain';
import { createFootwear } from 'parametric-human/wardrobe/footwear';

const folder = process.env.HUMAN_BASES, skip = folder ? false : 'set HUMAN_BASES to the adult bases';
const mm = metres => (1e3 * metres).toFixed(1) + ' mm';

/** How far the lowest point of the sole of a shoe is over the ground. */
function over(shoe, height) {
  const p = new Vector3();
  let low = Infinity;
  shoe.root.updateWorldMatrix(true, true);
  shoe.root.traverse(mesh => {
    if (!mesh.isMesh || !/sole|heel|tread|toplift/i.test(mesh.name)) return;
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const gap = p.y - height(p.x, p.z);
      // The riser in front of the toes is not what the shoe stands on.
      if (gap > -.07) low = Math.min(low, gap);
    }
  });
  return low;
}

// Fault: shoes took every ground for the level floor that a walk began on. On the fourth step of a stair the feet were
// drawn down to it, half a metre through the steps, and on a slope one edge of the sole cut into the ground.
test('open shoes stand on stairs, slopes and terrain as they are', { skip }, async t => {
  const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { family: 'female', level: 'crowd', feet: {}, wardrobe: ['basic_top', 'basic_shorts'], pose: { surfaceY: 0 } });
  const scene = new Group(), { skeleton, bones } = figure, at = name => bones[name].getWorldPosition(new Vector3());
  scene.add(figure.root);
  const controller = createFootwear(figure, { parent: scene });
  t.after(() => { controller.dispose(); figure.dispose(); });
  for (const [style, rise] of [['flip_flop', .02], ['mule', .05]]) {
    figure.setPose({ surfaceY: 0 });
    const shoes = Object.fromEntries(['left', 'right'].map(side => [side, controller.makeShoe(style, side)]));
    Object.values(shoes).forEach(shoe => controller.wear(shoe));
    for (const [name, ground] of Object.entries({
      'up stairs': groundStairs({ rise: .17, run: .29, count: 4, start: 1 }), 'down stairs': groundStairs({ rise: -.17, run: .29, count: 4, start: 1 }), 'across a slope': groundSlope({ roll: 10, start: .3 }),
    })) {
      const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 2.6 }, ground });
      const pose = time => {
        figure.setPose({ surfaceY: 0 });
        const walk = evaluateLocomotionPose(skeleton, plan, time, { arms: false }), hips = at('pelvis').y;
        controller.update({ walk });
        figure.root.updateMatrixWorld(true);
        return { walk, up: at('pelvis').y - hips };
      };
      for (const { side, lift, land } of plan.steps.slice(1, -1)) {
        const say = `${name} in ${style}s, step at ${land.toFixed(2)} s: `;
        for (const [when, time] of Object.entries({ 'before the foot leaves': lift - .05, 'in the air': (lift + land) / 2, 'after it lands': land + .05 })) {
          const { walk, up } = pose(time);
          assert.ok(up > rise - .02 && up < rise + .01, say + `${when} the hips are ${mm(up)} higher than barefoot`);
          for (const [foot, shoe] of Object.entries(shoes)) {
            const low = over(shoe, ground);
            assert.ok(low > -.006, say + `${when} the ${foot} sole is ${mm(-low)} in the ground`);
            // Where the toes reach past the edge of a step the shoe rolls over that edge.
            if (walk.feet[foot].planted) assert.ok(low < .007, say + `${when} the ${foot} sole hangs ${mm(low)} over the ground`);
          }
        }
        for (const [when, time] of Object.entries({ 'leaves': lift, 'lands': land })) {
          const [before, after] = [-1e-5, 1e-5].map(dt => (pose(time + dt), shoes[side].root.getWorldPosition(new Vector3())));
          assert.ok(before.distanceTo(after) < .001, say + `the shoe jumps by ${mm(before.distanceTo(after))} as it ${when}`);
        }
      }
    }
    // A pose for a level floor that is laid on terrain.
    const height = (x, z) => .15 * x + .1 * z, hill = createTerrainStance(figure, { sample: height });
    figure.setPose({ surfaceY: 0 });
    controller.update({ walk: hill.conform() });
    for (const [foot, shoe] of Object.entries(shoes)) {
      const low = over(shoe, height);
      assert.ok(Math.abs(low) < .004, `standing on a hill in ${style}s: the ${foot} sole is ${mm(low)} over the ground`);
    }
    hill.dispose();
    Object.values(shoes).forEach(controller.remove);
  }
});
