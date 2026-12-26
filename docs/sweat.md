# Sweat

A plugin that makes skin and clothes answer to work and heat. Without it nothing of it is loaded, and a figure that never sweats keeps the program and the memory of plain skin.

It is for adult figures. Those of children, teenagers and babies take no plugins.

```js
import { assembleHuman } from 'parametric-human';
import { sweating } from 'parametric-human/sweat';

const human = assembleHuman(base, { level: 'preview' }, { plugins: [sweating()] });
human.setPose({ sweat: { level: .6 } });
```

## On the skin

`sweat` in a pose takes:

| Field | Means | Without it |
| --- | --- | --- |
| `level` | How hard the whole body sweats, from 0 to 1 | 0 |
| `zones` | How wet single zones are, from 0 to 1, in place of what `level` gives them: `{ forehead: .8, arms: 0 }` | – |
| `gloss` | A gleam without drops, by zone, as from oil, cream or a light set | – |
| `beads`, `runs` | How many beads and running threads, from 0 to 1 | 1 |
| `time` | Seconds, which move the threads. The same time gives the same drops | 0 |
| `cloth` | How wet [the clothes](#on-clothes) are: a number, or `{ level, zones }` | As wet as the skin below |

The ten zones are `forehead`, `face`, `neck`, `chest`, `abdomen`, `upper_back`, `lower_back`, `underarms`, `arms` and `legs`. They hang on the joints and on the map of the face, so they fit every build, and neighbours run into each other. At one `level` the forehead and the middle of the upper back get wet first, then chest, belly and armpits, and arms and legs last. Within a zone the spine and the breastbone give more than the sides, the upper lip and the sides of the nose more than the chin, and palms little.

Three things appear as skin gets wetter:

1. A thin film of water fills the pores and adds a second, sharper highlight.
2. Beads of 0.3 to 3 mm stand on it. Each is round and clear, with a small light of its own. From far away they melt into a sheen.
3. Threads run where the skin is steep. They wind from side to side, thin out behind the drop that leads them, and stop and go with `time`.

Water reflects 2 % of the light that meets it head-on (its index is 1.33), whatever lies below. So sweat is bright and crisp on dark skin and a dewy gleam on fair skin. The drops are computed on the resting body, without a picture. They keep to their place when the skin moves, and they stay sharp up close.

Skin needs at least the `mapped` step of its [level](levels.md). `layered` skin draws the water as a clear coat of its own, `mapped` skin as gloss.

## On clothes

Clothes get wet from the places where sweat comes through first. A half-moon starts in each armpit, a V under the collar grows down the breastbone, and a stripe runs down the spine. They widen, meet, and leave the hem and the outside of the sleeves dry the longest. On trousers only the waistband, the small of the back and the hollows of the knees get wet.

`cloth` is how far the patches have spread, from 0 to 1, for all zones or by zone:

```js
human.setPose({ sweat: { level: .4, cloth: .6 } });
human.setPose({ sweat: { cloth: { zones: { underarms: .5, upper_back: .3 } } } });
human.setPose({ sweat: { cloth: { zones: { upper_back: .2 }, reached: { upper_back: .7 } } } }); // drying
```

`reached` tells how far a patch had come before it began to dry. A thin, broken line of salt stays there.

- **Colour.** Water between the fibres sends light back into the cloth, so every colour gets darker and more saturated ([Lekner and Dorf 1988](https://doi.org/10.1364/AO.27.001278)). Pale cloth changes most, black cloth hardly.
- **Surface.** Wet cloth loses its fuzz and shines a little. It moves up to 6 mm towards the skin, never onto it, and folds where it sticks. It hangs evenly over the chest.
- **Fabric.** Cotton, knits and shirtings take up most, wool and tweed less, leather and rubber nothing. A thin pale shirt lets a trace of the skin below through, except over the chest. A jacket or coat stays dry until the shirt below is soaked.

The same patches appear at `crowd`, `live` and `preview` in WebGL, and they run on over seams. Cycles renders and [exported files](exports.md) show the skin and clothes dry; the flush of `blood` is painted into them. [Baked people](crowd.md) are dry as well. Dry clothes keep their own program and buffers. The first wet pose measures the garments once and adds 44 bytes to a vertex, about 1 MB for a T-shirt and trousers.

## Hours of work and rest

`planSweating` works out a stretch of time once and tells the state at any second of it, in any order:

```js
import { planSweating } from 'parametric-human/solvers/sweating';

const plan = planSweating({
  sex: 'female',
  timeline: [
    { at: 0, exertion: .8, temperature: 25, humidity: .5, airflow: 2 }, // a run
    { at: 2400, exertion: 0, airflow: .3 },                             // and a rest
  ],
  clothing: {},
});
const { sweat, blood, water } = plan.at(1800);
human.setPose({ sweat, blood });
```

A `timeline` entry holds from its second `at` until the next one, and what it leaves out stays as it was: `exertion` from 0 to 1, `temperature` in °C, `humidity` from 0 to 1 and `airflow` in m/s. `clothing` names the covered `zones`, the `absorbency` from 0 to 1 and the `capacity` in g/m². Leave it out for bare skin.

- Sweat begins a few minutes into work and ends 10 to 15 minutes after it.
- Skin holds a film, then beads, and past about 38 g/m² the water runs.
- Clothes take the water from the skin, get wet later than it and dry later. Wind, warmth and dry air speed that up; in still, humid air skin stays wet.
- The face reddens first, the legs last, and the flush outlasts the sweat.

`water` tells the grams on a square metre of skin and cloth and the rate of sweat of each zone.

`readSweat` from `parametric-human/sweat` checks and completes the `sweat` of a pose, and `sweatRates` holds the rates of hard work behind all of this, in g/m² an hour.

## Sources

Rates by zone come from Smith and Havenith ([2011](https://doi.org/10.1007/s00421-010-1744-8), [2012](https://doi.org/10.1249/MSS.0b013e318267b0c4)), who collected the sweat of runners in pads over the whole body, and between their zones from Taylor and Machado-Moreira ([2013](https://doi.org/10.1186/2046-7648-2-4)). Drying follows the Lewis relation between heat and vapour with the vapour pressure of Alduchov and Eskridge (1996). How much water skin and cloth hold before it runs or shows, and how fast each region reddens and pales, is our own choice.

`node --test tests/sweat.test.mjs tests/wet-cloth.test.mjs tests/sweating.test.mjs` checks zones, patches and the course of time. The first two need `HUMAN_BASES`.
