import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { bodyOf, opened, withWristJoints } from '../blender/limbs/wrist.mjs';
import { WRIST_BEND, followForearms } from '../src/shared/helpers.mjs';

const folder = process.env.HUMAN_BASES;

for (const family of ['female', 'male']) test('the skin of a bent wrist lies on a round curve: ' + family, { skip: !folder }, async () => {
  const bytes = await readFile(`${folder}/${family}_base.glb`), done = withWristJoints(bytes);
  assert.ok(withWristJoints(done).equals(done), 'a second pass changes nothing');
  const { jointOffsets } = opened(done).meta;
  assert.ok(Object.values(jointOffsets).every(moved => String(moved.hand_half_l) === String(moved.hand_l)), 'the joint goes with the hand of every shape');

  // The joints as they hang in the file, with nothing else of the figure.
  const file = opened(done), { skeleton, geometry } = bodyOf(file), { nodes } = file.json, bones = Object.fromEntries(skeleton.bones.map(b => [b.name, b]));
  for (const { name, children = [], translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] } of nodes) if (bones[name]) {
    bones[name].position.fromArray(translation);
    bones[name].quaternion.fromArray(rotation);
    bones[name].scale.fromArray(scale);
    for (const child of children) if (bones[nodes[child].name]) bones[name].add(bones[nodes[child].name]);
  }
  bones.Root.updateMatrixWorld(true);
  followForearms(skeleton);
  const place = b => new Vector3().setFromMatrixPosition(b.matrixWorld), turn = b => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(b.matrixWorld));
  const { position, skinIndex, skinWeight } = geometry.attributes, elbow = place(bones.lowerarm_l), wrist = place(bones.hand_l), fore = wrist.clone().sub(elbow), long = fore.length(), reach = WRIST_BEND * long;
  const across = new Vector3(0, 0, 1).cross(fore.normalize()).normalize(), rest = { lower: turn(bones.lowerarm_l), hand: turn(bones.hand_l) }, x = new Vector3(), y = new Vector3();
  for (const degrees of [0, 60, -60]) {
    const bend = new Quaternion().setFromAxisAngle(across, degrees * Math.PI / 180), hand = fore.clone().applyQuaternion(bend);
    bones.hand_l.quaternion.copy(rest.lower).invert().multiply(bend).multiply(rest.hand);
    bones.Root.updateMatrixWorld(true);
    let farthest = 0, seen = 0;
    for (let i = 0; i < position.count; i++) {
      const links = [0, 1, 2, 3].map(k => [skinIndex.getComponent(i, k), skinWeight.getComponent(i, k)]).filter(([, w]) => w);
      if (links.reduce((sum, [j, w]) => sum + (/^(lowerarm|hand).*_l$/.test(skeleton.bones[j].name) ? w : 0), 0) < .98) continue;
      const u = (x.fromBufferAttribute(position, i).sub(elbow).dot(fore) / long - 1) / (2 * WRIST_BEND) + .5;
      if (u <= 0 || u >= 1) continue;
      y.set(0, 0, 0);
      x.add(elbow);
      for (const [j, w] of links) y.addScaledVector(x.clone().applyMatrix4(skeleton.boneInverses[j]).applyMatrix4(skeleton.bones[j].matrixWorld), w);
      const middle = fore.clone().multiplyScalar(1 - u).addScaledVector(hand, u).normalize(), angle = Math.sign(degrees) * fore.angleTo(middle);
      x.sub(wrist).applyAxisAngle(across, angle).add(wrist).addScaledVector(middle, (1 - 2 * u) * reach).addScaledVector(fore, -((1 - u) ** 2) * reach).addScaledVector(hand, u * u * reach);
      farthest = Math.max(farthest, x.distanceTo(y));
      seen++;
    }
    assert.ok(seen > 60 && farthest < (degrees ? .004 : 1e-5), `${(1e3 * farthest).toFixed(2)} mm off at ${degrees} degrees, ${seen} points`);
  }
});
