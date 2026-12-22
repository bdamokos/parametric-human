# Pushing a wheelchair, a pram or a rollator

One solver moves a person and a thing on wheels together, through the force in the hands. The person leans in, the wheels start to roll, the steps shorten on a ramp, and the load pulls at the arms when it stops. A passenger is a second figure who lags behind the start and the stop, looks where the ride goes and takes hold before a kerb. Everything is a function of time, so you can seek to any frame.

```js
import { evaluatePush, planPush } from 'parametric-human/solvers';
import { createWheeledThing } from 'parametric-human/props/wheeled';

const plan = planPush({ skeleton: human.skeleton, thing: 'pram', route: [[0, 0], [0, 4], [3, 4]] });
const pram = createWheeledThing(plan.thing);
scene.add(human.root, pram);

function draw(seconds) {
  human.setPose({});
  const { thing } = evaluatePush(human.skeleton, plan, seconds);
  pram.position.copy(thing.position);
  pram.quaternion.copy(thing.quaternion);
  pram.userData.roll(thing.wheels);
}
```

Lengths are in metres, masses in kilograms, forces in newtons and times in seconds. `route` lists the points that the middle of the fixed axle passes, as `[x, z]`. The figure’s root stays at the origin, and the solver moves the hips. Play `plan.duration` seconds.

## Plan a push

`planPush` options:

- `thing`: `'wheelchair'`, `'pram'`, `'pushchair'`, `'rollator'` or [your own record](#describe-another-thing).
- `load`: mass of the passenger or the shopping. A pram carries 8 kg unless you say otherwise.
- `route` and `turnRadius` (0.9 m). A corner is a bend as sharp as that in the middle. The plan throws when two points are too close for it.
- `ground`: the same height function as for [walking](solvers.md), such as `groundSlope({ pitch: 4 })`. The thing lies on it with all its wheels.
- `speed`: the pace on level ground with nothing to push. The load and the slope slow it from there.
- `pusher`: `{ mass, strength }`. The mass follows from the height by default. `strength: 0.7` is a person who can push 70% as hard as an average adult.
- `hands`: `'both'`, `'left'` or `'right'`.
- `walker`, `seed` and `variability`, as in `planFootsteps`.
- `handleHeight`: sets an adjustable handle. By default a rollator’s grips stand at the wrist of a hanging arm and a pram’s bar near the elbow, within the range of the model. Pass `plan.thing` to `createWheeledThing` so that the model matches.

`evaluatePush(skeleton, plan, seconds, { look })` poses the figure and returns the pose with:

- `thing`: `position`, `quaternion`, `pitch`, `speed`, `distance`, and `wheels` with the `spin` of every wheel and the `steer` of the casters.
- `force`: `push` along the handles (negative while holding back), `left` and `right`, `up` and the `resistance` of the wheels and the slope.
- `lean` of the trunk in radians, `hands` with elbow and wrist angles, and `squeeze` from 0 to 1 for a hand brake. Pass that to `userData.squeeze` of the rollator.

`samplePushedThing(plan, seconds)` gives the thing alone, without a figure.

### Keep a hand free

With `hands: 'right'` the left arm belongs to you. `chestTarget` puts it in front of the chest, and `look` turns the head to what it holds:

```js
const plan = planPush({ skeleton, thing: 'pushchair', hands: 'right', route });
evaluatePush(skeleton, plan, t, { look: phone.position });
const hand = solveHandChain(skeleton, 'left', chestTarget(skeleton, 'left'), { spine: false });
```

## Seat a passenger

```js
import { createIdleLife, evaluateRide, fitRider, rideAlong } from 'parametric-human/solvers';

const fit = fitRider(passenger, plan.thing), ride = rideAlong(plan, { seed: 2 });
const life = createIdleLife({ seed: 4, seekable: true });

function draw(seconds) {
  const { thing } = evaluatePush(human.skeleton, plan, seconds);
  evaluateRide(passenger, fit, ride, seconds, { thing, life });
}
```

The trunk and the head are two damped pendulums on the seat. When the chair starts, the backrest holds the trunk and the head tips back. At the stop both go on, and the neck brings the head level a moment later. The gaze turns into a corner about a second early.

- `fitRider(human, thing, { slouch, back, hands })` seats the figure. `slouch` runs from 0, upright, to 1. `hands` start on the `'lap'`, on the `'armrests'`, `'folded'`, or as `{ left, right }`.
- `rideAlong(plan, { restless, seed, brace })` plans the ride. In quiet moments people glance about, shift their weight and find another place for their hands. `restless` scales that from 0 to 1. `brace: [3.2]` announces a jolt at 3.2 s: from 1.3 s before it, both hands take hold of the armrests, the trunk comes off the backrest and the chin goes in. `planKerb` announces its own.
- `ridePose` and `rideHands` return the pose entry and the hand targets, for a passenger who does something else as well. `carryRider` puts them on the seat.

For a car or a tram, call `planRide` with your own `motion(t)`, which returns `{ along, across }` in m/s².

## Go up a kerb

`planKerb` takes a straight route from `start` along `yaw`, with `kerb: { height, distance }`, and returns a plan for the same `evaluatePush` and `samplePushedThing`. The person stops short of the kerb, tips the casters clear, walks on, lets them down and brings the big wheels up. A heavy thing takes a foot on the tipping lever, a light one only the hands. `plan.ground` is the height function of the scene. Anti-tip bars have to be turned up or taken off first, as on a real chair.

## Ask whether it can be done

```js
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

## Describe another thing

```js
const trolley = { mass: 20, com: [0, .5, 0], size: [.6, 1.05, .95],
  fixed: { x: .24, z: -.3, r: .06 }, casters: { x: .2, z: .3, r: .06, trail: .03 },
  handles: { type: 'bar', x: .18, y: 1.02, z: -.5, radius: .015 }, rolling: .02, pace: .85,
  solid: [[[-.25, .1, -.3], [.25, .3, .4]]] };
planPush({ skeleton, thing: trolley, load: 25, route });
```

The origin is on the floor, +Z is the way it rolls and `x` values are half distances from the middle plane. `solid` lists the boxes that shoes keep out of. With `inside: true` people walk between the wheels, as with a rollator. `pace` is the share of the free walking speed that people keep behind an empty one. A seat with `arms: { x, y, z }` has armrests to hold, and `rims: { x, r, tube }` lets a rider [drive the chair](wheelchair.md). `readThing(name)` returns a complete record. The wheelchair record describes a manual chair with 610 mm wheels. To push your own model of a chair, put its origin on the floor between the wheels and give its axles, handles and lever in the record.

## Fill a street

Bake the person and the thing into one light double and draw it many times ([crowds](crowd.md)). `steadyCycle(plan)` finds one loop in the middle of the way:

```js
import { bakePerson } from 'parametric-human/crowd';
import { evaluatePush, planPush, steadyCycle } from 'parametric-human/solvers';

const plan = planPush({ skeleton: human.skeleton, thing: 'pram', route: [[0, 0], [0, 9]], variability: 0 });
const { start, duration } = steadyCycle(plan);
const walk = {
  duration,
  frames: 24,
  pose(human, seconds) {
    const { thing } = evaluatePush(human.skeleton, plan, start + seconds);
    pram.position.copy(thing.position);
    pram.quaternion.copy(thing.quaternion);
  },
};
const double = bakePerson(human, { things: [pram], clips: { walk } });
```

`variability: 0` makes all steps alike, so the loop closes. It works the same with `planAided` for people with a [stick, crutches or a walker](walking-aids.md) and with `planPropel` for those who [drive their own chair](wheelchair.md).

## How it works

1. **Route.** The fixed wheels cannot slide sideways, so the route belongs to their axle. The casters trail behind their kingpins and swing round in a bend. The body follows one arm’s length behind and walks a wider arc.
2. **Pace.** The speed falls with the push, as measured. Starts and stops soften until the forces stay within reach of the person.
3. **Steps.** The walking solver places the feet with that pace, shorter steps and a longer double support under load. The body stands as far back as nearly straight arms allow, so that the shoes stay behind the wheels.
4. **Force.** The arms act as a damped spring between the hips and the handles. The thing is integrated at 240 Hz from the force in the hands, its mass, the rolling resistance and the slope. The wheels wait for the first step, so the lean comes first.
5. **Posture.** The hand force turns the body back about its feet, so its weight moves ahead of them until the two balance: 62% of that by leaning the trunk and the rest by the hips. The pelvis tucks in under load. Holding a chair back, people straighten the arms, bend the knees and take short steps.
6. **Hands.** Both wrists are solved onto the handles in every frame.

Planning takes 20 ms to 1.2 s, longest on slopes. A frame takes 0.2 to 0.6 ms.

### Compared with measurements

Steady pushing by the two base bodies, against five attendants who pushed chairs of 35 to 96 kg on level ground and slopes ([Suzuki et al. 2015](https://doi.org/10.1299/jbse.14-00439)):

| | Model | Measured |
|---|---|---|
| Trunk lean, light push | 6–8° | 3–11° |
| Trunk lean, 90 N | 20–23° | 12–26° |
| Elbow bend, light push | 45–55° | 45–67° |
| Elbow bend, 90 N | 93° | 88–125° |
| Speed at 60 N | 0.7 m/s | 0.4–0.7 m/s |
| Trunk lean, holding back 35–65 N | −2 to −8° | −2 to −12° |
| Elbow bend, holding back | 21–39° | 33–59° |

Other sources: hands push further down on a low handle and more level under a high force ([de Looze et al. 2000](https://doi.org/10.1080/001401300184477)); rolling resistance of wheelchair tyres on hard floors is 0.8 to 2% of the weight (Dickey et al., RESNA 2018); walkers keep almost their usual step length behind a light stroller ([Sandbakk et al. 2020](https://doi.org/10.3389/fphys.2020.00574)). The share of the lean taken by the trunk, the stiffness of the arms, the timing of a kerb and the sway of the passenger are modelled.
