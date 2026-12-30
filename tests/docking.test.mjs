import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Group, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import {
  DOCKING_SITES,
  composeSiteFrame,
  createDockingSolver,
  readSiteFrame,
  relativeSiteError,
  solveDocking,
} from 'parametric-human/solvers/docking';
import { syntheticHuman } from './support/synthetic.mjs';

const DEG = Math.PI / 180;

test('readSiteFrame resolves anatomical sites, prop sites, and computes exact relative errors', () => {
  // Catches broken site offsets, prop userData.sites lookup, or distance-offset sign errors.
  const figure = assembleHuman(syntheticHuman());
  figure.setPose({ surfaceY: 0 });

  for (const site of DOCKING_SITES) {
    const f = readSiteFrame(figure, site);
    assert.ok(Number.isFinite(f.position.lengthSq()), `non-finite site ${site}`);
    assert.ok(Math.abs(f.quaternion.length() - 1) < 1e-6, `non-unit quaternion on ${site}`);
  }

  const cup = new Group();
  cup.position.set(0.25, 1.15, 0.35);
  cup.userData.sites = {
    handle: { position: [-0.04, 0, 0], quaternion: [0, 0, 0, 1] },
  };
  const handle = readSiteFrame(cup, 'handle');
  assert.ok(handle.position.distanceTo(new Vector3(0.21, 1.15, 0.35)) < 1e-6);

  const fA = composeSiteFrame([0, 1, 0], new Quaternion());
  const fB = composeSiteFrame([0, 1, 0.05], new Quaternion());
  const err = relativeSiteError(fA, fB, { distanceOffset: -0.05 });
  assert.ok(err.positionError < 1e-9, 'distance offset along target Z should cancel gap');
  figure.dispose();
});

test('single-body docking aligns palm to cup and cheek to violin chinrest within ROM', () => {
  // Catches failure to converge on everyday figure-to-prop docking or broken ROM enforcement.
  const figure = assembleHuman(syntheticHuman());
  figure.setPose({ surfaceY: 0 });
  const solver = createDockingSolver({ iterations: 24 });

  // 1. Hand-to-cup handle with 1 cm clearance offset (ergonomic right-hand mug hold:
  // fingers wrapping forward +Z, palm facing inward +X).
  const chest = readSiteFrame(figure, 'chest');
  const cup = new Group();
  cup.position.set(chest.position.x - 0.16, chest.position.y - 0.06, chest.position.z + 0.32);
  const mugGripQ = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 90 * DEG)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 90 * DEG));
  cup.userData.sites = { handle: { position: [0, 0, -0.03], quaternion: mugGripQ.toArray() } };

  const cupRes = solver.solve(
    { person: { figure, rootMode: 'fixed' }, cup },
    [{
      id: 'hold_cup',
      source: { body: 'person', site: 'palm_r' },
      target: { body: 'cup', site: 'handle' },
      positionWeight: 1,
      orientationWeight: 0.4,
      distanceOffset: 0.01,
    }],
  );
  assert.ok(cupRes.maxPositionError < 0.015, `hand-to-cup missed by ${(cupRes.maxPositionError * 1000).toFixed(1)} mm`);

  // 2. Cheek-to-violin chinrest (head tilts/turns to meet violin site on left shoulder).
  figure.setPose({ surfaceY: 0 });
  const shoulderL = readSiteFrame(figure, 'shoulder_l');
  const violin = new Group();
  violin.position.set(shoulderL.position.x - 0.04, shoulderL.position.y + 0.09, shoulderL.position.z + 0.06);
  violin.userData.sites = {
    chinrest: { position: [0, 0.01, 0], quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 40 * DEG).toArray() },
  };
  const violinRes = solver.solve(
    { player: { figure, rootMode: 'fixed' }, violin },
    [{
      id: 'cheek_violin',
      source: { body: 'player', site: 'cheek_l' },
      target: { body: 'violin', site: 'chinrest' },
      positionWeight: 1,
      orientationWeight: 0.3,
    }],
  );
  assert.ok(violinRes.maxPositionError < 0.025, `cheek-to-violin missed by ${(violinRes.maxPositionError * 1000).toFixed(1)} mm`);
  figure.dispose();
});

test('priority tiers and compliance resolve competing constraints predictably', () => {
  // Catches broken nullspace priority ordering or ignored softness/compliance settings.
  const figure = assembleHuman(syntheticHuman());
  figure.setPose({ surfaceY: 0 });
  const handStart = readSiteFrame(figure, 'hand_r').position;

  // Two competing targets for the same hand: priority 0 must dominate priority 1.
  const targetA = handStart.clone().add(new Vector3(-0.04, 0.14, 0.18));
  const targetB = handStart.clone().add(new Vector3(-0.04, 0.14, 0.38));

  const res = solveDocking(
    { person: { figure, rootMode: 'fixed' } },
    [
      { id: 'primary', source: { body: 'person', site: 'hand_r' }, target: { position: targetA }, priority: 0, orientationWeight: 0 },
      { id: 'secondary', source: { body: 'person', site: 'hand_r' }, target: { position: targetB }, priority: 1, orientationWeight: 0 },
    ],
    { iterations: 20 },
  );
  assert.ok(res.constraints[0].positionError < 0.012, `priority 0 constraint drifted (${res.constraints[0].positionError})`);
  assert.ok(res.constraints[1].positionError > 0.15, 'priority 1 improperly overrode priority 0');

  // Higher compliance yields more under a shared stiff rival.
  figure.setPose({ surfaceY: 0 });
  const softRes = solveDocking(
    { person: { figure, rootMode: 'fixed' } },
    [
      { id: 'firm', source: { body: 'person', site: 'hand_r' }, target: { position: targetA }, priority: 0, compliance: 0, orientationWeight: 0 },
      { id: 'soft', source: { body: 'person', site: 'hand_r' }, target: { position: targetB }, priority: 0, compliance: 1.5, orientationWeight: 0 },
    ],
    { iterations: 20 },
  );
  assert.ok(softRes.constraints[0].positionError < softRes.constraints[1].positionError * 0.4, 'firm constraint did not dominate compliant rival');
  figure.dispose();
});

test('two-body docking aligns dance frame hold and medical exam while keeping feet planted', () => {
  // Catches broken multi-body Jacobian signs, grounded-foot drift, or fixed-body leakage.
  const a = assembleHuman(syntheticHuman());
  const b = assembleHuman(syntheticHuman());
  a.setPose({ surfaceY: 0, root: { x: 0, z: -0.26, yaw: 0 } });
  b.setPose({ surfaceY: 0, root: { x: 0, z: 0.26, yaw: Math.PI } });

  const aFootBefore = readSiteFrame(a, 'foot_l').position;
  const bFootBefore = readSiteFrame(b, 'foot_r').position;
  const faceEachOther = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);

  const danceRes = solveDocking(
    {
      leader: { figure: a, rootMode: 'grounded' },
      follower: { figure: b, rootMode: 'grounded' },
    },
    [
      {
        id: 'joined_hands',
        source: { body: 'leader', site: 'palm_l' },
        target: { body: 'follower', site: 'palm_r' },
        relativeRotation: faceEachOther,
        distanceOffset: 0.015,
        positionWeight: 1,
        orientationWeight: 0.5,
      },
      {
        id: 'back_frame',
        source: { body: 'leader', site: 'palm_r' },
        target: { body: 'follower', site: 'back' },
        distanceOffset: 0.02,
        positionWeight: 1,
        orientationWeight: 0.25,
      },
    ],
    { iterations: 24 },
  );

  assert.ok(danceRes.constraints[0].positionError < 0.02, `joined hands gap ${(danceRes.constraints[0].positionError * 1000).toFixed(1)} mm`);
  assert.ok(danceRes.constraints[1].positionError < 0.03, `back hold gap ${(danceRes.constraints[1].positionError * 1000).toFixed(1)} mm`);
  assert.ok(readSiteFrame(a, 'foot_l').position.distanceTo(aFootBefore) < 0.015, 'grounded leader foot slipped');
  assert.ok(readSiteFrame(b, 'foot_r').position.distanceTo(bFootBefore) < 0.015, 'grounded follower foot slipped');

  // Medical exam: fixed patient, movable clinician docking palm_r onto patient chest.
  a.setPose({ surfaceY: 0, root: { x: 0, z: -0.35, yaw: 0 } });
  b.setPose({ surfaceY: 0, root: { x: 0, z: 0.35, yaw: Math.PI } });
  const patientChestBefore = readSiteFrame(b, 'chest').position;

  const examRes = solveDocking(
    {
      clinician: { figure: a, rootMode: 'grounded' },
      patient: { figure: b, fixed: true },
    },
    [{
      id: 'stethoscope_chest',
      source: { body: 'clinician', site: 'palm_r' },
      target: { body: 'patient', site: 'chest' },
      relativeRotation: faceEachOther,
      distanceOffset: 0.025,
      positionWeight: 1,
      orientationWeight: 0.3,
    }],
    { iterations: 24 },
  );
  assert.ok(examRes.maxPositionError < 0.02, `stethoscope docking missed by ${(examRes.maxPositionError * 1000).toFixed(1)} mm`);
  assert.ok(readSiteFrame(b, 'chest').position.distanceTo(patientChestBefore) < 1e-6, 'fixed patient moved');

  a.dispose();
  b.dispose();
});

const basesDir = process.env.HUMAN_BASES;
test('real-base two-body docking converges cleanly on dressed adults', {
  skip: (!basesDir || !existsSync(join(basesDir, 'female_base.glb')) || !existsSync(join(basesDir, 'male_base.glb'))) && 'Set HUMAN_BASES with adult GLB bases',
}, async () => {
  const female = assembleHuman(await loadHuman(join(basesDir, 'female_base.glb')), {
    level: 'crowd',
    wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'],
  });
  const male = assembleHuman(await loadHuman(join(basesDir, 'male_base.glb')), {
    level: 'crowd',
    wardrobe: ['henley', 'jeans', 'court_sneaker'],
  });
  female.setPose({ surfaceY: 0, root: { x: 0, z: -0.28, yaw: 0 } });
  male.setPose({ surfaceY: 0, root: { x: 0, z: 0.28, yaw: Math.PI } });

  const res = solveDocking(
    {
      a: { figure: female, rootMode: 'grounded' },
      b: { figure: male, rootMode: 'grounded' },
    },
    [{
      id: 'hand_hold',
      source: { body: 'a', site: 'palm_l' },
      target: { body: 'b', site: 'palm_r' },
      distanceOffset: 0.015,
      positionWeight: 1,
      orientationWeight: 0.4,
    }],
    { iterations: 24 },
  );
  assert.ok(res.maxPositionError < 0.02, `real-base hand hold missed by ${(res.maxPositionError * 1000).toFixed(1)} mm`);
  female.dispose();
  male.dispose();
});
