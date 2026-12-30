# Cold

A figure can feel the cold: goose bumps on arms, thighs and shoulders, pale and then dusky fingertips, fingernails, toes, ears, nose and lips, and a shiver in the jaw, shoulders, arms and hands.

```js
import { assembleHuman } from 'parametric-human';
import { cold } from 'parametric-human/physiology';
import { shiver } from 'parametric-human/solvers';

const human = assembleHuman(base, recipe, { plugins: [cold()] });

function draw(seconds) {
  human.setPose(shiver({ surfaceY: 0, cold: .8 }, seconds, { seed: 3, level: .6 }));
}
```

## Skin

The `cold` of a pose is a level from 0 to 1, or an object:

| Field | Does | Follows from `level` |
| --- | --- | --- |
| `level` | Everything below | |
| `pallor` | Vessels close. The skin pales a little and the ends of the body most | from 0, complete at .5 |
| `goosebumps` | Mounds about 2 mm wide at the hairs, strongest on the outer arms, shoulders and thighs. Palms, soles, fingers and the face have none | from .15 to .55 |
| `cyanosis` | Blood without oxygen stands in fingertips, fingernails, toes, ears, nose and lips | from .3 to 1 |

`cold: { level: .8, cyanosis: 0 }` gives cold hands without blue ones, and `cold: { goosebumps: 1 }` the shiver of a piece of music.

Goose bumps show where light grazes the skin, on every skin tone. From further away than about a metre they only soften the shine. Pallor and blue lie below the melanin: fair fingers turn violet, dark ones ashen, with the change clearest on nails, palms and lips. Nail polish covers the fingernails, and toenails keep their colour. For cheeks that redden in the wind add [`blood: { blush }`](skin.md#blood).

A figure without the plugin, or one that has not been cold yet, has the same shader and the same buffers as before. The first cold pose measures the body once and adds 16 bytes to each vertex of the skin, 1 MB at `live`, the same ones that [sweat](sweat.md) and a [flush by region](skin.md#blood) use, and no texture. It needs the `live` [level](levels.md) or above.

`chest.print` [rises further](chest.md#through-a-thin-top) in the cold.

Cold skin is drawn in WebGL only. [Exported files](exports.md) and Blender renders show the skin as it is in the warm, and so do [baked people](crowd.md). The fingernails alone take their tint along, so pose the figure with `cold: 0` before you export it.

## Shivering

`shiver(pose, seconds, options)` returns the pose with the shivering of that moment on top. The same seed and time always give the same frame. Arms that the pose leads shake where they are and free arms where they hang, a gaze stays on its target, and the feet keep still. Pass the original pose each time.

| Option | Default | Does |
| --- | --- | --- |
| `level` | .5 | How hard: a low tremor at first, then bursts of a few seconds, 5 to 10 a minute, in which the teeth chatter |
| `hunch` | as `level` | How far the shoulders come up and the arms draw in |
| `seed` | 0 | Another person |

`sampleShivering(seconds, options)` returns the offsets themselves, in degrees and expression weights, for your own mixer.

## Sources

Hairs per area by region: Otberg et al. 2004, J Invest Dermatol 122:14. Absorption of blood with and without oxygen: S. Prahl, [Optical absorption of hemoglobin](https://omlc.org/spectra/hemoglobin/). Low tremor at 4 to 8 beats a second and slower bursts: Haman et al. 2004, J Physiol 556:305. The size of the bumps, the shares of the regions and the angles of the joints are set by eye.
