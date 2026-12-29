# Landmark contact

`createLandmarkContact` brings a hand to one of twelve landmarks and touches, presses, brushes or holds it. You name the landmark and the action. The solver picks a hand for them, lays it on whatever is worn there and tells you how it lies: on what, how deep, how far off and which digits rest.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createLandmarkContact } from 'parametric-human/solvers/landmark-contact';

const human = assembleHuman(await loadHuman('build/female_base.glb'), { wardrobe: ['oxford_shirt', 'peacoat', 'chinos'], accessories: ['glasses'] });
const contact = createLandmarkContact(human);

const chin = contact.solve({ landmark: 'chin', action: 'hold' });
human.setPose(chin.pose);
```

It is built on [`createTouch`](touch.md), which offers more places and lets you choose every finger.

## A contact

| Field | Meaning |
| --- | --- |
| `landmark` | A name from [the list](#landmarks) |
| `action` | `'touch'` (default) with fingertips, `'press'` with more weight, `'brush'` to stroke along it, `'hold'` to rest the hand there |
| `hand` | `'right'` (default) or `'left'` |
| `offset` | `[across, up]` in metres along the surface from the landmark, towards the hand’s own side and up |
| `using`, `along`, `press`, `path`, `nod` | Replace what the landmark brings along, as for [a touch](touch.md#a-touch) |
| `offer` | `false` leaves the other hand where the pose has it. Otherwise it is held out for the `opposite_` landmarks. |
| `start`, `reach`, `hold`, `leave`, `cycles`, `period` | The [course in time](touch.md#the-course-of-a-touch), for `plan` |

## Landmarks

`LANDMARKS` and `LANDMARK_ACTIONS` list the names.

| Landmark | Where | Held by |
| --- | --- | --- |
| `nose` | Tip of the nose | Thumb and index finger at its bridge |
| `chin` | Front of the chin | The bent index finger, the hand loosely closed under it |
| `cheek` | On the hand’s own side | The palm, with the fingers beside the eye |
| `forehead` | Above the brows | The fingers, laid across from the side |
| `temple` | On the hand’s own side, between eye and ear | Two fingertips |
| `lips` | Middle of the lips | The tip of the index finger |
| `sternum` | Middle of the chest | The palm |
| `chest` | The far side of the chest, over the heart for the right hand | The palm |
| `shoulder` | Front of the other shoulder | Bent fingers |
| `opposite_palm`, `opposite_fingers`, `opposite_wrist` | The other hand | The palm, the fingers, and a grasp round the wrist, or round the sleeve of a coat |

Each follows the figure’s own joints and skin, so it lands on the same anatomy on every build. The hand then lies on the outermost layer: skin, a shirt, the lapel of a coat over a shirt. Glasses and hearing devices are obstacles, and the hand takes the nearest free spot beside them.

## What comes back

`solve(contact, { pose })` holds one contact still. `pose` is the pose underneath, by default the one on show, and the figure stays as it was.

| Field | Meaning |
| --- | --- |
| `pose` | The [pose entry](../CONTRACT.md#pose-entries) to show |
| `reached` | The arm gets there, and `sink` and `hover` are within the limits |
| `sink`, `hover` | How deep the hand lies in the surface and how far it stays off it, in metres |
| `surface` | `{ kind, material }` of what the hand lies on: `'skin'`, `'cloth'` or `'strap'` |
| `rests` | The digits on the surface, and `'palm'` |
| `clear` | Distance in metres to glasses and hearing devices within 2 cm, by material |
| `using` | The hand that was used |

If the first hand for an action does not lie as it should, for example because a thick collar is in the way, the solver tries others and keeps the best. `createLandmarkContact(human, { sink: .002, hover: .001 })` sets the limits.

In 340 contacts measured on the drawn meshes, on lean to broad adults in light clothes and in a coat over a shirt, the hand sinks at most 1.6 mm and stays at most 0.4 mm off.

## In motion

```js
const thinking = contact.plan([
  { landmark: 'temple', action: 'brush', cycles: 3 },
  { landmark: 'chin', action: 'hold', start: 3, hold: 2 },
]);

human.setPose(thinking.pose(1.2)); // any second, in any order
```

`plan` returns a [touch plan](touch.md), a pure function of time, with `contacts`, the report of each contact at rest. Several contacts of one hand follow each other without going back first.

Solving takes seconds, not milliseconds: a contact on the face 1 to 6, one with both hands 10 to 30. Do it before the moment you need it. Showing the pose costs no more than any touch.
