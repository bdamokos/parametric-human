# A dog walk, a box lift and a bike ride

Choose one activity for your [assembled adult](../README.md#quickstart). Plan it once, add the prop to the same scene as the figure, then sample both at the same time in seconds. You can scrub backwards. World coordinates are metres, Y up, Z forward and X towards the person's left. Replan after changing the skeleton, scale or footwear.

The examples share this setup. Call the helper driver after the last solver for that frame. Calling the prop's `dispose()` detaches its group from the scene and releases its geometry and materials.

```js
import { createHelperDriver } from 'parametric-human';
import { createDogLeash, createCarryBox, createBicycle } from 'parametric-human/props/activities';

const { skeleton } = human;
const helpers = createHelperDriver(human);
```

## Walk a dog

```js
import { planDogWalk, evaluateDogWalk } from 'parametric-human/solvers/dog-walk';

const walk = planDogWalk({ skeleton, targetPos: { x: 0, z: 5 }, side: 'right', length: 1.4 });
const leash = createDogLeash(walk);
scene.add(leash.group);
function walkDog(seconds) {
  const frame = evaluateDogWalk(skeleton, walk, seconds);
  leash.update(frame);
  helpers();
  return frame.anchor;
}
```

Place the dog's collar at the returned `anchor`. If you already animate a dog, pass its collar position instead, as `anchor: { x, y, z }` or a function `anchor(seconds, walkingPose)` that returns a world position. The prop includes the handle, line and clip. Supply your own dog.

The hand follows the opposite foot until the lead tightens. The other arm swings freely. The plan accepts [walking options](solvers.md#walking). Without a destination the person walks four metres ahead from `startPos` along `startYaw`. The defaults are `side: 'left'`, a 1.28 m line and a 14 mm grip radius. Set `length` between 0.25 and 5 m, `gripRadius` between 0.008 and 0.025 m, and `pull` between 0 and 1 for the strength of the tug.

The 25 points of `frame.line` run from the loop to the collar. The default collar slows as the lead goes taut. If you animate the collar beyond reach, `extension` gives the extra metres needed to reach it. `slack` gives unused line when the sag reaches the ground.

### A dog that lunges

```js
import { createLeashWalk } from 'parametric-human/solvers/leash-walk';

const outing = createLeashWalk(human, { side: 'left', targetPos: { x: 0, z: 7 }, pulls: [{ at: 2.4, force: { x: 0, z: 200 } }] });
const lead = createDogLeash(outing);
scene.add(lead.group);
function walkLively(seconds) {
  const frame = outing.sample(seconds);
  lead.update(frame);
  helpers();
  return frame.tension;
}
```

Each of the `pulls` has a second `at` which it begins, a peak `force` in newtons, with x to the left of the walker and z ahead, and the `seconds` it lasts (0.45). The lead goes taut and draws the arm straight, and the shoulder and the chest go with it. The next steps land where they hold the body, as after a [shove](recovery.md). The eyes find the dog 0.13 s after the pull begins. From 0.3 s the person bends the arm again and leans back. Without `pulls`, one of 125 N comes ahead. Forces go up to 450 N, and a pull that nobody of this weight could hold on their feet raises a `RangeError`. How much that is depends on the direction and on the moment of the stride. Hard pulls to the side of the lead can fail from 125 N on. Try `at` 0.2 s earlier or later. `frame` has the `tension` in newtons, `taut` from 0 to 1, the `feet` and everything that `createDogLeash` needs. In between, the person glances at the dog every few seconds, which `glances: false` turns off.

In 20 owners on their usual walks, half had a pull of 125 N or more, and the hardest reached 412.5 N at 2870 N/s ([Peebles et al. 2026](https://doi.org/10.1007/s10439-025-03954-1)). A half sine of 0.45 s rises that fast. The time from one step to the next varied more with a dog than without one. The model takes a variation of 2.2% in place of 1%. A model of the spine advises leaning back rather than forwards against a pull ([lumbar loads of leash pulls, 2026](https://doi.org/10.3390/biomechanics6020057)). The times at which eyes and arms answer are modelled.

## Lift and carry

```js
import { planBoxLift, evaluateBoxLift } from 'parametric-human/solvers/box-lift';

const lift = planBoxLift({ skeleton, mass: 8, distance: 2 });
const box = createCarryBox(lift);
scene.add(box.group);
function liftBox(seconds) {
  const frame = evaluateBoxLift(skeleton, lift, seconds);
  box.update(frame);
  helpers();
  return frame.phase;
}
```

The person starts in a squat with both palms against the box. To put a bench underneath, sample time zero and set its top to `frame.center.y - lift.size.y / 2`. Both feet stay planted as the legs straighten. After `lift.liftDuration` seconds the person can walk straight ahead. `lift.duration` includes the walk. The phases are `brace`, `lift` and `carry`.

Set `position: { x, z }`, `yaw` in radians, `mass` from 0 to 20 kg, `distance` in metres (default 0), `speed` in m/s and `liftDuration` in seconds (at least 0.8). A heavier load draws the shoulders back and slows the default lift and walk. For hip-to-ankle length L the box accepts `width` 0.36–0.68 L, `height` 0.18–0.44 L and `depth` 0.23–0.42 L, all supplied in metres. The defaults are 0.51, 0.31 and 0.34 L. The walk is that of [any box in front of the body](carrying.md).

### Tired, or with a straight back

`fatigue: 0`, the default, is the lift that people are taught: deep knees and a back that stays nearly straight. At 1 it is the one of tired people. They bend the knees and hips less and the lower back more, and raise the hips before the trunk. The box starts in the same place, so you can put the two side by side.

```js
const tired = planBoxLift({ skeleton, mass: 12, fatigue: 1 });
const { back } = evaluateBoxLift(skeleton, tired, .3 * tired.liftDuration);
// { flexion: 59, share: 0.98, moment: 175, compression: 3000 }
```

`back.flexion` is the bend between pelvis and chest in degrees and `back.share` that bend as a share of the 60° that the model allows. `back.moment` is what the upper body and the box weigh about the lowest lumbar disc, in N·m, and `back.compression` the force on that disc in newtons, for back muscles that pull 6 cm behind it. Both hold for a slow lift. The lifting equation of NIOSH keeps the compression below 3400 N.

| Bend of the lower back, share of its range | Model | Measured |
|---|---|---|
| Start of a session, `fatigue: 0.6` | 70% | 72% in the first minute |
| Tired, `fatigue: 1` | 98% | 98% in the last minute |

The measurements are those of Boocock and others (2019), of men who lifted a 13 kg box ten times a minute until they were exhausted, as quoted in a [narrative review of repetitive deadlifts](https://stacks.cdc.gov/view/cdc/123816). In two of the studies that it covers, tired people went from a squat towards a stoop, and in one of these their hips and lower back moved further out of step. In a third study, people who began with a stoop went towards a squat.

## Cycle

```js
import { planCycling, evaluateCycling } from 'parametric-human/solvers/cycling';

const ride = planCycling({ skeleton, cadence: 72, speed: 4 });
const bike = createBicycle(ride);
scene.add(bike.group);
function rideBike(seconds) {
  const frame = evaluateCycling(skeleton, ride, seconds);
  bike.update(frame);
  helpers();
  return frame.angle;
}
```

`ride.duration` is one revolution. Time can run past it. Set `cadence` in revolutions per minute (10–150, default 68) and `speed` in m/s (default 0 for stationary cycling). Start at `position: { x, y, z }` on the ground, with `yaw` and initial crank `phase` in radians. At phase zero the left pedal is at the top. Set the forward `lean` in degrees (20–44, default 32). `crankLength` takes 0.15–0.225 L and `gripWidth` 0.48–0.8 L in metres. `stepThrough: true` gives the bicycle a low frame with one curved tube, for a rider who steps through it.

To use another model, place its crank axle at `frame.origin` with `frame.orientation`. The fitted wheel centres, saddle top and grip centres in `ride.bike` and the pedal tops in `frame.pedals` are relative to that axle. Rotate wheels by `frame.wheelAngle` and cranks by `frame.angle` about local X.

The handlebar, stem, fork and front wheel of the prop turn together about the head tube, in the group `bicycle-steering`, when a frame has a `steer` angle. The levers `bicycle-brake-left` and `bicycle-brake-right` in it follow `brake`.

## Ride through a bend and stop

```js
import { planBikeRide, evaluateBikeRide } from 'parametric-human/solvers/bike-ride';

const trip = planBikeRide({ skeleton, duration: 19,
  standing: [{ time: 1, seconds: 2.4 }],
  turns: [{ time: 5, seconds: 2, radius: 7 }],
  stops: [{ time: 12, seconds: 2.8, side: 'left' }] });
const bicycle = createBicycle(trip);
scene.add(bicycle.group);
function rideOn(seconds) {
  bicycle.update(evaluateBikeRide(skeleton, trip, seconds));
  helpers();
}
```

`planBikeRide` moves the bicycle along the road. It takes the options of `planCycling`, with a `speed` from 1.5 to 12 m/s (default 4), and lists of what happens on the way. Any second of the ride can be shown in any order.

| List | Each entry | What the rider does |
| --- | --- | --- |
| `standing` | `time`, `seconds` (default 4) | Rises out of the saddle and pushes down on the pedals. The bicycle swings from side to side under the body |
| `turns` | `time`, `seconds` (default 2), `radius` in metres, positive to the right, `signal` (default `false`) | Steers the other way for a moment, leans in, holds the bend and comes up again. In a steeper bend the pedals rest with the inner one up. With `signal: true` the rider first looks over the shoulder and holds the arm on that side out. This starts 3.7 s before the bend, in the saddle and upright |
| `stops` | `time` when the wheels stand still, `seconds` (at least 1.8), `side` of the foot that goes down (default `left`) | Pulls both brake levers with two fingers, slides forward off the saddle, puts the foot down, draws the other pedal back up and pushes off |

A stop at time 0 starts the ride on one foot. A stop without `seconds` ends it there. Bends lean up to 24°, so a faster rider needs a wider one: at 4 m/s at least 3.7 m. A request that leaves no room to brake, or a bend that falls into a stop, throws a `RangeError` that says what is missing.

The frame has the fields of `evaluateCycling` and `speed` in m/s, `lean` and `steer` in radians (positive to the right), `brake` (how far the levers are pulled, 0 to 1), `down` (1 while a foot stands on the road) and `pedalPitch`, by which each pedal follows its shoe. Backpacks, helmets, coats and full trousers need no option.

The lean of a bend comes first and the path follows from it. For a rider whose weight is at height *h*, the curvature of the track is κ = (g tan φ − h φ″ / cos φ) / v². The second term makes the front wheel point out of the bend as the lean begins. The rear wheel leads the track and rolls where it points. Riders asked to stop in comfort braked at 1.3 ± 0.6 m/s² from 12 km/h ([Lee and others 2020](https://doi.org/10.1016/j.aap.2020.105609)); the figure brakes at 1.35 on average. Out of the saddle a rider leans the bicycle away from the pedal that goes down ([Wilkinson and Kram 2021](https://doi.org/10.1016/j.jbiomech.2021.110595)). The size of that sway (5.5° to each side) and the pace of setting off (1.25 m/s²) are typical choices.

Source for the balance: Meijaard JP, Papadopoulos JM, Ruina A, Schwab AL (2007), [Linearized dynamics equations for the balance and steer of a bicycle](https://doi.org/10.1098/rspa.2007.1857), Proc R Soc A 463:1955–1982.

## Get on and off a bicycle

```js
import { planBikeMount, evaluateBikeMount } from 'parametric-human/solvers/bike-mount';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';

const journey = planBikeRide({ skeleton, duration: 16, stops: [{ time: 0, seconds: 2 }, { time: 15 }] });
const mount = planBikeMount({ ride: journey }), dismount = planBikeMount({ ride: journey, off: true });
const city = createBicycle(journey);
scene.add(city.group);
const cloth = createGarmentMotion(human);
function getOnAndRide(seconds, elapsed) {
  const riding = seconds - mount.duration + mount.joins, last = riding - journey.duration;
  city.update(seconds < mount.duration ? evaluateBikeMount(skeleton, mount, seconds)
    : last < 0 ? evaluateBikeRide(skeleton, journey, riding) : evaluateBikeMount(skeleton, dismount, last));
  helpers();
  cloth.step(elapsed);
}
```

Pass the seconds since the last picture as `elapsed`. [Garment motion](drape.md#animate-fitted-clothing) lays coats and skirts over the legs. Without it a thigh comes through the front of a long buttoned coat at each step. While the leg passes over the saddle, a small part of the standing thigh still shows through such a coat for a moment.

`planBikeMount` takes the plan of a ride that begins with a stop at time 0. The person stands beside the bicycle with both hands on the grips, tips it towards themselves, bends well forward, rises onto the ball of the near foot and swings the far leg back and over the rear wheel. The foot lands on its pedal and the pose is the first one of the ride. With `off: true` the ride has to end with a stop without `seconds`, and the same movement runs backwards from its last pose. The person stands on the side of the foot that is down in that stop: `side: 'left'` is the usual one, away from the chain.

Of 13 young riders (18 to 40 years) 70% got on like this, with the foot next to the bicycle first. Of 33 older ones (65 to 90 years) 80% put the outside foot on its pedal and pushed off from the ground with the other one ([Dubbeldam and others 2017](https://doi.org/10.1016/j.ssci.2016.01.010)).

| Option | Values | Default |
| --- | --- | --- |
| `ride` | A plan of `planBikeRide` | Required |
| `off` | `true` to get off at the end of the ride | `false` |
| `leg` | `over` the rear wheel, or `through` a low frame | `through` for a ride with `stepThrough: true`, else `over` |
| `pace` | 0.5–1.6. At 1 it takes 3.6 s, or 5 to 7 s with a rolling start | 1 |
| `start` | `standing`, or `rolling` with a foot on the pedal | `standing`, or by `age` and `seed` |
| `end` | `standing`, or `rolling` to get off while the bicycle still rolls, with `off: true` | `standing` |
| `age`, `seed` | Years, and a number for the person | Not set, 0 |
| `pushes` | 2 or 3 pushes of a rolling start | 2, or by `seed` for a person with an `age` |

People who cannot lift a leg that high take a low frame: `planBikeRide({ skeleton, stepThrough: true, stops: [{ time: 0, seconds: 2 }] })`. The knee comes up in front of the body and the foot passes above the tube, with the trunk nearly upright.

### Push off with a foot on the pedal

```js
const rolling = planBikeMount({ ride: journey, start: 'rolling' });
```

Play it with `getOnAndRide` above.

The outside foot goes onto its pedal, low down, and the other one pushes off from the road. The leg goes over the rear wheel while the bicycle rolls, and the first stroke of the pedals takes the rider into the saddle. The ride carries on from its second `joins`, with the same speed and pose. For a start from a stand `joins` is 0.

The bicycle first stands about as far back as it rolls meanwhile, some metres. `start` gives its `position` and `yaw` there, for either way on. To walk to it, give the plan to the walk and count the route from that place, as [below](#push-a-bicycle).

With an `age` the person chooses: 30% of people up to 40 years take a rolling start, 80% from 65 years, and a share in between at other ages. The same `seed` always chooses the same way. On a ride with `stepThrough: true` people step through from a stand, and they also start from one when the ride is too short to roll into. The two shares are those of the study above; the times, the lean of the bicycle away from the rider (up to 8°) and the number of pushes are typical choices.

### Get off while the bicycle rolls

```js
const rollOff = planBikeMount({ ride: journey, off: true, end: 'rolling' });
```

Play the ride up to its second `rollOff.leaves`, then `evaluateBikeMount(skeleton, rollOff, seconds)` from 0. Before the brakes of its last stop the ride needs a full turn of the cranks at full speed, straight on and in the saddle.

The cranks run out with the near pedal at the bottom, and the far hand pulls its brake: `frame.brake` is `{ left, right }` here. The leg comes back over the rear wheel while the bicycle slows to a walk, and its foot lands on the road behind the one on the pedal. That one steps down ahead of it, the bicycle stops, and the person stands beside it with both hands on the grips. This takes about 5 s. The tails of a long coat still go a few centimetres into the saddle as the leg passes over it.

## Skirts and long coats on a bicycle

Skirts, dresses and the tails of long coats can fall over the bicycle as they do [over a chair](sitting.md#skirts-and-coats-that-fall-over-the-seat). They go over the saddle with the leg, hang on both sides of the top tube and stay off the rear wheel. Without this, they pass through the frame.

```js
import { bikeMotion } from 'parametric-human/solvers/bike-cloth';
import { prepareClothOver } from 'parametric-human/solvers/cloth-over';

const cycling = await prepareClothOver(human, bikeMotion(human, [mount, journey, dismount]));
function rideInASkirt(seconds) {
  city.update(cycling.sample(seconds).frame);
  helpers();
}
```

- `bikeMotion` takes the plans in their order: [pushing](#push-a-bicycle) if you like, getting on, the ride, getting off, pushing again. The first one is pushing or getting on, because the cloth starts on somebody who stands beside the bicycle. A walk with the bicycle can also stand alone: `bikeMotion(human, [arrive])`.
- The air goes along with the rider, so nothing flutters and nothing is blown back.
- Preparing takes about 15 to 30 seconds for getting on and five seconds of a ride, and about half as long again with a coat over a skirt. Each second of pushing adds about three. `prepareClothOver` leaves most of that to a worker. A picture then costs 40 to 80 ms of script, with a coat over a skirt 150 ms, so for a ride in real time record the movement, or ride in trousers.
- As the leg swings over the saddle, the hem slips over its edge, and for a picture or two a corner of the saddle may show through.
- Known limit: under an open coat, a full skirt shows through the back in patches while the person moves.

Not every skirt is made for a bicycle, and people do something about it that this does not do for you:

| Clothes | What a rider does | What you see here |
|---|---|---|
| Pleated and A-line skirts to the knee or the calf | Rides in them as they are | They hang on both sides of the tube |
| Skirts to the ankle | Knots, clips or tucks up the hem, or takes a low frame. A chain guard and a skirt guard on the rear wheel keep the rest out | The cloth stays outside the wheel, but the hem comes near pedals and chain, which it does not feel |
| Wrap skirts and wrap dresses | Pins the front, or wears something else | The front falls open and bares the thigh |
| Narrow skirts | Hitches them up, or gets on through a low frame | The hem is stretched over the thighs |
| Long coats | Opens the lower buttons and lets the tails hang on both sides, or sits on them | Open coats part over the thighs. Short and belted ones keep the folds they have on a chair |

For long skirts plan the ride with `stepThrough: true`: the leg then goes through the frame and lifts the hem less.

## Push a bicycle

```js
import { planBikeWalk, evaluateBikeWalk } from 'parametric-human/solvers/bike-walk';

const { x, z } = mount.start.position;
const arrive = planBikeWalk({ mount, route: [[x + 3, z - 12], [x + 3, z - 8], [x, z - 4]] });
function pushBike(seconds, elapsed) {
  city.update(evaluateBikeWalk(skeleton, arrive, seconds));
  helpers();
  cloth.step(elapsed);
}
```

The walk ends in the first pose of `mount`. With `ride` in place of `mount` it ends where a start from a stand begins. `route` lists the points before that, as `[x, z]` of the ground below the crank axle. With `after: true` the walk begins where the ride ends, in the last pose of getting off. After [getting off while the bicycle rolls](#get-off-while-the-bicycle-rolls) give that plan as `mount`, `planBikeWalk({ mount: rollOff, after: true, route })`. Here `route` lists the points that follow. The leg of the route next to the ride has to run the way the bicycle points there. `arrive.start` and `arrive.end` give `position` and `yaw` of the bicycle at both ends, and `arrive.duration` the seconds.

The person walks beside the bicycle with both hands on the grips. Set `turnRadius` from 2 to 20 m (default 2.2) for the bends and `speed` from 0.4 to 1.7 m/s. The default speed is 86% of the natural walking pace, and steps get slower and shorter in a bend. `seed` and `variability` are those of [walking](solvers.md#walking).

The frames of both solvers have the fields of `evaluateBikeRide`. The rear wheel rolls where it points and the front wheel is turned by the curvature of its track, atan(κ × wheelbase), so neither slides sideways. The lean of the bicycle towards the person (10° while pushing, up to 16° for the leg), the distance beside it and the times of the swing are typical choices. The knee leads and stays bent, and the shoe passes about 8 cm above the saddle.
