# Wearing a top

Most tops can be worn with the sleeves up, tucked in, half tucked or hanging out. Both are options on an adult's garment, chosen when the figure is assembled. Children, teenagers and babies wear [outfits](children.md) without them.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';

enableWardrobeStyling();
const human = assembleHuman(await loadHuman('build/male_base.glb'), {
  hair: 'short',
  wardrobe: [{ id: 'oxford_shirt', sleeves: 'forearm', tuck: 'front' }, 'chinos', 'derby'],
});
```

## Sleeves

| `sleeves` | Where the sleeve ends |
| --- | --- |
| left out | Where the pattern ends, at the wrist on most tops |
| `'forearm'` | A little past the middle of the forearm |
| `'elbow'` | Just below the crease of the elbow |

`oxford_shirt` and `western_shirt` are rolled: three turns of cloth, 4.5 cm wide, a little slanted and thicker than the sleeve. `henley`, `breton`, `cable_sweater`, `rib_turtleneck`, `cardigan`, `hoodie`, `varsity_sweatshirt` and `track_top` are pushed up: the end of the sleeve grips the arm and the cloth lies in soft folds above it.

The roll is fitted to the arm of the figure and moves with the forearm. The skin below it is drawn whole. A coat over the shirt keeps its own sleeves.

## Tuck

| `tuck` | How the hem is worn |
| --- | --- |
| `'in'` | Inside the waistband all round, with a little slack hanging over it |
| `'front'` | Inside the waistband between the hip bones, a little to one side of the middle. The hem falls in a curve to its full length at the back |
| `'out'` | Over the trousers or skirt |

| Garment | Takes | Worn when left out |
| --- | --- | --- |
| `oxford_shirt`, `henley`, `contrast_v_neck`, `camp_shirt`, `breton`, `pique_polo` | `'in'`, `'front'`, `'out'` | `'out'` |
| `western_shirt`, `pintuck_blouse` | `'in'`, `'front'`, `'out'` | Inside the waistband, pulled smooth |
| `cable_sweater`, `rib_turtleneck`, `varsity_sweatshirt` | `'front'`, `'out'` | `'out'` |

Over a pregnant belly a top is worn in or out. `'front'` throws a `RangeError` there.

Any other value, or an option on a garment that does not take it, throws a `RangeError`.

## The simulated Oxford

A base can bring an Oxford shirt that was simulated on the body. It is used as it was sewn, with long sleeves and the hem out. With `sleeves`, or `tuck` as `'in'` or `'front'`, the figure wears the tailored Oxford instead.

How far up the sleeves go, the width of the roll and the shape of the half tuck are choices made for the look of the clothes.

```sh
HUMAN_BASES=build node --test tests/wardrobe-styling.test.mjs
```
