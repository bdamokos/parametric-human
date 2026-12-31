# Wearing a top

Most tops, jackets, trousers and skirts take styling options when an adult figure is assembled: turned sleeves, tucked or half-tucked hems, popped collars, unbuttoned cuffs and persistent wear creasing. Children, teenagers and babies wear [outfits](children.md) without them.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';

enableWardrobeStyling();
const human = assembleHuman(await loadHuman('build/male_base.glb'), {
  hair: 'short',
  wardrobe: [
    { id: 'oxford_shirt', sleeves: 'forearm', tuck: 'front', wear: 0.6 },
    { id: 'chinos', wear: 0.6 },
    'derby',
  ],
});
```

## Sleeves

| `sleeves` | Where the sleeve ends |
| --- | --- |
| left out | Where the pattern ends, at the wrist on most tops |
| `'forearm'` | A little past the middle of the forearm |
| `'elbow'` | Just below the crease of the elbow |

`oxford_shirt`, `western_shirt`, `denim_jacket` and `field_jacket` are rolled: three turns of cloth, 4.5 cm wide, a little slanted and thicker than the sleeve. `henley`, `breton`, `cable_sweater`, `rib_turtleneck`, `cardigan`, `hoodie`, `varsity_sweatshirt`, `track_top` and `bomber_jacket` are pushed up: the end of the sleeve grips the arm and the cloth lies in soft folds above it.

The roll is fitted to the arm of the figure and moves with the forearm. The skin below it is drawn whole. A coat over a shirt keeps its own sleeves.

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

## Collar and cuff

Set `collar: 'up'` to turn the collar up around the neck, or `'down'` (the default) to fold it flat. Popped collars are supported on `pique_polo`, `oxford_shirt`, `western_shirt`, `denim_jacket` and `field_jacket`.

Set `cuff: 'unbuttoned'` on `oxford_shirt`, `western_shirt`, `denim_jacket` or `field_jacket` to wear long sleeves with relaxed, parted wrist cuffs and open button tabs (`'buttoned'` is the default).

```js
const relaxed = assembleHuman(base, {
  wardrobe: [
    { id: 'oxford_shirt', collar: 'up', cuff: 'unbuttoned', wear: 0.7 },
    { id: 'jeans', wear: 0.7 },
    'derby',
  ],
});
```

## Wear creasing

Set `wear` from `0` (freshly pressed, default) to `1` on any tailored top, outerwear, trouser, short, skirt or dress to add lasting creases at elbow crooks, behind knees, across the lap and hip flex, and in waistband and cuff gathers. Short creases also run over the whole garment, down to the hem of a shirt worn out.

Crease strength follows the fabric weave: linen, poplin, oxford and cotton crease most, twill, denim and canvas somewhat less, wool little, and heavy knits and fleece hardly at all. Patterns are deterministic and asymmetric across left and right limbs.

Any unknown option value, or an option on a garment that does not take it, throws a `RangeError`.

## Flaps, bands and zips

Pocket flaps, button bands, zips, buttons and the front edges of open coats are stiffer than the cloth they are sewn to. With `enableWardrobeStyling` they bridge the folds of a bent waist or a lap and keep their shape. Without it they fold like the cloth.

## The simulated Oxford

A base can bring an Oxford shirt that was simulated on the body. It is used as it was sewn, with long sleeves, buttoned cuffs, collar down and the hem out (including with `wear`). With `sleeves`, `collar: 'up'`, `cuff: 'unbuttoned'`, or `tuck` as `'in'` or `'front'`, the figure wears the tailored Oxford instead.

How far up the sleeves go, the width of the roll and the shape of the half tuck are choices made for the look of the clothes.

```sh
HUMAN_BASES=build node --test tests/wardrobe-styling.test.mjs tests/garment-styling.test.mjs
```
