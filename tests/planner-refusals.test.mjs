// What a real person has no trouble with must not be refused.
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { Group, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { fitPerson } from 'parametric-human/population/bodies';
import { planBedTransfer } from 'parametric-human/solvers/bed-transfer';
import { evaluateCarEntry, fitCarDriver, planCarEntry } from 'parametric-human/solvers/driving';
import { planSitToStand } from 'parametric-human/solvers';
import { createFootwear } from 'parametric-human/wardrobe/footwear';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { headRoom } from '../src/solvers/car-entry.mjs';
import { eachWornPoint } from '../src/solvers/lying-body.mjs';

enableWardrobeStyling();
const folder = process.env.HUMAN_BASES, skip = folder ? false : 'set HUMAN_BASES to a folder with the adult bases', bases = {};
async function person(t, sex, dimensions, recipe) {
  const base = await (bases[sex] ??= loadHuman(join(folder, sex + '_base.glb')));
  const body = dimensions ? fitPerson(base, { sex, age: 40, dimensions }).recipe : {};
  const human = assembleHuman(base, { level: 'crowd', pose: { surfaceY: 0 }, ...body, ...recipe });
  t.after(() => human.dispose());
  return human;
}
const coat = ['basic_top', { id: 'peacoat', open: true }, 'jeans', 'chelsea_boot'];

// The hem of a coat or a skirt that hangs below the seat once lifted its wearer by 5 to 8 cm.
test('long clothes lie flat under a driver', { skip }, async t => {
  const height = async wardrobe => fitCarDriver(await person(t, 'female', null, { wardrobe })).hip.y, plain = await height(['basic_top', 'jeans']);
  for (const wardrobe of [coat, ['basic_top', 'a_line_skirt'], ['basic_top', 'maxi_skirt']]) {
    const lifted = await height(wardrobe) - plain;
    assert.ok(Math.abs(lifted) < .015, `${wardrobe[1]?.id ?? wardrobe.at(-1)} lifts the hips by ${lifted} m`);
  }
});

// A refusal, or a head that goes through the roof where the planner did not look.
test('coats and tall people get into a car seat first', { skip }, async t => {
  for (const [sex, dimensions, recipe] of [['female', null, { wardrobe: coat, hair: 'bob' }], ['male', { stature: 1.98, bmi: 31 }, { wardrobe: coat }]]) {
    const human = await person(t, sex, dimensions, recipe), driver = fitCarDriver(human), plan = planCarEntry(driver, { style: 'seat_first' });
    for (let i = 0; i <= 50; i++) {
      evaluateCarEntry(driver, plan, i / 50 * plan.duration);
      const room = headRoom(human, driver);
      assert.ok(room > -.002, `${sex}: head ${room} m from the frame at ${i / 50}`);
    }
  }
});

// Hands that stop short of the strap from anything higher than a low stool, a back
// that folds at the waist to get there, or thighs that come through short trousers.
test('a buckled shoe goes on and off from a chair', { skip }, async t => {
  for (const [sex, dimensions, seatHeight] of [['female', { stature: 1.48, bmi: 24 }, .45], ['male', { stature: 1.78, bmi: 38 }, .45], ['female', null, .27]]) {
    const human = await person(t, sex, dimensions, { wardrobe: ['basic_top', seatHeight > .4 ? 'track_shorts' : 'jeans'], feet: {} }), scene = new Group();
    scene.add(human.root);
    const footwear = createFootwear(human, { parent: scene }), skin = human.lod.flat().find(mesh => mesh.material.name === 'Human_skin'), covered = skin.geometry.index.count;
    t.after(() => footwear.dispose());
    const waist = () => human.bones.pelvis.getWorldQuaternion(new Quaternion()).invert().multiply(human.bones.spine_01.getWorldQuaternion(new Quaternion())), stands = waist();
    for (const style of ['mary_jane', 'sandal', 'slingback']) {
      const shoe = footwear.makeShoe(style, 'left');
      footwear.setDown(shoe, { position: human.bones.foot_l.getWorldPosition(new Vector3()).add(new Vector3(.012, 0, .2)).setY(0) });
      for (const action of ['don', 'doff']) {
        const plan = footwear.planTransfer(shoe, { action, seatHeight });
        for (let u = .3; u < .9; u += .1) {
          const { buckle } = footwear.update({ transfer: plan, time: u * plan.duration }), fold = waist().angleTo(stands);
          if (buckle?.gripping) assert.ok(buckle.reached, `${style} on a seat of ${seatHeight} m`);
          // On a stool of .27 m the thighs are in the way of the hips, and the back bends.
          if (seatHeight < .4) continue;
          assert.ok(fold < 1.1, `${style} on a seat of ${seatHeight} m folds the waist by ${fold}`);
          assert.equal(skin.geometry.index.count, covered, `skin under the shorts on a seat of ${seatHeight} m`);
        }
        footwear.finishTransfer(plan);
      }
      footwear.remove(shoe);
      human.setPose({ surfaceY: 0 });
    }
  }
});

test('refusals say what to change', { skip }, async t => {
  const human = await person(t, 'female', null, { wardrobe: ['basic_top', 'jeans'], feet: {} }), scene = new Group();
  scene.add(human.root);
  const footwear = createFootwear(human, { parent: scene }), shoe = footwear.makeShoe('mary_jane', 'left');
  t.after(() => footwear.dispose());
  assert.throws(() => footwear.planTransfer(shoe, { seatHeight: .9 }), /Choose a seatHeight from 0\.\d+ to 0\.\d+ m/);
  footwear.setDown(shoe, { position: [1.2, 0, .3] });
  assert.throws(() => footwear.update({ transfer: footwear.planTransfer(shoe), time: 2 }), /Set the shoe down closer to the foot: it is 1\d\d cm away/);
  assert.throws(() => planSitToStand({ skeleton: human.skeleton, seatHeight: .7 }), /Choose a seatHeight from 0\.\d+ to 0\.\d+ m/);
  const bed = dimensions => () => planBedTransfer(human, { bed: dimensions });
  assert.throws(bed({ height: .8 }), /Choose a bed height from 0\.\d+ to 0\.\d+ m/);
  assert.throws(bed({ width: .7 }), /Choose a bed at least 0\.\d+ m wide and 1\.\d+ m long/);
});

// Somebody on a high bed who stands beside it when they should sit on its edge, or
// whose feet never come down.
// A hem that hangs beside the bed, or a broad seat, once held somebody who got up in the air.
for (const [who, recipe, motion, loose] of [['in jeans', { wardrobe: ['basic_top', 'jeans'] }, 'bed_exit'],
  ['in a long skirt', { wardrobe: ['basic_top', 'maxi_skirt'] }, 'bed_exit', true], ['in an open coat', { wardrobe: ['basic_top', { id: 'peacoat', open: true }, 'jeans'] }, 'bed_entry', true]])
  test(`the feet hang from a high bed and reach the floor as the hips slide off: ${who}`, { skip }, async t => {
    const human = await person(t, 'female', null, recipe), height = .68, width = 1;
    const plan = planBedTransfer(human, { motion, bed: { height, width } }), exit = motion === 'bed_exit', stood = exit ? plan.duration : 0;
    const look = time => {
      plan.evaluate(time);
      let over = Infinity, foot = Infinity;
      eachWornPoint(human, (part, x, y) => {
        if (Math.abs(x) < width / 2 - .02) over = Math.min(over, y - height);
        if (part.startsWith('foot')) foot = Math.min(foot, y);
      });
      return { over, foot };
    };
    const sits = look(plan.times.seat), stands = look(stood);
    assert.ok(loose || Math.abs(sits.over) < .015, `${sits.over} m over the edge of the bed`);
    assert.ok(sits.foot > .03, `feet ${sits.foot} m over the floor`);
    assert.ok(Math.abs(stands.foot) < .002, `stands with the feet at ${stands.foot} m`);
    for (let i = 1; i < 12; i++) {
      const { over, foot } = look(plan.times.seat + i / 12 * (stood - plan.times.seat));
      assert.ok((loose || over > -.012) && foot > -.002, `${i}: ${over} m over the bed, feet at ${foot} m`);
    }
  });

// Sat up on a long skirt or a coat, somebody once dropped seven centimetres in a tenth of a second as the rise began.
test('the hips do not drop where sitting up in a long skirt meets the rise', { skip }, async t => {
  const human = await person(t, 'female', null, { wardrobe: ['basic_top', 'maxi_skirt'] }), plan = planBedTransfer(human, { bed: { height: .5 } });
  const height = time => { plan.evaluate(time); return human.bones.thigh_l.getWorldPosition(new Vector3()).y; }, { chair } = plan.times;
  for (let time = chair - .1, last = height(time); time < chair + .1; last = height(time)) {
    time += .02;
    assert.ok(Math.abs(height(time) - last) < .012, `${height(time) - last} m at ${time} s`);
  }
});
