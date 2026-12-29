import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createDesk } from 'parametric-human/props/desk';
import { createGarmentMotion, createPocketHands, measureOutline, planSitting, planStanding, prepareClothes } from 'parametric-human/solvers';
import { createCatch, createJump, createStepDown, createStretch, createThrow } from 'parametric-human/solvers/athletic';
import { evaluateCarEntry, evaluateDriving, fitCarDriver, planCarEntry, planDriving } from 'parametric-human/solvers/driving';
import { createFloorPosture, floorToStand, standToFloor } from 'parametric-human/solvers/floor-postures';
import { createQueueActor, describeQueuer, planQueue } from 'parametric-human/solvers/queue';
import { evaluateScooterRide, fitScooterRider, planScooterRide } from 'parametric-human/solvers/scooter';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers/sit-to-stand';
import { createTerrainStance, createTerrainWalk } from 'parametric-human/solvers/terrain';
import { evaluateClosePose, planClosePose } from '../src/solvers/close-pose.mjs';
import { planDeskWork } from '../src/solvers/desk-work.mjs';
import { createFloorMotion } from '../src/solvers/floor.mjs';
import { createLean } from '../src/solvers/lean.mjs';
import { planLounging } from '../src/solvers/lounging.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const rest = { surfaceY: 0 };
const outfits = {
  coat: ['male', ['oxford_shirt', 'chinos', 'derby', 'blazer']],
  knit: ['female', ['breton', 'chinos', 'court_sneaker']],
  skirt: ['female', ['breton', 'a_line_skirt', 'court_sneaker']],
};

function snapshots(figure) {
  const garments = [...new Set(figure.lod.flat())].filter(mesh => mesh.material.name.startsWith('Garment_'));
  assert.ok(garments.length > 1, 'the test figure must be dressed');
  return garments.map(mesh => {
    const { position, normal } = mesh.geometry.attributes;
    return { mesh, points: position.array.slice(), normals: normal.array.slice() };
  });
}

function staysCut(snapshots, test) {
  for (const { mesh, points, normals } of snapshots) {
    const { position, normal } = mesh.geometry.attributes;
    let most = 0;
    for (let i = 0; i < points.length; i += 3) {
      most = Math.max(most, Math.hypot(position.array[i] - points[i], position.array[i + 1] - points[i + 1], position.array[i + 2] - points[i + 2]));
    }
    const label = `${test}, ${mesh.material.name}`;
    assert.equal(most, 0, `${label} changed by ${(1000 * most).toFixed(3)} mm`);
    assert.ok(normal.array.every((value, i) => value === normals[i]), `${label} changed the garment normals`);
  }
}

function sample(motion) {
  try {
    for (const progress of [0, .4, 1]) motion.sample(motion.duration * progress);
  } finally { motion.dispose(); }
}

test('solvers leave crowd garments in their original cut at rest', async t => {
  const folder = process.env.HUMAN_BASES;
  const bases = new Map();
  async function figure(outfit) {
    const [family, wardrobe] = outfits[outfit];
    if (!bases.has(family)) bases.set(family, folder ? await loadHuman(join(folder, family + '_base.glb')) : syntheticHuman({ family }));
    return assembleHuman(bases.get(family), { level: 'crowd', wardrobe });
  }

  const cases = [
    ['counter lean in a blazer', ['coat'], human => sample(createLean(human, { kind: 'counter' }))],
    ['counter lean in a knit', ['knit'], human => sample(createLean(human, { kind: 'counter' }))],
    ['wall lean with pockets', ['knit'], human => sample(createLean(human, { kind: 'wall', hands: 'pockets' }))],
    ['sitting with folded arms', ['knit'], human => human.setPose(planSitting(human, { seat: .45, seed: 3, hands: 'crossed' }).pose)],
    ['standing with folded arms', ['knit'], human => planStanding(human, { seed: 1, uses: ['crossed'] })],
    ['lounging', ['knit'], human => human.setPose(planLounging(human, { seed: 1 }).pose)],
    ['hands in pockets', ['knit'], human => {
      const cut = snapshots(human);
      const hands = createPocketHands(human, { left: 'auto', right: 'auto' });
      try {
        hands.apply();
        staysCut(cut, 'hands still in the pockets');
      } finally { hands.dispose(); }
    }],
    ['preparing clothes', ['coat'], async human => {
      const ready = await prepareClothes(human, { poses: [() => assert.fail('crowd cloth needs no poses prepared')] });
      assert.equal(ready, true);
    }],
    ['explicit garment motion', ['coat'], human => {
      const motion = createGarmentMotion(human);
      try {
        human.setPose({ joints: { hip_l: { raise: 70 }, elbow_r: { flex: 95 } } });
        motion.settle();
      } finally { motion.dispose(); }
    }],
    ['kneeling', ['knit'], human => sample(createFloorMotion(human, { stance: 'kneel' }))],
    ['floor posture', ['skirt'], human => {
      const motion = createFloorPosture(human, { posture: 'side_sit' });
      try { motion.pose(); } finally { motion.dispose(); }
    }],
    ['rising from the floor', ['skirt'], human => sample(floorToStand(human, { from: 'side_sit' }))],
    ['lowering to the floor', ['coat'], human => sample(standToFloor(human, { to: 'side_sit' }))],
    ['rising from a chair', ['knit'], ({ skeleton }) => {
      const plan = planSitToStand({ skeleton });
      evaluateSitToStandPose(skeleton, plan, .4 * plan.duration);
    }],
    ['terrain stance', ['knit'], human => createTerrainStance(human, { sample: (x, z) => .04 * x + .02 * z }).conform()],
    ['terrain walk', ['knit'], human => sample(createTerrainWalk(human, { sample: () => 0, targetPos: { x: 0, z: 1 } }))],
    ['jump', ['knit'], human => sample(createJump(human))],
    ['step down', ['knit'], human => sample(createStepDown(human))],
    ['throw', ['knit'], human => sample(createThrow(human))],
    ['catch', ['knit'], human => sample(createCatch(human))],
    ['stretch', ['knit'], human => sample(createStretch(human))],
    ['queue actor', ['knit'], human => {
      const person = describeQueuer(human, measureOutline(human), { seed: 1 });
      const { people } = planQueue({ people: [person], path: [{ x: 0, z: 0 }, { x: 0, z: -5 }], service: 60, duration: 10 });
      createQueueActor(human, people[0], { people })(3);
    }],
  ];
  // These solvers fit contact on the fingers. The synthetic hands are smooth capsules.
  const fittedHands = [
    ['desk work', ['knit'], human => {
      const desk = createDesk();
      try { human.setPose(planDeskWork(human, { ...desk.layout, seed: 2 }).pose(.4)); }
      finally { desk.dispose(); }
    }],
    ['entering and driving a car', ['knit'], human => {
      const driver = fitCarDriver(human), entry = planCarEntry(driver), drive = planDriving(driver);
      evaluateCarEntry(driver, entry, .4 * entry.duration);
      evaluateDriving(driver, drive, .4 * drive.duration);
    }],
    ['riding a scooter', ['knit'], human => {
      const rider = fitScooterRider(human), plan = planScooterRide(rider);
      evaluateScooterRide(rider, plan, .4 * plan.duration);
    }],
    ['embrace', ['coat', 'knit'], (a, b) => {
      const plan = planClosePose(a, b);
      evaluateClosePose(plan, .5 * plan.duration);
    }],
  ];
  if (!folder) t.diagnostic('Desk work, driving, scooter riding and close poses use the built adult hands from HUMAN_BASES.');
  for (const [name, outfits, run] of folder ? [...cases, ...fittedHands] : cases) await t.test(name, async () => {
    const figures = [];
    try {
      for (const outfit of outfits) figures.push(await figure(outfit));
      figures.forEach(human => human.setPose(rest));
      const cut = figures.map(snapshots);
      await run(...figures);
      for (const [i, human] of figures.entries()) {
        human.setPose(rest);
        staysCut(cut[i], name);
      }
    } finally { figures.forEach(human => human.dispose()); }
  });
});
