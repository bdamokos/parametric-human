# Navel

Every adult figure has a navel: a rim, a cup and the folded scar on its floor. Without a recipe it is the usual one for the sex, and weight and age change it. `navel` in the recipe shapes it.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, { navel: { aspect: .8, hood: .6, size: -.2 } });
```

| `recipe.navel` | Range | Default | Effect |
| --- | --- | --- | --- |
| `size` | -1 to 1 | 0 | Width of a round opening, from 10 to 20 mm |
| `aspect` | -1 to 1 | 0.25 for women, -0.1 for men | From a slit that lies across, over round (0), to an upright slit |
| `depth` | -1 to 1 | 0 | From 6 to 19 mm on a slim body |
| `button` | 0 to 1 | 0 | How far the floor stands out. It is level with the skin at about 0.65 |
| `hood` | -1 to 1 | 0.4 | The fold that hangs over the opening from above, or from below when negative |
| `bar` | 0 to 1 | 0 | Two arms under the upper fold, which make a T with an upright opening |
| `height` | -1 to 1 | 0 | Up to 12 mm lower or higher |
| `turn` | -1 to 1 | 0 | Up to 20° to either side |

`navel: false` leaves the belly smooth. Children’s figures have no such trait.

Common kinds, as surgeons name them:

| Kind | Traits |
| --- | --- |
| Upright oval | `{ aspect: .8, hood: .45 }` |
| T | `{ aspect: .6, hood: .65, bar: .9 }` |
| Round | `{ aspect: 0, hood: .25 }` |
| Lying across | `{ aspect: -.7, hood: .5 }` |
| Standing out | `{ button: 1, hood: .1 }` |

## Body and age

Fat makes the navel up to 6 mm deeper, wider and 5 mm lower, and the skin around it rises. Slack skin of old age lowers the fold and the navel, and draws the opening across. A lean belly has a groove above the navel. The direction follows measurements, the amounts are our estimate.

[`appearanceOf`](anthropometry.md#hair-skin-and-faces) gives each sampled person a navel. Two counts of adults, in Kenya and the United States, set how often each kind occurs:

| | Round or oval | Across | T | Upright | Standing out |
| --- | --- | --- | --- | --- | --- |
| Women | 27% | 20% | 30% | 11% | 12% |
| Men | 55% | 22% | 5% | 6% | 12% |

With weight and age, more lie across. How deep round ones are, and how much of the scar they show, is our estimate.

## Detail

The skin is shaped once, when the figure is assembled. It adds no texture and no target, but about 2,900 vertices round the navel: 0.6 MB in each figure and 3.1 MB in the targets that figures of one base share. From the `live` [level](levels.md) up, the body has vertices about 1.5 mm apart there, and the fold really hangs over the opening. A wide opening always lies partly closed under its fold. On the screen, the shade inside is in the vertex colours. A [film renderer](offline.md) gets the same form without that shade and finds its own. `crowd` leaves the navel out, since it would be two pixels wide, and so does a budget with `body: 'full'`, which has too few vertices there.

Clothes that cover the navel leave the skin as it is. So does a hem that crosses it. Near a hem the skin stays under the cloth.

## Sources

| What | Source |
| --- | --- |
| Width of 23 ± 7 mm and height of 21 ± 6 mm across the rim, 43 women and 37 men | [Yu et al. 2016](https://doi.org/10.1097/SAP.0000000000000478) |
| Depth of 15 mm, deeper and lower with body mass, lower with age, 39 women and 31 men | [Delpierre et al. 2012](https://pubmed.ncbi.nlm.nih.gov/22206899/) |
| Kinds in 153 women and 258 men in Kenya | [Fofung, Wabwire and Wanjeri 2025](https://doi.org/10.1097/GOX.0000000000007274) |
| Kinds, folds and protrusion of 81 men | [Graham and Livingston 2022](https://doi.org/10.1007/s00266-022-02798-7) |
| T shapes only in adults, and twice as many lying across as in children, 200 people | [Correia et al. 2018](https://doi.org/10.1093/asj/sjx184) |
| Height to width of 1.4 in 81 women, and the effect of weight and age | [Fell et al. 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10350878/), a review |
