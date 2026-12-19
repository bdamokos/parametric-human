import { Matrix4 } from 'three';

// Add a mesh to a figure, either rigidly to a joint or skinned to the figure's
// skeleton. A rigid mesh in template space was authored against the base without
// an identity, so it first moves by the same offset as its joint. In fitted
// space it already matches the morphed body. With a socket, the mesh's own
// transform is relative to that socket.
export function attachMesh(figure, mesh, { lod = [0, 1], bone, socket, space = 'template' } = {}, jointShift = null) {
  const levels = [lod].flat();
  if (!mesh?.isMesh) throw new TypeError('Expected a mesh');
  if (!levels.length || levels.some(level => !figure.lod[level])) throw new RangeError('Unknown LOD');
  if (bone && socket) throw new TypeError('Expected a joint or a socket, not both');
  if (socket) {
    figure.socket(socket).add(mesh);
    mesh.userData.contact = false;
  } else if (bone) {
    if (!figure.bones[bone]) throw new RangeError('Unknown joint ' + bone);
    if (!['template', 'fitted'].includes(space)) throw new RangeError('Expected space template or fitted');
    if (space === 'template' && jointShift) {
      mesh.position.add(jointShift(bone));
      mesh.updateMatrix();
    }
    figure.bones[bone].attach(mesh);
    mesh.userData.contact = false;
  } else {
    if (!mesh.isSkinnedMesh) throw new TypeError('A mesh without a joint or socket must be a SkinnedMesh');
    figure.root.add(mesh);
    mesh.bind(figure.skeleton, new Matrix4());
  }
  for (const level of levels) figure.lod[level].push(mesh);
  return mesh;
}
