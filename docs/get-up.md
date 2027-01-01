# Getting up from the floor

Somebody who lies on the floor, after a [fall](recovery.md#falls) or a rest, gets up in one of two ways. Over the knees they roll onto a side, come up on the hands and knees, put one foot ahead, lean a hand on that knee and stand up. From the back most young people sit up over one hand instead, draw the feet in, swing over them into a crouch and rise. The last frame is the first one of a [walk](walking.md) from there. It works from any way of lying: on the back, the front or a side, with the limbs wherever the fall left them.

```js
import { planFootsteps } from 'parametric-human/solvers';
import { evaluateFall, planFall } from 'parametric-human/solvers/fall';
import { evaluateGetUp, planGetUp } from 'parametric-human/solvers/get-up';
import { planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { createHelperDriver } from 'parametric-human';

const { skeleton } = human, helpers = createHelperDriver(human);
const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 } });

let up;
try { planBalanceRecovery({ skeleton, route, events: [{ type: 'push', at: 2.3, force: { x: 0, z: -900 } }] }); }
catch (error) {
  if (!error.fall) throw error;
  up = planGetUp({ skeleton, from: planFall({ skeleton, fall: error.fall }) });
}

function draw(seconds) { // the walk, the fall and the way up
  evaluateGetUp(skeleton, up, seconds);
  helpers();
}
```

`up.stand`, `{ position, yaw }`, is where the person stands in the end. Walk on from there at `up.duration`:

```js
const on = planFootsteps({ skeleton, startPos: up.stand.position, startYaw: up.stand.yaw, targetPos: { x: 0, z: 6 } });
```

## From lying down

Without `from` the plan starts at 0 seconds from the pose that the figure is in. It has to lie on the floor, at the height 0. [`planLying`](lying.md) brings it there:

```js
import { evaluateGetUp, planGetUp, sampleGetUp } from 'parametric-human/solvers/get-up';
import { planLying } from 'parametric-human/solvers/lying';

planLying(human, { way: 'supine', surface: 0, softness: 0, pillow: false });
const up = planGetUp({ skeleton: human.skeleton });

function draw(seconds) {
  human.setPose({ morphs: { blink: sampleGetUp(up, seconds).blink } });
  evaluateGetUp(human.skeleton, up, seconds);
}
```

`planLying` closes the eyes, and `blink` opens them in the first 0.8 seconds. Somebody who lies awake has them open from the start: `eyesClosed: false`.

## Options

- `from`: the plan of a fall. Its seconds go on, and its slope and its `obstacles` count for the way up too.
- `way`: `'knees'` or `'crouch'`. By default the `seed` decides, see [below](#which-way). `'crouch'` needs somebody who lies on the back with room ahead of the feet, and raises an error for anybody else.
- `side`: `'left'` or `'right'`, the side to roll over. By default it is the nearer one, and from flat on the back the `seed` decides.
- `age` (35) and `strength`, from 0 to 1, set the pace and how likely the crouch is. Strength follows from the age unless you set it.
- `wait`: how long the person lies before moving, in seconds. By default 1.2 after a fall and 0.3 from lying.
- `seed`: which way up, which hand props, and which foot goes ahead when either could.

From the front it takes about 4 seconds at 35 and 5 at 75, and from the back 1 to 1.5 seconds more. Over the crouch it takes about 4 seconds at 35.

`plan.times` holds the seconds at which the person sets off (`start`), lies on the side (`over`, only when the body rolls), is on the hands and knees (`fours`), has the front foot on the floor (`step`), is upright on one knee (`kneel`), has the weight over the front foot (`push`) and stands (`stand`). Over the crouch it holds `start`, the moments of sitting (`sit`) and crouching (`crouch`), and `stand`. `sampleGetUp(plan, t)` tells the `phase` without a pose: `'lies'`, `'sits up'`, `'crouches'`, `'rolls'`, `'rises'`, `'steps'`, `'kneels'`, `'pushes'` or `'stands'`, the `alarm` of the fall, which fades in the first 0.8 seconds, and `blink`.

## Where it works

- For adults. A figure of a minor raises an error.
- On a level floor or a slope of up to 1 in 4. On a stair or over a step the plan is refused.
- Beside walls and furniture the person moves away from them on the way to the knees. Where there is no room the plan is refused.

## How it works

### Which way

The way over the side, all fours and one knee keeps arms and legs on the floor longest and asks least of the legs. [Ulbrich and others 2000](https://doi.org/10.1111/j.1532-5415.2000.tb03874.x) filmed 75 people who got up from the back. The young mostly sat up and rose out of a crouch. The older they were, the more they went over the knees and all fours. Of the people of 66 to 81 whom [Burton and others 2023](https://doi.org/10.3390/ijerph20043507) filmed, 12 of 20 began by sitting up, but most of those then turned over to the knees.

So from the back the crouch is taken by 85 of 100 people up to 40, 6 of 10 at 55 and 1 in 4 at 75. Those shares are our choice. Over the knees go everybody with a `strength` of .4 or less, which is what the age gives from about 78 on, everybody who hit the floor hard with the head, the pelvis or the chest, and everybody who lies on the front or a side or has a wall ahead of the feet.

### How long

The pace follows two studies of healthy people who got up from the floor in their own way, timed from the first movement to a quiet stand. From the back, the front and both sides together, [Schwickert and others 2016](https://doi.org/10.3390/s16081277) measured 4.2 seconds at 20 to 50 and 6.0 from 60 on (medians of 14 and 10 people). From the back, Burton and others measured 6.4 ± 2.0 seconds at 66 to 81. The crouch takes 3.8 seconds here at 35 and 5.1 at 75. Neither timed anybody who had just fallen: for somebody shaken or hurt, take a longer `wait` and less `strength`.

### The steps

1. **A draft.** The hips, the trunk and the head go through the stations above on one even way. Hands and feet go from place to place and stay there in between, and elbows and knees follow from them.
2. **The body of the fall.** The same 18 solid parts as in a [fall](recovery.md#how-it-works) follow the draft. The floor, the range of each joint and the other limbs hold them where the draft would go through, whatever pose the way begins with.
3. **The end.** In the last half second the figure goes over into the standing pose of the walk.

Planning takes 0.5 to 1.5 s on one core of a small desktop computer, so do it before the scene plays or in a worker. After that any frame can be drawn at any time.
