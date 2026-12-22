# Hairstyles

Set `hair` to a [style ID](#styles) or `{ id, color }`. Every style fits both bases. `library.hair.ids()` lists the available styles.

```js
import { assembleHuman, library } from 'parametric-human';

const styles = library.hair.ids();
const human = assembleHuman(base, {
  quality: 'studio',
  hair: { id: 'braid', color: '#794530' },
  morphs: { face_narrow: .35, height_delta: .6 },
});
human.setPose({ joints: { head: { yaw: 35 } } });
```

## Choosing detail

- `standard` uses curved strand cards with a 512 × 512 texture.
- `studio` uses a 1024 × 1024 texture and adds more [transition hairs](#hairline-and-partings) at LOD0. Combed styles also get more overlapping cards.
- `low` starts at LOD1 and uses solid locks without a hair texture.

Each style is one groom with three ways to draw it: solid locks, strand cards, and [individual strands](#strands-for-film) for offline renders. They share the same roots, partings and outline, so a figure looks the same up close in a film frame and live at the edge of a scene.

Override `detail.hair` with `'solid'` or `'cards'`. On `low`, `'cards'` uses the standard cards. `human.setLOD(1)` switches hair and body meshes together and keeps the material and texture.

## Styles

“Motion” is the preset that [hair physics](hair-physics.md#tuning) uses for the free lengths of a style. A dash marks a style that stays rigid on the head.

### Short

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `short` | Side-part crop | – | 106,600 | 200,000 | 5,300 | 12,200 | 2,100 |
| `buzz` | Buzz cut | – | 65,600 | 131,100 | 6,200 | 12,200 | 2,100 |
| `textured_crop` | Textured crop | – | 91,700 | 172,600 | 5,000 | 12,200 | 2,100 |
| `fade` | Taper fade | – | 90,500 | 178,700 | 7,200 | 12,200 | 2,100 |
| `side_part` | Tapered side part | – | 131,200 | 245,600 | 5,700 | 12,200 | 2,100 |
| `pixie` | Pixie crop | `straight` | 111,200 | 210,500 | 5,500 | 14,900 | 3,100 |

### Medium

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `bob` | Chin bob | `straight` | 131,200 | 214,900 | 24,400 | 66,900 | 23,500 |
| `french_bob` | French bob with fringe | `straight` | 103,100 | 169,500 | 18,700 | 54,600 | 17,200 |
| `wavy_bob` | Wavy bob, side part | `wavy` | 109,100 | 176,100 | 16,700 | 56,500 | 14,400 |
| `lob` | Sleek long bob | `straight` | 108,300 | 176,400 | 18,300 | 57,100 | 17,100 |
| `shag` | Shag with curtain fringe | `wavy` | 130,900 | 215,400 | 22,500 | 63,500 | 20,200 |
| `shoulder_layers` | Shoulder-length layers | `wavy` | 121,100 | 199,200 | 20,100 | 60,600 | 18,400 |
| `curtain_bangs` | Mid-length with curtain bangs | `straight` | 128,600 | 209,100 | 24,400 | 63,700 | 23,000 |

### Long

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `long` | Long, swept back | `straight` | 114,100 | 171,700 | 15,900 | 69,000 | 16,600 |
| `long_straight` | Long and sleek | `straight` | 114,900 | 170,200 | 15,900 | 69,000 | 16,600 |
| `long_waves` | Long loose waves | `wavy` | 158,200 | 235,400 | 21,200 | 90,100 | 22,600 |
| `long_layers` | Long layers, side part | `straight` | 115,200 | 172,100 | 15,900 | 69,000 | 16,600 |
| `half_up` | Half up, half down | `straight` | 117,300 | 185,000 | 15,800 | 71,500 | 17,200 |
| `long_fringe` | Long with a soft fringe | `straight` | 114,900 | 170,200 | 16,200 | 71,700 | 17,300 |

### Curls, coils and locs

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `afro` | Rounded afro | – | 104,000 | 116,400 | 14,500 | 31,700 | 5,900 |
| `short_curls` | Short tapered curls | – | 112,300 | 127,100 | 15,300 | 31,300 | 5,800 |
| `twist_out` | Twist-out | – | 103,200 | 115,900 | 11,000 | 31,700 | 5,900 |
| `curly_bob` | Curly bob | `curly` | 54,200 | 63,500 | 9,600 | 122,800 | 16,400 |
| `long_curls` | Long ringlets | `curly` | 108,800 | 118,100 | 13,300 | 278,300 | 25,700 |
| `locs` | Shoulder-length locs | `coily` | 99,500 | 99,500 | 15,600 | 56,200 | 8,500 |

### Updos, tails and braids

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `ponytail` | High ponytail | `tail` | 97,600 | 136,700 | 7,000 | 51,100 | 13,100 |
| `braid` | Low braid | `braid` | 80,500 | 100,000 | 6,300 | 46,400 | 11,100 |
| `bun` | High bun | – | 91,000 | 132,000 | 7,000 | 51,900 | 13,300 |
| `low_ponytail` | Low ponytail | `tail` | 97,900 | 136,000 | 7,000 | 51,100 | 13,100 |
| `chignon` | Chignon | – | 91,100 | 131,100 | 7,000 | 51,900 | 13,300 |
| `pigtails` | Pigtails | `tail` | 128,600 | 179,000 | 9,200 | 57,200 | 15,200 |
| `twin_braids` | Twin braids | `braid` | 124,000 | 153,600 | 11,200 | 54,400 | 13,300 |
| `side_braid` | Side braid | `braid` | 79,800 | 99,700 | 6,300 | 46,400 | 11,100 |

The last five columns are triangle counts on the female base, rounded to the nearest hundred. They include the backing, not the [follicle layer](#follicles), and precede alpha testing. Both card presets share the same LOD1 topology.

## Materials and export

[The card generator](../src/strands.mjs) packs four strand groups into one seeded RGBA texture shared by both LODs. Curls, coils and locs use [a texture of coiled fibres](../src/hair/coils.mjs) instead. On textured bases, `appearance.hairSample` adds brightness variation from the [CC0 `long01` sample](../LICENSE-ASSETS.md) to the other styles. Strands thin out towards the hairline to soften it. A recessed solid backing fills gaps at a distance.

[The hair shader](../src/hair/shading.mjs) lights each strand along its direction with the two highlights of a hair fibre, a clear one at the root side and a coloured one towards the tip. Every vertex carries the share of the sky that reaches it through the hair around it, measured on the finished style, so partings, the inside of a curl and the underside of long hair are dark without extra passes.

On export, multiply the card texture’s linear RGB by the linear vertex colour and material tint (`color`). Preserve the UVs (V runs from root to tip), double-sided rendering, alpha testing at 0.35 and depth writes. `human.dispose()` releases the geometries, materials and texture.

## Follicles

[A layer on the scalp](../src/hair/scalp.mjs) draws the roots and the shortest hair on the skin itself. It fades a clipper cut from bare skin to full tone, softens the hairline and darkens the skin that a parting or the space between locs shows. Up close it resolves into single hairs that run out of the whorl. At a distance it becomes a smooth tone. The layer shares the vertices of the body, so it follows every pose and expression, and costs one more pass over the head.

A style chooses the share of the skin its roots cover with the `follicles` option of `defineStyle`.

## Strands for film

```js
import { hairStrands } from 'parametric-human';

human.setPose(pose); // cloth and hair motion included
const { points, counts, radius, color, roughness } = hairStrands(human, { limit: 160000 });
```

`hairStrands` turns the hair on the scalp of a posed figure, follicles included, into curves in world space. Facial hair, brows and lashes keep their meshes.

| Field | Meaning |
| --- | --- |
| `points` | xyz of every point in metres, strand after strand, root to tip |
| `counts` | points in each strand |
| `radius` | metres for every point, thinner towards the tip |
| `color` | linear RGB of each strand |
| `roughness` | one value for all the strands |

A strand keeps its place in the list while the figure moves, so the frames of a shot fit together and motion blur works. `limit` bounds the number of strands: a style with more keeps a share of them, each a little thicker. `spacing` is the longest straight piece of a strand, 7 mm by default. A style takes 0.5 to 4.5 s.

## Hairline and partings

With cards at LOD0, a style has short, fine hairs along its exposed hairline. On `buzz`, `fade` and `locs` the [follicles](#follicles) draw that edge instead. They sweep back at the temples, lean forward on the sideburns and turn in towards the middle at the nape. Most roots sit just inside the hairline. Strands get shorter and sparser towards bare skin.

- Clipped and gathered hair follows the fitted outline of the ears, a few millimetres off the rim. Baby hairs stay within the local clipper length.
- Medium and long cuts split the front locks into groups of wisps with different bends and lengths. They follow the same motion guides as their locks. A tucked side leaves the ear exposed.
- Tied styles sweep the hair towards the tie and let a few fine hairs escape.
- Curls and coils have coiled edge hairs. On an afro, short coils follow the top of each ear. Where the temple arms of glasses cross the hairline, only the affected curls lift over the frames. On locs, the scalp shows through irregular partings between groups of roots that twist together into each loc.

Cards darken towards the roots. A seeded generator gives the same recipe the same hairline and partings. On combed and tied styles, six flyaways (14 at `studio`) rise above the crown. The short cuts vary their loose hairs with the length of the cut.

For tools that inspect a hairstyle, `userData.fine` on the crown cards gives the vertex ranges `[start, strays)` for baby hairs and `[strays, end)` for crown flyaways. On the cards of loose lengths, `userData.temples` lists the `[start, end)` ranges of the temple wisps. Where present, `userData.parting` gives the line of the parting in crown mesh coordinates.

## Cycles portraits

[The style renderer](../scripts/studio/style-render.py) renders the strands of `hairStrands` with a hair shader. At `studio` quality it also uses the posed brow and lash meshes as guides. Brow hairs cross as they follow the arch. The upper and lower lashes fan out from the visible lid margins, including during a blink. The renderer checks each brow and lash curve and its radius against the skin, waterlines, eyes and accessories before adding it. Set `PLATE_FIBRES=0` to render the original meshes.

## Fit and motion

[The generator](../src/hair/kit.mjs) fits both LODs to the morphed LOD0 scalp at assembly. The crown uses `head` socket coordinates, which already include the `height_delta` offset. On styles that reach the shoulders, weights shift from `head` at the roots towards `spine_03` at the tips. Cards and backing share the same weights.

Without physics the lengths follow this static skin. [Hair physics](hair-physics.md) is opt-in and makes them swing, lag behind the head and slide over the shoulders. Hair contributes nothing to floor or seat contact.

Hats and headphones press the hair below them to within about 4 mm of the scalp, and headbands, clips and pins press the strands under them. Hearing aids taper the hair around the ear. On a cochlear processor, `hairCover` controls how much of the coil and cable the hair covers. See [accessories with hair](accessories.md#with-hair). Scarves and collars leave the hair as it is, so check their clearance during head turns.

## Verification

After [building both bases](building.md), run `HUMAN_BASES=build node --test tests/hair*.test.mjs`. The suites check attachment, materials, atlas coverage, disposal, skin weights and motion, and that the transition hairs cover each visible band of the hairline, stay finer and shorter than the cards around them and lie on the skin clear of the ears and eyes. At standard quality they check skin intersections for every style on both bases and LODs, over several builds, with the head level, turned and tilted.

Studio checks cover a 45° turn with `bun` and a 25° downward look with `braid` and `long`. The tests check the full card surfaces, including transparent areas. They also measure hair coverage above both ears on the afro.

To verify the Cycles groom on both bases, run `HUMAN_BASES=build BLENDER=blender node --test tests/hair-groom.test.mjs`. This checks the curved fibres against the face with each pair of glasses at rest. The panto frames also get a blink and a downward look with a head turn and raised brows.
