// How a sewn sleeve lies round the elbow. The folds of the package know the cut of
// a sleeve but not the arm inside, and a wide one would stand off behind the joint.
import { MathUtils, Vector3 } from 'three';
import { contract } from '../../contract.mjs';
import { fittedPositions } from '../../garment.mjs';
import { armTest } from '../patterns.mjs';
import { posedPatch } from '../posed-patch.mjs';
import { sleeveData } from '../sleeve-pattern.mjs';
import { girth, line } from './girth.mjs';
import { blended, shift } from './rest.mjs';

const { smoothstep, lerp, clamp } = MathUtils;
// How far the cloth hangs off the skin round a straight elbow, how close a bent one
// draws it over its point, and how far up and down the arm that goes, in metres.
const ease = .006, tight = .004, reach = .12;
// Cloth this far out behind the joint, as a part of the furthest, begins to give way.
const from = .3, give = u => u > 0 ? u * u * (3 - 2 * u) : 0, slope = u => u > 0 ? 6 * u * (1 - u) : 0;

const skinOf = figure => {
  const body = figure.lod[0].find(m => m.material.name === contract.asset.materials.skin);
  return { body, onArm: armTest(figure, body) };
};

// The skin at the back of the elbow, with its joints.
function pointOf(figure, sign, elbow) {
  const { body, onArm } = skinOf(figure), all = fittedPositions(body), { skinIndex, skinWeight } = body.geometry.attributes, points = [], joints = [], weights = [];
  for (let i = 0; i < all.length / 3; i++) {
    const [x, y, z] = all.subarray(3 * i, 3 * i + 3);
    if (x * sign <= 0 || z > elbow.z + .01 || Math.hypot(x - elbow.x, y - elbow.y, z - elbow.z) > .07 || !onArm(i)) continue;
    points.push(x, y, z);
    for (let k = 0; k < 4; k++) { joints.push(skinIndex.getComponent(i, k)); weights.push(skinWeight.getComponent(i, k)); }
  }
  return { points, joints, weights };
}

// The cloth as it hangs, as wide round the elbow as a shirt is cut. The simulated
// one stands off further, and would go with the joint as it bends.
export function closeElbows(figure, garment) {
  const { body, onArm } = skinOf(figure), points = fittedPositions(body), rest = garment.rest.slice(), restNormal = garment.restNormal.slice(), v = new Vector3(), n = new Vector3();
  const arms = Array.from(points.subarray(0, points.length / 3).keys()).filter(onArm);
  for (const { sign, elbow, axis: lower, upper } of sleeveData(figure, { long: true })) {
    const axis = lower.clone().add(upper).normalize(), way = line({ elbow, axis, from: -.14, to: .14 }), ids = [];
    for (let i = 0; i < garment.seam.length; i++) if (garment.seam[i] > 0 && rest[3 * i] * sign > 0 && Math.abs(v.fromArray(rest, 3 * i).sub(elbow).dot(axis)) < reach) ids.push(i);
    const skin = girth(points, arms.filter(i => points[3 * i] * sign > 0), way), cloth = girth(rest, ids.filter(i => i < garment.cloth), way, true);
    const over = (t, turn) => (1 - smoothstep(Math.abs(t), .03, reach)) * Math.max(0, cloth(t, turn) - skin(t, turn) - ease);
    for (const i of ids) {
      const [t, turn] = way.place(v.fromArray(rest, 3 * i).sub(elbow)), far = v.length(), by = Math.min(over(t, turn), Math.max(0, far - skin(t, turn) - .003));
      v.divideScalar(far);
      const lean = (over(t + .005, turn) - over(t - .005, turn)) / .01 * v.dot(n.fromArray(restNormal, 3 * i));
      n.addScaledVector(axis, lean).normalize().toArray(restNormal, 3 * i);
      for (let c = 0; c < 3; c++) rest[3 * i + c] -= by * v.getComponent(c);
    }
  }
  return { ...garment, rest, restNormal };
}

// What lays the sleeve tight over the point of a bent elbow, in the pose.
export function overElbow(figure, { mesh, rest, seam }, { sign, shoulder, elbow, ids, id }) {
  const skin = pointOf(figure, sign, elbow), cloth = ids.filter(i => seam[i] > 0 && Math.hypot(rest[3 * i] - elbow.x, rest[3 * i + 1] - elbow.y, rest[3 * i + 2] - elbow.z) < .16), high = new Float32Array(cloth.length);
  const hand = new Vector3().setFromMatrixPosition(figure.skeleton.boneInverses[id('hand')].clone().invert()), upper = 12 * id('upperarm'), lower = 12 * id('lowerarm');
  const at = new Vector3(), above = new Vector3(), below = new Vector3(), out = new Vector3();
  const carried = (to, { x, y, z }, m, o) => to.set(m[o] * x + m[o + 3] * y + m[o + 6] * z + m[o + 9], m[o + 1] * x + m[o + 4] * y + m[o + 7] * z + m[o + 10], m[o + 2] * x + m[o + 5] * y + m[o + 8] * z + m[o + 11]);
  // How far a point lies behind the joint.
  const behind = (list, i, m) => {
    const x = list[3 * i], y = list[3 * i + 1], z = list[3 * i + 2];
    return (m[0] * x + m[3] * y + m[6] * z + m[9] - at.x) * out.x + (m[1] * x + m[4] * y + m[7] * z + m[10] - at.y) * out.y + (m[2] * x + m[5] * y + m[8] * z + m[11] - at.z) * out.z;
  };
  return (bones, share) => {
    const { position: { array: p }, normal: { array: n }, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
    carried(at, elbow, bones, upper);
    carried(above, shoulder, bones, upper).sub(at).negate().normalize();
    carried(below, hand, bones, lower).sub(at).negate().normalize();
    const bend = Math.PI - above.angleTo(below);
    out.addVectors(above, below).normalize();
    let arm = 0, most = 0;
    for (let i = 0; i < skin.points.length / 3; i++) arm = Math.max(arm, behind(skin.points, i, blended(bones, skin.joints, skin.weights, i)));
    for (let k = 0; k < cloth.length; k++) most = Math.max(most, high[k] = behind(p, cloth[k], blended(bones, joints, weights, cloth[k])));
    // A thick arm pushes out the cloth that the folds drew into it.
    const over = share * clamp(most - arm - lerp(ease, tight, smoothstep(bend, .7, 1.4)), -.3 * most, .3 * most);
    for (let k = 0; k < cloth.length; k++) {
      const u = (high[k] / most - from) / (1 - from);
      if (u <= 0) continue;
      const i = cloth[k], q = 3 * i, m = blended(bones, joints, weights, i), by = over * give(u), steep = over * slope(u) / ((1 - from) * most);
      shift(p, q, m, -by * out.x, -by * out.y, -by * out.z);
      const turned = ((m[0] * n[q] + m[3] * n[q + 1] + m[6] * n[q + 2]) * out.x + (m[1] * n[q] + m[4] * n[q + 1] + m[7] * n[q + 2]) * out.y + (m[2] * n[q] + m[5] * n[q + 1] + m[8] * n[q + 2]) * out.z) * steep / (1 - steep);
      shift(n, q, m, turned * out.x, turned * out.y, turned * out.z);
    }
  };
}

// Release isolated hollows where several folds meet on the side of the
// elbow. Leave the compressed centre of the crook and the outer point.
export function easeElbowFolds({ mesh, rest, restNormal, cloth }, arm, ids) {
  const { geometry } = mesh, surface = posedPatch(mesh), index = geometry.index.array;
  const p = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
  const patch = new Map(), seams = new Map(), points = new Set();
  for (const i of ids) {
    if (i >= cloth) continue;
    p.fromArray(rest, 3 * i).sub(arm.elbow);
    arm.frame(+(p.dot(arm.upper) + p.dot(arm.axis) > 0), along, across, front);
    const side = p.dot(across), inner = p.dot(front);
    const weight = (1 - smoothstep(Math.abs(p.dot(along)), .032, .102))
      * (1 - smoothstep(inner / (Math.hypot(side, inner) || 1), .42, .88));
    if (!weight) continue;
    const key = rest.subarray(3 * i, 3 * i + 3).join();
    const stitch = seams.get(key) ?? { i, weight, around: new Set(), moved: 0 };
    seams.set(key, stitch);
    patch.set(i, stitch);
    points.add(i);
  }
  for (let k = 0; k < index.length; k += 3) {
    for (let j = 0; j < 3; j++) {
      const i = index[k + j], stitch = patch.get(i);
      if (!stitch) continue;
      for (let step = 1; step <= 2; step++) {
        const other = index[k + (j + step) % 3];
        if (other >= cloth || patch.get(other) === stitch) continue;
        stitch.around.add(3 * other);
        points.add(other);
      }
    }
  }
  const places = new Float64Array(rest.length), direction = new Float64Array(rest.length);
  const start = new Float64Array(rest.length);
  const normal = new Vector3(), light = surface.around([...patch.keys()], [...patch.values()].map(({ weight }) => weight));
  return degrees => {
    const bend = smoothstep(degrees, 78, 118);
    if (!bend) return;
    surface.refresh();
    for (const i of points) surface.read(i, places);
    start.set(places);
    for (const stitch of seams.values()) {
      const { i } = stitch, k = 3 * i;
      surface.rotate(i, restNormal[k], restNormal[k + 1], restNormal[k + 2], direction, k);
      normal.fromArray(direction, k).normalize().toArray(direction, k);
      stitch.moved = 0;
    }
    for (let pass = 0; pass < 3; pass++) {
      for (const stitch of seams.values()) {
        const { i, around, weight, moved } = stitch, k = 3 * i;
        if (!around.size) continue;
        let distance = 0;
        for (const j of around) for (let c = 0; c < 3; c++) distance += (places[j + c] - places[k + c]) * direction[k + c];
        const share = bend * weight, by = Math.min(.007 * share - moved, Math.max(0, .66 * share * distance / around.size));
        if (by <= 0) continue;
        for (let c = 0; c < 3; c++) places[k + c] += by * direction[k + c];
        stitch.moved += by;
      }
    }
    let changed = false;
    for (const [i, stitch] of patch) if (stitch.moved) {
      const k = 3 * i, origin = 3 * stitch.i;
      surface.write(i, start[k] + places[origin] - start[origin], start[k + 1] + places[origin + 1] - start[origin + 1],
        start[k + 2] + places[origin + 2] - start[origin + 2]);
      changed = true;
    }
    if (changed) {
      geometry.attributes.position.needsUpdate = true;
      surface.shade(light, bend);
    }
  };
}
