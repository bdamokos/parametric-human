# Body fat and buttocks

Two bodies of the same weight can differ in where they carry their fat, in the form of their buttocks, and in how firmly the skin holds. `bodyFat` and `glutes` set this for adults, on both bases and at every level of detail.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  morphs: { weight: .6 },
  bodyFat: { distribution: -.7 },
  glutes: { fullness: .5, lift: -.3, fold: .4 },
  wardrobe: ['basic_top', 'jeans'],
});
```

All traits are optional, and 0 is the body of the base. They work together with `morphs`, `age` and `proportions`. At the `live` [level](levels.md) `bodyFat` takes about 2 MB of memory and `glutes` 5 MB. Children's bases refuse both fields.

## Where the fat lies

`bodyFat.distribution` runs from -1 to 1. It moves fat from one place to another, and the body keeps its volume to within 0.3 %.

| Value | Shape |
| --- | --- |
| -1 | Gynoid: a narrow waist, with fuller hips, buttocks and thighs. The outer thighs are widest just below the hip joint |
| 1 | Android: a firm round belly that starts under the ribs, fuller flanks and upper back, with leaner hips, buttocks and thighs |

On the plain bases the ends change the ratio of waist to hips by about 0.1 in both sexes. Heavier bodies change more and thin ones less, since only fat can move. Among 738 women of 18 to 65 years the ratio was 0.75 with a standard deviation of 0.06, and 0.86 with 0.07 among 677 men ([Staynor et al. 2020](https://doi.org/10.1038/s41598-020-73631-x)). It rises with age in both, and so does the share of fat that lies round the belly ([Imboden et al. 2017](https://doi.org/10.1371/journal.pone.0175110), 3,327 adults).

## Groin and inner thighs

Every adult has a soft fold from the lower belly to the front of the thigh, and thighs that stand as far apart as the build asks. There is nothing to set: both follow `weight`, `body_fat_soft`, `curvy`, `muscle` and `distribution`, and they cost no memory.

| Build | Gap between the upper thighs, standing, 1 to 3 cm below the crotch |
| --- | --- |
| Lean | 20 to 35 mm |
| Plain base | 5 to 20 mm, opening downwards from a narrow top |
| `curvy: 1` | 3 to 12 mm |
| Soft and heavy | None. The thighs touch from the crotch to about 6 cm below it |

A heavy body walks with its feet up to 6 cm further apart, so that the thighs only press on each other as they pass. [Obese men](https://www.bisp-surf.de/Record/PU199305056034) step twice as wide as others. Set `stepWidth` in [`planFootsteps`](solvers.md#walking) for another width. Clothes are cut on the finished shape and span the fold. Tights follow it. The sizes are estimates.

## Loose skin

These traits run from 0 to 1. They suit bodies that lost a lot of weight and old age.

| Trait | At 1 |
| --- | --- |
| `bodyFat.loose_arms` | Skin hangs from the back of the upper arm. It moves by up to 20 mm, down and backwards |
| `bodyFat.belly_fold` | The lower belly hangs over a crease at the groin and runs out at the hips. Clothes span the crease |
| `bodyFat.neck` | A slack line from the chin to the hollow of the neck, with two faint bands. A thin neck, or one bent forward by age, gets a shorter and smaller one. [`face.chin_fat`](../CONTRACT.md) shapes the chin itself |

The sizes are estimates.

## The buttocks

Each trait of `glutes` runs from -1 to 1.

| Trait | -1 | 1 |
| --- | --- | --- |
| `fullness` | Flat, 22 mm less | Round, about 40 mm more in women and 30 mm in men |
| `lift` | Sunk by about 25 mm, flat above and full below | High and firm |
| `width` | Narrow hips with a hollow side, 25 mm less | Wide hips with a soft side, 25 mm more |
| `fold` | No crease below the buttock | A clear crease, longest at the inner side |
| `cleft` | The sides stand a little apart | The sides press together |

Buttocks sink with weight, age and lost weight ([Gonzalez 2006](https://doi.org/10.1007/s00266-005-0051-y), 87 patients), so [`age`](ageing.md) lowers them, and loosens the skin of the upper arms. `ageing.sag` sets how much. The amounts are estimates.

When a hip bends, the crease goes, the buttock flattens and widens, and the lower valley opens. Each side follows its own hip joint each time `setPose` runs, from 20° of bend and in full at 90°. On a level seat the underside is pressed flat, so that buttocks and thighs rest on one plane, about 25 cm long. Older or heavier people, and short women on a seat 50 cm high, rest on their thighs alone, with a gap of 2 to 10 cm under the buttocks. The top of a full thigh sinks a little. Where clothes settle in every pose (`motion: 'settled'`, the default from the `live` [level](levels.md) up), trousers follow both. With `motion: 'joints'`, as at `crowd`, they keep their cut, and someone with full buttocks sits a few centimetres higher on them. `setPose` finds the height of the figure from that.

## Deep knee bends

From 66° of bend the flesh round a knee moves as a soft solid. The kneecap slides down over the end of the thigh bone with the skin over it, and calf and thigh keep their volume where they press together: they spread to the sides and up and down the leg, more on a fuller leg. At 88° the effect is complete. A walk and a stair stay below it. The kneecap follows two thirds of the bend. In the sound knees of ten people it had turned by 65 ± 8° at 90° of a lunge ([Van de Velde and others 2009](https://doi.org/10.1249/mss.0b013e3181981eb5)). A close shorts hem lifts where the thigh pushes against it. Long trousers stay on the kneecap, and skirts and robes lie on the legs as they are drawn. Tights and stockings over the knee have a fold of their own instead.

The first deep bend of a body shape takes a few tenths of a second of work, which other figures of that shape share. [`prepareClothes`](drape.md#animate-fitted-clothing) does it ahead, between frames, along with the folds of the clothes. After that a pose depends on its angles alone.

`assembleHuman` includes this behaviour even when the recipe omits `bodyFat` and `glutes`. With a [custom assembler](modules.md), include the `bodyFat` feature.
