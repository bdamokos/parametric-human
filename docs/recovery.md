# Trips, slips and shoves

Somebody who walks catches a toe, slides on a wet floor or is shoved, and gets the balance back. The next feet land where they can hold the body, the trunk swings against the fall, the arms fly out, and the walk goes on. The movement lies over a [walk](walking.md) and is a function of time, so you can seek to any frame.

```js
import { planFootsteps } from 'parametric-human/solvers';
import { evaluateRecovery, planRecovery } from 'parametric-human/solvers/recovery';
import { createHelperDriver } from 'parametric-human';

const { skeleton } = human, helpers = createHelperDriver(human);
const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 } });
const plan = planRecovery({ skeleton, route, events: [{ type: 'trip', at: 2.2 }] });

function draw(seconds) {
  const { alarm } = evaluateRecovery(skeleton, plan, seconds);
  helpers();
  return alarm; // 0 to 1, for a startled face or a cry
}
```

Lengths are in metres, forces in newtons and times in seconds. `evaluateRecovery` takes the place of `evaluateLocomotionPose`. Until the first event the pose is that of the walk.

## Events

`events` is a list, and one can follow another. `at` is the second of the plan at which it happens.

| `type` | What happens | Options |
| --- | --- | --- |
| `'trip'` | The toe of the foot in the air catches. With both feet on the floor it waits for the next swing. | `way`: `'over'` or `'down'` in place of the choice that fits the moment |
| `'slip'` | The next heel that lands slides ahead. | `friction` of the floor under it, 0 to 0.25, by default 0.05 |
| `'push'` | Somebody or something shoves the upper body. | `force`: `{ x, z }` to the left and ahead of the walker. `seconds`, 0.05 to 1, by default 0.25. `height` of the push, by default at the shoulder blades |

Other options of `planRecovery`:

- `person`: `{ mass }` in kilograms, for pushes. By default it follows from the length of the legs.
- `seed`: other arms.

The `walker` of the route counts as well: with a lower `balance` the legs answer later and the steps are shorter.

A push that nobody could catch raises a `RangeError` that says when the person falls. So does an event too close to the end of the walk, and a catching step that would land on a stair or an edge.

## The plan

- `plan.events`: each event with the moment `at` which it happened, the `side` of the foot and its `place` on the floor, `{ x, z }`, for the kerb or the puddle. A trip has its `way`, and a slip how far the shoe `slid`.
- `plan.duration`: until the walk has settled, up to about a second more or less than `route.duration`.
- `plan.end`: how far from the end of the route the person comes to stand, `{ x, z }`.

`sampleRecovery(plan, t)` tells without a pose where the walk is: `clock`, the second of the route, `alarm`, `away`, how far the hips are from the route, `turn` of the trunk in radians to the left and ahead, and `planted`, `{ left, right }`. `evaluateRecovery` returns the same with the feet and the pelvis of the pose.

A face that fits comes before it, since `setPose` poses the whole figure:

```js
import { planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';
import { sampleRecovery } from 'parametric-human/solvers/recovery';

const fright = sampleFacialExpression(planFacialExpression({ emotion: 'startled_shock' }), 1.2, 400).expressions;

function show(seconds) {
  const { alarm } = sampleRecovery(plan, seconds);
  human.setPose({ morphs: Object.fromEntries(Object.entries(fright).map(([key, weight]) => [key, alarm * weight])) });
  draw(seconds);
}
```

## How it works

1. **Balance.** The body goes over the standing foot like an inverted pendulum. A disturbance moves it away from the walk. Where it would come to rest follows from its place and its speed ([Hof 2005](https://doi.org/10.1016/j.jbiomech.2004.03.025)). The ankles move the pressure under the shoe by a few centimetres. What they lack, the hips add as the trunk turns towards the fall, by up to 36° ahead, 24° to the side and 21° back.
2. **Steps.** From 0.12 s after a disturbance a foot in the air goes to a new place, chosen so that the step after it ends in balance. A person who is pushed sideways steps wide with the foot on that side, or crosses the other one in front, as people do on a treadmill ([Hof 2010](https://doi.org/10.1242/jeb.042572)). If one step is not enough, the next ones go on with it. After a slip, a trip or a push from ahead or behind the feet land up to 4 cm further out. Each step takes back a fifth of the way that the walk was moved, or 3 to 4 cm if that is more.
3. **Pace.** The next steps are quicker, or slower after a push from the front. If the person would fall, the plan tries steps that are up to 1.55 times as quick or 0.55 times as slow.
4. **Trips.** In the first two thirds of the swing the foot is held for 0.09 s and then lifted over the thing. Later it comes down before it, and the other foot takes a high, quick step over it. [Eng and others 1994](https://doi.org/10.1007/bf00227520) called these the elevating and the lowering strategy.
5. **Slips.** The heel slides as soon as it takes the weight. After 0.19 s the leg pulls it back, as in the falls that [Cham and Redfern 2001](https://doi.org/10.1016/s0021-9290(01)00116-6) saw people avoid. On a friction of 0.05 the shoe slides about 15 cm, and the trunk turns back over it.
6. **Arms.** They swing like damped springs and answer within 0.05 s of each other. In a slip both go up, one ahead and one out to the side and a little back ([Marigold and others 2003](https://doi.org/10.1152/jn.00683.2002)). In a trip one goes ahead and one back, and when the body falls to a side, the arm on the other side goes furthest out ([Pijnappels and others 2009](https://doi.org/10.1007/s00221-009-2088-7)). A push from the side keeps the arm there down until it is over. The arms circle for as long as the balance is lost, and the fingers spread.
7. **Body.** A foot on the floor keeps its place. Only the shoe on a slippery floor slides. The hips come down so that both legs reach the floor, the heel behind comes up before the ankle bends too far, and the head bows to look for the floor.

A person of average build catches a trip and a slip at any moment of a step. A shove of a quarter of a second is caught at any moment up to 110 N from the side, 140 N from the front and 200 N from behind. At 200 N from the side the moment decides, and about half of the shoves are refused.

Planning takes 0.1 to 0.8 s and a frame 0.5 to 1.5 ms more than the walk alone, on one core of a small desktop computer. It costs nothing in a scene that doesn't import it.
