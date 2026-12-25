// Named places on the body. Each is a ray from inside the body to its skin,
// measured from the figure's own joints and eyes, so it lands on the same
// anatomy on every build. Clothes are found later, along the skin's normal.
import { Vector3 } from 'three';

const v = (x, y, z) => new Vector3(x, y, z);

// Face heights count from the eyes, in eye-to-mouth distances (`tall`), and
// widths in distances from the midline to the pupil (`wide`).
function measures({ joint, meta }) {
  const l = joint('eye_l'), r = joint('eye_r'), eyes = l.clone().lerp(r, .5), head = joint('head');
  const mouth = joint('tongue_04') ?? v(0, eyes.y - .075, eyes.z);
  const wide = l.distanceTo(r) / 2, tall = eyes.y - mouth.y;
  const ears = joint('ear_l') ?? v(.076, eyes.y - .02, head.z);
  const chest = joint('spine_03'), neck = joint('neck_01'), pelvis = joint('pelvis'), arm = joint('upperarm_l');
  return { eyes, mouth, wide, tall, ears, head, chest, neck, pelvis, half: arm.x, arm, meta };
}

const forward = [0, 0, 1];
// find(m, s): origin and direction. s is 1 on the left, -1 on the right.
// `front` looks for the point that stands out most between two heights.
const face = {
  nose: { front: ({ eyes, tall }) => [eyes.y - .25 * tall, eyes.y - .85 * tall] },
  chin: { front: ({ mouth, tall }) => [mouth.y - .28 * tall, mouth.y - .85 * tall] },
  nose_bridge: { find: ({ eyes, tall }) => [[0, eyes.y + .08 * tall, eyes.z - .03], forward] },
  forehead: { find: ({ eyes, tall }) => [[0, eyes.y + .72 * tall, eyes.z - .04], forward] },
  lips: { front: ({ mouth, tall }) => [mouth.y + .13 * tall, mouth.y - .13 * tall] },
  under_chin: { far: ({ tall }) => 1.1 * tall, find: ({ mouth, tall, eyes }) => [[0, mouth.y - .3 * tall, eyes.z - .25 * tall], [0, -1, .12]] },
  // On what is worn before the eyes, in the middle.
  glasses: { worn: true, find: ({ eyes }) => [[0, eyes.y, eyes.z - .03], forward] },
  crown: { find: ({ eyes, ears }) => [[0, eyes.y, ears.z], [0, 1, 0]] },
  eye: { sided: true, find: ({ eyes, wide, tall }, s) => [[s * 1.36 * wide, eyes.y - .1 * tall, eyes.z - .02], [s * .35, 0, 1]] },
  brow: { sided: true, find: ({ eyes, wide, tall }, s) => [[s * 1.1 * wide, eyes.y + .3 * tall, eyes.z - .03], forward] },
  // The palm goes further back, with the fingers beside glasses.
  cheek: { give: .003, sided: true, palm: { offset: [.025, -.02], along: [.3, .85, -.4] }, find: ({ eyes, wide, tall, ears }, s) => [[0, eyes.y - .5 * tall, ears.z], [s * 1.5 * wide, 0, eyes.z - ears.z]] },
  temple: { sided: true, find: ({ eyes, tall, ears }, s) => [[0, eyes.y + .22 * tall, eyes.z + .5 * (ears.z - eyes.z)], [s, 0, 0]] },
  jaw: { give: .002, sided: true, find: ({ mouth, tall, ears, eyes }, s) => [[0, mouth.y - .15 * tall, ears.z + .35 * (eyes.z - ears.z)], [s, -.45, .25]] },
  ear: { sided: true, find: ({ ears }, s) => [[0, ears.y, ears.z], [s, 0, 0]] },
};
const between = (a, b, t) => a + (b - a) * t;
const torso = {
  sternum: { find: ({ chest, neck }) => [[0, between(chest.y, neck.y, .52), chest.z], forward] },
  heart: { find: ({ chest, neck, half }) => [[.26 * half, between(chest.y, neck.y, .47), chest.z], forward] },
  chest: { sided: true, find: ({ chest, neck, half }, s) => [[s * .5 * half, between(chest.y, neck.y, .5), chest.z], forward] },
  ribs: { sided: true, find: ({ chest, neck, half }, s) => [[s * .34 * half, between(chest.y, neck.y, -.08), chest.z], [s * .4, 0, 1]] },
  collar: { sided: true, find: ({ chest, neck, half }, s) => [[s * .3 * half, between(chest.y, neck.y, .86), chest.z], [s * .15, .2, 1]] },
  collarbone: { sided: true, find: ({ neck, arm, half }, s) => [[s * .48 * half, between(arm.y, neck.y, .2), arm.z], [0, .45, 1]] },
};
const lower = {
  belly: { give: .003, bone: 'spine_01', find: ({ pelvis, chest }) => [[0, between(pelvis.y, chest.y, .55), chest.z], forward] },
  hip: { bone: 'pelvis', sided: true, along: [0, -1, .4], find: ({ pelvis }, s) => [[0, pelvis.y + .03, pelvis.z], [s, 0, .25]] },
};
const throat = { front: ({ neck, head }) => [between(neck.y, head.y, -.05), between(neck.y, head.y, -.4)] };
const nape = { along: [-1, .1, 0], find: ({ neck, head }) => [[0, between(neck.y, head.y, .5), between(neck.z, head.z, .5)], [0, 0, -1]] };

// Limbs: a share of the way along a bone, and a side to look at from there.
const limb = (from, to, share, [x, y, z], more) => ({ bone: from, sided: true, ...more, limb: { from, to, share, out: [x, y, z] } });
// A hand cannot touch its own arm.
const other = { other: true };
export const PLACES = {
  ...Object.fromEntries(Object.entries(face).map(([name, place]) => [name, { bone: 'head', ...place }])),
  ...Object.fromEntries(Object.entries(torso).map(([name, place]) => [name, { bone: 'spine_03', ...place }])),
  ...lower,
  throat: { bone: 'neck_01', ...throat },
  nape: { bone: 'neck_01', ...nape },
  shoulder: limb('upperarm', 'lowerarm', .06, [1, .45, .15], other),
  upperarm: limb('upperarm', 'lowerarm', .5, [1, 0, .3], other),
  biceps: limb('upperarm', 'lowerarm', .68, [.25, 0, 1], other),
  elbow: limb('lowerarm', 'hand', 0, [.3, 0, -1], other),
  wrist: limb('lowerarm', 'hand', .96, [1, 0, -.2], other),
  forearm: limb('lowerarm', 'hand', .5, [.6, 0, 1], other),
  thigh: limb('thigh', 'calf', .5, [0, 0, 1], { give: .002, along: [-.2, 0, 1] }),
  knee: limb('calf', 'foot', 0, [0, 0, 1], { along: [-.2, -.5, 1] }),
};

export const PLACE_NAMES = Object.keys(PLACES);

// 'temple_l' is on the figure's left. Without a side, a paired place is on the
// side of the hand that touches it, and a place on the arm on the other side.
// `along` is where the fingers point there and `give` how many metres soft flesh
// lets a hand in.
export function readPlace(name, side) {
  const [, base, own] = /^(.*?)(?:_([lr]))?$/.exec(name), place = PLACES[base];
  if (!place || own && !place.sided) throw new RangeError(`Unknown place on the body ${name}. Expected one of ${PLACE_NAMES.join(', ')}, a part of a digit, or a point`);
  const s = place.sided ? own ?? (place.other ? side === 'l' ? 'r' : 'l' : side) : null;
  return { ...place, name: s ? base + '_' + s : base, side: s, bone: place.limb ? place.bone + '_' + s : place.bone };
}

// The triangle of the skin under a place. `skin` holds the fitted points in
// the bind pose and all triangles, also those that clothes cover.
export function locate(place, { points, index, joint, meta }) {
  const s = place.side === 'r' ? -1 : 1, m = measures({ joint, meta });
  let origin, direction;
  if (place.front) {
    const [high, low] = place.front(m);
    let best = -1;
    for (let i = 0; i < points.length / 3; i++) {
      const y = points[3 * i + 1];
      if (Math.abs(points[3 * i]) > .006 || y > high || y < low) continue;
      if (best < 0 || points[3 * i + 2] > points[3 * best + 2]) best = i;
    }
    origin = v(0, points[3 * best + 1], points[3 * best + 2] - .03);
    direction = v(0, 0, 1);
  } else if (place.limb) {
    const { from, to, share, out } = place.limb;
    const a = joint(from + '_' + place.side), b = joint(to + '_' + place.side), along = b.clone().sub(a).normalize();
    origin = a.clone().lerp(b, share);
    direction = v(s * out[0], out[1], out[2]);
    if (share) direction.addScaledVector(along, -direction.dot(along) * (from === 'upperarm' && share < .2 ? 0 : 1));
  } else {
    const [from, to] = place.find(m, s);
    origin = v(...from);
    direction = v(...to);
  }
  direction.normalize();
  // The last skin the ray leaves, so a fold on the way does not stop it. Under
  // the chin the chest comes next, so `far` ends the ray.
  const far = place.far?.(m) ?? Infinity;
  const a = v(), b = v(), c = v(), e = v(), g = v(), h = v(), q = v(), w = v();
  let hit = null, reach = 0;
  const limit = place.bone === 'head' ? .14 : .32;
  for (let k = 0; k < index.length; k += 3) {
    a.fromArray(points, 3 * index[k]);
    if (Math.abs(a.x - origin.x) > limit || Math.abs(a.y - origin.y) > limit || Math.abs(a.z - origin.z) > limit) continue;
    e.fromArray(points, 3 * index[k + 1]).sub(a);
    g.fromArray(points, 3 * index[k + 2]).sub(a);
    h.crossVectors(direction, g);
    const det = e.dot(h);
    if (det > -1e-14) continue; // an inner wall, or edge on
    w.subVectors(origin, a);
    const u = w.dot(h) / det;
    if (u < -1e-6 || u > 1 + 1e-6) continue;
    const r = direction.dot(q.crossVectors(w, e)) / det, t = g.dot(q) / det;
    if (r < -1e-6 || u + r > 1 + 1e-6 || t <= 0 || t > far) continue;
    if (!hit || t > reach) {
      reach = t;
      hit = { ids: [index[k], index[k + 1], index[k + 2]], weight: [1 - u - r, u, r] };
    }
  }
  if (!hit) throw new Error('No skin at ' + place.name);
  return hit;
}
