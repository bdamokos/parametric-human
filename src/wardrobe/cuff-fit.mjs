import { MathUtils, Vector3 } from 'three';

// A wrist socket and a cuff both follow the forearm. Measure the rigid
// parts once in bind space, after accessories have been installed and
// before shoulder relaxation saves the original cut. Returns how far each
// cuff went up, by side.
export function fitCuffs(figure, sleeves) {
  const p = new Vector3(), drawn = {};
  for (const { side, elbow, axis, cuff } of sleeves[0].data) {
    const socket = figure.bones['lowerarm_' + side].getObjectByName('socket_wrist_' + side);
    if (!socket?.children.length) continue;
    socket.updateWorldMatrix(true, true);
    let stop = Infinity;
    socket.traverse(part => {
      if (!part.isMesh) return;
      const { position } = part.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i).applyMatrix4(part.matrixWorld).sub(elbow);
        stop = Math.min(stop, p.dot(axis));
      }
    });
    // The shirt can extend beyond the jacket. Use the same shortening
    // for both layers, both resolutions, the vent and its fastenings.
    const patches = [];
    let edge = cuff;
    for (const { mesh } of sleeves) {
      const { position } = mesh.geometry.attributes;
      const vertices = [];
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i).sub(elbow);
        const d = p.dot(axis);
        if (d < .045 || d > cuff + .018 || p.addScaledVector(axis, -d).lengthSq() > .11 ** 2) continue;
        edge = Math.max(edge, d);
        vertices.push(i);
      }
      if (vertices.length) patches.push({ mesh, vertices });
    }
    const pull = Math.min(.070, edge + .003 - stop);
    if (pull <= 0) continue;
    drawn[side] = pull;
    for (const { mesh, vertices } of patches) {
      const { position } = mesh.geometry.attributes;
      for (const i of vertices) {
        p.fromBufferAttribute(position, i).sub(elbow);
        const d = p.dot(axis), t = MathUtils.smoothstep(d, .045, cuff - .036);
        // Release extra width over the thicker part of the forearm and
        // gather the displaced cloth just above the cuff band.
        const gather = Math.exp(-(((cuff - d - .068) / .017) ** 2));
        p.addScaledVector(axis, -d);
        p.setLength(p.length() + pull * t * (.16 + .14 * gather));
        p.addScaledVector(axis, d - pull * t).add(elbow);
        position.setXYZ(i, p.x, p.y, p.z);
      }
      position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  }
  return drawn;
}
