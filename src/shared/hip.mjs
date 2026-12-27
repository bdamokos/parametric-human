// Turn a thigh about the axis of its knee, on top of the hip controls it has.
// The shin and the foot follow with a bend of the same size. The controls
// { raise, abduct, twist } go in and come out, in degrees. Adding to `raise`
// does the same only for a thigh without twist: when somebody sits, abduct and
// twist turn about nearly the same axis and hold large angles that all but
// cancel, and one more degree of raise then goes sideways, or even down.
import { Euler, Quaternion, Vector3 } from 'three';
import { DEG, X, Y, Z, turn } from '../math.mjs';

const euler = new Euler();
// The angle that is a whole number of turns from x and closest to y.
const near = (x, y) => x + 360 * Math.round((y - x) / 360);

const hipTurn = ({ raise = 0, abduct = 0, twist = 0 }, sign) => turn(Z, sign * abduct * DEG).multiply(turn(X, -raise * DEG)).multiply(turn(Y, sign * twist * DEG));

// `sign` is 1 for the left hip and -1 for the right one. A positive angle
// lifts the knee of somebody who sits.
export function raiseThigh(hip = {}, sign, angle) {
  const { raise = 0, abduct = 0, twist = 0 } = hip;
  if (!angle) return { raise, abduct, twist };
  const { x, y, z } = euler.setFromQuaternion(hipTurn(hip, sign).multiply(turn(X, -angle * DEG)), 'ZXY'), before = [raise, abduct, twist];
  // Straight ahead only the difference of the other two counts, and three.js
  // gives it all to one of them.
  const ways = !y && Math.abs(x) > 89.97 * DEG ? [[-x / DEG, near(sign * z / DEG - Math.sign(x) * twist, abduct), twist]]
    : [[-x, z, y], [Math.PI + x, z + Math.PI, y + Math.PI]].map(([r, a, t]) => [near(r / DEG, raise), near(sign * a / DEG, abduct), near(sign * t / DEG, twist)]);
  const far = way => way.reduce((sum, value, i) => sum + Math.abs(value - before[i]), 0);
  const [r, a, t] = ways.reduce((best, way) => far(way) < far(best) ? way : best);
  return { raise: r, abduct: a, twist: t };
}

// How far such a turn lifts a point, in metres for each radian. `arm` goes from
// the hip to the point, in the figure's own directions.
export const liftOf = (hip = {}, sign, arm) => -new Vector3(1, 0, 0).applyQuaternion(hipTurn(hip, sign)).cross(arm).y;
