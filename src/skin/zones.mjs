// Ten zones of the body that sweat and flush each in their own measure. They hang
// on the joints of the fitted figure and, on the head, on the map of the face, so
// they lie right on every build. Neighbours run into each other.
//
// Sixteen shares of one vertex, eight bits each, fit in one attribute.
import { Uint32BufferAttribute, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { bell, chartAt, onHead, smooth } from './chart.mjs';
import { sunReach } from './tan.mjs';
import { FLUSH_REGIONS, ZONES } from '../shared/body-zones.mjs';

const { abs, hypot, max, min, round } = Math;

export { ZONES };
// What else a vertex carries: how much of the sweat of its zone it gives, how
// readily drops gather and run there, how much sun reaches it past a T-shirt, and
// whether it lies on an arm. The last two bytes are for the shares of cold skin
// (../physiology/cold-map.mjs), which stay empty until it is cold.
export const OUTPUT = 10, GATHER = 11, SUN = 12, ARM = 13;
const FIELDS = 16;

export { FLUSH_REGIONS };

// On the face: the forehead with the scalp, and what differs from place to place.
// Beads stand on the forehead, the upper lip and beside the nose, few on the chin
// (Smith and Havenith 2011).
// `below` is how far a place belongs to the neck.
function onFace(s, y, below, out) {
  const d = abs(s), front = smooth(.33, .27, y) * smooth(.3, .22, d), scalp = max(smooth(.1, .05, y), smooth(.27, .34, d) * smooth(.36, .28, y));
  const lids = smooth(1.2, .8, hypot((d - .111) / .046, (y - .342) / .034)), lips = smooth(1.15, .85, hypot(d / .076, (y - .58) / .04));
  const ear = smooth(1.25, .85, hypot((d - .478) / .05, (y - .375) / .085));
  const upperLip = smooth(.085, .06, d) * bell(y, .52, .026), nose = smooth(1.2, .7, hypot(d / .056, (y - .43) / .09)), temple = bell(d, .24, .05) * bell(y, .3, .1);
  out[0] = max(front, scalp) * (1 - below);
  out[2] = below;
  out[1] = 1 - out[0] - out[2];
  out[OUTPUT] = (1 - lids * .75) * (1 - lips) * (1 - .8 * ear) * min(1, .54 + .42 * front + .2 * scalp + .8 * upperLip + .3 * nose + .3 * temple + .3 * bell(d, .1, .06) * bell(y, .415, .045) - .1 * bell(d, 0, .07) * bell(y, .69, .05));
  out[GATHER] = min(1, .3 + .7 * temple + .5 * smooth(.14, .22, d) * smooth(.3, .45, y) + .35 * front * smooth(.05, .16, d)) * (1 - lids) * (1 - lips) * (1 - .8 * upperLip) * (1 - ear);
  // The nose, the forehead and the tops of the cheeks burn first.
  out[SUN] = min(1, .7 + .3 * nose + .22 * front + .3 * bell(d, .13, .06) * bell(y, .42, .06)) * (1 - .55 * lids) * (1 - .5 * lips);
}

/**
 * Shares of the zones at every vertex of a body, and `at(i, field)` to read them.
 * `mesh` has the identity of its figure and hangs on `skeleton`.
 */
export function bodyZones(mesh, skeleton) {
  const { uv, normal, skinIndex, skinWeight } = mesh.geometry.attributes, points = fittedPositions(mesh), count = points.length / 3;
  const toMesh = mesh.bindMatrix.clone().invert(), names = skeleton.bones.map(bone => bone.name), at = new Map(names.map((name, i) =>
    [name, new Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert().premultiply(toMesh))]));
  const neck = at.get('neck_01'), head = at.get('head'), pelvis = at.get('pelvis'), tall = neck.y - pelvis.y, unit = tall / .5;
  const sort = names.map(name => /^(hand|\w+_metacarpal|(thumb|index|middle|ring|pinky)_)/.test(name) ? 3 : /^(upperarm|lowerarm)/.test(name) ? 2 : /^(foot|ball)/.test(name) ? 5
    : /^(thigh|calf)/.test(name) ? 4 : /^(head|eye|jaw)/.test(name) ? 0 : /^neck/.test(name) ? 1 : 6);
  const sides = Object.fromEntries(['l', 'r'].map(side => {
    const shoulder = at.get('upperarm_' + side), elbow = at.get('lowerarm_' + side), wrist = at.get('hand_' + side), way = elbow.clone().sub(shoulder), index = at.get('index_01_' + side), palm = index.clone().sub(at.get('pinky_01_' + side)).cross(at.get('middle_01_' + side).clone().sub(wrist)).normalize();
    // The hollow of the armpit lies below the joint and a little towards the chest.
    const pit = shoulder.clone().add(new Vector3(-.018 * unit * Math.sign(shoulder.x), -.068 * unit, -.004 * unit));
    return [side, { shoulder, way, long: way.lengthSq(), pit, palm: side === 'l' ? palm.negate() : palm }];
  }));
  const packed = new Uint32Array(4 * count), out = new Float64Array(FIELDS), part = new Float64Array(7), p = new Vector3(), n = new Vector3(), q = new Vector3(), sun = sunReach(at);
  for (let i = 0; i < count; i++) {
    out.fill(0);
    part.fill(0);
    p.fromArray(points, 3 * i);
    n.fromBufferAttribute(normal, i).normalize();
    for (let j = 0; j < skinWeight.itemSize; j++) part[sort[skinIndex.getComponent(i, j)]] += skinWeight.getComponent(i, j);
    const u = uv ? uv.getX(i) : 0, v = uv ? uv.getY(i) : 0, side = sides[p.x > 0 ? 'l' : 'r'], arm = part[2] + part[3], leg = part[4] + part[5];
    // The neck ends at a line from under the chin past the lobes of the ears to the hair of the nape.
    const below = smooth(.03, -.026, (p.y - head.y + .52 * (p.z - neck.z)) / unit + .013), front = smooth(-.3, .3, n.z);
    const neckOut = .62 + .2 * (1 - front), shaded = .3 + .7 * smooth(-.8, -.25, n.y), neckSun = sun(p, 0, 0) * (.72 + .28 * smooth(-.2, .8, n.y)) * .75 * shaded;
    if (part[0] + part[1] > .5 && uv && onHead(u, v)) {
      // The lining of the mouth neither sweats nor burns.
      if (!(u > .75 && v > .86)) {
        onFace(...chartAt(u, v), below, out);
        for (const [field, value] of [[OUTPUT, neckOut], [GATHER, .8], [SUN, neckSun]]) out[field] += below * (value - out[field]);
        // The underside of the chin lies in the shade.
        out[SUN] *= below + (1 - below) * shaded;
      }
    } else {
      const t = (p.y - pelvis.y) / tall, x = abs(p.x) / unit, high = smooth(.46, .6, t), throat = max(smooth(.94, 1.04, t - .5 * (p.z - neck.z) / tall * front), part[0] + part[1] > .6 ? 1 : 0) * (1 - arm);
      // Down the arm in lengths of the upper arm. Its top belongs to the trunk.
      const down = q.copy(p).sub(side.shoulder).dot(side.way) / side.long, limb = max(smooth(.02, .3, down) * arm, part[3]), pit = smooth(1.35, .45, q.copy(p).sub(side.pit).length() / (.062 * unit)) * smooth(.25, -.2, n.y) * (1 - throat);
      out[7] = pit;
      out[8] = (1 - pit) * limb;
      out[9] = (1 - pit - out[8]) * min(1, smooth(.25, .75, leg) + smooth(.02, -.08, t));
      const trunk = max(0, 1 - pit - out[8] - out[9]);
      out[1] = trunk * throat * (1 - below);
      out[2] = trunk * throat * below;
      const body = trunk * (1 - throat);
      out[3] = body * front * high;
      out[4] = body * front * (1 - high);
      out[5] = body * (1 - front) * high;
      out[6] = body * (1 - front) * (1 - high);
      const middle = bell(x, 0, .085), palm = part[3] * smooth(-.1, .4, n.dot(side.palm)), sole = part[5] * smooth(.35, .8, -n.y);
      // More over the spine and the breastbone than out at the sides, less over the breasts.
      out[OUTPUT] = min(1, out[1] * .54 + out[2] * neckOut + out[3] * (.42 + .4 * middle + .15 * smooth(.85, .95, t)) + out[4] * (.45 + .25 * middle) + out[5] * (.42 + .5 * middle) + out[6] * (.45 + .45 * middle)
        + out[7] * .85 + out[8] * (.55 - .15 * part[3] - .3 * palm) + out[9] * (.5 - .15 * part[5] - .25 * sole));
      out[GATHER] = min(1, out[1] * .4 + out[2] * .8 + out[3] * (.3 + .7 * bell(x, 0, .035)) + out[4] * (.25 + .35 * middle) + (out[5] + out[6]) * (.25 + .75 * bell(x, 0, .035)) + out[7] * .4 + out[8] * .3 * (1 - part[3]) + out[9] * .3 * (1 - part[5]));
      out[SUN] = sun(p, arm, palm) * (.72 + .28 * smooth(-.2, .8, n.y));
      out[ARM] = smooth(.3, .7, limb);
    }
    for (let k = 0; k < FIELDS; k++) packed[4 * i + (k >> 2)] |= round(255 * max(0, min(1, out[k]))) << 8 * (k & 3);
  }
  const axis = sides.l.way.clone().normalize();
  return { packed, axis, count, at: (i, field) => (packed[4 * i + (field >> 2)] >>> 8 * (field & 3) & 255) / 255 };
}

export const zoneAttribute = ({ packed }) => new Uint32BufferAttribute(packed, 4);

/** Read a list of amounts by zone or region: one number, or some by name. */
export function amounts(given, names, label) {
  if (given == null) return {};
  if (typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected ' + label + ' as an object');
  for (const [name, value] of Object.entries(given)) {
    if (!names.includes(name)) throw new RangeError('Unknown ' + name + ' in ' + label + '. Use ' + names.join(', '));
    if (!Number.isFinite(value)) throw new TypeError('Expected a finite number for ' + label + '.' + name);
    if (value < 0 || value > 1) throw new RangeError('Expected ' + label + '.' + name + ' from 0 to 1');
  }
  return given;
}

/** What a shader needs to read the shares. Eight bits come back as 0 to 1. */
export const zoneReader = `
attribute uvec4 skinZones;
float zoneShare(int field) { return float((skinZones[field >> 2] >> uint(8 * (field & 3))) & 255u) / 255.0; }
`;
