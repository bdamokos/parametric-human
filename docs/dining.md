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

Use a figure facing +Z with ordinary world axes. Supply the chair and tabletop. The meal prop includes the dish and its contents. The planner uses metres, seconds and xyzw quaternions. The starting `position` is the world point on the table under the centre of the drink or dish. By default it is within reach of the chosen hand. Pass `pose` for the underlying pose. A chair uses `seatY` as its support height and bends the hips and knees. Enable `fitSupports` and provide a floor height when assembling for foot contact.

## Choose a setting

| Mode | Movement |
| --- | --- |
| `standing` | Reach for a drink on a 0.90 m counter or eat from a raised surface. This is the default. |
| `seated` | Reach from a chair. The tabletop defaults to 30 cm above the seat. |
| `walking` | Carry a drink, sip and lower it while following a [footstep plan](solvers.md). Supply footstep options in `walk`. The drink begins in the hand. |

The `hand` option defaults to `right`. Use the same hand when creating the object so that a mug handle faces the intended side. The knife uses this hand during a cut. The fork uses the opposite hand.

Leave space beside a drink for the lifting hand to rest on the table. The hand rises, closes around the vessel and returns to the same spot after setting it down. When seated, the other hand draws in slightly as the drink rises. For a low pickup, a standing figure bends at the hips and knees, then straightens as the drink rises.

The dish starts in front of the centre of the chest. The actor leans over it to meet the food. The planner checks the handle angle at the dish, through the lift and at the lips. To place the dish on your own table, set `position` to its centre at tabletop height.

## Choose an action

| Object | Action |
| --- | --- |
| `glass`, `bottle`, `takeaway` | Wrap the hand around the body. Tip the rim towards the lower lip and lower the vessel again. |
| `mug` | Hook the index and middle fingers through the handle and rest the thumb on the upper rail. |
| `fork`, `spoon` | Pick up a portion from the plate or bowl, lift it to the mouth and bring the utensil back empty. |
| `snack` | Bring a small roll to the mouth. The hand keeps the remaining portion. |
| `cut` | Pin the food, cut off a piece, then lift it with the same fork. Eat the last piece without cutting again. |

A tool or snack begins in the hand. In a cut, `frame.moving` drives the knife and `frame.fixed` drives the fork. The actor keeps a [Continental grip](https://www.candacesmithetiquette.com/continental-dining.html) throughout the bite. The index finger presses along the back of the fork, the middle and ring fingers curl around the handle, and the tines curve down into the food. The fork lifts the piece from where it was pierced and approaches the mouth from the side.

A `scoop` grip supports a single utensil between the thumb and first two fingers. The flatware is described by cross sections along the handle and working end. Pass `segments` to `createObjectProp` to change the number of vertices around each section.

## Replay a meal

Set `object.motion.course.servings` before planning to change the number of portions on a fork, spoon or cutting plan. The fork starts with separate pieces (`course.sliced`). Sample `plan.bites[0]` for the first arrival at the mouth, or jump straight to the last one with `plan.bites.at(-1)`. The pose and contents depend on the sampled time, including on a backwards seek.

`frame.meal.index` counts portions from zero. `frame.meal.remaining` measures what is still in the dish, in servings. `frame.eaten` goes from 0 to 1 during each bite. The food yields under the knife and separates on the last stroke. The tines carry the piece to the lips. As the mouth takes the bite, the fork pulls away empty. The jaw moves under closed lips during chewing. The back of the tongue rises with `frame.meal.swallow`.

For drinks, the lips part before the glass arrives. The rim rests on the lower lip while `frame.approach` is 1. The glass tips further as the level falls. As the actor swallows, the glass starts to straighten just before the chin comes down. The starting fill and the amount drunk determine how long the rim stays at the lips. Set `object.motion.seconds` to choose that duration yourself. The lift and return take additional time.

A horizontal liquid surface in an open vessel responds to the tilt. Use `frame.fill` to read the fraction remaining. See [using objects](manipulation.md) for handles, motion parameters and disposal.

For the last sip, set the starting fraction on the glass and give it enough tilt for the liquid to reach the rim. The chin lifts earlier to clear the far edge. Each glass has its own fill level.

```js
const last = diningObject('glass', hand);
last.parts[0].liquid.fill = .20;
last.motion.after = .11;
last.motion.tiltDeg = 81.1;
```

The [drinking task photographs](https://world.physio/sites/default/files/82dd9fd9-f79b-450d-a787-b468569f2e1b.pdf) show the elbow position during a sip. The [Betsi Cadwaladr cutlery guide](https://bcuhb.nhs.wales/services/occupational-therapy/childrens-occupational-therapy/childrens-occupational-therapy-documents/using-a-knife-and-fork/) shows the placement of the forefingers during a cut.
