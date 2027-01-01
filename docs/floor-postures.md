# Sitting, kneeling and squatting on the floor

An adult figure sits cross-legged, sits with both legs to one side, kneels on one knee or squats, and gets up from there or comes down to it.

```js
import { createFloorPosture, floorToStand, standToFloor } from 'parametric-human/solvers/floor-postures';

const seat = createFloorPosture(human, { posture: 'cross_legged' });
seat.pose();
seat.dispose();

const rise = floorToStand(human, { from: 'cross_legged', support: 'knee' });
const frame = seconds => rise.sample(seconds % rise.duration);
```

`human` is an assembled adult. Lengths are in metres, times in seconds and angles that you read are in radians. `position` is a point `{ x, y, z }` on the floor, where `y` is the height of the floor, and positive `yaw` turns right.

## Postures

| `posture` | What the body does |
| --- | --- |
| `cross_legged` | Sits with crossed shins, the hands above the knees. `variant: 'relaxed'` rounds the back and props one arm on the floor |
| `side_sit` | Sits with both knees bent to one side, on one hand |
| `one_knee` | Has one knee and the toes behind it on the floor and the other foot flat. `task` is `'rest'`, `'shoelace'`, with both hands on the bow of the front shoe, `'pick_up'`, a still reach towards the floor beside the front foot, or `'speak'`, which brings the head level with somebody on a chair |
| `deep_squat` | Squats with the arms between the knees, or in a skirt with the knees together and the arms round them. `heels` is `'flat'` or `'raised'` |

- `side` is the side that leans on a hand and keeps its foot in front, `'right'` unless you say otherwise.
- `flexibility`, from 0 to 1, lowers the knees of a cross-legged seat and deepens a squat. Below 0.45 the heels come up.
- `pose()` puts the figure in the posture and returns what `sample` returns.
- With a [`pregnancy`](../CONTRACT.md#assembling-a-human) the thighs go beside the belly. On one knee the front foot stands further out and turned out, in a squat both feet do, and the trunk leans less. For the `'shoelace'` that foot stays ahead until about week 21, and from about week 24 the hands no longer reach the bow. Somebody who gets up from one knee ends with that foot still turned out. In a skirt the knees stay together as without a pregnancy.

The toes under a raised heel lie flat on the floor, bent back by up to 58°. On bare feet and in tights, [foot biomechanics](foot-biomechanics.md) rounds the joint that they bend at, and in [shoes](wardrobe.md#fit-and-movement) the sole and the vamp bend with them. Shoes in `plain` cloth bend by up to 33° and stand on their tips.

## Up from the floor and down to it

`floorToStand(human, { from })` plants the front foot from the seat, pushes off the hand beside the seat and rolls over the other knee, leans over the foot, pushes off the toes behind and brings that foot alongside. From a squat both feet stay where they are. `standToFloor(human, { to })` goes the same way down.

- `support: 'none'` leaves both hands free, `'knee'` has one hand push on the front knee, and `'floor'` puts the other hand on the floor as well. `'auto'` chooses by strength and age.
- `age` (35), `strength` and `flexibility` set the pace. Strength and flexibility run from 0 to 1 and follow from the age unless you set them. At 35 it takes 5.7 seconds from cross-legged to standing, and 8.8 at 65. `duration` sets the time yourself.
- `floorToStand` starts from a posture at `position`. `standToFloor` starts with the figure standing at `position`, facing `yaw`. Both return where the two ends are, as `stand` and `floor`, each with a `position` and a `yaw`. The figure turns by about 28° on the way over its knee. Pass `floor` of the way down on to `floorToStand` to get up from the same place.

`sample(seconds)` poses the figure at any time from 0 to `duration`, in any order, and returns:

- `hips`: the point between the hip joints. `seated` is true while the seat bears weight.
- `feet.left` and `feet.right`: `hipFlexion`, `kneeFlexion`, `ankleDorsiflexion`, `anklePlantarflexion` (the same bend the other way), `ankleEversion` (how far the shin leans to the outside over its foot), `planted` while the sole or the ball of the foot stays on the floor, and `kneeDown` while the knee does.
- `hands.left` and `hands.right`: the `position` of the wrist, and `contact`, which is `'floor'`, `'thigh'` or null.

A knee, foot or hand that bears weight stays where it is until it is lifted. Call `dispose()` on a posture or a movement when you are done with it. The figure stays yours.

## Clothes

Skin, soles, trousers and coats are measured in every stance, so a thick coat sits higher than thin trousers. Skirts, dresses and the tails of long coats move over the legs from standing on, each layer on the one it is worn over. They fold in the lap, spread on the floor, part at their vents and ride up as far as their cut makes them. Short jackets and shirts go round the thighs. Hems that would hang below the floor lie on it, and hands rest on the cloth and press it down. All this takes the movement from its start, so a plan needs a few seconds before the first `sample`, and more with a skirt under a coat.

`prepareFloorPosture`, `prepareFloorToStand` and `prepareStandToFloor` take the same options and resolve to the same plan, with the cloth in a worker, so that a page keeps drawing. They also take `signal`, `budget` and `wait` as [`prepareClothes`](wardrobe.md) does. The figure goes through its poses meanwhile, so leave it alone and out of sight until the plan is there.

## How far joints go

`FLOOR_LIMITS` holds the largest angles in degrees: 125 for the hip, 150 for the knee, and at the ankle 42 upwards, 50 downwards and 20 for a shin that leans to the outside over its foot.

- [Hyodo et al. (2017)](https://pmc.ncbi.nlm.nih.gov/articles/PMC5537477/) measured 149 ± 6° at the knee, 101 ± 13° at the hip and 28 ± 10° at the ankle while crouching.
- [Hara et al. (2014)](https://pmc.ncbi.nlm.nih.gov/articles/PMC4258366/) measured 102 ± 12° of hip flexion in a squat.
- [Zhou et al. (2012)](https://pmc.ncbi.nlm.nih.gov/articles/PMC3468826/) measured 40° at the ankle and 143° at the knee when young adults knelt, and 42° and 146° for elderly ones, who needed their hands.
- The [CDC](https://archive.cdc.gov/www_cdc_gov/ncbddd/jointrom/index.html) measured how far feet point down: 55° for men and 62° for women aged 20 to 44, and 49° and 57° from 45 to 69.
- [Burton et al. (2023)](https://pmc.ncbi.nlm.nih.gov/articles/PMC9958992/) timed people over 65 who got up from the floor in their own way: 6.4 ± 2.0 seconds.
