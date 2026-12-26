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
    // The bed that lay under the plate fills up to its edge and goes over into the round of the fingertip.
    const ahead = smooth(-1.3, -.1, past) * (1 - smooth(bed.tip - 3.6, bed.tip + .4, y)) * (1 - smooth(.7, 1.45, abs(u)));
    const front = ahead * (max(0, min(1.3, level - .07 - z)) + .3 * smooth(.2, 2.2, past));
    const flank = smooth(bed.base, bed.base + 3, y) * (1 - smooth(1.6, 3.6, out)) * (1 - smooth(-1.4, 2.4, past)), beside = .38 * smooth(-.5, .6, out) * flank;
    const bared = look.broken * ahead * (1 - smooth(-.8, .4, y - form.natural(c))) * max(0, min(1.3, level - .16 - z)), rise = high * max(look.bitten * max(front, beside), bared);
    if (rise < .005) continue;
    // The folds beside the plate lean over it.
    n.copy(bed.z).multiplyScalar(rise).addScaledVector(bed.x, -Math.sign(u) * .35 * look.bitten * high * smooth(-.4, .3, out) * flank);
    const far = n.length() * unit;
    ways.set(i, n.clone().transformDirection(back).multiplyScalar(far));
  }
  yield;
  yield* moveSkin(mesh, ways, points, false);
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
    // Torn places lie on the folds beside the plate and on the one behind it.
    const tears = Array.from({ length: 1 + floor((1 + 2.6 * random()) * bitten) }, () => {
      const way = random() < .5 ? -1 : 1, behind = random() < .35, y = behind ? bed.base - .5 : bed.base + 1.5 + .6 * (form.rim(way) - bed.base) * random(), x = bed.centre + (behind ? way * .7 * bed.half * random() : way * (form.wide(y) + .9 + .5 * random()));
      const turn = behind ? .5 * PI + .5 * (random() - .5) : .35 * (random() - .5);
      return { x, y, c: cos(turn), s: sin(turn), wide: .4 + .4 * random(), long: 1 + 1.3 * random(), deep: .55 + .45 * random() };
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
      put(out, facing * bitten * max(.42 * bare, round * (.3 + .4 * patch)), { ...flush(.5, skin), gloss: .06 });
      put(out, facing * bitten * bare, { blood: .05, gloss: .1, plain: .85 });
      // Dry shreds along the edge of the folds.
      put(out, facing * bitten * exp(-(((far - .75) / .8) ** 2)) * smooth(.1, .5, fine + .5 * patch), { melanin: -.11 * skin.melanin - .05, blood: -.2, gloss: -.3, height: .05 });
      for (const tear of tears) {
        const a = x - tear.x, b = y - tear.y, along = a * tear.s + b * tear.c, across = a * tear.c - b * tear.s, r = hypot(across / tear.wide, along / tear.long) + .75 * patch + .4 * fine + .25 * noise(x / .25, y / .4, grain + 9);
        if (r > 2) continue;
        put(out, facing * bitten * tear.deep * smooth(1.15, .6, r), { blood: .5, vein: .06, melanin: .06, gloss: .05, plain: .5, height: -.045 });
        // Dry skin peels off all round in pale shreds.
        put(out, facing * bitten * smooth(.45, .1, abs(r - 1.3)) * smooth(-.15, .25, fine), { blood: -.22, melanin: -.08 * skin.melanin - .04, gloss: -.3, height: .05 });
      }
    } }];
  });
}
