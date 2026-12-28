# Sunburn

A plugin that lets a figure spend a day in the sun: its skin reddens, tans and peels, and stays pale where clothes, a watch or sunglasses covered it. Without a dose the skin keeps its own program, attributes and memory.

It is for adult figures. Those of children, teenagers and babies take no plugins.

```js
import { assembleHuman } from 'parametric-human';
import { sunburn } from 'parametric-human/sunburn';

const human = assembleHuman(base, { level: 'preview' }, { plugins: [sunburn({ clothing: ['tank', 'shorts', 'sunglasses'] })] });
human.setPose({ sunburn: { dose: 16, days: 1 } }); // red
human.setPose({ sunburn: { dose: 16, days: 6 } }); // peeling
```

| Option | Means | Without it |
| --- | --- | --- |
| `clothing` | What was worn in the sun, any of `tee`, `long_sleeves`, `tank`, `shorts`, `trousers`, `shoes`, `watch` (left wrist) and `sunglasses` | `['tee', 'trousers', 'shoes']` |
| `phototype` | Fitzpatrick phototype from 1 to 6, also between them | From the colour of the skin |
| `seed` | Another pattern of peeling | From the person |
| `dose`, `days` | The burn while a pose brings no `sunburn` of its own | No burn |

`sunburn` in a pose takes `dose`, the ultraviolet light on flat ground in SED (standard erythema doses of 100 J/m²), and `days` since, 1 if left out. An hour at noon in a southern summer brings about 7 SED. A face gets about a third of the light on flat ground, so 8 redden fair skin a little, 15 to 20 burn it, and very dark skin needs more than 25 to show anything.

## What the dose does

The dose is physical, so the same afternoon burns one person and leaves another as they were. The dose that just reddens each phototype follows measured volunteers, from 2.1 SED for type I to 14.1 for type VI ([Shih et al. 2020](https://doi.org/10.1016/j.freeradbiomed.2020.07.034)).

| Days | On types I to III | On types IV to VI |
| --- | --- | --- |
| 0 to ½ | Redness comes up within hours | A little of the pigment darkens at once |
| 1 | Reddest, swollen and shiny | A dusky, warmer tone after a large dose. Melanin hides most of the blood |
| 3 to 10 | Redness fades, skin dries and peels. Type I never tans | A tan that lasts for weeks, hardly any peeling |

`skinAfterSun(dose, days, phototype)` returns these numbers for flat skin: `redness`, `tan`, `swelling`, `dryness` and `peeling`. `erythemaDose(phototype)` is the dose that just reddens, and `phototypeOf(rgb)` reads the type off a linear skin colour.

Redness is greatest a day after exposure ([Ibbotson and Farr 1999](https://doi.org/10.1046/j.1523-1747.1999.00700.x)). The tan follows from the third day ([Fajuyigbe and Young 2016](https://doi.org/10.1111/pcmr.12511)). How fast redness fades and when peeling starts are our own choice, as is the share of each type that tans and peels.

## Where it burns

Light comes from the sun at three heights and from the whole sky, half and half, on a person who turns about. The arms hang, and a quarter of the time the legs are stretched out towards the sky. The body shades itself: the nose, the forehead, the tops of the shoulders and the upper back get most, the eye sockets, the underside of the chin and the insides of the arms little. Palms and soles don't burn.

Clothes leave a line of their own. A watch leaves a sharp one, the shape of its strap and case. A sleeve that shifts leaves a soft one with waves in it.

## Peeling

Dead skin opens in many small holes, three days or so after a bad burn, on the nose first and never on the lips. They grow, run into each other and leave outlines like islands on a map. Inside lies new skin, pinker, smoother and without the tan. The loose edge is real geometry: strips several millimetres across that are fast on the skin outside, rise and curl back over it. They follow joints and expressions. The same person peels in the same pattern each time.

Skin needs at least the `mapped` step of its [level](levels.md) for all of this. Simpler skin takes redness and tan into the colours of its vertices, without peeling.

## Cost

Redness and tan add nothing to the vertices of the skin. Peeling adds strips, 15 to 25 MB at `preview` for the example above, most on fair skin, and 100 MB or more for the worst burn on bare skin. At `preview` it also adds 5.6 MB for each of up to sixteen parts of the skin that peel (a quarter of that at `live`). Everything is made in the first pose with another dose or day, which takes about a second for redness and several seconds for peeling. When the dose is 0 again, the strips, the pictures of the holes and the work of the shader go. How much sun each vertex got stays in memory until the figure is disposed of. To play days as a film, prepare the frames ahead.

Burns are meant for WebGL. Set the dose to 0 before you render in [Cycles](offline.md), write [files for other programs](exports.md) or [bake people](crowd.md): the burn doesn't come along whole, but its loose strips do, and so do the colours of simple skin. For those uses, take the plain red of [`blood.sunburn`](skin.md#blood).
