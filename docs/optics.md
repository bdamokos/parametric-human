# Eyes, lids and brows

`pupilSize` is the share of the visible iris that the pupil fills, as seen from the front. Both the recipe and pose accept 0.15–0.85 inclusive. A pose overrides the recipe (default 0.36, as in a lit room) for one frame. Read `figure.state.pupilSize` for the current ratio.

```js
import { assembleHuman } from 'parametric-human';

const figure = assembleHuman(base, {
  level: 'preview',
  irisHex: '#395644',
  pupilSize: 0.38,
  pose: { pupilSize: 0.52 },
});

figure.setPose({ gaze: [0.34, 1.56, 1.1], pupilSize: 0.67 });
figure.setPose({ eyes: { pitch: 16 } }); // returns to 0.38
```

Both eyes share `pupilSize` but aim independently. Dilation compresses the pigment inside a fixed iris boundary. For a light response, supply the ratio each frame.

`irisHex` sets the hue. Its lightness and purity are brought into the range of living irises, so a vivid swatch still gives a believable eye. Dark irises keep their fibres, and light ones get a brown ring round the pupil. An iris is palest near the pupil and ends in a soft dark ring where the white slides over it.

## Brows

`brows: { color, density, sweep, strays }` sets the colour of the brows and how full they are, from 0.4 to 1.6. The default density is 1. Without a `color`, the hairs are dark brown with a third of the hair colour. With [`age`](ageing.md) they turn grey a few years after the head.

The hairs stand up beside the nose. Further out the lower ones lean up and the upper ones down until they meet, and at the tail they lie flat. `sweep` from 0 to 1 brushes them up, and from 0 to -1 lays them along the arch. `strays` from 0 to 1 lets short single hairs grow around a brow that nobody plucks, most of them below the arch. Both default to 0. They show from the `layered` level of the eyes up.

```js
assembleHuman(base, { hair: { id: 'short', color: '#cfccc6' }, brows: { color: '#8f857d', density: 1.2 } });
```

## What an eye looks at

People do not look along the axis of the pupil. The line of sight runs from it towards the nose by angle kappa, on average 5.0 ± 1.4° in [977 adults](https://pmc.ncbi.nlm.nih.gov/articles/PMC4341357). Both eyes here use 4.5° (`contract.pose.kappa`), so someone who looks into the camera has pupils that point slightly past it on either side.

Everything that aims the eyes means the line of sight: a `gaze` target, `eyes: { yaw, pitch }`, the rotation limits and the angles in `figure.state.gaze`. Zero angles, or a pose without gaze, look straight ahead into the distance. To point both pupils at something instead, turn the `eye_l` and `eye_r` bones, whose local +Y is the axis of the pupil.

## One eye for every renderer

[`anatomy.mjs`](../src/optics/anatomy.mjs) describes the eye in closed form: a scleral sphere of 12 mm radius, a corneal dome of 7.8 mm on a limbus 11.5 mm across, and a shallow iris 3.2 mm below the corneal apex. The live shader, the lid solver, the tear film and the layers for offline renderers all evaluate that surface.

In WebGL the eye is a single opaque mesh. Its shader bends the view ray at the cornea, follows it to the iris and lights what it finds there, including the light that the cornea gathers on the far side of the iris. The pupil shifts and narrows as it does behind a real cornea when the eye turns away. The eye needs no transmission pass, so nothing else in the scene is drawn twice.

| Setting | What you see |
| --- | --- |
| `painted` eyes, or LOD1 | Painted iris and pupil on the bulging globe, behind the same lids. Textured figures keep a brow card at LOD1 |
| `layered` | Refracting cornea, iris fibres, limbus and vessels, the lining of the lids with the caruncle and the tear film, individual lashes in small tufts and 280 hairs in each brow |
| `fine` | A quarter more lashes and 460 hairs in each brow |

## Lids

An opening is an almond: it is tallest over the inner edge of the iris and less than half as tall a tenth of the way from either corner. The upper lid makes most of the arch, highest towards the nose, and the lower lid hangs lowest towards the temple. Lashes grow all along the margin in tufts of two to eight, each with its own curl. The hairs of a brow stand up at its head, lie flat along the arch and thin out one by one at the tail.

The lids slide on the turning eye at every [level](levels.md). The upper lid follows vertical gaze, the lower lid follows less, and the bulge of the cornea lifts the lid that covers it. A blink closes in a tenth of a second, stays shut for about a twentieth and opens more slowly, the last half millimetre slowest of all ([Kwon and others 2013](https://doi.org/10.1098/rsif.2013.0227)). Blinks meet at one line, whatever else the face does: as a lid closes, the pull of a raised lid lets go. On the way down the upper margin stays arched over the cornea. At rest it stands 3.5 mm above the middle of the pupil and covers the top 2 mm of the iris. The result depends on the pose alone, so the same pose always gives the same lids.

The blinks of [idle life](life.md) close in 0.10 s, stay shut for 0.02 s and open in 0.22 s. High-speed film of 25 people shows the same order of closing, closed and opening, and then a late part of the opening that the figure leaves out ([Kwon and others 2013](https://doi.org/10.1098/rsif.2013.0227), blinks on request).

Only the level on display is solved. The first pose after `setLOD(0)` brings the lashes, the lining and the tears up to date.

[The lid tests](../tests/lid-contact.test.mjs) combine four blink phases with seven stacks of expressions and nine gaze directions at the limits of the eye. They cover both LODs, the `live` and `preview` levels, and three builds. A second test looks at the face from the front while expressions pull at the lids, on the default face, on two narrow ones and on the tallest figure. These are the limits, per eye:

| | LOD0 | LOD1 |
| --- | --- | --- |
| Lid inside the eye | None | None while open. The hidden back of a closing lid may sink in |
| Overlap of the two margins | 0.25 mm, 0.7 mm near a corner | 1.5 mm |
| Eyeball in view at a full blink | 0.5 mm² | 1 mm² |
| Back of a lid in view, from half a blink | 3 mm² | 3 mm² |

`figure.updateOptics(entry, binocular)` moves lids, lashes and pupils for a face that is driven outside `setPose`. Leave `binocular` out and the eyes turn as the entry says. `figure.look({ eyes, gaze })` aims the eyes of a posed figure and returns the angles as `gaze`.

## Brows and cheeks

| Target | Muscles (FACS) | What moves |
| --- | --- | --- |
| `expr_inner_brow_raise` | Inner frontalis (AU1) | Inner ends of the brows and the middle of the forehead |
| `expr_brow_raise` | Outer frontalis (AU2) | Arch and tail of the brows. The inner ends follow by less than half |
| `expr_brow_furrow` | Corrugator (AU4) | Brows down and together |
| `expr_smile_duchenne` | Zygomaticus and orbicularis (AU12 + AU6) | Corners of the mouth, cheeks and lower lids |

Use both raises together for surprise or interest. The inner raise alone looks sad or worried, and the outer raise alone sceptical. Skin slides over the forehead as the brows rise. In a full felt smile the lower lid straightens and rises over the edge of the iris, and the upper lid stays where it is. However many targets pull at it, the lower lid closes at most 54% of the opening.

## Eyes that differ

`eyeConditions` is a plugin for adults. Everything in it is optional, and left and right are the figure's own.

```js
import { eyeConditions } from 'parametric-human/eyes/conditions';

const figure = assembleHuman(base, { irisHex: '#5b7f9c' }, {
  plugins: [eyeConditions({
    heterochromia: { eye: 'l', irisHex: '#5a3a1c', sector: { at: 200, width: 75 } },
    ptosis: { eye: 'r', amount: 0.4 },
    circles: 0.6,
  })],
});
```

| Option | What you see |
| --- | --- |
| `heterochromia: { eye, irisHex, sector }` | One iris in another colour. With `sector: { at, width }` only a part of it, in degrees clockwise from the top as you face the figure. Its border follows the fibres |
| `strabismus: { eye, yaw, pitch }` | One eye turned away by up to 25° sideways and 15° up or down. Yaw is positive to the figure's left and pitch downwards, as for every gaze. The other eye still meets its target |
| `ptosis: { eye, amount }` | An upper lid that hangs lower, by 5 mm at 1. The brow above it lifts a little. The lid still blinks shut |
| `cataract: { l, r }` | A clouded lens behind the pupil: a dull brown haze in the depth at 0.3, a grey-white cloud at 1. One number clouds both |
| `bloodshot` | Red eyes, as one number or `{ l, r }`: an uneven pink wash with more and fuller vessels, strongest in the corners, redder rims and lids that are pink and a little swollen |
| `circles` | Dark skin under both eyes, strongest beside the nose. Violet on fair skin, brown on dark skin |

Every amount runs from 0 to 1. The left eye turns in towards the nose with a negative yaw, the right eye with a positive one.

`redden(figure)` from the same module changes the redness of a living figure. `set(l, r)` takes both amounts at any time, and `dispose()` lets go. Several callers can use it at once, and the strongest shows.

```js
import { redden } from 'parametric-human/eyes/conditions';

const red = redden(figure);
red.set(0.6);
```

The colours of the iris, a clouded lens and red eyes also appear in exported files and in the layers for offline renderers. Dark circles show in the live view alone. Painted eyes show a second iris colour and a cataract, without sectors or vessels.

## Rendering offline

Parts of the eye bring their own meshes for renderers that trace light. `mesh.userData.film.meshes()` returns them for the current pose, and `mesh.userData.film.hidden` tells that they replace the live mesh. [`describeFigure`](offline.md) reads every surface of a figure in this way.

| Material | Renderer treatment |
| --- | --- |
| `Human_cornea` | Clear glass, IOR 1.3375, which stands in for the front and back of the cornea. Let lamps through it |
| `Human_sclera` | Colour map with an alpha edge at the limbus. Slight subsurface scattering, no shine of its own |
| `Human_iris` | Colour map times vertex colours, with a normal map and 0.12 mm of displacement |
| `Human_pupil` | Black |
| `Human_waterline` | Moist lining. Vertex colours with alpha |
| `Human_tear` | Water, IOR 1.3375, no shadow |
| `Human_lash_fibres`, `Human_brow_fibres` | Opaque tapered hairs with vertex colours |
| `Human_eyes` | The painted globe of `low` and LOD1 |

At other levels traverse the visible meshes as usual. Use `getVertexPosition` followed by `matrixWorld` for both rigid and skinned surfaces.

A small, low frontal light puts a catchlight under the upper lid. `figure.dispose()` releases the generated geometry, materials and maps.
