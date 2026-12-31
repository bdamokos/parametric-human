# Legwear

Register the adult hosiery catalogue, then pick one item in the figure’s `wardrobe`. It uses the `legwear` slot, so a skirt, shorts, trousers or a dress can go over it and footwear can use the `feet` slot.

```js
import { assembleHuman } from 'parametric-human';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';

const library = registerLegwear();
const figure = assembleHuman(base, {
  age: 30,
  wardrobe: [
    'basic_top', 'a_line_skirt', 'block_heel',
    { id: 'sheer_tights', denier: 18, color: '#26212c', sheen: 'satin' },
  ],
}, { library });
```

Pass a custom library to `registerLegwear(library)` to keep its catalogue local to that library. `legwear` exports the same named definitions for selective registration.

| ID | Coverage | Default denier |
| --- | --- | ---: |
| `sheer_tights` | Waist to toe | 18 |
| `opaque_tights` | Waist to toe | 100 |
| `thigh_high_stockings` | Mid-thigh to toe, with a wide elastic welt | 25 |
| `knee_high_stockings` | Below the knee to toe, with a narrow elastic welt | 45 |
| `footless_tights` | Waist to just above the ankle | 70 |
| `leggings` | Waist to a cropped ankle hem, with a wider waistband | 120 |

All cuts accept denier from 10 to 120, including fractional values. Try 15–20 for sheer, 40–60 for semi-opaque, or 80–120 for opaque. `color` is a hex tint in `#rrggbb` form. `sheen` accepts `matte` (the default) and `satin`.

The knit follows the adult build, including [body fat and glutes](body-fat.md) and [foot shape and toenails](feet.md). As a joint bends, stretched fabric reveals more skin. The knit eases across the back of a bent knee and keeps the covered skin inside the fold. The waistband and hems stay on the skin as the hip and ankle bend. Grazing angles darken the cloth, and elastic welts have a ribbed knit. Stocking welts add slight compression to exposed skin at the band. Trousers and skirts over the band suppress that compression according to their coverage in the standing cut.

Bottoms go over any legwear. Under shorts and trousers the knit reaches as far up as somebody can look in. Leggings that long trousers cover altogether add no mesh. With nothing but a top over them, tights and leggings reach up behind its hem.

The catalogue requires an adult base and an age of at least 18. The [Cycles renderer](offline.md) uses the posed vertex opacity and the same grazing-angle response. GLB exports carry the vertex opacity at export time.
