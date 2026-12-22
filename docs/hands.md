# Hands

Both bases carry the same joint layout in each hand. Every finger has a knuckle (MCP), a middle joint (PIP) and an end joint (DIP). The thumb turns at its base in the wrist (CMC), then has two joints of its own. The ring and little fingers hang from a metacarpal that lets the palm fold round an object.

## Joints

| Joint | Bone | Angles |
| --- | --- | --- |
| Thumb base | `thumb_01` | `abduct` out of the palm, `flex` across it, `roll` turns the pad towards the fingers |
| Thumb knuckle, thumb end | `thumb_02`, `thumb_03` | `mcp`, `ip` |
| Finger knuckle | `<digit>_01` | `mcp` flexion, then `spread` towards the thumb |
| Middle and end joint | `<digit>_02`, `<digit>_03` | `pip`, `dip` |
| Outer metacarpals | `ring_metacarpal`, `pinky_metacarpal` | `cup` |

In every digit bone, +Y runs along the bone, a positive turn about +X is flexion and +Z faces the pad side. `<digit>_01_half` and `<digit>_02_half` take half of the rotation of their joint. They keep 3 to 4 mm of flesh that a plain blend loses at a clenched knuckle. They follow whenever the scene updates, also when you write a finger bone yourself.

## Range of motion

Angles are in degrees. 0 is a finger straight in the plane of the palm, or the thumb base as modelled, half way between flat and opposed. `HAND_LIMITS` in [`hand-model.mjs`](../src/shared/hand-model.mjs) holds the numbers. The grasps, handshapes and resting hands stay within them, and so do the hands that hold a phone or type on it. The two camera holds of the phone solver aim at the shutter and the rails first and leave the range in single joints.

| Joint | Range | Measured in adults |
| --- | --- | --- |
| Finger knuckle, flexion | −25 to 90, little finger to 94 | 84 to 87 flexion, 22 to 26 extension (Mohamed Ibrahim et al.) |
| Middle joint | 0 to 108 | Means of 92 to 97 (Mohamed Ibrahim et al.) and 104 to 107 (Lee and Jung 2015) |
| End joint | −8 to 80 | 82 to 85 flexion, 6 to 8 extension (Mohamed Ibrahim et al.); 66 to 70 flexion (Lee and Jung 2015) |
| Finger spread | index and ring ±20, middle ±14, little −28 to 22 | Set on the bases: a full fan, and fingers crossing sideways |
| Palm fold | ring 0 to 10, little 0 to 25 | Set on the bases: lifts the little knuckle by more than 15 mm |
| Thumb base | `abduct` −32 to 44, `flex` −24 to 40, `roll` −12 to 34 | 42 abduction, 53 flexion, 17 rotation (Cooney et al.). The wider range reaches from a flat hand to the little finger |
| Thumb knuckle | −8 to 60 | 61 ± 14 (Lee and Jung 2015) |
| Thumb end | −18 to 82 | 81 ± 1 flexion (Lee and Jung 2015) |

## Proportions

Lengths are fractions of the hand length H, from wrist centre to middle fingertip, and of the palm breadth W.

| Measure | Value | Source |
| --- | --- | --- |
| Wrist to index, middle, ring and little knuckle | 0.468, 0.455, 0.433, 0.414 H | After Cao et al. (2021), who give 0.476 for the index |
| Thumb base from the wrist | 0.39 W to the thumb side, 0.022 H to the palm, 0.10 H to the fingers | `grip-hand.mjs`, fitted inside the skin |
| Depth of the knuckles under the skin of the back | 0.049 to 0.060 H | Metacarpal heads of the base mesh |

The knuckles lie within 3 mm of [`handAnatomy`](../src/solvers/grip-hand.mjs) in the plane of the palm, and the thumb base within 3 mm in space. The reference puts all knuckles in one plane. On the bases the index and little knuckles sit about 5 mm further to the palm side, along the arch of the hand.

## Resting hands

`human.setPose({})` hangs each hand in a cascade: every finger bends a little more than the one before it, and the thumb lies beside the index finger. `solveFingerGrasp(skeleton, side, 'relaxed')` gives the same hand in any pose.

The angles follow the mean of a hanging arm in Lee and Jung (2014). The rig stays within 5° of each mean. It spreads the difference so that the curl rises from finger to finger and rings clear their neighbours.

| Finger | Knuckle | Middle joint | End joint |
| --- | --- | --- | --- |
| Index | 26 (27) | 25 (26) | 9 (10) |
| Middle | 29 (32) | 27 (27) | 10 (10) |
| Ring | 29 (24) | 31 (32) | 9 (8) |
| Little | 28 (29) | 34 (34) | 12 (12) |

Rig in degrees, measured mean in brackets. The palm fold adds 1° to the ring finger and 3° to the little finger.

## Prepared handshapes

Digits that touch are fitted to the skin of the two bases, and their angles are stored in `src/shared/handshape-angles.mjs`. A `pinch` therefore poses at once. A figure with other finger lengths takes the angles of the more similar base. After changing the hands of a base, or a handshape, run:

```sh
npm run handshapes
```

## Sources

- L. Cao et al. (2021), *Applied Sciences* 11(13), 5857, [doi:10.3390/app11135857](https://doi.org/10.3390/app11135857). Joint centres from computed tomography of 15 men.
- W. P. Cooney et al. (1981), *J. Bone and Joint Surgery* 63-A(9), 1371–1381. Motion of the thumb base: 53° of flexion, 42° of abduction and 17° of rotation.
- K.-S. Lee and M.-C. Jung (2014), *Int. J. Occupational Safety and Ergonomics* 20(1), 91–101, [doi:10.1080/10803548.2014.11077038](https://doi.org/10.1080/10803548.2014.11077038). Resting angles of the fingers.
- K.-S. Lee and M.-C. Jung (2015), *Safety and Health at Work* 6(1), 9–17, [doi:10.1016/j.shaw.2014.09.002](https://doi.org/10.1016/j.shaw.2014.09.002). Ranges of motion from seven studies.
- B. K. Mohamed Ibrahim et al. (2024), *Indian J. Plastic Surgery* 57(4), 248–255, [doi:10.1055/s-0044-1788593](https://doi.org/10.1055/s-0044-1788593). Active range of motion of the fingers in 195 people.
