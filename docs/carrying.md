# Walk with a load

A pack, a bag or a case changes how somebody walks: the steps, the turn and tilt of the pelvis, the lean of the trunk, the shoulders and the swing of each arm. `carriedLoad` turns a load into the `carrying` option of a [walk](walking.md). `planCarrying` also closes the hands round what they hold.

```js
import { createHelperDriver } from 'parametric-human';
import { createCarriedThing } from 'parametric-human/props/carried';
import { evaluateCarrying, planCarrying } from 'parametric-human/solvers/carrying';

const { skeleton } = human;
const helpers = createHelperDriver(human);
const walk = planCarrying({ skeleton, targetPos: { x: 0, z: 6 }, loads: [
  { as: 'hand', side: 'left', share: .15, item: 'suitcase' },
  { as: 'backpack', share: .08 },
] });
const suitcase = createCarriedThing('suitcase');
scene.add(suitcase.group);
function carry(seconds) {
  const frame = evaluateCarrying(skeleton, walk, seconds);
  suitcase.update(frame.things[0]);
  helpers();
  return frame;
}
```

`planCarrying` takes the options of `planFootsteps` and `loads`, one load or a list. Sample any second in any order. `walk.duration` is the length in seconds.

## Loads

| Field | Meaning |
| --- | --- |
| `as` | `'backpack'` on both shoulders, `'shoulder'` for a bag on one shoulder, `'crossbody'` for a strap across the chest, `'hand'` for a case or bag in one hand, `'box'` for something held before the body with both hands. For a child: `'hip'` astride one hip, `'front'` and `'back'` in a carrier |
| `share` | Weight as a share of body weight, 0 to 0.5. A 10 kg case is 0.14 for somebody of 70 kg |
| `side` | `'left'` or `'right'`, the side of the body where a bag or case hangs or a child sits. The default is `'right'` |
| `behind`, `above` | Where the weight lies from the hips, in metres, if it differs from the usual place |

The rest is for `planCarrying`:

| Field | Meaning |
| --- | --- |
| `item` | What hangs from the hand: `'suitcase'`, `'tote'` or a record `{ size: [length, height, thickness], grip, radius }` in metres. `grip` is the height of the handle over the top. `createCarriedThing` draws the two with a name; for a record, give a mesh of your own the `position` and `quaternion` from `things` |
| `size` | Another size for the item or the box. A box takes `[width, height, depth]` |
| `holds` | `'left'`, `'right'` or `'both'`: hands that hold the straps of a worn bag at the chest |

Put on the bag itself with `accessories: ['backpack']`. In the walk a bag at the hip makes way for the arms. An arm that would still swing into it swings less and keeps ahead of the bag or behind it. Plan while the figure stands at rest, `human.setPose({})`, because the bag is measured from there. The [bags](accessories.md) are separate from the walk.

A case in the hand pulls the arm straight and the shoulder down. The arm moves out until the case clears the leg and what is worn on it, and the case hangs plumb and sways a little with the step. On stairs, kerbs and slopes the elbow bends before the first tread and keeps at least 3 cm under the case until the last one. It does the same for a case that is too tall for a straight arm. One case in each hand keeps the trunk upright. `evaluateCarrying` returns the [walking pose](walking.md) with

- `things`: for each hand that carries, `side`, the `position` of the middle of the handle and the `quaternion` of the thing, with its length along Z
- `box`: `position` of the centre, `quaternion` and `size`. For `createCarryBox(walk.box)` pass `{ center: box.position, orientation: box.quaternion }`

## Only the walk

```js
import { planFootsteps } from 'parametric-human/solvers';
import { carriedLoad } from 'parametric-human/solvers/carrying';

const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 }, carrying: carriedLoad({ as: 'crossbody', side: 'left', share: .08 }) });
```

The change comes in with the first step and goes out with the last, so the walk joins any way of standing. `carriedLoad(loads, { always: true })` keeps the load on from the first moment to the last, which `planCarrying` does. The export of a [walk as a clip](exports.md) takes the same `carrying`.

## Measurements

| What changes | Measured | Source |
| --- | --- | --- |
| Forward lean under a pack | 7.8° more at 15 % of body weight, 12.6° at 30 % | [Goh and others 1998](https://doi.org/10.1016/S0268-0033(97)00071-5) |
| Turn of the pelvis at 15 % | 79 % of the free walk with a backpack, 76 % with a bag on one shoulder, 78 % with a crossbody bag, 92 % with a bag in the hand | [Hyung and others 2016](https://doi.org/10.1589/jpts.28.2059) |
| Pelvis and trunk with 15 to 20 % in one hand | Over the other leg the pelvis drops 1.2° instead of 3.3° and the trunk leans 3.6° instead of 1.4° away from the weight | [Graber and others 2021](https://doi.org/10.1123/jab.2020-0273) |
| Rock of the chest with 9 to 14 kg in two hands | 3.8° instead of 5.6° | [Lim and D'Souza 2020](https://doi.org/10.3390/s20185206) |
| Stance | 1 % of the stride longer for each 20 % of body weight | [Middleton and others 2022](https://doi.org/10.3390/ijerph19073927) |
| Pace and step | 3 % slower and about 3 % shorter at 40 %, hardly changed at 20 % | [Middleton and others 2022](https://doi.org/10.3390/ijerph19073927) |
| Trunk with 10 kg in a carrier on the chest | 7 to 8° further back, with no change in the tilt of the pelvis from side to side | [Junqueira and others 2015](https://doi.org/10.1016/j.gaitpost.2015.02.014) |
| Trunk, step and stance with an infant | Trunk 4° further back in the arms and 7° in a carrier, steps 2 % shorter in the arms, stance 1 to 3 % longer | [Havens and others 2020](https://doi.org/10.1016/j.gaitpost.2020.05.013) |

With 9 kg in a sling on one hip, 22 women leaned less than 2° to the other side ([Singh 2009](https://udspace.udel.edu/items/4a3ee0ce-e392-4193-94dc-4ee2d4c7ef83), a bachelor's thesis). We know of no measurement of a child that an arm holds there. The figure leans about 3.5° at 15 % of body weight, the hip under the child is up by about 3°, and the pelvis turns less. These sizes are our choices.

[Gsell and others 2018](https://doi.org/10.1016/j.gaitpost.2018.08.028) found that a load in the hand reduces the swing of the arm. How much it does here, the height of the shoulder under a strap and the shift of the hips away from a case are our choices.
