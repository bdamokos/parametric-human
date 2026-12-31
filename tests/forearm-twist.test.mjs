// The skin of a forearm turns with the palm: not at the elbow, nearly all of it at the wrist.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from '../src/index.mjs';
import { clothTurn, forearmTwists } from '../src/shared/forearm-twist.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const DEG = Math.PI / 180, world = bone => bone.getWorldQuaternion(new Quaternion());

// Each helper against the same arm with a palm that has not turned, in degrees about the forearm.
function turns(human, flex, inElbow, inWrist) {
  const { lowerarm_l: lower, hand_l: hand } = human.bones, axis = hand.position.clone().normalize(), helpers = forearmTwists('l').map(name => human.bones[name]);
  human.setPose({ joints: { shoulder_l: { raise: 20 }, elbow_l: { flex }, wrist_l: { flex: 25 } } });
  const before = helpers.map(world), along = axis.clone().applyQuaternion(world(lower));
  hand.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, inWrist * DEG));
  lower.quaternion.multiply(new Quaternion().setFromAxisAngle(axis, inElbow * DEG));
  human.root.updateMatrixWorld(true);
  return helpers.map((bone, k) => {
    const q = world(bone).multiply(before[k].invert());
    assert.ok(along.clone().applyQuaternion(q).angleTo(along) < 1e-4, bone.name + ' leaves the line of the forearm');
    return 2 * Math.atan2(new Vector3(q.x, q.y, q.z).dot(along), q.w) / DEG;
  });
}

test('the skin turns by the same shares whether a solver turned the forearm, the wrist or both', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' });
  for (const flex of [0, 85, 140]) for (const [elbow, wrist] of [[80, 0], [0, 80], [69, 11], [-60, -20], [90, -60]]) {
    const found = turns(human, flex, elbow, wrist);
    [0, .43, .86].forEach((share, k) => assert.ok(Math.abs(found[k] - share * (elbow + wrist)) < .02, `joint ${k} turned ${found[k]} of ${elbow} + ${wrist} at ${flex}`));
  }
  human.dispose();
});

test('a watch turns with the skin at the wrist', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' });
  assert.equal(human.socket('wrist_l').parent.name, 'lowerarm_twist_02_l');
  human.dispose();
});

// Catches a turn that is read the other way round at some bend, which flips the skin from one frame to the next.
test('the skin never jumps while the elbow bends and the palm turns', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), { lowerarm_l: lower, hand_l: hand } = human.bones, axis = hand.position.clone().normalize(), helpers = forearmTwists('l').map(name => human.bones[name]);
  const spun = new Quaternion(), at = (flex, twist, inElbow) => {
    human.setPose({ joints: { shoulder_l: { raise: 30, abduct: 20 }, elbow_l: { flex }, wrist_l: { flex: 40 * Math.sin(flex / 20), twist } } });
    lower.quaternion.multiply(spun.setFromAxisAngle(axis, inElbow * DEG));
    human.root.updateMatrixWorld(true);
    return helpers.map(bone => bone.quaternion.clone());
  };
  const smooth = (what, path) => {
    let before = at(...path(0));
    for (let k = 1; k <= 180; k++) {
      const now = at(...path(k / 180));
      now.forEach((q, i) => assert.ok(q.angleTo(before[i]) < 2.5 * DEG, `${what}: ${helpers[i].name} jumps by ${q.angleTo(before[i]) / DEG} at step ${k}`));
      before = now;
    }
  };
  for (const palm of [-85, 0, 85]) {
    smooth('elbow, palm ' + palm, s => [150 * s, palm, 0]);
    smooth('elbow, forearm ' + palm, s => [150 * s, 0, palm]);
  }
  for (const flex of [0, 90, 150]) {
    smooth('palm at ' + flex, s => [flex, 180 * s - 90, 0]);
    smooth('forearm at ' + flex, s => [flex, 0, 180 * s - 90]);
  }
  human.dispose();
});

// Catches sleeves that wring in the crook, where the cloth is pressed between the limbs.
test('a sleeve hardly turns in its first fifth and is with the skin at the cuff', () => {
  const turned = share => { const [, half, whole] = clothTurn(share); return half / 2 + whole; };
  assert.ok(turned(.18) < .1 && turned(.18) > 0);
  assert.equal(turned(.92), 1);
  for (let s = -.2; s < 1.2; s += .05) assert.ok(Math.abs(clothTurn(s).reduce((a, b) => a + b) - 1) < 1e-9 && turned(s + .05) >= turned(s));
});
