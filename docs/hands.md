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

In every digit bone, +Y runs along the bone, a positive turn about +X is flexion and +Z faces the pad side. `<digit>_01_half` and `<digit>_02_half` take half of the rotation of their joint. They keep 3 to 4 mm of flesh that a plain blend loses at a clenched knuckle. As a finger folds, its knuckle also rises 3.6 mm out of the back of the hand. `<digit>_01_pad` carries the flesh on the palm side of the first link, which bulges by up to 7.5 mm as the middle link folds onto it. These joints follow whenever the scene updates, also when you write a finger bone yourself.

## Range of motion

Angles are in degrees. 0 is a finger straight in the plane of the palm, or the thumb base as modelled, half way between flat and opposed. `HAND_LIMITS` in [`hand-model.mjs`](../src/shared/hand-model.mjs) holds the numbers. The grasps, handshapes and resting hands stay within them, and so do the hands that hold a phone or type on it. The two camera holds of the phone solver aim at the shutter and the rails first and leave the range in single joints.

| Joint | Range | Measured in adults |
| --- | --- | --- |
| Finger knuckle, flexion | −25 to 90, little finger to 94 | 84 to 87 flexion, 22 to 26 extension (Mohamed Ibrahim et al.) |
| Middle joint | 0 to 108 | Means of 92 to 97 (Mohamed Ibrahim et al.) and 104 to 107 (Lee and Jung 2015) |
| End joint | −8 to 80 | 82 to 85 flexion, 6 to 8 extension (Mohamed Ibrahim et al.); 66 to 70 flexion (Lee and Jung 2015) |
| Finger spread | index and ring ±20, middle ±14, little −28 to 22 | Set on the bases: a full fan, and fingers crossing sideways |
| Palm fold | ring 0 to 10, little 0 to 25 | Set on the bases: lifts the little knuckle by more than 15 mm |
| Thumb base | `abduct` −32 to 44, `flex` −24 to 40, `roll` −12 to 80 | See [The saddle joint](#the-saddle-joint) |
| Thumb knuckle | −8 to 60 | 61 ± 14 (Lee and Jung 2015) |
| Thumb end | −15 to 82 | 81 ± 1 flexion (Lee and Jung 2015) |

### The saddle joint

The metacarpal of the thumb sits on the trapezium like a rider on a saddle. It bends about one axis in the trapezium and lifts out of the palm about another in its own base. The two stand 124 ± 19° apart, and neither is square to the bone (Crisco et al., 44 people; Hollister et al. found the same pair). So the thumb turns its pad towards the fingers by itself when it lifts and bends, and away from them when it spreads. [`hand-model.mjs`](../src/shared/hand-model.mjs) holds the axes and a short formula that stays within 5° of them.

You set where the metacarpal points with `abduct` and `flex` and how far the pad faces the fingers in all with `roll`. The base takes the turn that comes with its direction and up to 30° more, because the joint is loose, and the thumb knuckle takes the rest. Both turn together all the way:

| Thumb | Base turns by | Knuckle turns by |
| --- | --- | --- |
| Beside a flat hand, `roll` −8 | −8° | 0° |
| Half way round, `roll` 40 | 30° | 10° |
| Pad on the index finger, `roll` 80 | 35° | 45° |

From a flat hand to a pinch the base turns by 44°. Earlier studies give 40 to 50° (quoted by Kuo et al.). The knuckle turns some 10° further than the 34° that Hamann et al. measured. The pads would not face each other without it: on both bases the metacarpal is 36 mm long, about 10 mm shorter than in life.

A metacarpal comes 48° out of the palm at most (de Kraker et al.). As modelled it stands at 34°, and `abduct` and `flex` take it to 53 to 56° in a pinch. Handshapes stop at 20° of `abduct` and a thumb on a screen at 38°. One that goes round a bottle uses the whole range: at 44° the short metacarpal brings the knuckle 35 mm out of the palm. In life, 46 mm of bone at 48° reach 34 mm. The axes lie up to 9 mm apart and the bone slides by up to 3 mm. The figure turns the bone about one point and leaves that out.

## Proportions

Lengths are fractions of the hand length H, from wrist centre to middle fingertip, and of the palm breadth W.

| Measure | Value | Source |
| --- | --- | --- |
| Wrist to index, middle, ring and little knuckle | 0.468, 0.455, 0.433, 0.414 H | After Cao et al. (2021), who give 0.476 for the index |
| Thumb base from the wrist | 0.39 W to the thumb side, 0.022 H to the palm, 0.10 H to the fingers | `grip-hand.mjs`, fitted inside the skin |
| Depth of the knuckles under the skin of the back | 0.049 to 0.060 H | Metacarpal heads of the base mesh |

The knuckles lie within 3 mm of [`handAnatomy`](../src/solvers/grip-hand.mjs) in the plane of the palm, and the thumb base within 3 mm in space. The reference puts all knuckles in one plane. On the bases the index and little knuckles sit about 5 mm further to the palm side, along the arch of the hand.

## Resting hands

`human.setPose({})` hangs each hand with its four fingers together: they curl almost equally, each a little more than the one before it, and the thumb lies beside the index finger. `solveFingerGrasp(skeleton, side, 'relaxed')` gives the same hand in any pose.

The angles follow two studies. Lee and Jung (2014) measured a hanging arm, Varghese et al. (2020) the supported hands of people who do no heavy work with them. In both the four fingers end within about 12° of each other. Without the fold of the palm, the rig stays within 5° of the second study at every joint. The fingers lie side by side, as close as the skin of each base allows. Fingers beside a ring move apart to make room for it.

Loose fingers follow the wrist, because their tendons run across it. Bent back by 40°, it curls the index finger by another 12°, 17° and 6° from knuckle to tip, and bent forward it opens the finger as much. This holds for hanging arms, for arms posed by `joints` without `fingers`, for idling and for talking hands. Fingers that hold, touch, point or sign, and fingers you pose yourself, keep their angles.

A finger that moves alone draws its neighbours along. On a phone the middle finger follows the tapping index finger by 26 % at 25 years and by 47 % from 76 years on.

In a crowd, give each person hands of their own with a whole number as seed: `assembleHuman(base, { restingHands: 7 })`. Some hands then hang nearly open and others more curled, a little differently left and right. The same seed gives the same hands at every level of detail. How much people differ is an estimate: the bend of a hand varies by 20 % (one standard deviation), between the two hands and between fingers by 5 %.

| Finger | Knuckle | Middle joint | End joint |
| --- | --- | --- | --- |
| Index | 27 (27, 25) | 36 (26, 36) | 12 (10, 13) |
| Middle | 28 (32, 29) | 40 (27, 38) | 12 (10, 14) |
| Ring | 28 (24, 26) | 41 (32, 42) | 13 (8, 14) |
| Little | 28 (29, 23) | 41 (34, 40) | 15 (12, 16) |

Rig in degrees, the two measured means in brackets. The palm fold adds 2° to the ring finger and 5° to the little finger.

## Handshapes

A handshape names rough joint angles, the places that touch and the digits that move first. The solver bends the joints within their limits until those places meet on the figure's own skin. As drawn, two digits never sink more than 0.5 mm into each other. In a pinch the thumb turns about its own length until its pad faces the pad of the finger, to within 18°.

```js
import { solveHandshape, planHandTransition } from 'parametric-human/solvers';

solveHandshape(human.skeleton, 'right', 'tripod');

const move = planHandTransition(human.skeleton, 'right', 'fist', 'pad_pinch');
move.apply(.4);
```

The library in [`hand-library.mjs`](../src/shared/hand-library.mjs) holds `relaxed`, `flat`, `open`, `spread`, `fist`, `pad_pinch`, `tip_pinch`, `tripod`, `key_pinch`, pinches round the edge of a cloth and the rim of a button (`edge_pinch`, `edge_open`, `button_pinch`, `button_open`) and the letters `A`, `F`, `M`, `N`, `O`, `S` and `T`. You can also pass your own:

```js
solveHandshape(human.skeleton, 'left', {
  angles: { index: { mcp: 50, pip: 40, dip: 10 }, thumb: { abduct: 18, flex: 12, roll: 46, mcp: 14, ip: 10 } },
  contacts: [{ a: 'thumb.pad', b: 'index.pad' }],
});
```

A place is `<digit>.<link>.<face>` with links `proximal`, `middle` and `distal` and faces `pad`, `back`, `radial`, `ulnar`, `tip` and `ball`, the round end of the pad on which two digits meet when they close a ring. The link may be left out for the last one. Add `gap` in metres to keep two places apart, as round a card or a button. `lie` takes pairs of the same form for digits that settle on or beside another one as far as the contacts let them, as the fingers of an `N` hang over the thumb. A clenched hand squeezes its flesh: `press: { digits: .0016, palm: .0028, angles }` lets fingers lean into each other and into the palm by that many metres on the way to tighter `angles`, and at `preview`, `still` and `film` the skin gives way as it is drawn. `solveHandshape` returns the angles, the gap and angle between each pair of places, and the deepest overlap. `planHandshape` returns the same without posing the hand.

`planHandTransition` returns the way from one handshape to another. `at(u)` gives the joint angles for `u` from 0 to 1 and `apply(u)` poses the hand. Any moment can be asked for, in any order. Digits that close last leave first, so a thumb across a fist lifts off and goes round the fingers. The hand opens no further than the two shapes require. Planning takes 0.5 to 8 seconds, so plan before the moment you need it. Posing takes 0.02 ms.

## Prepared handshapes

The angles of the library, the resting hand and bars of 12 to 84 mm are fitted to the skin of the two bases and stored in `src/shared/handshape-angles.mjs`. A named handshape, a `pinch` or a `cylinder` therefore poses at once. A body with other finger lengths or more flesh starts from the more similar base, and its fingers move until its own skin has room and the pads of a pinch meet. That takes about 0.2 s for each hand, once. Fingers that touch nothing also give way to rings. After changing the hands of a base, or a handshape, run:

```sh
npm run handshapes
```

A solved grip closes on the object the first time it is used, in 30 to 80 ms. Each digit then rests its skin on the surface, and the answer stays with the grip as the object moves.

## Skin

The palm has raised pads at the root of the thumb, along the little finger and between the knuckles, with a hollow in the middle. The three main creases, the folds where fingers leave the palm, the folds on both sides of every joint and the tendons are drawn on the hand itself, in millimetres from its joints, so they fit both bases.

The folds follow the joints, whether a pose, a handshape, a grip or your own code turned them. The creases of the palm and the insides of the joints deepen as the hand closes. The oval folds over a knuckle are pulled smooth, and the tendons sink between the rising knuckles. In an open hand the four knuckles stand 1.8 mm above the back and the skin between them lies 0.8 mm lower.

The end of every finger is one round surface: the smooth form nearest to the skin of the base, as long as the finger was, with the nail set into it. From `body: 'round'` up its edges are 1 to 3 mm long. Solvers measure touch on the same surface at every level, so two pads that meet also meet in the picture.

When the thumb comes out of the palm, the ball of the thumb follows in a long curve. Its skin is tied down at the crease of the wrist and lets go little by little towards the thumb knuckle, so a pinch leaves no shelf over the wrist. The skin there stretches by less than half and the web stays open, from a spread hand to a thumb on the little finger. The side of the index finger that faces the thumb bends in a wide curve, so it stays closed and full in a fist.

From `body: 'round'` up, the skin over a bent joint follows a curve, not the straight line between two points of the base. It is brought up to date with the matrices of the scene, whoever turned the joints, and only when a joint of the hand has moved. A finger keeps its full thickness at its root when it bends.

Flesh gives where a hand presses on itself. Fingers that lean on each other flatten, a fingertip sinks into the palm, and the skin beside it swells. The two pads of a pinch lie flat on each other. Pads and palm give most, the back of a finger little and a nail not at all. On the inside of a bent finger the skin of two links meets halfway and closes to a line. The skin over a bent knuckle runs round the head of the bone and stands 1.2 mm higher there. The back of the hand runs up to it in one sweep, and the outer palm rises 3.5 mm beside a clenched little finger. The light follows the new shape. This happens at every `body` step and needs no call.

| Part and step | Adds | Smallest feature |
| --- | --- | --- |
| `skin: 'plain'` | Skin colour only | 5 mm |
| `skin: 'mapped'` | Folds, creases, tendons, nail plates, shade between digits | 0.4 mm |
| `skin: 'layered'` | Ridges of the finger pads | 0.25 mm |
| `body: 'round'` | A finer mesh over the hand | |
| `body: 'smooth'` | Finer nail plates and pictures on them | |

[Levels](levels.md) picks the steps. The folds and creases are drawn once for each base and size, when a figure is first drawn. That takes about 0.7 s for `mapped` and 2 s for `layered`. With [`shadersAhead`](three.md#the-first-picture) they are drawn while the figure is put together, and the first picture comes without that wait. A close-up of one hand at 1080² then costs the graphics card about 4 ms more a frame with `mapped` skin and 5 ms with `layered` skin, measured on an Intel Arc of a Core Ultra 9 185H.

No two folds of a hand have the same reach, slant or depth, and the lines of the palm branch, swell and fade out. Fine furrows divide the back of the hand into small cells, drawn out across the fingers, and short wrinkles lie over the knuckles of a flat hand. The fingers and the palm also shade each other. Every link counts as a capsule on its bone, so the inside of a fist is dark at any pose and under any light, without a bake.

One 16-bit texture of 1024² or 2048² texels over the hand's part of the skin serves both hands and every figure of a base.

## Nails

Ten curved plates lie on the nail beds and move with the end joints. The root of a plate is a shallow arc and its sides run nearly parallel. The skin rises over the root and the sides in a round fold half a millimetre high and turns over into the finger. The fold fades towards the tip, where the plate stands free. A thin cuticle grows out of it onto the plate. The plate is a cooler pink than the skin round it, because the blood of its bed shows through. The moon is a clear arc, large on the thumb and mostly hidden on the little finger. The free edge follows the round of the fingertip and is 0.4 mm thick. Plates take their colour from `skinHex`.

```js
import { assembleHuman } from 'parametric-human';

assembleHuman(base, { nails: { length: 2, color: '#7d1f2d' } });
assembleHuman(base, { nails: { length: 12, shape: 'almond', color: { all: '#e8c9bd', ring: '#7d1f2d' } } });
assembleHuman(base, { nails: { color: '#7d1f2d', chips: .5, grown: 2, seed: 3 } });
```

| Option | Default | Meaning |
| --- | --- | --- |
| `length` | `0` | Free edge past the fingertip in millimetres, 0 to 20 |
| `shape` | `'natural'` | `natural`, `square`, `round`, `almond`, `coffin` or `stiletto` |
| `built` | on from 6 mm in a filed shape | A nail built up with gel: thickest over the end of the bed, more arched, with a line where it meets the grown-out nail |
| `color` | none | Polish as `#rrggbb` |
| `tip` | none | Colour of a painted tip. Without `color` it lies on a sheer pink coat |
| `gloss` | `0.4`, or `1` with polish or a picture | 0 is matt, 0.4 a bare nail, 1 polish |
| `metal` | `0` | Metal flakes in the polish, 0 to 1 |
| `pictures` | none | [Your own pictures](#pictures-on-nails) |
| `chips` | `0` | Polish lost at the free edge, 0 to 1 |
| `grown` | `0` | Millimetres of bare nail grown out since the polish or gel went on, 0 to 6 |
| `worn` | `0` | The free edge itself: uneven and nicked, from 0.5 bitten back, at 1 down to the bed |
| `bitten` | `0` | Bitten nails: at 1 a third of the plate is gone, its edge is scalloped, the fingertip swells over it and the skin beside it is red and torn |
| `broken` | `0` | Natural nails that broke: the plate is torn across from one side of the free edge into the pink on the other, with a flat splinter, and the sore bed lies bare. For polish that flakes, use `chips` |
| `seed` | from the person | Where chips, nicks and brush lines fall |

Every option but `seed` takes one value for all nails, or values by name: `thumb`, `index`, `middle`, `ring` or `pinky` for both hands, `ring_l` or `ring_r` for one, and `all` for the rest. No two nails chip alike, and the same options give the same nails on every machine. People from [`appearanceOf`](anthropometry.md#hair-skin-and-faces) come with nails of their own: mostly short and bare, some polished, chipped, built up or bitten.

```js
// One hand of somebody who bites two nails and has broken another.
assembleHuman(base, { nails: { bitten: { thumb_l: 1, index_l: .7 }, broken: { middle_l: 1 }, length: { middle_l: 1.5 }, seed: 4 } });
```

A nail can be both bitten and broken. `bitten` works at any `length`, and a broken edge shows best from about 1.5 mm.

A nail shows how hard its finger presses. `fingerForce` on a pose gives the newtons under each fingertip. The bed reddens from 0.3 N to 1 N, and from there to 4 N a pale band grows at its free end. Polish covers this. Taps on a phone and grips that lift an object set the forces themselves.

```js
human.setPose({ fingerForce: { right: { thumb: 4, index: 4 } } });
```

Polish is a coat with an edge of its own. It stops short of the cuticle and the side folds, hides the ridges of the nail and shines where it lies. Chips show the bare nail.

The mesh is `LOD0_nails` with the material `Human_nails`. Its `userData.nails` holds the options as plain data, with the name of each picture in place of the texture. Colour, relief, roughness, metal and lacquer are in textures, so glTF, USD and film files carry them.

### Pictures on nails

Hand over any three.js texture. It is laid on the plate like a sticker, measured in millimetres along the curve, so circles stay round on every nail, at every length and in every shape.

```js
import { TextureLoader } from 'three';

// The same picture on every nail.
async function flowerNails(base, url) {
  return assembleHuman(base, { nails: { pictures: await new TextureLoader().loadAsync(url) } });
}

// One picture over five nails.
const sunsetNails = (base, sunset) => assembleHuman(base, { nails: { length: 5, pictures: { image: sunset, across: 'hand' } } });

// A heart on both ring fingers and initials on the left thumb, over red polish.
const lettered = (base, heart, initials) => assembleHuman(base, {
  nails: { color: '#a3173b', pictures: { ring: { image: heart, fit: 'contain', scale: .8 }, thumb_l: initials } },
});
```

Where a picture is transparent the polish shows, or the bare nail. Gloss, chips and the grown-out band lie on top.

| Field | Default | Meaning |
| --- | --- | --- |
| `image` | | A three.js texture |
| `fit` | `'cover'` | `cover` fills the nail and may cut the picture. `contain` shows all of it. `plate` stretches it over the nail, for artwork drawn on the template |
| `at` | `[0, 0]` | Millimetres to the right and towards the tip |
| `scale`, `turn` | `1`, `0` | Size, and degrees anticlockwise |
| `across` | `'nail'` | `hand` lays one picture over the five nails side by side, as they lie on a table |

For artwork drawn one to one, `nailTemplate(human)` returns the `width`, `length` and `outline` of each nail in millimetres and an `svg` sheet with all ten. Draw on that sheet, cut out each rectangle and use `fit: 'plate'`. It takes the nails of the figure, or the options you pass as its second argument.

### Hands with long nails

Nails of 2 mm and more count when a hand touches something. `solveHandshape`, the grips and the phone keep them out of the palm, the other fingers, the object and the glass. A pinch meets with the pads and a fist closes as far as the nails let it. On a screen a finger lies flatter, and taps with its nail where the pad cannot get to the glass. The first fist with long nails takes a few seconds to find. Plan it while the scene loads: the figure remembers it.

## Worn joints and calluses

`handDetails` gives an adult the hands of a long life or of heavy work.

```js
import { assembleHuman } from 'parametric-human';
import { handDetails } from 'parametric-human/hands/wear';

assembleHuman(base, { age: 75 }, { plugins: [handDetails({ arthritis: .8, calluses: { palm: 1, pen: .6 }, seed: 2 })] });

// Only the joints you name.
assembleHuman(base, { age: 70 }, { plugins: [handDetails({ arthritis: { index_l: { dip: 1, pip: .5 }, thumb: { base: .7 } } })] });
```

| Option | Default | Meaning |
| --- | --- | --- |
| `arthritis` | `0` | 0 to 1 for all joints, or values by digit (`index` for both hands, `index_l` for one) and joint: `pip` and `dip` of a finger, `base` and `ip` of the thumb |
| `calluses` | `0` | 0 to 1 for all, or `{ palm, fingers, pen }`: below the four fingers, on the inside of their links, and on the middle finger where a pen lies |
| `writes` | `'right'` | The hand that holds the pen |
| `seed` | `0` | Which joints are worst, the shape of each node and callus |

With one number for `arthritis`, the end joints, the index and middle finger and the base of the thumb wear most, and no two joints or hands are the same. An end joint grows two hard bumps beside the middle of its back (Heberden's nodes) and leans sideways by up to 15°. A middle joint swells to a spindle (Bouchard's nodes), and the base of the thumb squares the edge of the hand. The skin over a node is smooth, shiny and a little red, brown on dark skin, with shallow folds.

The nodes are part of the figure's own skin at every level. They bend with their joints, the nails lean along, and rings are fitted round them. Calluses are [marks](skin.md#marks-and-conditions), which you can also place one by one. Put `handDetails` before your own plugins for hair and accessories.

A plugin that shapes the skin itself adds a generator function to `figure.reshape` while it installs. Each function gets one skin mesh of the figure, on every level of detail, before anything is laid on it.

## Sources

- J. Jimenez et al. (2016), *Practical Real-Time Strategies for Accurate Indirect Occlusion*, SIGGRAPH course. Coloured light between shaded skin.
- L. Cao et al. (2021), *Applied Sciences* 11(13), 5857, [doi:10.3390/app11135857](https://doi.org/10.3390/app11135857). Joint centres from computed tomography of 15 men.
- W. P. Cooney et al. (1981), *J. Bone and Joint Surgery* 63-A(9), 1371–1381. Motion of the thumb base: 53° of flexion, 42° of abduction and 17° of rotation.
- J. J. Crisco et al. (2015), *J. Hand Surgery Am.* 40(2), 289–296, [doi:10.1016/j.jhsa.2014.10.062](https://doi.org/10.1016/j.jhsa.2014.10.062). The two axes of the thumb base from computed tomography of 44 people, and how far they lie apart.
- A. Hollister et al. (1992), *J. Orthopaedic Research* 10(3), 454–460, [doi:10.1002/jor.1100100319](https://doi.org/10.1002/jor.1100100319). Two fixed axes of the thumb base that are neither square to each other nor to the bones.
- M. de Kraker et al. (2009), *J. Hand Surgery Am.* 34(3), 523–530, [doi:10.1016/j.jhsa.2008.10.028](https://doi.org/10.1016/j.jhsa.2008.10.028). How far the thumb comes out of the palm.
- N. Hamann et al. (2014), *J. Hand Surgery Am.* 39(11), 2161–2167, [doi:10.1016/j.jhsa.2014.08.012](https://doi.org/10.1016/j.jhsa.2014.08.012). Turning of the thumb knuckle about its own axis.
- L.-C. Kuo et al. (2014), *BioMed Research International*, 157295, [doi:10.1155/2014/157295](https://doi.org/10.1155/2014/157295). The thumb base while pinching, in CT scans. Its introduction quotes 40 to 50° of axial rotation from earlier studies.
- K.-S. Lee and M.-C. Jung (2014), *Int. J. Occupational Safety and Ergonomics* 20(1), 91–101, [doi:10.1080/10803548.2014.11077038](https://doi.org/10.1080/10803548.2014.11077038). Resting angles of the fingers.
- J. G. Varghese et al. (2020), *J. Clinical and Diagnostic Research* 14(5), YC01–YC07, [doi:10.7860/JCDR/2020/43340.13677](https://doi.org/10.7860/JCDR/2020/43340.13677). Resting angles of the fingers in 500 people.
- K.-S. Lee and M.-C. Jung (2015), *Safety and Health at Work* 6(1), 9–17, [doi:10.1016/j.shaw.2014.09.002](https://doi.org/10.1016/j.shaw.2014.09.002). Ranges of motion from seven studies.
- B. K. Mohamed Ibrahim et al. (2024), *Indian J. Plastic Surgery* 57(4), 248–255, [doi:10.1055/s-0044-1788593](https://doi.org/10.1055/s-0044-1788593). Active range of motion of the fingers in 195 people.
