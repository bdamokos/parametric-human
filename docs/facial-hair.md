# Facial hair

The [facial hair plugin](../examples/plugins/facial-hair.mjs) grows stubble, moustaches and beards on either base, independently of `hair`.

```js
import { assembleHuman } from 'parametric-human';
import { facialHair } from 'parametric-human/examples/facial-hair';

const human = assembleHuman(base, {
  skinHex: '#c28e72',
  hair: { id: 'short', color: '#382321' },
  wardrobe: ['long_sleeve', 'trousers'],
}, { plugins: [facialHair({ style: 'full_beard', color: '#4a3022' })] });

scene.add(human.root);
human.setPose({
  joints: { head: { yaw: -6, pitch: 2 } },
  morphs: { expr_smile_duchenne: .46 },
});
```

## Styles

| `style` | Look | Triangles at LOD0 / LOD1 |
|---|---|---|
| `trim` (default) | Close trimmed beard, sideburns and moustache | 30,100 / 7,100 |
| `stubble` | A few days of short growth over the jaw, chin, upper lip and upper neck, fading out on the cheeks | 24,100 / 8,300 |
| `moustache` | Natural moustache, parted under the nose and combed outwards | 9,200 / 1,200 |
| `goatee` | Moustache joined to a chin beard, with clean cheeks | 35,500 / 4,300 |
| `full_beard` | Medium-length beard with sideburns, longest at the chin | 58,500 / 8,100 |

Counts are for the male base.

- `style` is one of the ids above (default `'trim'`).
- `color` takes a six-digit hex value (default `'#482f25'`). Vertex colours vary by strand and darken the roots.

The module also exports `styles`, an array of `{ id, label, color }` in display order, for building a picker. Each `color` is a suggestion: pass it to `facialHair` to use it.

```js
import { facialHair, styles } from 'parametric-human/examples/facial-hair';

const looks = styles.map(({ id, color }) => facialHair({ style: id, color }));
```

Use one facial hair plugin per figure. `human.dispose()` releases the material, its texture and both meshes.

## Fit and motion

Each entry in `profiles` sets a style's strand shape, density and `grow()` function, which returns the length, comb direction and edge falloff at a point on the skin. It uses millimetres from the midpoint between the eyes. The plugin distributes roots by triangle area at the first pose, after studio subdivision.

`trim` and `stubble` are solid tapered strands. The fuller styles use narrow cards that each carry a tuft of fine, curled fibres from a procedural texture, with sparser and shorter tufts towards the edge. Except for `trim`, the outline, density and growth direction vary between the two sides of the face.

`human.setPose()` rebuilds each strand in head space from its root’s coordinates on the posed skin triangle. After direct bone edits, update the world matrices and call `human.plugins.get('facial-hair').afterPose()`.

LOD1 uses fewer, wider strands. Strands can intersect high collars or fold into the skin during extreme expressions.

## Verification

`node --test tests/facial-hair.test.mjs` checks repeatability, resource ownership and LOD switching. Set `HUMAN_BASES=build` after [building both bases](building.md) to check where each style grows and its triangle budget, and to track roots through a head turn, jaw opening, asymmetric smile and lip pucker.
