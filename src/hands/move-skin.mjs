import { Vector3 } from 'three';
import { plain } from '../geometry.mjs';

// Moves points of the skin by `ways`, from their number to a vector in metres,
// and lets the light turn with them. `known` tells solvers to leave the change out.
export function* moveSkin({ geometry }, ways, points, known = true) {
  const { index, userData, attributes: { position, normal } } = geometry, full = userData.fullPosition;
  const faces = [], corners = plain(index), moved = new Uint8Array(position.count);
  for (const i of ways.keys()) moved[i] = 1;
  for (let k = 0; k < corners.length; k += 3) if (moved[corners[k]] || moved[corners[k + 1]] || moved[corners[k + 2]]) faces.push([corners[k], corners[k + 1], corners[k + 2]]);
  yield;
  // The light turns with the triangles.
  const facing = () => {
    const sums = new Map(), place = i => [0, 1, 2].map(k => Math.round(1e6 * points[3 * i + k])).join(), corner = [new Vector3(), new Vector3(), new Vector3()];
    for (const i of ways.keys()) sums.set(place(i), new Vector3());
    for (const f of faces) {
      f.forEach((i, j) => corner[j].fromBufferAttribute(position, i));
      const face = corner[1].sub(corner[0]).cross(corner[2].sub(corner[0]));
      for (const i of f) sums.get(place(i))?.add(face);
    }
    return i => sums.get(place(i)).clone().normalize();
  };
  const before = facing();
  yield;
  const n = new Vector3(), reshaped = known && (userData.reshaped ??= new Map());
  for (const [i, way] of ways) {
    for (const attribute of full && full !== position ? [position, full] : [position]) attribute.setXYZ(i, attribute.getX(i) + way.x, attribute.getY(i) + way.y, attribute.getZ(i) + way.z);
    if (!reshaped) continue;
    const [x = 0, y = 0, z = 0] = reshaped.get(i) ?? [];
    reshaped.set(i, [x + way.x, y + way.y, z + way.z]);
  }
  yield;
  const after = facing();
  yield;
  for (const i of ways.keys()) {
    n.fromBufferAttribute(normal, i).add(after(i)).sub(before(i)).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  position.needsUpdate = normal.needsUpdate = true;
}
