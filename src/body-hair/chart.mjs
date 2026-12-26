// Where a point of the skin lies on the body, in terms that are the same for
// everybody: how far down a limb, how far round it, how high on the trunk.
import { Vector3 } from 'three';

const { abs, atan2, hypot, max, min } = Math;
const FRONT = new Vector3(0, 0, 1), BEHIND = new Vector3(0, 0, -1), UP = new Vector3(0, 1, 0);
export const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const REGIONS = [['finger', /^(thumb|index|middle|ring|pinky)_0/], ['hand', /^(hand|\w+_metacarpal)/], ['arm', /^(upperarm|lowerarm)/], ['foot', /^(foot|ball|toe|\w+_toe)/], ['leg', /^(thigh|calf)/], ['head', /^(head|eye|jaw|tongue)/]];
/** The parts of the body that the shares of a spot refer to. */
export const regions = Object.freeze([...REGIONS.map(([name]) => name), 'trunk']);

/**
 * The chart of one figure as `spot(point, normal, joints, weights)`, on its
 * resting body in metres. `points` and `normals` are the skin at rest.
 *
 * A spot has the `share` of each region, `side` 1 on the left of the figure
 * and -1 on the right, and these places:
 * - `limb`: `t` from 0 at the shoulder or hip, one unit to a bone, `angle` in radians from the
 *   back of the forearm or the front of the leg towards the thumb or the inner side,
 *   `along` down the limb and `around` towards a greater angle
 * - `trunk`: `h` from 0 at the hips to 1 at the shoulder joints, `x` from 0 in the middle to 1 there
 * - `pit`: metres from the top of the armpit as `[along, across, ahead]`, the last one with a sign
 * - `finger`: `t` from 0 at the knuckle to 2, or -1 off the fingers, and `dorsal` towards 1 on the back of a hand
 * - `base`: the same point on the base before any morph, set by the caller
 */
export function bodyChart(skeleton, points, normals, { skinIndex, skinWeight }) {
  const at = new Map(), region = [];
  skeleton.bones.forEach((bone, i) => {
    at.set(bone.name, new Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert()));
    const k = REGIONS.findIndex(([, names]) => names.test(bone.name));
    region.push(k < 0 ? REGIONS.length : k);
  });
  const joint = name => at.get(name), chain = (names, side) => names.map(name => joint(name + '_' + side));
  const sides = Object.fromEntries(['l', 'r'].map(side => {
    const mirror = side === 'r' ? -1 : 1, arm = chain(['upperarm', 'lowerarm', 'hand', 'middle_01'], side), leg = chain(['thigh', 'calf', 'foot', 'ball'], side);
    const [index, pinky] = chain(['index_01', 'pinky_01'], side), back = index.clone().sub(pinky).cross(arm[3].clone().sub(arm[2])).normalize().multiplyScalar(mirror);
    const fingers = ['thumb', 'index', 'middle', 'ring', 'pinky'].map(name => chain([name + '_01', name + '_02', name + '_03'], side));
    return [side, { mirror, back, fingers, arm: limb(arm, [BEHIND, BEHIND, back, back], mirror), leg: limb(leg, [FRONT, FRONT, FRONT.clone().add(UP).normalize(), UP], mirror), ball: leg[3], toe: null, pit: null }];
  }));
  const hips = .5 * (joint('thigh_l').y + joint('thigh_r').y), shoulders = .5 * (joint('upperarm_l').y + joint('upperarm_r').y), wide = abs(joint('upperarm_l').x);

  function limb(p, backs, mirror) {
    const bones = p.slice(1).map((q, i) => ({ from: p[i], way: q.clone().sub(p[i]), long: q.distanceTo(p[i]) })), d = new Vector3(), back = new Vector3(), across = new Vector3();
    for (const bone of bones) bone.way.divideScalar(bone.long);
    return (point, out) => {
      let best = Infinity, i = 0, s = 0;
      for (let k = 0; k < bones.length; k++) {
        const { from, way, long } = bones[k], t = d.subVectors(point, from).dot(way) / long, near = d.addScaledVector(way, -long * max(k ? 0 : -1, min(k === bones.length - 1 ? 2 : 1, t))).lengthSq();
        if (near < best) [best, i, s] = [near, k, t];
      }
      const { from, way, long } = bones[i];
      d.subVectors(point, from).addScaledVector(way, -s * long);
      back.copy(backs[i]).lerp(backs[i + 1], max(0, min(1, s)));
      back.addScaledVector(way, -back.dot(way)).normalize();
      across.crossVectors(way, back).multiplyScalar(mirror);
      const x = d.dot(back), y = d.dot(across), r = hypot(x, y) || 1;
      out.t = i + s;
      out.angle = atan2(y, x);
      out.along.copy(way);
      out.around.copy(across).multiplyScalar(x / r).addScaledVector(back, -y / r);
      return out;
    };
  }

  // The top of an armpit is the highest skin between arm and trunk that faces down,
  // half way from the fold in front to the fold behind.
  const share = new Float64Array(regions.length), TRUNK = regions.indexOf('trunk'), ARM = regions.indexOf('arm');
  const joints = skinIndex.array, weights = skinWeight, size = skinIndex.itemSize;
  for (const side of ['l', 'r']) {
    const { mirror } = sides[side], shoulder = joint('upperarm_' + side);
    const hollow = [];
    for (let i = 0; i < points.length / 3; i++) {
      const x = points[3 * i] * mirror, y = points[3 * i + 1], z = points[3 * i + 2];
      if (y < shoulder.y - .2 || y > shoulder.y || normals[3 * i + 1] > -.35 || abs(z - shoulder.z) > .045 || x < .55 * wide || x > 1.45 * wide) continue;
      let arm = 0;
      for (let j = 0; j < size; j++) if (region[joints[size * i + j]] === ARM) arm += weights.getComponent(i, j);
      if (arm < .1 || arm > .95) continue;
      hollow.push(new Vector3().fromArray(points, 3 * i));
    }
    const top = Math.max(...hollow.map(p => p.y)), high = hollow.filter(p => p.y > top - .02);
    if (high.length) sides[side].pit = high.find(p => p.y === top).setZ((Math.min(...high.map(p => p.z)) + Math.max(...high.map(p => p.z))) / 2);
  }
  const spot = {
    point: new Vector3(), normal: new Vector3(), side: 1, share: {}, limb: { kind: '', t: 0, angle: 0, along: new Vector3(), around: new Vector3() },
    trunk: { h: 0, x: 0 }, base: new Vector3(), pit: [1, 1, 1], finger: { t: -1, along: new Vector3(), dorsal: 0 }, toe: 0,
  }, d = new Vector3();
  /** Fills and returns one and the same object. */
  return (point, normal, bones, amounts) => {
    share.fill(0);
    for (let j = 0; j < bones.length; j++) share[region[bones[j]]] += amounts[j];
    regions.forEach((name, i) => { spot.share[name] = share[i]; });
    const side = point.x < 0 ? 'r' : 'l', own = sides[side];
    spot.point.copy(point);
    spot.normal.copy(normal);
    spot.side = own.mirror;
    const upper = spot.share.arm + spot.share.hand + spot.share.finger, lower = spot.share.leg + spot.share.foot;
    spot.limb.kind = upper > lower ? 'arm' : lower > 0 ? 'leg' : '';
    if (spot.limb.kind) own[spot.limb.kind](point, spot.limb);
    spot.trunk.h = (point.y - hips) / (shoulders - hips);
    spot.trunk.x = abs(point.x) / wide;
    spot.pit[0] = spot.pit[1] = spot.pit[2] = 1;
    if (own.pit) {
      d.subVectors(point, own.pit);
      spot.pit[0] = hypot(d.x, d.y);
      spot.pit[1] = abs(d.z);
      spot.pit[2] = d.z;
    }
    spot.finger.t = -1;
    if (spot.share.finger > .3) {
      let best = Infinity;
      own.fingers.forEach((joints, f) => {
        for (let k = 0; k < 2; k++) {
          const way = d.subVectors(joints[k + 1], joints[k]), long = way.lengthSq(), t = max(0, min(k ? 2 : 1, ((point.x - joints[k].x) * way.x + (point.y - joints[k].y) * way.y + (point.z - joints[k].z) * way.z) / long));
          const near = (point.x - joints[k].x - t * way.x) ** 2 + (point.y - joints[k].y - t * way.y) ** 2 + (point.z - joints[k].z - t * way.z) ** 2;
          if (near >= best) continue;
          best = near;
          spot.finger.t = k + t;
          spot.finger.thumb = !f;
          spot.finger.along.copy(way).normalize();
        }
      });
    }
    spot.dorsal = normal.dot(own.back);
    spot.toe = point.z - own.ball.z;
    return spot;
  };
}
