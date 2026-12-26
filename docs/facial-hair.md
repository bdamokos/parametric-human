# Facial hair

`facialHair` in a recipe grows stubble, a moustache or a beard on either base, independently of `hair`.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  skinHex: '#c28e72',
  hair: { id: 'short', color: '#382321' },
  facialHair: { id: 'full_beard', color: '#4a3022' },
  wardrobe: ['long_sleeve', 'trousers'],
});

scene.add(human.root);
human.setPose({
  joints: { head: { yaw: -6, pitch: 2 } },
  morphs: { expr_smile_duchenne: .46 },
});
```

Pass a style ID or `{ id, color }`. Without a `color`, the beard has the colour of the hair. With [`age`](ageing.md) its hairs turn white one by one, at much the same rate as those on the head. The beard has a small head start in middle age. The same `ageing.grey` setting moves both together. [`appearanceOf`](anthropometry.md#hair-skin-and-faces) gives sampled men facial hair as often as men of their age wear it.

## Styles

| `id` | Look | Triangles at LOD0 / LOD1 |
|---|---|---|
| `trim` | Close trimmed beard, sideburns and moustache | 41,200 / 13,400 |
| `stubble` | A few days of short growth over the jaw, chin, upper lip and upper neck, fading out on the cheeks | 33,500 / 10,000 |
| `moustache` | Natural moustache, parted under the nose and combed outwards | 10,400 / 1,500 |
| `goatee` | Moustache joined to a chin beard, with clean cheeks | 33,000 / 4,300 |
| `full_beard` | Medium-length beard with sideburns, longest at the chin | 57,700 / 9,600 |

Counts are for the male base. `library.facialHair.ids()` lists the styles, and `library.facialHair.register(id, part)` adds one of your own. Vertex colours vary by strand and darken the roots.

## Fit and motion

Each entry in `profiles` in [`facial-hair.mjs`](../src/facial-hair.mjs) sets a style's strand shape, density and `grow()` function, which returns the length, comb direction and edge falloff at a point on the skin. It uses millimetres from the midpoint between the eyes. Roots are spread by triangle area at the first pose, after studio subdivision.

`stubble` is made of solid tapered strands. The other styles use narrow cards that each carry a tuft of fine, curled fibres from a procedural texture, with sparser and shorter tufts towards the edge. With age, single fibres of the texture turn white, in red and fair beards more slowly than in dark ones. The outline, density and growth direction vary between the two sides of the face.

Beards keep their tone and width from further off. Fibres that are thinner than a pixel count by the part of it that they cover. Stubble fades into an even shade on the skin between about one and three metres in a full HD picture. That shade is part of the same mesh and opens in the shader, so exports and [baked crowds](crowd.md) get the hairs alone.

`human.setPose()` rebuilds each strand in head space from its root’s coordinates on the posed skin triangle. After direct bone edits, update the world matrices and call `human.plugins.get('facial-hair').afterPose()`.

LOD1 uses fewer, wider strands. Strands can intersect high collars or fold into the skin during extreme expressions.

## Verification

`node --test tests/facial-hair.test.mjs` checks repeatability, resource ownership and LOD switching. Set `HUMAN_BASES=build` after [building both bases](building.md) to check where each style grows and its triangle budget, and to track roots through a head turn, jaw opening, asymmetric smile and lip pucker.
