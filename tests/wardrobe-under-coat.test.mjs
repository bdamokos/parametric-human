// A tunic to the knee under coats that end above it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Color, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { walking } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { planSitting } from 'parametric-human/solvers';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { registerCultural } from 'parametric-human/wardrobe/cultural';
import { enableSeatedFolds } from 'parametric-human/wardrobe/seated-folds';
import { eye } from './support/eye.mjs';
import { release } from './support/release.mjs';
import { placed } from './support/showing.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

registerCultural();
const folder = process.env.HUMAN_BASES, step = .004;
const worn = (figure, slot, level = 0) => figure.lod[level].filter(({ material }) => material.name === 'Garment_' + slot);

// Fault: a closed coat hides the top, and with it went the skirt of the tunic, so that a tunic to the knee was gone.
test('the skirt of a tunic hangs out below a closed coat, and nothing of it is above the waist', () => {
  for (const coat of ['blazer', 'peacoat', 'bomber_jacket']) {
    const human = assembleHuman(syntheticHuman(), { wardrobe: ['kurta', 'shalwar', coat] });
    release(human);
    human.root.updateMatrixWorld(true);
    const at = bone => human.bones[bone].getWorldPosition(new Vector3()).y;
    for (const level of [0, 1]) {
      const box = new Box3();
      for (const mesh of worn(human, 'top', level)) box.expandByObject(mesh, true);
      assert.ok(box.min.y < at('thigh_l') - .22, `${coat}, level ${level}: ends at ${box.min.y}`);
      assert.ok(box.max.y < at('spine_02'), `${coat}, level ${level}: starts at ${box.max.y}`);
    }
  }
});

// Fault to catch: the skirt comes through the coat over it, above all over a raised thigh.
test('a coat lies over the skirt of the tunic', { skip: !folder }, async () => {
  const poses = {
    standing: figure => figure.setPose({}), seated: figure => figure.setPose(planSitting(figure, { seat: .45, seed: 3 }).pose),
    'arms up': figure => figure.setPose({ joints: { shoulder_l: { raise: 165 }, shoulder_r: { raise: 165 } } }),
    walking(figure) {
      const walk = walking(figure);
      walk.begin();
      walk.pose(.3 * walk.duration);
    },
  };
  for (const family of ['female', 'male']) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const coat of ['blazer', 'peacoat']) {
      const figure = assembleHuman(base, { level: 'live', wardrobe: ['kurta', 'shalwar', coat] }), motion = createGarmentMotion(figure);
      for (const [name, pose] of Object.entries(poses)) for (const level of [0, 1]) {
        figure.setLOD(level);
        pose(figure);
        motion.settle();
        figure.root.updateMatrixWorld(true);
        const over = worn(figure, 'outerwear', level), under = worn(figure, 'top', level);
        // From the front one looks down on the lap: beneath the seat both hang behind the legs.
        for (const from of [[0, name === 'seated' ? .5 : .1, 1], [0, .1, -1], [1, .1, .2]]) {
          const outside = eye(over, from, { step });
          // Where the coat ends, one sees the tunic in front of the far side of the coat.
          const through = [...eye([...over, ...under], from, { step })].filter(([key, { mesh, near }]) => under.includes(mesh) && outside.get(key)?.outer && Math.abs(near - outside.get(key).near) < .03).length * step ** 2 * 1e6;
          assert.ok(through <= 200, `${family}, ${coat}, ${name}, level ${level}: ${Math.round(through)} mm2 of the tunic from ${from}`);
        }
      }
      figure.dispose();
    }
  }
});

// Fault: a short jacket slides up on somebody who sits, and a strip of the white trousers showed at the back between its hem and the tunic.
test('what one sees between a short jacket and a tunic has the colour of the tunic', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: [{ id: 'kurta', color: '#204080' }, { id: 'shalwar', color: '#ffffff' }, 'bomber_jacket'] });
  release(human);
  const waist = human.bones.spine_01.getWorldPosition(new Vector3()).y, blue = new Color('#204080');
  for (const level of [0, 1]) for (const { geometry: { attributes: { position, color } } } of worn(human, 'bottom', level)) {
    for (let i = 0; i < position.count; i++) {
      const down = waist - position.getY(i), tunic = Math.abs(color.getX(i) - blue.r) < .01 && Math.abs(color.getZ(i) - blue.b) < .01;
      if (down < .02) assert.ok(tunic, `level ${level}: ${down} m below the waist`);
      if (down > .1) assert.ok(!tunic, `level ${level}: ${down} m below the waist`);
    }
  }
});

// Fault: over a tunic the skirt of a coat rolled up at the back with crossed legs, on some bodies as far as the waist.
test('the back of a coat hangs over a tunic when its wearer crosses the legs', { skip: !folder }, async () => {
  enableSeatedFolds();
  for (const [family, coat, age, legs = 'ankle_over_knee', shoes = []] of [['female', 'blazer'], ['male', 'blazer', 75], ['male', 'peacoat', 75], ['male', 'blazer', 41, 'knee_over_knee', ['derby']]]) {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', ...(age && { age }), wardrobe: ['kurta', 'shalwar', coat, ...shoes] }), motion = createGarmentMotion(figure);
    const points = () => {
      motion.settle();
      figure.root.updateMatrixWorld(true);
      return Float64Array.from(worn(figure, 'outerwear').flatMap(mesh => [...placed(mesh)]));
    };
    figure.setPose({});
    const rest = points(), hip = figure.bones.thigh_l.getWorldPosition(new Vector3());
    const back = Array.from({ length: rest.length / 3 }, (_, i) => i).filter(i => Math.abs(rest[3 * i]) < .12 && rest[3 * i + 1] < hip.y + .12 && rest[3 * i + 2] < hip.z), end = Math.min(...back.map(i => rest[3 * i + 1]));
    figure.setPose(planSitting(figure, { seat: .45, seed: 3, legs }).pose);
    const at = points(), up = back.filter(i => rest[3 * i + 1] < end + .012).map(i => at[3 * i + 1] - Math.min(...back.filter(j => Math.abs(rest[3 * j] - rest[3 * i]) < .015).map(j => at[3 * j + 1])));
    assert.ok(up.length && Math.max(...up) < .035, `${family}, ${coat}: the hem lies ${Math.max(...up).toFixed(3)} m above the lowest part of the back`);
    // It can also slide up the back as a whole.
    const hem = back.filter(i => rest[3 * i + 1] < end + .012), below = figure.bones.pelvis.getWorldPosition(new Vector3()).y - hem.reduce((sum, i) => sum + at[3 * i + 1] / hem.length, 0);
    assert.ok(below > .02, `${family}, ${coat}, ${legs}: the hem lies ${below.toFixed(3)} m below the middle of the pelvis`);
    // A hem that rolls up as a whole turns the inside of the coat to the eye.
    const over = worn(figure, 'outerwear'), inside = [...eye([...over, ...worn(figure, 'top'), ...worn(figure, 'bottom')], [-.5, .08, -.87], { step }).values()].filter(({ mesh, outer }) => !outer && over.includes(mesh)).length * step ** 2 * 1e4;
    assert.ok(inside < 100, `${family}, ${coat}: ${Math.round(inside)} cm2 of its inside from behind`);
    figure.dispose();
  }
});

// Fault: in shoes, with stiff hips or on a high seat the ankle rests a little past the knee, and the cloth took a part of its shape from legs side by side. The trousers came through the tunic on the raised thigh.
test('a tunic covers the raised thigh of an older person in shoes with an ankle on the other knee', { skip: !folder }, async () => {
  enableSeatedFolds();
  const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { level: 'live', age: 75, wardrobe: ['kurta', 'shalwar', 'derby'] }), tops = worn(figure, 'top'), bottoms = worn(figure, 'bottom');
  figure.setPose(planSitting(figure, { seat: .45, seed: 1, legs: 'ankle_over_knee', cross: 'right' }).pose);
  figure.root.updateMatrixWorld(true);
  for (const from of [[-.5, .08, -.87], [-1, .1, -.1]]) {
    const tunic = eye(tops, from, { step }), through = [...eye([...tops, ...bottoms], from, { step })].filter(([ray, { mesh, near }]) => bottoms.includes(mesh) && near - tunic.get(ray)?.near < .04).length * step ** 2 * 1e4;
    assert.ok(through < 5, `${Math.round(through)} cm2 of trousers through the tunic`);
  }
  figure.dispose();
});
