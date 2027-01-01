// The joints of a bicycle frame round a fitted rider, in the frame of its crank
// axle: metres, +Y up, +Z ahead. The bicycle and the solver of a ride read the
// same head tube, about which bar, fork and front wheel turn. The top tube slopes
// down to the middle of the seat tube, clear of thighs and coats when the rider stands over it.
import { Vector3 } from 'three';

export function bikeJoints({ saddle, grips, stepThrough }) {
  const grip = grips.left.clone().lerp(grips.right, .5), from = (p, y, z) => p.clone().add(new Vector3(0, y, z));
  const headTop = from(grip, -.19, .051), headBottom = from(headTop, -.112, .039);
  // Saddle post and seat tube, and the low top tube between them and the head.
  const seatTube = from(saddle, -.200, .048), low = seatTube.clone().multiplyScalar(.6);
  // A low frame has one stout tube in place of two. It dips to where a foot passes over it.
  const bend = stepThrough && new Vector3(0, .24 * headBottom.y, .46 * headBottom.z);
  return { bend, grip, headTop, headBottom, seatTube, low, top: headTop.clone().lerp(headBottom, .45), saddlePost: from(saddle, -.035, .031), axis: headTop.clone().sub(headBottom).normalize() };
}

// How far the bar turns for a bend of the front wheel's track on the road.
export const barAngle = ({ axis }, track) => track / axis.y;

// Where a point of bar, fork or front wheel goes with the bar turned right.
export const steered = ({ headTop, axis }, point, angle) => point.clone().sub(headTop).applyAxisAngle(axis, -angle).add(headTop);

// The blade of a brake lever, { a, b, radius }, seen from the middle of its grip in
// the axes of the bar, and the `pivot` it turns about, by `turn` round the upright.
// `pull` 0 is at rest and 1 pulled, with the tip 32 mm closer to the bar.
export function brakeLever(side, pull = 0) {
  const k = side === 'left' ? 1 : -1, pivot = new Vector3(-k * .064, -.010, .030), turn = k * pull * Math.asin(.032 / .104);
  const point = (x, y, z) => new Vector3(k * x, y, z).sub(pivot).applyAxisAngle(new Vector3(0, 1, 0), turn).add(pivot);
  return { a: point(-.040, -.022, .062), b: point(.040, -.032, .066), radius: .0052, pivot, turn };
}

// What a bicycle is made of for cloth that hangs over it, in the axes of its frame. Bar and
// front wheel, which turn, are out of reach. The saddle takes its rails along, and a
// mudguard closes the rear wheel.
export function bikeSolids(bike) {
  const { saddle, rear, wheelRadius } = bike, { bend, headTop, headBottom, seatTube, low, top, saddlePost } = bikeJoints(bike), axle = new Vector3(), part = 'bicycle';
  const rod = (a, b, radius) => ({ rod: { a: a.toArray(), b: b.toArray(), radius }, part }), seat = (wide, from, to) => ({ box: { at: [saddle.x, saddle.y - .03, saddle.z + (from + to) / 2], size: [wide, .06, to - from] }, part, bears: true });
  return [seat(.162, -.140, -.066), seat(.072, -.070, .135), rod(seatTube, saddlePost, .013), rod(axle, seatTube, [.022, .017]), rod(headBottom, headTop, .024),
    ...bend ? [rod(axle, bend, .027), rod(bend, headBottom, .027)] : [rod(low, top, .018), rod(axle, headBottom, [.025, .019])],
    { disc: { at: rear.toArray(), axis: [1, 0, 0], radius: wheelRadius + .018, thick: .04 }, part }];
}
