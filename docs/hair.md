# Hairstyles

Both adult bases take one hairstyle per recipe. Pass its ID or an object with a tint. Omit `hair` to leave the scalp bare.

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

Override just the hair with `detail: { hair: 'solid' }` or `detail: { hair: 'cards' }` in the recipe. A card override on `low` uses the standard cards. Call `human.setLOD(1)` to switch the hair and body together. Switching LOD keeps the selected material and texture.

Triangle counts cover the complete hairstyle, including its backing. The two card settings use the same reduced LOD1 topology. Counts are before alpha testing.

| ID | Shape | Standard LOD0 | Studio LOD0 | Cards LOD1 | Solid LOD0 | Solid LOD1 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `short` | Side part and swept crest | 27,280 | 48,680 | 6,170 | 30,648 | 5,360 |
| `bob` | Parted hair curled in at the jaw | 61,208 | 110,224 | 10,586 | 51,816 | 9,936 |
| `ponytail` | High tie and tapered tail | 78,128 | 140,296 | 12,666 | 47,172 | 10,384 |
| `braid` | Low tie with three interwoven locks | 77,112 | 138,524 | 12,586 | 46,956 | 10,384 |
| `bun` | High coiled knot | 78,462 | 141,334 | 12,652 | 47,604 | 10,464 |
| `long` | Shorter front locks with the rest swept behind the shoulders | 80,472 | 145,128 | 12,904 | 64,272 | 12,688 |

## Materials and export

[The card generator](../src/strands.mjs) draws four groups of strands into one seeded RGBA texture. When available, `appearance.hairSample` supplies brightness variation along each strand from the [CC0 `long01` lock](../LICENSE-ASSETS.md). The denser groups cover the locks. The comb staggers the roots in three zones from dense to wispy. Sparse strands cross the hairline, drift over neighbouring locks and extend past the tips. A recessed solid backing fills the gaps at a distance. Both LODs share a texture and card material within each figure.

Keep the UVs, linear vertex colours and material tint (default `#4d3025`) on export. Multiply the card texture's linear RGB by the vertex colour and tint. Sample V from root to tip. Preserve double-sided rendering, alpha testing at 0.35 and depth writes. Discarding alpha turns the ribbons into solid strips. Call `human.dispose()` to release the geometries, materials and texture.

## Fit and motion

[The generator](../src/hair.mjs) measures the morphed LOD0 scalp during assembly. Both levels use that fit. The crown attaches to the `head` socket in its local coordinates, so the joint shift from `height_delta` applies once. On `ponytail`, `braid` and `long`, the roots follow `head` and the ends gradually take their motion from `spine_03`. Cards and their backing use the same weight calculation. Hair stays out of floor and seat contact calculations.

There is no strand simulation or collision response. Locks overlap by design. Check custom headwear, bulky collars and extreme combinations of head and shoulder motion in the intended pose.

## Verification

Run `HUMAN_BASES=build node --test tests/hair.test.mjs` after [building both bases](building.md). Tests check socket placement, detail and material selection, atlas coverage, resource disposal, skin weights and posed vertex motion. They check hair triangles against the posed skin at both levels for each base and style on standard quality in three cases.

- Default build and pose
- Soft build, full face softness, positive height limit and 45° head turn
- Older adult, narrow face, negative height limit and 25° downward look

At studio quality the tests repeat the turn with the bun and the downward look with the braid and long hair. Intersection tests include the entire cards, even where the texture is transparent. They detect surface crossings in the sampled poses without measuring a minimum gap.
