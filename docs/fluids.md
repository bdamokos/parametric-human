# Liquids, bleeding and reflexes

Jets, drops, runs and puddles of water, juice, saliva, tears, mucus and blood, and the everyday reflexes that send some of them out. Use them for a drink that spills, a sneeze, first-aid training or a film. Everything is planned once and can then be read at any second, forwards or backwards. Units are metres, seconds and m³ (1 ml is 1e-6 m³).

Liquids, bleeding, reflexes and injuries are for adult figures. Children, teenagers and babies refuse them with a `RangeError`: when you add the liquid to the figure, or to a clone or the base of one, and otherwise with the next `update` or picture.

Nothing here touches the skin or its shader. The liquid has meshes of its own, and a figure without any costs the same as before.

## A drink that runs down the chin

```js
import { createFluidMesh, figureOpenings, figureSurface } from 'parametric-human/physiology/fluid-mesh';
import { planeSurface, planFluid, playFluidEvents } from 'parametric-human/solvers';

const { mouth_l } = figureOpenings(human);
const skin = figureSurface(human, { near: { at: mouth_l.at, reach: .25 } });
const plan = planFluid({
  fluid: 'water', at: mouth_l.at, seep: true, flow: 3e-7, duration: 1.5,
  surfaces: [skin, planeSurface({ name: 'floor' })],
});
const liquid = createFluidMesh(plan);
scene.add(liquid.object);

let last = 0;
function spill(seconds) {
  liquid.update(seconds, { skin: skin.read() });
  playFluidEvents(plan, last, seconds, { onFluidImpact: ({ surface, volume, speed }) => console.log(surface, volume, speed) });
  last = seconds;
}
```

`figureSurface` takes the skin of an adult as it is posed now, or one mesh of the figure, such as a shirt. For a table or a cup give the triangles to `meshSurface`. The plan is made for that pose. Later the film moves with the skin if you pass `skin.read()` to `update`. Leave it out for a figure that stays still. Dispose of the liquid with `liquid.dispose()`.

`figureOpenings` gives `{ at, direction }` for `mouth`, `mouth_l`, `mouth_r`, `nostril_l`, `nostril_r`, `eye_l` and `eye_r`, where a tear leaves the lower lid.

## Plan a liquid

| Option of `planFluid` | Meaning |
| --- | --- |
| `fluid` | `water`, `juice`, `tears`, `saliva`, `mucus`, `blood` or `stomach`, or `{ base, density, tension, relax, angle, flow, colour, cloud }` with your own values |
| `at`, `direction` | Where it comes out and which way. Each may be a function of the seconds since `start` |
| `diameter`, `speed` | The opening and the speed there. `speed` may be a function, such as a pulse |
| `flow` | m³/s, a number or a function. Without it the opening runs full |
| `drops: { median, spread }` | A spray of drops of these diameters instead of a jet |
| `seep: true` | The liquid wells out of the nearest surface and runs down |
| `cone`, `jitter` | Degrees that a spray opens to each side, and how unsteady the opening is |
| `calm` | How smoothly a jet leaves, 12 by default. At 3, as from the lips, waves show at once |
| `mist` | 0–1. Draws the drops as one haze this thick, for breath and the finest part of a spray |
| `start`, `duration`, `settle` | First second, seconds of flow, and seconds to follow it afterwards |
| `surfaces` | From `figureSurface`, `meshSurface` or `planeSurface` |
| `air` | Wind as a function of a point and a second |
| `most`, `seed` | Most drops of the source, and another version of the same |
| `gravity`, `clear`, `splash`, `cues` | `[0, -9.81, 0]`; how far from the source nothing is hit; `false` for no splashes; events of your own |

A slow flow drips. A faster one leaves as a jet on which waves grow until it breaks into drops; faster still, the air tears it up. Stretchy liquids such as saliva stay strung together for a while. Drops slow down in air, splash if they land hard and leave a longer stain the flatter they come in. What gathers on a slope runs once it is too heavy to cling, leaves a film behind, spans the gap between the lips and falls from the chin. On a level floor it pools.

`sampleFluid(plan, t)` returns the `drops` and `threads` in the air, `sampleFilm(plan, t)` the wet pieces on the surfaces, for a renderer of your own. `describeJet` and `describeImpact` give the regime, the Reynolds, Weber and Ohnesorge numbers, the size of the drops and the stain. `sampleStrand` is a single thread of drool that sinks, thins and tears.

`createFluidMesh(plan, options)` takes `detail` (smallest triangle, 0.5 mm), `shutter` (seconds of exposure, for drops as streaks), `least` (smallest width a drop is drawn with), `relief` and `most` (triangles). Clear liquids bend the light of what lies behind them, for which three.js draws the scene once more while they are in view; cloudy liquids and blood do without.

`playFluidEvents(plan, from, to, callbacks)` tells what happened between two moments: `onFluidImpact`, `onSplash`, `onDrip`, and for reflexes `onExertionBreath`, `onSound` and `onGas`. Every event has `t`. An impact has the `point`, `normal`, `speed`, `slant`, `diameter`, `volume` and `surface`.

## Bleeding

```js
import { planBleeding } from 'parametric-human/solvers';

const { nostril_l } = figureOpenings(human);
const nosebleed = planBleeding({ kind: 'nosebleed', at: nostril_l.at, surfaces: [skin, planeSurface()], duration: 60 });
const blood = createFluidMesh(nosebleed);
blood.update(45);
```

| `kind` | What it does |
| --- | --- |
| `arterial` | Bright red, spurts with each heartbeat. Give it a `direction` |
| `venous` | Darker, flows evenly |
| `capillary` | Oozes from a graze or a small cut, a few drops in all |
| `nosebleed` | About a millilitre a minute |

`amount` scales the flow. `beatsPerMinute` and `beatPhase` follow the heart; take them from [`sampleBreathing`](life.md). `pressed: [from, to]` are the seconds of a firm hand on the wound. It stops the flow at once, and after about four minutes the wound stays shut. `clotting` is 1 in health and about 0.2 on strong blood thinners. `haematocrit` and `temperature` change how thick the blood is.

Blood is fresh and glossy at first. It sets within about ten minutes, dries from its thin edges inwards and turns from red to dark brown over hours. Within a day it begins to flake off. Ask for a later second, such as `blood.update(4 * 3600)`, to see it. `bloodStage` and `bloodLook` return the state and the colour for a height and an age.

### Bruises, grazes and cuts over days

These are [marks of the skin](skin.md#marks-and-conditions) with an age in `days`:

```js
const healing = { skin: { marks: [
  { id: 'bruise', at: 'forearm', side: 'left', days: 5 },
  { id: 'scrape', at: 'knee', side: 'right', days: 3 },
  { id: 'cut', at: 'index_finger', side: 'right', days: 1 },
] } };
```

A bruise starts red, is blue and purple by the next day, then green and yellow from the rim inwards, and is gone after two to three weeks. The colours come from the breakdown of haemoglobin to biliverdin and bilirubin. Melanin lies above it: on dark skin a bruise is a darker patch and the yellow hardly shows. `bruisePigments(days)` returns the shares.

A `scrape` or `cut` is wet on day 0, has a crust by the next day, and new pink skin shows as the crust draws back until about day 12. On dark skin a darker patch stays for some weeks.

## Reflexes

```js
import { planReflex, reflexFluids, withReflex } from 'parametric-human/physiology/reflexes';

const sneeze = planReflex('sneeze', { strength: .8 });
const { mouth, nostril_r } = figureOpenings(human);
const sprays = reflexFluids(sneeze, { mouth, nose: nostril_r, surfaces: [skin, planeSurface()] })
  .map(options => createFluidMesh(planFluid(options), { shutter: 1 / 400 }));

function react(seconds) {
  human.setPose(withReflex({ surfaceY: 0 }, sneeze, seconds));
  for (const spray of sprays) spray.update(seconds);
}
```

| Reflex | Body | Liquid and events |
| --- | --- | --- |
| `spit` | Cheeks and tongue gather, the lips purse | A short jet that breaks into beaded strings and drops, or a spray with `style: 'spray'` |
| `drool` | The jaw goes slack in sleep | A thread for `sampleStrand` |
| `cough` | Breath in, the glottis shuts, the trunk jerks. `times` in one fit | Fine spray in a faint cloud of breath |
| `sneeze` | The head goes back, the lids close, the trunk throws forward | Dense spray in a cloud of breath, with strings of saliva at the lips. The nose runs with `runny` |
| `belch` | Swallow, jaw opens | Sound only |
| `vomit` | Pale, bent forward, dry heaves, then gushes. `times` | A thick stream |
| `flatulence` | A small shift of weight | Sound and gas only |

`sampleReflex(plan, t)` returns the `morphs`, the `joints` in degrees, a `breathCue` for `sampleBreathing`, the `flow` of air and the `effort` of the belly muscles. `withReflex` adds them to a pose, which only an adult takes. The events carry the `sound` with a `frequency`, `duration` and `loudness`, and each `breath` with its volume in litres and speed, for your own audio.

`breathCloud` is the puff of air by itself. Large drops fall within a metre or two; the small ones stay in the cloud.

## Sources and limits

- Breakup of a jet follows Weber (1931) and Eggers and Villermaux (2008); splashing Mundo et al. (1995); spreading Pasandideh-Fard et al. (1996); drops that cling or run Furmidge (1962). The code names the source beside each number.
- The pressures and openings of a wound are typical values, not a model of one patient. Don't use them to estimate blood loss.
- Drops do not meet in flight, and runs do not wet or dye clothes.
- The reflex poses are timed from published measurements. Their angles are an animator's choice.
