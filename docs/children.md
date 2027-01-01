# Children

Dressed child and teenage figures of about 2, 4, 7, 10, 13, 15 and 17 years for street scenes, crowds, and studies of reach and sightlines: can a seven-year-old press this button, see over this counter, keep up at this crossing?

![Children on a pavement: a toddler in a pushchair, a boy of seven and a girl of four each holding an adult’s hand, a boy of thirteen waiting and a girl of ten pressing the button of a crossing](media/children.webp)

They are off by default. Nothing in the package makes a child or a teenager unless you load a child base and call `assembleChild`.

```js
import { assembleChild } from 'parametric-human/children';
import { loadChild } from 'parametric-human/node';

const base = await loadChild('build/child_07.glb');
const child = assembleChild(base, {
  outfit: 'hoodie', colors: { top: '#c7843f' }, hair: { id: 'ponytail', color: '#3f2d20' }, skinHex: '#b8835e',
});
scene.add(child.root);
child.setPose({ surfaceY: 0 });
```

In a browser, load the GLB with `GLTFLoader` and pass its result to `assembleChild`.

Each age has a base of its own, with the head, limbs and trunk of that age. A base is a head, two hands and a set of complete outfits from collar to shoe. The clothes are the figure: there is no body under them, and one outfit is always worn. The [wardrobe](wardrobe.md), the build, the body morphs and plugins belong to the adult figures.

## Options

| Option | Values |
| --- | --- |
| `outfit` | `sweatshirt` with joggers, `hoodie` with jeans, `dress` with leggings, `jacket` with trousers and boots |
| `colors` | `{ top, trim, bottom, feet, sole }` as `#rrggbb` |
| `headwear` | One [hat](accessories.md#hats) with its options, e.g. `{ id: 'baseball_cap', backward: true }`. Choose `beanie`, `baseball_cap`, `bucket_hat`, `sun_hat` or `fedora` |
| `hair` | A name from `childHair`, or `{ id, color }` |
| `skinHex`, `irisHex` | Any colour |
| `face`, `asymmetry` | Small differences between [faces](anthropometry.md#hair-skin-and-faces) and between left and right, as for adults but without the named `eyes`. Children have wide eyes: `eye_opening` is 0.5 unless you set it |
| `skin` | [Traits of the skin](skin.md#traits-of-a-person). A child’s has less shine, finer pores and softer folds unless you say otherwise. Of the marks of injuries there is only the `plaster` |
| `lostTooth` | `upper_left`, `upper_right`, `lower_left` or `lower_right`: a gap in the row where a milk tooth has just come out. For the bases of 7 and 10 |
| `stature` | Metres. Defaults to today’s mean for the age and scales the whole figure, up to 25% either way |
| `pose` | As for [adults](../CONTRACT.md#pose-entries) |
| `level` | `live` or any other [level](levels.md) |

The teeth are those of the age: 16 milk teeth at 2, 20 at 4, new incisors and first molars among the milk teeth at 7, the first premolars and lower canines at 10, and an adult’s 28 at 13.

## Teenagers

From 13.5 to under 18, girls and boys have bases of their own: `child_15_female.glb`, `child_15_male.glb`, `child_17_female.glb` and `child_17_male.glb`, listed in `teenBases`. They wear the same four outfits, always, and take the same options as a child. `childBase(age, sex)` names the base, with `sex` as `'female'` or `'male'`, and `figure.sex` tells it.

```js
import { childBase, drawChild } from 'parametric-human/children';

const person = drawChild(Math.random, { ages: [14, 17.9] });
person.child.base; // childBase(person.age, person.sex), such as '17_female'
```

`loadChild` reads the file of that base, and `assembleChild(teen, childRecipe(person))` dresses the figure, as for a child.

Teenagers are drawn when `ages` reaches them: `ages` in `drawChild`, or `children: { share, ages: [14, 17] }` in `samplePeople`. Their eyes, skin and brows turn into those of adults as they grow up, and they have an adult's hairline.

`parametric-human/teenagers` is for a page without younger children: `assembleTeenager`, `prepareTeenager`, `teenRecipe`, `teenGait` and `drawTeenager` do for them what the functions of children do, and `teenBase(age, sex)` names the base.

`childOutfits` lists the outfits with their labels and default colours. The result has the same `root`, `skeleton`, `bones`, `lod`, `setPose`, `setLOD` and `dispose` as an adult figure and the same [joint names](../CONTRACT.md#rig), so the solvers work on both. What is for adults only throws a `RangeError`, also for a copy whose `meta` says otherwise: [liquids, bleeding and reflexes](fluids.md), [a car, an e-scooter](vehicles.md), [a handshake and sighted guiding](encounters.md).

`childStature(age, { sex, region })` gives the mean stature for ages 2.5 to under 18. `region` is one of `statureRegions` and defaults to `'western'`, the high-income western countries:

| Age | `western` | `east_asia` | `south_asia` | `world` |
| --- | --- | --- | --- | --- |
| 2.5 | 0.97 | 0.95 | 0.91 | 0.93 |
| 4 | 1.07 | 1.05 | 1.01 | 1.03 |
| 7 | 1.26 | 1.23 | 1.18 | 1.21 |
| 10 | 1.44 | 1.39 | 1.33 | 1.37 |
| 13 | 1.61 | 1.56 | 1.48 | 1.53 |
| 15, girls | 1.63 | 1.59 | 1.52 | 1.57 |
| 15, boys | 1.73 | 1.67 | 1.60 | 1.64 |
| 17, girls | 1.64 | 1.60 | 1.54 | 1.58 |
| 17, boys | 1.77 | 1.71 | 1.65 | 1.69 |

## A mixed crowd

`children` in `samplePeople` is the share of children in a group. It is 0 unless you set it.

```js
import { assembleHuman } from 'parametric-human';
import { assembleChild, childRecipe } from 'parametric-human/children';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf, fitPerson } from 'parametric-human/population/bodies';

const people = samplePeople({ population: 'europe', count: 4, children: .25 }); // or { share: .25, ages: [6, 12] }
const figures = people.map(person => person.child
  ? assembleChild(bases[person.child.base], childRecipe(person))
  : assembleHuman(bases[person.sex], fitPerson(bases[person.sex], person, { recipe: appearanceOf(person) }).recipe));
```

`bases` holds the loaded bases under their sex or age. The children take the statures and colouring of the population. Those of a country also have the [scars of its vaccines](anthropometry.md#vaccination-scars).

`drawChild(random, options)` returns a child as plain data: sex, age, stature, face, clothes, hair and colouring, and for every third child around 7 and 10 a lost tooth. `random` is any function that gives numbers from 0 to 1.

```js
import { drawChild } from 'parametric-human/children';

const person = drawChild(Math.random, { ages: [6, 12], region: 'FRA' });
```

Without `ages` it draws children from 3.5 years up. `region` accepts a stature region or an ISO country code. Statures spread around the mean as widely as in the survey. `parametric-human/children/sample` has the same functions without Three.js, for a worker.

For hundreds of people, [bake](crowd.md) the children like everybody else, with a stride of their age:

```js
import { childGait } from 'parametric-human/children';
import { bakePerson, standClip, walkClip } from 'parametric-human/crowd';

const double = bakePerson(child, { clips: { walk: figure => walkClip(figure, childGait(person.age)), stand: standClip } });
```

## Reach and sightlines

```js
import { Vector3 } from 'three';
import { measureChild, pressButton } from 'parametric-human/children';

const button = { target: new Vector3(.1, 1, .4), normal: new Vector3(0, 0, -1) }; // on a wall in front of the child
const { reached, gap } = pressButton(child, button); // the index finger on that point
const { measured, survey, residual } = measureChild(child);
```

`pressButton` stands the figure where `pose.root` puts it and brings a fingertip to `target`, bending the trunk and knees if the arm falls short. `lean: false` moves the arm alone. When the button is out of reach, `gap` is what is missing in metres. `normal` points out of the wall. The nearer hand is used unless you name a `side`.

The eyes are at `child.bones.eye_l` and `eye_r`, for a camera or a ray.

`measureChild` stands, seats and stretches the figure as in the survey and compares. In metres, at today’s stature, with the youngest measured as a child of 2.5 years:

| | 2 | 4 | 7 | 10 | 13 | Difference from the survey |
| --- | --- | --- | --- | --- | --- | --- |
| Stature | 0.97 | 1.07 | 1.26 | 1.43 | 1.61 | 0 mm |
| Eye level, standing | 0.86 | 0.96 | 1.15 | 1.32 | 1.49 | +3 mm |
| Reach upwards | 1.13 | 1.25 | 1.51 | 1.74 | 1.96 | −20 to +20 mm |
| Reach forwards | 0.41 | 0.45 | 0.53 | 0.61 | 0.69 | −8 to +14 mm |
| Reach sideways | 0.55 | 0.60 | 0.71 | 0.81 | 0.91 | +2 to +18 mm |
| Sitting height | 0.57 | 0.62 | 0.69 | 0.76 | 0.84 | +5 to +10 mm |
| Eye level above the seat | 0.46 | 0.50 | 0.58 | 0.64 | 0.72 | +9 to +13 mm |

The survey is [Snyder et al. (1977)](https://math.nist.gov/~SRessler/anthrokids/), 3,900 children in the United States, with girls and boys together up to 13. The teenage bases follow its tables of 15 and 17 years for girls and for boys. The figures are built to its mean widths, lengths and girths, and its values are scaled to the stature of the figure for the comparison. Reach is to the far side of a handle 25 mm across. For the frontal reach the shoulders touch a wall behind. For the lateral reach the other shoulder touched a wall beside the child. The figure stands free and reaches 1 to 2 cm further.

For teenagers, the builder fits the distance from the chin to the notch at the base of the neck between the proportions at 13 and 18. The shoulders and collars follow that notch. The distance from the ear to the crown helps set eye level. `measureChild` still compares the figure with the original survey means.

## Movement

| Age | Speed | Steps a minute | Step length |
| --- | --- | --- | --- |
| 4 | 1.03 m/s | 142 | 0.44 m |
| 7 | 1.17 m/s | 129 | 0.54 m |
| 10 | 1.27 m/s | 123 | 0.62 m |
| 13 | 1.34 m/s | 121 | 0.66 m |

```js
import { childGait } from 'parametric-human/children';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';

const walk = planFootsteps({ skeleton: child.skeleton, targetPos: { x: 0, z: 6 }, ...childGait(child.age), seed: 3 });
```

Up to 13.5, `childGait` selects the `'child'` walking profile, with longer steps for the legs and a quicker pace than an adult, and a stride that varies more from one to the next. Speeds, steps and variability follow [Voss et al. (2020)](https://doi.org/10.1016/j.gaitpost.2020.05.010) for ages 5 to 13. Younger children continue their trend. From there pace, steps and unevenness turn into those of an adult, year by year until 18: `profile` is then a number between 0 for a child and 1 for an adult.

Small children bring both feet on to a step before they take the next one. Add [`stairs: 'step-to'`](walking.md#both-feet-on-every-step) for a walk on stairs.

### Hand in hand

Two figures of any height can walk hand in hand, a child with a parent or two adults.

```js
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { evaluateHandInHand, planHandInHand } from 'parametric-human/solvers';

const parent = assembleHuman(bases.female, { hair: 'bob', wardrobe: ['basic_top', 'trousers', 'shoes'] });
const plan = planHandInHand({ left: parent, right: child, points: [{ x: 0, z: 0 }, { x: 0, z: 6 }] });
const helpers = [parent, child].map(createHelperDriver);
function draw(seconds) {
  evaluateHandInHand(plan, seconds);
  helpers.forEach(run => run());
}
```

`left` and `right` are named as the pair sees itself. The longer legs shorten their step and the shorter ones hurry a little, so both keep the same pace. The held hands swing between the two natural arm swings. The taller one keeps a nearly straight arm and the smaller one bends or lifts theirs. The smaller hand lies below the thumb of the larger one, and the fingers of both close around the other hand until they touch it. The elbows stay outside the clothes and point back. Making the plan takes one to three seconds, so do it before the walk starts. `apart` sets the distance between the two and `speed` the pace. `variability: { left: 1, right: 2.5 }` gives each their own unevenness. A pose for both takes about 7 ms.

### In a pushchair

```js
import { assembleChild } from 'parametric-human/children';
import { loadChild } from 'parametric-human/node';
import { createAid, moveAid, strapIn } from 'parametric-human/props/aids';
import { evaluatePush, evaluateRide, fitRider, planPush, rideAlong } from 'parametric-human/solvers';

const toddler = assembleChild(await loadChild('build/child_02.glb'), { outfit: 'jacket' });
const plan = planPush({ skeleton: parent.skeleton, thing: 'pushchair', load: 14, route: [[0, 0], [0, 6]] });
const pushchair = createAid(plan.thing), fit = fitRider(toddler, plan.thing, { slouch: .4 }), way = rideAlong(plan);
function draw(seconds) {
  const { thing } = evaluatePush(parent.skeleton, plan, seconds);
  moveAid(pushchair, thing);
  evaluateRide(toddler, fit, way, seconds, { thing });
}
draw(0);
strapIn(pushchair, toddler);
```

`strapIn` puts the five-point harness over the clothes of the rider as they sit, and the straps follow them from then on. The clothes give way to the seat: the back of a jacket stays in front of the backrest and its hem bunches on the seat. Without a rider it lies on the seat again. The toddler leans back, sways with the pushchair and keeps the lower legs over the front of the seat. [Pushing](pushing.md) has the options of each call. Run the helper drivers of both figures afterwards.

### Sitting

A pose with `seat: true` sits the child down and flattens the clothes on the seat at the surveyed sitting height. With thighs level and feet on the floor, set the seat as high as the lower leg with its shoe, 0.39 m for a girl and 0.43 m for a boy of 15 to 17. For motion that sits down by itself, set `child.seated` from 0 to 1.

## Detail

| [Level](levels.md) | Triangles with cropped hair | With braids | Lighter meshes, `setLOD(1)` |
| --- | ---: | ---: | ---: |
| `crowd` | 67,000 | 109,000 | 16,000 to 27,000 |
| `live` | 186,000 | 233,000 | 18,000 to 25,000 |
| `preview`, `still`, `film` | 331,000 | 342,000 | 18,000 to 25,000 |
| [Baked double](crowd.md) | 3,500, 900 and 300 | the same | |

## Build the bases

```bash
for age in 2 4 7 10 13 15_female 15_male 17_female 17_male; do
  blender --background --python-exit-code 1 --python blender/build_child.py -- --out build --age $age
done
npm run test:changed -- --bases build children
```

[Set up Blender](building.md) as for the adult bases. Each GLB takes about a minute and 30 MB. [`survey-data.mjs`](../src/children/survey-data.mjs) feeds both the builder and the runtime. [`skeleton.py`](../blender/human/child/skeleton.py) places the joints, [`face.py`](../blender/human/child/face.py) shapes the head and [`outfits.py`](../blender/human/child/outfits.py) cuts the clothes to the surveyed girths plus the ease of each garment.

Mean statures of 2019 come from the [NCD Risk Factor Collaboration (2020)](https://doi.org/10.1016/S0140-6736(20)31859-6), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
