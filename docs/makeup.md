# Makeup and lip care

A plugin that puts makeup on a grown-up figure and shows how dry or cared for its lips are. The skin stays skin: pores, freckles, creases and the colour of the blood show through in proportion to how much a product covers. Without a look, the figure keeps its own program, attributes and memory.

```js
import { assembleHuman } from 'parametric-human';
import { makeup } from 'parametric-human/makeup';

const human = assembleHuman(base, { level: 'preview' }, { plugins: [makeup({ foundation: { coverage: .4 }, mascara: true })] });
human.setPose({}); // the look above
human.setPose({ makeup: { lipstick: { color: '#a3303b', finish: 'satin' }, eyeliner: { wing: .5 } } }); // another one
human.setPose({ makeup: { chapped: .8 } }); // dry lips and nothing else
human.setPose({ makeup: {} }); // a bare face
```

`makeup` in a pose replaces the whole look of the plugin. It takes one field for each product, `true` for the usual one.

| Product | Fields | On the face |
| --- | --- | --- |
| `foundation` | `color`, `shade` −1 to 1, `coverage`, `finish` | Evens out the skin and ends softly before the hair, the ears and the throat |
| `concealer` | `color`, `shade`, `coverage`, `finish` | Under the eyes, beside the nose and on the chin |
| `blush` | `color`, `amount`, `finish` | On the cheeks, up towards the temples |
| `bronzer` | `color`, `amount`, `finish` | Below the cheekbones, at the temples and along the jaw |
| `highlighter` | `color`, `amount` | On the cheekbones, the nose and the bow of the upper lip |
| `lipTint` | `color`, `coverage`, `finish` | A stain with a soft border |
| `lipstick` | `color`, `coverage`, `finish` | Up to the border of the lips |
| `lipGloss` | `color`, `coverage`, `shine` | A wet film over whatever is below |
| `eyeshadow` | `color`, `crease`, `amount`, `shimmer` | One colour on the lid, another in the fold and at the outer corner |
| `eyeliner` | `color`, `amount`, `width`, `wing`, `lower` | Along the upper lashes, out into a wing, and along the lower lashes with `lower`, from 0 to 1 and 0 without it |
| `mascara` | `color`, `amount`, `length` | Darker, thicker and longer lashes. Their roots stay where they are |
| `browFill` | `color`, `amount` | Powder between the hairs of the brows |

Amounts and coverage run from 0 to 1, and `finish` is `matte`, `satin`, `dewy` or `gloss`. Colours are `#rrggbb`. A product for the skin, the lips or the brows suits the person when it has none.

Four more numbers from 0 to 1 describe the state of it all:

| State | Shows |
| --- | --- |
| `chapped` | Cracks across the lips, loose scales beside them and a sore border |
| `balm` | A clear, greasy film that closes the cracks to the eye and lays the scales down |
| `wear` | Hours later: lipstick gone from the middle of the lips, foundation from the nose, shadow settled in the fold |
| `smudge` | Liner and mascara below the eyes, lipstick past its border |

`readMakeup(look)` checks a look and fills in what it leaves out. `makeupProducts` and `finishes` list the names.

## Adults only

Makeup and lip care are for figures of 18 years and older. The plugin throws a `RangeError` on any other base and with any `age` below 18. The figures of `parametric-human/children` and `parametric-human/babies` take no plugins, and refuse a `makeup` in their poses.

## How it lies on the skin

Borders follow the lips and lids of each face, so they move with smiles, speech, blinks and gaze. The same person has the same cracks each time.

| [Skin level](levels.md) | Shows |
| --- | --- |
| `layered` | Everything, with real gloss on the lips |
| `mapped` | The same at half the sharpness |
| `plain` | Colours in the vertices, without eyeliner |

## Cost

A look takes no vertex attribute and no texture unit. Its picture shares one with the creases of the skin and grows with the parts of the face it covers:

| Look | `layered` | `mapped` |
| --- | --- | --- |
| Lips only | 17 MB | 4 MB |
| Lips and eyes | 39 MB | 10 MB |
| Whole face | 50 MB | 13 MB |

It's painted in the first pose with another look, which takes from a tenth of a second for lips to a few seconds for a whole face at `layered`. Poses after that cost nothing. To change looks during a film, prepare the frames ahead.

[Files for other programs](exports.md) and crowds get the colours of a look, its lashes and its brows. The gloss, the shimmer and the relief of chapped lips stay behind, and Blender renders show the lashes and brows alone.
