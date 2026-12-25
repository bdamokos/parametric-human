// The shape of fat, buttocks and loose skin, as a chain of small steps through the
// space round the body, in the units of steps.mjs.
import { Float32BufferAttribute, MathUtils } from 'three';
import { CLOTHED } from '../garment.mjs';
import { drape, keepDrape, rise, wide } from './apron.mjs';
import { addShape, jointPlaces, pointsNow, skinMeshes } from '../shared/body-shape.mjs';
import { landmarksOf, solidOf } from './landmarks.mjs';
import { X, Y, Z, aside, before, behind, bell, chain, dome, holds, trunk } from './steps.mjs';

const { abs, max } = Math, { clamp, lerp, smoothstep } = MathUtils;
/** Fat inside the belly, on the flanks and the upper back. `by` below zero takes it away. */
function middleFat(by, { waist, crotch }) {
  const round = by > 0, belly = by * (round ? .030 : .012), flank = by * (round ? .009 : .0135), back = by * (round ? .008 : .006);
  const low = crotch + .035, middle = round ? .135 : lerp(low, waist, .85);
  return [
    [Z, (u, v, w) => belly * (round ? dome : bell)(v, middle, middle - low, waist + .11 - middle) * dome(u, 0, .19) * before(w)],
    [X, (u, v) => flank * bell(v, waist - (round ? .015 : .03), round ? .15 : .20, round ? .14 : .17) * aside(u, v)],
    [Z, (u, v, w) => -back * bell(v, waist + .12, .17, .10) * (.55 + .45 * bell(u, .07, .07, .12)) * behind(w) * trunk(u, v)],
  ];
}

/** Fat round the hips, on the buttocks and the thighs. */
function lowerFat(by, { crotch, apex }) {
  const hip = .018 * by, seat = .013 * by, thigh = .009 * by, inner = (by > 0 ? .013 : .007) * by;
  return [
    // Widest just below the joint, and thinning out along the outer thigh.
    [X, (u, v, w) => hip * bell(v, -.055, .27, .17) * aside(u, v) * (1 - .35 * smoothstep(w, .03, .11))],
    [Z, (u, v, w) => -seat * bell(v, apex.v - .02, .17, .16) * bell(u, .085, .16, .13) * behind(w)],
    [Z, (u, v, w) => thigh * (bell(v, -.17, .22, .13) * bell(u, .1, .1, .12)) * (before(w) - behind(w))],
    // The gap between full thighs closes at the top only.
    [X, (u, v) => -inner * bell(v, crotch - .05, .16, .06) * bell(u, .045, .045, .05)],
  ];
}

/** The buttocks: how far they stand out, how high they sit, how wide the hips are. */
function seatShape({ fullness, lift, width, fold, cleft }, { apex, crotch, male }) {
  const steps = [], out = fullness * (fullness > 0 ? male ? .0306 : .041 : .023), top = apex.v + .135, crease = crotch - .008;
  // A full seat is fullest low down, and its upper slope starts in the small of the back.
  const low = apex.v - (out > 0 ? .032 : .008);
  if (fullness) steps.push(
    [Z, (u, v, w) => -out * bell(v, low, low - crease + (out > 0 ? .055 : .12), out > 0 ? .25 : .2) * (out > 0 ? cheek(u) : bell(u, .078, .17, .13)) * behind(w)],
    [X, (u, v, w) => .24 * out * bell(v, apex.v - .015, .16, .16) * aside(u, v) * (1 - smoothstep(w, -.05, .09))],
  );
  if (fullness > 0) steps.push([Z, (u, v, w) => -.022 * fullness * bell(v, apex.v + .14, .09, .13) * bell(u, .03, .16, .15) * behind(w)]);
  // A flat seat runs into the thigh without an edge.
  if (fullness < 0) steps.push([Z, (u, v, w) => -.016 * fullness * bell(v, crease + .025, .045, .07) * bell(u, .035, .05, .06) * behind(w)]);
  if (width) steps.push(
    [X, (u, v, w) => .0135 * width * bell(v, width > 0 ? -.03 : -.015, .17, .15) * aside(u, v) * (1 - .3 * smoothstep(w, .03, .11))],
  );
  if (lift) {
    // A lean seat has little to sink, and no edge below.
    const sunk = max(0, -lift) * (1 - .6 * max(0, -fullness)), up = max(0, lift), side = u => bell(u, .076, .19, .15);
    steps.push(
      // A lift fills the slope from the lower back. Sinking empties the upper half over its whole height, and the lower half fills a wide soft curve.
      [Z, (u, v, w) => (sunk * .018 * bell(v, apex.v + .055, .095, .13) - up * .008 * bell(v, apex.v + .10, .13, .16) - sunk * .004 * bell(v, apex.v - .055, .12, .1)) * side(u) * behind(w)],
      [Y, (u, v, w) => (up * .005 - sunk * .020) * smoothstep(-w, .02, .085) * bell(v, apex.v - .06, .16, top - apex.v + .06) * side(u)],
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

/**
 * Skin that hangs: an apron of the lower belly, the front of the neck and the back
 * of the upper arms. With `clothed` it is the outline that cloth is cut on, which
 * spans the crease under the apron and holds the skin of the arm in a wider sleeve.
 */
function looseSkin({ belly_fold: apron, neck, loose_arms: arms }, { front, crotch, throat, arm }, { bend, weight }, clothed) {
  const steps = [];
  if (apron) {
    const over = drape(apron, crotch), skin = u => front - 2.4 * max(0, u - .06) ** 2;
    if (clothed) steps.push([Z, (u, v, w) => over(u, v) * before(w)]);
    else steps.push(
      // The whole lower belly slopes forward from the navel down.
      [Z, (u, v, w) => .030 * apron * bell(v, .035 + rise(u), .10, .21) * wide(u) * before(w)],
      // Only what stands out before the thighs sinks, so it comes to lie over the groin.
      [Y, (u, v, w) => -.047 * apron * smoothstep(w, skin(u) - .008, skin(u) + .034) * bell(v, .03 + rise(u), .16, .21) * wide(u) * (1 - .3 * smoothstep(u, 0, .15))],
      [Z, (u, v, w) => -.007 * apron * bell(v, crotch + .035 + rise(u), .035, .03) * wide(u) * smoothstep(w, .02, .07) * (1 - smoothstep(w, skin(u), skin(u) + .02))],
    );
  }
  if (neck) {
    // A slack line from behind the point of the chin to the hollow above the breastbone.
    const { v: angle, w: skin, middle, base } = throat;
    // A neck that bends forward with age has less room between chin and collar, and a thin one less to hang:
    // less slack, which ends higher.
    const room = (1 - smoothstep(bend, 2, 9)) * (1 - .6 * max(0, -weight)), much = neck * lerp(.45, 1, room), high = v => bell(v, angle - .004, angle - base + lerp(.024, .06, room), .032);
    const front = (w, held) => smoothstep(w, middle + .01, skin) * (1 - smoothstep(held.head, .6, .97));
    steps.push(
      [[0, -.6, .8], (u, v, w, held) => .024 * much * high(v) * bell(u, 0, .066) * front(w, held)],
      // Two faint bands of the flat muscle under the skin.
      [Z, (u, v, w, held) => .003 * much * high(v) * bell(u, .017, .013) * front(w, held)],
    );
  }
  if (arms) {
    // A thin low fold below the arm, which grows slowly from the armpit and ends before the elbow.
    const { from, along, long, out, across, thick } = arm, dot = (a, u, v, w) => a[0] * (u - from[0]) + a[1] * (v - from[1]) + a[2] * (w - from[2]);
    // Even along its lower edge, which must not follow where the points of the mesh happen to lie.
    const thin = c => 1 - smoothstep(abs(c), (clothed ? .3 : .12) * thick, (clothed ? 1.1 : .62) * thick);
    steps.push([out, (u, v, w, held) => held.arm && .020 * arms * bell(dot(along, u, v, w) / long, .50, .48, .36) * smoothstep(dot(out, u, v, w), -.5 * thick, .6 * thick) * thin(dot(across, u, v, w)) * smoothstep(held.arm, .3, 1)]);
  }
  return steps;
}

// Across one buttock: broad, easing out over the side of the hip, a little lower in the valley.
const cheek = u => bell(u, .076, .19, .15) * lerp(1, .74, bell(u, 0, .035));

// How much of the body can move: nearly all of it is fat on a heavy one, little on a thin one.
const fatOf = ({ weight = 0, body_fat_soft: soft = 0, muscle = 0 }) => clamp(1 + (weight > 0 ? .45 : .4) * weight + .35 * soft - .15 * muscle, .4, 1.8);

/**
 * Add the target `name` with everything that `fat`, `seat` and `age` ask for; `bend` is how far age turns the neck forward, in degrees.
 * A `dressed` figure also gets the outline for its clothes. What `distribution` puts on in one place it takes off in another.
 */
export function* shapeBodyFat({ root, bones, meshes }, meta, identity, name, { fat, seat, age, dressed }, own) {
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
  steps.push(...seatShape({ ...seat, fullness: clamp(seat.fullness - .3 * loose, -1, 1), lift: clamp(seat.lift - .9 * loose, -1.3, 1), fold: clamp(seat.fold + .3 * loose, -1, 1) }, marks));
  yield;
  const neck = { bend: age.bend, weight: identity.weight ?? 0 };
  const slack = { ...fat, loose_arms: clamp(fat.loose_arms + age.arms, 0, 1) }, move = chain([...steps, ...looseSkin(slack, marks, neck)], marks);
  const shaped = yield* addShape(meshes, meta, identity, name, mesh => {
    const held = holds(mesh);
    return (i, x, y, z, out) => move(x, y, z, out, held(i));
  }, own);
  if (dressed && (slack.belly_fold || slack.loose_arms)) {
    if (slack.belly_fold) keepDrape(root, slack.belly_fold, marks);
    const drawn = chain([...steps, ...looseSkin(slack, marks, neck, true)], marks), skin = [0, 0, 0], cloth = [0, 0, 0];
    for (const mesh of skinMeshes(meshes).all) {
      const from = pointsNow(mesh, identity), way = new Float32Array(from.length), held = holds(mesh);
      for (let i = 0; i < from.length; i += 3) {
        if (i % 12000 === 11997) yield;
        const by = held(i / 3);
        move(from[i], from[i + 1], from[i + 2], skin, by);
        drawn(from[i], from[i + 1], from[i + 2], cloth, by);
        for (let k = 0; k < 3; k++) way[i + k] = cloth[k] - skin[k];
      }
      mesh.geometry.setAttribute(CLOTHED, new Float32BufferAttribute(way, 3));
      yield;
    }
  }
  return shaped;
}
