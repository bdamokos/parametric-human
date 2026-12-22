// The surfaces that an offline renderer draws. A part can bring its own film
// meshes, such as the layers of the eye, in place of its WebGL mesh.
export function eachSurface(human, visit) {
  human.root.updateMatrixWorld(true);
  human.root.traverseVisible(mesh => {
    if (!mesh.isMesh) return;
    const { film } = mesh.userData;
    for (const part of film?.meshes?.(human) ?? []) visit(part);
    if (!film?.hidden) visit(mesh);
  });
}
