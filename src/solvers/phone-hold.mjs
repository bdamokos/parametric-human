// How a hand lies around a phone. The palm is placed against the near edge and
// the fingers close on the case until their skin rests on it, once for every
// hand and phone. Directions and places are [outward, up, towards the reader],
// so that both hands share one description.
import { MathUtils, Vector3 } from 'three';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { handSkin, onObject, poseSkin, relax } from '../shared/hand-contact.mjs';
import { partDistance } from './part-distance.mjs';

const { clamp } = MathUtils;
// The skin rests this far off the case, which leaves room for the round of the
// web between its points and for the root of the thumb to swell as it reaches.
const gap = .0009, seated = .0028;

// `wrist` is measured in palm lengths from the near lower edge of the back.
// `spots` name a place on a finger, the face of the phone it rests on, and
// where: [up from the lower edge] on the far side, [in from the near edge, up]
// on the back and [in from the near edge] under the phone. `narrow` lowers the
// hands on a slim phone, whose keys lie close to the roots of the thumbs.
// `tips` below 1 keeps the end joints of the fingers from folding in.
export const PHONE_HOLDS = {
  // One hand: the fingertips fold round the far edge, the little finger carries the lower one.
  wrap: {
    dir: [-0.67, 0.62, -0.33], palm: [-0.33, -0.21, 0.81], wrist: [0.67, -0.07, -0.15],
    spots: [['index.distal.pad', 'back', 0.85, 0.81], ['middle.distal.pad', 'far', 0.57], ['ring.distal.pad', 'far', 0.38], ['pinky.middle.radial', 'under', 0.35]],
    angles: { index: { mcp: 3, pip: 16, dip: 2, spread: 5 }, middle: { mcp: 38, pip: 40, dip: 44 }, ring: { mcp: 29, pip: 21, dip: -4 }, pinky: { mcp: 74, pip: 88, dip: 39, spread: -9 } },
    thumb: [13, 11, 11, 20, 23],
  },
  // The pads lie along the back: beside another hand, or on a phone too wide to reach round.
  along: {
    dir: [-0.54, 0.6, -0.35], palm: [-0.74, 0.17, 0.46], wrist: [0.75, -0.44, -0.05],
    spots: [['index.distal.pad', 'back', 0.67, 0.82], ['middle.distal.pad', 'back', 0.51, 0.82], ['ring.distal.pad', 'back', 0.49, 0.41], ['pinky.middle.radial', 'under', 0.36]],
    angles: { index: { mcp: 16, pip: -2, dip: 12 }, middle: { mcp: 41, pip: 19, dip: 8 }, ring: { mcp: 44, pip: -2, dip: 6 }, pinky: { mcp: 11, pip: 7, dip: 43, spread: 5 } },
    thumb: [13, 16, 20, 25, 19],
  },
  // Two hands: each holds its own half, with the pads side by side along the back.
  pair: {
    shared: true, narrow: 2.2, tips: 0.25,
    dir: [0.19, 0.5, -0.59], palm: [-1.83, 0.94, 1.03], wrist: [0.74, -0.59, 0.15],
    spots: [['index.distal.pad', 'back', 0.71, 0.35], ['middle.distal.pad', 'back', 0.13, 0.71], ['ring.distal.pad', 'back', 0.28, 0.64], ['pinky.middle.radial', 'under', 0.25]],
    angles: { index: { mcp: 48, pip: 17, dip: 45 }, middle: { mcp: 48, pip: -8, dip: 7 }, ring: { mcp: 23, pip: -5, dip: 24 }, pinky: { mcp: 52, pip: 56, dip: 22, spread: 10 } },
    thumb: [33, 8, 15, 20, -5],
  },
};

const vec = a => new Vector3(...a);

// `half` is half the width, height and depth of the phone as it is held,
// `raised` lists boxes that stand out of its back, and `scale` is the size of
// the figure. Returns the wrist from the centre of the
// phone, the directions of the hand and its joint angles.
export function planPhoneHold(skeleton, side, { half, raised = [], scale, hold }) {
  const model = handModel(skeleton, side), skin = handSkin(skeleton, side), s = model.sign < 0 ? 1 : -1;
  const { angles, thumb, spots } = hold, size = model.bind.middle_01.p.length() * scale;
  const [w, h, d] = half;
  const dir = vec(hold.dir).normalize(), palm = vec(hold.palm);
  palm.addScaledVector(dir, -palm.dot(dir)).normalize();
  const across = dir.clone().cross(palm).multiplyScalar(s);
  const own = [model.palm.along, model.palm.normal, model.palm.along.clone().cross(model.palm.normal)], world = [dir, palm, across];
  const wrist = new Vector3(w, -h, -d).addScaledVector(vec(hold.wrist), size);
  wrist.y -= (hold.narrow ?? 0) * Math.max(0, .38 * size - w);
  // The turn from the hand to the phone, row by row, and a buffer for one point.
  const turn = [0, 1, 2].flatMap(k => [0, 1, 2].map(j => own.reduce((sum, o, i) => sum + world[i].getComponent(k) * o.getComponent(j), 0)));
  const point3 = [0, 0, 0];
  const place = (P, at) => {
    for (let k = 0; k < 3; k++) point3[k] = wrist.getComponent(k) + scale * (turn[3 * k] * P[at] + turn[3 * k + 1] * P[at + 1] + turn[3 * k + 2] * P[at + 2]);
    return point3;
  };
  const toHand = n => own.reduce((sum, o, i) => sum.addScaledVector(o, world[i].dot(n)), new Vector3());
  const solid = [{ half }, ...raised];
  // Another hand holds the far half, so these fingers stop at the middle.
  if (hold.shared) {
    const reach = .06, middle = -.0004 - reach;
    solid.push({ center: [middle, 0, -d - reach], half: [reach, h + 2 * reach, reach] }, { center: [middle, -h - reach, 0], half: [reach, reach, d + reach] });
  }
  // Long nails that lie along the back stay behind it past the far edge and don't
  // go far beyond, out of the way of a hand over the glass.
  else if (skin.nails) {
    const reach = .06;
    solid.push({ center: [-w - reach - .002, 0, reach - d], half: [reach, h + 2 * reach, reach] }, { center: [-w - reach - .02, 0, -d], half: [reach, h + 2 * reach, 2 * reach] });
  }
  const outside = partDistance(solid);
  const distance = (P, at) => {
    const near = outside(place(P, at)), [x, y, z] = near.normal;
    return { gap: (near.gap - gap) / scale, normal: [0, 1, 2].map(j => turn[j] * x + turn[3 + j] * y + turn[6 + j] * z) };
  };
  const goal = ([name, face, x = 0, y = 0]) => {
    const [p, n] = face === 'far' ? [[-w, x * size - h, 0], [-1, 0, 0]]
      : face === 'under' ? [[w - x * size, -h, 0], [0, -1, 0]]
        : [[Math.max(w - x * size, .012 - w), Math.min(y * size - h, h - .012), -d], [0, 0, -1]];
    // A pad that lands on the camera plate rests on top of it.
    if (face === 'back') for (const { center: c, half: r } of raised) {
      if (Math.abs(p[0] - c[0]) < r[0] && Math.abs(p[1] - c[1]) < r[1]) p[2] = Math.min(p[2], -d - r[2]);
    }
    const normal = vec(n), point = vec(p).addScaledVector(normal, gap);
    return { place: name, normal: toHand(normal), slide: 3, point: toHand(point.sub(wrist)).divideScalar(scale) };
  };
  const values = anglesOf(model, { thumb: Object.fromEntries(['abduct', 'flex', 'roll', 'mcp', 'ip'].map((k, i) => [k, thumb[i]])), ...angles });
  const wish = values.slice(), open = values.slice();
  const stiff = model.angles.map(({ control }) => control === 'dip' ? hold.tips ?? 1 : 1);
  // The palm and the fingers in turn, as each moves the skin of the other.
  const seat = new Vector3(1, 0, -.5).normalize(), first = wrist.clone();
  const settle = () => {
    for (let round = 0; round < 4; round++) {
      poseSkin(skin, values);
      const from = wrist.clone();
      for (let k = 0; k < 6; k++) {
        let near = Infinity;
        onObject(skin, (P, at) => outside(place(P, at)), ({ gap }) => { near = Math.min(near, gap); }, true);
        if (Math.abs(near - seated) < 1e-5) break;
        wrist.addScaledVector(seat, clamp(seated - near, -.01, .01));
      }
      const object = { distance, spots: spots.map(goal) };
      if (!round) for (let k = 0; k < 6; k++) {
        relax(skin, values, open.map((value, i) => value + (wish[i] - value) * k / 6), [], { stiff, steps: 6, stride: .08, loose: .6, object: { distance } });
      }
      // Carry the fingers along as the palm settles, or the phone would pass through them.
      const to = wrist.clone(), carry = round ? Math.ceil(from.distanceTo(to) / .002) : 0;
      for (let k = 1; k < carry; k++) {
        wrist.lerpVectors(from, to, k / carry);
        relax(skin, values, wish, [], { stiff, steps: 3, stride: .08, loose: 1.5, object: { distance, spots: spots.map(goal) } });
      }
      wrist.copy(to);
      relax(skin, values, wish, [], { stiff, steps: round ? 16 : 40, stride: .08, loose: 1.5, object });
      // The phone stands on the little finger. A hand that lies too low comes up,
      // the last time only a little, as neither palm nor fingers settle after it.
      let below = Infinity;
      onObject(skin, (P, at) => outside(place(P, at)), ({ gap, normal }, i) => { if (skin.region[i] === 4 && normal[1] < -.99) below = Math.min(below, gap); });
      if (round) wrist.y += clamp(below - seated, 0, below > .01 ? 0 : round < 3 ? .002 : .0006);
    }
  };
  // The fingers come from behind the phone, so none starts inside it. Long nails
  // need more room at times.
  for (const wide of skin.nails ? [.6, .9, 1.2] : [.6]) {
    for (const { digit, control, index, low } of model.angles) {
      if (digit === 'thumb') continue;
      if (control === 'mcp') open[index] = Math.max(low, wish[index] - wide);
      if (control === 'pip' || control === 'dip') open[index] = .5 * wish[index];
    }
    values.set(open);
    wrist.copy(first);
    settle();
    let deep = 0;
    onObject(skin, distance, ({ gap }) => { deep = Math.max(deep, -gap); });
    if (deep < .001) break;
  }
  return { model, values, wrist: wrist.toArray(), dir: dir.toArray(), palm: palm.toArray() };
}
