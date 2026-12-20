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
- `studio` uses a 1024 × 1024 texture and, on all but the coils and locs, adds more overlapping cards and flyaways at LOD0.
- `low` starts at LOD1 and uses solid locks without a hair texture.

Override `detail.hair` with `'solid'` or `'cards'`. On `low`, `'cards'` uses the standard cards. `human.setLOD(1)` switches hair and body meshes together and keeps the material and texture.

## Styles

“Motion” is the preset that [hair physics](hair-physics.md#tuning) uses for the free lengths of a style. A dash marks a style that stays rigid on the head.

### Short

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `short` | Side-part crop | – | 76,700 | 147,800 | 3,500 | 12,200 | 2,100 |
| `buzz` | Buzz cut | – | 79,400 | 153,900 | 6,600 | 12,200 | 2,100 |
| `textured_crop` | Textured crop | – | 67,800 | 132,000 | 3,400 | 12,200 | 2,100 |
| `fade` | Taper fade | – | 79,100 | 156,100 | 4,600 | 12,200 | 2,100 |
| `side_part` | Tapered side part | – | 101,200 | 203,500 | 4,100 | 12,200 | 2,100 |
| `pixie` | Pixie crop | `straight` | 107,800 | 213,100 | 5,000 | 14,900 | 3,100 |

### Medium

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `bob` | Chin bob | `straight` | 87,900 | 139,600 | 16,400 | 50,600 | 14,400 |
| `french_bob` | French bob with fringe | `straight` | 100,500 | 162,400 | 19,700 | 54,600 | 17,200 |
| `wavy_bob` | Wavy bob, side part | `wavy` | 104,600 | 165,600 | 17,400 | 56,500 | 14,400 |
| `lob` | Sleek long bob | `straight` | 103,800 | 166,000 | 19,300 | 57,100 | 17,200 |
| `shag` | Shag with curtain fringe | `wavy` | 116,800 | 188,200 | 22,400 | 60,700 | 19,300 |
| `shoulder_layers` | Shoulder-length layers | `wavy` | 113,100 | 181,500 | 21,100 | 60,600 | 18,600 |
| `curtain_bangs` | Mid-length with curtain bangs | `straight` | 117,600 | 188,400 | 24,000 | 60,700 | 21,600 |

### Long

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `long` | Long, swept back | `straight` | 90,800 | 144,900 | 14,300 | 69,000 | 16,600 |
| `long_straight` | Long and sleek | `straight` | 90,000 | 145,400 | 14,300 | 69,000 | 16,600 |
| `long_waves` | Long loose waves | `wavy` | 90,800 | 145,000 | 14,400 | 69,000 | 16,600 |
| `long_layers` | Long layers, side part | `straight` | 90,700 | 145,800 | 14,300 | 69,000 | 16,600 |
| `half_up` | Half up, half down | `straight` | 79,600 | 129,500 | 12,500 | 62,400 | 14,800 |
| `long_fringe` | Long with a soft fringe | `straight` | 93,400 | 148,800 | 14,700 | 71,700 | 17,300 |

### Curls, coils and locs

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `afro` | Rounded afro | – | 78,100 | 78,100 | 12,400 | 31,700 | 5,900 |
| `short_curls` | Short tapered curls | – | 55,700 | 55,700 | 9,500 | 30,200 | 5,400 |
| `twist_out` | Twist-out | – | 75,600 | 75,600 | 8,200 | 31,700 | 5,900 |
| `curly_bob` | Curly bob | `curly` | 65,600 | 74,100 | 9,400 | 139,700 | 16,700 |
| `long_curls` | Long ringlets | `curly` | 101,200 | 109,700 | 12,700 | 221,200 | 26,000 |
| `locs` | Shoulder-length locs | `coily` | 59,500 | 59,500 | 11,900 | 40,700 | 9,700 |

### Updos, tails and braids

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `ponytail` | High ponytail | `tail` | 88,900 | 123,100 | 7,200 | 51,100 | 13,100 |
| `braid` | Low braid | `braid` | 71,800 | 85,500 | 6,400 | 46,400 | 11,100 |
| `bun` | High bun | – | 82,500 | 118,600 | 7,400 | 51,900 | 13,300 |
| `low_ponytail` | Low ponytail | `tail` | 89,700 | 123,000 | 7,200 | 51,100 | 13,100 |
| `chignon` | Chignon | – | 82,900 | 118,100 | 7,300 | 51,900 | 13,300 |
| `pigtails` | Pigtails | `tail` | 121,200 | 166,400 | 9,600 | 57,200 | 15,200 |
| `twin_braids` | Twin braids | `braid` | 115,600 | 140,000 | 11,200 | 54,400 | 13,300 |
| `side_braid` | Side braid | `braid` | 71,000 | 85,800 | 6,400 | 46,400 | 11,100 |

The last five columns are triangle counts on the female base, rounded to the nearest hundred. They include the backing and precede alpha testing. Both card presets share the same LOD1 topology.

## Materials and export

[The card generator](../src/strands.mjs) packs four strand groups into one seeded RGBA texture shared by both LODs. Curls, coils and locs use [a texture of coiled fibres](../src/hair/coils.mjs) instead. On textured bases, `appearance.hairSample` adds brightness variation from the [CC0 `long01` sample](../LICENSE-ASSETS.md) to the other styles. Strands thin out towards the hairline to soften it. A recessed solid backing fills gaps at a distance.

On export, multiply the card texture’s linear RGB by the linear vertex colour and material tint (`color`). Preserve the UVs (V runs from root to tip), double-sided rendering, alpha testing at 0.35 and depth writes. `human.dispose()` releases the geometries, materials and texture.

## Fit and motion

[The generator](../src/hair/kit.mjs) fits both LODs to the morphed LOD0 scalp at assembly. The crown uses `head` socket coordinates, which already include the `height_delta` offset. On styles that reach the shoulders, weights shift from `head` at the roots towards `spine_03` at the tips. Cards and backing share the same weights.

Without physics the lengths follow this static skin. [Hair physics](hair-physics.md) is opt-in and makes them swing, lag behind the head and slide over the shoulders. Hair contributes nothing to floor or seat contact.

Hats and headphones press the hair below them to within about 4 mm of the scalp, and headbands, clips and pins press the strands under them. Hearing aids taper the hair around the ear. On a cochlear processor, `hairCover` controls how much of the coil and cable the hair covers. See [accessories with hair](accessories.md#with-hair). Scarves and collars leave the hair as it is, so check their clearance during head turns.

## Verification

After [building both bases](building.md), run `HUMAN_BASES=build node --test tests/hair*.test.mjs`. The suites check attachment, materials, atlas coverage, disposal, skin weights and motion. At standard quality they check skin intersections for every style on both bases and LODs, over several builds, with the head level, turned and tilted.

Studio checks cover a 45° turn with `bun` and a 25° downward look with `braid` and `long`. The tests detect surface crossings across the full cards, including transparent areas. They impose no minimum gap.
