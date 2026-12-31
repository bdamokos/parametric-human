// The last is measured in the fitted bind pose. Angle zero is the toe,
// pi is the heel. Rows 0–10 go from the welt to the ankle. A boot has
// five more rows between the ankle and its own section of the calf.
import { Box3, MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';

const { lerp, smoothstep } = MathUtils;
const { sin, cos } = Math;
const taper = [0, .008, .035, .095, .21, .35, .50, .66, .815, .94, 1];
const rise = [0, .124, .26, .35, .405, .452, .52, .62, .748, .89, 1];

// Where the points round a shoe stand. Even steps of the angle would be three times as far apart along its sides as at
// the toe, where the upper has to bend and crease.
export const around = (i, count) => {
  const t = 2 * Math.PI * i / count;
  return t + .22 * sin(2 * t);
};

export function fitLast(figure, points, side, pattern) {
  const ankle = worldPoint(figure.bones['foot_' + side]), sign = Math.sign(ankle.x);
  const shin = ankle.distanceTo(worldPoint(figure.bones['calf_' + side]));
  const height = (pattern.shaft ?? 0) * shin;
  const foot = new Box3(), heel = new Box3(), neck = new Box3(), top = new Box3();
  const p = new Vector3();
  for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i);
    if (p.x * sign <= 0) continue;
    const h = p.y - ankle.y;
    if (h < 0) {
      foot.expandByPoint(p);
      if (p.z < ankle.z) heel.expandByPoint(p);
    }
    if (h > .003 && h < .05) neck.expandByPoint(p);
    // At low mesh densities the boot edge may fall between two rings.
    if (height && Math.abs(h - height) < .032) top.expandByPoint(p);
  }
  const centre = foot.getCenter(new Vector3()), half = foot.getSize(new Vector3()).multiplyScalar(.5);
  const heelX = (heel.isEmpty() ? centre : heel.getCenter(new Vector3())).x;
  const floor = foot.min.y, length = half.z + (pattern.length ?? .014);
  const width = half.x + pattern.ease;
  const a = neck.getCenter(new Vector3()), b = top.getCenter(new Vector3());
  const radius = neck.getSize(new Vector3()).multiplyScalar(.5);
  const cuff = top.getSize(new Vector3()).multiplyScalar(.5);
  const [sideRise, frontRise, backRise] = pattern.cut;
  const ankleEdge = v => ankle.y + sideRise
    + (frontRise - sideRise) * smoothstep(v, .15, .95)
    + (backRise - sideRise) * smoothstep(-v, .2, 1);

  // The medial waist curves inward. The toe favours the big toe and
  // rounds off towards the outside. Adjust fullness without scaling the heel.
  function outline(theta) {
    const u = sin(theta), v = cos(theta);
    const ball = smoothstep(v, -.28, .36);
    const toe = smoothstep(v, .38, 1);
    const axis = lerp(heelX, centre.x, ball) - sign * toe * .012;
    const arch = (1 - smoothstep(Math.abs(v + .19), 0, .54)) * pattern.waist;
    const breadth = width * lerp(.84, 1.035, ball) - arch * (.72 - .28 * sign * u);
    const x = axis + breadth * u / Math.sqrt(1 - (v < 0 ? .77 : pattern.toe) * v * v);
    // Shape the toe independently of the stance length behind the heel.
    const z = centre.z + v * length + (pattern.toeExtension ?? 0) * toe;
    const spring = pattern.spring * smoothstep(v, .56, 1) + .002 * smoothstep(-v, .77, 1);
    const lift = (pattern.heel ?? 0) * smoothstep(-v, -.16, .58);
    return new Vector3(x, floor + .004 + lift + spring, z);
  }

  const room = pattern.padding, dress = Boolean(pattern.heel), court = pattern.style === 'court';
  function ring(theta, j) {
    const u = sin(theta), v = cos(theta), y = ankleEdge(v);
    const throat = (pattern.throat ?? 0) * smoothstep(v, .26, 1);
    const edge = new Vector3(a.x + (radius.x + room) * u, y, a.z + (radius.z + room) * v + throat);
    if (j >= 10) {
      if (j === 10) return edge;
      const t = (j - 10) / 5;
      const high = new Vector3(b.x + (cuff.x + room) * u, ankle.y + height, b.z + (cuff.z + room) * v);
      edge.lerp(high, t);
      // A concave back seam follows the Achilles tendon.
      edge.z -= .003 * Math.sin(t * Math.PI);
      edge.y -= (pattern.dip ?? 0) * t * smoothstep(-v, .06, .95);
      return edge;
    }
    const base = outline(theta);
    const blend = smoothstep(v, -.6, .69);
    const h = lerp(j / 10, rise[j], blend);
    const q = lerp(j / 10, taper[j], blend);
    // The toecap turns over more quickly than the nearly upright counter.
    const bottom = base.y;
    base.lerp(edge, q);
    base.y = lerp(bottom, y, h);
    // Break the high wall over the toes, fading out before the ball.
    // Keep the side seam and the underside of the last at full height.
    const flatten = dress ? .0055 : court ? .005 : .003;
    base.y -= flatten * smoothstep(v, .34, .94) * smoothstep(j, 0, 3) * (1 - smoothstep(j, 4, 7));
    base.x -= u * .004 * smoothstep(j, 1, 5) * (1 - q);
    return base;
  }

  // Leave a margin of skin inside the rolled opening at both body LODs.
  function depth(y, z) {
    const v = (z - a.z) / radius.z;
    const lip = height ? ankle.y + height - (pattern.dip ?? 0) : ankleEdge(v);
    return lip - .01 - y;
  }
  return { outline, ring, depth, floor, sign, dress, court, rows: height ? 15 : 10 };
}
