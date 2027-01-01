// The shape of an older hand. The fat under the skin of its back goes, so the
// skin sinks between the bones and stands up over the knuckles, the middle joints
// of the fingers and the end of the ulna. The palm keeps its form. Millimetres,
// from the joints of the figure's own hand.
import { addShape, jointPlaces } from '../shared/body-shape.mjs';
import { AGED } from './face.mjs';

const { abs, cos, exp, hypot, max, min, PI } = Math, mm = .001;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const bell = (d, size) => exp(-.5 * (d / size) ** 2), sub = (a, b) => a.map((v, k) => v - b[k]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = v => v.map(x => x / hypot(...v));
const FINGERS = ['index', 'middle', 'ring', 'pinky'];

// What Hung et al. 2022 measured with ultrasound from the twenties to past 60:
// 1.9 mm less fat on the back of the hand. Little of it lies over the tendons.
// The small muscles between the bones are thinner too.
const over = .4, between = 2.1;

function sideOf(at, side) {
  const joint = name => at(name + '_' + side).map(v => v / mm), wrist = joint('hand'), rows = FINGERS.map(name => joint(name + '_01'));
  const along = sub(rows[1].map((v, k) => .5 * (v + rows[2][k])), wrist), length = hypot(...along);
  along.forEach((v, k) => { along[k] = v / length; });
  const across = sub(rows[3], rows[0]), lean = dot(across, along), wide = unit(across.map((v, k) => v - lean * along[k]));
  const out = cross(wide, along).map(v => side === 'l' ? -v : v);
  const bones = FINGERS.flatMap(name => [1, 2].map(k => {
    const a = joint(name + '_0' + k), b = joint(name + '_0' + (k + 1)), way = sub(b, a), size = hypot(...way);
    return { a, way: unit(way), size, first: k === 1 };
  }));
  // The muscle between the thumb and the index finger, and the end of the ulna beside the wrist.
  const thumb = joint('thumb_02'), web = rows[0].map((v, k) => .46 * v + .36 * thumb[k] + .18 * wrist[k]);
  const ulna = wrist.map((v, k) => v + .27 * length * wide[k] - .1 * length * along[k]);
  return { wrist, along, wide, out, length, places: rows.map(p => dot(sub(p, wrist), wide)), bones, web, ulna };
}

// How far the back of the hand moves out at a point, for all that age does.
function lift({ wrist, along, wide, out, length, places, bones, web, ulna }, p) {
  const d = sub(p, wrist), v = dot(d, along) / length, w = dot(d, wide), spread = max(.25, .34 + .66 * v);
  let k = 0;
  while (k < 2 && w > places[k + 1] * spread) k++;
  const u = k + (w - places[k] * spread) / ((places[k + 1] - places[k]) * spread);
  const inside = smooth(-.7, 0, u) * smooth(3.7, 3, u), ends = smooth(.02, .4, v) * smooth(1.12, .92, v);
  let by = -(over + between * (u > 0 && u < 3 ? .5 - .5 * cos(2 * PI * u) : 0)) * inside * ends;
  const flat = q => {
    const e = sub(p, q), h = dot(e, out);
    return hypot(...e.map((x, j) => x - h * out[j]));
  };
  by -= 4.4 * bell(flat(web), 10);
  by += 1.2 * bell(flat(ulna), 7);
  for (const { a, way, size, first } of bones) {
    const e = sub(p, a), s = dot(e, way), beside = abs(dot(e, cross(way, out)));
    if (s < -8 || s > size + 9 || beside > 9) continue;
    const middle = bell(beside, 5) * smooth(9, 5.5, beside);
    by -= .8 * middle * smooth(.12, .4, s / size) * smooth(.92, .64, s / size);
    if (first) by += .7 * middle * bell(s - size, 4.5);
  }
  return by;
}

/** Give a figure in its bind pose the hands of its age, in the target of its older face. */
export function* applyAgedHands({ bones, meshes }, meta, identity, amounts, own) {
  if (!(amounts?.hands > .001) || !identity[AGED]) return;
  const at = jointPlaces(bones, meta, identity), sides = Object.fromEntries(['l', 'r'].map(side => [side, sideOf(at, side)]));
  yield* addShape(meshes, meta, identity, AGED, ({ geometry, skeleton }) => {
    const { normal, skinIndex, skinWeight } = geometry.attributes, sideOfBone = skeleton.bones.map(({ name }) => /^(hand(_half)?|(thumb|index|middle|ring|pinky)_\w+)_[lr]$/.test(name) ? name.at(-1) : null), much = skeleton.bones.map(({ name }) => name.startsWith('hand_half_') ? .5 : 1);
    return (i, x, y, z, move) => {
      const shares = { l: 0, r: 0 };
      for (let k = 0; k < skinIndex.itemSize; k++) {
        const bone = skinIndex.getComponent(i, k), side = sideOfBone[bone];
        if (side) shares[side] += much[bone] * skinWeight.getComponent(i, k);
      }
      const side = shares.l > shares.r ? 'l' : 'r';
      if (shares[side] < .02) return;
      const { out } = sides[side], back = smooth(.15, .7, dot(out, [normal.getX(i), normal.getY(i), normal.getZ(i)])) * smooth(.02, .5, shares[side]);
      if (!back) return;
      const by = amounts.hands * back * lift(sides[side], [x / mm, y / mm, z / mm]) * mm;
      for (let k = 0; k < 3; k++) move[k] = by * out[k];
    };
  }, own);
}
