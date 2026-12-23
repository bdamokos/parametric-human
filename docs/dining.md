# A bite or a sip

A dining plan fits the hands and measures the lips of one assembled figure. It returns an absolute pose and the transforms for the items on the table. To replay a bite, sample the same second again. Keep one plan per actor.

```js
import { createHelperDriver } from 'parametric-human';
import { planDining } from 'parametric-human/solvers';
import { diningObject } from 'parametric-human/props/dining';
import { createObjectProp } from 'parametric-human/props/objects';

const hand = 'left';
const glass = diningObject('glass', hand);
const plan = planDining(human, glass, { hand, mode: 'seated', seatY: .45, tableY: .75 });
const helpers = createHelperDriver(human);
const prop = createObjectProp(plan.object);
scene.add(human.root, prop.root);

function draw(seconds) {
  const frame = plan.sample(seconds);
  prop.apply(frame);
  helpers();
  renderer.render(scene, camera);
}
```

Use a figure facing +Z with ordinary world axes. Set up the chair, tabletop and place setting in the scene. The planner uses metres, seconds and xyzw quaternions. The starting `position` is the world point on the table under the centre of the drink or the working end of the tool. By default it is within reach of the chosen hand. Pass `pose` for the underlying pose. A chair uses `seatY` as its support height and bends the hips and knees. Enable `fitSupports` and provide a floor height when assembling for foot contact.

## Choose a setting

| Mode | Movement |
| --- | --- |
| `standing` | Reach for a drink on a counter or eat from a raised surface. This is the default. |
| `seated` | Reach from a chair. The tabletop defaults to 30 cm above the seat. |
| `walking` | Carry a drink, sip and lower it while following a [footstep plan](solvers.md). Supply footstep options in `walk`. The drink begins in the hand. |

The `hand` option defaults to `right`. Use the same hand when creating the object so that a mug handle faces the intended side. The knife uses this hand during a cut. The fork uses the opposite hand.

## Choose an action

| Object | Action |
| --- | --- |
| `glass`, `bottle`, `takeaway` | Wrap the hand around the body. Tip the rim towards the lower lip and lower the vessel again. |
| `mug` | Pinch the post of the handle between the thumb and index pads. |
| `fork`, `spoon` | Lift a loaded utensil. Part the lips before entry, withdraw the tool and chew. |
| `snack` | Bring a small roll to the mouth. The hand keeps the remaining portion. |
| `cut` | Steady food with a fork while the knife makes alternating strokes. |

A tool or snack begins in the hand. `frame.eaten` runs from 0 to 1 as a bite is taken. A part marked `morsel` shrinks and disappears over this interval, including on a backwards seek. In the cutting action, `frame.moving` drives the knife and `frame.fixed` drives the fork. The caller supplies the food under the knife. The cutting motion leaves that mesh intact.

For drinks, `frame.approach` reaches 1 during contact. A horizontal liquid surface in an open vessel responds to the tilt. Use `frame.fill` to read the fraction remaining. See [using objects](manipulation.md) for handles, motion parameters and disposal.
