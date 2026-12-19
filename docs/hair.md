# Hairstyles

Set `hair` to a style ID or `{ id, color }`. `library.hair.ids()` lists the available styles.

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
- `studio` adds more overlapping cards and flyaways at LOD0 and uses a 1024 × 1024 texture.
- `low` starts at LOD1 and uses solid locks without a hair texture.

Override `detail.hair` with `'solid'` or `'cards'`. On `low`, `'cards'` uses the standard cards. `human.setLOD(1)` switches hair and body meshes together and keeps the material and texture.

Triangle counts include the backing and precede alpha testing. Both card presets share the same LOD1 topology.

| ID | Shape | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `short` | Side part and swept crest | 27,280 | 48,680 | 6,170 | 30,648 | 5,360 |
| `bob` | Parted hair curled in at the jaw | 61,208 | 110,224 | 10,586 | 51,816 | 9,936 |
| `ponytail` | High tie and tapered tail | 78,128 | 140,296 | 12,666 | 47,172 | 10,384 |
| `braid` | Low tie with three interwoven locks | 77,112 | 138,524 | 12,586 | 46,956 | 10,384 |
| `bun` | High coiled knot | 78,462 | 141,334 | 12,652 | 47,604 | 10,464 |
| `long` | Shorter front locks with the rest swept behind the shoulders | 80,472 | 145,128 | 12,904 | 64,272 | 12,688 |

## Materials and export

[The card generator](../src/strands.mjs) packs four strand groups into one seeded RGBA texture shared by both LODs. On textured bases, `appearance.hairSample` adds brightness variation from the [CC0 `long01` sample](../LICENSE-ASSETS.md). Three zones of decreasing root density soften the hairline. A recessed solid backing fills gaps at a distance.

On export, multiply the card texture’s linear RGB by the linear vertex colour and material tint (default `#4d3025`). Preserve the UVs (V runs from root to tip), double-sided rendering, alpha testing at 0.35 and depth writes. `human.dispose()` releases the geometries, materials and texture.

## Fit and motion

[The generator](../src/hair.mjs) fits both LODs to the morphed LOD0 scalp at assembly. The crown uses `head` socket coordinates, which already include the `height_delta` offset. On `ponytail`, `braid` and `long`, weights shift from `head` at the roots towards `spine_03` at the tips. Cards and backing share the same weights.

Hair has no strand dynamics or collision response and contributes nothing to floor or seat contact. Check clearance around headwear and collars during head turns.

## Verification

After [building both bases](building.md), run `HUMAN_BASES=build node --test tests/hair.test.mjs`. The suite checks attachment, materials, atlas coverage, disposal, skin weights and motion. At standard quality it checks skin intersections for every style on both bases and LODs in three poses.

- Default build and pose
- Soft build, full face softness, positive height limit and 45° head turn
- Older adult, narrow face, negative height limit and 25° downward look

Studio checks cover the turn with `bun` and the downward look with `braid` and `long`. The tests detect surface crossings across the full cards, including transparent areas. They impose no minimum gap.
