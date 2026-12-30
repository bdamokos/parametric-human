import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { assembleBaby } from 'parametric-human/babies';
import {
  APERTURE_PRESETS,
  aperturePose,
  createMouthAperture,
  driveMouthAperture,
  measureMouthAperture,
} from 'parametric-human/mouth/aperture';
import { loadBaby, loadChild, loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

test('aperturePose maps everyday SFW presets to valid morphs and cheek/seal hooks', () => {
  // Catches invalid preset weights, inverted cheek suck/puff signs, or out-of-range jaw parameters.
  for (const name of Object.keys(APERTURE_PRESETS)) {
    const entry = aperturePose({ preset: name });
    assert.ok(entry.morphs && typeof entry.morphs === 'object', `${name} missing morphs`);
    for (const [k, v] of Object.entries(entry.morphs)) {
      assert.ok(v >= 0 && v <= 1, `${name} morph ${k}=${v} out of [0, 1]`);
    }
  }
  const rest = aperturePose({ preset: 'rest' });
  const straw = aperturePose({ preset: 'sip_straw' });
  const trumpet = aperturePose({ preset: 'trumpet' });
  const dental = aperturePose({ preset: 'dental_exam' });

  assert.ok(rest.morphs.jaw_open < straw.morphs.jaw_open);
  assert.ok(straw.morphs.jaw_open < dental.morphs.jaw_open);
  assert.ok(straw.morphs.expr_cheek_suck > 0 && straw.morphs.expr_cheek_puff_l === 0, 'straw should suck cheeks');
  assert.ok(trumpet.morphs.expr_cheek_puff_l > 0 && trumpet.morphs.expr_cheek_suck === 0, 'trumpet should puff cheeks');
  assert.ok(trumpet.morphs.expr_lip_seal > dental.morphs.expr_lip_seal);

  // Asymmetric cheek distension and jaw lateral shift validation.
  const asym = aperturePose({ radius: 0.008, cheekDistension: { left: 0.6, right: -0.2 }, side: 3 });
  assert.equal(asym.morphs.expr_cheek_puff_l, 0.6);
  assert.equal(asym.morphs.expr_cheek_puff_r, 0);
  assert.equal(asym.morphs.expr_cheek_suck, 0.2);
  assert.equal(asym.mouth.side, 3);
  assert.throws(() => aperturePose({ side: 12 }), RangeError);
  assert.throws(() => aperturePose({ preset: 'unknown_preset' }), RangeError);
});

test('measureMouthAperture provides orthonormal world and head-local frames that track head motion', () => {
  // Catches broken frame basis, flipped oral entry axis, or stale head transforms.
  const figure = assembleHuman(syntheticHuman());
  const ctrl = createMouthAperture(figure);

  figure.setPose({ surfaceY: 0 });
  const m0 = ctrl.drive({ preset: 'spoon' });
  const { frame: f0, localFrame: lf0 } = m0;

  // Orthonormal basis with entry == -outward and left × up == outward.
  assert.ok(Math.abs(f0.left.length() - 1) < 1e-6);
  assert.ok(Math.abs(f0.up.length() - 1) < 1e-6);
  assert.ok(Math.abs(f0.outward.length() - 1) < 1e-6);
  assert.ok(f0.entry.clone().add(f0.outward).length() < 1e-6, 'entry axis must oppose outward');
  assert.ok(new Vector3().crossVectors(f0.left, f0.up).distanceTo(f0.outward) < 1e-5, 'non right-handed basis');
  assert.equal(m0.minorSafe, true);

  // Turning the head rotates the world frame while preserving the head-local frame.
  const mTurn = ctrl.drive({ preset: 'spoon' }, { pose: { surfaceY: 0, joints: { head: { yaw: 35, pitch: -15 } } } });
  assert.ok(mTurn.frame.outward.angleTo(f0.outward) > 0.4, 'world outward axis failed to rotate with head');
  assert.ok(mTurn.localFrame.origin.distanceTo(lf0.origin) < 1e-4, 'head-local origin drifted on head turn');
  assert.ok(mTurn.localFrame.outward.angleTo(lf0.outward) < 1e-4, 'head-local outward drifted on head turn');

  const site = ctrl.siteFrame();
  assert.ok(site.position.distanceTo(mTurn.frame.origin) < 1e-6);
  assert.ok(site.radius >= 0 && Number.isFinite(site.height));
  figure.dispose();
});

const basesDir = process.env.HUMAN_BASES;
for (const file of ['female_base.glb', 'male_base.glb']) {
  test(`real-base mouth aperture calibrates opening monotonically on ${file}`, {
    skip: (!basesDir || !existsSync(join(basesDir, file))) && 'Set HUMAN_BASES with adult GLB bases',
  }, async () => {
    const figure = assembleHuman(await loadHuman(join(basesDir, file)), { level: 'crowd' });
    const rest = driveMouthAperture(figure, { preset: 'rest' });
    const straw = driveMouthAperture(figure, { preset: 'sip_straw' });
    const spoon = driveMouthAperture(figure, { preset: 'spoon' });
    const dental = driveMouthAperture(figure, { preset: 'dental_exam' });

    assert.ok(rest.opening.height <= 0.002, `rest mouth should be closed, got ${rest.opening.height}`);
    assert.ok(straw.opening.height > rest.opening.height, 'straw should open beyond rest');
    assert.ok(spoon.opening.height > straw.opening.height, 'spoon should open wider than straw');
    assert.ok(dental.opening.height > spoon.opening.height + 0.005, 'dental exam should open clearly wider than spoon');
    assert.ok(dental.opening.radius > 0.012, `dental exam radius too small: ${dental.opening.radius}`);
    assert.ok(dental.opening.area > spoon.opening.area);

    // Cheek puff hook on trumpet preset.
    const trumpet = driveMouthAperture(figure, { preset: 'trumpet' });
    assert.ok(trumpet.cheek.distension > 0.15, 'trumpet should report positive cheek distension');

    // Explicit closed-loop radius target check (14 mm radius -> ~28 mm height).
    const custom = driveMouthAperture(figure, { radius: 0.014, rounding: 0.15 });
    assert.ok(Math.abs(custom.opening.height - 0.028) < 0.006, `calibrated opening ${custom.opening.height} missed 0.028 m target`);
    figure.dispose();
  });
}

test('mouth aperture works safely on clothed child and baby bases without touching adult skin layers', {
  skip: (!basesDir || !existsSync(join(basesDir, 'child_07.glb'))) && 'Set HUMAN_BASES with child bases',
}, async () => {
  // Catches accidental adult-only morph/skin access or minor safety regressions.
  const child = assembleChild(await loadChild(join(basesDir, 'child_07.glb')), { level: 'crowd' });
  const beforeMeshes = child.lod[0].length;
  const spoon = driveMouthAperture(child, { preset: 'spoon' });
  const dental = driveMouthAperture(child, { preset: 'dental_exam' });
  assert.equal(spoon.minorSafe, true);
  assert.equal(child.lod[0].length, beforeMeshes);
  assert.ok(dental.opening.height > spoon.opening.height, 'child dental exam should open wider than spoon');
  child.dispose();

  if (existsSync(join(basesDir, 'baby.glb'))) {
    const baby = assembleBaby(await loadBaby(join(basesDir, 'baby.glb')), { ageMonths: 6, level: 'crowd' });
    const sip = driveMouthAperture(baby, { preset: 'sip_cup' });
    assert.equal(sip.minorSafe, true);
    assert.ok(Number.isFinite(sip.frame.origin.lengthSq()));
    baby.dispose();
  }
});
