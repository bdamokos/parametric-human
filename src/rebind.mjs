import { Matrix4, Skeleton, Vector3 } from 'three';

// Fit the skeleton to an identity. Moves each joint by its weighted offsets and
// gives all meshes one shared skeleton per figure with fresh inverse binds. Call it in the
// bind pose, before posing or fitting anything to the body.
export function rebind({ root, bones, meshes }, jointOffsets, identity) {
  const template = meshes[0]?.skeleton;
  if (!template || meshes.some(mesh => mesh.skeleton !== template) || template.bones.some(b => !bones[b.name])) {
    throw new Error('Expected meshes that share one skeleton');
  }
  const active = Object.entries(jointOffsets).filter(([name]) => identity[name]);
  const toParent = new Matrix4(), offset = new Vector3();
  root.updateMatrixWorld(true);
  // A joint still holds its old world position when its parent has moved.
  root.traverse(bone => {
    if (!bone.isBone) return;
    bone.position.setFromMatrixPosition(bone.matrixWorld);
    for (const [name, offsets] of active) {
      if (offsets[bone.name]) bone.position.addScaledVector(offset.fromArray(offsets[bone.name]), identity[name]);
    }
    bone.position.applyMatrix4(toParent.copy(bone.parent.matrixWorld).invert());
    bone.updateWorldMatrix(false, false);
  });
  const skeleton = new Skeleton(template.bones.map(bone => bones[bone.name]));
  for (const mesh of meshes) mesh.bind(skeleton, mesh.bindMatrix);
  return skeleton;
}
