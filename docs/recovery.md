# Trips, slips, shoves and waits

Somebody who walks catches a toe, slides on a wet floor or is shoved, and gets the balance back. The next feet land where they can hold the body, the trunk swings against the fall, the arms fly out and come back in, and the walk goes on. Somebody who has to wait on the way, at a kerb or behind other people, puts the feet side by side, stands, and sets off again. The movement lies over a [walk](walking.md) and is a function of time, so you can seek to any frame.

```js
import { planFootsteps } from 'parametric-human/solvers';
import { evaluateBalanceRecovery, planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { createHelperDriver } from 'parametric-human';

const { skeleton } = human, helpers = createHelperDriver(human);
const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 } });
const plan = planBalanceRecovery({ skeleton, route, events: [{ type: 'trip', at: 2.2 }] });

function draw(seconds) {
  const { alarm } = evaluateBalanceRecovery(skeleton, plan, seconds);
  helpers();
  return alarm; // 0 to 1, for a startled face or a cry
}
```

Lengths are in metres, forces in newtons and times in seconds. `evaluateBalanceRecovery` takes the place of `evaluateLocomotionPose`. Until the first event the pose is that of the walk.

## Events

`events` is a list, and one can follow another. `at` is the second of the plan at which it happens.

| `type` | What happens | Options |
| --- | --- | --- |
| `'trip'` | The toe of the foot in the air catches. With both feet on the floor it waits for the next swing. | `way`: `'over'` or `'down'` in place of the choice that fits the moment. `'down'` holds the body only near the end of the swing, and is refused before that |
| `'slip'` | The next heel that lands slides ahead. | `friction` of the floor under it, 0 to 0.25, by default 0.05 |
| `'push'` | Somebody or something shoves the upper body. | `force`: `{ x, z }` to the left and ahead of the walker. `seconds`, 0.05 to 1, by default 0.25. `height` of the push, by default at the shoulder blades |
| `'wait'` | The next heel that lands is the last one for now. The other foot comes beside it, and the person stands on both soles. | `seconds` on both feet, from 0.2, by default 2. `looks: false` keeps the head still |

Other options of `planBalanceRecovery`:

- `person`: `{ mass }` in kilograms, for pushes. By default it follows from the length of the legs.
- `seed`: other arms.

The `walker` of the route counts as well: with a lower `balance` the legs answer later and the steps are shorter.

Trips, slips and pushes are for adults: a figure of a minor raises an error. Anybody can wait.

Somebody who waits comes to stand less than a stride after `at`. The plan tells when and where:

```js
const plan = planBalanceRecovery({ skeleton, route, events: [{ type: 'wait', at: 2.4, seconds: 6 }] });
const [{ stands: [from, until], place }] = plan.events; // both soles are down
```

A push that nobody could catch raises a `RangeError` that says when the person falls. So does an event too close to the end of the walk, and a catching step that would land on a stair or an edge. So does a push at somebody who stands and waits.

## The plan

- `plan.events`: each event with the moment `at` which it happened, the `side` of the foot and its `place` on the floor, `{ x, z }`, for the kerb or the puddle. A trip has its `way`, a slip how far the shoe `slid`, and a wait `stands`, the two times between which both feet stand.
- `plan.duration`: until the walk has settled. A fright takes up to about a second more or less than `route.duration`, and a wait adds its seconds.
- `plan.end`: how far from the end of the route the person comes to stand, `{ x, z }`.

`sampleBalanceRecovery(plan, t)` tells without a pose where the walk is: `clock`, the second of the route, `alarm`, `away`, how far the hips are from the route, `turn` of the trunk in radians to the left and ahead, `still`, 1 for somebody who stands and waits, `eyes`, `{ yaw, pitch }` in degrees for the `eyes` of a pose, and `planted`, `{ left, right }`. `evaluateBalanceRecovery` returns the same with the feet and the pelvis of the pose.

A face that fits, and eyes that look about during a wait, come before it, since `setPose` poses the whole figure:

```js
import { planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';
import { sampleBalanceRecovery } from 'parametric-human/solvers/recovery';

const fright = sampleFacialExpression(planFacialExpression({ emotion: 'startled_shock' }), 1.2, 400).expressions;

function show(seconds) {
  const { alarm, eyes } = sampleBalanceRecovery(plan, seconds);
  human.setPose({ eyes, morphs: Object.fromEntries(Object.entries(fright).map(([key, weight]) => [key, alarm * weight])) });
  draw(seconds);
}
```

## How it works

1. **Balance.** The body goes over the standing foot like an inverted pendulum. A disturbance moves it away from the walk. Where it would come to rest follows from its place and its speed ([Hof 2005](https://doi.org/10.1016/j.jbiomech.2004.03.025)). The ankles move the pressure under the shoe by a few centimetres. What they lack, the hips add as the trunk turns towards the fall, by up to 36° ahead, 24° to the side and 21° back.
2. **Steps.** From 0.12 s after a disturbance a foot in the air goes to a new place, chosen so that the step after it ends in balance. A person who is pushed sideways steps wide with the foot on that side, or crosses the other one in front, as people do on a treadmill ([Hof 2010](https://doi.org/10.1242/jeb.042572)). The foot that crosses passes the toes of the standing one before it moves aside, and on the way back it moves aside behind the heel. The knees turn out for each other, and both steps take a little longer. If one step is not enough, the next ones go on with it. After a trip, a slip or a push from ahead or behind the feet land 4 to 6 cm further out. Each step takes back a fifth of the way that the walk was moved, or 3 to 4 cm if that is more.
3. **Pace.** The next steps are quicker. A push from the front breaks the stride off, and the walk goes on at about two thirds of its pace for a step or two. If the person would fall, the plan tries steps that are up to 1.55 times as quick or 0.55 times as slow. Of these it takes the one that gets the balance back soon, with feet that do not race and without a step so long that the hips go down a second time: most people walk as before about a second after a trip or a slip, and two seconds after a push from the front.
4. **Trips.** In the first two thirds of the swing the foot is held for 0.09 s and then lifted over the thing. Later it comes down before it, and the other foot takes a high, quick step over it. A foot that cannot come down in time goes over the thing a little later in the swing as well. [Eng and others 1994](https://doi.org/10.1007/bf00227520) called these the elevating and the lowering strategy. The foot that is lifted over lands about 0.45 s after the toe caught. The one that comes down does so after 0.1 s, and the other one takes over 0.4 s after the toe caught.
5. **Slips.** The heel slides as soon as it takes the weight. After 0.19 s the leg pulls it back, as in the falls that [Cham and Redfern 2001](https://doi.org/10.1016/s0021-9290(01)00116-6) saw people avoid. On a friction of 0.05 the shoe slides about 15 cm, and the trunk turns back over it. The foot behind has just left the floor. It breaks its swing off and comes down flat, close behind the other one, 0.38 s after the heel landed. [Moyer and others 2009](https://doi.org/10.1016/j.gaitpost.2008.12.012) saw this in all but the mildest slips. From there the legs walk on.
6. **Arms.** They swing like damped springs, start within 0.1 s after the fright, as the shoulder muscles in [Pijnappels and others 2010](https://doi.org/10.1007/s00221-009-2088-7) did, and answer each fright in their own way:
   - After a trip both hands reach for the floor ahead.
   - In a slip both arms go up, one ahead and one out to the side and a little back ([Marigold and others 2003](https://doi.org/10.1152/jn.00683.2002)).
   - A push on the chest brings both hands up in front of it, with bent elbows.
   - A push in the back leaves the arms behind for a moment, and then they circle.
   - A push from the side presses the arm there to the ribs until it is over. The arm on the other side of a fall goes furthest out.

   The fingers spread and the wrists bend back. As soon as the feet have the body again the arms sink back into the swing of the walk, which takes about a second.
7. **Body.** A foot on the floor keeps its place. Only the shoe on a slippery floor slides. The hips come down so that both legs reach the floor, and further after a slip or a push from the front, the heel behind comes up before the ankle bends too far, and the head bows to look for the floor, least after a push in the back. On a slope and over a kerb a foot that lands elsewhere finds the height and the tilt of the floor there.
8. **Waiting.** The walk slows down a little for the last step. The other foot comes beside the one in front in half a second, and the body comes to rest over both. In a wait of more than a second the weight then goes over to one leg and every few seconds to the other: the hips move by up to 5% of the leg, their free side drops by up to 6° and that knee bends, and the shoulders tilt back a little. The eyes look to one side or the other about every 3.6 seconds, and the head goes after them. A second before the end the weight is between the feet again. The person sets off with the foot whose turn it is, and is on the route again when that foot lands.

A person of average build catches a trip and a slip at any moment of a step. A shove of a quarter of a second is caught at any moment up to 110 N from the side, 140 N from the front and 200 N from behind. At 200 N from the side the moment decides, and about half of the shoves are refused.

Planning takes 0.1 to 0.7 s and a frame 0.5 to 1.5 ms more than the walk alone, on one core of a small desktop computer. It costs nothing in a scene that doesn't import it.
