// An adult, already dressed, supporting a swaddled bundle. Dimensions and
// contact points below are artistic pose targets in metres at reference height.
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { DEG, DOWN, X, Y, Z, turn, worldPoint } from '../math.mjs';
import { asCut } from '../shared/cloth.mjs';
import { isAdult } from '../shared/grown.mjs';
import { armTest } from '../wardrobe/patterns.mjs';
import { expectOptions } from '../shared/options.mjs';
import { clavicleDelta, scapulaDelta } from '../shared/scapulohumeral.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';

const v = (...a) => new Vector3(...a);
const { clamp } = MathUtils;
const length = .438, radius = .078, half = length / 2 - radius;
const holds = ['cradle', 'cross_cradle', 'football', 'side_lying'];

// A frame with the second direction as its Y axis.
function frame(y, z) {
  const x = v().crossVectors(y, z).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
}

function angles(q, sign) {
  const { x, y, z } = new Euler().setFromQuaternion(q, 'ZXY');
  return { raise: -x / DEG, abduct: sign * z / DEG, twist: sign * y / DEG };
}

// In chest coordinates the elbow lies on a circle about the reach axis.
// Project the pole onto that circle, then let the collarbone follow the
// shoulder and solve again. Emit ordinary pose controls so clothes follow.
function support(joints, girdle, bind, sign, target, pole, fingers, palm, wrap, other) {
  const s = sign > 0 ? 'l' : 'r', at = name => bind(name + '_' + s);
  const c = at('clavicle'), b = at('scapula'), u = at('upperarm'), e = at('lowerarm'), w = at('hand');
  const a = u.distanceTo(e), d = w.distanceTo(e), controls = { protract: 7, lift: -1 };
  const joint = arm => {
    const rhythm = girdle.rhythm(s, arm, controls);
    return b.clone().sub(c).applyQuaternion(clavicleDelta(rhythm, s)).add(c)
      .add(u.clone().sub(b).applyQuaternion(scapulaDelta(rhythm, s)));
  };
  let shoulder = u, arm, flex;
  for (let i = 0; i < 4; i++) {
    const reach = target.clone().sub(shoulder), span = clamp(reach.length(), Math.hypot(a - d, .16), a + d - .001);
    const along = (span * span + a * a - d * d) / (2 * span);
    const out = pole.clone().sub(shoulder).projectOnPlane(reach.normalize()).normalize();
    const down = out.multiplyScalar(Math.sqrt(Math.max(0, a * a - along * along))).addScaledVector(reach, along).normalize();
    arm = frame(down.negate(), reach);
    flex = Math.acos(clamp((span * span - a * a - d * d) / (2 * a * d), -1, 1));
    shoulder = joint(arm);
  }
  // Recover the palm's roll from this person's hand in the bind pose.
  const finger = at('middle_01').sub(w).normalize();
  const normal = finger.clone().cross(at('index_01').sub(at('pinky_01'))).multiplyScalar(sign);
  normal.applyQuaternion(new Quaternion().setFromUnitVectors(finger, DOWN));
  const forearm = arm.clone().multiply(turn(X, -flex));
  const hand = frame(fingers.normalize().negate(), palm).multiply(frame(Y, normal).invert());
  const wrist = angles(forearm.invert().multiply(hand), sign), upper = angles(arm, sign);
  // A wrist target alone leaves the forearm free to cut through the wrap.
  // Settle the two arm segments and both edges of the hand against it, using
  // the same shoulder rhythm as the pose bridge. The second arm also feels
  // the first. Keep the elbow near the chosen pole and the palm near its aim.
  const goal = [upper.raise, upper.abduct, upper.twist, flex / DEG, clamp(wrist.raise, -40, 40), clamp(wrist.abduct, -30, 30), clamp(wrist.twist, -110, 110)];
  const low = [-45, -32, -117, 18, -40, -30, -110], high = [85, 66, 45, 142, 40, 30, 110];
  const swing = (x, y, z) => new Quaternion().setFromEuler(new Euler(-x * DEG, z * sign * DEG, y * sign * DEG, 'ZXY'));
  const reach = at('middle_01').distanceTo(w);
  const x = goal.map((value, i) => clamp(value, low[i], high[i]));
  function cost(parts) {
    const up = swing(...x), fore = up.clone().multiply(turn(X, -x[3] * DEG)), pose = fore.clone().multiply(swing(...x.slice(4)));
    const from = joint(up), mid = from.clone().addScaledVector(DOWN.clone().applyQuaternion(up), a);
    const end = mid.clone().addScaledVector(DOWN.clone().applyQuaternion(fore), d);
    const along = DOWN.clone().applyQuaternion(pose), inside = normal.clone().normalize().applyQuaternion(pose);
    const width = along.clone().cross(inside);
    let touch = Infinity, depth = 0, through = 0, torso = 0, supportGap = 0;
    function feel(p, r, hand) {
      const q = p.clone().sub(wrap.centre);
      const gap = q.addScaledVector(wrap.axis, -clamp(q.dot(wrap.axis), -half, half)).length() - radius - r;
      depth = Math.max(depth, -gap);
      if (p.y < .145) {
        const { width, depth } = wrap.trunk;
        const radial = Math.hypot(p.x / (width + r), (p.z - u.z) / (depth + r));
        torso = Math.max(torso, (1 - radial) * width);
      }
      if (hand) touch = Math.min(touch, gap);
      // A cradling palm bears weight at the pads, not only the thumb.
      if (hand === 'palm' && palm.y > .8) supportGap = Math.max(supportGap, gap);
      for (const [at, size] of other) through = Math.max(through, size + r - p.distanceTo(at));
      parts?.push([p, r]);
    }
    for (let i = 1; i < 6; i++) feel(from.clone().lerp(mid, i / 6), .047);
    for (let i = 0; i <= 8; i++) feel(mid.clone().lerp(end, i / 8), .042 - .017 * i / 8);
    feel(end.clone().addScaledVector(along, reach).addScaledVector(width, -.056 * sign).addScaledVector(inside, .014), .014, true);
    for (const t of [.45, 1, 1.8]) for (const edge of [-1, 0, 1]) {
      const p = end.clone().addScaledVector(along, reach * t).addScaledVector(width, edge * .03);
      if (t > 1) p.addScaledVector(inside, .021);
      feel(p, t > 1 ? .012 : .018, t === 1 && edge === 0 ? 'palm' : true);
    }
    const change = x.reduce((sum, angle, i) => sum + (angle - goal[i]) ** 2, 0);
    return 55 * (depth ** 2 + through ** 2 + torso ** 2) + 8 * supportGap ** 2 + 5 * touch ** 2 + end.distanceToSquared(target) + 1e-6 * change;
  }
  let best = cost();
  for (const step of [10, 5, 2, 1]) for (let pass = 0; pass < 6; pass++) {
    const before = best;
    for (let i = 0; i < x.length; i++) for (const amount of [step, -step]) {
      const saved = x[i];
      x[i] = clamp(saved + amount, low[i], high[i]);
      const value = cost();
      if (value < best) { best = value; break; }
      x[i] = saved;
    }
    if (before === best) break;
  }
  joints['clavicle_' + s] = controls;
  joints['shoulder_' + s] = { raise: x[0], abduct: x[1], twist: x[2] };
  joints['elbow_' + s] = { flex: x[3] };
  joints['wrist_' + s] = { flex: x[4], abduct: x[5], twist: x[6] };
  const parts = [];
  cost(parts);
  other.push(...parts);
}

function fitWrap(figure, origin, k, centre, axis, outward, shoulder) {
  // Roll the wrap up to the shirt, leaving space for the cloth. Sample the
  // cut in bind space to keep successive poses independent of one another.
  // A conservative ellipse through the front and sides of the lower ribs
  // keeps the supporting elbow outside the torso as the forearm reaches in.
  let gap = 0, width = .09, depth = .09;
  const p = v();
  for (const mesh of figure.lod[0]) {
    if (!/^(Garment_top|Garment_outerwear)$/.test(mesh.material.name) || mesh.skeleton !== figure.skeleton) continue;
    const { position } = mesh.geometry.attributes, cut = asCut(mesh), sleeve = armTest(figure, mesh);
    for (let i = 0; i < position.count; i++) {
      if (sleeve(i)) continue;
      if (cut) p.fromArray(cut, 3 * i);
      else p.fromBufferAttribute(position, i);
      p.applyMatrix4(mesh.bindMatrix).sub(origin).divideScalar(k);
      if (Math.abs(p.y) < .14) {
        width = Math.max(width, Math.abs(p.x));
        depth = Math.max(depth, p.z - shoulder.z);
      }
      p.sub(centre);
      for (let j = -6; j <= 6; j++) {
        const offset = j * half / 6, along = p.dot(outward) - offset * axis.dot(outward);
        const radial = p.lengthSq() + offset * (offset - 2 * p.dot(axis)) - along * along;
        if (radial < radius * radius) gap = Math.max(gap, along + Math.sqrt(radius * radius - radial));
      }
    }
  }
  centre.addScaledVector(outward, gap + .003);
  return { width: Math.min(width, shoulder.x), depth };
}

/** Apply a feeding pose. The anchor is a world-space capsule in metres,
 * centred on the wrap, with local +X toward the head and +Y upward.
 * Side is the adult's side supporting the head (the lower side when lying). */
export function nursingHold(figure, options = {}) {
  const { meta, recipe, skeleton, bones, lod } = figure;
  if (meta?.kind !== 'body' || !isAdult(figure) || [figure.age, recipe?.age, meta.age].some(age => age !== undefined && !(Number.isFinite(age) && age >= 18))) {
    throw new RangeError('Nursing holds require an adult figure aged 18 or older');
  }
  expectOptions(options, ['hold', 'side'], 'nursing option');
  const { hold = 'cradle', side = 'left' } = options;
  if (!holds.includes(hold)) throw new RangeError('Expected a nursing hold from ' + holds.join(', '));
  if (!['left', 'right'].includes(side)) throw new RangeError('Expected left or right side');
  const worn = slot => lod?.flat().some(m => m.visible && m.material.visible && m.material.name === 'Garment_' + slot);
  if (!worn('top') || !worn('bottom')) throw new RangeError('Nursing holds require a clothed adult with top and bottom coverage');

  const girdle = shoulderGirdle(skeleton), k = figure.nativeHeight / contract.pose.referenceHeight;
  const point = name => v().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert());
  const origin = point('spine_03'), bind = name => point(name).sub(origin).divideScalar(k);
  const s = side === 'left' ? 1 : -1, lying = hold === 'side_lying', football = hold === 'football';
  const axis = (lying ? v(0, 1, -.06) : football ? v(-.42 * s, .24, .88) : v(s, .27, -.12)).normalize();
  const centre = lying ? v(.067 * s, -.02, 0) : football ? v(0, .051, .133) : v(-.026 * s, .056, 0);
  const trunk = fitWrap(figure, origin, k, centre, axis, football ? v(s, 0, 0) : Z, bind('upperarm_l'));
  const spine = { lean: lying ? 5 : 6, twist: s * (football ? 9 : 3), side: lying ? -4 * s : 2 * s };
  const joints = { spine, head: { pitch: lying ? 16 : 34, yaw: s * (football ? 26 : 15), tilt: 5 * s } };
  for (const key of ['l', 'r']) {
    const low = key === side[0];
    joints['hip_' + key] = { raise: lying ? low ? 24 : 38 : 88, abduct: lying ? 1 : 7 };
    joints['knee_' + key] = { flex: lying ? low ? 52 : 64 : 90 };
  }
  const other = [];
  const place = (sign, offset, pole, fingers, palm) =>
    support(joints, girdle, bind, sign, centre.clone().add(offset), pole, fingers, palm, { centre, axis, trunk }, other);
  if (lying) {
    // The lower arm lies above the head. The upper palm cups the back.
    joints['shoulder_' + side[0]] = { raise: 137, abduct: -2, twist: -15 };
    joints['elbow_' + side[0]] = { flex: 95 };
    place(-s, v(-.096 * s, -.017, .094), v(-.23 * s, -.025, .28), v(.58 * s, .74, .11), v(0, 0, -1));
  } else if (football) {
    place(s, v(.068 * s, -.080, .094), v(.55 * s, -.14, .04), v(-.36 * s, .34, 1), v(-.3 * s, 1, 0));
    place(-s, v(-.204 * s, -.017, .179), v(-.19 * s, .02, .23), v(s, .32, .21), v(0, .4, -1));
  } else if (hold === 'cross_cradle') {
    place(-s, v(.085 * s, -.077, .035), v(-.27 * s, -.23, .16), v(s, .35, .10), v(0, .97, -.46));
    place(s, v(.152 * s, -.021, .112), v(.35 * s, -.08, .20), v(-s, -.08, -.06), v(0, 0, -1));
  } else {
    place(s, v(-.026 * s, -.100, .043), v(.20 * s, -.13, .20), v(-s, -.20, .09), v(0, 1, -.28));
    place(-s, v(-.150 * s, -.035, .126), v(-.38 * s, -.12, .23), v(s, .45, -.06), v(0, 0, -1));
  }
  const fingers = () => ({
    thumb: { abduct: -19, flex: -18, roll: 3, mcp: 2, ip: 6 },
    index: { mcp: 9, pip: 11, dip: 6, spread: 5 }, middle: { mcp: 10, pip: 14, dip: 6, spread: 1 },
    ring: { mcp: 12, pip: 15, dip: 7, spread: -5 }, pinky: { mcp: 15, pip: 19, dip: 8, spread: -12 },
  });
  // The pose bridge applies yaw (radians), pitch and roll (degrees) about
  // Y, X and Y. Conjugate the quarter turn to lie on the selected side.
  const pose = { joints, fingers: { left: fingers(), right: fingers() }, root: lying ? { yaw: s * Math.PI / 2, pitch: 90, roll: -90 * s } : {}, surfaceY: 0 };
  figure.setPose(pose);
  const size = k * figure.root.scale.x, chest = girdle.chestTurn(new Quaternion());
  const position = centre.multiplyScalar(size).applyQuaternion(chest).add(worldPoint(bones.spine_03));
  axis.applyQuaternion(chest);
  const up = Y.clone().projectOnPlane(axis).normalize(), quaternion = frame(up, axis.clone().cross(up));
  pose.gaze = position.clone().addScaledVector(axis, size * half).toArray();
  Object.assign(figure.state, figure.look(pose));
  return { hold, side, pose, anchor: { position, quaternion, length: size * length, radius: size * radius } };
}
