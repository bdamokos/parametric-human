# Feet that give way

`createFootBiomechanics` makes the bare feet of an adult respond to weight. The arch sinks as weight comes on and rises when the toes bend back, the pads of heel, ball and toes press flat and wide, and toes grip, lift and fan out one by one. It works on any posed figure with [`feet`](feet.md), and costs nothing until you create it.

```js
import { assembleHuman } from 'parametric-human';
import { createFootBiomechanics, sampleToes } from 'parametric-human/solvers/foot-biomechanics';

const human = assembleHuman(base, { feet: { arch: .3 }, toenails: {} });
const feet = createFootBiomechanics(human);

function draw(pose, t) {
  human.setPose({ ...pose, surfaceY: 0 });
  feet.update(sampleToes(t, { seed: 7 }));
  renderer.render(scene, camera);
}
```

Call `update()` after everything else that moves the figure. It is a function of the pose and the state you pass, so frames can be drawn in any order.

| | Effect |
| --- | --- |
| `createFootBiomechanics(human, { ground = 0 })` | `ground` is a height in metres, a callback `(x, z)` or an object with `height`, as for [walking](walking.md). The figure must be an adult with visible toes. With [open footwear](open-footwear.md), the toes use the insole of each fitted shoe as support. |
| `update({ l, r })` | Shapes both feet and returns a report for each |
| `dispose()` | Gives the figure its feet back as modelled. Call it before `human.dispose()` |

## Weight

Load is in body weights: 0 hangs free, 0.5 is one foot of someone who stands on both, 1 is standing on one leg. At 0.5 with straight toes the foot is exactly the one that [`feet`](feet.md) shapes.

Without `load` the solver works it out. A foot counts as standing as far as a pad of it is near the ground, and the weight goes to the foot the body is over. A seat takes 70% of it. Pass `load` when you know better, for a landing (up to 3) or for a foot that only rests on its toes.

```js
feet.update({ l: { load: 1 }, r: { load: 0 } });
```

| Load | Back of the foot | Middle of the foot | Heel pad |
| --- | --- | --- | --- |
| 0 | 10 to 11 mm higher | 8 to 9 mm narrower | 6 to 9 mm narrower and round |
| 0.5 | As modelled | As modelled | As modelled |
| 1 | 2 mm lower | 2 mm wider | 1 to 1.5 mm wider |

Most of the change comes with the first quarter of the weight. A flat foot (`arch: -1`) moves about 10% more than a normal one, and a high arch (`arch: 1`) 35% less. The forefoot spreads with the load and the toes fan out a little.

What a pad loses in height it gains in breadth, so its volume stays the same. No skin goes below the ground, on slopes and cobbles too.

## Heels up

`raiseHeels(human, { l, r })` rolls a standing figure onto the balls of its feet, by 0 to 60°. With both heels up the body rises, with one the knee bends. Call it between `setPose` and `update`.

```js
import { raiseHeels } from 'parametric-human/solvers/foot-biomechanics';

human.setPose({ surfaceY: 0 });
raiseHeels(human, { l: 35, r: 35 });
const { l } = feet.update();
console.log(l.toes, l.arch);
```

As the toes bend back they pull on the band under the sole, and the arch rises by up to 9 mm while the foot gets about 5 mm shorter. The same happens in a [walk](walking.md) at push-off, and with `lift` when the foot stands flat. The unloaded heel hangs round, and the weight on the ball and the toes presses them flat.

## Toes

| Field | Range | Effect |
| --- | --- | --- |
| `grip` | 0 to 1 | Bends the toes at their joints. On a floor the tips stay down and draw back, in the air or past an edge they curl under without touching the ball of the foot |
| `spread` | 0 to 1 | Fans them out |
| `lift` | -20 to 45° | Lifts them, by one angle or five from the big toe out, such as `[25, 0, 0, 0, 0]` |

Toes come down to ground up to 8 mm below them, so they follow a slope or a stone. Toes of a foot without weight hang a little bent.

`sampleToes(t, { seed, restlessness })` gives the small movements of someone who stands: a big toe that lifts, a short curl, a wriggle, each foot on its own. With `restlessness` 1 a foot moves about once in 12 seconds, with 0 never.

## The report

| Field | Meaning |
| --- | --- |
| `load` | The load in use, in body weights |
| `toes` | How far the pose bends the toes back, in degrees |
| `arch` | Millimetres by which the arch is higher than in stance |
| `pressed` | Millimetres by which `heel`, `ball` and `toe` are pressed more than in stance, negative when they are freer |
| `wider` | Millimetres by which `heel` and `ball` stand out more on each side |

## Cost

At the `crowd` [level](levels.md) creating takes 0.1 to 0.4 seconds and `update()` 2 to 3 ms on a laptop processor, at `live` with toenails 0.5 to 0.8 seconds and about 14 ms. An unchanged pose and state on level ground costs almost nothing. All levels of detail are updated together.

## Sources

| | Value | Source |
| --- | --- | --- |
| Back of the foot, hanging free and with equal weight on both feet | 12 to 13 mm lower with weight | [McPoil et al. 2009](https://doi.org/10.1186/1757-1146-2-6), 345 people |
| Middle of the foot, the same | 9 to 10 mm wider with weight | The same |
| From half to all of the weight | Back of the foot the same on average, forefoot 1 mm wider. The solver goes on by 2 to 3 mm, so that one leg can be told from two | [Survey of 347 people](https://karger.com/view-large/15996737), table 5 |
| Length of the arch with toes bent back by 30° against bent down by 30° | 5% shorter | [Welte et al. 2018](https://doi.org/10.1098/rsif.2018.0270) |
| Heel pad | Gives way by a few millimetres, mostly in its deeper layer | [Matsumoto et al. 2025](https://doi.org/10.1589/jpts.37.145) |

The rise of the arch in millimetres, the thickness that each pad gives way by, how flat and high arches differ, and the angles and rhythm of the toes are estimates.
