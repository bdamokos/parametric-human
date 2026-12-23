// Step 2 of the shoulder fit: skins, resting joints and bone transforms of one
// family over the training and the test poses.
//
//   HUMAN_BASES=build node blender/shoulder/poses.mjs female work/female
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Matrix4, Vector3 } from 'three';
import { assembleHuman, fittedPositions } from '../../src/index.mjs';
import { loadHuman } from '../../src/node/index.mjs';
import { shoulderGirdle } from '../../src/shared/shoulder-girdle.mjs';

const [family, out] = process.argv.slice(2), DEG = Math.PI / 180;
const BUILDS = ['standard', 'muscular', 'soft', 'lean', 'broad', 'athletic'];
const JOINTS = ['spine_03', 'neck_01', 'head', 'clavicle_l', 'scapula_l', 'upperarm_l', 'upperarm_half_l', 'upperarm_twist_01_l', 'upperarm_twist_02_l', 'lowerarm_l'];

// Elevation, plane and outward roll of the left arm in degrees, then controls.
const TRAINING = [
  [5, 40, 0], [30, 0, 0], [30, 90, 0], [60, 0, 0], [60, 60, 0], [60, 90, 0], [90, 0, 0], [90, 45, 0], [90, 90, 0],
  [120, 0, 0], [120, 45, 0], [120, 90, 0], [150, 10, 0], [150, 45, 0], [150, 90, 0], [175, 60, 0],
  [90, 130, 0], [60, 135, 0], [120, 130, 0], [40, -70, 0], [55, -80, 0], [60, -30, 0],
  [10, 40, 60], [10, 40, -70], [90, 0, 70], [90, 0, -70], [90, 90, 60], [90, 90, -60],
  [165, 45, 80], [165, 45, -80], [130, 90, 60], [135, 0, -64], [45, 45, 60], [45, 45, -60],
  [8, 40, 0, { lift: 22 }], [90, 90, 0, { protract: 20 }], [10, 40, 0, { protract: -18 }], [170, 50, 0, { lift: 22 }],
];
// Pose controls `raise`, `abduct` and `twist` on which the finished skin must not fold through itself.
const inwards = raise => 13 * Math.min(1, Math.max(0, (90 - raise) / 25)), TEST = [];
for (let raise = 0; raise <= 180; raise += 15) TEST.push([raise, inwards(raise), 0]);
for (let raise = 0; raise <= 180; raise += 30) for (const twist of [-60, 60]) TEST.push([raise, inwards(raise), twist]);
for (const abduct of [20, 45, 70, 90, 110, 135, 150, 165, 178]) TEST.push([0, abduct, 0]);
TEST.push([-30, 10, 0], [-50, 12, 0], [85, -38, 0], [110, -20, 0], [150, 25, 0], [130, 40, 0], [170, 10, 0]);

const source = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
const data = { joints: JOINTS, training: TRAINING, test: TEST, builds: {} }, skins = [];
for (const build of BUILDS) {
  const human = assembleHuman(source, build === 'standard' ? {} : { build }), { skeleton } = human;
  const girdle = shoulderGirdle(skeleton), mesh = human.lod[0].find(m => m.material.name === 'Human_skin');
  const index = Object.fromEntries(skeleton.bones.map((b, i) => [b.name, i])), chest = new Matrix4();
  const moved = name => skeleton.bones[index[name]].matrixWorld.clone().multiply(skeleton.boneInverses[index[name]]);
  // Row-major 3 × 4 transforms from the bind pose, seen from the chest.
  const transforms = () => {
    human.root.updateMatrixWorld(true);
    chest.copy(moved('spine_03')).invert();
    return JOINTS.map(name => chest.clone().multiply(moved(name)).transpose().toArray().slice(0, 12));
  };
  skins.push(Float32Array.from(fittedPositions(mesh)));
  human.setPose({});
  data.builds[build] = {
    rest: Object.fromEntries(JOINTS.map(name => [name, new Vector3().setFromMatrixPosition(skeleton.boneInverses[index[name]].clone().invert()).toArray()])),
    training: TRAINING.map(([elevation, plane, roll, controls = {}]) => {
      const across = Math.sin(elevation * DEG), along = new Vector3(across * Math.cos(plane * DEG), -Math.cos(elevation * DEG), across * Math.sin(plane * DEG));
      girdle.pose('l', girdle.aim('l', along, roll * DEG), controls);
      girdle.drive('l');
      return transforms();
    }),
    test: TEST.map(([raise, abduct, twist]) => {
      human.setPose({ joints: { shoulder_l: { raise, abduct, twist } } });
      return transforms();
    }),
  };
  human.dispose();
}
writeFileSync(out + '.json', JSON.stringify(data));
writeFileSync(out + '.bin', Buffer.concat(skins.map(s => Buffer.from(s.buffer))));
