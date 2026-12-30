// Places on the body by name, for everything that sits on one spot of the skin.
// A limb is a chain of joints. A place on it is `[t, angle]`: how far down the
// chain, one unit to a bone, and the turn in degrees from the back of the hand,
// the front of the leg or the front of the trunk, towards the thumb, the inner
// side of the leg or the figure's left. Places on the face use its flat map.
import { Vector3 } from 'three';
import { chartAt, onHead } from './chart.mjs';
import { exit } from './layers.mjs';

const { abs, cos, floor, max, min, PI, sin } = Math;
const FRONT = new Vector3(0, 0, 1), BEHIND = new Vector3(0, 0, -1), UP = new Vector3(0, 1, 0);

const LIMBS = {
  arm: { names: ['upperarm', 'lowerarm', 'hand', 'middle_01'], skin: 'upperarm|lowerarm|hand|\\w+_metacarpal|\\w+_01', backs: hand => [BEHIND, BEHIND, hand, hand] },
  leg: { names: ['thigh', 'calf', 'foot', 'ball'], skin: 'thigh|calf|foot|ball', backs: () => [FRONT, FRONT, FRONT.clone().add(UP), UP] },
  trunk: { names: ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head'], skin: 'pelvis|spine|clavicle|scapula|neck|thigh|breast|upperarm', backs: () => [FRONT, FRONT, FRONT, FRONT, FRONT, FRONT] },
};
for (const name of ['thumb', 'index', 'middle', 'ring', 'pinky']) LIMBS[name] = { names: ['_01', '_02', '_03'].map(x => name + x), skin: name + '_0\\d', backs: hand => [hand, hand, hand] };
// The same chains with the palm, for places where a digit leaves the hand.
for (const name of ['thumb', 'index', 'middle', 'ring', 'pinky']) LIMBS[name + '_root'] = { ...LIMBS[name], skin: `hand|\\w+_metacarpal|${name}_01` };

/**
 * The skin of a limb as a function from `[t, angle]` to a point, or null without
 * its joints. A third number moves the place sideways by millimetres first.
 */
export function limb(surface, name, side) {
  const known = surface.limbs ??= new Map(), key = name + side;
  if (known.has(key)) return known.get(key);
  const { names, skin, backs: make } = LIMBS[name], tail = side ? '_' + side : '', get = bone => surface.joints.get(bone + '_' + side), chain = names.map(bone => surface.joints.get(bone + tail)), mirror = side === 'r' ? -1 : 1;
  const [index, pinky, middle, hand] = ['index_01', 'pinky_01', 'middle_01', 'hand'].map(get), armed = index && pinky && middle && hand;
  if (chain.some(p => !p) || (!armed && !['leg', 'trunk'].includes(name))) return known.set(key, null).get(key);
  const back = armed && index.clone().sub(pinky).cross(middle.clone().sub(hand)).normalize().multiplyScalar(mirror), backs = make(back);
  const bones = chain.slice(1).map((p, i) => p.clone().sub(chain[i]).normalize()), faces = surface.held(new RegExp(`^(${skin})(_.*)?${side ? tail + '$' : ''}`));
  const place = ([t, angle, beside = 0]) => {
    const i = max(0, min(chain.length - 2, floor(t))), s = t - i, from = chain[i].clone().lerp(chain[i + 1], s);
    // Towards a bent joint the direction turns into that of the next bone.
    const axis = bones[i].clone().addScaledVector(bones[max(0, min(bones.length - 1, s < .5 ? i - 1 : i + 1))], abs(2 * s - 1)).normalize();
    // The turn of the forearm spreads over its length.
    const way = backs[i].clone().lerp(backs[i + 1], max(0, min(1, s)));
    way.addScaledVector(axis, -way.dot(axis)).normalize();
    const across = axis.clone().cross(way).multiplyScalar(mirror), turn = angle * PI / 180;
    from.addScaledVector(across, .001 * beside);
    way.multiplyScalar(cos(turn)).addScaledVector(across, sin(turn));
    const point = exit(surface, faces, from, way);
    return point && Object.assign(point, { up: name === 'trunk' ? axis : axis.negate() });
  };
  known.set(key, place);
  return place;
}

/**
 * The skin of the scalp as a function from a direction to a point. It is seen from a
 * point inside the skull, y up and z to the front of the head.
 */
export function scalp(surface) {
  const base = surface.joints.get('head');
  if (!base) return null;
  const middle = base.clone().add(new Vector3(0, .055, .008)), faces = surface.held(/^head$/);
  return way => exit(surface, faces, middle, way);
}

/** The skin of the face as a function from its flat map to a point. */
export function face(surface) {
  if (surface.face) return surface.face;
  const { uv, points, normals } = surface, spots = [];
  for (let i = 0; i < uv.count; i++) if (onHead(uv.getX(i), uv.getY(i))) spots.push([...chartAt(uv.getX(i), uv.getY(i)), i]);
  return surface.face = ([s, y]) => {
    // A mean of the nearest vertices, weighed by distance, brought back to the skin.
    const near = [];
    for (const [a, b, i] of spots) {
      const d = (a - s) ** 2 + (b - y) ** 2;
      if (near.length === 4 && d >= near[3][0]) continue;
      near.push([d, i]);
      near.sort((p, q) => p[0] - q[0]);
      near.length = min(4, near.length);
    }
    const p = new Vector3(), q = new Vector3(), n = new Vector3(), total = near.reduce((sum, [d]) => sum + 1 / (d + 1e-6), 0);
    if (!near.length) return null;
    for (const [d, i] of near) p.addScaledVector(q.fromArray(points, 3 * i), 1 / (d + 1e-6) / total);
    n.fromArray(normals, 3 * near[0][1]);
    p.addScaledVector(n, q.fromArray(points, 3 * near[0][1]).sub(p).dot(n));
    return Object.assign(p, { up: UP });
  };
}

// Named places: in the middle, or one on the left and one on the right of the figure.
const ONE = { forehead: [0, .2], nose: [0, .43], chin: [0, .69] }, PAIR = { temple: [.27, .24], brow: [.12, .29], cheek: [.135, .455], upper_lip: [.045, .522], jaw: [.2, .64] };
const TRUNK = { breastbone: [3.45, 0], belly: [1.4, 0], upper_back: [3.4, 180], lower_back: [1, 180], throat: [4.2, 0] }, SIDES = { chest: [3.3, 28], shoulder_blade: [3.4, 145], flank: [1.4, 85], neck: [4.4, 45], hip: [.1, 70], underarm: [3.46, 88], buttock: [.4, 146] };
const LIMB = {
  arm: { shoulder: [.14, 95], upper_arm: [.5, 95], elbow: [1, -15], elbow_fold: [1, 180], forearm: [1.5, 25], inner_forearm: [1.5, 178], wrist: [1.95, 0], inner_wrist: [1.93, 180], back_of_hand: [2.55, 0], palm: [2.5, 180] },
  leg: { thigh: [.5, 0], knee: [1, 0], knee_fold: [1, 180], shin: [1.5, 0], calf: [1.4, 180], ankle: [1.97, -80], heel_tendon: [1.88, 180], foot: [2.5, 0] },
};
for (const name of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
  const digit = name === 'thumb' ? name : name + '_finger';
  LIMB[name] = { [digit]: [.6, 0], [digit + '_end_joint']: [2, 0], ...(name !== 'thumb' && { [digit + '_middle_joint']: [1, 0] }),
    [digit + '_inside']: [name === 'thumb' ? 1.55 : .72, 180], ...(name !== 'thumb' && { [digit + '_middle_inside']: [1.5, 180] }) };
  LIMB[name + '_root'] = name === 'thumb' ? { thumb_base: [.04, 0] } : { ['below_' + digit]: [{ index: .3, middle: .32, ring: .32, pinky: .3 }[name], 180] };
}
// Where a pen lies on the middle finger.
LIMB.middle.middle_finger_pen_rest = [2.2, 62];

const PLACES = {};
for (const [name, at] of Object.entries(ONE)) PLACES[name] = surface => face(surface)(at);
for (const [name, at] of Object.entries(TRUNK)) PLACES[name] = surface => limb(surface, 'trunk', '')?.(at);
for (const [side, way] of [['l', 1], ['r', -1]]) {
  for (const [name, [s, y]] of Object.entries(PAIR)) PLACES[name + '_' + side] = surface => face(surface)([way * s, y]);
  for (const [name, [t, angle]] of Object.entries(SIDES)) PLACES[name + '_' + side] = surface => limb(surface, 'trunk', '')?.([t, way * angle]);
  for (const [chain, list] of Object.entries(LIMB)) for (const [name, at] of Object.entries(list)) PLACES[name + '_' + side] = surface => limb(surface, chain, side)?.(at);
}
/** Names of the places in the middle of the body, and of those with one on each side. */
export const middlePlaces = Object.freeze(Object.keys({ ...ONE, ...TRUNK }));
export const pairedPlaces = Object.freeze(Object.keys({ ...PAIR, ...SIDES, ...Object.assign({}, ...Object.values(LIMB)) }));

/**
 * A flat frame on the skin at a named place, in metres. A place on one side
 * ends in `_l` or `_r`, like a joint. `shift` moves it in
 * millimetres to the right and up as an onlooker sees it, and `turn` rotates it in degrees.
 * `ahead` faces the front of the body instead of along the skin.
 */
export function frameAt(surface, name, { shift = [0, 0], turn = 0, ahead = false } = {}) {
  let point = typeof name === 'string' ? PLACES[name](surface) : name;
  if (!point) return null;
  const up = (point.up ?? UP).clone(), { points, normals, index } = surface, all = surface.all ??= Array.from({ length: index.count / 3 }, (_, i) => 3 * i);
  // The mean slope of the skin within two centimetres, or as far as a coarse body needs.
  const normal = () => {
    if (ahead) return FRONT.clone();
    const n = new Vector3();
    for (let far = 4e-4; far < 1 && !n.lengthSq(); far *= 2) for (let i = 0; i < points.length; i += 3) {
      const d = (points[i] - point.x) ** 2 + (points[i + 1] - point.y) ** 2 + (points[i + 2] - point.z) ** 2;
      if (d < far) for (const [k, w] of [['x', 0], ['y', 1], ['z', 2]]) n[k] += normals[i + w] / (d + 1e-5);
    }
    return n.normalize();
  };
  let n = normal();
  const right = new Vector3(), lift = () => {
    up.addScaledVector(n, -up.dot(n)).normalize();
    right.crossVectors(up, n);
  };
  lift();
  if (shift[0] || shift[1]) {
    const to = point.clone().addScaledVector(right, .001 * shift[0]).addScaledVector(up, .001 * shift[1]).addScaledVector(n, -.03);
    point = exit(surface, all, to, n) ?? point;
    n = normal();
    lift();
  }
  const c = cos(turn * PI / 180), s = sin(turn * PI / 180), x = right.clone().multiplyScalar(c).addScaledVector(up, s), y = up.multiplyScalar(c).addScaledVector(right, -s);
  return { point, n, x, y };
}
