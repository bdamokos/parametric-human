// The least room between the two legs of a figure from the floor up to `top`, in
// metres, measured on level cuts through the drawn triangles. A leg is round
// enough in such a cut for a straight line to part two legs that do not touch.
import { Vector3 } from 'three';

const STEP = .01, WAYS = 180;
export function legRoom({ lod, skeleton }, { floor = 0, top = .45 } = {}) {
  const cuts = [new Map(), new Map()];
  for (const mesh of lod[0]) {
    if (!mesh.visible || mesh.skeleton !== skeleton) continue;
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry, at = new Map();
    const place = i => at.get(i) ?? at.set(i, mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)).get(i);
    const legOf = i => {
      let major = 0;
      for (let k = 1; k < skinWeight.itemSize; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, major)) major = k;
      return /^(thigh|calf|foot|ball).*_([lr])$/.exec(skeleton.bones[skinIndex.getComponent(i, major)].name)?.[2];
    };
    for (let t = 0; t < (index ?? position).count; t += 3) {
      const ids = [t, t + 1, t + 2].map(k => index ? index.getX(k) : k), leg = legOf(ids[0]);
      if (!leg) continue;
      const corners = ids.map(place), heights = corners.map(p => p.y - floor);
      for (let n = Math.max(1, Math.ceil(Math.min(...heights) / STEP)); n * STEP <= Math.min(top, Math.max(...heights)); n++) for (let k = 0; k < 3; k++) {
        const a = heights[k] - n * STEP, b = heights[(k + 1) % 3] - n * STEP;
        if (a * b >= 0) continue;
        const cut = cuts[leg === 'l' ? 0 : 1];
        if (!cut.has(n)) cut.set(n, []);
        cut.get(n).push(corners[k].clone().lerp(corners[(k + 1) % 3], a / (a - b)));
      }
    }
  }
  let least = { room: Infinity };
  for (const [n, left] of cuts[0]) {
    const right = cuts[1].get(n);
    if (!right) continue;
    let room = -Infinity;
    for (let k = 0; k < WAYS; k++) {
      const x = Math.cos(2 * Math.PI * k / WAYS), z = Math.sin(2 * Math.PI * k / WAYS), along = p => p.x * x + p.z * z;
      room = Math.max(room, right.reduce((low, p) => Math.min(low, along(p)), Infinity) - left.reduce((high, p) => Math.max(high, along(p)), -Infinity));
    }
    if (room < least.room) least = { room, height: n * STEP };
  }
  return least;
}
