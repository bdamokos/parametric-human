# Workwear, uniforms and protective equipment

Twelve pieces for people at work: a safety vest, helmets, safety glasses and boots, a lab coat and scrubs, aprons, a tool belt and an ID badge. They live in a module of their own. Import it and register the parts once, then name them in a recipe like any other.

```js
import { assembleHuman, library } from 'parametric-human';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';

registerWorkwear(library);

const builder = assembleHuman(base, {
  hair: { id: 'low_ponytail', color: '#2e1d19' },
  wardrobe: ['hoodie', 'cargo_pants', 'work_boot'],
  accessories: ['hard_hat', 'safety_glasses', 'hi_vis_vest', 'utility_belt', 'id_lanyard'],
  pose: { surfaceY: 0 },
});
```

An app that never imports the module downloads none of it. `registerWorkwear` also takes a library of your own. `workwear` holds the same parts as plain objects, `workwear.wardrobe` and `workwear.accessories`, to spread into [`createLibrary`](modules.md#an-assembler-of-your-own).

## Catalog

The last column names what `color` tints.

### Clothes

These go in `wardrobe`.

| ID | Piece | Slot | `color` |
| --- | --- | --- | --- |
| `lab_coat` | Knee-length coat with a notched collar, buttons and three patch pockets | `outerwear` | Coat |
| `scrub_top` | V-neck scrub top with a chest pocket and two hip pockets | `top` | Cloth |
| `scrub_trousers` | Scrub trousers with an elastic waist and a drawstring | `bottom` | Cloth |
| `work_boot` | Ankle boot with a steel toe cap under the leather and a lugged sole | `feet` | Leather |

### Worn over the clothes

These go in `accessories`.

| ID | Piece | Socket | `color` |
| --- | --- | --- | --- |
| `hi_vis_vest` | High-visibility vest with silver bands round the waist and over the shoulders | `chest` | Mesh |
| `bib_apron` | Bib apron with a neck strap, a waist tie and a wide divided pocket | `chest` | Canvas |
| `waist_apron` | Short apron with a tie and a wide divided pocket | `waist` | Canvas |
| `utility_belt` | Web belt with a tool pouch, a nail bag and a hammer in its loop | `waist` | Leather bags |
| `id_lanyard` | Neck lanyard with a badge in a clear holder | `neck` | Ribbon |

### Head and eyes

These go in `accessories`, on the socket `head`.

| ID | Piece | `color` |
| --- | --- | --- |
| `hard_hat` | Hard hat with a brim and a suspension cradle | Shell |
| `bike_helmet` | Vented bicycle helmet with straps and a buckle under the chin | Shell |
| `safety_glasses` | Wraparound safety glasses with side shields | Arms |

## Options

| Parts | Option | Values |
| --- | --- | --- |
| Clothes, `hi_vis_vest`, aprons, `utility_belt`, `id_lanyard`, `bike_helmet` | `trim` | The contrast colour: bands, ties, web, ribbon edge or helmet liner. `lab_coat` has none |
| `lab_coat` | `closed` | `true` (default) or `false` to wear it open |
| `lab_coat` | `length` | 0.7 to 1.25 of the usual length |
| `lab_coat`, `scrub_top`, `scrub_trousers` | `cut` | [`'fitted'` or `'straight'`](wardrobe.md#fitted-or-straight) |
| `scrub_top`, `scrub_trousers` | `maternity` | [How they are worn over a pregnant belly](wardrobe.md#over-a-pregnant-belly) |
| `scrub_trousers` | `break` | [How the hem falls on the shoe](wardrobe.md#fit-and-movement) |
| `hi_vis_vest` | `closure` | `'zip'` (default) or `'velcro'` |
| `hard_hat` | `strap` | `true` adds a chin strap |
| `safety_glasses` | `lens` | `'clear'` (default), `'amber'` or `'smoke'` |

```js
const doctor = assembleHuman(base, {
  wardrobe: [{ id: 'scrub_top', color: '#2f6b74' }, { id: 'scrub_trousers', color: '#2f6b74' }, { id: 'lab_coat', closed: false }, 'court_sneaker'],
  accessories: [{ id: 'id_lanyard', color: '#7b2230' }],
});
const barista = assembleHuman(base, {
  wardrobe: ['oxford_shirt', 'jeans', 'derby'],
  accessories: [{ id: 'bib_apron', color: '#5b3a29', trim: '#c9a26b' }],
});
```

## Layers

The coat, the vest, the aprons, the belt and the lanyard are laid over whatever the figure wears, from a T-shirt to a bomber jacket. List them from the inside out: the vest or apron first, then the belt, then the lanyard. A belt draws in the cloth beneath it. A lanyard runs under the collar of the coat and its badge rests on the outermost layer. The straps of a [bag](accessories.md#options) lie on top of all of them, wherever the bag stands in the list.

Unlike other [outerwear](wardrobe.md#choosing-pieces), the lab coat keeps the top, the dress or the scrubs beneath it. It hides the parts that it covers.

These five layers are fitted again in every `human.setPose()`. After direct bone edits, a solver or a step of the [garment motion](drape.md), fit them yourself:

```js
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { fitWorkwear } from 'parametric-human/wardrobe/workwear';

const cloth = createGarmentMotion(doctor);

function frame(pose, seconds) {
  doctor.setPose(pose);
  cloth.step(seconds);
  fitWorkwear(doctor);
}
```

They follow the clothes and the body closely and do not swing by themselves. A [crowd](crowd.md) fits them by itself, on doubles and on full figures.

## Long hair over workwear

Long hair lies over the collar and the back of a coat, a vest or an apron, whatever the order in the recipe. [Moving hair](hair-physics.md) rests on them too.

## Hair under a helmet

The hard hat and the bicycle helmet press the hair down to the scalp under their shell, like the [hats](accessories.md#hats). Hair below the rim keeps its style, so a low ponytail or a bob hangs free. Tie long hair low to keep its shape. Safety glasses fit under both.
