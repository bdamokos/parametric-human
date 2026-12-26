// The fingertip round a damaged nail. Of somebody who bites, the pulp swells over
// the short plate, and the skin beside it is red, dry and torn. Where a broken
// plate is gone its sore bed lies bare.
import { Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { createRandom, mixSeed } from '../population/math.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { noise } from '../skin/noise.mjs';
import { flush, put } from '../skin/marks.mjs';
import { moveSkin } from './knuckles.mjs';
import { formOn, smooth } from './nail-forms.mjs';
import { NAILS, readNails } from './nail-look.mjs';
import { nailSeats, outline } from './nails.mjs';

const { abs, cos, exp, floor, hypot, max, min, PI, sin } = Math;
const p = new Vector3(), n = new Vector3();

// Raise the skin past the edge of each short plate, and beside a bitten one.
export function* swellTips(mesh, nails) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, points = fittedPositions(mesh), ways = new Map(), sore = nails.filter(({ look }) => look.bitten || look.broken);
  const of = new Map(sore.map(nail => [nail.bed.joint.hinge.index, { ...nail, outside: outline(nail.bed) }]));
  if (!sore.length) return;
  for (let i = 0; i < points.length / 3; i++) {
    let nail;
    for (let k = 0; k < 4 && !nail; k++) if (skinWeight.getComponent(i, k) > .5) nail = of.get(skinIndex.getComponent(i, k));
    if (!nail) continue;
    const { bed, unit, toHand, back, form, outside, look } = nail;
    p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
    const x = p.dot(bed.x), y = p.dot(bed.y), z = p.dot(bed.z), w = form.wide(y), u = (x - bed.centre) / w, c = max(-1, min(1, u)), [, level] = form.point(c, max(form.root(c), y));
    if (z < level - 3.5) continue;
    const past = y - form.rim(c), out = outside(x, y), high = 1 - smooth(1.2, 3.4, level - z);
    // The bed that lay under the plate fills up, and before the edge the fingertip swells higher than the plate.
    const ahead = smooth(-1.3, -.1, past) * (1 - smooth(bed.tip - 2.2, bed.tip + 1.4, y)) * (1 - smooth(.7, 1.45, abs(u)));
    const front = ahead * (max(0, min(1.3, level - .07 - z)) + 1.35 * smooth(0, 1.6, past));
    const flank = smooth(bed.base, bed.base + 3, y) * (1 - smooth(1.6, 3.6, out)) * (1 - smooth(-1.4, 2.4, past)), beside = .06 * smooth(-.5, .6, out) * flank;
    const bared = look.broken * ahead * (1 - smooth(-.8, .4, y - form.natural(c))) * max(0, min(1.3, level - .3 - z)), rise = high * max(look.bitten * max(front, beside), bared);
    if (rise < .005) continue;
    // The folds beside the plate lean over it.
    n.copy(bed.z).multiplyScalar(rise).addScaledVector(bed.x, -Math.sign(u) * .25 * look.bitten * high * smooth(-.4, .3, out) * flank);
    const far = n.length() * unit;
    ways.set(i, n.clone().transformDirection(back).multiplyScalar(far));
  }
  yield;
  yield* moveSkin(mesh, ways, points, false);
}

// The nails of each figure as they were seated, and the figures whose folds are closed.
const seated = new WeakMap(), closed = new WeakSet();
export const keepSeats = (figure, nails) => seated.set(figure, nails);

/**
 * Lets the folds beside the plates lie down on them, for a figure whose nails are
 * looked at closely. Beside an ordinary nail the fold stands a millimetre high.
 */
export function closeFolds(figure) {
  const nails = seated.get(figure);
  if (!nails || closed.has(figure) || Object.isFrozen(figure.reshape)) return;
  closed.add(figure);
  const of = new Map(nails.map(nail => [nail.bed.joint.hinge.index, { ...nail, outside: outline(nail.bed) }]));
  // Before anything else, while the fingers lie as the nails were measured.
  figure.reshape.unshift(function* (mesh) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes, points = fittedPositions(mesh), ways = new Map();
    for (let i = 0; i < points.length / 3; i++) {
      let nail;
      for (let k = 0; k < 4 && !nail; k++) if (skinWeight.getComponent(i, k) > .5) nail = of.get(skinIndex.getComponent(i, k));
      if (!nail) continue;
      const { bed, unit, toHand, back, form, outside } = nail;
      p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
      const x = p.dot(bed.x), y = p.dot(bed.y), out = outside(x, y);
      if (out < -.8 || out > 5) continue;
      const u = (x - bed.centre) / form.wide(y), c = max(-1, min(1, u)), over = p.dot(bed.z) - form.point(c, max(form.root(c), y))[1];
      // Beside the plate the fold becomes a low dome that falls away into the side of
      // the finger. Behind the root it only gets a little lower.
      const side = smooth(.7, 1, abs(u)), along = smooth(bed.base - 2.5, bed.base + 1.5, y) * (1 - smooth(bed.tip - 2, bed.tip + 1, y));
      const dome = .34 - .13 * max(0, out - .3) ** 2, high = max(0, over - (dome + (1 - side) * (.22 - dome)));
      if (over > 3) continue;
      const down = high * (.35 + .5 * side) * max(.4 * (1 - side), along) * (1 - smooth(2.4, 4.2, out));
      if (down < .005) continue;
      ways.set(i, n.copy(bed.z).negate().transformDirection(back).multiplyScalar(down * unit).clone());
    }
    yield;
    yield* moveSkin(mesh, ways, points, false);
  });
}

/**
 * Paint for the skin round bitten and broken nails, as a function of the skin mesh
 * and its pigments, or nothing when every nail is whole.
 */
export function soreNails(options, person) {
  const { seed, each } = readNails(options, person), looks = NAILS.map(name => each[name]);
  if (!looks.some(look => look.bitten || look.broken)) return;
  return (mesh, skin) => finish(nailSeats(mesh)).flatMap((seat, k) => {
    const { bitten, broken } = looks[k];
    if (!bitten && !broken) return [];
    const { bed, unit, toHand, back } = seat, own = mixSeed(seed, k), form = formOn(seat, looks[k], own), random = createRandom(mixSeed(own, 47)), outside = outline(bed);
    // Hangnails: thin strips torn off along the folds beside the plate.
    const tears = Array.from({ length: floor(.4 + 2 * random() * bitten) }, () => {
      const way = random() < .5 ? -1 : 1, y = bed.base + .8 + .5 * (form.rim(way) - bed.base) * random();
      const turn = .3 * (random() - .5);
      return { x: bed.centre + way * (form.wide(y) + .55 + .4 * random()), y, way, c: cos(turn), s: sin(turn), wide: .1 + .07 * random(), long: 1 + .7 * random(), deep: .5 + .5 * random() };
    });
    const point = bed.joint.p.clone().addScaledVector(bed.x, bed.centre).addScaledVector(bed.y, .5 * (bed.base + bed.edge)).addScaledVector(bed.z, bed.height(0, .5)).multiplyScalar(unit).applyMatrix4(back), grain = floor(1e6 * random());
    return [{ point, n: bed.z.clone().transformDirection(back), spots: [[...point.toArray(), .017]], paint(at, normal, out) {
      p.fromArray(at).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
      const up = n.fromArray(normal).transformDirection(toHand).dot(bed.z);
      if (up < -.35) return;
      const x = p.dot(bed.x), y = p.dot(bed.y), c = max(-1, min(1, (x - bed.centre) / form.wide(y))), far = outside(x, y), past = y - form.rim(c), facing = smooth(-.35, .15, up);
      const patch = noise(x / 2.1 + .3, y / 2.1 + .7, grain), fine = noise(x / .55, y / .55, grain + 3);
      if (broken) {
        // The bed of a torn nail is raw and moist, reddest along the tear.
        const raw = facing * broken * smooth(-.25, .1, past) * smooth(.15, -.35, far) * (1 - smooth(-.7, .3, y - form.natural(c)));
        put(out, raw, { ...flush(.6 + .2 * patch, skin), gloss: .3, plain: .95 });
        put(out, raw * smooth(1.1, .1, past + .4 * fine), { blood: .4, vein: .08 });
      }
      if (!bitten) return;
      // Raw where the plate used to be, and inflamed round the folds.
      const bare = smooth(-.3, .5, past) * smooth(1, 0, far) * (1 - .6 * smooth(bed.edge - 1, bed.tip + .5, y)), round = exp(-((max(0, far - .3) / 2) ** 2)) * smooth(bed.base - 4, bed.base + 1, y) * (1 - smooth(bed.tip - 2, bed.tip + 2.5, y));
      put(out, facing * bitten * max(.42 * bare, round * (.26 + .16 * patch)), { ...flush(.5, skin), gloss: .06 });
      put(out, facing * bitten * bare, { blood: .05, gloss: .1, plain: .85 });
      for (const tear of tears) {
        const a = x - tear.x, b = y - tear.y, t = (a * tear.s + b * tear.c) / tear.long, across = tear.way * (a * tear.c - b * tear.s) - .12 * t * t;
        if (abs(t) > 1.2 || abs(across) > 1) continue;
        // A narrow sore that runs out to a point, and beside it the pale strip that
        // came off: it hangs on at the root and stands free towards the tip.
        const wide = tear.wide * (1 - .75 * t) * smooth(-1.05, -.8, t), end = smooth(1.05, .7, t), strip = tear.wide * (.75 - .45 * t);
        put(out, facing * bitten * tear.deep * end * smooth(wide + .1, wide - .06, abs(across)), { ...flush(.42, skin), gloss: .08, plain: .4, height: -.025 });
        put(out, facing * bitten * tear.deep * smooth(-1.1, -.9, t) * smooth(.75, .45, t) * smooth(strip + .08, strip - .04, abs(across - tear.wide - .16)), { blood: -.08, melanin: -.05 * skin.melanin, gloss: -.12, height: .05 + .04 * t });
      }
    } }];
  });
}
