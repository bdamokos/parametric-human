# Trips, slips, shoves and waits

Somebody who walks, runs or stands catches a toe, slides on a wet floor or is shoved from any side, and gets the balance back. The next feet land where they can hold the body, a hand goes to the wall or the rail beside it, the trunk swings against the fall, the arms fly out and come back in, and the walk goes on. A shove that nobody could catch ends in a [fall](#falls). Somebody who has to wait on the way, at a kerb or behind other people, puts the feet side by side, stands, and sets off again. The movement lies over a [walk](walking.md), on the level, a slope or stairs, or over a [run](walking.md#running-on-the-level), and is a function of time, so you can seek to any frame.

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
- `obstacles`: walls, rails and furniture close by, from `readObstacles()`, for feet that keep clear of them and hands that go there. See [below](#walls-rails-and-tables).
- `seed`: other arms.

The route counts as well. With a lower `balance` of its `walker` the legs answer later and the steps are shorter. What it is `carrying` makes the body heavier and higher and slower to turn. An arm that its `armSwing` leaves out holds something, and doesn't let go of it to reach or to flail.

The `route` can also be a plan of [`planCarrying`](carrying.md). A hand with a case keeps hold of it and stays down, and `evaluateBalanceRecovery` returns the `things`, the `box` and the `straps` as `evaluateCarrying` does, so the case goes along.

Trips, slips and pushes are for adults: a figure of a minor raises an error. Anybody can wait.

Somebody who waits comes to stand less than a stride after `at`. The plan tells when and where:

```js
const plan = planBalanceRecovery({ skeleton, route, events: [{ type: 'wait', at: 2.4, seconds: 6 }] });
const [{ stands: [from, until], place }] = plan.events; // both soles are down
```

In a run the same events work but for the wait: nobody stops to wait out of a run. The foot of a runner that catches goes over the thing, and one that slips stops sliding as it leaves the floor.

## Walls, rails and tables

```js
import { readObstacles } from 'parametric-human/solvers/obstacles';

const events = [{ type: 'push', at: 2.4, force: { x: -200, z: 0 } }];
const plan = planBalanceRecovery({ skeleton, route, events, obstacles: readObstacles([
  { from: { x: -.7, z: 0 }, to: { x: -.7, z: 6 } },              // a wall
  { from: { x: .8, z: 0 }, to: { x: .8, z: 6 }, rail: true },    // a rail, .92 m high by default
  { x: 1.4, z: 3, size: [.8, 1.2], yaw: .3, height: .9 },        // a table, with its yaw in radians
  { x: -.4, z: 5, radius: .15 },                                 // a post
]) });
```

Without a `height` a thing is taller than the person. All places are in the world of the route. Lay the route clear of them: a plan whose route leads into one is refused.

Somebody who falls towards a wall or a table puts a hand on it, or both when it is ahead. A rail between 0.65 and 1.25 m high is also held in a fall away from it. The hand stays where it is while the body goes on, pushes with up to 300 N, pulls only on a rail, and lets go once it has nothing left to do or the body is past it. `plan.hands` lists each hold: `{ side, from, touch, leave, at, out, way }`, the seconds at which the hand sets off, arrives and lets go, the place, the direction away from the thing, and `'pushes'`, `'rests'` or `'holds'`.

## Falls

What nobody could catch raises a `RangeError` with `fall`: `{ at, event, place, velocity }`, the second at which the balance is lost, the index of the event, and where the body is then and how fast it goes, both `{ x, z }`. A heel that slips over the edge of a stair is such a fall. An error without `fall` means that the plan can't be made as asked: an event too close to the end of the walk, for example.

`planFall` goes on from there and shows it. The steps that don't save the walker come first. Then the knees give, the hands go to the floor, the body comes down and lies still:

```js
import { planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { evaluateFall, planFall } from 'parametric-human/solvers/fall';

let down;
try { planBalanceRecovery({ skeleton, route, events: [{ type: 'push', at: 2.3, force: { x: 0, z: -900 } }] }); }
catch (error) {
  if (!error.fall) throw error;
  down = planFall({ skeleton, fall: error.fall });
}

function drawFall(seconds) { // the walk, the shove and the fall
  evaluateFall(skeleton, down, seconds);
  helpers();
}
```

- `seed` gives other small differences between two people who fall alike.
- `plan.from`, `plan.rest` and `plan.duration`: the seconds at which the body starts to go down, at which it has landed, and at which nothing moves any more.
- `plan.touches`: what comes to the floor or against a wall, in order, for sounds and dust: `{ part, side, at, speed }`, with the `part` as `'hand'`, `'fore'`, `'shin'`, `'thigh'`, `'pelvis'`, `'chest'` or `'head'`, for example, and its speed in m/s.

In 24 falls after shoves to all sides, the hip or thigh of the figure comes down 0.37 to 0.68 s after `plan.from`, at 1.8 to 3.4 m/s. In 25 filmed falls of people in care, 80 years old on average, the pelvis came down 0.58 ± 0.26 s after the descent began, at 2.1 ± 0.6 m/s ([Choi and others 2015](https://doi.org/10.1016/j.jbiomech.2015.02.025)).

`sampleFall(plan, t)` tells without a pose whether the person `falls` or `lies`, and the `alarm` for the face, from the steps before the fall on. The floor is that of the route, slopes and stairs too, and the body stops at the `obstacles` of the recovery and comes to lie against them. What the hands carried is yours to drop. From the end of a fall [`planGetUp`](get-up.md) brings the person back to a stand.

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

1. **Balance.** The body goes over the standing foot like an inverted pendulum. Where it would come to rest, its capture point, follows from its place and its speed ([Hof 2005](https://doi.org/10.1016/j.jbiomech.2004.03.025), [Hof 2008](https://doi.org/10.1016/j.humov.2007.08.003)). The capture point runs away from the pressure under the feet, faster the further it has got. The ankles move that pressure by a few centimetres. What they lack a hand on something gives, and the hips add the rest as the trunk turns towards the fall, by up to 36° ahead, 24° to the side and 21° back.
2. **One search for every fright.** Somebody is in balance as soon as a foot can land on the capture point. When one step can't, it slows the fall for the next one ([Koolen and others 2012](https://doi.org/10.1177/0278364912452673)). From 0.12 s after a fright, and again as each foot lands, the plan looks through up to six steps ahead: how soon each foot lands, how far beyond the capture point, and whether it comes down beside the other foot or crosses in front of it or behind it. Of the ways that end in balance it takes the one that costs least in steps, haste, long strides and legs that cross. Wide steps, crossed ones, quick small ones and the choice between them all come out of this search, and so does a fall, when no way ends in balance.
3. **What legs can do.** One foot gets up to 1.2 times the length of a leg ahead of the other, 1.04 times to the side and 0.85 times back, swings at up to 3.4 m/s against the body, and lands no further from the hips than 0.7 of the leg ahead, 0.66 to the side and 0.52 behind. These come from young adults who were let go out of a lean ([Telonio and others 2005](https://isbweb.org/images/conf/2005/abstracts/0430.pdf)). They saved themselves with one step from 31° ahead, 23° to the side and 16° back. In this model one step saves from about 25°, 16° and 16°, and several steps from 34°, 23° and 24°.
4. **Feet and legs.** A foot that has to cross passes the toes of the standing one before it moves aside, and on the way back it moves aside behind the heel. The knees turn out for each other. After a fright that is not from the side the feet land 4 cm further out. Once the balance is back, each step gives back up to 11 cm of the way that the walk was moved.
5. **Trips.** The foot is held for up to 0.09 s and then goes over the thing, or comes down before it, and the other foot takes a high, quick step over it. [Eng and others 1994](https://doi.org/10.1007/bf00227520) called these the elevating and the lowering strategy: people lift early in the swing and lower late in it. The same search weighs both for the moment at hand.
6. **Slips.** The heel slides as soon as it takes the weight. After 0.19 s the leg pulls it back, as in the falls that [Cham and Redfern 2001](https://doi.org/10.1016/s0021-9290(01)00116-6) saw people avoid. On a friction of 0.05 the shoe slides about 15 cm, and the trunk turns back over it. The foot behind breaks its swing off and comes down flat, close behind the other one, as [Moyer and others 2009](https://doi.org/10.1016/j.gaitpost.2008.12.012) saw in all but the mildest slips.
7. **Standing.** Somebody who waits and is shoved first shifts the weight and bends at the hips, and steps only if that is not enough, with whichever foot holds the body better. Then the feet close again.
8. **Hands.** People near a rail reach for it at once, even in their first surprise ([Cejka and others 2005](https://isbweb.org/images/conf/2005/abstracts/0688.pdf)). A hand is there after 0.08 s and the time for its way at 2.8 m/s, and it is one more place to press on in the same search.
9. **Uneven floors.** On stairs and beside a kerb each foot lands on a tread and not on its edge, and a higher one takes longer to reach. On a slope a foot that lands elsewhere finds the height and the tilt of the floor there.
10. **Running.** In flight nothing holds the body, and in stance the foot carries the weight of the whole beat, as in [spring-like running](https://doi.org/10.1016/0021-9290(89)90224-8). A foot that is in the air before the other one lands can't take over earlier, and there is little time to cross.
11. **Arms.** They swing like damped springs, start within 0.1 s after the fright, as the shoulder muscles in [Pijnappels and others 2010](https://doi.org/10.1007/s00221-009-2088-7) did, and answer each fright in their own way:
   - After a trip both hands reach for the floor ahead.
   - In a slip both arms go up, one ahead and one out to the side and a little back ([Marigold and others 2003](https://doi.org/10.1152/jn.00683.2002)).
   - A push on the chest brings both hands up in front of it, with bent elbows.
   - A push in the back leaves the arms behind for a moment, and then they circle.
   - A push from the side presses the arm there to the ribs until it is over. The arm on the other side of a fall goes furthest out.

   The fingers spread and the wrists bend back. As soon as the feet have the body again the arms sink back into the swing of the walk, which takes about a second.
12. **Body.** A foot on the floor keeps its place. Only the shoe on a slippery floor slides. The hips come down so that both legs reach the floor, and further after a slip or a push from the front, the heel behind comes up before the ankle bends too far, and the head bows to look for the floor, least after a push in the back.
13. **Waiting.** The walk slows down a little for the last step. The other foot comes beside the one in front in half a second, and the body comes to rest over both. In a wait of more than a second the weight then goes over to one leg and every few seconds to the other: the hips move by up to 5% of the leg, their free side drops by up to 6° and that knee bends, and the shoulders tilt back a little. The eyes look to one side or the other about every 3.6 seconds, and the head goes after them. A second before the end the weight is between the feet again. The person sets off with the foot whose turn it is, and is on the route again when that foot lands.
14. **Falls.** Beyond a lean of 0.36 of the height, or when a foot would have to go at more than 10 m/s, nothing holds the body any more. From there it is 18 solid parts with their share of the mass, joints that bend no further than those of people, and muscles of limited strength, reckoned 1440 times a second with [extended position based dynamics](https://doi.org/10.1111/cgf.14105). The muscles do what people do: they bend hips and knees on the way down, which takes speed out of the fall ([Robinovitch and others 2004](https://doi.org/10.1016/j.jbiomech.2003.12.015)), and bring both hands to the floor at about the moment at which the hips land ([Hsiao and Robinovitch 1998](https://doi.org/10.1016/s0021-9290(97)00114-0)). The elbows give as the hands take the weight. Ahead the face turns away from the shoulder that comes down lower, and the neck holds it up. Backwards the body sits down and draws the chin to the chest. To a side the arm there holds against the floor as it gives way, trunk and head bend away from it, and the back turns a little towards it. People turn the trunk too when they are thrown to a side (the same study). Limbs that carry nothing go slack and sink to the floor or onto the body.

A person of average build who walks catches a trip and a slip at any moment of a step, and a shove of a quarter of a second at any moment up to 200 N, from any side. Beyond that the moment decides. Of 64 shoves from eight sides, 59 are caught at 300 N and 53 at 400 N. Those from the side are the hardest.

In 25 filmed falls of older people the hips came down 0.58 ± 0.26 s after the drop began, at 2.1 ± 0.6 m/s, and the head, where it struck, at 2.9 ± 0.9 m/s ([Choi and others 2015](https://doi.org/10.1016/j.jbiomech.2015.02.025)). The hips of the figure land after 0.33 to 0.85 s at 1.2 to 3.0 m/s. In 36 falls to a side its head strikes faster than 2 m/s in 6 and never faster than 3.5, and 14 end on the back. In 227 filmed falls in care homes the head struck in 37 %, and 36 % of those to a side ended on the back ([Schonnop and others 2013](https://doi.org/10.1503/cmaj.130498)).

Planning takes 0.3 to 2 s, longest for a hard shove or several frights, so plan before the scene plays or in a worker. A frame takes 0.5 to 1.5 ms more than the walk alone, on one core of a small desktop computer. A fall takes another second or so to plan. It all costs nothing in a scene that doesn't import it, and walls, rails and falls have imports of their own.
