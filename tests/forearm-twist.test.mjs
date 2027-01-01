// The skin of a forearm turns with the palm: not at the elbow, nearly all of it at the wrist.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { rigFigure, writeVRM } from 'parametric-human/export/formats';
import { bakePerson } from '../src/crowd/index.mjs';
import { assembleHuman } from '../src/index.mjs';
import { clothTurn, forearmTwists, halfWrist } from '../src/shared/helpers.mjs';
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

// Catches skin measured with the forearm where it was before: a thumb then jumps on its phone.
test('the skin is in place as soon as a solver has updated the hand alone', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), { upperarm_l: upper, hand_l: hand } = human.bones, places = () => forearmTwists('l').map(name => human.bones[name].matrixWorld.toArray());
  human.setPose({ joints: { shoulder_l: { raise: 20 }, elbow_l: { flex: 30 } } });
  human.root.updateMatrixWorld(true);
  upper.rotateX(1);
  hand.rotateY(1);
  hand.updateWorldMatrix(true, true);
  const early = places();
  human.root.updateMatrixWorld(true);
  assert.deepEqual(early, places());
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

// Catches a constraint with the wrong axis, source or share, which wrings the forearm in every program that plays the avatar.
test('a program that turns the hand of an avatar turns the skin of its forearm along', async () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), bytes = await writeVRM(rigFigure(human), { meta: { name: 'Ada', authors: ['Studio'] } });
  const { nodes, extensionsUsed } = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true))));
  assert.ok(extensionsUsed.includes('VRMC_node_constraint'));
  const q = ({ rotation = [0, 0, 0, 1] }) => new Quaternion(...rotation), at = name => nodes.findIndex(node => node.name === name);
  for (const side of ['l', 'r']) {
    const hand = nodes[at('hand_' + side)], along = new Vector3(...hand.translation).normalize();
    // The hand turned by 80 degrees about the forearm and bent on top of it.
    const turned = new Quaternion().setFromAxisAngle(along, 80 * DEG).multiply(q(hand));
    forearmTwists(side).forEach((name, k) => {
      const node = nodes[at(name)], roll = node.extensions?.VRMC_node_constraint.constraint.roll;
      if (!k) return assert.equal(roll, undefined);
      assert.equal(roll.source, at('hand_' + side));
      // The roll constraint as its specification puts it. Both joints hang on the forearm.
      const rest = q(node), axis = new Vector3(...{ X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[roll.rollAxis]);
      const delta = q(hand).multiply(q(hand).invert().multiply(turned)).multiply(q(hand).invert()), local = rest.clone().invert().multiply(delta).multiply(rest);
      const target = rest.clone().multiply(new Quaternion().setFromUnitVectors(axis, axis.clone().applyQuaternion(local)).invert()).multiply(local), found = rest.clone().slerp(target, roll.weight).premultiply(rest.clone().invert());
      const wanted = new Quaternion().setFromAxisAngle(along, [0, .43, .86][k] * 80 * DEG);
      assert.ok(found.angleTo(wanted) < .02, `${name} is ${found.angleTo(wanted) / DEG} degrees off`);
    });
  }
  human.dispose();
});

// Catches skin at the wrist that turns half-way with the palm in a program that plays the avatar, and wrings there.
test('a program that turns and bends the hand of an avatar takes the joint in its wrist along', async () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), bytes = await writeVRM(rigFigure(human), { meta: { name: 'Ada', authors: ['Studio'] } });
  const { nodes } = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true))));
  const q = ({ rotation = [0, 0, 0, 1] }) => new Quaternion(...rotation), at = name => nodes.findIndex(node => node.name === name), above = i => nodes.findIndex(({ children }) => children?.includes(i));
  for (const side of ['l', 'r']) for (const [turn, bend] of [[80, 0], [-80, 0], [0, 60], [80, 40], [-60, -50]]) {
    const i = at('hand_half_' + side), hand = nodes[at('hand_' + side)], holder = nodes[above(i)], still = q(hand), along = new Vector3(...hand.translation).normalize(), across = new Vector3(0, 0, 1).cross(along).normalize();
    assert.equal(above(above(i)), above(at('hand_' + side)), 'it hangs on the forearm');
    const turned = new Quaternion().setFromAxisAngle(across, bend * DEG).multiply(new Quaternion().setFromAxisAngle(along, turn * DEG)).multiply(still), delta = still.clone().invert().multiply(turned);
    // Both constraints as their specification puts them.
    const rest = q(holder), { roll } = holder.extensions.VRMC_node_constraint.constraint, { rotation } = nodes[i].extensions.VRMC_node_constraint.constraint, axis = new Vector3(0, 1, 0);
    assert.deepEqual([roll.source, roll.rollAxis, rotation.source], [at('hand_' + side), 'Y', at('hand_' + side)]);
    const local = rest.clone().invert().multiply(still).multiply(delta).multiply(still.clone().invert()).multiply(rest);
    const rolled = rest.clone().slerp(rest.clone().multiply(new Quaternion().setFromUnitVectors(axis, axis.clone().applyQuaternion(local)).invert()).multiply(local), roll.weight);
    const found = rolled.multiply(q(nodes[i]).slerp(q(nodes[i]).multiply(delta), rotation.weight)).multiply(q(nodes[i]).invert());
    const half = { quaternion: new Quaternion(), position: new Vector3() };
    halfWrist(half, { quaternion: turned, position: new Vector3(...hand.translation) }, still);
    const off = found.angleTo(half.quaternion.multiply(still.clone().invert())) / DEG;
    assert.ok(off < (turn && bend ? 10 : 3), `turned ${turn} and bent ${bend}, hand_half_${side} is ${off.toFixed(1)} degrees off`);
  }
  human.dispose();
});

// Catches a bake that hangs the skin below the elbow on the upper arm: the joints that carry it are small, and their parent carries none.
test('the elbow of somebody in a crowd bends with the forearm', () => {
  const asset = syntheticHuman(), id = new Map();
  asset.scene.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const { bones, boneInverses } = mesh.skeleton, { position, skinIndex, skinWeight } = mesh.geometry.attributes, p = new Vector3();
    bones.forEach((bone, i) => id.set(bone.name, i));
    for (const side of ['l', 'r']) {
      const lower = id.get('lowerarm_' + side), along = bones[id.get('hand_' + side)].position;
      for (let i = 0; i < position.count; i++) {
        if (skinIndex.getX(i) !== lower) continue;
        const s = p.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[lower]).dot(along) / along.lengthSq(), near = Math.min(1, Math.max(0, 1 - s / .46));
        skinIndex.setXYZW(i, ...['twist_00_', 'fold_', 'twist_01_'].map(name => id.get('lowerarm_' + name + side)), 0);
        skinWeight.setXYZW(i, .45 * near, .55 * near, 1 - near, 0);
      }
    }
  });
  const human = assembleHuman(asset, { level: 'crowd' }), { joints } = bakePerson(human, { levels: [{ triangles: 1200, texels: 64, reach: .03, samples: 1 }] });
  for (const side of ['l', 'r']) assert.ok(joints.includes('lowerarm_' + side), 'the skin below the elbow has no joint of the forearm: ' + joints);
  human.dispose();
});
