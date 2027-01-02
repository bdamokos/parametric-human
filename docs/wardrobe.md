# Dressing a figure

Give `assembleHuman` a list of IDs or objects with an `id`. Set `color` and, on pieces with contrast details, `trim` using Three.js colours. With a `color` alone, the trim is a darker or lighter tone of it, and jeans keep their gold thread. Use `surfaceY` to ground the soles.

```js
import { assembleHuman } from 'parametric-human';

const figure = assembleHuman(base, {
  level: 'preview',
  wardrobe: [
    { id: 'oxford_shirt', color: '#f1ebdd', buttoned: false },
    { id: 'blazer', color: '#3e5367', trim: '#2c4052' },
    { id: 'pleated_trousers', break: 'half' },
    'derby',
  ],
  pose: { surfaceY: 0 },
});
```

## Choosing pieces

Each slot takes one item. A dress occupies both `top` and `bottom`. Try `['wrap_dress', 'evening_pump']` or `['rib_turtleneck', 'a_line_skirt', 'chelsea_boot']`.

| Group | Slot | IDs |
| --- | --- | --- |
| Shirts and tops | `top` | `contrast_v_neck`, `henley`, `pique_polo`, `oxford_shirt`, `pintuck_blouse`, `camp_shirt`, `magnetic_shirt`, `western_shirt`, `breton` |
| Knitwear and sport | `top` | `cable_sweater`, `rib_turtleneck`, `cardigan`, `hoodie`, `varsity_sweatshirt`, `track_top`, `athletic_jersey` |
| Outerwear | `outerwear` | `blazer`, `peacoat`, `denim_jacket`, `bomber_jacket`, `field_jacket`, `biker_jacket`, `puffer_jacket` |
| Trousers and shorts | `bottom` | `jeans`, `pleated_trousers`, `chinos`, `seated_trousers`, `wide_leg_trousers`, `joggers`, `cargo_pants`, `bermuda_shorts`, `track_shorts` |
| Skirts | `bottom` | `pencil_skirt`, `pleated_skirt`, `a_line_skirt`, `maxi_skirt` |
| Dresses | `top` + `bottom` | `wrap_dress`, `shirt_dress`, `shift_dress` |
| Footwear | `feet` | `court_sneaker`, `runner`, `derby`, `penny_loafer`, `chelsea_boot`, `hiking_boot`, `high_top`, `block_heel` |
| Evening wear | `outerwear` | `dinner_jacket` |
| Evening wear | `bottom` | `dinner_trousers` |
| Evening wear | `feet` | `oxford_shoes`, `evening_pump` |

Fastened outerwear replaces the covered upper garment in either recipe order. A skirt stays visible under a coat, including the skirt of a dress and the lower part of a `kurta`. The blazer has an Oxford insert. Pair it with `oxford_shirt` to control the colour of the visible shirt and cuffs. The peacoat uses a ribbed insert unless you specify an Oxford, which stays fastened under the storm collar. Other tops under these coats have no effect on the insert.

The Oxford collar defaults to fastened on its own and open under a blazer. In either case, set `buttoned` to `true` or `false` on the Oxford to choose the collar position at assembly. The stand, folded points, placket and button change position together. The fitted blazer has a single waist button, a high-hip hem and one rear vent. The [straight cut](#fitted-or-straight) has a longer skirt and paired vents.

For black tie, combine `['dinner_jacket', 'dinner_trousers', 'oxford_shoes']`. The jacket includes its pleated shirt front, bow tie, silk shawl collar and cuff details. The trousers have side adjusters and a satin braid down each leg.

### Open fronts

Set `open` on a piece that fastens in front to wear it over a top. With `true` or `1` both fronts hang from the shoulders and the clothes beneath show between them. A smaller share undoes the zip or the buttons that far down from the throat, and the front stays shut below.

```js
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';

enableWardrobeStyling();
const loose = ['basic_top', { id: 'hoodie', open: true }, 'jeans'];         // both fronts hang
const unzipped = ['breton', { id: 'puffer_jacket', open: 0.4 }, 'chinos'];  // open over the chest
```

| Piece | Values of `open` |
| --- | --- |
| `denim_jacket`, `bomber_jacket`, `field_jacket`, `puffer_jacket` | A share from 0 to 1, `true` or `false` |
| `cardigan`, `hoodie`, `track_top` | The same. Open, they take the `outerwear` slot, so that the top beneath keeps its own |
| `peacoat` | `true` or `false` |

An open piece needs a garment in the `top` slot. A hoodie worn open has a zip in front, and the bands of an open cardigan run up to the collarbones. Two hands can [do it up](habits.md). The top below lies flat where the coat covers it. The fronts follow the body's motion after assembly.

### Dressing for a seated pose

Import `registerAdaptive` from `parametric-human/wardrobe/adaptive` and call it once to add the three garments to the library. Then try `['magnetic_shirt', 'seated_trousers', 'derby']` in a chair or [wheelchair](wheelchair.md). Each piece also fits a standing figure.

| ID | Cut and options |
| --- | --- |
| `seated_trousers` | A high back, dipped front and plain seat. Darts make room at the knees and the longer legs cover the ankles. Pull loops sit at both hips, the side zip has a long tab and the pocket opens on top of the right thigh. |
| `magnetic_shirt` | A soft collar, roomy armholes and a shorter hem in front. Hidden magnets hold the front closed. Set `buttons: true` to sew decorative buttons onto the plain placket. |
| `easy_jacket` | A fleece jacket for adults that goes on sitting down. Two zips run from the hem to the top of the collar, so the whole front comes away. Loops on the sliders take a finger or a hook, the pockets sit above the lap and the short hem stays off the seat. `trim` colours the tape, cuffs and loops. The zips stay closed. With `closure: 'magnets'` it opens down the middle instead, under a flap with magnets inside. |

```js
import { registerAdaptive } from 'parametric-human/wardrobe/adaptive';

registerAdaptive();
const outdoors = ['long_sleeve', { id: 'easy_jacket', color: '#6b4a5e' }, 'seated_trousers', 'derby'];
```

### Robe, tunic and shalwar

A robe of the Arabian Peninsula and a tunic and trousers of South Asia, for adults. Import `registerCultural` from `parametric-human/wardrobe/cultural` and call it once to add them to the library.

| ID | Slot | Details |
| --- | --- | --- |
| `thobe` | `top` + `bottom` | An ankle-length robe, cut in one from the shoulder, with a band collar, a buttoned placket and a chest pocket. This is a form with a collar, [as in Saudi Arabia, Kuwait or Qatar](https://www.esquireme.com/news/40562-why-do-arabs-wear-a-kandora). The robes of [Oman and the Emirates](https://gulfnews.com/photos/lifestyle/gulf-what-differentiates-the-dishdasha-from-the-kandora-1.1601284787970) have none, and a tassel instead |
| `kurta` | `top` | A tunic to the knee with a striped band collar and placket and a slit at each side |
| `shalwar` | `bottom` | Full trousers gathered at the waist that taper to a plain cuff |

```js
import { registerHeadwraps } from 'parametric-human/accessories/headwear';
import { registerCultural } from 'parametric-human/wardrobe/cultural';

registerCultural();
registerHeadwraps();
assembleHuman(base, { wardrobe: ['thobe', 'penny_loafer'], accessories: ['kufi'] });
assembleHuman(base, { wardrobe: [{ id: 'kurta', color: '#6d3240', trim: '#d9b36a' }, 'shalwar', 'derby'] });
```

All three hang straight unless you set `cut: 'fitted'`. The `kurta` also goes over `jeans` or `chinos`. The [caps and wraps](accessories.md#hats) are accessories: `kufi`, `kippah`, `turban` and `hijab`.

The abaya, the kilt, the kimono, the sari and a cape for wheelchair users have [a page of their own](world-dress.md).

### Fitted or straight

How a garment is cut is separate from the body in it. Every piece except shoes takes `cut: 'fitted'` or `'straight'`, on either base:

```js
import { loadHuman } from 'parametric-human/node';

const female = await loadHuman('build/female_base.glb'), male = await loadHuman('build/male_base.glb');
assembleHuman(female, { wardrobe: [{ id: 'blazer', cut: 'straight' }, { id: 'pleated_trousers', cut: 'straight' }, 'derby'] });
assembleHuman(male, { wardrobe: [{ id: 'shift_dress', cut: 'fitted' }, 'penny_loafer'] });
```

| | `fitted` | `straight` |
| --- | --- | --- |
| Tops, shirts, knitwear, jackets | Taken in at the waist | Falls from the chest to the hip |
| `blazer` | One button, short skirt, one vent | Longer skirt, paired vents |
| Trousers | Follows the calf | Keeps the width of the thigh down to the hem |
| Skirts | Close over the hip. `pencil_skirt` narrows to the hem | Falls from the hip with little or no flare |
| Dresses | Both parts as above | `shift_dress` hangs clear of the waist. `shirt_dress` and `wrap_dress` stay belted |
| Buttoned fronts | Right over left | Left over right |

Jeans and cargo trousers close left over right in both cuts. The foundation pieces are cut close to the skin, so `fitted` leaves them as they are.

Leave `cut` out for the usual shape of a piece. The blazer, the jerseys and the side on which a front closes then follow the base: fitted on the female one, straight on the male one. An `oxford_shirt` with a `cut` is tailored on the figure and not [the one sewn for the body](#the-shirt-sewn-for-the-body). [`presentation`](anthropometry.md#sex-and-gender) sets the cut for sampled people.

### Over a pregnant belly

With [`pregnancy`](../CONTRACT.md) in the recipe, clothes get room for the belly by themselves. Set `maternity` on a garment to choose how it is worn. Without a pregnancy it changes nothing.

| Garments | `maternity` | By default |
| --- | --- | --- |
| Trousers, shorts and skirts | `'under_bump'` dips the waistband below the belly, `'over_bump'` adds a knitted panel over it | `'under_bump'`, from 22 weeks `'over_bump'` |
| Tops and dresses | `'ruched'` gathers the side seams, `'relaxed'` falls looser, `'empire'` falls from above the belly | Depends on the cut |
| Outerwear and `cardigan` | `'open'` parts the fronts over the belly and shows the top beneath, `'relaxed'` keeps them closed with more room | `'relaxed'`, from 24 weeks `'open'` |

`'none'` keeps the usual cut, still clear of the belly. `jacket` and `dinner_jacket` stay closed. A coat parted this way takes the colour of the top or dress in the recipe for what it shows. [`open`](#open-fronts) above zero throws a `RangeError` over a belly, and `open: false` keeps the fronts closed. From 18 weeks the waist seam of `shift_dress` lies above the belly. The [sewn `oxford_shirt`](#the-shirt-sewn-for-the-body) is laid over the belly with more width and a longer front. With `'ruched'` or `'empire'` the figure wears the shirt drawn on the body instead.

### Foundation pieces

| ID | Slot | Cut and options |
| --- | --- | --- |
| `basic_top` | `top` | Short sleeves. `sleeve` is the fraction of the upper arm covered, default 0.74 |
| `basic_shorts` | `bottom` | `leg` is the fraction of the thigh covered, default 0.6 |
| `long_sleeve` | `top` | Crew neck with contrast cuffs, collar and hem. Accepts `trim` |
| `trousers` | `bottom` | Tapered legs with ankle cuffs and waistband. Accepts `trim` |
| `jacket` | `outerwear` | Zipped front and raised collar. Accepts `trim` |
| `shoes` | `feet` | Lace-up trainers. Accepts `trim` |

Both `sleeve` and `leg` must be greater than 0.2 and at most 1.

## Fit and movement

The torso patterns use cross-sections of the fitted body. An internal support form lifts and smooths the female bust. Heavier fabrics bridge the chest and waist with more ease. The buttoned fronts overlap in opposite directions in the two [cuts](#fitted-or-straight). Shirts, polos, jerseys and knits hang over the waistband. `pintuck_blouse` and `western_shirt` are tucked in. Set `tuck`, `sleeves`, `collar`, `cuff` or `wear` to [style how a garment is worn](styling.md). Tailored trousers and skirts hang from the waist. Long trousers shorten at the ankle for high-tops and boots.

The trouser **break** is the fold above the shoe. Choose `break: 'none'` for a clean fall, `'half'` for a shallow crease or `'single'` for a fuller fold. Jeans and seated trousers default to `'single'`. Chinos, cargo pants and pleated, wide-leg and dinner trousers default to `'half'`. The lower leg is simulated as a shell of cloth over the fitted shoe and the calf, so the fold forms where the leather stops it, and the cloth rests on the calf when the shin leans or lies behind a walking, running or kneeling person. Shorts and elastic jogger cuffs have no break option.

On a sitter the front of trousers and shorts leaves the waistband, settles on the thighs and dips between them to the fork. The side seam turns forward round the hip joint with the pockets beside it. Long legs lie on the kneecap and fall straight from there, also on somebody who climbs stairs. The hem of shorts stays on the thigh. The shape follows the angles of the hips and knees and the size of the body, on a chair, a sofa or a bar stool and in a squat.

Call `enableSeatedFolds` from `parametric-human/wardrobe/seated-folds` before assembling the figure to fit skirts, trousers and the hems of tops over crossed legs and to add wrinkles across the groin, over the lap and in the hollow of the knee. Denim and shorts fold less deeply than chinos. The folds rise with the hip and knee angles and clear on standing. The front of a simulated Oxford shirt folds into the crease of the lap when a sitter leans forward. A long coat keeps the lap flat beneath it. The folds were baked by simulating seated chinos in `scripts/bake-lap-folds.mjs`.

Shoes bend over the ball of the foot. As the heel comes up, the sole rolls off the floor in an arc and the vamp stays full over it, in a step and on somebody who kneels or squats on the toes. The heel of the shoe and the toe cap keep their shape. The shoe follows its toes by itself, also where a solver or your own code only turns the joints. The toes bend back by about 30° as the foot leaves the floor. [Measured](https://doi.org/10.3390/proceedings2060275) in a flexible trail shoe: 28°. In the firm soles of `hiking_boot` and `work_boot` they bend by 22°, and the boot rolls on over its tip. Measured: 22° in a light hiking shoe and 16° in a hiking boot. No study of work boots was found, so theirs follow the hiking boot. The evening pump folds at the joint of the toes, and so do shoes in `plain` cloth.

Call `enableFootwearResponse` from `parametric-human/wardrobe/footwear` before assembling the figure to add creases and foam. The vamp creases along the oblique metatarsal line — sharper on calfskin dress shoes and boots, softer on canvas and knit sneakers. Lace stays and reinforced, rubber or steel toe caps stay firm. Cushioned midsoles (`court_sneaker`, `runner`, `hiking_boot`, `high_top`, `work_boot` and `shoes`) swell by up to 4.2 mm where they leave the ground, and bulge under a grounded heel or ball and all round on a foot that carries the whole body. Under both feet of somebody who stands a shoe keeps its cut. The evening pump has no creases.

With `cloth: 'woven'` or better the patterns use seeded textile swatches with grain, relief and roughness. `plain` cloth uses simple materials. Shoes share one fitted mesh across both LODs.

### What the cloth model simulates

The A-line and maxi skirts hang from a fixed waist seam. Their rolled hems carry the mass of an extra 22 mm of facing plus the cloth around the turn. Close-fitting jersey panels have a second fixed edge at the waist. Each panel settles under gravity once during assembly, before the detailed trim and skin weights are attached. A coarse mesh carries the displacement to the finer pattern, so the weave and stitches move with it.

The solver uses [extended position-based dynamics](https://mmacklin.com/xpbd.pdf) with [short time steps](https://mmacklin.com/smallsteps.pdf) of 1/240 second. Edges resist stretching along the warp and weft. More compliant diagonals allow shear. Hinges resist changes in fold angle. A local support plane prevents inward travel at each free sample. Following the [position-based friction model](https://mmacklin.com/uppfrta_preprint.pdf#page=7), contact limits tangential slip in proportion to the correction along the normal.

Fabric controls both the finish and the mechanics. For example, the linen hangs with less bending resistance than the canvas. The [material presets](../src/wardrobe/cloth-settle.mjs) are estimates. Predicting how a particular bolt of fabric will hang would require [measurements of bending and stretching](https://jamesobrien.com/papers/Wang-DDE-2011-08/index.html).

The Oxford, camp and western shirts, cardigan, denim and field jackets, wide-leg trousers, cargo trousers and rear of the jeans have open pocket bags with sewn returns. Other welt and flap details can be decorative. Pocket openings follow the fabric during posing. Loose objects in the bags are not simulated.

The front pockets of jeans, chinos, pleated and cargo trousers, joggers and Bermuda shorts, the side pockets of the peacoat and blazer and the pouch of the hoodie take [the wearer’s hands](solvers.md#hands-in-pockets). They open when a hand goes in and lie flat otherwise.

### The shirt sewn for the body

Each base brings an Oxford shirt with it. Its flat pattern was cut to measure, sewn together piece by piece and simulated on the standing body, so it hangs from the shoulders with the folds that its seams, collar and buttons give it. `oxford_shirt` wears it buttoned at the levels `live`, `preview`, `still` and `film`. A few steps move it with the joints: the armhole lifts the side when an arm goes up, the elbow gathers the sleeve in its crook, a bent hand pushes its cuff up, and the hem rests on the trousers, rides up on the wrist of a hand in a pocket and goes under the thighs of someone seated.

The shirt was cut for the plain body. On every other build, age or set of proportions it is refitted once, while the figure is made: its threads get the length that the pattern would give them on that body, and it stays clear of the skin and the trousers. Its folds stay those of the plain body. This takes about a tenth of a second, in steps that `prepareHuman` spreads over the frames of a page.

It lies in a scene named `clothes` beside the figure in the GLB, so other viewers show the figure without it. Pass the whole result of `loadHuman` or `GLTFLoader` to `assembleHuman`. With `gltf.scene` alone, with an open collar or a `cut`, over a watch and at the level `crowd`, the Oxford is tailored on the figure like the other shirts. A coat draws its own shirt front and cuffs.

### Animation

For continuous movement, [step a garment controller after posing](drape.md#animate-fitted-clothing). Ordinary `setPose` calls remain repeatable. When standing, walking or sitting, leave the shoulder, elbow and wrist controls unset on either side to let that arm [rest against the clothes, hips or lap](solvers.md#free-arms) automatically. Check the clearance yourself when posing an arm explicitly. Compressed layers can overlap at the belt and behind a bent knee.

### Fitting a custom mesh

[`cutGarment`](../CONTRACT.md#garments) fits a cut to each body LOD. At the waist the cuts share edge weights. `ease` adds room between seams before smoothing, in metres (default 0). The result includes `depth` per body vertex and `inset` per garment vertex.

Use `fittedPositions` to measure the wearer, `transferSkin` to interpolate weights and `bindGarment` to include the mesh in support measurements. At a deeply bent knee a bound garment also follows the flesh below it: in full up to 2 cm over the skin, less up to 5 cm. With an arm raised it follows the shape of the shoulder in the same way, from the next pose on. It does so on a copy, so your geometry stays as it is. The first pose with a raised arm fits the garment, which takes a few hundred milliseconds for a detailed jacket: set such a pose once while your page loads, after `hideCovered`, and it will not show later. `hideCovered` removes fully covered triangles from the figure’s index. At hems, pass `{ tuck: i => metres }` as its third argument to move covered vertices inward along their normals. Subsequent garments still fit to the original surface. Disposal restores the body geometry.

## Checking the fit

Set `HUMAN_BASES` to the directory containing the adult base GLBs. The full catalog test pairs pieces into outfits and checks both LODs at all builds and statures. It tests a standing pose, a seated pose (100° hip flexion, 8° hip abduction and 110° knee flexion) and an overhead reach (170° shoulder raise). Use `WARDROBE_FILTER` with an ID regular expression for a smaller selection.

```sh
HUMAN_BASES=build node --test tests/wardrobe.test.mjs
HUMAN_BASES=build HUMAN_SWEEP=all node --test tests/wardrobe-catalog.test.mjs
HUMAN_BASES=build WARDROBE_LOOKS=. node --test tests/wardrobe-studio.test.mjs
```

## Rendering the catalog

Run from the repository root with the GLBs in `build` or `HUMAN_BASES`. Use Blender with Cycles, ImageMagick 7 and DejaVu Sans and Sans Mono. Set `PLATE_DEVICE` to a Cycles backend such as `OPTIX` for GPU rendering. The first pair of commands captures the clothing alone and the complete outfits. The last two produce matching numbered PNG and WebP sheets, `catalog.json` and the recipes in `worn-outfits.json`.

```sh
node scripts/studio/wardrobe-capture.mjs build/items
node scripts/studio/wardrobe-worn-capture.mjs build/outfits
blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
  -P scripts/studio/wardrobe-worn-light.py -P scripts/studio/wardrobe-render.py -- build/items
blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
  -P scripts/studio/wardrobe-worn-light.py -P scripts/studio/wardrobe-render.py -- build/outfits
node scripts/studio/wardrobe-plates.mjs build/items build/lookbook
node scripts/studio/wardrobe-worn-plates.mjs build/outfits build/lookbook
```

For a closer look at the blazer, hoodie, wrap dress and dinner jacket, capture both camera angles in one pass. Each close-up uses the same pose as its full-length view. The textile studies include the same collar open and fastened, plus four pocket constructions. Cycles adds individual loose fibres to close views of the cloth.

```sh
node scripts/studio/wardrobe-worn-capture.mjs build/details --hero
node scripts/studio/wardrobe-worn-capture.mjs build/studies --study
PLATE_SAMPLES=112 blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
  -P scripts/studio/wardrobe-worn-light.py -P scripts/studio/wardrobe-render.py -- build/details
blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
  -P scripts/studio/wardrobe-worn-light.py -P scripts/studio/wardrobe-render.py -- build/studies
node scripts/studio/wardrobe-details.mjs build/details build/lookbook build/studies
```

### Rendering movement

The film follows a wrap dress through a walk and turn, then shows the hoodie and jeans in a stride and on a chair. The capture steps the [garment controller](drape.md#animate-fitted-clothing) at 60 Hz and records the camera and visible mesh positions at 30 frames per second. Use a Cycles GPU backend, Python with Pillow and FFmpeg with libx264. The final step writes `wardrobe-physics-demo.mp4` and six labelled keyframes in PNG and WebP.

```sh
node scripts/studio/wardrobe-motion-capture.mjs build/motion
PLATE_DEVICE=OPTIX PLATE_SCALE=1 PLATE_SAMPLES=22 \
  blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
  -P scripts/studio/wardrobe-motion-render.py -- build/motion
python3 scripts/studio/wardrobe-motion-finish.py build/motion build/lookbook
```

For a four-second study of how the A-line hem responds to a turn and a stop, append `K` to each of the three commands above. This writes `skirt-motion.mp4`.
