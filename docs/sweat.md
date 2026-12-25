# Sweat

A plugin that makes skin and clothes answer to work and heat. Without it nothing of it is loaded, and a figure that never sweats keeps the program and the memory of plain skin.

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
