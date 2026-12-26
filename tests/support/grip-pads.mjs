// How the pads of a hand sit on a round part, measured on the skin as it is
// drawn. The nearest vertex alone also accepts a nail that points at the wall,
// or a fingertip hooked under a lid.
import { Quaternion, Vector3 } from 'three';
import { DIGITS } from '../../src/shared/hand-model.mjs';
import { handSkin, patch } from '../../src/shared/hand-contact.mjs';

const DEG = Math.PI / 180;
const fine = 4;

// Heights, areas and angles for the digits in `load`, in millimetres and degrees.
export function gripPads(human, side, part, pose, load, values) {
  human.root.updateMatrixWorld(true);
  const skin = handSkin(human.skeleton, side), { mesh, sources, model, faces, link, members } = skin;
  const [x, y, z] = part.center ?? [0, 0, 0], centre = new Vector3(x, y, z);
  const origin = new Vector3().fromArray(pose.position), inverse = new Quaternion().fromArray(pose.rotation).invert();
  const points = sources.map(i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)
    .sub(origin).applyQuaternion(inverse).sub(centre));
  const half = part.height / 2, palm = members[DIGITS.length];
  const result = { digits: {} }, a = new Vector3(), b = new Vector3(), n = new Vector3(), p = new Vector3();
  for (const digit of load) {
    const d = DIGITS.indexOf(digit), chain = model.digits[digit], last = chain.at(-1), own = model.hinges.indexOf(last);
    const pad = patch(skin, digit + '.pulp.pad'), at = new Vector3(), facing = new Vector3();
    pad.ids.forEach((i, k) => at.addScaledVector(points[i], pad.weight[k]));
    const normalOf = f => {
      const [i, j, k] = faces[f];
      return n.copy(a.copy(points[j]).sub(points[i])).cross(b.copy(points[k]).sub(points[i]));
    };
    for (const f of pad.ring) facing.add(normalOf(f));
    facing.normalize();
    const out = at.clone().setY(0).normalize();
    // Cut each triangle into small ones and add up those that bear on the wall.
    let area = 0;
    const touch = new Vector3();
    for (const [f, [i, j, k]] of faces.entries()) {
      if (![i, j, k].some(v => link[v] === own)) continue;
      const size = normalOf(f).length() / 2 / fine ** 2, away = n.clone().normalize();
      for (let u = 0; u < fine; u++) for (let v = 0; v < fine - u; v++) for (const s of v < fine - u - 1 ? [1 / 3, 2 / 3] : [1 / 3]) {
        const q = (u + s) / fine, r = (v + s) / fine;
        p.copy(points[i]).multiplyScalar(1 - q - r).addScaledVector(points[j], q).addScaledVector(points[k], r);
        const radius = Math.hypot(p.x, p.z);
        if (radius - part.radius > .001 || Math.abs(p.y) > half || away.x * p.x + away.z * p.z > 0) continue;
        area += size;
        touch.addScaledVector(p, size);
      }
    }
    const bone = last.bone.getWorldQuaternion(new Quaternion());
    const line = new Vector3(0, 1, 0).applyQuaternion(bone).applyQuaternion(inverse);
    const angle = control => values[model.find[digit + '.' + control].index] / DEG;
    result.digits[digit] = {
      height: at.y / part.height, y: 1000 * at.y,
      below: 1000 * (-half - Math.min(...members[d].map(i => points[i].y))),
      gap: 1000 * (Math.hypot(at.x, at.z) - part.radius),
      facing: Math.acos(Math.max(-1, Math.min(1, -facing.dot(out)))) / DEG,
      area: 1e6 * area,
      bearing: Math.atan2(at.x, at.z) / DEG,
      // The end link lies along the wall at 0 and points straight at it at 90.
      slope: Math.asin(Math.max(-1, Math.min(1, -line.dot(out)))) / DEG,
      upright: Math.asin(Math.max(-1, Math.min(1, line.y))) / DEG,
      // Fingers that stand on their tips arch over the wall.
      arch: 1000 * (Math.min(...members[d].filter(i => link[i] === model.hinges.indexOf(chain.at(-2))).map(i => Math.hypot(points[i].x, points[i].z))) - part.radius),
      deepest: 1000 * Math.min(...members[d].map(i => Math.max(Math.hypot(points[i].x, points[i].z) - part.radius, Math.abs(points[i].y) - half))),
      bend: digit === 'thumb' ? [angle('mcp'), angle('ip')] : [angle('mcp'), angle('pip'), angle('dip')],
    };
  }
  const sum = new Vector3();
  for (const [digit, { bearing }] of Object.entries(result.digits))
    if (digit !== 'thumb') sum.add(p.set(Math.sin(bearing * DEG), 0, Math.cos(bearing * DEG)));
  const { thumb } = result.digits;
  if (thumb) result.opposed = sum.angleTo(p.set(Math.sin(thumb.bearing * DEG), 0, Math.cos(thumb.bearing * DEG))) / DEG;
  const overLid = palm.map(i => points[i]).filter(p => Math.hypot(p.x, p.z) < part.radius);
  result.palm = 1000 * (Math.min(...overLid.map(p => p.y)) - half);
  return result;
}

// What a hand that holds must show. `kind` is cap for a pinch by the pads,
// lid for a disk held in the whole hand, wrap for a tall lid, vessel for a jar or
// bottle in the other hand.
// The limits come from holds that look right on the smallest and the largest
// hand. Two fingers beside each other on a narrow cap meet it a little inside
// the middle of their pads, and the little finger reaches round a wide lid.
const LIMITS = {
  cap: { height: .35, below: 5, thumb: [35, 40], finger: [50, 25], opposed: 155, pip: 70, dip: 40 },
  lid: { height: .35, below: 5.5, thumb: [35, 40], finger: [60, 25], opposed: 120, maxOpposed: 145, palm: 10 },
  wrap: { thumb: [45, 40], finger: [55, 25], opposed: 110, slope: 35, level: 30 },
};
// The hand that carries the vessel closes along it, not only with its tips.
LIMITS.vessel = { ...LIMITS.wrap, arch: 6 };
const kindOf = ({ style, part }) => style === 'wrap' ? part.fixed ? 'vessel' : 'wrap' : part.radius < .02 ? 'cap' : 'lid';

// Everything about the hold of one hand in this frame that does not look like
// a hold. Empty for a good one.
export function gripFaults(human, side, { fits }, frame) {
  const { spec, load } = fits.find(fit => fit.side === side), { part } = spec;
  const pads = gripPads(human, side, part, part.fixed ? frame.fixed : frame.moving, load.map(d => DIGITS[d]), frame.hands[side].values);
  return faultsOf(pads, kindOf(spec));
}

// The arm behind a hand on a lid. A forearm that ends with its palm fully
// turned down folds the wrist under it, however well the pads sit. Everyday
// tasks stay within 40 degrees at the wrist (Ryu and others 1991).
export function armFaults(human, side, { arms }) {
  const { shoulder, elbow, position, quaternion } = arms[side], { palm } = handSkin(human.skeleton, side).model;
  const upper = elbow.clone().sub(shoulder).normalize(), fore = position.clone().sub(elbow).normalize();
  const along = palm.along.clone().applyQuaternion(quaternion);
  const facing = palm.normal.clone().applyQuaternion(quaternion.clone().premultiply(new Quaternion().setFromUnitVectors(along, fore)));
  // With the thumb up the palm faces along the axis of the elbow.
  const hinge = upper.clone().cross(fore).normalize().multiplyScalar(side === 'right' ? 1 : -1);
  const degrees = { 'wrist bent': along.angleTo(fore) / DEG, 'forearm turned': Math.abs(Math.PI - facing.angleTo(hinge)) / DEG,
    'upper arm lifted': Math.acos(Math.max(-1, Math.min(1, -upper.y))) / DEG };
  const most = { 'wrist bent': 40, 'forearm turned': 85, 'upper arm lifted': 66 };
  return Object.entries(degrees).filter(([what, value]) => value > most[what]).map(([what, value]) => `${what} ${value.toFixed(0)} > ${most[what]}`);
}

export function faultsOf({ digits, opposed, palm }, kind) {
  const limit = LIMITS[kind], faults = [];
  const over = (what, value, most) => { if (most !== undefined && value > most) faults.push(`${what} ${value.toFixed(value < 1 ? 2 : 0)} > ${most}`); };
  const under = (what, value, least) => { if (value < least) faults.push(`${what} ${value.toFixed(0)} < ${least}`); };
  for (const [digit, d] of Object.entries(digits)) {
    const [facing, area] = limit[digit === 'thumb' ? 'thumb' : 'finger'];
    over(digit + ' off the middle', Math.abs(d.height), limit.height);
    over(digit + ' mm below the edge', d.below, limit.below);
    over(digit + ' turned from the wall', d.facing, facing);
    under(digit + ' mm² of pad', d.area, area);
    if (digit !== 'thumb') {
      over(digit + ' PIP', d.bend[1], limit.pip);
      over(digit + ' DIP', d.bend[2], limit.dip);
      over(digit + ' mm arched over the wall', d.arch, limit.arch);
    } else over('thumb end link off the wall', Math.abs(d.slope), limit.slope);
  }
  over('thumb mm above the index finger', digits.thumb.y - digits.index.y, limit.level);
  under('thumb opposite the fingers', opposed, limit.opposed);
  over('thumb opposite the fingers', opposed, limit.maxOpposed);
  if (limit.palm) {
    under('palm mm above the lid', palm, .5);
    over('palm mm above the lid', palm, limit.palm);
  }
  return faults;
}
