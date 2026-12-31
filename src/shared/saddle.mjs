// The saddle joint at the root of the thumb. It turns about two axes that do not
// cross: the metacarpal flexes about one in the trapezium and leaves the palm
// about one in its own base. Neither stands square to the bone, so the thumb
// turns its pad towards the fingers by itself as it bends and lifts, and away
// from them as it spreads. The joint is loose enough to turn some way further
// about the length of the bone, and the thumb knuckle does the rest.
//
// Axes as measured in 44 people: Crisco et al. 2015, J Hand Surg Am 40(2),
// doi.org/10.1016/j.jhsa.2014.10.062. Hollister et al. 1992, J Orthop Res 10(3),
// doi.org/10.1002/jor.1100100319 found the same two fixed axes.
import { Quaternion, Vector3 } from 'three';

const DEG = Math.PI / 180, { cos, sin } = Math;

// In the frame of a right thumb bone: x out of the palm, y along the bone and z
// out of the pad. Flexion is positive about the first axis and a lift out of the
// palm is negative about the second.
export const SADDLE = {
  flexion: new Vector3(cos(21 * DEG) * sin(63 * DEG), -sin(21 * DEG), -cos(21 * DEG) * cos(63 * DEG)),
  abduction: new Vector3(-cos(25 * DEG) * sin(4 * DEG), sin(25 * DEG), cos(25 * DEG) * cos(4 * DEG)),
};

/** The turn of a right metacarpal that bends by `flexion` and lifts by `abduction` about the two axes, in radians. */
export const saddleTurn = (flexion, abduction) => new Quaternion().setFromAxisAngle(SADDLE.flexion, flexion)
  .multiply(new Quaternion().setFromAxisAngle(SADDLE.abduction, -abduction));

// The turn about the bone that comes with where the bone points. Over the whole
// range this stays within 5 degrees of the two axes.
const LIFT = .447, BEND = .209, BOTH = -.937;
export const saddleRoll = (abduct, flex) => LIFT * abduct + BEND * flex + BOTH * abduct * flex;

// How far the loose joint turns past that, either way. From a flat hand to a
// pinch the root of the thumb then turns by 40 to 50 degrees, as reviewed in
// BioMed Res Int 2014, doi.org/10.1155/2014/157295.
export const PLAY = 30 * DEG;

/**
 * Splits `roll` over the root of the thumb and its knuckle. Both turn together
 * and neither stops short. `out` gets the turn of the root, `base`, and how it
 * goes along with each angle.
 */
export function shareRoll(abduct, flex, roll, out = {}) {
  const own = saddleRoll(abduct, flex), x = (roll - own) / PLAY, soft = 1 + Math.abs(x) ** 3;
  const give = soft ** (-4 / 3);
  out.base = own + PLAY * x * soft ** (-1 / 3);
  out.roll = give;
  out.abduct = (1 - give) * (LIFT + BOTH * flex);
  out.flex = (1 - give) * (BEND + BOTH * abduct);
  return out;
}
