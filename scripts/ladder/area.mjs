// Megapixels that the front of some meshes covers when a person of 1.75 m
// stands 1000 px tall. Cloth over cloth counts twice, as it is drawn twice.
import { DoubleSide, Vector3 } from 'three';

export function areaOf(human, names) {
  const [a, b, c] = Array.from({ length: 3 }, () => new Vector3());
  let area = 0;
  human.root.updateMatrixWorld(true);
  for (const mesh of human.lod[0]) if (names.test(mesh.material.name)) {
    const { index, attributes: { position } } = mesh.geometry, corners = index?.array, both = mesh.material.side === DoubleSide;
    const at = (k, out) => mesh.getVertexPosition(corners ? corners[k] : k, out).applyMatrix4(mesh.matrixWorld);
    for (let k = 0; k < (index ?? position).count; k += 3) {
      at(k, a); at(k + 1, b); at(k + 2, c);
      const front = ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
      area += both ? Math.abs(front) : Math.max(0, front);
    }
  }
  return area * (1000 / 1.75) ** 2 / 1e6;
}
