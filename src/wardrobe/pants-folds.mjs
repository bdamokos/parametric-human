import { MathUtils } from 'three';

const { smoothstep } = MathUtils;

// Lay a ridge and its compressed return across part of a panel. The
// height, slope, curvature and width are millimetres. t wraps once per
// four quarter turns, so an inside fold can cross the inseam.
const bell = x => Math.exp(-x * x);
function fold(t, distance, centre, span, height, slope, bow, width, tension) {
  let arc = t - centre;
  if (arc < -2) arc += 4;
  if (arc > 2) arc -= 4;
  const u = arc / span;
  if (Math.abs(u) > 2) return 0;
  const q = (distance * 1000 - height - u * (slope + u * bow)) / width;
  if (Math.abs(q) > 4) return 0;
  return tension * .001 * bell(u) * (bell(q) - .55 * bell((q - 1.24) / .77));
}

// Tension runs outwards from the fork to the pocket mouth and around
// the seat. The right front has one long shear and two short branches.
export function hipFold(left, t, d) {
  if (left) return fold(t, d, -.11, .59, -29, -26, -13, 11, 3.8)
    + fold(t, d, .19, .41, -6, -12, 4, 13, 2.7)
    + fold(t, d, -.23, .42, 49, -32, 8, 15, 5.3)
    + fold(t, d, -.32, .29, 86, 23, -8, 13, 3.4)
    + fold(t, d, 1.54, .58, 12, 11, 16, 16, 3.2);
  return fold(t, d, .06, .71, -40, -19, 8, 14, 3.4)
    + fold(t, d, -.24, .38, -18, 8, 8, 10, 2.7)
    + fold(t, d, .54, .34, -76, -24, -4, 9, 2.1)
    + fold(t, d, -.27, .39, 38, 17, -15, 18, 5.1)
    + fold(t, d, .11, .42, 76, -38, -7, 17, 3.7)
    + fold(t, d, 1.88, .61, 4, 19, -11, 17, 3.6);
}

// The bent knee draws the front smooth. The slack gathers behind it, from
// one side seam to the other.
const hollow = t => smoothstep(Math.abs(t > 2 ? t - 4 : t), .45, 1.15);

export function kneeFold(left, t, s) {
  const back = hollow(t);
  if (!back) return 0;
  return back * (left ? fold(t, s, 1.65, .71, -36, 16, 5, 14, 5.2)
    + fold(t, s, 2.16, .79, 7, -21, -6, 12, 6.1)
    + fold(t, s, 2.36, .51, 41, 12, -9, 15, 3.5)
    + fold(t, s, 1.12, .48, -3, -28, 8, 13, 3.7)
    : fold(t, s, 2.22, .82, -19, 33, -10, 15, 6.5)
    + fold(t, s, 1.84, .64, 21, -14, 6, 13, 4.7)
    + fold(t, s, 1.31, .49, 55, -32, 7, 18, 3.4)
    + fold(t, s, 2.6, .39, 65, -12, -6, 12, 2.8));
}

// One leg catches on the outer edge of the vamp. The other stacks
// closer to the tongue, with a shorter diagonal higher up the shin.
export function ankleFold(left, t, h, denim, pressed) {
  if (pressed) {
    // Only the front buckles. The crease softens across the ridge, then
    // resumes on the short apron below it. Keep the rear line unbroken.
    return left ? fold(t, h, .14, .91, 67, 45, -9, 20, 6.8)
      : fold(t, h, -.17, .67, 26, -5, 8, 13, 5.9);
  }
  // The short denim facing buckles into a stack against the tongue.
  if (denim) {
    if (left) return fold(t, h, .09, .82, 21, 21, 8, 14, 9.2)
      + fold(t, h, -.19, .58, 46, 13, -7, 15, 7.5)
      + fold(t, h, .50, .46, 69, -25, -5, 17, 5.3)
      + fold(t, h, 1.24, .65, 36, 16, 9, 15, 4.1)
      + fold(t, h, 2.56, .42, 18, -14, 6, 12, 3.2);
    return fold(t, h, -.07, .87, 67, -57, 8, 18, 11)
      + fold(t, h, .42, .61, 26, 22, -9, 15, 6.7)
      + fold(t, h, -.69, .59, 35, -8, 18, 18, 5.4)
      + fold(t, h, 1.56, .54, 28, -12, -9, 15, 3.1);
  }
  if (left) return fold(t, h, .04, .87, 81, 67, -15, 19, 11.6)
    + fold(t, h, .68, .64, 46, -24, -3, 21, 5.1)
    + fold(t, h, 1.48, .54, 18, 14, 15, 19, 3.6);
  return fold(t, h, -.17, .78, 26, -14, 9, 13, 9.1)
    + fold(t, h, .23, .62, 48, -19, 7, 15, 7.1)
    + fold(t, h, -.76, .52, 68, 16, -5, 20, 4.1)
    + fold(t, h, -1.16, .63, 23, 14, 6, 14, 3.7);
}

// Stiff canvas pulls diagonally from the loaded outseam. The knee dart
// takes up the slack in front, leaving the excess cloth behind the knee.
export function cargoFolds(left, t, hip, knee, hem, fitted) {
  const stack = fitted ? 0 : 1, back = hollow(t);
  if (left) return fold(t, hip, .27, .61, 8, 41, -11, 19, 3.9)
    + fold(t, hip, -.23, .42, 69, -25, -6, 14, 4.1)
    + fold(t, hip, 1.66, .53, 26, -21, 4, 17, 3.6)
    + back * fold(t, knee, 1.89, .94, -15, 25, -9, 15, 6.4)
    + back * fold(t, knee, 2.22, .71, 27, -15, 4, 16, 5)
    + stack * fold(t, hem, -.31, .76, 43, -30, -7, 17, 8.6)
    + stack * fold(t, hem, .54, .69, 72, 9, -18, 19, 6.3)
    + stack * fold(t, hem, 1.82, .81, 33, -17, 4, 18, 3.9);
  return fold(t, hip, -.17, .56, -4, 29, 13, 14, 4.1)
    + fold(t, hip, .21, .49, 56, -22, 8, 20, 3.8)
    + fold(t, hip, 1.97, .68, 13, 31, -8, 18, 4.3)
    + back * fold(t, knee, 2.19, .81, -31, -17, -8, 17, 5.2)
    + back * fold(t, knee, 1.83, .91, 13, 14, 6, 13, 6.8)
    + stack * fold(t, hem, .28, .84, 55, 37, -8, 21, 9.5)
    + stack * fold(t, hem, -.37, .61, 79, -11, -7, 16, 6.3)
    + stack * fold(t, hem, 1.57, .64, 34, 13, -9, 17, 4.2);
}

// A loose crease slides off the grain as the knee bends. One front
// hangs almost clear of the shoe, the other rests on the instep.
export function linenDrape(left, t, hip, knee, hem, fitted) {
  const settle = Math.sin(4.5 * hip + (left ? -.3 : .86));
  const crease = t - (left ? .047 : -.062) * settle;
  const press = 1 - .41 * bell(knee / .070) - .56 * bell((hem - .035) / .062);
  const roll = .0052 * bell(crease / .104) + .0026 * bell(crease / .26)
    - .0018 * bell((crease + .26) / .15);
  const swing = .0021 * Math.cos(2 * Math.PI * t + settle) + .0013 * Math.sin(3 * Math.PI * t - settle);
  return press * roll + swing + (fitted ? 0 : left
    ? fold(t, hem, .09, .76, 34, -22, 6, 21, 4.4)
    : fold(t, hem, -.22, .65, 77, 41, -8, 24, 5.1));
}

export function abrasion(left, t, thigh, s) {
  const seat = .10 * bell((t - (left ? 1.84 : 2.12)) / .51) * bell((thigh + .16) / .34);
  const thighWear = left
    ? .35 * bell((t + .065 - .17 * thigh) / .58) * bell((thigh - .51) / .57)
    : .28 * bell((t - .13 + .21 * thigh) / .53) * bell((thigh - .43) / .66);
  const kneeWear = left
    ? .105 * bell((t + .12) / .36) * bell((s + .019) / .093)
    : .144 * bell((t - .034) / .42) * bell((s - .011) / .087);
  // The outseam's two seam allowances rub through the top of the dye.
  // Let each rail disappear where the fabric no longer bears on it.
  const rail = bell((Math.abs(t - 1) - .064) / .018);
  const tracks = rail * (.13 + .085 * Math.sin(s * (left ? 42 : 53) + 2.2 * t));
  return seat + thighWear + kneeWear + tracks;
}
