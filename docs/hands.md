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

## Sources

- L. Cao et al. (2021), *Applied Sciences* 11(13), 5857, [doi:10.3390/app11135857](https://doi.org/10.3390/app11135857). Joint centres from computed tomography of 15 men.
- W. P. Cooney et al. (1981), *J. Bone and Joint Surgery* 63-A(9), 1371–1381. Motion of the thumb base: 53° of flexion, 42° of abduction and 17° of rotation.
