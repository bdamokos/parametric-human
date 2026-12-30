# Living skin

From the `live` [level](levels.md) up the skin folds with the expression, differs from region to region and changes colour with the blood in it. The shader and the film exporter read the same description, so a live figure and an offline render show the same person.

## Traits of a person

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  level: 'preview', skinHex: '#854f39',
  skin: { freckles: .5, oil: .6 },
});
```

| `recipe.skin` | Range | Default | Effect |
| --- | --- | --- | --- |
| `freckles` | 0–1 | 0 | How many freckles show, most on cheeks, nose and shoulders |
| `moles` | 0–1 | 0.3 | How many moles show |
| `pores` | 0–2 | 1 | Depth of the pores |
| `oil` | 0–1 | 0.4 | Shine, strongest on the forehead, nose and chin |
| `sebum` | 0–1 | 0 | Extra shine on the forehead, nose and chin |
| `fuzz` | 0–1 | 0.5 | Down on the jaw, cheeks and forearms |
| `creases` | 0–2 | 1 | Depth of all folds |
| `lips` | 0–1 | 0.5 | Colour of the lips, from as pale as the skin around them to a deep red |
| `veins` | 0–1 | 0 | How much the [veins](#veins) show |
| `tan_lines` | 0–1 | 0 | Tan on the head, neck and arms, up to the edge of a T-shirt |
| `acne`, `acne_scars`, `rosacea`, `eczema`, `psoriasis`, `vitiligo`, `stretch_marks` | 0–1 | 0 | [Conditions](#marks-and-conditions), from mild to strong |
| `cellulite` | 0–1 | 0 | [Dimpled skin](#cellulite) on the back and side of the thighs, the hips and the lower buttocks. For adults only |
| `marks` | list | none | [Marks](#marks-and-conditions) at places you choose |
| `seed` | integer | from the person | Places the freckles, moles, veins, conditions and broad patches of uneven tone, and forms the small folds of the [navel](navel.md). By default it follows from what makes the person: family, variant, skin colour, `face`, the seed of `asymmetry`, and the morphs for figure, height, shoulders and a narrow face. Age, weight, muscle and presets move nothing. Set it to keep the marks while you edit the rest |

`human.skin.traits` holds the completed traits.

`skinHex` is the average colour of the face, forehead and cheek, without the light that the surface reflects. Measured faces lie close together: people of one lightness differ by about 2 in a* and b*. Many swatches lie outside, because a photograph was exposed for a pale face or graded towards orange. They move towards the nearest colour that people have:

| `skinHex` | Drawn | Example |
| --- | --- | --- |
| L* from 18 to 60, a* and b* within 1 of the mean at that lightness | as given | `#5c3a2a` |
| Lighter | L* from 60 to 100 is squeezed into 60 to 72 | `#d9a588` becomes `#c59a84`, `#f1cdb8` becomes `#c7a591` |
| Darker | L* from 18 to 0 is squeezed into 18 to 15 | `#241510` becomes `#34231b` |
| Redder, yellower or greyer | within 3 of the mean | `#854f39` becomes `#805239` |

The means follow published averages for African, Chinese, European, Korean, Kurdish and Thai faces. A lighter swatch always gives a lighter person. The upper end follows the lightest of 100 people in NIST's reference spectra, whose forearm has an L* of 71.8. Averages for skin darker than an L* of 39 are missing, so there the hue of African skin continues and the colour fades towards black. 15 is the limit that this library sets.

`human.skinHex` is the colour that is drawn, at every [level](levels.md). To make the same person again, pass the `skinHex` you chose, not the drawn one.

## Folds

Folds need no controls. For every expression target the figure measures how far the surface is pressed together or stretched, along and across the face. Where a muscle ends in the skin, as in the smile fold and the frown, its pull adds to that. On adults the same goes for the forehead, the crow's feet, the lower lids and the chin. The vertex shader adds these up with the weights of the current pose. Pressure opens the creases that lie across it, and tension flattens them. A solver that moves the lids or lips through expression weights therefore moves their folds too.

Creases lie where the facial muscles make them: forehead, frown, root and sides of the nose, crow's feet, lower lids, smile folds, mouth corners, lips and chin. The smile fold bends round the corner of the mouth and fades beside the fold below it. A relaxed young adult shows almost none. A strong expression draws them on any adult face:

| Expression | Lines |
| --- | --- |
| `expr_brow_raise`, `expr_inner_brow_raise` | Level folds across the forehead, or over its middle alone |
| `expr_brow_furrow` | Two upright lines between the brows |
| `expr_smile_duchenne`, `expr_laugh` | Crow's feet and smile folds. A polite `expr_smile_social` leaves the eyes smooth |
| `expr_lid_tighten` | Crow's feet and folds along the lower lids |
| `expr_chin_frown` | Dimples on the chin |

With [age](ageing.md) lasting lines appear, new ones open sooner, and an expression deepens the ones that are there. From about 50 on fine lines spread over the whole face. They run with the smile fold on the cheeks and lie level on the forehead.

`human.skin.strain()` returns the same measure on the processor, one `Float32Array` for each LOD0 skin mesh. It holds three values for each vertex: pressure on lines across the face, pressure on lines that run down it, and the change of area.

## Blood

```js
import { stepBloodFlow } from 'parametric-human/solvers/blood-flow';

let blood;
function frame(dt) {
  blood = stepBloodFlow(blood, dt, { emotion: 'nervous_laughter', exertion: .2 });
  human.setPose({ surfaceY: 0, blood });
}
```

A pose accepts `blood: { blush, heat, pallor, sunburn, regions }`, each amount from 0 to 1. Without it the skin rests in its own colour.

| Signal | Where | Rises and settles in (63 %) |
| --- | --- | --- |
| `blush` | Cheeks, ears, nose tip, neck | 6 s, 22 s |
| `heat` | Face, neck and chest, with sweat on oily skin | 40 s, 110 s |
| `pallor` | Whole skin, most on the face | 2.5 s, 14 s |
| `sunburn` | Nose, forehead and cheeks first, then every place that a T-shirt leaves bare | Stays |
| `regions` | Each region that you name | 40 s, 110 s on the face, up to 140 s, 280 s on the legs |

`regions` holds any of `face`, `neck`, `chest`, `torso`, `arms` and `legs`, and each reddens in its own measure:

```js
human.setPose({ blood: { blush: .8, regions: { face: .8, neck: .6, chest: .45 } } }); // embarrassed
human.setPose({ blood: { heat: .4, regions: { face: .6, neck: .5, chest: .4, arms: .3 } } }); // ten minutes after a run
human.setPose({ blood: { sunburn: .7 } });
```

The flush comes in patches a few centimetres wide, since vessels do not open evenly. How much of it shows depends on the melanin above the vessels, which the light crosses twice: the same blush or flush is red on fair skin, a warm brown on brown skin and hardly a change of colour on the darkest. Where `blush` or `heat` already reddens a region, `regions` adds only what is missing. Regions run into each other and lie right on every build. A figure measures them when a region or sunburn is first used, in about 0.4 s and 1.3 MB. [Hours of work and rest](sweat.md#hours-of-work-and-rest) give all of these values at any time.

`sampleBloodFlow` returns the state that the blood is heading for. It takes a named `emotion` or a `blend` with `intensity`, and `arousal`, `exertion`, `embarrassment`, `cold`, `heat` (warm surroundings) and `sunburn` from 0 to 1. With `regional: true` it also gives `regions`. `stepBloodFlow` ends in the same place however the time is divided.

## Skin tones

Each colour is taken apart into melanin and blood, and every local change adds or removes one of the two. The same blush is plain on fair skin and subtle on dark skin, and so is `pallor`. Skin that an expression stretches pales a little, and skin that it gathers reddens. Knuckles and elbows darken with the melanin of the person, nail beds keep little of it on any skin. Palms and soles are much lighter than the back of a dark hand and hardly differ from a light one. The change runs softly along the palm side of the edges of the hand and over its heel. Broad patches of uneven tone are lighter and darker places of the same colour on dark skin.

## Veins

`veins` sets the colour and the height of the veins together, along the same lines. [Age](ageing.md) adds to it. At 0.3 the largest ones show faintly, at 1 a branching net stands out on the hands and forearms. Lean, muscular and older bodies raise their veins more, soft ones less.

The large veins follow the usual anatomy: one on each side of the forearm, a bridge at the inner elbow, an arch over the back of the hand and another over the foot. At the temple one winds up from the ear to the forehead and forks. How they branch and wind follows from `seed`. The left side differs from the right.

A vein takes red out of the light that returns through the skin. On fair skin it looks blue-green. Under more melanin the colour fades and the relief remains.

## After contact

Add a temporary print to `skin.marks` when the contact ends. For example, `{ id: 'sock_cuff', minutesSinceRelease: 20, strength: 1 }` leaves a shallow indentation with a fading flush. Set the elapsed time in the recipe when assembling a still. The centre is pale at release, then colour returns before the groove smooths out.

| `id` | Placement | Default side |
| --- | --- | --- |
| `sock_cuff` | A ribbed band around the lower calf | Both |
| `waistband` | Around the abdomen and hips | No side |
| `shoulder_strap` | Over the shoulder between the neck and arm | Both |
| `pillow_crease` | A branching crease across the cheek towards the temple | One, chosen by the skin seed |

`minutesSinceRelease` starts at 0. The print disappears after 15 to 45 minutes according to `strength` (0 to 1, default 0.8). Set `side` to `'left'` or `'right'` for a single cuff, strap or pillow crease. These prints take only those fields and `id`.

`skin.sebum` adds shine on the forehead, nose and chin without changing the cheeks or the skin colour. The added shine is visible in WebGL on mapped and layered skin. The film exporter carries the pigment and relief of the prints.

For visible breath, call `breathVapor(human, { temperatureC: -4, exhale: 0.7 })` after posing. This function from `parametric-human` returns the midpoint of the lips as `position` in world metres, unit vectors `direction` and `up`, the mouth opening `openingMm` and a relative `emission` from 0 to 1 for your particle renderer. It returns `null` at 10 °C or warmer or when `exhale` is 0. Supply `exhale` from 0 to 1.

## Marks and conditions

Most people carry some of these marks. They are as ordinary as freckles.

```js
const human = assembleHuman(base, {
  skin: {
    vitiligo: .6,
    marks: [
      { id: 'port_wine_stain', at: 'cheek', side: 'left', size: 55 },
      { id: 'surgical_scar', at: 'knee', side: 'right', size: 90, months: 6 },
      { id: 'raised_mole', at: 'chin', shift: [8, 4] },
    ],
  },
});
```

| `id` | Size | What it is |
| --- | --- | --- |
| `port_wine_stain` | 60 mm | Flat red birthmark with a ragged border |
| `cafe_au_lait` | 28 mm | Flat brown birthmark, smooth and oval |
| `raised_mole` | 5 mm | Dome with pigment |
| `surgical_scar` | 70 mm | Thin line of a closed cut, sometimes with the dots of its stitches |
| `wide_scar` | 34 mm | Wound that healed open: broad, thin and shiny |
| `burn_scar` | 80 mm | Mottled, tight skin with ridges |
| `raised_scar` | 55 mm | For adults only. Closed cut that healed thick (hypertrophic): a firm cord 1 to 2 mm high that keeps to the line of the wound |
| `keloid` | 34 mm | Raised, shining scar tissue that has grown out over the wound in lobes |
| `bcg_scar` | 9 mm | Vaccination against tuberculosis: a small broken ring of sunken lobes round a pale, creased middle. Pinkish brown or paler than the skin |
| `bcg_multipuncture_scar` | 34 mm | The same vaccine from a stamp of nine needles, pressed twice: up to 18 pale dots in two squares |
| `smallpox_scar` | 12 mm | Vaccination against smallpox: round and sunken, with a pitted floor, an uneven edge and folds that run in from the skin around it |
| `bruise` | 46 mm | For adults only. Red, then blue and purple, then green and yellow, [by its age](fluids.md#bruises-grazes-and-cuts-over-days) |
| `scrape` | 26 mm | For adults only. Graze: fresh, crusted or healing |
| `cut` | 24 mm | For adults only. Shallow cut: fresh, crusted or healing |
| `callus` | 11 mm | Skin thickened by a tool or a pen: low, pale amber and uneven, with an edge towards the finger that runs out into the palm. [`handDetails`](hands.md#worn-joints-and-calluses) places a whole set |
| `swollen_joint` | 17 mm | Tight, shiny, reddened skin over a finger joint |
| `plaster` | 72 mm | Sticking plaster, in the `color` you give |
| `healed_self_harm_scars` | 50 mm | Old, pale, flat lines. For adult figures whose recipe names them. Nothing else ever adds them |

| Field | Meaning |
| --- | --- |
| `at` | One of the [places](#places). Without it the mark sits where it is common |
| `side` | `'left'` or `'right'` of the person, for a place that has two sides. Without it `seed` chooses, and vaccination scars go on the left |
| `shift` | `[right, up]` in millimetres from there, as somebody facing that spot sees it |
| `turn` | Degrees anticlockwise |
| `size` | Longest side in millimetres |
| `strength` | 0–1, 0.8 by default |
| `months` | Age of a surgical, wide, raised or burn scar, or of one from an operation. It begins red and raised and is pale and flat after about two years, but a `raised_scar` only gets paler and a little lower. 48 by default |
| `days` | Age of a bruise (3 by default), a scrape or a cut (0), up to 30 |
| `seed` | Another shape of the same mark |

### Scars of operations

For adult figures, each on its usual course over the skin. They follow every shape of the [chest](chest.md), so a scar along the fold stays there. Those of the chest are on both sides unless you name a `side`. They take the other fields, but no `at`.

| `id` | Size | Course |
| --- | --- | --- |
| `mastectomy_scar` | 150 mm | Across a flat side, rising to the arm |
| `chest_masculinisation_scar` | 155 mm | Along the lower edge of the chest muscle, bowed downwards |
| `inframammary_scar` | 48 mm | Short, in the fold: implants |
| `anchor_scar` | 150 mm | Down the middle to the fold and along it: a reduction or a lift |
| `lollipop_scar` | 60 mm | Down the middle to the fold |
| `abdominal_scar` | 400 mm | From hip to hip, low on the belly: an abdominoplasty, or tissue taken for the breast |
| `caesarean_scar` | 130 mm | Low across the belly |

They are red and raised at first, more brown or purple on dark skin, and pale and flat after about two years, on dark skin with a darker rim.

### Places

In the middle of the body: `forehead`, `nose`, `chin`, `throat`, `breastbone`, `belly`, `upper_back`, `lower_back`. On both sides, so with a `side`:

- Head and neck: `temple`, `brow`, `cheek`, `upper_lip`, `jaw`, `neck`
- Trunk: `chest`, `underarm`, `shoulder_blade`, `flank`, `hip`, and `buttock` on adults
- Arm: `shoulder`, `upper_arm`, `elbow`, `elbow_fold`, `forearm`, `inner_forearm`, `wrist`, `inner_wrist`
- Hand: `back_of_hand`, `palm`, `thumb`, `index_finger`, `middle_finger`, `ring_finger`, `pinky_finger`
- Joints of the hand: `index_finger_middle_joint`, `index_finger_end_joint` and the same for the other fingers, `thumb_end_joint`, `thumb_base`
- Inside of the hand: `below_index_finger` on the palm, `index_finger_inside` and `index_finger_middle_inside` on the first two links, the same for the other fingers, `thumb_inside`, and `middle_finger_pen_rest` on the middle finger
- Leg: `thigh`, `knee`, `knee_fold`, `shin`, `calf`, `ankle`, `heel_tendon`, `foot`

### Conditions

Conditions spread over the places where they are common. `acne` and `acne_scars` lie on the face, `rosacea` on cheeks, nose, chin and forehead, `eczema` in the bends of elbows and knees, `psoriasis` on elbows, knees and lower back, `vitiligo` on the face, neck, hands, arms and legs, and on some people under the hair, with crisp and half-pigmented borders and islands of colour round the hairs, `stretch_marks` on hips, thighs, flanks, upper arms, chest and calves, and on adults also on the lower belly, the buttocks and the inner and outer thighs.

The hair that grows from a patch of `vitiligo` is white too: brows, lashes, beard and the hair of the head, in every style and at every level. A long lock is white from its root to its tip.

Stretch marks are soft bands that lie across the pull of the skin and fan out a little, 1 to 5 mm wide and 10 to 80 mm long, at most 25 in a patch as wide as a hand. They thin out towards both ends. The `seed` decides where they are and how old: on four people out of five they are old, so pale, silky and slightly sunk, and on the others fresh, so red to purple and slightly raised. A higher strength adds bands to the ones that are there and makes them clearer.

All of them add or remove melanin and blood. Inflamed skin is therefore red on fair people and brown to purple on dark skin. A mark belongs to the skin: it bends and stretches with it, and clothes cover it. Brows, beard and down don't grow through scars. [Hair loss](hair.md#hair-loss) has its own field in the recipe.

People sampled with [`appearanceOf`](anthropometry.md) carry veins, conditions, scars and birthmarks as often as surveys of their age, sex and skin tone find them. Most women get a mild cellulite. The same person keeps the same marks. `src/population/marks.mjs` lists the rates with their sources. Those from a country also have the [scars of its vaccines](anthropometry.md#vaccination-scars). Vitiligo, bruises, scrapes, burns, raised moles, plasters, tan lines and [hair loss](hair.md) are left to recipes.

### Cellulite

```js
assembleHuman(base, { skin: { cellulite: .4 } });
```

`skin.cellulite` draws soft hollows of 8 to 18 mm with small sharper ones between them, in loose patches and up to about a millimetre deep. At .2 they show only in light from the side, at .8 in any light. It has height and no colour, and the skin gets no other tone. From the `live` level up it bends the light on the surface, and the film exporter moves the surface itself. It suits a body of any weight.

80 to 90% of women have it after puberty and few men do ([Friedmann et al. 2017](https://doi.org/10.2147/CCID.S95830)). We found no measured size of the dimples, so theirs is our estimate.

## Tattoos

A tattoo is ink in the dermis, so melanin, freckles, blood, pores and shine lie over it. The same red is bright on fair skin and a muted, warm dark on very dark skin. Tattoos are for adult figures.

```js
const human = assembleHuman(base, {
  level: 'live',
  skin: {
    tattoos: [
      { art: 'rose', at: 'forearm', side: 'left', years: 2 },
      { art: 'armband', at: 'upper_arm', side: 'right', years: 25 },
      { art: 'compass', at: 'calf', size: 80, years: 8, removal: .6 },
    ],
  },
});
```

| Field | Meaning |
| --- | --- |
| `art` | `sprig`, `swallow`, `compass`, `armband`, `rose`, `moon`, or a drawing of your own |
| `at`, `side`, `shift`, `turn` | As for [marks](#marks-and-conditions). `forearm` and `left` by default |
| `size` | Longest side in millimetres, or the height of a band. The size of the drawing by default |
| `wrap` | `true` closes the drawing round an arm or a leg with whole repeats |
| `years` | 0 is fresh: dark, sharp, raised and red round the lines, under a dull film of dry skin that has begun to peel. Lines widen and soften while packed black keeps a dark middle, fine shading runs together, colours fade in patches and black turns a cool blue-green grey. 3 by default, 80 at most |
| `removal` | 0–1, how far a laser has cleared it. At 0.6 it is patchy: some places are nearly clear, others stubborn, thin lines are down to dashes, and black has gone further than red and green; at 1 no ink is left. The skin stays a little paler |
| `ink` | One colour for the whole drawing: `#rrggbb` or `black`, `red`, `dark_red`, `green`, `dark_green`, `blue`, `yellow`, `brown`, `white` |

A drawing is laid out over the skin from its middle, so a circle stays a circle and keeps its size round a limb. A band closes with whole repeats. Pictures cover the ink alone: a texel is at most 0.12 mm for a piece up to 100 mm at `layered`, and 0.25 mm at `mapped`. On coarse levels tattoos from 35 mm show in the vertex colours.

A drawing of your own is `{ image: { data, width, height } }` with RGBA bytes from top to bottom, or `{ size: [width, height], shapes }` in millimetres, with the middle at zero and `y` up:

```js
const heart = {
  size: [24, 24],
  shapes: [
    { fill: 'M 0 -10 C -16 2 -8 14 0 6 C 8 14 16 2 0 -10 Z', ink: 'red' },
    { fill: 'M 0 -10 C -16 2 -8 14 0 6 C 8 14 16 2 0 -10 Z', shade: { from: [0, -10], to: [0, 4], dense: [1, .5, 0], grain: 'pepper' } },
    { line: 'M 0 -10 C -16 2 -8 14 0 6 C 8 14 16 2 0 -10 Z', width: .8 },
  ],
};
```

Shapes go over one another in order. `line`, `fill` and `clip` take a list of points or a path in the notation of SVG with absolute `M`, `L`, `C`, `S` and `Z`.

| Shape | Meaning |
| --- | --- |
| `line`, `width` | A pen line. A list of widths runs along it, so `[.1, .5, .1]` tapers at both ends |
| `fill` | A solid area |
| `circle`, `r`, `width` | A disc, or a ring when it has a width |
| `ink`, `opacity` | The colour, and how much of the skin it covers |
| `clear` | `true` leaves the skin free, like the gap a tattooist keeps beside a line |
| `clip` | An outline that the shape stays in |
| `shade` | From one density to another between two points: `pepper` for the fine dots of whip shading, `dots` for larger single dots, `smooth` for a grey wash |

The drawings in `src/skin/tattoo-art.mjs` are examples to start from.

`appearanceOf(person, { tattoos: true })` gives tattoos to as many people as a US survey of 2023 found for their age and sex.

## Quality

The [level](levels.md) of a figure decides the step of its skin: `plain` at `crowd`, `mapped` at `live`, and `layered` from `preview` up. `level: { name: 'live', skin: 'layered' }` gives a live figure pores.

| | `plain` | `mapped` | `layered` | Film exporter |
| --- | --- | --- | --- | --- |
| Regional tone, palms, nails | – | yes | yes | yes |
| Folds | – | 0.27 mm map | 0.14 mm map | 0.07 mm height map that moves the surface |
| Freckles, moles, blood | – | one projection | two projections | painted into the colour map |
| Pores and furrows | – | – | 0.05 mm. They fade out as a pixel grows from 0.06 to 0.85 mm on the skin | [renderer's own](studio.md) |
| Down | – | – | sheen | hairs |
| Light in the skin | – | – | wrapped by region | path traced |
| Veins, marks | large marks, in the vertex colours | 1.5 mm picture of the parts that have some | 0.8 mm | colour map, and a height map of 0.3 mm that moves the surface |

LOD1 carries the regional tone and the large marks. `mesh.userData.film` on the LOD0 body provides `displacement`, `surface` and `strands` for the posed face. They are made when an exporter reads them. [Files for other programs](exports.md) get a colour map with the tone, freckles, moles, veins, marks and blood painted in.

## Sources

The layout of the folds follows Lemperle et al. (2001). Regional pores follow Flament et al. (2015), oil Youn et al. (2002) and down Otberg et al. (2004). The range of colours starts from Coetzee and Perrett (2014), Xiao et al. (2017), Jung et al. (2017) and Wang et al. (2015), and from spectra of 100 forearms by the National Institute of Standards and Technology (Cooksey et al. 2017, [doi:10.18434/M38597](https://doi.org/10.18434/M38597)), converted to CIELAB here in December 2026. Differences between forehead, cheek, hand and arm follow the first two. Colour separation follows Tsumura et al. (2003), and light in the skin Penner (2011) and Jimenez et al. (2015). Full references are beside the values in [`src/skin/`](../src/skin).

`node --test tests/skin.test.mjs` checks traits, pigments and blood. With `HUMAN_BASES=build` it also checks folds, palms, nails and film data on a real figure.

The quick return of colour follows the [response of skin blood flow to brief compression](https://pubmed.ncbi.nlm.nih.gov/32212024/). The longer fade times for clothing and pillow marks are visual estimates.
