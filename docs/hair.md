# Hairstyles

Set `hair` to a [style ID](#styles) or `{ id, color }`. Every style fits both bases. `library.hair.ids()` lists the available styles.

```js
import { assembleHuman, library } from 'parametric-human';

const styles = library.hair.ids();
const human = assembleHuman(base, {
  level: 'preview',
  hair: { id: 'braid', color: '#794530' },
  morphs: { face_narrow: .35, height_delta: .6 },
});
human.setPose({ joints: { head: { yaw: 35 } } });
```

## Choosing detail

A [level](levels.md) picks one of these steps:

- `solid`: locks without a hair texture.
- `cards`: curved strand cards with 1024 × 1024 textures. The `live` level uses it. Cards are broad inside the volume and fine at the hairline, the parting and the tips. They bend only where the hair does, and those that the hair over them hides are left out, so a style takes 22,000 to 50,000 triangles.
- `dense`: 2048 × 2048 textures, up to about 6.5 times as many triangles and more [transition hairs](#hairline-and-partings) at LOD0.

Each style is one groom with three ways to draw it: solid locks, strand cards, and [individual strands](#strands-for-film) for offline renders. They share the same roots, partings and outline, so a figure looks the same up close in a film frame and live at the edge of a scene.

Pin one with `level: { name: 'live', hair: 'solid' }`. `human.setLOD(1)` switches hair and body meshes together and keeps the material and texture.

## Styles

“Motion” is the preset that [hair physics](hair-physics.md#tuning) uses for the free lengths of a style. A dash marks a style that stays rigid on the head.

### Short

| ID | Style | Motion | `cards` LOD0 | `dense` LOD0 | Cards LOD1 | `solid` LOD0 | `solid` LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `short` | Side-part crop | – | 54,400 | 263,600 | 5,600 | 5,100 | 2,100 |
| `buzz` | Buzz cut | – | 28,300 | 131,800 | 6,200 | 5,100 | 2,100 |
| `shaved` | Shaved head | – | 0 | 0 | 0 | 0 | 0 |
| `textured_crop` | Textured crop | – | 37,000 | 175,000 | 4,600 | 5,100 | 2,100 |
| `fade` | Taper fade | – | 24,500 | 138,300 | 5,200 | 5,100 | 2,100 |
| `side_part` | Tapered side part | – | 46,100 | 282,600 | 5,400 | 5,100 | 2,100 |
| `pixie` | Pixie crop | `straight` | 40,400 | 221,700 | 5,100 | 10,400 | 4,500 |

`short` is cut with scissors: a centimetre of hair at the ears and close behind them, and two centimetres on the back of the head that get shorter towards the nape without baring the skin. For clippers choose `textured_crop` or `side_part`, whose nape tapers to stubble, `fade`, which goes down to the skin, or `buzz`.

Set how far the sideburns reach with `hair: { id: 'short', sideburn: 'long' }`: `short` ends at the upper third of the ear, `medium` at its middle and `long` at the lobe. The default is `medium`. `buzz`, `fade`, `pixie`, `side_part` and `textured_crop` take it too.

### Medium

| ID | Style | Motion | `cards` LOD0 | `dense` LOD0 | Cards LOD1 | `solid` LOD0 | `solid` LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `bob` | Chin bob | `straight` | 34,400 | 236,800 | 25,500 | 40,300 | 24,100 |
| `french_bob` | French bob with fringe | `straight` | 37,800 | 172,000 | 18,600 | 31,400 | 18,700 |
| `wavy_bob` | Wavy bob, side part | `wavy` | 37,500 | 187,300 | 16,800 | 30,700 | 14,000 |
| `lob` | Sleek long bob | `straight` | 41,300 | 186,000 | 18,500 | 32,500 | 16,800 |
| `shag` | Shag with curtain fringe | `wavy` | 49,500 | 175,800 | 21,300 | 29,600 | 19,900 |
| `shoulder_layers` | Shoulder-length layers | `wavy` | 47,000 | 211,500 | 20,200 | 33,600 | 18,200 |
| `curtain_bangs` | Mid-length with curtain bangs | `straight` | 46,900 | 229,000 | 24,900 | 36,800 | 22,700 |

### Long

| ID | Style | Motion | `cards` LOD0 | `dense` LOD0 | Cards LOD1 | `solid` LOD0 | `solid` LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `long` | Long, swept back | `straight` | 37,700 | 182,000 | 15,300 | 39,600 | 16,600 |
| `long_straight` | Long and sleek | `straight` | 38,200 | 180,900 | 15,300 | 39,600 | 16,600 |
| `long_waves` | Long loose waves | `wavy` | 48,400 | 244,100 | 20,200 | 54,700 | 22,600 |
| `long_layers` | Long layers, side part | `straight` | 33,200 | 180,800 | 15,300 | 39,600 | 16,600 |
| `half_up` | Half up, half down | `straight` | 36,300 | 192,000 | 15,800 | 41,400 | 17,200 |
| `long_fringe` | Long with a soft fringe | `straight` | 37,100 | 171,300 | 15,500 | 41,600 | 17,300 |

### Curls, coils and locs

| ID | Style | Motion | `cards` LOD0 | `dense` LOD0 | Cards LOD1 | `solid` LOD0 | `solid` LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `afro` | Rounded afro | – | 44,700 | 75,000 | 14,500 | 15,500 | 5,500 |
| `short_curls` | Short tapered curls | – | 43,600 | 100,500 | 13,300 | 15,500 | 5,500 |
| `twist_out` | Twist-out | – | 38,300 | 84,700 | 11,900 | 15,500 | 5,500 |
| `curly_bob` | Curly bob | `curly` | 22,800 | 78,300 | 9,300 | 35,200 | 14,000 |
| `long_curls` | Long ringlets | `curly` | 37,300 | 148,800 | 13,300 | 74,400 | 23,800 |
| `locs` | Shoulder-length locs | `coily` | 50,200 | 148,400 | 15,500 | 25,800 | 9,900 |

### Updos, tails and braids

| ID | Style | Motion | `cards` LOD0 | `dense` LOD0 | Cards LOD1 | `solid` LOD0 | `solid` LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `ponytail` | High ponytail | `tail` | 36,100 | 188,700 | 8,700 | 30,500 | 13,100 |
| `braid` | Low braid | `braid` | 38,300 | 151,000 | 7,900 | 27,800 | 11,100 |
| `bun` | High bun | – | 36,700 | 183,700 | 8,800 | 31,100 | 13,300 |
| `low_ponytail` | Low ponytail | `tail` | 36,900 | 188,000 | 8,800 | 30,500 | 13,100 |
| `chignon` | Chignon | – | 36,400 | 183,000 | 8,800 | 31,100 | 13,300 |
| `pigtails` | Pigtails | `tail` | 40,100 | 228,600 | 10,900 | 35,500 | 15,200 |
| `twin_braids` | Twin braids | `braid` | 45,500 | 202,400 | 12,700 | 35,800 | 13,300 |
| `side_braid` | Side braid | `braid` | 37,900 | 151,700 | 8,100 | 27,800 | 11,100 |

Dyed locs grow out for months before they are dyed again. On dark skin, light ones start with 2 to 4 cm of dark hair at the scalp. `hair: { id: 'locs', color: '#c9a56a', roots: '#5a3d2b' }` names another colour for the roots, and `roots` equal to `color` leaves them out.

The last five columns are triangle counts on the female base, rounded to the nearest hundred. They include the backing, not the [follicle layer](#follicles), and precede alpha testing. Both card presets share the same LOD1 topology.

## Dyed hair

`color` is the hair as it grows. `dye` puts colour over it, on every style except `shaved`:

```js
import { assembleHuman } from 'parametric-human';

const looks = [
  { id: 'long_waves', color: '#4a2f22', dye: { kind: 'balayage' } },
  { id: 'ponytail', color: '#4a2f22', dye: { kind: 'highlights', color: ['#b8946c', '#9c7650'], share: .4 } },
  { id: 'bob', color: '#6d4a2f', dye: { kind: 'full', color: '#c4568c', fade: .4, roots: 25 } },
  { id: 'long_layers', color: '#231a15', dye: [{ kind: 'ombre', color: '#8a5f3a' }, { kind: 'stripes', color: '#3f7fae' }] },
];
const dyed = looks.map(hair => assembleHuman(base, { hair }));
```

| `kind` | Look | Options and their defaults |
| --- | --- | --- |
| `full` | All of the hair in one colour | |
| `highlights` | Fine strands from near the root to the tip, more of them round the face and on top. A darker `color` gives lowlights | `share: .3`, `around: 'all'`, `'face'` or `'top'` |
| `balayage` | Painted lighter towards the tips, from a different height on each lock | `share: .8`, `start: .4` |
| `ombre` | One change along the length. `soft: 0` gives dipped tips | `start: .5`, `soft: .3` |
| `stripes` | Broad strands at these angles from the middle of the forehead, positive to the left of the figure. In parted hair 45 is the first lock beside the face. On short hair they run straight back | `at: [-45, 45]` degrees, `width: 30` mm |
| `split` | One half of the head, along the parting | `side: 'left'` or `'right'` |
| `under` | The layer below the top hair, seen where it falls open. In hair that is tied up, the nape and behind the ears, or all of the hair that is left loose | `height: .5`, from ear to crown |

`color` is `#rrggbb` or a list of up to four tones that the strands share out. `highlights`, `balayage` and `ombre` lighten the hair by a few levels when you leave it out. `start` is a share of the length. Every kind also takes:

- `roots`: millimetres that have grown out since, 0 to 300, along an uneven line. Hair grows 10 to 12 mm a month ([Van Neste 2004](https://pubmed.ncbi.nlm.nih.gov/14965792/), 24 women).
- `fade`: 0 to 1, how far the colour has washed out towards bleached hair, most at the tips.
- `seed`: a whole number for another arrangement of the same look.

A list puts one dye over the other. The colour belongs to the strands: it goes through a braid or a bun, swings with [hair physics](hair-physics.md) and is the same at every level of detail and in [strands for film](#strands-for-film). [Grey](ageing.md) comes in at the roots, below the dye. Brows, beard and body hair keep their own colour.

For any other pattern, `dye` takes a function that returns `#rrggbb` or nothing for each place on a strand:

```js
const dye = ({ root, side, angle, strand, distance, length }) => distance > length - 40 && strand < .5 ? '#2f6f8f' : null;
const tipped = assembleHuman(base, { hair: { id: 'long_straight', dye } });
```

`root` is the direction from the middle of the head to where the strand grows, or on short hair to where it shows (x to the left of the figure, y up, z to the front), `angle` its bearing in degrees, `strand` a number from 0 to 1 that stays with the strand, and `distance` and `length` are millimetres from the scalp.

`samplePeople({ dyedHair: true })` gives some [sampled adults](anthropometry.md) dyed hair, by age and by the length of their hair.

## Materials and export

[The fibre generator](../src/hair/fibres.mjs) describes the hairs of a lock, straight, curly, coily or matted, and draws four of them side by side into a colour texture with coverage in alpha. A second texture of half that size holds the direction and height of the hairs. Both LODs share the pair, and so do all figures with the same structure and preset:

| Preset | Colour | Direction | Graphics memory per structure |
| --- | ---: | ---: | ---: |
| `cards` | 1024 × 1024 | 512 × 512 | 7.0 MB |
| `dense` | 2048 × 2048 | 1024 × 1024 | 28.0 MB |

The sizes include mipmaps. Each figure adds 1.4 MB for its [follicles](#follicles). Strands thin out towards the hairline to soften it. A recessed solid backing fills gaps at a distance.

[The hair shader](../src/hair/shading.mjs) lights each strand along its direction with the two highlights of a hair fibre, a clear one at the root side and a coloured one towards the tip. Every vertex carries the share of the sky that reaches it through the hair around it, measured on the finished style, so partings, the inside of a curl and the underside of long hair are dark without extra passes. A pixel has only four samples to show the thin hairs at an edge, so LOD0 draws the cards of `afro`, `twist_out`, `short_curls`, `curly_bob`, `long_curls` and `locs`, and those along the hairline of every other style, a second time and blends them into the samples left open. That second layer is a child of the mesh of the cards, is not part of `human.lod` and stays out of exports.

The vertex colours carry the shading of the strands and their backing for renderers without the shader. On export, multiply the card texture’s linear RGB by the linear vertex colour and material tint (`color`). Preserve the UVs (V runs from root to tip), double-sided rendering, alpha testing at 0.35 and depth writes. `human.dispose()` releases the geometries, materials and texture.

## Follicles

[A layer on the scalp](../src/hair/scalp.mjs) draws the roots and the shortest hair on the skin itself. It fades a clipper cut from bare skin to full tone, softens the hairline and darkens the skin that a parting or the space between locs shows. Up close it resolves into single hairs that run out of the whorl. At a distance it becomes a smooth tone. The layer lies 0.15 mm off the triangles of the body, so it follows every pose and expression, and costs one more pass over the head. Exports and offline renderers draw it as an ordinary transparent surface: its density is the alpha of the texture times that of the vertex colour. It exists wherever the hair has [cards](levels.md), and at every level on a `shaved` head, which consists of nothing else. There, `hair: { id: 'shaved', length: 1 }` sets how long the hair is, from 0 to 3 mm.

A style chooses the share of the skin its roots cover with the `follicles` option of `defineStyle`.

## Strands for film

```js
import { hairStrands } from 'parametric-human';

human.setPose({ surfaceY: 0, joints: { head: { yaw: 20 } } }); // cloth and hair motion included
const { points, counts, radius, color, roughness } = hairStrands(human, { limit: 160000, spacing: .005 });
```

`hairStrands` turns the hair on the scalp of a posed figure, follicles included, into curves in world space. Facial hair, brows and lashes keep their meshes.

| Field | Meaning |
| --- | --- |
| `points` | xyz of every point in metres, strand after strand, root to tip |
| `counts` | points in each strand |
| `radius` | metres for every point, thinner towards the tip |
| `color` | linear RGB of each strand |
| `colors` | linear RGB of each point, only for [dyed hair](#dyed-hair) |
| `roughness` | one value for all the strands |

A strand keeps its place in the list while the figure moves, so the frames of a shot fit together and motion blur works. `limit` is the most strands it returns, 250,000 by default. A style with more hairs keeps an even share of them, each a little thicker. `spacing` is the longest straight piece of a strand, 7 mm by default. A style takes about 1 to 10 s.

Strands are 0.05 to 0.1 mm across. [Goldstein and others (2012)](https://arxiv.org/abs/1204.0371) measured 0.079 ± 0.016 mm on a random sample of human hair. Stubble has about 200 hairs to a square centimetre. The averages of [Birnbaum and others (2018)](https://doi.org/10.1159/000485522) run from 148 to 230 between groups of Americans.

The strands come from the cards, so the figure needs hair of at least `cards`. Where hair is `solid`, the arrays are empty.

To bring the strands into Blender 5.2, write the arrays to files:

```js
import { writeFileSync } from 'node:fs';

for (const [name, data] of Object.entries({ points, counts, radius, color })) writeFileSync(`hair-${name}.bin`, data);
```

Then build a curves object from them:

```python
import bpy
import numpy as np

points, radius, color = (np.fromfile(f'hair-{name}.bin', '<f4') for name in ('points', 'radius', 'color'))
counts = np.fromfile('hair-counts.bin', '<u4')
hair = bpy.data.hair_curves.new('Hair')
hair.add_curves(counts.tolist())
# Three.js has Y up, Blender Z.
turned = points.reshape(-1, 3) @ np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], 'f4')
hair.attributes['position'].data.foreach_set('vector', turned.ravel())
(hair.attributes.get('radius') or hair.attributes.new('radius', 'FLOAT', 'POINT')).data.foreach_set('value', radius)
dye = np.column_stack([color.reshape(-1, 3), np.ones(len(counts), 'f4')])
hair.attributes.new('dye', 'FLOAT_COLOR', 'CURVE').data.foreach_set('color', dye.ravel())
material = bpy.data.materials.new('Hair')
nodes, link = material.node_tree.nodes, material.node_tree.links.new
fibre, tint = nodes.new('ShaderNodeBsdfHairPrincipled'), nodes.new('ShaderNodeAttribute')
tint.attribute_name = 'dye'
link(tint.outputs['Color'], fibre.inputs['Color'])
link(fibre.outputs[0], nodes['Material Output'].inputs['Surface'])
hair.materials.append(material)
bpy.context.collection.objects.link(bpy.data.objects.new('Hair', hair))
```

For [dyed hair](#dyed-hair), write `colors` as well, and give the attribute `dye` its values with the domain `'POINT'` in place of `'CURVE'`.

## Hairline and partings

With cards at LOD0, a style has short, fine hairs along its exposed hairline. On `buzz`, `fade` and `locs` the [follicles](#follicles) draw that edge instead. They sweep back at the temples, lean forward on the sideburns and turn in towards the middle at the nape. Most roots sit just inside the hairline. Strands get shorter and sparser towards bare skin.

On every style with cards the hairs of a card start one after the other, over the first centimetre inside the hairline and up to two centimetres along the card. Both levels of detail thin out in the same way. Hair that is pulled back grows down to a few millimetres from the top and the back of the ear, and is thick there after half a centimetre. On short cuts LOD1 leaves the clipped sides to the follicles and a few cards, and gives them the brightness of LOD0.

- Shaved, clipped and gathered hair follows the fitted outline of the ears, a few millimetres off the rim. Baby hairs stay within the local clipper length.
- A parting shows the scalp between the roots, on loose hair, short cuts and tied hair alike. On short cuts it closes before the brow.
- Without a fringe, medium and long hair grows out of the forehead as fine hairs that get denser further in and sweep into the lengths on their side of the parting.
- Medium and long cuts split the front locks into groups of wisps with different bends and lengths. They follow the same motion guides as their locks. Long locks at the front come apart on their way down and end at different heights. A tucked side leaves the ear exposed.
- Tied styles sweep the hair towards the tie, from short fine hairs at the hairline and the sideburns, and let a few escape. Between two ties the parting runs from the forehead to the nape, with the hair combed away from it on both sides.
- Ringlets turn around a curved inner bundle and narrow at the ends. Curls and coils have coiled edge hairs. On an afro, short curls and a twist-out, tufts that get finer and shorter towards the skin cover the hairline, the temples and the top of each ear. Where the temple arms of glasses cross the hairline, only the affected curls lift over the frames. On locs, the scalp shows through irregular partings. The short hairs of each section lie towards its middle and wind up into the loc, which has a girth of its own.

Cards darken towards the roots. A seeded generator gives the same recipe the same hairline and partings. On combed and tied styles, six flyaways (14 when `dense`) rise above the crown. The short cuts vary their loose hairs with the length of the cut.

For tools that inspect a hairstyle, `userData.fine` on the crown cards gives the vertex ranges `[start, strays)` for baby hairs and `[strays, end)` for crown flyaways. On the cards of loose lengths, `userData.temples` lists the `[start, end)` ranges of the temple wisps. Where present, `userData.parting` gives the line of the parting in crown mesh coordinates. The attribute `rooted` of a card mesh holds, for each vertex, the share of hairs that have not started there, a random number of the card and how far the vertex belongs to the blended edge.

### Baby hairs

`babyHairs()` adds fine single hairs in front of the hairline, on the forehead and the temples, to any style that draws cards. Under hair that is tied back, longer ones run into the combed mass, the roots stand closer together, and they take the place of the wisps that the style lets fall over the forehead. At the temples of a short cut the closed layer under the strands ends further back, over darker roots in the skin, so that the hair thins out towards the forehead.

```js
import { babyHairs } from 'parametric-human/hair/hairline';

assembleHuman(base, { level: 'live', hair: { id: 'ponytail', color: '#6d4630' } }, { plugins: [babyHairs({ density: 1.2 })] });
```

| Option | Values | Default |
|---|---|---|
| `density` | 0 to 2 | 1 |
| `length` | 0.4 to 2. At 1 they are 4 to 15 mm long | 1 |
| `curl` | 0 to 1, from nearly straight to a full bend | 0 |
| `comb` | `'down'`, `'side'` or `'back'` | `'back'` for tied hair, else `'side'` |
| `color` | `#rrggbb` | The colour of the hair |
| `seed` | Any number. Another one gives other hairs | 1 |

They root in the skin and move with the brow. They turn grey with [`age`](ageing.md), thin out with it and go back with a receding hairline, and [hair loss](#hair-loss) takes them too. A shaved head, a wig and hair that is fully covered have none, and only the finest level of detail draws them.

## Hair loss

`hairLoss` takes away hair as an illness, a treatment or a tight style does, whatever style the figure wears and at every level. Thinning with the years belongs to [age](ageing.md).

```js
assembleHuman(base, { hair: 'bob', hairLoss: { id: 'alopecia_areata', strength: .4, seed: 7 } });
assembleHuman(base, { hair: 'long', hairLoss: 'alopecia_universalis' });
assembleHuman(base, { hair: 'bob', hairLoss: { id: 'chemotherapy', months: 2 } });
```

| `id` | What it takes | Default `strength` |
| --- | --- | ---: |
| `alopecia_areata` | Up to eight rounded patches on the scalp. From 0.6 also a patch of the beard and a part of one brow | 0.5 |
| `alopecia_totalis` | The scalp. Brows, lashes and beard stay | 1 |
| `alopecia_universalis` | Scalp, brows, lashes, beard and down | 1 |
| `chemotherapy` | The scalp first, and most of the brows, lashes, beard and down | 1 |
| `traction_alopecia` | A band along the front and the temples, behind a thin fringe. It thins out over centimetres, with short broken hairs in it | 0.5 |

`strength` runs from 0 to 1. Keep the same `seed` when you increase `strength` to let patches of areata grow in place and new ones appear. For traction, the seed sets the outline of the band behind the fringe.

Loss across the whole scalp thins the style unevenly up to 0.55. From there the figure wears short, patchy fuzz, and at 1 the scalp is bare. Hair from beside a patch falls over it, so long styles hide what a crop shows. The deep coils of an afro or a twist-out close over the patches too, and short curls leave them open. Tied hair covers the patches further in, and leaves the bare margin of a traction alopecia open. At the `crowd` level, which has no single strands, thinning and patches are a lighter tone in the hair at the same places.

Hair also turns white where it grows from a patch of [vitiligo](skin.md#conditions).

`months` counts from the last chemotherapy. The first short hairs appear around month one. Brows and lashes follow a month later. The figure wears stubble and then a buzz cut in the colour of the chosen style. From month four the named style returns.

`hair: { id: 'bob', wig: true }` wears the style as a wig, which no loss or age touches. Hats, headbands and the [`headscarf`](accessories.md#catalog) sit on bare skin as they do on hair.

## Cycles portraits

[The style renderer](../scripts/studio/style-render.py) renders the strands of `hairStrands` with a hair shader. From the `preview` level up it also uses the posed brow and lash meshes as guides. Brow hairs cross as they follow the arch. The upper and lower lashes fan out from the visible lid margins, including during a blink. The renderer checks each brow and lash curve and its radius against the skin, waterlines, eyes and accessories before adding it. Set `PLATE_FIBRES=0` to render the original meshes.

## Fit and motion

[The generator](../src/hair/kit.mjs) fits both LODs to the morphed LOD0 scalp at assembly. The crown uses `head` socket coordinates, which already include the `height_delta` offset. On styles that reach the shoulders, weights shift from `head` at the roots towards `spine_03` at the tips. Cards and backing share the same weights.

Without physics the lengths follow this static skin. [Hair physics](hair-physics.md) is opt-in and makes them swing, lag behind the head and slide over the shoulders. Hair contributes nothing to floor or seat contact.

Hats and headphones press the hair below them to within about 4 mm of the scalp, and headbands, clips and pins press the strands under them. Hearing aids taper the hair around the ear. On a cochlear processor, `hairCover` controls how much of the coil and cable the hair covers. See [accessories with hair](accessories.md#with-hair). Scarves and collars leave the hair as it is, so check their clearance during head turns.

## Verification

After [building both bases](building.md), run `HUMAN_BASES=build node --test tests/hair*.test.mjs`. The suites check attachment, materials, atlas coverage, disposal, skin weights and motion, and that the transition hairs cover each visible band of the hairline, stay finer and shorter than the cards around them and lie on the skin clear of the ears and eyes. At the `live` level they check skin intersections for every style on both bases and LODs, over several builds, with the head level, turned and tilted.

Studio checks cover a 45° turn with `bun` and a 25° downward look with `braid` and `long`. The tests check the full card surfaces, including transparent areas. They also measure hair coverage above both ears on the afro.

To verify the Cycles groom on both bases, run `HUMAN_BASES=build BLENDER=blender node --test tests/hair-groom.test.mjs`. This checks the curved fibres against the face with each pair of glasses at rest. The panto frames also get a blink and a downward look with a head turn and raised brows.
