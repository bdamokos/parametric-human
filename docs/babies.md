# Babies

Dressed babies from 3 to 12 months for street scenes and crowds: one lies in a pram or sits in a pushchair, one is carried in somebody’s arms or in a carrier.

They are off by default. Nothing in the package makes a baby unless you load the baby base and call `assembleBaby`.

```js
import { assembleBaby } from 'parametric-human/babies';
import { loadBaby } from 'parametric-human/node';

const babyBase = await loadBaby('build/baby.glb');
const baby = assembleBaby(babyBase, { outfit: 'sleepsuit', ageMonths: 4, expression: 'smile', skinHex: '#b8835e' });
scene.add(baby.root);
```

In a browser, load the GLB with `GLTFLoader` and pass its result to `assembleBaby`.

The base is a head, two hands and a set of complete outfits. The clothes are the figure: there is no body under them, one outfit is always worn and there is no option to undress. The [wardrobe](wardrobe.md), the build, the age, the body morphs and plugins belong to the adult figures.

## Options

| Option | Values |
| --- | --- |
| `outfit` | `sleepsuit` (footed, the default), `snowsuit` (padded) or `swaddle` (a swaddling blanket, with the hands inside) |
| `ageMonths` | 3 to 12, 6 by default. Scales the figure to the median length of that age |
| `length` | Metres, up to 20% either side of the median |
| `colors` | `{ main, trim, cap }` as `#rrggbb` |
| `cap` | `true` or `false`. On with the snowsuit and the swaddle unless you say otherwise. Without a cap the baby shows fine hair |
| `expression` | `calm` (the default), `sleeping`, `alert` or `smile` |
| `skinHex`, `irisHex` | Any colour |
| `level` | `live` or any other [level](levels.md) |
| `name` | A name for the figure |

The second argument of `assembleBaby` is this recipe, and the third takes `{ floorY }`. `babyOutfits` lists the outfits with their labels, and `babyExpressions` the expressions. `baby.setExpression('sleeping')` changes the face, which stays through every pose. The result has `ageMonths`, `length`, `weight` in kilograms, and the `root`, `skeleton`, `bones`, `setPose`, `setLOD` and `dispose` of an adult figure. `prepareBaby` takes the same arguments and builds the figure between frames.

## In a pram

```js
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { evaluateBabyInPram, fitBabyInPram } from 'parametric-human/babies';
import { createAid, moveAid } from 'parametric-human/props/aids';
import { evaluatePush, planPush } from 'parametric-human/solvers';

const adult = assembleHuman(bases.female, { hair: 'bob', wardrobe: ['oxford_shirt', 'chinos', 'shoes'] });
const drive = createHelperDriver(adult);
const push = planPush({ skeleton: adult.skeleton, thing: 'pram', route: [[0, 0], [0, 6]] });
const pram = createAid(push.thing), lying = fitBabyInPram(baby, push.thing);
scene.add(adult.root, pram, baby.root);

function draw(seconds) {
  adult.setPose({});
  const { thing } = evaluatePush(adult.skeleton, push, seconds);
  moveAid(pram, thing);
  evaluateBabyInPram(baby, lying, thing, seconds);
  drive();
}
```

The baby lies on its back in the carrycot, breathes and stirs.

- `fitBabyInPram(baby, thing, { incline, blanket, seed })`. `incline` curls the back up towards the pusher, 16° unless you say, up to 25. `blanket: false` lets the legs kick.
- `evaluateBabyInPram(baby, fit, thing, t, { motion, look, life })`. `motion` is `rideMotion(push)` from `parametric-human/solvers` and lets the head swing with starts and stops. `look` is a point in the world that an awake baby looks at, and `life` an idle life to blink with. On a bus or a train, pass the `thing` of [`evaluatePassenger`](passengers.md), and the baby rocks with the carrycot.

[Pushing](pushing.md) has the options of the adult’s side.

## In a pushchair

A baby of 6 months or more in a sleepsuit or a snowsuit can sit up.

```js
import { assembleBaby, fitBabyInPushchair } from 'parametric-human/babies';
import { strapIn } from 'parametric-human/props/aids';
import { evaluateRide, rideAlong } from 'parametric-human/solvers';

const sitter = assembleBaby(babyBase, { outfit: 'snowsuit', ageMonths: 9 });
const stroll = planPush({ skeleton: adult.skeleton, thing: 'pushchair', load: 12, route: [[0, 0], [0, 6]] });
const pushchair = createAid(stroll.thing), seated = fitBabyInPushchair(sitter, stroll.thing), way = rideAlong(stroll);
scene.add(pushchair, sitter.root);

function roll(seconds) {
  adult.setPose({});
  const { thing } = evaluatePush(adult.skeleton, stroll, seconds);
  moveAid(pushchair, thing);
  evaluateRide(sitter, seated, way, seconds, { thing });
  drive();
}
roll(0);
strapIn(pushchair, sitter);
```

The seat is cut for a child of two, so a cushion fills it behind and below the baby. `cushion` sets its thickness from 0 to 0.08 m, 0.02 by default. The other options are `back`, `slouch` and `hands`, as in [`fitRider`](pushing.md#seat-a-passenger). `strapIn` lays the harness over the clothes.

## In the arms

```js
import { evaluateBabyHold, planBabyHold } from 'parametric-human/babies';

adult.setPose({});
const hold = planBabyHold(adult, baby, { style: 'cradle', side: 'left' });

function carry(seconds) {
  adult.setPose({});
  evaluateBabyHold(adult, baby, hold, seconds);
  drive();
}
```

`cradle` lays the baby across the chest with its head in the crook of an elbow. `shoulder` holds it upright with its cheek on a shoulder. `hip` sets it astride a hip, with one leg before the waist, one behind it and one arm of the adult round its back, for a baby that can sit. `side` is the arm that carries the head, or the shoulder or hip. The other arm is free with `hip`. A swaddled baby can be held in the first two ways.

`planBabyHold` fits the baby to the arms and the clothes of this adult, so plan once, before the animation starts. `evaluateBabyHold` then moves only the arms of the adult: pose the adult with a walk or anything else first, and run the helper driver last. It returns where the baby and the hands are, and `clearance`, the least room in metres between the clothes of both. `{ breath: false }` stills the breathing.

## In a carrier

The baby sits face to face on the adult’s chest, or on the back with its chest to the adult, with its knees above its bottom. It wears a sleepsuit or a snowsuit, as swaddled legs do not go round a waist.

```js
import { evaluateBabySling, planBabySling, wearCarrier } from 'parametric-human/babies';

adult.setPose({});
const sling = planBabySling(adult, baby, { style: 'wrap', colors: { fabric: '#7a5c4e' } });
const carrier = wearCarrier(adult, baby, sling);

function wander(seconds) {
  adult.setPose({});
  evaluateBabySling(adult, baby, sling, seconds, { hands: 'support' });
  drive();
}
```

| Option of `planBabySling` | Values |
| --- | --- |
| `style` | `structured`, a padded carrier with a belt and straps (the default), or `wrap`, a length of soft cloth |
| `place` | `front` (the default) or `back`, with the straps over the shoulders and a strap across the chest. On the back the hands are free |
| `hands` | `free` (the default): the arms stay as they are. `left` or `right`: that hand lies on the baby’s back. `support`: both hold it |
| `colors` | `{ fabric, lining, webbing, plastic }` as `#rrggbb` |
| `level`, `seed` | The detail of the carrier, and which way the baby turns its head |

`wearCarrier` puts the carrier over the clothes as the adult stands, and it follows the joints from then on. It is a child of `adult.root`, and `carrier.userData.dispose()` takes it off. `evaluateBabySling` takes `hands` for each frame. `createCarrier(adult, baby, sling)` returns the carrier as a group of its own, in the frame of the adult’s chest.

To draw many of them, [bake](crowd.md) the pair together: `bakePerson(adult, { things: [baby.root, carrier] })`.

## Walk with a child

Whoever carries a child walks differently. `carriedLoad` knows the hip, the chest and the back, and `planFootsteps` takes the result:

```js
import { carriedLoad } from 'parametric-human/solvers/carrying';
import { planFootsteps } from 'parametric-human/solvers';

const kilograms = 9, share = kilograms / 65; // of the adult's own weight
const stroll = planFootsteps({ skeleton: adult.skeleton, targetPos: { x: 0, z: 5 },
  carrying: carriedLoad({ as: 'hip', side: 'left', share }, { always: true }) });
```

Use `as: 'front'` with `planBabySling` and with a baby at the shoulder or across the chest, and `as: 'back'` with `place: 'back'`. The [measurements](carrying.md#measurements) say what changes.

## In a group of people

`babies` in `samplePeople` is the share of the adults who have a baby with them. It is 0 unless you set it.

```js
import { babyRecipe } from 'parametric-human/babies';
import { samplePeople } from 'parametric-human/population';

const people = samplePeople({ population: 'europe', count: 20, age: [22, 45], babies: .2 }); // or { share: .2, months: [3, 9], modes: ['held'] }
const babies = people.filter(person => person.baby).map(person => ({
  parent: person,
  mode: person.baby.mode,
  figure: assembleBaby(babyBase, babyRecipe(person.baby)),
}));
```

A person with a baby carries it as `baby`, with `sex`, `ageMonths`, `dimensions`, `mode` and the recipe of its clothes and colouring, which goes with the skin and eyes of the adult. `mode` is `'pram'`, `'held'` or `'sling'`: place each with the functions above. Nobody with a walking aid gets a baby.

`drawBaby(random, { months, sex, look, modes })` draws one baby on its own, where `random` is any function that gives numbers from 0 to 1 and `look: { tone }` runs from 1, light, to 5, dark. `parametric-human/babies/sample` has `drawBaby` and `babyRecipe` without Three.js, for a worker.

## Size

`babyLength(months, { sex })` and `babyWeight(months, { sex })` give the median in metres and kilograms, with `sex` as `'girls'` or `'boys'`, or of both without it:

| Months | Length | Weight |
| --- | --- | --- |
| 3 | 0.61 m | 6.1 kg |
| 6 | 0.67 m | 7.6 kg |
| 9 | 0.71 m | 8.6 kg |
| 12 | 0.75 m | 9.3 kg |

Lengths and weights are those of the [WHO Child Growth Standards (2006)](https://www.who.int/tools/child-growth-standards). The body has the proportions of a baby of six months, measured by [Snyder et al. (1977)](https://math.nist.gov/~SRessler/anthrokids/), and other ages and lengths scale it. `survey` holds these numbers.

## Build the base

```bash
blender --background --python-exit-code 1 --python blender/build_baby.py -- --out build
npm run test:changed -- --bases build babies
```

[Set up Blender](building.md) as for the adult bases, or [build on GitHub](building.md#without-blender) with the figures set to `children` or `all`. [`survey-data.mjs`](../src/babies/survey-data.mjs) feeds both the builder and the runtime.
