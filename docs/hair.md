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

Override `detail.hair` with `'solid'` or `'cards'`. On `low`, `'cards'` uses the standard cards. `human.setLOD(1)` switches hair and body meshes together and keeps the material and texture.

## Styles

“Motion” is the preset that [hair physics](hair-physics.md#tuning) uses for the free lengths of a style. A dash marks a style that stays rigid on the head.

### Short

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `short` | Side-part crop | – | 82,100 | 160,900 | 3,500 | 12,200 | 2,100 |
| `buzz` | Buzz cut | – | 84,700 | 164,500 | 6,600 | 12,200 | 2,100 |
| `textured_crop` | Textured crop | – | 72,900 | 141,900 | 3,400 | 12,200 | 2,100 |
| `fade` | Taper fade | – | 100,200 | 192,200 | 6,900 | 12,200 | 2,100 |
| `side_part` | Tapered side part | – | 109,000 | 212,400 | 4,100 | 12,200 | 2,100 |
| `pixie` | Pixie crop | `straight` | 111,300 | 225,400 | 5,000 | 14,900 | 3,100 |

### Medium

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `bob` | Chin bob | `straight` | 133,700 | 217,700 | 25,700 | 66,900 | 23,700 |
| `french_bob` | French bob with fringe | `straight` | 104,800 | 171,100 | 19,600 | 54,600 | 17,200 |
| `wavy_bob` | Wavy bob, side part | `wavy` | 110,800 | 178,100 | 17,500 | 56,500 | 14,400 |
| `lob` | Sleek long bob | `straight` | 110,000 | 178,500 | 19,300 | 57,100 | 17,200 |
| `shag` | Shag with curtain fringe | `wavy` | 124,800 | 204,600 | 22,500 | 60,700 | 19,300 |
| `shoulder_layers` | Shoulder-length layers | `wavy` | 123,100 | 201,500 | 21,100 | 60,600 | 18,600 |
| `curtain_bangs` | Mid-length with curtain bangs | `straight` | 120,100 | 193,400 | 24,000 | 60,700 | 21,600 |

### Long

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `long` | Long, swept back | `straight` | 115,600 | 172,100 | 15,900 | 69,000 | 16,600 |
| `long_straight` | Long and sleek | `straight` | 114,700 | 172,600 | 15,900 | 69,000 | 16,600 |
| `long_waves` | Long loose waves | `wavy` | 115,500 | 172,200 | 15,900 | 69,000 | 16,600 |
| `long_layers` | Long layers, side part | `straight` | 115,400 | 173,000 | 15,900 | 69,000 | 16,600 |
| `half_up` | Half up, half down | `straight` | 118,000 | 185,100 | 15,800 | 71,500 | 17,200 |
| `long_fringe` | Long with a soft fringe | `straight` | 115,300 | 171,400 | 16,300 | 71,700 | 17,300 |

### Curls, coils and locs

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `afro` | Rounded afro | – | 79,200 | 90,300 | 13,200 | 31,700 | 5,900 |
| `short_curls` | Short tapered curls | – | 50,000 | 52,400 | 9,000 | 30,200 | 5,400 |
| `twist_out` | Twist-out | – | 65,000 | 67,400 | 7,900 | 31,700 | 5,900 |
| `curly_bob` | Curly bob | `curly` | 47,500 | 56,900 | 9,200 | 121,500 | 15,800 |
| `long_curls` | Long ringlets | `curly` | 110,400 | 119,900 | 13,700 | 307,500 | 29,900 |
| `locs` | Shoulder-length locs | `coily` | 108,000 | 122,900 | 13,700 | 61,500 | 11,200 |

### Updos, tails and braids

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `ponytail` | High ponytail | `tail` | 94,300 | 133,900 | 7,200 | 51,100 | 13,100 |
| `braid` | Low braid | `braid` | 77,200 | 96,300 | 6,400 | 46,400 | 11,100 |
| `bun` | High bun | – | 88,000 | 129,400 | 7,400 | 51,900 | 13,300 |
| `low_ponytail` | Low ponytail | `tail` | 95,100 | 133,800 | 7,200 | 51,100 | 13,100 |
| `chignon` | Chignon | – | 88,300 | 128,900 | 7,300 | 51,900 | 13,300 |
| `pigtails` | Pigtails | `tail` | 126,600 | 177,300 | 9,600 | 57,200 | 15,200 |
| `twin_braids` | Twin braids | `braid` | 120,900 | 150,800 | 11,200 | 54,400 | 13,300 |
| `side_braid` | Side braid | `braid` | 76,400 | 96,600 | 6,400 | 46,400 | 11,100 |

The last five columns are triangle counts on the female base, rounded to the nearest hundred. They include the backing and precede alpha testing. Both card presets share the same LOD1 topology.

## Materials and export

[The card generator](../src/strands.mjs) packs four strand groups into one seeded RGBA texture shared by both LODs. Curls, coils and locs use [a texture of coiled fibres](../src/hair/coils.mjs) instead. On textured bases, `appearance.hairSample` adds brightness variation from the [CC0 `long01` sample](../LICENSE-ASSETS.md) to the other styles. Strands thin out towards the hairline to soften it. A recessed solid backing fills gaps at a distance.

On export, multiply the card texture’s linear RGB by the linear vertex colour and material tint (`color`). Preserve the UVs (V runs from root to tip), double-sided rendering, alpha testing at 0.35 and depth writes. `human.dispose()` releases the geometries, materials and texture.

## Hairline and partings

With cards at LOD0, every style has short, fine hairs along its exposed hairline. They sweep back at the temples, lean forward on the sideburns and turn in towards the middle at the nape. Most roots sit just inside the hairline. Strands get shorter and sparser towards bare skin.

- Short cuts follow the fitted outline of the ears. Baby hairs stay within the local clipper length, including the stubble of a fade.
- Medium and long cuts split the front locks into groups of wisps with different bends and lengths. They follow the same motion guides as their locks. A tucked side leaves the ear exposed.
- Tied styles sweep the hair towards the tie and let a few fine hairs escape.
- Curls, coils and locs have coiled edge hairs. On an afro, short coils follow the top of each ear. Where the temple arms of glasses cross the hairline, only the affected curls lift over the frames. On locs, the scalp shows through irregular partings between groups of roots that twist together into each loc.

Cards darken towards the roots. A seeded generator gives the same recipe the same hairline and partings. On combed and tied styles, six flyaways (14 at `studio`) rise above the crown. The short cuts vary their loose hairs with the length of the cut.

For tools that inspect a hairstyle, `userData.fine` on the crown cards gives the vertex ranges `[start, strays)` for baby hairs and `[strays, end)` for crown flyaways. On the cards of loose lengths, `userData.temples` lists the `[start, end)` ranges of the temple wisps. Where present, `userData.parting` gives the line of the parting in crown mesh coordinates.

## Cycles portraits

[The style renderer](../scripts/studio/style-render.py) combs the strand cards into tapered curves. At `studio` quality it also uses the posed brow and lash meshes as guides. Brow hairs cross as they follow the arch. The upper and lower lashes fan out from the visible lid margins, including during a blink. The renderer checks each brow and lash curve and its radius against the skin, waterlines, eyes and accessories before adding it. Set `PLATE_FIBRES=0` to render the original meshes.

## Fit and motion

[The generator](../src/hair/kit.mjs) fits both LODs to the morphed LOD0 scalp at assembly. The crown uses `head` socket coordinates, which already include the `height_delta` offset. On styles that reach the shoulders, weights shift from `head` at the roots towards `spine_03` at the tips. Cards and backing share the same weights.

Without physics the lengths follow this static skin. [Hair physics](hair-physics.md) is opt-in and makes them swing, lag behind the head and slide over the shoulders. Hair contributes nothing to floor or seat contact.

Hats and headphones press the hair below them to within about 4 mm of the scalp, and headbands, clips and pins press the strands under them. Hearing aids taper the hair around the ear. On a cochlear processor, `hairCover` controls how much of the coil and cable the hair covers. See [accessories with hair](accessories.md#with-hair). Scarves and collars leave the hair as it is, so check their clearance during head turns.

## Verification

After [building both bases](building.md), run `HUMAN_BASES=build node --test tests/hair*.test.mjs`. The suites check attachment, materials, atlas coverage, disposal, skin weights and motion, and that the transition hairs cover each visible band of the hairline, stay finer and shorter than the cards around them and lie on the skin clear of the ears and eyes. At standard quality they check skin intersections for every style on both bases and LODs, over several builds, with the head level, turned and tilted.

Studio checks cover a 45° turn with `bun` and a 25° downward look with `braid` and `long`. The tests check the full card surfaces, including transparent areas. They also measure hair coverage above both ears on the afro.

To verify the Cycles groom on both bases, run `HUMAN_BASES=build BLENDER=blender node --test tests/hair-groom.test.mjs`. This checks the curved fibres against the face with each pair of glasses at rest. The panto frames also get a blink and a downward look with a head turn and raised brows.
