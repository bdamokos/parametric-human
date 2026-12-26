// Three people with their mobility aids, for aids-render.py: a wheelchair on its push rims, a mobility scooter and a walking frame.
// HUMAN_BASES=<bases> AIDS=<models of the aids> node scripts/studio/aids-capture.mjs <out> [rims|tiller|frame]
// Each person becomes a film folder of `writeFigure`; places.json says where they stand.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Box3, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from '../../src/index.mjs';
import { describeFigure } from '../../src/export.mjs';
import { loadHuman, parseGLB, writeFigure } from '../../src/node/index.mjs';
import { appearanceOf, fitPerson } from '../../src/population/bodies.mjs';
import { samplePeople } from '../../src/population/index.mjs';
import { createAid, moveAid, wearAid } from '../../src/props/aids.mjs';
import { createGarmentMotion } from '../../src/solvers/garment-motion.mjs';
import * as solvers from '../../src/solvers/index.mjs';

const [, , out, only] = process.argv, level = process.env.LEVEL ?? 'film';
const bases = process.env.HUMAN_BASES ?? 'build', aids = process.env.AIDS ?? 'build/aids';
mkdirSync(out, { recursive: true });

const model = async id => {
  const { scene } = await parseGLB(await readFile(join(aids, id + '.glb')));
  wearAid(scene);
  return scene;
};
const wear = (id, color) => ({ id, color });

// `at` is where the middle of the aid stands, in metres, +x to the left of a
// person who faces the camera. `yaw` turns them to their left, in degrees.
const cast = [
  { id: 'rims', sex: 'female', ages: [24, 34], pick: 16, seed: 38, face: { pick: 0, seed: 11 }, at: [-1.0, .4], yaw: 28, head: { yaw: -20, pitch: -6 }, eyes: { yaw: -8 }, mood: { warm_affection: .8, amused_smirk: .5 },
    look: { skinHex: '#7d5138', hair: { id: 'twin_braids', color: '#1a1210' }, accessories: ['hoop_large'], wardrobe: [wear('cable_sweater', '#c8922f'), wear('chinos', '#3d4658'), wear('high_top', '#a33a2c')] },
    async hold(human, dress) {
      const chair = await model('wheelchair'), life = solvers.createIdleLife({ seed: 4, seekable: true });
      const plan = solvers.planPropel({ rider: human, chair: 'wheelchair', route: [[0, 0], [0, 6]] });
      // Just after the hands have taken the rims for another push.
      let t = 4;
      const phase = () => solvers.evaluatePropel(human, plan, t, { life }).phase;
      while (phase() === 'push') t += .02;
      while (phase() !== 'push') t += .02;
      t += .07;
      dress();
      moveAid(chair, solvers.evaluatePropel(human, plan, t, { life }).thing);
      return chair;
    } },
  { id: 'tiller', sex: 'male', ages: [62, 70], pick: 3, seed: 5, at: [1.12, .1], yaw: -40, head: { yaw: 22, pitch: 0 }, eyes: { yaw: 8 }, mood: { contentment: 1, warm_affection: .35 },
    look: { skinHex: '#d2a07f', hair: { id: 'textured_crop', color: '#8f8a84' }, accessories: ['rectangle_acetate'], wardrobe: [wear('field_jacket', '#5a5f45'), wear('oxford_shirt', '#b9cbe0'), wear('jeans', '#2c3a52'), 'hiking_boot'] },
    async hold(human, dress) {
      const scooter = await model('scooter'), life = solvers.createIdleLife({ seed: 9, seekable: true });
      const plan = solvers.planDrive({ vehicle: 'scooter', route: [[0, 0], [0, 6]], seed: 3 }), driver = solvers.fitDriver(human, plan);
      dress();
      moveAid(scooter, solvers.evaluateDrive(human, driver, plan, 3.4, { life }));
      return scooter;
    } },
  { id: 'frame', sex: 'female', ages: [72, 79], pick: 1, seed: 23, at: [.02, -.55], yaw: 4, head: { yaw: -4, pitch: -12 }, eyes: { yaw: -4 }, mood: { warm_affection: 1 },
    look: { skinHex: '#e3bda2', hair: { id: 'wavy_bob', color: '#d8d4cc' }, wardrobe: [wear('peacoat', '#7a3844'), wear('pintuck_blouse', '#f0ece2'), wear('pleated_trousers', '#4b4a50'), 'penny_loafer'] },
    async hold(human, dress) {
      const plan = solvers.planAided({ human, aid: 'walker', route: [[0, 0], [0, 4]] }), walker = createAid(plan.aid, { level });
      dress();
      human.setPose({});
      moveAid(walker, solvers.evaluateAided(human, plan, 5.2).aids.frame);
      return walker;
    } },
];

const plus = (a = {}, b = {}) => {
  const sum = { ...a };
  for (const [key, value] of Object.entries(b)) sum[key] = (sum[key] ?? 0) + value;
  return sum;
};

// The solvers pose the body. This adds the face and the glance of the picture to each pose they set.
function express(human, { head, eyes, mood, seed }) {
  const face = solvers.sampleFacialExpression(solvers.planFacialExpression({ blend: mood, intensity: .9 }, seed), 1.4, 480).expressions;
  const set = human.setPose, pupilSize = solvers.pupilSizeFor(solvers.pupilDiameter(3000));
  human.setPose = ({ gaze, ...pose } = {}, ...rest) => {
    const morphs = plus(pose.morphs, face);
    for (const name of Object.keys(face)) morphs[name] = Math.min(1, morphs[name]);
    return set.call(human, { ...pose, joints: { ...pose.joints, head: plus(pose.joints?.head, head) }, eyes: { ...pose.eyes, ...eyes }, morphs, pupilSize }, ...rest);
  };
}

const file = join(out, 'places.json'), places = existsSync(file) ? JSON.parse(readFileSync(file)) : {};
for (const one of cast) {
  if (only && only !== one.id) continue;
  const base = await loadHuman(join(bases, one.sex + '_base.glb'));
  const from = ({ pick, seed }) => samplePeople({ count: 40, age: one.ages, sex: one.sex, seed }).filter(p => p.sex === one.sex && !p.child)[pick];
  // Whoever sits in the wheelchair needs legs and arms that reach the footrests and the rims. The face may be of somebody else.
  const person = from(one), look = appearanceOf(person), { face, morphs } = appearanceOf(from(one.face ?? one));
  for (const name of ['face_narrow', 'face_soft']) look.morphs[name] = morphs[name];
  const { recipe } = fitPerson(base, person, { recipe: { ...look, face, accessories: [], ...one.look } });
  const human = assembleHuman(base, { ...recipe, level });
  human.setPose({});
  // The hands are fitted first, with a calm face.
  const aid = await one.hold(human, () => express(human, one));
  createHelperDriver(human)();
  createGarmentMotion(human).settle();
  human.refinePaused();
  aid.updateMatrixWorld(true);
  human.root.updateMatrixWorld(true);
  const middle = new Box3().setFromObject(aid).getCenter(new Vector3());
  human.root.attach(aid);
  writeFigure(join(out, one.id), describeFigure(human));
  places[one.id] = { from: [middle.x, middle.z], at: one.at, yaw: one.yaw };
  console.log(one.id, 'aged', person.age, 'saved');
  human.dispose();
}
writeFileSync(file, JSON.stringify(places));
