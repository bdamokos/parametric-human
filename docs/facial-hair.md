# Facial hair

`facialHair` in a recipe grows wisps, stubble, a moustache or a beard on a woman or a man, independently of `hair`. It is for adult figures: with an `age` below 18, or on the base of a child, assembly throws.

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

Pass a style ID or `{ id, color, density, patchy }`. Without a `color`, the beard has the colour of the hair. With [`age`](ageing.md) its hairs turn white one by one, at much the same rate as those on the head. The beard has a small head start in middle age. The same `ageing.grey` setting moves both together. [`appearanceOf`](anthropometry.md#hair-skin-and-faces) gives sampled men, and people with [testosterone](anthropometry.md#sex-and-gender), facial hair as often as men of their age wear it.

## Thin and patchy beards

| Option | Range | What it does |
|---|---|---|
| `density` | 0 to 1, by default 1 | How far the beard has come in. The corners of the upper lip and the chin fill first, then the jaw and the neck, and the cheeks last |
| `patchy` | 0 to 1, by default 0 | Thins the beard into islands a few centimetres wide, mostly on the cheeks and between the moustache and the chin |

Both work with every style. Such a beard, and `wisps`, is drawn hair by hair with the layer of the [body hair](body-hair.md#how-it-is-drawn) at LOD0. Thin places grow finer and shorter hairs, and the edge thins out.

```js
const recipes = [
  { facialHair: { id: 'stubble', density: .4, patchy: .5 } },    // the first year on testosterone, or a man of 19
  { facialHair: { id: 'full_beard', density: .4 } },             // a beard that never closes
  { facialHair: 'wisps' },                                       // hair on the upper lip and chin, as many women have
];
```

## Styles

| `id` | Look | Triangles at LOD0 / LOD1 |
|---|---|---|
| `trim` | Close trimmed beard, sideburns and moustache | 40,000 / 13,200 |
| `stubble` | A few days of short growth over the jaw, chin, upper lip and upper neck, fading out on the cheeks | 33,900 / 9,600 |
| `wisps` | A few long, soft hairs on the upper lip and under the chin | 2,000 single hairs / 800 |
| `moustache` | Natural moustache, parted under the nose and combed outwards | 11,000 / 1,500 |
| `goatee` | Moustache joined to a chin beard, with clean cheeks | 33,500 / 4,500 |
| `full_beard` | Medium-length beard with sideburns, longest at the chin | 56,300 / 9,600 |

Counts are for the male base. `library.facialHair.ids()` lists the styles, and `library.facialHair.register(id, part)` adds one of your own. Vertex colours vary by strand and darken the roots.

## Fit and motion

Each entry in `profiles` in [`facial-hair.mjs`](../src/facial-hair.mjs) sets a style's strand shape, density and `grow()` function, which returns the length, comb direction and edge falloff at a point on the skin. It uses millimetres from the midpoint between the eyes. Roots are spread by triangle area at the first pose, after studio subdivision.

The outlines are drawn on the face of the male base. A table of 30 points, matched through the [face map](../src/skin/chart.mjs) that both bases share, carries them over to the female one, to within 3 mm over most of the beard. Both are faces before any morph, so a wider jaw, fuller lips or an older face take the beard along.

`beardGrowth(point, normal, female, { density, patchy })` from the same file tells other code what a razor would find at one point of the skin: `growth`, `cover` and `flow`, or nothing outside the beard and the upper neck. Give it points of the base before any morph, in millimetres from the midpoint of the eyes.

`stubble` is made of solid tapered strands. The other styles use narrow cards that each carry a tuft of fine, curled fibres from a procedural texture, with sparser and shorter tufts towards the edge. `wisps`, and any other of these styles with a `density` below 0.97 or with `patchy` gaps, are drawn hair by hair at LOD0 instead, by the renderer of the [body hair](body-hair.md#how-it-is-drawn). Between their hairs and on the neck below stand shorter ones that have just come through. At LOD1 a card carries two separate hairs in thin places. With age, single fibres of the texture turn white, in red and fair beards more slowly than in dark ones. The outline, density and growth direction vary between the two sides of the face.

Beards keep their tone and width from further off. Fibres that are thinner than a pixel count by the part of it that they cover. Stubble fades into an even shade on the skin between about one and three metres in a full HD picture. That shade is part of the same mesh and opens in the shader, so exports and [baked crowds](crowd.md) get the hairs alone.

`human.setPose()` rebuilds each strand in head space from its root’s coordinates on the posed skin triangle. After direct bone edits, update the world matrices and call `human.plugins.get('facial-hair').afterPose()`.

LOD1 uses fewer, wider strands. Strands can intersect high collars or fold into the skin during extreme expressions.

## Verification

`node --test tests/facial-hair.test.mjs` checks repeatability, resource ownership, LOD switching, and the ranges and effect of `density` and `patchy`. Set `HUMAN_BASES=build` after [building both bases](building.md) to check where each style grows and its triangle budget, that no root lies on the lips, nose or ears of the female base, and to track roots through a head turn, jaw opening, asymmetric smile and lip pucker.
