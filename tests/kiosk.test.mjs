import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';

import { MathUtils, Quaternion, Vector3 } from 'three';
import { assembleHuman } from '../src/index.mjs';
import { contract } from '../src/contract.mjs';
import { loadHuman } from '../src/node/index.mjs';
import { createKioskProps } from '../src/props/kiosk.mjs';
import { createKioskReach } from '../src/solvers/kiosk.mjs';

const folder = process.env.HUMAN_BASES;
const p = new Vector3();

function drawnTip(human, suffix, plane, normal) {
  const mesh = human.lod[0].find(o => o.material.name === 'Human_skin');
  const { skinWeight, skinIndex } = mesh.geometry.attributes;
  let gap = Infinity;
  for (let i = 0; i < skinIndex.count; i++) {
    let bone = 0;
    for (let k = 1; k < 4; k++)
      if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, bone)) bone = k;
    const name = mesh.skeleton.bones[skinIndex.getComponent(i, bone)].name;
    if (name !== 'index_03_' + suffix) continue;
    const d = mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(plane).dot(normal);
    gap = Math.min(d, gap);
  }
  return gap;
}

function drawnDevice(device, plane, normal) {
  let gap = Infinity;
  device.traverse(o => {
    const vertices = o.geometry?.attributes.position;
    if (!vertices) return;
    for (let i = 0; i < vertices.count; i++)
      gap = Math.min(gap, p.fromBufferAttribute(vertices, i).applyMatrix4(o.matrixWorld).sub(plane).dot(normal));
  });
  return gap;
}

for (const family of ['female', 'male']) {
  test(family + ' standing and seated kiosk reach uses drawn surfaces and seeks', { skip: !folder && 'set HUMAN_BASES' }, async () => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')));
    try {
      for (const stance of ['standing', 'wheelchair']) for (const mode of ['button', 'card', 'phone', 'watch']) {
        const hand = (mode === 'phone' || mode === 'button') === (family === 'female') ? 'left' : 'right';
        const props = createKioskProps({ stance, mode, mounting: mode === 'button' ? 'wall' : 'pedestal' });
        const motion = createKioskReach(human, { props, hand,
          yaw: family === 'male' ? .31 : 0, origin: [.17, 0, .13] });
        try {
          const label = [family, stance, mode, hand].join(' ');
          const at = part => motion.sample(motion.duration * part);
          const rest = at(0);
          const foot = human.bones.foot_l.getWorldPosition(new Vector3());
          const contact = at(.50);
          assert.equal(motion.chair !== null, stance === 'wheelchair');
          assert.ok(!rest.active && !rest.contact);
          assert.ok(contact.active && !contact.unreachable,
            label + ' gap ' + contact.gap + ', hand gap ' + contact.handGap + ', point ' + contact.point.toArray()
              + ', reader ' + contact.plane.toArray() + ', wrist error ' + contact.arm.positionError + ', rotation error ' + contact.arm.orientationError);
          const { plane, normal } = contact;
          const gap = motion.device ? drawnDevice(motion.device, plane, normal) : drawnTip(human, hand[0], plane, normal);
          assert.ok(gap >= -.00008 && Math.abs(gap - contact.gap) < .00004, label + ' independently measured gap ' + gap);
          assert.ok(contact.handGap > -.0011, label + ' hand passes through face');
          assert.ok(human.bones.foot_l.getWorldPosition(new Vector3()).distanceTo(foot) < .001, label + ' foot slides during reach');
          const eye = human.bones.eye_r;
          const eyeDirection = plane.clone().sub(eye.getWorldPosition(new Vector3())).normalize();
          const eyeBind = human.skeleton.boneInverses[human.skeleton.bones.indexOf(eye)];
          const kappa = MathUtils.degToRad(contract.pose.kappa);
          const sight = new Vector3(Math.sin(kappa), 0, Math.cos(kappa))
            .applyQuaternion(new Quaternion().setFromRotationMatrix(eyeBind)).applyQuaternion(eye.getWorldQuaternion(new Quaternion()));
          assert.ok(eyeDirection.angleTo(sight) < .07, label + ' gaze misses the control');
          at(.28);
          assert.ok(!at(.82).active);
          const again = at(.50);
          assert.ok(again.point.distanceTo(contact.point) < 1e-7, label + ' pose depends on sample order');
          assert.ok(again.arm.elbow.distanceTo(contact.arm.elbow) < 1e-7, label + ' elbow depends on sample order');
          if (mode === 'button') {
            assert.equal(contact.travel, 1);
            assert.equal(at(.40).travel, 0);
          }
        } finally {
          motion.dispose();
          motion.dispose();
          assert.throws(() => motion.sample(0), /disposed/);
          assert.throws(() => createKioskReach(human, { props }), /props have been disposed/);
          assert.equal(motion.device?.parent ?? null, null);
        }
      }

      for (const [options, minGap] of [
        [{ height: 2.45, lateral: -.32, forward: 1.4 }, .3],
        [{ clearance: .03 }, .025],
      ]) {
        const button = createKioskReach(human, { props: createKioskProps(), ...options });
        try {
          const missed = button.sample(button.duration / 2);
          assert.ok(missed.unreachable && !missed.contact && !missed.active && !missed.travel);
          assert.ok(missed.gap > minGap);
        } finally {
          button.dispose();
        }
      }

      const props = createKioskProps();
      try {
        assert.throws(() => createKioskReach({ meta: { stage: 'minor' }, setPose() {} }, { props }), /assembled adult/);
        const running = createKioskReach(human, { props });
        human.dispose();
        assert.throws(() => running.sample(0), /figure has been disposed/);
        assert.throws(() => createKioskReach(human, { props }), /figure has been disposed/);
        running.dispose();
      } finally {
        props.dispose();
      }
    } finally {
      human.dispose();
    }
  });
}

test('dressed short woman taps the pedestal reader with her left watch from a wheelchair', { skip: !folder && 'set HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {
    age: 49, stature: 'short', build: 'soft', wardrobe: ['basic_top', 'trousers', 'court_sneaker'],
  });
  const watch = forward => createKioskReach(human, {
    props: createKioskProps({ mode: 'watch', stance: 'wheelchair', mounting: 'pedestal' }), hand: 'left', forward,
  });
  try {
    for (const forward of [.445, undefined]) {
      const label = 'watch at ' + (forward ?? 'default forward');
      const motion = watch(forward);
      try {
        const at = part => motion.sample(motion.duration * part);
        assert.ok(motion.device, label + ' has no rendered watch');
        const hit = part => {
          const frame = at(part);
          assert.ok(frame.contact && frame.active && !frame.unreachable,
            `${label} missed at ${part}, gap ${frame.gap}, hand gap ${frame.handGap}`);
          const gap = drawnDevice(motion.device, frame.plane, frame.normal);
          assert.ok(gap >= -.00008 && gap <= .0015 && Math.abs(gap - frame.gap) < .00004,
            `${label} at ${part}, rendered gap ${gap}`);
          return frame;
        };
        const hold = hit(.50);
        hit(.45);
        hit(.59);

        for (const part of [.64, .75, .85, .20, .30, .39]) {
          const frame = at(part);
          assert.ok(!frame.contact && !frame.active && frame.handGap >= -.00008,
            `${label} at ${part}, hand gap ${frame.handGap}`);
        }
        const sought = hit(.50);
        assert.ok(sought.point.distanceTo(hold.point) < 1e-7, label + ' contact point changes after seeking');
        assert.ok(sought.arm.elbow.distanceTo(hold.arm.elbow) < 1e-7, label + ' elbow changes after seeking');
      } finally {
        motion.dispose();
      }
    }

    const far = watch(1.4);
    try {
      const missed = far.sample(far.duration * .50);
      assert.ok(missed.unreachable && !missed.contact && !missed.active && missed.gap > .3,
        'distant reader gap ' + missed.gap);
    } finally {
      far.dispose();
    }
  } finally {
    human.dispose();
  }
});
