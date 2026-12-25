// The shape of fat, buttocks and loose skin, as a chain of small steps through the
// space round the body. Each step moves points along one axis only and never past
// each other, so no combination can push skin through skin, and points in one
// place always go the same way. A way is an axis or a direction. Places are given on a body of a fixed size, with
// the hip joints as the middle: `u` out to the side, `v` up, `w` forward.
import { MathUtils } from 'three';
import { addShape, jointPlaces, pointsNow, skinMeshes } from '../shared/body-shape.mjs';
import { landmarksOf, solidOf } from './landmarks.mjs';

const { abs, max, min } = Math, { clamp, lerp, smoothstep } = MathUtils;
const X = 0, Y = 1, Z = 2;

// One hump that ends smoothly, with its own reach down and up.
const bell = (t, middle, down, up = down) => {
  const r = (t - middle) / (t < middle ? down : up);
  return r > -1 && r < 1 ? (1 - r * r) ** 2 : 0;
};
// The same with a rounder top. Below `edge` one and a half it ends more steeply on its lower side.
const dome = (t, middle, down, up = down, edge = 1.5) => {
  const r = (t - middle) / (t < middle ? down : up);
  return r > -1 && r < 1 ? (1 - r * r) ** (r < 0 ? edge : 1.5) : 0;
};
// The skin of the back and the front of the trunk, with the sides in between.
const behind = w => 1 - smoothstep(w, -.075, .05), before = w => smoothstep(w, -.03, .08);
// Out to the side, none in the middle, and none on the arms.
const aside = (u, v) => {
  const near = lerp(.245, .18, smoothstep(v, .2, .34)), s = min(u / .17, 1);
  return s * (2 - s) * (1 - smoothstep(u, near, near + .07));
};
const trunk = (u, v) => 1 - smoothstep(u, lerp(.22, .16, smoothstep(v, .2, .34)), lerp(.29, .23, smoothstep(v, .2, .34)));

/** Fat inside the belly, on the flanks and the upper back. `by` below zero takes it away. */
function middleFat(by, { waist, crotch }) {
  const round = by > 0, belly = by * (round ? .030 : .016), flank = by * (round ? .009 : .020), back = by * (round ? .008 : .006);
  const low = crotch + .035, middle = round ? .135 : lerp(low, waist, .85);
  return [
    [Z, (u, v, w) => belly * (round ? dome : bell)(v, middle, middle - low, waist + .11 - middle) * dome(u, 0, .19) * before(w)],
    [X, (u, v) => flank * bell(v, waist - .015, .15, .14) * aside(u, v)],
    [Z, (u, v, w) => -back * bell(v, waist + .12, .17, .10) * (.55 + .45 * bell(u, .07, .07, .12)) * behind(w) * trunk(u, v)],
  ];
}

/** Fat round the hips, on the buttocks and the thighs. */
function lowerFat(by, { crotch, apex }) {
  const hip = .018 * by, seat = .013 * by, thigh = .009 * by, inner = .007 * by;
  return [
    // Widest just below the joint, and thinning out along the outer thigh.
    [X, (u, v, w) => hip * bell(v, -.055, .27, .17) * aside(u, v) * (1 - .35 * smoothstep(w, .03, .11))],
    [Z, (u, v, w) => -seat * bell(v, apex.v - .02, .17, .16) * bell(u, .085, .16, .13) * behind(w)],
    [Z, (u, v, w) => thigh * (bell(v, -.17, .22, .13) * bell(u, .1, .1, .12)) * (before(w) - behind(w))],
    // The gap between the thighs closes in part only.
    [X, (u, v) => -inner * bell(v, crotch - .06, .16, .05) * bell(u, .045, .045, .05)],
  ];
}

/** The buttocks: how far they stand out, how high they sit, how wide the hips are. */
function seatShape({ fullness, lift, width, fold, cleft }, { apex, crotch, male }) {
  const steps = [], out = fullness * (fullness > 0 ? male ? .036 : .041 : .023), top = apex.v + .135, crease = crotch - .008;
  const deep = apex.w - out;
  if (fullness) steps.push(
    [Z, (u, v, w) => -out * bell(v, apex.v - .008, apex.v - .008 - crease + .055, .2) * (out > 0 ? cheek(u) : bell(u, .078, .17, .13)) * behind(w)],
    [X, (u, v, w) => .24 * out * bell(v, apex.v - .015, .16, .16) * aside(u, v) * (1 - smoothstep(w, -.05, .09))],
  );
  if (width) steps.push(
    [X, (u, v, w) => .0135 * width * bell(v, width > 0 ? -.03 : -.015, .17, .15) * aside(u, v) * (1 - .3 * smoothstep(w, .03, .11))],
  );
  if (lift) {
    const sunk = max(0, -lift), up = max(0, lift), side = u => bell(u, .076, .19, .15);
    steps.push(
      // Sinking empties the upper half over its whole height, and the lower half fills a wide soft curve.
      [Z, (u, v, w) => ((sunk * .021 - up * .009) * bell(v, apex.v + .055, .095, .13) + (up * .006 - sunk * .008) * bell(v, apex.v - .055, .12, .1)) * side(u) * behind(w)],
      [Y, (u, v, w) => (up * .013 - sunk * .024) * smoothstep(-w, .02, .085) * bell(v, apex.v - .06, .16, top - apex.v + .06) * side(u)],
    );
  }
  if (fold) {
    const low = crease - .020 * max(0, -lift), line = u => low + 1.4 * (u - .05) ** 2, along = u => smoothstep(u, .008, .03) * (1 - smoothstep(u, .07, .145));
    if (fold > 0) steps.push(
      // The skin gathers towards the line first, so that the mesh has points on it.
      [Y, (u, v, w) => { const d = v - line(u); return -.5 * fold * d * bell(d, 0, .04) * along(u) * behind(w); }],
      [Z, (u, v, w) => fold * (.0105 * bell(v, line(u), .018, .015) - .003 * bell(v, line(u) + .03, .025, .035)) * along(u) * behind(w)],
    ); else steps.push([Z, (u, v, w) => .010 * fold * bell(v, line(u) - .004, .055, .045) * along(u) * behind(w)]);
  }
  if (cleft) {
    const high = v => smoothstep(v, crotch - .01, crotch + .04) * (1 - smoothstep(v, apex.v + .03, apex.v + .11));
    steps.push(
      [X, (u, v, w) => (cleft > 0 ? -.005 : -.007) * cleft * bell(u, .03, .03, .07) * high(v) * behind(w)],
      [Z, (u, v, w) => cleft * (cleft > 0 ? .007 : .003) * bell(u, 0, .026) * high(v) * behind(w)],
    );
  }
  return steps;
}

/** Skin that hangs: an apron of the lower belly, the front of the neck and the back of the upper arms. */
function looseSkin({ belly_fold: apron, neck, loose_arms: arms }, { front, crotch, throat, arm }) {
  const steps = [];
  if (apron) {
    // The groin rises from the middle to the hip bones, and the apron with it.
    const rise = u => .42 * max(0, u - .03), wide = u => 1 - smoothstep(u, .09, .235), skin = u => front - 2.4 * max(0, u - .06) ** 2;
    steps.push(
      [Z, (u, v, w) => .031 * apron * bell(v, .055 + rise(u), .115, .19) * wide(u) * before(w)],
      // Only what stands out before the thighs sinks, so it comes to lie over the groin.
      [Y, (u, v, w) => -.060 * apron * smoothstep(w, skin(u) - .008, skin(u) + .024) * bell(v, .04 + rise(u), .17, .19) * wide(u)],
      [Z, (u, v, w) => -.009 * apron * bell(v, crotch + .035 + rise(u), .035, .03) * wide(u) * smoothstep(w, .02, .07) * (1 - smoothstep(w, skin(u), skin(u) + .02))],
    );
  }
  if (neck) {
    const { v: angle, w: skin, middle, base } = throat, low = angle - base + .075, high = v => bell(v, angle - .018, low, .05);
    const free = held => 1 - smoothstep(held.head, .6, .97);
    steps.push(
      [[0, -.25, .97], (u, v, w, held) => .023 * neck * high(v) * bell(u, 0, .062) * smoothstep(w, middle + .015, skin) * free(held)],
      [X, (u, v, w, held) => .009 * neck * high(v) * smoothstep(u, 0, .045) * (1 - smoothstep(u, .075, .13)) * smoothstep(w, middle - .02, middle + .03) * free(held)],
    );
  }
  if (arms) {
    const { from, along, long, out, across, thick } = arm, dot = (a, u, v, w) => a[0] * (u - from[0]) + a[1] * (v - from[1]) + a[2] * (w - from[2]);
    steps.push([out, (u, v, w, held) => held.arm && .053 * arms * bell(dot(along, u, v, w) / long, .55, .47, .47) * smoothstep(dot(out, u, v, w), -.2 * thick, thick) * bell(dot(across, u, v, w), 0, 1.5 * thick) * smoothstep(held.arm, .5, .95)]);
  }
  return steps;
}

// Across one buttock: broad, easing out over the side of the hip, a little lower in the valley.
const cheek = u => bell(u, .076, .19, .15) * lerp(1, .74, bell(u, 0, .035));

// How much of the body can move: nearly all of it is fat on a heavy one, little on a thin one.
const fatOf = ({ weight = 0, body_fat_soft: soft = 0, muscle = 0 }) => clamp(1 + (weight > 0 ? .45 : .4) * weight + .35 * soft - .15 * muscle, .4, 1.8);

// How much of a point goes with the arms and with the head, for the few steps that must not touch what lies beside them.
const NOTHING = { arm: 0, head: 0 };
function holds({ geometry: { attributes: { skinIndex, skinWeight } }, skeleton }) {
  const arm = skeleton.bones.map(bone => /^(upperarm|lowerarm)_/.test(bone.name)), head = skeleton.bones.map(bone => /^(head|jaw|eye)/.test(bone.name)), held = { ...NOTHING };
  return i => {
    held.arm = held.head = 0;
    for (let k = 0; k < 4; k++) {
      const joint = skinIndex.getComponent(i, k), by = skinWeight.getComponent(i, k);
      if (arm[joint]) held.arm += by;
      if (head[joint]) held.head += by;
    }
    return held;
  };
}

/** The steps one after the other, for a point in metres of the body in its bind pose. */
function chain(steps, { hip, size }) {
  const p = [0, 0, 0];
  return (x, y, z, out, held = NOTHING) => {
    p[0] = abs(x) / size;
    p[1] = (y - hip[1]) / size;
    p[2] = (z - hip[2]) / size;
    const [u, v, w] = p;
    for (const [way, by] of steps) {
      const far = by(p[0], p[1], p[2], held);
      if (!far) continue;
      if (way.length) for (let k = 0; k < 3; k++) p[k] += far * way[k];
      else p[way] += far;
    }
    out[0] = (x < 0 ? -size : size) * (p[0] - u);
    out[1] = size * (p[1] - v);
    out[2] = size * (p[2] - w);
  };
}

/**
 * Add the target `name` with everything that `fat`, `seat` and `age` ask for.
 * What `distribution` puts on in one place it takes off in another.
 */
export function* shapeBodyFat({ root, bones, meshes }, meta, identity, name, { fat, seat, age }, own) {
  root.updateMatrixWorld(true);
  const place = jointPlaces(bones, meta, identity), { finest } = skinMeshes(meshes), points = pointsNow(finest, identity);
  yield;
  const marks = landmarksOf(finest, points, place, meta.family);
  yield;
  const steps = [], { distribution } = fat;
  if (distribution) {
    const by = distribution * fatOf(identity), solid = solidOf(finest, points), start = solid(), upper = middleFat(by, marks), out = [0, 0, 0];
    // How much the legs and hips take for the volume to stay as it is.
    const change = k => {
      const move = chain([...upper, ...lowerFat(-k * by, marks)], marks);
      return solid((x, y, z) => { move(x, y, z, out); return out; }) - start;
    };
    let share = 1, a = [0, change(0)], b = [1, change(1)];
    for (let round = 0; round < 3; round++) {
      yield;
      share = clamp(a[0] - a[1] * (b[0] - a[0]) / (b[1] - a[1]), 0, 2.2);
      [a, b] = [b, [share, change(share)]];
      if (abs(b[1]) < 2e-4 * start) break;
    }
    steps.push(...upper, ...lowerFat(-share * by, marks));
  }
  const loose = clamp(age.seat, 0, 1);
  steps.push(...seatShape({ ...seat, fullness: clamp(seat.fullness - .3 * loose, -1, 1), lift: clamp(seat.lift - .9 * loose, -1.3, 1), fold: clamp(seat.fold + .3 * loose, -1, 1) }, marks), ...looseSkin({ ...fat, loose_arms: clamp(fat.loose_arms + age.arms, 0, 1) }, marks));
  yield;
  const move = chain(steps, marks);
  return yield* addShape(meshes, meta, identity, name, mesh => { const held = holds(mesh); return (i, x, y, z, out) => move(x, y, z, out, held(i)); }, own);
}
