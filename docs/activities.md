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

`ride.duration` is one revolution. Time can run past it. Set `cadence` in revolutions per minute (10–150, default 68) and `speed` in m/s (default 0 for stationary cycling). Start at `position: { x, y, z }` on the ground, with `yaw` and initial crank `phase` in radians. At phase zero the left pedal is at the top. Set the forward `lean` in degrees (20–44, default 32). `crankLength` takes 0.15–0.225 L and `gripWidth` 0.48–0.8 L in metres.

To use another model, place its crank axle at `frame.origin` with `frame.orientation`. The fitted wheel centres, saddle top and grip centres in `ride.bike` and the pedal tops in `frame.pedals` are relative to that axle. Rotate wheels by `frame.wheelAngle` and cranks by `frame.angle` about local X.
