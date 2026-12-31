// The joints of a bicycle frame round a fitted rider, in the frame of its crank
// axle: metres, +Y up, +Z ahead. The bicycle and the solver of a ride read the
// same head tube, about which bar, fork and front wheel turn. The top tube slopes
// down to the seat, low enough to stand over.
import { Vector3 } from 'three';

export function bikeJoints({ saddle, grips }) {
  const grip = grips.left.clone().lerp(grips.right, .5), from = (p, y, z) => p.clone().add(new Vector3(0, y, z));
  const headTop = from(grip, -.19, .051), headBottom = from(headTop, -.112, .039);
  return { grip, headTop, headBottom, seatTube: from(saddle, -.250, .060), top: headTop.clone().lerp(headBottom, .45), saddlePost: from(saddle, -.035, .031), axis: headTop.clone().sub(headBottom).normalize() };
}

// How far the bar turns for a bend of the front wheel's track on the road.
export const barAngle = ({ axis }, track) => track / axis.y;

// Where a point of bar, fork or front wheel goes with the bar turned right.
export const steered = ({ headTop, axis }, point, angle) => point.clone().sub(headTop).applyAxisAngle(axis, -angle).add(headTop);
