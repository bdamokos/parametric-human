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
- `studio` uses a 1024 × 1024 texture and, on all but the coils and locs, adds more overlapping cards and flyaways at LOD0. Every style with [transition hairs](#hairline-and-partings) gets more of them.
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
| `bob` | Chin bob | `straight` | 129,900 | 210,200 | 25,700 | 66,900 | 23,700 |
| `french_bob` | French bob with fringe | `straight` | 101,000 | 163,600 | 19,600 | 54,600 | 17,200 |
| `wavy_bob` | Wavy bob, side part | `wavy` | 107,000 | 170,600 | 17,500 | 56,500 | 14,400 |
| `lob` | Sleek long bob | `straight` | 106,200 | 170,900 | 19,300 | 57,100 | 17,200 |
| `shag` | Shag with curtain fringe | `wavy` | 117,300 | 189,500 | 22,500 | 60,700 | 19,300 |
| `shoulder_layers` | Shoulder-length layers | `wavy` | 115,500 | 186,400 | 21,100 | 60,600 | 18,600 |
| `curtain_bangs` | Mid-length with curtain bangs | `straight` | 118,200 | 189,600 | 24,000 | 60,700 | 21,600 |

### Long

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `long` | Long, swept back | `straight` | 93,300 | 149,900 | 14,300 | 69,000 | 16,600 |
| `long_straight` | Long and sleek | `straight` | 92,400 | 150,300 | 14,300 | 69,000 | 16,600 |
| `long_waves` | Long loose waves | `wavy` | 93,200 | 149,900 | 14,400 | 69,000 | 16,600 |
| `long_layers` | Long layers, side part | `straight` | 93,100 | 150,700 | 14,300 | 69,000 | 16,600 |
| `half_up` | Half up, half down | `straight` | 85,000 | 140,300 | 12,500 | 62,400 | 14,800 |
| `long_fringe` | Long with a soft fringe | `straight` | 95,900 | 153,700 | 14,700 | 71,700 | 17,300 |

### Curls, coils and locs

| ID | Style | Motion | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `afro` | Rounded afro | – | 67,200 | 69,600 | 11,500 | 31,700 | 5,900 |
| `short_curls` | Short tapered curls | – | 50,000 | 52,400 | 9,000 | 30,200 | 5,400 |
| `twist_out` | Twist-out | – | 65,000 | 67,400 | 7,900 | 31,700 | 5,900 |
| `curly_bob` | Curly bob | `curly` | 47,500 | 56,900 | 9,200 | 121,500 | 15,800 |
| `long_curls` | Long ringlets | `curly` | 110,400 | 119,900 | 13,700 | 307,500 | 29,900 |
| `locs` | Shoulder-length locs | `coily` | 87,700 | 87,700 | 13,600 | 61,600 | 11,200 |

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

Where the hair meets the skin, every combed, tied and curled style thins out into fine transition hairs instead of ending at the edge of its cap: baby hairs along the brow and temples, a taper down the front of each sideburn, short hairs along the edge above the ears and wisps at the nape. They lie on the skin, under the edge of the cap where it bridges the hollow of the temples. Over the neck and jaw, which move under the head, they keep the room the cap keeps there. Each grows the way hair grows there: down and back at the temples, forwards on a sideburn, back along the edge above the ear and in towards the middle at the nape. Most root just inside the hairline and get shorter and sparser across it.

- Tied styles pull them back towards the tie and let a few escape at the temples and nape.
- Curls, coils and twist-outs get short coiled edge hairs.
- Loose lengths that cover the ears or the nape leave those bands out, and a full fringe leaves out the brow.
- Nothing grows over the ear itself.
- The short cuts in [Short](#short) and the locs grow their own hairline from roots fitted to the skin.

Six flyaways (14 at `studio`) rise off the crown, clear of the face and ears. They ride on the head with the crown. On the free lengths, wisps that leave the locks follow the same guide chains as the cards around them. Curls and coils have no flyaways.

Partings wander a little on their way from the front hairline to the crown, each along its own course. Strand cards darken towards the root, so the hair grows out of the scalp and a parting reads as depth.

A seeded generator places every transition hair and flyaway, so the same recipe always gives the same hairline. They exist only at LOD0. The crown's card mesh lists their vertices in `userData.fine` as `{ start, strays, end }`: baby hairs from `start`, flyaways from `strays`. A parted style lists points along its parting in `userData.parting`, in the space of its crown mesh.

## Fit and motion

[The generator](../src/hair/kit.mjs) fits both LODs to the morphed LOD0 scalp at assembly. The crown uses `head` socket coordinates, which already include the `height_delta` offset. On styles that reach the shoulders, weights shift from `head` at the roots towards `spine_03` at the tips. Cards and backing share the same weights.

Without physics the lengths follow this static skin. [Hair physics](hair-physics.md) is opt-in and makes them swing, lag behind the head and slide over the shoulders. Hair contributes nothing to floor or seat contact.

Hats and headphones press the hair below them to within about 4 mm of the scalp, and headbands, clips and pins press the strands under them. Hearing aids taper the hair around the ear. On a cochlear processor, `hairCover` controls how much of the coil and cable the hair covers. See [accessories with hair](accessories.md#with-hair). Scarves and collars leave the hair as it is, so check their clearance during head turns.

## Verification

After [building both bases](building.md), run `HUMAN_BASES=build node --test tests/hair*.test.mjs`. The suites check attachment, materials, atlas coverage, disposal, skin weights and motion, and that the transition hairs cover each visible band of the hairline, stay finer and shorter than the cards around them and lie on the skin clear of the ears and eyes. At standard quality they check skin intersections for every style on both bases and LODs, over several builds, with the head level, turned and tilted.

Studio checks cover a 45° turn with `bun` and a 25° downward look with `braid` and `long`. The tests detect surface crossings across the full cards, including transparent areas. They impose no minimum gap.
