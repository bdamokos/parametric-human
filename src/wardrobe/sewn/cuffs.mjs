// The ends of long sewn sleeves. They stop just short of the wrist and give way to
// the hand, as every cuff of the wardrobe does.
import { BufferAttribute, MathUtils, Vector3 } from 'three';
import { fittedPositions } from '../../garment.mjs';
import { plain } from '../../geometry.mjs';
import { cuffRest } from '../cuff-rest.mjs';
import { sleeveData } from '../sleeve-pattern.mjs';

const { smoothstep } = MathUtils;
// How far before the wrist a sleeve ends, how much of it is cuff, and how far from
// the elbow the cloth begins to make room for it, in metres.
const short = .010, band = .070, from = .02;

// Where each sleeve lies along its forearm.
function* along({ rest, seam }, { sign, elbow, axis }) {
  const v = new Vector3();
  for (let i = 0; i < seam.length; i++) if (seam[i] > 0 && rest[3 * i] * sign > 0) yield [i, v.fromArray(rest, 3 * i).sub(elbow).dot(axis)];
}
const end = (garment, arm) => {
  let far = 0;
  for (const [i, t] of along(garment, arm)) if (i < garment.cloth) far = Math.max(far, t);
  return far;
};

// A sleeve too long for the arm goes back up it, and lies in deeper folds there.
export function drawBack(figure, garment) {
  const rest = garment.rest.slice(), restNormal = garment.restNormal.slice(), n = new Vector3();
  for (const arm of sleeveData(figure, { long: true })) {
    const far = end(garment, arm), pull = far - arm.length + short, till = far - band;
    if (pull <= 0) continue;
    for (const [i, t] of along(garment, arm)) {
      if (t <= from) continue;
      const by = pull * smoothstep(t, from, till), share = Math.min(1, (t - from) / (till - from));
      // The slopes of its folds get steeper as they close up.
      const closer = 1 - pull * 6 * share * (1 - share) / (till - from);
      n.fromArray(restNormal, 3 * i);
      n.addScaledVector(arm.axis, n.dot(arm.axis) * (1 / closer - 1)).normalize().toArray(restNormal, 3 * i);
      for (let c = 0; c < 3; c++) rest[3 * i + c] -= by * arm.axis.getComponent(c);
    }
  }
  return { ...garment, rest, restNormal };
}

// How the cuffs lie on the wrists of the figure at either resolution, which wear
// the same shirt.
export function cuffs(figure, garment, bodies) {
  const data = sleeveData(figure, { long: true }).map(arm => ({ ...arm, cuff: end(garment, arm), cut: garment.rest }));
  const points = Float32Array.from(bodies.flatMap(body => Array.from(fittedPositions(body)))), index = [], joints = [], weights = [];
  for (const { geometry: { index: corners, attributes: { skinIndex, skinWeight } } } of bodies) {
    const first = joints.length / 4;
    for (const i of plain(corners)) index.push(first + i);
    for (let i = 0; i < skinIndex.count; i++) for (let k = 0; k < 4; k++) { joints.push(skinIndex.getComponent(i, k)); weights.push(skinWeight.getComponent(i, k)); }
  }
  const attributes = { skinIndex: new BufferAttribute(Uint16Array.from(joints), 4), skinWeight: new BufferAttribute(Float32Array.from(weights), 4) };
  return cuffRest(figure, [{ mesh: garment.mesh, data }], { points, geometry: { index: new BufferAttribute(Uint32Array.from(index), 1), attributes }, drawn: {} });
}
