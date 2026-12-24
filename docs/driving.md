# Driving a power chair or a scooter

Give an aid, a person and a way or a goal. The solver finds the hand movements on the joystick or the tiller that take the vehicle there, and works out everything else from them: speed, turning, wheels, casters, arms, trunk, head and eyes. The hand moves first and the motor answers. Everything is a function of time, so you can seek to any frame.

```js
import { createIdleLife, evaluateDrive, fitDriver, planDrive } from 'parametric-human/solvers';
import { createAid, moveAid } from 'parametric-human/props/aids';

const chair = createAid('power_chair');
scene.add(human.root, chair);

const plan = planDrive({ vehicle: 'power_chair', route: [[0, 0], [0, 1.7], [-1.35, 1.7], [-1.35, 3.6]] });
const driver = fitDriver(human, plan);
const life = createIdleLife({ seed: 4, seekable: true });

function draw(seconds) {
  human.setPose({});
  moveAid(chair, evaluateDrive(human, driver, plan, seconds, { life }));
}
```

Lengths are in metres, times in seconds and angles in radians, with positive yaw to the right. Play `plan.duration` seconds. The vehicle is `'power_chair'`, `'scooter'`, `'scooter_3w'` or [a record of your own](aids.md#describe-your-own) with `seat`, `drive`, and a `joystick` or a `tiller`. [Names for the parts](aids.md#models) of a model are the same for all aids.

## Plan a drive

`planDrive` works without a figure and without Three.js. The way is one of two things:

- `route`: the points that the middle of the driven wheels passes, as `[x, z]`. A point can also be `{ x, z, wait, speed, reverse, press }`: stop there for `wait` seconds, drive up to it at `speed` or backwards, or [press a switch](#switches-and-counters) there. `startYaw` and `finalYaw` turn the vehicle at the ends.
- `start` and `goal`, both `{ x, z, yaw }`. The solver finds the way, reversing where that helps. `goal` can be a list, each with a `penalty` in metres.

More options:

- `free(x, z, yaw, margin)`: your room. Return `true` when the vehicle fits there with `margin` metres to spare on all sides. Return anything else, such as the name of a wall, when it does not. The margin covers the movement between two questions, so a thin wall can't slip through. The path that is checked is the path that is driven, small corrections included.
- `turnRadius`: the tightest bend. A scooter keeps to bends that both hands can follow, and turns the bar further only where the way needs it.
- `reverse: false` finds a way without reversing. `search: { nodes, calls }` limits the search and the questions to `free`.
- `ground`: a height function, as for [walking](solvers.md). The vehicle stands on it with its wheels and goes slower on a ramp.
- `speed` (0.88 m/s), `steadiness` (1; 0 drives without small corrections) and `seed`, a number for each person: how they hold their line, where they look and when they reach.
- `side`: `'left'` or `'right'` for the joystick, and `grip`: `'pinch'`, `'finger'` or `'palm'`.
- `hands: { left, right }`: `'full'`, `'push'` for a hand that cannot close, or `'none'`. One hand can drive a scooter: its thumb pushes the lever to go and draws it back to reverse. `plan.roles` says what each hand does, and why one rests.
- `begin` and `end`: `'resting'`, with the hands off the controls, or `'holding'`.

If there is no way, `planDrive` throws a `RangeError` with a `reason`: `'start'`, `'goal'`, `'blocked'`, `'steering'` (too tight to steer) or `'budget'`. `hit` is the last answer of `free`, and `nearest` the closest pose that the vehicle can reach, with the `pieces` of the way to it.

`sampleDrive(plan, seconds)` gives the vehicle without a figure:

- `position`, `quaternion`, `yaw`, `pitch`, `roll`, `speed`, `turning`, `distance`, and `axle`, the point on the route
- `wheels` with the `spin`, `steer` and, on a `ground`, `lift` of each, and `parts` with the joystick, tiller and levers, which turn about their own axes
- `control`: `{ forward, right }` as shares of the stick's travel, or `{ tiller, lever }`
- `held`: how far each hand is on its control, from 0 to 1, and `phase`: `resting`, `taking`, `driving`, `waiting` or `releasing`
- `look`: the `point` that the eyes are on

`samplePath(plan, metres)` gives the pose, `curvature` and `direction` by distance instead.

### Rims

A route is the same list for [`planPropel`](wheelchair.md). To find one for a manual chair, ask the search for straights and turns on the spot:

```js
import { findWay, planPropel } from 'parametric-human/solvers';

const start = { x: 0, z: 0, yaw: 0 }, goal = { x: 1.5, z: 3, yaw: 0 }, free = (x, z, yaw, margin) => Math.abs(x) + margin < 3 && z - margin > -2 && z + margin < 5;
const { points } = findWay({ start, goals: [goal], radius: 0, pivots: true, reverse: false, sweep: .9, free });
planPropel({ rider: human, route: points, startYaw: start.yaw });
```

`sweep` is how far the chair reaches from the middle of its big wheels.

## Seat the driver

`fitDriver(human, plan)` seats the figure, closes its hands round the controls and finds out how far each arm can follow them. Do it once for a person and an aid, then use the driver for every plan with the same aid, side and grip. `{ limits: { lean, twist } }` in degrees is how far this person leans forward and turns the trunk. It throws a `RangeError` with `reason: 'reach'` when an arm does not get to its control.

In a power chair it sets the armrests, and the joystick with them, so that the forearm lies on the pad, as far as `seat.arms.range` of [the record](aids.md#describe-your-own) allows. The state carries that height as `armrests`, and `moveAid` moves the model.

`evaluateDrive(human, driver, plan, seconds, { life })` poses the figure in the world and returns the state of the vehicle together with `hands`: position, elbow and wrist angles, and errors.

`checkDriver(human, driver, plan)` goes through the drive and lists each moment that this person cannot do as shown, with `time`, `side` and `reason`. An empty list means that the hands reach everything. It says nothing about safety or accessibility.

`poseDriver(human, driver, { control: { tiller: .5, lever: 1 } })` is a still picture for any position of the controls, with no route.

`bodyCapsules(human)` returns the posed body as capsules `{ part, side, a, b, radius }` in the world, fitted to this figure's skin. Use them to measure the clearance to a table or a door. Clothes come on top. Between two times no point of the body moves further than the end of a capsule that moves the furthest.

## Switches and counters

`press: { side, point: [x, y, z], normal }` at a point of the route, or in a goal, stops the vehicle, takes that hand to the switch and presses it with the index finger. If it is the hand that drives, it leaves the control first and comes back afterwards. `normal` points out of the wall.

## Many people at once

`sampleDrive` costs a few microseconds, so hundreds of vehicles can move at once. For the figures, bake `evaluateDrive` once for a straight stretch and play that loop: hands and arms hardly move on a straight. Use a full solve for whoever is close to the camera.

## How it works

1. **The way.** Points are joined by straights and bends. With a goal, a search over straights, bends, reversing and turns on the spot tries [Reeds–Shepp](https://doi.org/10.2140/pjm.1990.145.367) curves to the end.
2. **The hand.** Each piece needs a few movements of the hand, each one quick and smooth. The motor follows 0.12 s after the joystick and takes 0.45 s or more for a change of speed. A tiller turns the front wheels directly. The lengths of the pieces are then solved again, so that the vehicle comes back to every line and stops on the goal in spite of the delay.
3. **Small corrections.** Every few seconds on a straight the hand drifts about a centimetre off the line and steers back, and less than that where `free` leaves no room for it.
4. **Wheels.** They roll as far as the floor passes under them. Each one stands on its own ground, on a ramp as at a kerb: the driven wheels carry the vehicle, and the others move on their springs. How the vehicle tips comes from all of them. Casters swing round when the direction changes. Steered wheels turn round one common centre.
5. **Grip.** The fingers close until this figure's own skin touches the knob, the bar and the thumb lever. While a stick tilts, the skin stays on the same spots of the knob. While a bar turns, the palms swivel on the grips to keep the wrists in range. Near the stops of a tiller a hand holds the bar more with its fingertips than with the whole grip. Where the inner wrist cannot follow, that hand lets go and comes back later. A hand comes down on its control from above, open, and closes once it is there, by the lowest way on which no skin goes into the control. A moment before the motor answers, its weight shifts over the stick: the wrist rolls a few degrees and the free fingers curl on that side.
6. **Trunk and arms.** The trunk leans and turns only as far as the arms need. Where an armrest does not go high enough, it leans on it by up to 6°. It gives with starts, stops and bends like that of a [passenger](pushing.md#seat-a-passenger). On a slope it tips with the seat, then comes back by three quarters of the way to the upright and settles. The neck makes up for the rest.
7. **Eyes.** They jump from point to point on the way 1.5 s ahead, and head and trunk follow. The driver glances at the control before taking it, and looks over the shoulder before and while reversing, on the side that the back swings to.

Planning a route takes 2 to 4 ms, a way through a corridor 10 to 15 ms, `sampleDrive` 3 µs on a level floor and 7 µs on a ramp, `fitDriver` 0.3 to 0.4 s and a posed frame about 2 ms, most of it for the face, the seat contact and the joints of the figure.

### Compared with measurements

Medians of ten people who have used a power chair for years, in their own chairs ([Sorrento et al. 2011](https://pmc.ncbi.nlm.nih.gov/articles/PMC3127827/)):

| | Model | Measured |
|---|---|---|
| 90° bend forwards, time | 5.4 s | 4.4 s |
| 90° bend forwards, joystick movements | 1 | 1.4 |
| Half a turn on the spot, time | 5.1 s | 5.8 s |
| Half a turn on the spot, joystick movements | 1 | 2.1 |
| 5 m backwards, time | 10.1 s | 8.4 s |

Drivers look 1 to 2 s ahead on their way ([Schnebelen et al. 2019](https://pmc.ncbi.nlm.nih.gov/articles/PMC6694758/)). The delay and acceleration of the motors, the pace on ramps and the size of the corrections are assumptions.

The formulas of the search are arranged as in [OMPL](https://ompl.kavrakilab.org), whose [notice](../src/solvers/OMPL-NOTICE.txt) ships with the package.
