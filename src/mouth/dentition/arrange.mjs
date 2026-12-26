// Where the teeth stand. Every crown moves as one rigid piece about its neck.
// Neighbours keep the contact they have in an even row: each tooth slides along
// the arch until it touches the one before it, whatever way the two are turned.
import { CatmullRomCurve3, Matrix4, Quaternion, Vector3 } from 'three';
import { createRandom, mixSeed } from '../../population/math.mjs';

const MM = .001, DEGREE = Math.PI / 180;
// Offsets of a fully crowded row, from the central incisor: out in mm, turn in
// degrees, and how far the tooth stays short of the row in mm. Two variants, one
// for each side of a mouth. Lower incisors have the least room, and a canine
// that comes late stands outside the row.
const CROWDED = {
  '-1': [
    [[.7, 16, 0], [-1.9, -26, -.3], [1.2, 14, .2], [-.5, -9, 0], [-.7, 14, -.2], [0, 0, 0], [0, 0, 0]],
    [[-.6, 20, .3], [.9, 24, 0], [-.3, -20, 0], [.5, 14, 0], [-.8, -12, 0], [0, 0, 0], [0, 0, 0]],
  ],
  1: [
    [[.2, -12, 0], [-1.3, 20, -.3], [1.8, -10, 1.5], [-.6, 12, 0], [-.2, -6, 0], [0, 0, 0], [0, 0, 0]],
    [[.5, 14, 0], [-.4, -24, -.2], [1.1, 16, .4], [-.3, -10, 0], [0, 6, 0], [0, 0, 0], [0, 0, 0]],
  ],
};
// How much of a change of the bite reaches each tooth, from the central incisor.
const FRONT = [1, .97, .75, .3, .08, 0, 0];
const LEVELS = [.12, .24, .36, .5, .65, .85];

/** The axes of the row: up and forward in bind space. */
export function axesOf(tilt) {
  return { up: new Vector3(0, Math.cos(tilt), Math.sin(tilt)), forward: new Vector3(0, -Math.sin(tilt), Math.cos(tilt)) };
}

// The line through the middles of the crowns of one jaw, by distance from the
// midline in metres, positive on the figure's left.
export function archOf(crowns, { up }) {
  const row = [...crowns.filter(c => c.side === 'r').reverse(), ...crowns.filter(c => c.side === 'l')];
  const flat = p => p.clone().addScaledVector(up, -p.dot(up)), middles = row.map(c => flat(c.centre));
  const curve = new CatmullRomCurve3(middles, false, 'centripetal'), points = curve.getPoints(row.length * 24), at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + points[i].distanceTo(points[i - 1]));
  const middle = at[points.length >> 1];
  for (let i = 0; i < at.length; i++) at[i] -= middle;
  const point = s => {
    // Beyond its last tooth the arch runs on straight.
    let i = at.findIndex(value => value >= s);
    i = i < 0 ? at.length - 1 : Math.max(1, i);
    return points[i - 1].clone().lerp(points[i], (s - at[i - 1]) / (at[i] - at[i - 1]));
  };
  const nearest = p => {
    const q = flat(p);
    let best = 0, far = Infinity;
    points.forEach((r, i) => { const d = r.distanceToSquared(q); if (d < far) [best, far] = [i, d]; });
    // The place on the line itself, between two of its points.
    let s = at[best];
    for (const i of [best, best + 1]) if (i > 0 && i < points.length) {
      const step = points[i].clone().sub(points[i - 1]), t = Math.min(1, Math.max(0, q.clone().sub(points[i - 1]).dot(step) / step.lengthSq())), d = points[i - 1].clone().addScaledVector(step, t).distanceToSquared(q);
      if (d < far) [s, far] = [at[i - 1] + t * (at[i] - at[i - 1]), d];
    }
    return [s, Math.sqrt(far)];
  };
  return { point, nearest, direction: s => point(s + 2 * MM).sub(point(s - 2 * MM)).normalize() };
}

// The outline of a crown at some heights of the row, as flat polygons.
function slices(crown, matrix, { up, forward }, heights, from = .025) {
  const rings = crown.grid.filter(ring => ring.share > from).map(ring => ring.points.slice(1).map(p => {
    const q = p.clone().applyMatrix4(matrix);
    return [q.x / MM, q.dot(forward) / MM, q.dot(up) / MM];
  }));
  return heights.map(height => {
    const outline = [];
    for (let j = 0; j < rings[0].length; j++) for (let k = 1; k < rings.length; k++) {
      const a = rings[k - 1][j], b = rings[k][j];
      if ((a[2] - height) * (b[2] - height) > 0 || a[2] === b[2]) continue;
      const t = (height - a[2]) / (b[2] - a[2]);
      outline.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      break;
    }
    return outline.length > 4 ? outline : null;
  });
}

// The space between two convex outlines in mm, negative where they overlap.
function between(a, b) {
  let widest = -Infinity;
  for (const outline of [a, b]) for (let i = 0; i < outline.length; i++) {
    const p = outline[i], q = outline[(i + 1) % outline.length], length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length < 1e-6) continue;
    const x = (q[1] - p[1]) / length, y = (p[0] - q[0]) / length;
    let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const r of a) { const v = r[0] * x + r[1] * y; a0 = Math.min(a0, v); a1 = Math.max(a1, v); }
    for (const r of b) { const v = r[0] * x + r[1] * y; b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
    widest = Math.max(widest, b0 - a1, a0 - b1);
  }
  return widest;
}

function space(a, b) {
  let least = Infinity;
  a.forEach((outline, i) => { if (outline && b[i]) least = Math.min(least, between(outline, b[i])); });
  return least;
}

/**
 * One matrix per crown that takes it from the even row to its place. `crowns` as
 * `readCrowns` gives them, `options` as `readDentition` does.
 */
export function arrange(crowns, options, tilt) {
  const axes = axesOf(tilt), { up, forward } = axes, matrices = new Map();
  const flip = createRandom(mixSeed(options.seed, 11))() < .5;
  for (const jaw of [1, -1]) {
    const row = crowns.filter(crown => crown.jaw === jaw), arch = archOf(row, axes), next = createRandom(mixSeed(options.seed, 20 + jaw));
    const edge = row.reduce((sum, c) => sum + c.centre.dot(up) - jaw * c.height / 2, 0) / row.length / MM;
    const heights = LEVELS.map(share => edge + jaw * share * 9);
    const placed = row.map(crown => {
      const k = crown.number % 10 - 1, { out = 0, erupt = 0, along = 0, tip = 0, lean = 0 } = options.shift[crown.number] ?? {};
      const [x, turn, short] = CROWDED[jaw][(crown.side === 'l') === flip ? 0 : 1][k], much = options.crowding * (jaw > 0 ? .85 : 1), vary = () => much * (.75 + .5 * next());
      const crowd = { out: x * vary(), turn: turn * vary(), short: short * vary() };
      const pivot = crown.centre.clone().addScaledVector(crown.up, crown.height / 2), move = new Vector3(), spin = new Quaternion();
      // The bite: both jaws share a change, and an underbite moves the whole lower row.
      const jet = options.overjet, [mine, whole] = jaw > 0 ? [jet > 0 ? .65 * jet : .45 * jet, 0] : jet > 0 ? [-.35 * jet, 0] : [0, -.55 * jet];
      move.addScaledVector(forward, (mine * FRONT[k] + whole) * MM);
      move.addScaledVector(up, FRONT[k] * MM * -jaw * .5 * options.overbite);
      move.addScaledVector(crown.out, (out + crowd.out) * MM).addScaledVector(crown.up, (crowd.short - erupt) * MM);
      const hand = Math.sign(new Vector3().crossVectors(crown.out, crown.along).dot(crown.up));
      const about = (axis, angle) => spin.premultiply(new Quaternion().setFromAxisAngle(axis, angle * DEGREE));
      // Positive turns bring the side towards the midline to the lip, tip the
      // edge away from the midline and lean it to the lip.
      about(crown.up, hand * ((options.rotate[crown.number] ?? 0) + crowd.turn));
      about(crown.out, hand * tip);
      about(crown.along, hand * (lean + mine * 1.6 * FRONT[k]));
      const own = new Matrix4().makeTranslation(pivot.clone().add(move)).multiply(new Matrix4().makeRotationFromQuaternion(spin)).multiply(new Matrix4().makeTranslation(pivot.clone().negate()));
      const sign = crown.side === 'l' ? 1 : -1, [from] = arch.nearest(crown.centre), start = arch.point(from), heading = arch.direction(from), across = new Vector3().crossVectors(up, heading);
      const slid = distance => {
        if (!distance) return own.clone();
        const to = from + sign * distance * MM, ahead = arch.direction(to), angle = Math.atan2(ahead.dot(across), ahead.dot(heading));
        return new Matrix4().makeTranslation(arch.point(to)).multiply(new Matrix4().makeRotationAxis(up, angle)).multiply(new Matrix4().makeTranslation(start.clone().negate())).multiply(own);
      };
      return { crown, k, along, slid, outline: distance => slices(crown, slid(distance), axes, heights), even: slices(crown, new Matrix4(), axes, heights) };
    });
    // Slide a tooth in from far out until it stands to the one before it as in the
    // even row, or covers as much of it as teeth do.
    const settle = (touching, target, low, high) => {
      let distance = high;
      while (distance > low && touching(distance) > target) distance -= .25;
      let [near, far] = [distance, distance + .25];
      for (let i = 0; i < 6; i++) {
        const middle = (near + far) / 2;
        if (touching(middle) > target) far = middle; else near = middle;
      }
      return Math.max(low, (near + far) / 2);
    };
    const sides = ['l', 'r'].map(side => placed.filter(p => p.crown.side === side)), [left, right] = sides;
    const plain = !options.crowding && row.every(c => !options.rotate[c.number] && !options.shift[c.number]) && !options.overjet && !options.overbite;
    const first = plain ? 0 : settle(d => space(left[0].outline(d), right[0].outline(d)), space(left[0].even, right[0].even), -2, 4);
    const gap = jaw > 0 ? options.gap / 2 : 0;
    for (const side of sides) {
      let before = null, reach = 0;
      for (const tooth of side) {
        let distance;
        if (!before) distance = first + gap;
        else if (plain) distance = reach;
        else {
          const outline = before.outline(reach);
          distance = settle(d => space(outline, tooth.outline(d)), space(before.even, tooth.even), Math.max(reach - 2.1, -3.6), reach + 4);
        }
        distance += tooth.along;
        matrices.set(tooth.crown, tooth.slid(distance));
        [before, reach] = [tooth, distance];
      }
    }
  }
  giveWay(crowns, matrices, axes);
  return matrices;
}

// A lower front tooth that would stand in an upper one stays lower, as teeth that
// meet stop each other from growing on. The edges count here, as they meet first.
function giveWay(crowns, matrices, axes) {
  const front = jaw => crowns.filter(crown => crown.jaw === jaw && crown.number % 10 < 5), { up } = axes;
  for (const crown of front(-1)) {
    const lower = matrices.get(crown), top = p => p.clone().applyMatrix4(lower).dot(up) / MM, high = Math.max(...crown.grid.flatMap(ring => ring.points.map(top)));
    const near = front(1).filter(other => other.centre.clone().applyMatrix4(matrices.get(other)).distanceTo(crown.centre.clone().applyMatrix4(lower)) < 16 * MM);
    const heights = Array.from({ length: 17 }, (_, i) => high - .05 - .25 * i), above = near.map(other => slices(other, matrices.get(other), axes, heights, 0));
    let down = 0;
    for (; down < 2.4; down += .2) {
      const own = slices(crown, new Matrix4().makeTranslation(up.clone().multiplyScalar(-down * MM)).multiply(lower), axes, heights, 0);
      // The finer crowns that are drawn are a little fuller than these.
      if (above.every(other => space(own, other) > .1)) break;
    }
    if (down) lower.premultiply(new Matrix4().makeTranslation(up.clone().multiplyScalar(-down * MM)));
  }
}
