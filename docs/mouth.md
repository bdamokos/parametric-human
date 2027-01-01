# Mouth, tongue and speech

One mouth serves speech, emotion and the mouthing that goes with signs. Lips, jaw and cheeks are morph targets. The tongue is a chain of joints that you pose through [named places](#tongue). The runtime then measures the lips, teeth and palate of the fitted face and closes the contacts the shape stands for.

```js
import { assembleHuman } from 'parametric-human';
import { articulate } from 'parametric-human/solvers';

const figure = assembleHuman(base);
figure.setPose(articulate({ FF: 1 }));                                // lower lip under the upper teeth
figure.setPose({ morphs: { jaw_open: .3 }, tongue: { alveolar: 1 } }); // the tongue of an L
figure.setPose(articulate({ aa: .6, SS: .4 }, { expr_smile_duchenne: .5 })); // speaking with a smile
```

`setPose` is absolute, so each call states the whole mouth. Equal input gives an equal mouth, whatever came before.

## Shapes of the lips and cheeks

| Target | Shape |
| --- | --- |
| `jaw_open`, `expr_jaw_drop` | Opens the jaw about its hinge, with the lower teeth and the tongue |
| `expr_lip_seal` | Closes the lips over any opening of the jaw up to 15 mm. A partial weight closes part of the gap |
| `expr_lip_press`, `expr_lip_roll` | Presses closed lips together, or turns both inwards until little red shows |
| `expr_lip_tuck` | Draws the lower lip under the upper teeth |
| `expr_lip_funnel`, `expr_lip_pucker` | Pushes the lips forward, open and flared or small and round |
| `expr_lower_lip_depress` | Lowers the lower lip and leaves the jaw where it is |
| `expr_lower_lip_depress_l`, `_r` | Does so on a slant, most towards one corner |
| `expr_upper_lip_raise_l`, `_r` | Raises one side of the upper lip |
| `expr_lip_stretch`, `expr_lip_part` | Draws the corners apart, or parts the lips slightly |
| `expr_cheek_puff_l`, `_r` | Fills one cheek with air behind closed lips |
| `expr_cheek_suck` | Draws both cheeks in between the rows of teeth |

Weights run from 0 to 1 and add up. [Facial expression](facial-expression.md) drives the same targets with timed emotions.

Two more movements belong to a [meal](dining.md) and go in `mouth`:

```js
figure.setPose({ morphs: { jaw_open: .3, expr_lip_seal: 1 }, mouth: { side: 3, swallow: 0 } }); // chewing on the left
```

| Field | Shape |
| --- | --- |
| `side` | Moves the lower jaw sideways by up to 6 mm, with the lower teeth, the lip and the chin. Positive is the figure's left |
| `swallow` | Raises the larynx under the skin of the throat, from 0 at rest to 1 at the top of a swallow |

## Tongue

`tongue` maps postures to weights from 0 to 1. A posture is a place of contact, not an angle, so the tongue still arrives when the jaw opens or the face changes. Weights above a sum of 1 are normalized. What is left of 1 stays at rest on the jaw. A tongue without a posture sinks behind the lower teeth as the mouth opens wide.

| Posture | Place |
| --- | --- |
| `dental` | Tip between the rows of teeth, as in *thin* |
| `alveolar` | Tip on the ridge behind the upper teeth, as in *t*, *d*, *n* and *l* |
| `sibilant` | Blade just short of that ridge with the tip low, as in *s* |
| `postalveolar` | Blade raised behind the ridge, as in *sh* |
| `palatal` | Middle close to the hard palate, tip behind the lower teeth, as in *ee* |
| `velar` | Back on the soft palate, as in *k* and *g*, and to start a swallow |
| `retroflex` | Tip curled up and back towards the palate, as in some kinds of *r* |
| `click`, `click_dental` | Held at the back and at the tip, on the ridge or the teeth, with a hollow between, as in [clicks](speech.md#clicks) |
| `low` | Flat, level with the lower teeth and with the tip behind them, as in *ah* and a yawn |
| `back` | Drawn back and bunched, as in *oo* |
| `out` | Resting over the lower lip, beyond the teeth |

Where the tongue meets a tooth, the palate or the floor, it flattens against it. The sides of a raised tongue press against the upper teeth. The floor of the mouth comes up under a tip that rises.

## Gestures and treats

Use `createTongueMotion(human)` on an adult. Each call poses the figure, including the jaw and lips. Pass the rest of the pose as the last argument. The next ordinary `human.setPose(entry)` returns control to speech or an expression.

```js
import { createTongueMotion } from 'parametric-human/solvers/tongue';
import { createIceCream, createLollipop } from 'parametric-human/props/treats';

const tongue = createTongueMotion(figure);
tongue.pose({ protrusion: .85, sweep: -.6, curl: .5 });
tongue.gesture('upper', .45);

const cone = createIceCream({ color: '#ffc6af' });
scene.add(cone.root);
const taste = tongue.lick(cone, { hand: 'left' });
function drawTaste(phase) {
  taste(phase, { surfaceY: 0 });
  renderer.render(scene, camera);
}
drawTaste(.5);
cone.dispose();
```

| Call | Controls |
| --- | --- |
| `pose(controls, entry)` | `protrusion` from 0 (rest) to 1 (full reach). `sweep`, `elevation` and `curl` from −1 to 1. Positive moves left, raises the blade or turns the tip up. Choose `lip: 'upper'` or `'lower'` to slide along the fitted lip with `sweep`. |
| `gesture(name, phase, entry)` | `'playful'` sticks the tongue out, `'concentration'` holds it to one side, `'upper'` and `'lower'` sweep a lip. |
| `lick(item, { hand })` | Returns a function of `(phase, entry)`. Choose a treat, `'finger'` for the index tip or `'papercut'` for a closer look at the pad. The hand defaults to `'right'`. |

Advance phase from 0 to 1 for a complete reach, stroke and withdrawal. Prepare the grip once, then sample in any order. Keep the treat in the scene while using it. `createLollipop({ flat: true })` makes a disc and `createLollipop()` a ball. Both treats accept `radius` and `color`. Set `stickLength` and `stickRadius` for the lollipop or `coneHeight` for the waffle cone. Lengths are in metres.

For another surface, supply `target` instead of `lip`. Pass a world point as a `Vector3` or `[x, y, z]` in metres, or a function returning `{ point, normal }` after the head moves. The normal points out of a convex surface towards the tongue. Both `target` and `lip` default to full protrusion. An active pose returns the four joint positions and tip in `path`, with `tip` and the requested `target` in world coordinates. `error` measures tip-to-target distance in metres. A distant target stops the tip at the edge of its reach.

## Speech

`articulate(weights, expression)` blends the 15 mouth shapes that speech tools commonly name and returns `{ morphs, tongue }` for `setPose`. The optional second argument holds expression weights. Speech takes over how far they open or press the lips, and the rest of the face stays.

| Viseme | Sounds | Lips and jaw | Tongue |
| --- | --- | --- | --- |
| `sil` | silence | At rest | At rest |
| `PP` | p, b, m | `expr_lip_seal`, rolled in and pressed | At rest |
| `FF` | f, v | `expr_lip_tuck` | At rest |
| `TH` | th | Slightly open, lower lip down | `dental` |
| `DD` | t, d | Slightly open | `alveolar` |
| `kk` | k, g | Slightly open | `velar` |
| `CH` | ch, j, sh | `expr_lip_funnel` | `postalveolar` |
| `SS` | s, z | Teeth together, both lips drawn back from them | `sibilant` |
| `nn` | n, l | Slightly open | `alveolar` |
| `RR` | r | Lightly rounded | `retroflex` |
| `aa` | a | Wide open | `low` |
| `E` | e | Half open and spread | Partly `palatal` |
| `I` | ee | Nearly closed and spread | `palatal` |
| `O` | o | Half open and rounded | `back` |
| `U` | oo | Small and pushed forward | `back` |

With the [channel mixer](life.md), speech takes the mouth over from an emotion and hands it back. `undertone` is the share of a light smile that stays meanwhile, and [more stays of strong feelings](life.md#share-the-figure-between-layers):

```js
import { articulate, createChannelMixer, planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';

const plan = planFacialExpression('belly_laugh');
const mixer = createChannelMixer({ layers: { speech: { priority: 1, undertone: .2 } } });
mixer.claim('speech', { channels: ['mouth'], at: 1, until: 3 });

function draw(seconds) {
  const emotion = { morphs: sampleFacialExpression(plan, seconds).expressions };
  figure.setPose(mixer.mix(seconds, emotion, { speech: articulate({ TH: 1 }) }));
}
```

The weights are in [`articulation.mjs`](../src/solvers/articulation.mjs). For whole sentences, [lip-sync](speech.md) plans the mouth from timed sounds in any language.

For tools that send face-capture weights instead, these names correspond.

| Face capture | Here |
| --- | --- |
| `jawOpen` | `jaw_open` |
| `mouthClose` divided by `jawOpen` | `expr_lip_seal` |
| `mouthFunnel`, `mouthPucker` | `expr_lip_funnel`, `expr_lip_pucker` |
| `mouthRollLower`, `mouthRollUpper` | Their mean as `expr_lip_roll` |
| `mouthPressLeft`, `mouthPressRight` | Their mean as `expr_lip_press` |
| `mouthLowerDownLeft`, `mouthLowerDownRight` | Their mean as `expr_lower_lip_depress` |
| `mouthUpperUpLeft`, `mouthUpperUpRight` | `expr_upper_lip_raise_l`, `expr_upper_lip_raise_r` |
| `mouthSmileLeft`, `mouthSmileRight` | `expr_smile_social_l`, `expr_smile_social_r` |
| `mouthStretchLeft`, `mouthStretchRight` | Their mean as `expr_lip_stretch` |
| `cheekPuff` | `expr_cheek_puff_l` and `expr_cheek_puff_r` |
| `tongueOut` | `tongue: { out }` |

Mouth gestures of signed languages combine the same parts. Try puffed cheeks for something large, `expr_cheek_suck` for something thin, `expr_lip_seal` that opens into `aa`, or `tongue: { out: .6 }` with parted lips.

## Contact

After the weights are set, the runtime measures the lips of the posed figure at 17 places from corner to corner. It moves them by the smallest amount that keeps these rules.

- Lips lie in front of the teeth of both jaws.
- Closed lips overlap by a quarter of a millimetre, so nothing shows between them, and by almost a millimetre under a full `expr_lip_seal`. As moist lips do, they cling together until the gap reaches about one millimetre.
- A tucked lower lip rises or sinks until it touches the edges of the upper front teeth. Beside them the lips draw close.
- Rounded lips leave a small oval opening in the middle and stay together on both sides of it. An adult's draw in from the corners and gather in front of the teeth, which lie in the dark behind the opening.
- The tongue stays between the palate, the teeth and the floor.

`node scripts/mouth-contact.mjs <bases>` measures this on faces that mix every identity target at random, each wearing a random emotion while it speaks with a random jaw opening. On 80 faces from both bases:

| Contact | Median gap | Worst gap |
| --- | --- | --- |
| Lips in *p*, *b*, *m*, from three sides and at both levels of detail | Closed | Closed |
| Lower lip to upper teeth in *f*, *v* | 0.00 mm | 0.01 mm |
| Tongue to teeth, ridge or palate in *th*, *t*, *sh*, *ee* | 0.03 mm | 0.05 mm |
| Tongue to ridge or palate in *s*, *k* and curled *r* | 0.21 mm | 0.21 mm |

The lips enter the teeth by at most 0.41 mm. The tongue stays clear of them.

`figure.mouth` reports the result of the last pose: `jaw` in radians, `opening` and `bite` in millimetres and `contact`, the number of tongue vertices that press against something. `opening` is the largest distance between the lips on their inner side, next to the teeth. It is 0 when they are shut. Seen from the front the gap is smaller where the lips curl: about 5 mm of 7 in "ee", 3 of 5 in "oo", and 2 to 3 of 9 in *f* and *v*, where the upper teeth fill the rest.

## Teeth of one's own

The bases have an even row of healthy teeth. The `dentition` plugin gives an adult their own: a shade, a crowded or gapped row, a different bite, lost teeth, and what a dentist left behind.

```js
import { dentition } from 'parametric-human/mouth/dentition';

const figure = assembleHuman(base, { age: 58 }, { plugins: [dentition({
  shade: 'A3.5', crowding: .6, seed: 4,
  missing: [24], fillings: [{ tooth: 46, material: 'amalgam' }], retainer: 'lower',
})] });
```

Teeth have FDI numbers. The first digit is the quarter of the mouth: 1 upper right, 2 upper left, 3 lower left, 4 lower right, as the figure sees it. The second counts from the midline, 1 for a central incisor up to 7 for the second molar.

| Option | Meaning |
| --- | --- |
| `shade` | A tab of the VITA classical guide: `A1` to `A4` with `A3.5`, `B1` to `B4`, `C1` to `C4`, `D2` to `D4`. Canines come out a step darker and necks warmer |
| `warmth` | −1 to 1, greyer or more yellow than the shade |
| `age` | Years of wear: edges ground flat, fine cracks, gums drawn back. Without a `shade` the teeth yellow as well. Starts from the `age` of the recipe when `shade` or `warmth` is given |
| `crowding` | 0 to 1. Teeth turn and overlap, lower incisors most, and a canine stands out |
| `seed` | Which side is crowded, by how much each tooth turns, and small differences in colour |
| `gap` | Space between the upper central incisors in mm, up to 5 |
| `overbite` | How much further the upper front teeth cover the lower ones, in mm from −5 to 4. Below about −1 the bite stays open |
| `overjet` | How much further the upper front teeth stand in front, in mm from −6 to 5. From about −4 the lower ones stand in front |
| `rotate` | Degrees by tooth, such as `{ 12: 25 }`. Positive turns the side towards the midline to the lip |
| `shift` | By tooth: `out` to the lip, `along` away from the midline and `erupt` out of the gum in mm, `tip` away from the midline and `lean` to the lip in degrees |
| `missing` | Numbers of lost teeth. The gum closes to a low ridge |
| `fillings` | `{ tooth, material }`. `amalgam` lies in the chewing face of a premolar or molar. `composite` also mends a corner of a front tooth, slightly off its colour |
| `retainer` | `upper`, `lower` or `both`: a twisted wire bonded behind the front teeth |

Each tooth moves as one rigid piece about its neck and then slides along the arch until it touches its neighbour, so rows close up without teeth standing in each other. The gums follow, and the lips meet the teeth where they now are. The second level of detail takes over the shade, the places and the spaces, without fillings and retainers.

To place something on a tooth, `readCrowns(mesh, positions)` lists the 28 crowns of `Human_teeth` with their axes and sizes, and `faceOf(crown, across, high)` gives a point and its normal on the lip side.

## Anatomy

| Part | Size | Source |
| --- | --- | --- |
| 28 teeth | Crowns 5–11 mm wide and 7–11 mm tall, each tooth at its own size | Nelson, *Wheeler's Dental Anatomy, Physiology and Occlusion* |
| Dental arches | 59.6 mm upper and 53.5 mm lower across the buccal cusps of the second molars, along a beta curve | Braun et al., 1998, *Angle Orthodontist* 68:29–36 |
| Bite | Upper incisors 3.1 mm in front of the lower ones and overlapping by 0.8 mm at rest | Set for a slightly relaxed jaw |
| Palate | 20 mm deep at the first molars, with a midline seam and folds behind the incisors | Chosen to fit the arch |
| Tongue | 41 mm wide and 23 mm thick at the body, 55 mm from the first joint to the tip | Chosen to fill the lower arch |
| Joints | `jaw` under `head`, then `tongue_01` to `tongue_04` from root to tip | |

The male teeth are 5% larger. Every part follows the [identity targets](../CONTRACT.md#morph-targets) of the head by one shared transform, so the bite stays aligned on narrow, wide, young and old faces.

Lips change from matte skin at the outer border to a wet inner edge, with fine vertical furrows between. Light inside the mouth comes from the front and falls off with the opening between the lips. In the depth a dark red is left, as from light through the cheeks. The colour of the inner cheeks does not depend on the skin tone.

## Detail

| Version | Used for | Smallest feature |
| --- | --- | --- |
| Merged mouth, 978 triangles, one draw, colour per vertex | LOD1 and `plain` skin | Single teeth, 5 mm |
| Separate teeth, gums, tongue and throat with 512 px maps, 16,800 triangles | Bases of 2048 px, LOD0 | Gum margins and papillae, 0.3 mm |
| Same parts with finer meshes and 1024 px maps | Bases of 4096 px, LOD0 | Enamel lines and stippled gums, 0.15 mm |
| Light scattering in enamel and mucosa under a film of saliva, as OpenPBR parameters in `mesh.userData.film` | Offline rendering | |

The lips meet and the jaw, tongue and teeth move at every level.

## Braces

The `braces` plugin puts fixed orthodontic braces on an adult's teeth: a twin bracket on every tooth up to the second premolars, rings on the first molars, an archwire through the slots and a tie round each bracket.

```js
import { assembleHuman } from 'parametric-human';
import { braces } from 'parametric-human/mouth/braces';

const figure = assembleHuman(base, recipe, {
  plugins: [braces({ ties: ['#d8307a', '#2f7fd0'], elastics: 'class2' })],
});
figure.setPose({ morphs: { expr_smile_duchenne: 1, jaw_open: .1 } });
```

| Option | Values | Default |
| --- | --- | --- |
| `jaws` | `both`, `upper`, `lower` | `both` |
| `brackets` | `metal`, `ceramic` | `metal` |
| `ties` | `#rrggbb` for elastic rings, a list of colours that repeats along each row, `clear` or `steel` for twisted wire | Grey rings, or clear ones on ceramic |
| `wire` | `niti` (round, 0.41 mm), `steel` (rectangular, 0.48 × 0.64 mm), `tooth` (round, 0.36 mm, pale coating) | `niti`, or `tooth` on ceramic |
| `bands` | `true` for steel rings round the first molars, `false` for bonded tubes | `true` |
| `elastics` | `class2` runs from the upper canines to the lower first molars, `class3` from the lower canines to the upper ones | None |

Brackets sit 4 to 5 mm from the biting edge and stand about 1.5 mm off the enamel. They follow the crowns of the fitted face, and the wire bends where a tooth stands out of line. The lower part moves with the jaw, and the lips close over the braces. They show on LOD0 only.

With [`dentition`](#teeth-of-ones-own) as well, list it first: `plugins: [dentition({ missing: [14] }), braces()]`. The brackets then go on the teeth as it left them, and none on a lost one.

## Mouth aperture frame

`parametric-human/mouth/aperture` provides a standardized measurement and driving frame for everyday eating, drinking (straw, cup, spoon), speech, wind-instrument embouchure (flute, trumpet), and dental or medical exams. It reads and drives standard expression weights cleanly on both adults and clothed minors without touching adult-only skin layers.

```js
import { createMouthAperture } from 'parametric-human/mouth/aperture';

const aperture = createMouthAperture(figure);
const exam = aperture.drive({ preset: 'dental_exam' });
const straw = aperture.drive({ preset: 'sip_straw' });
const site = aperture.siteFrame();
```

| Export | Purpose |
| --- | --- |
| `measureMouthAperture(figure)` | Returns `frame` (world) and `localFrame` (head-local) with `origin`, `left`, `up`, `outward`, `entry` (`-outward`), `quaternion`, and `matrix`, plus `opening` (`height`, `width`, `radius`, `equivalentRadius`, `area`, `jawAngle`, lip/corner points), `seal`, and `cheek` distension |
| `aperturePose(request)` | Pure pose-entry builder accepting `preset`, `radius`, `height`, `jawAngle`, `seal`, `rounding`, `spread`, `press`, `cheekDistension` (`[-1, 1]` or `{ left, right }`), `side`, `swallow`, and `tongue` |
| `driveMouthAperture(figure, request, options?)` | Applies the pose and runs a short closed-loop calibration against the live lip opening when `radius` or `height` is given |
| `createMouthAperture(figure, options?)` | Controller exposing `measure()`, `pose()`, `drive()`, and `siteFrame()` for docking |
| `APERTURE_PRESETS` | Everyday presets: `rest`, `sip_straw`, `sip_cup`, `spoon`, `bite`, `speech_open`, `speech_round`, `flute`, `trumpet`, `dental_exam` |
