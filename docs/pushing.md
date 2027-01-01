# Pushing a wheelchair, a pram or a rollator

One solver moves a person and a thing on wheels together, through the force in the hands. The person leans in, the wheels start to roll, the steps shorten on a ramp, and the load pulls at the arms when it stops. A passenger is a second figure who lags behind the start and the stop, looks where the ride goes and takes hold before a kerb. Everything is a function of time, so you can seek to any frame.

```js
import { evaluatePush, planPush } from 'parametric-human/solvers';
import { createAid, moveAid } from 'parametric-human/props/aids';

const plan = planPush({ skeleton: human.skeleton, thing: 'pram', route: [[0, 0], [0, 4], [3, 4]] });
const pram = createAid(plan.thing);
scene.add(human.root, pram);

function draw(seconds) {
  human.setPose({});
  const { thing } = evaluatePush(human.skeleton, plan, seconds);
  moveAid(pram, thing);
}
```

Lengths are in metres, masses in kilograms, forces in newtons and times in seconds. `route` lists the points that the middle of the fixed axle passes, as `[x, z]`. The figure’s root stays at the origin, and the solver moves the hips. Play `plan.duration` seconds.

## Plan a push

`planPush` options:

- `thing`: `'wheelchair'`, `'pram'`, `'pushchair'`, `'rollator'` or [your own record](aids.md#describe-your-own).
- `load`: mass of the passenger or the shopping. A pram carries 8 kg unless you say otherwise.
- `route` and `turnRadius` (0.9 m). A corner is a bend as sharp as that in the middle. The plan throws when two points are too close for it.
- `ground`: the same height function as for [walking](solvers.md), such as `groundSlope({ pitch: 4 })`. The thing lies on it with all its wheels.
- `speed`: the pace on level ground with nothing to push. The load and the slope slow it from there.
- `pusher`: `{ mass, strength }`. The mass follows from the height by default. `strength: 0.7` is a person who can push 70% as hard as an average adult.
- `hands`: `'both'`, `'left'` or `'right'`.
- `walker`, `seed` and `variability`, as in `planFootsteps`. Behind a rollator, `walker: { age: 80, strength: 0.8, balance: 0.6 }` is somebody who needs it: slower, with a stiffer knee and lower steps.
- `handleHeight`: sets an adjustable handle. By default a rollator’s grips stand just below the wrist of a hanging arm, which bends the elbow 20 to 30° in use, and a pram’s bar near the elbow, within the range of the model. People stand upright behind a rollator that fits and stoop further with every centimetre that its grips are too low. `planPush` says by how much a handle is out of reach. Pass `plan.thing` to `createAid` so that the model matches.

`evaluatePush(skeleton, plan, seconds, { look })` poses the figure and returns the pose with:

- `thing`: `position`, `quaternion`, `pitch`, `speed`, `distance`, and `wheels` with the `spin` of every wheel and the `steer` of the casters.
- `force`: `push` along the handles (negative while holding back), `left` and `right`, `up` and the `resistance` of the wheels and the slope.
- `lean` of the trunk in radians, `hands` with elbow and wrist angles, and `squeeze` from 0 to 1 for a hand brake. `moveAid(rollator, { ...thing, squeeze })` moves the brake levers with it.

`samplePushedThing(plan, seconds)` gives the thing alone, without a figure.

### A shopping trolley

```js
import { createShoppingTrolley, shoppingTrolley } from 'parametric-human/props/shopping-trolley';

const shop = planPush({ skeleton: human.skeleton, thing: shoppingTrolley, load: 12, route: [[0, 0], [0, 2.5], [2.5, 2.5]] });
const trolley = createShoppingTrolley(shop.thing, { load: shop.load });
scene.add(trolley);

function goShopping(seconds) {
  human.setPose({});
  moveAid(trolley, evaluatePush(human.skeleton, shop, seconds).thing);
}
```

The trolley weighs 21 kg, the front wheels swivel and the rear ones keep straight. `load` is in kilograms and puts groceries in the basket. Behind a trolley people bend the lower back 3.4° further than in a free walk and rest 7% less of their weight on the feet ([PubMed 20875521](https://pubmed.ncbi.nlm.nih.gov/20875521/)). The model leans from the force that the trolley takes and leaves the weight on the feet.

### Keep a hand free

With `hands: 'right'` the left arm belongs to you. `chestTarget` puts it in front of the chest. Pass `{ look }` to `evaluatePush` to turn the head to a point in the world, such as a phone in that hand.

```js
import { chestTarget, solveHandChain } from 'parametric-human/solvers';

const { skeleton } = human, plan = planPush({ skeleton, thing: 'pushchair', hands: 'right', route: [[0, 0], [0, 4]] });

function draw(seconds) {
  evaluatePush(skeleton, plan, seconds);
  solveHandChain(skeleton, 'left', chestTarget(skeleton, 'left'), { spine: false });
}
```

## Seat a passenger

```js
import { assembleHuman } from 'parametric-human';
import { createIdleLife, evaluateRide, fitRider, rideAlong } from 'parametric-human/solvers';

const passenger = assembleHuman(bases.male);
const plan = planPush({ skeleton: human.skeleton, thing: 'wheelchair', load: 75, route: [[0, 0], [0, 4], [3, 4]] });
const fit = fitRider(passenger, plan.thing), ride = rideAlong(plan, { seed: 2 });
const life = createIdleLife({ seed: 4, seekable: true });

function draw(seconds) {
  const { thing } = evaluatePush(human.skeleton, plan, seconds);
  evaluateRide(passenger, fit, ride, seconds, { thing, life });
}
```

The trunk and the head are two damped pendulums on the seat. When the chair starts, the backrest holds the trunk and the head tips back. At the stop both go on, and the neck brings the head level a moment later. The gaze turns into a corner about a second early.

- `fitRider(human, thing, { slouch, back, hands })` seats the figure. `slouch` runs from 0, upright, to 1. `hands` start on the `'lap'`, on the `'armrests'`, `'folded'`, or as `{ left, right }`, where `'free'` is a hand that you place.
- For a manual wheelchair, include `risers: true` in the fit options to support short lower legs on raised footplates. Draw the inserts with `moveAid(chair, { ...thing, risers: fit.risers })`.
- `rideAlong(plan, { restless, seed, brace })` plans the ride. In quiet moments people glance about, shift their weight and find another place for their hands. `restless` scales that from 0 to 1. `brace: [3.2]` announces a jolt at 3.2 s: from 1.3 s before it, both hands take hold of the armrests, the trunk comes off the backrest and the chin goes in. `planKerb` announces its own.
- `ridePose` and `rideHands` return the pose entry and the hand targets, for a passenger who does something else as well. `carryRider` puts them on the seat. It takes targets for one hand or both, so a hand can hold a joystick or a cup.

For a car or a tram, call `planRide` with your own `motion(t)`, which returns `{ along, across }` in m/s².

## Go up a kerb

`planKerb` takes a straight route from `start` along `yaw`, with `kerb: { height, distance }`, and returns a plan for the same `evaluatePush` and `samplePushedThing`. The person stops short of the kerb, tips the casters clear, walks on, lets them down and brings the big wheels up. A heavy thing takes a foot on the tipping lever, a light one only the hands. `plan.ground` is the height function of the scene. Anti-tip bars have to be turned up or taken off first, as on a real chair.

## Ask whether it can be done

```js
import { assessCorner, assessKerb, assessPush } from 'parametric-human/solvers';

assessPush({ thing: 'wheelchair', load: 75, slope: 4.8 });
// force 89 N, margins.push 0.01, steepest 4.8°, 3 of 5 measured attendants can hold it
assessKerb({ thing: 'wheelchair', load: 75, height: .1 });
assessCorner({ thing: 'wheelchair', before: 1.2, after: 1.2 });
// clear 0.11 m at the tightest point of a single sweep
```

The answers are forces, distances and margins. A margin is the share of the limit that is left: 0 is the limit and −0.3 is 30% beyond it.

- `margins.push` compares the force with the mean of five measured attendants walking at 0.35 m/s. `measured` tells how many of the five could do it.
- `margins.friction` and `frictionWet` compare the grip of the shoes with a friction coefficient of 0.6 and 0.35.
- `assessKerb` gives the force on the lever, the pull at the handles and the lift for the big wheels. `margins.lift` compares that lift with the 23 kg of the NIOSH lifting equation. The figures are for a slow climb, and a run-up makes it easier.
- `assessCorner` sweeps the outline of the thing and the pusher round a right angle. `clear` is the smallest gap to a wall. A person who stops and shuffles the thing round needs less room.

## Fill a street

Bake the person and the thing into one light double and draw it many times ([crowds](crowd.md)). `steadyCycle(plan)` finds one loop in the middle of the way:

```js
import { bakePerson } from 'parametric-human/crowd';
import { moveAid } from 'parametric-human/props/aids';
import { evaluatePush, planPush, steadyCycle } from 'parametric-human/solvers';

const plan = planPush({ skeleton: human.skeleton, thing: 'pram', route: [[0, 0], [0, 9]], variability: 0 });
const { start, duration } = steadyCycle(plan);
const walk = {
  duration,
  frames: 24,
  pose(human, seconds) {
    const { thing } = evaluatePush(human.skeleton, plan, start + seconds);
    moveAid(pram, thing);
  },
};
const double = bakePerson(human, { things: [pram], clips: { walk } });
```

`variability: 0` makes all steps alike, so the loop closes. It works the same with `planAided` for people with a [stick, crutches or a walker](walking-aids.md) and with `planPropel` for those who [drive their own chair](wheelchair.md).

## How it works

1. **Route.** The fixed wheels cannot slide sideways, so the route belongs to their axle. The casters trail behind their kingpins and swing round in a bend. The body follows one arm’s length behind and walks a wider arc.
2. **Pace.** The speed falls with the push, as measured. Starts and stops soften until the forces stay within reach of the person.
3. **Steps.** The walking solver places the feet with that pace, shorter steps and a longer double support under load. The body stands as far back as nearly straight arms allow, so that the shoes stay behind the wheels. Over a bar that is too low for them, tall people bend forward to keep that distance.
4. **Force.** The arms act as a damped spring between the hips and the handles. The thing is integrated at 240 Hz from the force in the hands, its mass, the rolling resistance and the slope. Behind a heavy thing the lean comes first, and the wheels wait for the first step. A light one goes with the hips. Standing on a slope, the hands hold what the wheels do not.
5. **Posture.** The hand force turns the body back about its feet, so its weight moves ahead of them until the two balance: 62% of that by leaning the trunk and the rest by the hips. Between the grips of a rollator they step in under the weight on their hands and stay upright, and the knee bends 4 to 11° less in swing, more so with age, weak legs or poor balance. The pelvis tips forward with the trunk, 1.3 to 2.6° further than in a free walk on level ground and up to 6° further on a steep ramp. Holding a chair back, people straighten the arms, bend the knees and take short steps.
6. **Hands.** Both wrists are solved onto the handles in every frame. Behind a rollator the fingers draw the brake levers to stop and to hold it on the way down a slope, with the thumbs round the grips.

Planning takes 20 ms to 1.5 s, longest on slopes. A frame takes 0.2 to 0.7 ms.

### Compared with measurements

Steady pushing by the two base bodies, against five attendants who pushed chairs of 35 to 96 kg on level ground and slopes ([Suzuki et al. 2015](https://doi.org/10.1299/jbse.14-00439)):

| | Model | Measured |
|---|---|---|
| Trunk lean, light push | 5–6° | 3–11° |
| Trunk lean, 90 N | 20–22° | 12–26° |
| Elbow bend, light push | 38–51° | 45–67° |
| Elbow bend, 90 N | 90° | 88–125° |
| Speed at 60 N | 0.7 m/s | 0.4–0.7 m/s |
| Trunk lean, holding back 35–65 N | −1 to −7° | −2 to −12° |
| Elbow bend, holding back | 20–40° | 33–59° |

Behind a rollator, both base bodies at 0.75 to 0.9 m/s:

| | Model | Measured |
|---|---|---|
| Less knee bend, able adults | 4–5° | 4.7° of its range in stance ([Alkjær et al. 2006](https://doi.org/10.1186/1475-925X-5-2)) |
| Less knee bend, frail people | 9–10° | 11.9° at the peak of swing, on a slow walker with forearm rests ([Elias et al. 2026](https://doi.org/10.1038/s41598-026-37448-4)) |
| Speed of frail people, with against without | +0.1 m/s | +0.07 m/s for people with a prescribed rollator ([Joo et al. 2024](https://doi.org/10.1016/j.heliyon.2024.e37649)) |
| Least height of the shoe in mid-swing | 8 mm, 1 mm less than without | the same ([Schülein et al. 2017](https://doi.org/10.1186/s12984-017-0228-z)) to 5.5 mm less (Joo et al.) |
| Further lean with poor balance | 3° | 3–5° ([Choi et al. 2015](https://doi.org/10.1111/ggi.12246)) |

Both hands on the handles also quieten the trunk: behind a pram the shoulders turn 11° less against the hips than in a free walk. Runners with a stroller turned the trunk 11.4° less and tipped the pelvis 2.8° further forward ([O'Sullivan et al. 2016](https://doi.org/10.1016/j.gaitpost.2015.10.001)).

Other sources: hands push further down on a low handle and more level under a high force ([de Looze et al. 2000](https://doi.org/10.1080/001401300184477)); rolling resistance of wheelchair tyres on hard floors is 0.8 to 2% of the weight (Dickey et al., RESNA 2018); walkers keep almost their usual step length behind a light stroller ([Sandbakk et al. 2020](https://doi.org/10.3389/fphys.2020.00574)). How far people stoop over grips that are too low follows from the length of their arms. The share of the lean taken by the trunk, the stiffness of the arms, the timing of a kerb and the sway of the passenger are modelled.
