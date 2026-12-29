# Aids: one record for a stick, a pram or a scooter

Everything that people lean on, push, sit in or drive is a plain record: sizes, wheels, points of contact, and what a person can do with it. The solvers read the record, never the name, so an aid of your own works like a built-in one.

```js
import { aids, createAid, moveAid } from 'parametric-human/props/aids';

aids.rollator.handles.radius; // 0.0165
const pram = createAid('pram');
```

`parametric-human/props/aids-adult` has the same functions without the pram and the pushchair, and `parametric-human/props/prams` has them for these two alone. The solvers know all of them by name.

| Record | What people do with it | Light model |
|---|---|---|
| `stick`, `crutches`, `axillary_crutches`, `walker` | [walk with it](walking-aids.md) | yes, once it is [fitted](walking-aids.md#set-the-height) |
| `rollator`, `pram`, `pushchair` | [push it](pushing.md) | yes |
| `wheelchair` | [push it](pushing.md), [drive it by the rims](wheelchair.md) | yes |
| `power_chair`, `scooter`, `scooter_3w` | [drive it with a joystick or a tiller](driving.md) | yes |

## The record

A record fits in a JSON file. Lengths are in metres, masses in kilograms and angles in degrees. The origin is on the floor, +Y is up, +Z forwards and +X to the left. `x` values of pairs are distances from the middle.

Every record has `schema: 1`, `id`, `label`, `mass`, `size` as `[width, height, depth]`, and either `wheels` or `feet`. It can also have:

- `com`, the centre of mass, `payload`, the load that it usually carries, and `solid`, the boxes that shoes keep out of.
- `contacts`: where a seated person touches it, with `seat`, `back`, and the `left` and `right` of `hands` and `feet`.
- `model`: the name of the light model to build.
- `extensions`: anything of your own, by owner, such as `{ shop: { price: 12 } }`. It stays on every record that a plan makes from this one.

Any other field is an error, so a misspelt one does not go unnoticed.

The rest are abilities. An aid can have several:

| Ability | A person can |
|---|---|
| `support` | lean on it while walking |
| `handles`, with `brake` for hand brakes | push it from behind |
| `lever` | tip it back with a foot to climb a kerb |
| `seat` | sit on it |
| `rims` | drive it by the handrims |
| `drive` with a `joystick` or a `tiller` | [drive it](driving.md): `drive` has the limits of the motor, and `tiller.lever` the thumb levers |

The power chair and the three-wheel scooter reach 1.79 m/s and the four-wheel scooter 3.58 m/s, the 4 and 8 mph of [class 2 and class 3](https://www.gov.uk/mobility-scooters-and-powered-wheelchairs-rules/classes) in the United Kingdom. Masses, acceleration and braking of the powered aids are assumptions.

[aid.schema.json](../aid.schema.json) describes every field and ships with the package as `parametric-human/aid.schema.json`. The number in `schema` stays the same when a field is added and goes up when one changes its meaning.

`readAid(record)` checks a record and fills in what is optional. It says what is wrong, for example `Trolley: wheels.fixed.r should be above 0, the radius in metres; it is 0`, and it refuses lengths over 3 m, which are usually centimetres. Solvers ask for the ability that they need: a pram in `planPropel` gives ``Pram has no `rims` ``.

## Describe your own

```js
import { planPush } from 'parametric-human/solvers';

const trolley = {
  schema: 1, id: 'trolley', label: 'Trolley', mass: 20, size: [.6, 1.05, .95],
  wheels: { fixed: { x: .24, z: -.3, r: .06 }, casters: { x: .2, z: .3, r: .06, trail: .03 }, rolling: .02 },
  handles: { type: 'bar', x: .18, y: 1.02, z: -.5, radius: .015, pace: .85 },
  solid: [[[-.25, .1, -.3], [.25, .3, .4]]],
};
planPush({ skeleton: human.skeleton, thing: trolley, load: 25, route: [[0, 0], [0, 4]] });
```

Or change a built-in one:

```js
import { planAided } from 'parametric-human/solvers';

const folding = { ...aids.stick, id: 'folding_stick', label: 'Folding stick', mass: .28,
  support: { ...aids.stick.support, elbow: 22 } };
planAided({ human, aid: folding, route: [[0, 0], [0, 4]] });
```

## Models

`createAid(aid, { side, level, colors, wear, seed })` builds a light model, for a [`level`](levels.md): `'live'` (the default), `'crowd'`, or `'preview'` and above for close views. Give it `plan.aid` or `plan.thing`, which have the size that the plan found for its person. The geometry is CC0, and the materials are named `Thing_frame`, `Thing_grip`, `Thing_tyre` and so on.

`moveAid(model, state)` puts it where a solver says and turns its parts. It works for a model of your own too, when these parts have these names:

| Part | Its origin | It turns |
|---|---|---|
| `fixed_left`, `fixed_right` | the hub | about its X axis |
| `caster_left`, `caster_right` | the hub | about its X axis |
| `caster_left_fork`, `caster_right_fork` | on the kingpin, with the caster inside | about its Y axis |
| `rear_left`, `steered_left` and so on, each with its `_fork` | as for the casters. A single wheel is `steered` | |
| `brake_left`, `brake_right` | the hinge of the lever | about its X axis |
| `joystick`, `tiller`, `lever_left`, `lever_right` | the pivot | as the solver says, about its own axes. The Y axis of the tiller is the one it steers about, and the thumb levers are inside it |
| `caster_left_arm`, `rear_left_arm` and so on | the hinge of the arm that carries the fork | about its X axis, until the wheel stands on its ground. Without an arm the fork slides up and down |
| `armrest_left`, `armrest_right` | anywhere | not at all: they move up and down with `armrests`, and a joystick inside goes with them |

`strapIn(model, rider)` puts the harness of a `pushchair` round [a seated child](children.md#in-a-pushchair).

A model has its origin where the record has it. Parts that are missing stay still.

### Close views

From the `preview` level up, light models have their small parts too: seams and piping, a harness with its buckle, hinges, brakes, and telescopic legs with their holes and button. Tyres have ribs on their walls and cut blocks on the tread. Plastic, powder coat and cloth have their own grain, and the model shows light wear: dust low down and in the grooves, rubbed tread, and scratches on hubs and footplates. `wear` runs from 0, for a showroom, to 1, for years in the street, and `seed` picks another set of marks. The default is 0.35.

`wearAid(model, { wear, seed })` does the same for a [built model](#built-models), or changes the wear of a light one:

```js
import { createAid, wearAid } from 'parametric-human/props/aids';

const chair = createAid('wheelchair');
wearAid(chair, { wear: .6, seed: 4 });
```

`moveAid` presses the tyres of these models flat where they stand, and their walls bulge beside the contact. A pneumatic tyre gives way by about 7% of its width and the solid tyre of a caster by 2%. The floor is the one of the model, or where the `lift` of a wheel says it is, so a wheel in the air is flat too. `live` and `crowd` models keep plain colours and round tyres.

### Built models

For close-ups and offline renders, `npm run build:aids` [draws](building.md#models-of-aids) the wheelchair, the power chair and both scooters with Blender, from the same sizes as their records. The power chair comes with the joystick on the right, and on the left as `power_chair_left.glb`. Each is a GLB of 250,000 to 400,000 triangles, such as `build/aids/wheelchair.glb`:

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { evaluatePropel, planPropel } from 'parametric-human/solvers';

const { scene: chair } = await new GLTFLoader().loadAsync('/build/aids/wheelchair.glb');
const plan = planPropel({ rider: human, chair: 'wheelchair', route: [[0, 0], [0, 4]] });
wearAid(chair);

function draw(seconds) {
  moveAid(chair, evaluatePropel(human, plan, seconds).thing);
}
```

They have more parts for you to turn, each with its origin on its hinge or pivot:

| Part | It turns |
|---|---|
| `armrest_left`, `armrest_right` | about its X axis. A negative angle swings it up, by up to 90° |
| `footplate_left`, `footplate_right` | folds up by 90°, about its Z axis on the wheelchair and about its X axis on the power chair |
| `joystick` of the power chair | about its X and Z axes, up to `joystick.tilt` |
| `tiller` of a scooter | about its Y axis, up to `tiller.turn` to each side |
| `lever_left`, `lever_right` on the tiller | about their Y axes |
| `seat` of a scooter | about its Y axis |
