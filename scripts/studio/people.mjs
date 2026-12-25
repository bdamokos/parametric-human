// People of the first two gallery sheets, as folders for film.py, and the list of their pictures.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { loadHuman, writeFigure } from 'parametric-human/node';
import { createIdleLife, evaluateLocomotionPose, planFacialExpression, planFootsteps, planStanding, sampleFacialExpression } from 'parametric-human/solvers';

const [, , out, pattern = '.'] = process.argv, select = new RegExp(pattern);
mkdirSync(out, { recursive: true });
const bases = {}, load = async sex => bases[sex] ??= await loadHuman(join(process.env.HUMAN_BASES ?? 'build', sex + '_base.glb'));
const c = (id, color, trim) => ({ id, color, ...trim && { trim } });
const studs = ['stud', { id: 'stud', socket: 'ear_r' }];

// Somebody stands in a way of their own, with the hands at rest or in use, or walks past.
const stand = (seed, uses) => human => {
  const standing = planStanding(human, { seed, ...uses && { uses: [uses] } });
  return createIdleLife({ seed, standing: { ...standing, way: uses ? 1 : 0 } }).sample(4).pose;
};
const people = {
  ada: { sex: 'female', seed: 5, mood: { warm_affection: .8 }, play: stand(5), head: { yaw: -8, pitch: 0 },
    recipe: { build: 'athletic', age: 48, skinHex: '#c28e72', hair: c('bun', '#382321'), accessories: ['glasses', ...studs, 'watch'],
      wardrobe: [c('blazer', '#1f5f63'), c('contrast_v_neck', '#ece5d8', '#d8cfbe'), c('pleated_trousers', '#2c3548'), c('penny_loafer', '#5b3426')] } },
  sam: { sex: 'male', seed: 11, mood: { contentment: .8 }, walk: 2,
    recipe: { build: 'athletic', age: 31, skinHex: '#6d4430', hair: c('fade', '#17110f'), accessories: ['backpack'],
      wardrobe: [c('hoodie', '#d8892f'), c('jeans', '#2f4566'), c('court_sneaker', '#ece7dc')] } },
  ruth: { sex: 'female', seed: 23, mood: { warm_affection: 1 }, play: stand(23, 'clasp'),
    recipe: { age: 72, skinHex: '#dcb394', hair: c('wavy_bob', '#5a4a40'), accessories: ['round_wire'],
      wardrobe: [c('peacoat', '#7d2f3d'), c('rib_turtleneck', '#e7dfd0'), c('pleated_trousers', '#41434d'), c('chelsea_boot', '#2a211d')] } },
  tomas: { sex: 'male', seed: 9, mood: { contentment: 1 }, play: stand(9, 'pocket'),
    recipe: { age: 58, build: 'broad', skinHex: '#cf9d7d', hair: c('side_part', '#4a3a2f'), facialHair: 'trim',
      wardrobe: [c('oxford_shirt', '#a9c2dd'), c('chinos', '#a68a5f'), c('derby', '#5a3522'), 'belt'].filter(p => p !== 'belt'), accessories: ['belt', 'dress_watch'] } },
  mei: { sex: 'female', seed: 3, mood: { warm_affection: .7 }, play: stand(3),
    recipe: { age: 29, skinHex: '#d9ad88', hair: c('lob', '#1d1715'), accessories: ['hoop_large', 'crossbody_bag'].slice(0, 1),
      wardrobe: [c('wrap_dress', '#27596b'), c('block_heel', '#3a2a25')] } },
  omar: { sex: 'male', seed: 14, mood: { amused_smirk: .6 }, play: stand(14, 'crossed'),
    recipe: { age: 40, build: 'lean', skinHex: '#a9714f', hair: c('textured_crop', '#1c1513'), facialHair: 'full_beard', accessories: ['steel_digital_watch'],
      wardrobe: [c('field_jacket', '#5c6044'), c('breton', '#efe9dc', '#24324d'), c('jeans', '#27344a'), c('hiking_boot', '#7a5636')] } },
  lena: { sex: 'female', seed: 31, mood: { contentment: .9 }, walk: 3,
    recipe: { age: 35, build: 'soft', skinHex: '#e2b79b', hair: c('ponytail', '#8a4b2a'), accessories: studs,
      wardrobe: [c('cable_sweater', '#e6dcc6'), c('a_line_skirt', '#8f3f36'), c('high_top', '#33415c')] } },
  idris: { sex: 'male', seed: 17, mood: { contentment: .8 }, play: stand(17),
    recipe: { age: 45, skinHex: '#59382a', hair: c('buzz', '#120e0d'), facialHair: 'trim', accessories: ['dress_watch'],
      wardrobe: ['dinner_jacket', 'dinner_trousers', 'oxford_shoes'] } },
};
const views = {
  // Portraits from the waist or the chest, then everybody from head to foot.
  close: { size: '900x1100', height: .62, up: -.13 }, full: { size: '700x1400', height: 1.96 },
};
const pictures = [];
for (const [name, { sex, seed, mood, play, walk, head, recipe }] of Object.entries(people)) {
  if (!select.test(name)) continue;
  const human = assembleHuman(await load(sex), { ...recipe, level: 'film' });
  const face = sampleFacialExpression(planFacialExpression({ blend: mood, intensity: .8 }, seed), 1.4, 480).expressions;
  if (walk) {
    human.setPose({ surfaceY: 0, morphs: face });
    const plan = planFootsteps({ skeleton: human.skeleton, targetPos: new Vector3(0, 0, 3) });
    evaluateLocomotionPose(human.skeleton, plan, plan.steps[walk].land);
  } else {
    const pose = play(human);
    human.setPose({ ...pose, surfaceY: 0, morphs: { ...pose.morphs, ...face }, joints: { ...pose.joints, head: { ...pose.joints?.head, ...head } } });
  }
  createHelperDriver(human)();
  human.refinePaused();
  human.root.updateMatrixWorld(true);
  const eye = human.bones.eye_l.getWorldPosition(new Vector3()).lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5), hip = human.bones.pelvis.getWorldPosition(new Vector3());
  writeFigure(join(out, name), describeFigure(human));
  pictures.push({ name, eye: eye.toArray(), hip: hip.toArray() });
  human.dispose();
}
writeFileSync(join(out, 'people.json'), JSON.stringify(pictures));
