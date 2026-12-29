# Solvers in a row

`planChain` runs whole-body solvers one after the other on one figure: walk to a chair, sit down, take a mug, get up and walk on with it. You name the solvers in order. The planner works out where each one has to begin, joins them without moving a planted foot, and keeps in the hand what a solver has picked up. Seconds, world metres and radians. A positive yaw turns right.

```js
import { planChain } from 'parametric-human/solvers/chain';
import { diningObject } from 'parametric-human/props/dining';
import { createObjectProp } from 'parametric-human/props/objects';

const chain = planChain(human, [
  { walk: {} },                                             // to where the chair wants the feet
  { sit: { position: { x: .3, z: 2.2 }, yaw: Math.PI, seatHeight: .45 } },
  { take: { object: diningObject('mug'), position: [.74, .66, 2.36], id: 'mug' } },
  { rise: {} },
  { walk: { to: { x: -1.2, z: .4 } } },
], { base: { surfaceY: 0 } });
const mug = createObjectProp(chain.links[2].object);
scene.add(human.root, mug.root);

function draw(seconds) {
  const frame = chain.pose(seconds);                        // any time from 0 to chain.duration, in any order
  mug.apply({ moving: frame.objects.mug, fixed: frame.objects.mug });
}
```

`pose` drives the helper bones itself. `chain.links` lists what was planned, each with its `name`, `start`, `duration` and the solver's own `plan`: draw the chair at `links[1].plan.seat`. A link with `inserted: true` is one the planner added.

## The solvers

| Stage | Options | Notes |
| --- | --- | --- |
| `walk` | `to: { x, z }`, `yaw`, and the options of [`planFootsteps`](solvers.md#walking) | Without `to` the walk ends on the feet that the next solver begins with. The arm of a hand that carries does not swing. |
| `sit` | the options of [`planSitToStand`](solvers.md#chair-transfers): `position`, `yaw`, `seatHeight`, `seed`, `walker`, armrests | `position` is the floor point between the ankles of somebody who stands in front of the seat. |
| `rise` | as `sit`, all optional | Gets up from the chair the figure sits on. |
| `take` | `object`, `position`, `hand`, `id`, `carry` | Picks up an [object description](manipulation.md) with `planManipulation`, standing or seated, and brings it before the body. `carry` is where the object's origin ends, as metres to the hand's side, up and ahead of the chest. |
| `stay` | `for` | Stays as the last solver left the body, standing or seated, for that many seconds. |
| `link` | `from => ({ duration, pose, support })` | Any other solver. `pose(seconds)` poses the whole figure. `support` is `'feet'` or the seat it ends on. Add `keepFeet: true` if it does not place the legs itself. |

The planner reads the two ends of every solver from the bones as it poses them: where the soles are, where the hips are and how long both stay put. From that it joins them.

- **Same feet:** the two solvers cross-fade with a quintic weight, which has no speed and no acceleration at either end, while both legs are solved on their soles again. The join begins as soon as the feet are down and the hips have arrived, so a sitter does not wait for the walk to settle. `chain.seams` lists each join with its `start` and `end`.
- **Other feet:** the planner adds a walk, a step or a turn on the spot to where the next solver begins.
- **Sitting, and the next solver needs the feet:** it adds the `rise`.
- **A hand that holds:** from the end of a `take` the fingers keep their bend, the object keeps its place in the hand and its upright, and the wrist stays where it was from the shoulder, so the arm keeps its bend while the trunk leans. Read the object's world `position` and `rotation` from `frame.objects[id]` at any time, before and after it is taken.

The planner knows the seat and nothing else in the room. Put a table where the arms do not pass while the body sits down and gets up, as the place of the mug in the example allows.

A chain that cannot be joined throws a `ChainError` that names the solver and the reason, such as a `rise` for somebody who does not sit, an object out of reach from the seat, or a chair that takes both hands to get out of while one holds a mug.

## Tasks on top

`tasks` are [composer tasks](motion-composer.md) for torso, head, gaze and hands. Their seconds count from the beginning of the chain, or of the solver named with `during`: its place in the list or its `id`.

```js
const stages = [{ walk: { to: { x: 0, z: 4 } } }];
const chain = planChain(human, stages, { tasks: [
  { id: 'nod', during: 0, start: .4, duration: .9, channel: 'head', mode: 'add', goal: { pitch: .15 } },
  { id: 'wave', hand: 'either', start: 2, end: 4, wait: 1.5,
    goal: (frame, hand) => ({ position: frame.point([hand === 'left' ? .3 : -.3, .45, .25]) }) },
] });
chain.report;   // [{ id: 'nod', outcome: 'as asked', … }, { id: 'wave', outcome: 'as asked', hand: 'right', … }]
```

A task with `hand` gets that hand to itself for its whole window, or it is left out. Two wishes for one hand are never mixed. The planner decides once, in this order:

1. **Priority.** The higher `priority` keeps the hand, then the earlier start. A hand that a solver works with or that carries something is taken.
2. **A later start**, when the hand is free within the task's `wait` seconds.
3. **The other hand**, if the task allows it: `hand: ['right', 'left']` tries them in that order, each first as asked and then later. `hand: 'either'` has no preference and uses the hand that is free first.
4. **A step**, for a hand that has to get to a fixed place. Give the place as `reach: [x, y, z]`. The figure does not lean after it: a hand reaches as far as the arm goes from the shoulder. If that falls short during a `stay` on the feet, the planner adds a step to where the reach is easy, and the report says `a step`. Somebody who sits or walks does not step.
5. **Refusal.** `chain.report` holds the `reason`, for instance `the right hand has "phone" until 6.2 s, the left hand has "umbrella" to the end; it may wait 1.5 s`. For a place out of reach it reads `the right hand is 31 cm short of it from the seat`. With `must: true` the plan throws a `ChainError` with that reason.

The goal of a hand task is called with the frame and the hand it was given. A hand task without an `end` or a `duration` has its hand to the end of the chain. Tasks for torso, head and gaze follow the composer's rules: the higher priority replaces, `mode: 'add'` adds.

A hand task can bring its own solver in place of a goal, such as the [umbrella hold](weather.md#in-the-hand), which poses the arm and places the umbrella itself. `solve(frame, { side, weight })` runs after torso, head and gaze are set and before the goals of the other hand, and what it returns is in `frame.solved[side]`:

```js
import { createUmbrella } from 'parametric-human/props/umbrella';
import { createUmbrellaHold } from 'parametric-human/solvers/rain';

const umbrella = createUmbrella(), hold = createUmbrellaHold(human, umbrella, { hand: 'left' });
const phone = (frame, hand) => ({ position: frame.point([hand === 'left' ? .2 : -.2, .3, .35]) });
const strap = (frame, hand) => ({ position: frame.point([hand === 'left' ? -.03 : .03, .32, .2]) });
const busy = planChain(human, stages, { tasks: [
  { id: 'umbrella', hand: 'left', start: -1, solve: () => hold.update() },   // up from before the first moment
  { id: 'phone', hand: 'right', start: 1, end: 3, goal: phone },
  { id: 'strap', hand: ['right', 'left'], start: 2, duration: 1, wait: 4, goal: strap },
] });
busy.report[2];   // { id: 'strap', outcome: 'later', hand: 'right', start: 3, end: 4, delay: 1 }
```

The goals here only show who gets which hand. A hand that goes to the body, such as the one on the strap, also needs an `elbowPole` out at its own side, or the forearm takes the short way through the trunk.
