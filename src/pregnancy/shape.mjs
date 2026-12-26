// The body of a pregnant adult: the trunk leans back from the hips up to carry the
// load over the feet, and belly, ribs, hips and breasts are fuller. Both go into
// one identity target, measured from the figure's own joints and skin, so that
// every build and both levels of detail get the same shape.
import { MathUtils, Matrix3, Matrix4, Vector3 } from 'three';
import { placeOf } from '../chest.mjs';
import { contract } from '../contract.mjs';
import { plain } from '../geometry.mjs';
import { DEG } from '../math.mjs';
import { applyJointMaps } from '../proportions.mjs';
import { PREGNANT, pregnancyAmounts } from '../shared/pregnancy.mjs';

export { pregnancyOf, setPregnancy } from '../shared/pregnancy.mjs';

const { smoothstep, clamp, lerp } = MathUtils, { hypot, tanh, exp, abs, sqrt } = Math;
const skinName = contract.asset.materials.skin, arms = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;

const turn = degrees => new Matrix3().setFromMatrix4(new Matrix4().makeRotationX(degrees * DEG));

// The pelvis tips forward about the hips, the low back leans back over it and
// the chest comes half way upright. Head, arms and legs keep their direction.
function stance(bones, { pelvicTilt, lordosis }, at) {
  const level = new Matrix3(), back = pelvicTilt - lordosis, maps = new Map();
  const turns = { pelvis: turn(pelvicTilt), spine_01: turn(pelvicTilt - .52 * lordosis), spine_02: turn(back), spine_03: turn(.4 * back) };
  const hips = at('thigh_l').lerp(at('thigh_r'), .5);
  const visit = (bone, parent, matrix) => {
    const { name } = bone, about = name === 'pelvis' ? hips : at(name);
    if (turns[name]) matrix = turns[name];
    else if (/^(neck_01|head|upperarm_(half_)?[lr]|thigh_[lr])$/.test(name)) matrix = level;
    const map = { matrix, shift: about.clone().applyMatrix3(parent.matrix).add(parent.shift).sub(about.applyMatrix3(matrix)) };
    maps.set(name, map);
    for (const child of bone.children) if (child.isBone) visit(child, map, matrix);
  };
  for (const bone of Object.values(bones)) if (!bone.parent?.isBone) visit(bone, { matrix: level, shift: new Vector3() }, level);
  return maps;
}

// The front of the trunk at a height, in the middle.
function frontAt(points, free, y) {
  let front = -Infinity;
  for (let i = 0; i < free.length; i++) {
    const k = 3 * i;
    if (free[i] > .9 && abs(points[k + 1] - y) < .02 && abs(points[k]) < .03) front = Math.max(front, points[k + 2]);
  }
  return front;
}

// Where the breasts stand out most.
function breastAt(points, free, low, high) {
  const best = new Vector3(0, 0, -Infinity);
  for (let i = 0; i < free.length; i++) {
    const [x, y, z] = [abs(points[3 * i]), points[3 * i + 1], points[3 * i + 2]];
    if (free[i] > .9 && x > .04 && x < .14 && y > low && y < high && z > best.z) best.set(x, y, z);
  }
  return Number.isFinite(best.z) ? best : null;
}

// What the base has on each side, in cubic metres.
const OWN_BREAST = 3.6e-4;
const bell = (d, width) => exp(-((d / width) ** 2));
// The part of a value above zero, with its corner rounded off. One stays one.
const above = (v, round) => (v + sqrt(v * v + round)) / (1 + sqrt(1 + round));

// How far the skin at a point moves. Every part fades out smoothly, so a normal
// can follow from its slope.
function field(amounts, at, points, free, chest) {
  const pelvis = at('pelvis'), ribcage = at('spine_03'), hip = at('thigh_l'), neck = at('neck_01'), tall = ribcage.y - pelvis.y, unit = (neck.y - pelvis.y) / .57;
  const apex = pelvis.y + amounts.fundus * tall, top = pelvis.y + (amounts.top + .16 * amounts.belly) * tall, bottom = hip.y - .035 * amounts.belly * unit;
  const spine = y => lerp(pelvis.z, ribcage.z, clamp((y - pelvis.y) / tall, 0, 1));
  // A flat belly shows all of the womb. A soft one already stands out and hides a part.
  const waist = pelvis.y + .45 * tall, front = frontAt(points, free, waist), depth = Number.isFinite(front) ? (front - spine(waist)) / unit : .135;
  const forward = amounts.projection * unit * clamp(1 - 5 * (depth - .135), .82, 1.06), axis = spine(waist) + .25 * depth * unit;
  // The skin of the belly rides up with the womb, and sinks with it before birth.
  const carried = .8 * amounts.belly * (apex - waist), middle = apex - carried;
  // The same tissue is added to a small breast and to a full one. There it spreads
  // over a wider and deeper breast, so it stands out less.
  const found = amounts.breastFullness && !chest && breastAt(points, free, neck.y - .26 * unit, neck.y - .12 * unit);
  const breastOf = side => {
    const p = chest ? placeOf(points, chest.apex[side]) : found;
    return p && { x: abs(p.x), y: p.y, z: p.z, more: amounts.breastFullness * (chest ? Math.min(1, OWN_BREAST / Math.max(chest.volume[side], 1e-6)) ** .55 : 1) };
  };
  const breasts = amounts.breastFullness ? { l: breastOf('l'), r: breastOf('r') } : {};
  const ribs = neck.y - .27 * unit;
  return (x, y, z, out) => {
    out.set(0, 0, 0);
    if (y < bottom - .25 || y > neck.y) return out;
    const dz = z - axis, r = sqrt(x * x + dz * dz + 1e-4), ahead = dz / r, aside = x / r;
    // Round from the side and from above: the front moves forward as a whole and
    // the flanks follow less and less. Below it ends along the groin, which rises
    // to the hips.
    // Both ends run out flat: up on to the breastbone, down on to the pubic bone.
    const u = y < middle ? (middle - y) / (middle - bottom + .034 * unit - .02 * unit * tanh((x / .11) ** 2)) : (y - middle) / (top - middle);
    if (u < 1) {
      const share = (1 - u ** 2.6) ** (y < middle ? 1.5 : 1.7) * (1 - .25 * aside * aside) * above(ahead, .03) * smoothstep(ahead, -.45, .1), push = forward * share;
      out.y += carried * share;
      out.x += push * aside;
      out.z += push * ahead;
    }
    const flare = amounts.ribFlare * unit * bell(y - ribs, .06 * unit) * smoothstep(ahead, -.5, .3);
    out.x += flare * aside;
    out.z += .4 * flare * ahead;
    out.x += amounts.hipFullness * unit * bell(y - hip.y, .085 * unit) * tanh(x / .07) * smoothstep(abs(x), .02, .12);
    const breast = breasts[x < 0 ? 'r' : 'l'];
    if (breast) {
      const side = abs(x), share = breast.more * bell(hypot(side - breast.x, 1.05 * (y - breast.y + .008)), .062) * smoothstep(z, breast.z - .13, breast.z - .03);
      out.z += share;
      out.x += Math.sign(x) * share * .35 * clamp((side - breast.x) / .05, -1, 1) * smoothstep(side, 0, .03);
      out.y += share * .3 * clamp((y - breast.y) / .05, -1, 1);
    }
    return out;
  };
}

/**
 * Give a figure in its bind pose the body of a number of weeks. Returns the
 * metadata with one more identity target, whose weight is one, or null without a
 * pregnancy. `chest` is what `applyChest` made of the breasts, if anything.
 */
export function* applyPregnancy(parts, meta, identity, weeks, own, chest) {
  const amounts = pregnancyAmounts(weeks, meta);
  if (!amounts) return null;
  const { bones, meshes, root } = parts, joints = {};
  root.updateMatrixWorld(true);
  const next = yield* applyJointMaps(parts, meta, identity, PREGNANT, at => {
    for (const name of Object.keys(bones)) joints[name] = at(name);
    return stance(bones, amounts, at);
  }, own);
  for (const [name, by] of Object.entries(next.jointOffsets[PREGNANT])) joints[name].add(new Vector3().fromArray(by));

  // The skin as this stance leaves it, with the share of each point that isn't arm.
  const weighted = { ...identity, [PREGNANT]: 1 }, bodies = [];
  for (const mesh of meshes) {
    if (mesh.material.name !== skinName) continue;
    const { attributes: { position, normal, skinIndex, skinWeight }, morphAttributes } = mesh.geometry;
    const now = (attribute, targets) => {
      const out = Float64Array.from(plain(attribute));
      for (const [name, k] of Object.entries(mesh.morphTargetDictionary)) if (weighted[name] && targets?.[k]) {
        const by = plain(targets[k]);
        for (let i = 0; i < out.length; i++) out[i] += weighted[name] * by[i];
      }
      return out;
    };
    const arm = mesh.skeleton.bones.map(bone => arms.test(bone.name)), bone = plain(skinIndex), weight = plain(skinWeight), free = new Float64Array(position.count);
    for (let i = 0; i < free.length; i++) {
      let held = 0, whole = 0;
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        whole += weight[j];
        if (arm[bone[j]]) held += weight[j];
      }
      free[i] = whole ? 1 - held / whole : 1;
    }
    bodies.push({ mesh, free, points: now(position, morphAttributes.position), normals: normal && now(normal, morphAttributes.normal) });
    yield;
  }
  const detailed = bodies.find(({ mesh }) => !/^LOD1_/.test(mesh.name) && !/^LOD1_/.test(mesh.parent?.name ?? '')) ?? bodies[0];
  if (!detailed) return next;
  const move = field(amounts, name => joints[name].clone(), detailed.points, detailed.free, chest);

  const d = new Vector3(), n = new Vector3(), step = 1e-4, along = new Vector3(), across = new Vector3(), ahead = new Vector3();
  for (const { mesh, free, points, normals } of bodies) {
    const { position, normal } = mesh.geometry.morphAttributes, k = mesh.morphTargetDictionary[PREGNANT], moved = position[k].array, tilt = normals && normal?.[k]?.array;
    for (let i = 0; i < free.length; i++) {
      if (i % 2000 === 1999) yield;
      const at = 3 * i, x = points[at], y = points[at + 1], z = points[at + 2], share = free[i];
      if (!share || move(x, y, z, d).lengthSq() < 1e-14) continue;
      moved[at] += share * d.x;
      moved[at + 1] += share * d.y;
      moved[at + 2] += share * d.z;
      if (!tilt) continue;
      // Two directions along the skin follow the field. The normal stays square to both.
      n.fromArray(normals, at);
      const long = n.length();
      if (abs(n.y) < .7 * long) along.set(n.z, 0, -n.x).normalize();
      else along.set(0, -n.z, n.y).normalize();
      across.crossVectors(n, along).divideScalar(long);
      along.add(move(x + step * along.x, y + step * along.y, z + step * along.z, ahead).sub(d).multiplyScalar(share / step));
      across.add(move(x + step * across.x, y + step * across.y, z + step * across.z, ahead).sub(d).multiplyScalar(share / step));
      along.cross(across).setLength(long);
      for (let c = 0; c < 3; c++) tilt[at + c] += along.getComponent(c) - n.getComponent(c);
    }
    yield;
  }
  return next;
}
