# Driving a car and riding an e-scooter

An adult gets into a car, puts on the belt, steers, changes gear and looks over a shoulder. Or stands on an electric scooter, pushes off, leans into a bend and stops with one foot down. Seat, column, hands and feet are fitted to whoever sits or stands there, in whatever they wear. Everything is a function of time, so you can seek to any frame.

```js
import { evaluateDriving, fitCarDriver, fitSeatbelt, planDriving } from 'parametric-human/solvers/driving';
import { createCar, createSeatbelt, moveCar, moveSeatbelt } from 'parametric-human/props/vehicle';

const driver = fitCarDriver(human);
const car = createCar(driver.car);
const belt = fitSeatbelt(driver);
const band = createSeatbelt(belt.lay());
car.add(band);
scene.add(human.root, car);

const plan = planDriving(driver, {
  duration: 9,
  turns: [{ time: 1, angle: 270 }, { time: 4, angle: 0 }],
  gears: [{ time: 7.6, gear: 4 }],
});

function draw(seconds) {
  const state = evaluateDriving(driver, plan, seconds, { belt });
  moveCar(car, state);
  moveSeatbelt(band, state.belt);
}
```

Lengths are in metres and times in seconds. Options and records take degrees, the returned `steer` and `lean` are in radians. +Z is ahead and +X is to the person's left.

## The car

`createCar(car, { level, shell, colors })` draws the driver's place: seat, steering wheel, three pedals and a footrest, gear lever, door, sill, roof rail and belt points. `level` is `'crowd'`, `'live'` or `'still'`. `shell: 'cell'` cuts the body of the car open around the driver, `'open'` leaves only what the driver touches.

`car` is a set of measures. Name the ones that differ from `CAR`:

```js
import { readCar } from 'parametric-human/props/vehicle';

const right = readCar({ drive: 'right' });
const low = readCar({ sill: { top: .44 }, wheel: { radius: .175 } });
```

| Measure | What it sets |
|---|---|
| `drive` | `'left'` or `'right'`. The pedals keep their order. |
| `floor`, `half`, `roof` | height of the floor, middle of the seat to the door, height of the roof |
| `seat` | `hip` is the place of the hip joints, `slide` and `lift` the range of the seat, `back` and `cushion` its angles |
| `wheel` | `at`, `radius`, `grip` (radius of the rim), `rake`, the ranges `reach` and `rise`, and the lock `turn` |
| `pedals` | place, size, tilt, travel and hinge of `gas`, `brake`, `clutch` and `rest` |
| `gear` | the knob and the distances between the gates |
| `opening`, `sill` | the outline of the door opening as `[z, y]` corners, and the sill |
| `door` | hinge, thickness, widest angle and the pull |
| `belt` | the guide on the pillar, the anchor, the buckle and the width of the band |

`moveCar(car, state)` takes the state that a solver returns, or any part of it: `position`, `quaternion`, `setting`, `steer`, `pedals`, `gear`, `door` and `buckled`.

## Sit at the wheel

`fitCarDriver(human, car, { seat })` sets the seat height for headroom, leans the backrest further back for a tall person whose head still meets the roof, slides the seat so the knee stays bent with the clutch down, and brings the column to the hands. It closes both hands round the rim and one over the gear knob, on the figure's own skin. Fix any of `slide`, `lift`, `back`, `reach` and `rise` in `seat` to set them yourself. Fit again after a change of clothes.

`planDriving(driver, options)`:

| Option | What it holds |
|---|---|
| `turns` | `{ time, angle, seconds, technique }`. The angle of the wheel in degrees, clockwise positive. |
| `technique` | `'hand_over_hand'` (the default) or `'pull_push'`. Small turns keep both hands where they are, which is `'fixed'`. |
| `gears` | `{ time, gear }`, from -1 to 6. The clutch goes down and the foot leaves the accelerator. |
| `gear` | the gear at the start |
| `reaches` | `{ time, seconds, to }`. The index finger goes to the screen, or to a point `[x, y, z]`. |
| `looks` | `{ time, seconds, at }` with `at` one of `left_mirror`, `right_mirror`, `inside_mirror`, `left_shoulder`, `right_shoulder`, `gear`, `screen`, `dials`, or a point |
| `pedals` | `{ time, seconds, gas, brake, clutch }`, from 0 to 1 |
| `cruise` | how far the accelerator is down in between |

In hand over hand, the outer hand pushes the rim up while the other lets go, crosses over the arm and pulls down from the top. In pull and push, each hand stays on its own side: one moves the rim, the other slides along it to meet it. A hand that has the rim never slips on it. A turn that needs more time than it has is an error, and so is a gear change in the middle of one.

`evaluateDriving(driver, plan, seconds, { vehicle, life, belt })` poses the figure and returns the state for `moveCar`, with `hands`, `feet`, `look` and `belt`. `vehicle` is `{ position, quaternion }` of the car in the world, and an [idle life](life.md) as `life` breathes and blinks.

## The belt

`fitSeatbelt(driver)` gives a three-point belt with two answers. `lay()` puts it over the body as it is posed now, and `stow()` hangs it on the pillar. Lay it after each pose or change of detail level, or pass it as `belt` and draw what comes back in `state.belt`.

On figures with moving cloth, the webbing presses a shallow channel into shirts, coats and trousers. The cloth springs back when you stow the belt or change the pose. Laying the belt again at the same pose leaves the same impression. For a passenger, rest the palms near the knees so that the wrists clear the lap strap. The belt adapts to the clothes and leaves the joints where you set them.

The band runs from the guide over the collarbone and breastbone to the buckle, and low across the hips to the anchor. It is as short as the body lets it be, so it goes between or over the breasts, over a coat and under a belly, and bridges the hollows between. It lies on the outermost layer, so it follows breath, turns and [chest shapes](chest.md). `checkSeatbelt(driver, worn)` measures the fit: `through` is how far the body stands out in front of the band, and `touching` the share of the band that lies on something.

## Get in and out

```js
import { evaluateCarEntry, planCarEntry } from 'parametric-human/solvers/driving';

const entry = planCarEntry(driver, { style: 'legs_first' });

function getIn(seconds) {
  const state = evaluateCarEntry(driver, entry, seconds, { belt });
  moveCar(car, state);
  moveSeatbelt(band, state.belt);
}
```

| Option | What it holds |
|---|---|
| `direction` | `'in'` or `'out'` |
| `style` | `'legs_first'`: the inner foot goes over the sill, the head under the roof rail, the hips onto the seat and the outer foot after them. `'seat_first'`: down onto the seat with both feet on the road, then round with one leg after the other. |
| `seconds` | how long it takes |
| `open` | how far the door stands open, from 45 degrees |

The driver bends the knees and tips forward at the hips to clear the roof rail. The planner checks the head and chest against the opening as the driver turns. If the head does not fit, `planCarEntry` throws an error with `reason: 'clearance'`. One hand braces against the door frame or the rim. The other rests on the thigh. In a seat-first turn the hand beside the hinges holds the pull of the door. The last frame is the first frame of `evaluateDriving`.

## Ride an e-scooter

```js
import { evaluateScooterRide, fitScooterRider, planScooterRide } from 'parametric-human/solvers/scooter';
import { createEScooter, moveEScooter } from 'parametric-human/props/vehicle';

const rider = fitScooterRider(human, {}, { front: 'left' });
const scooter = createEScooter(rider.scooter);
const ride = planScooterRide(rider, {
  duration: 12, speed: 0, cruise: 4.5, pushes: [.6, 1.7],
  turns: [{ time: 4, seconds: 1.5, radius: 9 }],
  brake: { time: 7.5, to: 0 },
});

const roll = seconds => moveEScooter(scooter, evaluateScooterRide(rider, ride, seconds));
```

The front foot stays on the deck. The rider bends the supporting knee and looks ahead as the rear leg pushes off, swings back and returns to the deck or goes straight into the next kick. `fitScooterRider` takes the measures that differ from `E_SCOOTER`, such as `{ bar: { height: 1.2 } }`, and `front`, the foot that stands ahead.

| Option | What it holds |
|---|---|
| `speed`, `cruise` | the speed at the start, and the one that the motor goes up to, in m/s |
| `throttle` | when the motor sets in |
| `pushes` | the times at which the foot meets the road |
| `turns` | `{ time, seconds, radius }`, with a positive radius to the right |
| `bumps` | `{ time, height, length }` of a ridge across the road |
| `brake` | `{ time, to }`, the speed to come down to. At 0 a foot goes to the road. |
| `position`, `yaw` | where the ride starts |

The scooter leans by atan(v² / g r) and the handlebar turns with the bend. A bend that needs more than 27 degrees is an error. The knees take up bumps, the trunk leans into the motor and back against the brake, and two fingers pull the lever. `evaluateScooterRide` returns the state for `moveEScooter` with `speed`, `lean`, `feet`, `hands` and `down`, which is 1 while a foot is on the road.

## Sources

- Hand positions, hand over hand, and pushing and pulling: [Saskatchewan Driver's Handbook, Steering](https://sgi.sk.ca/handbook/-/knowledge_base/drivers/steering).
- The lie of the belt, across the middle of the chest and low over the hips: [NHTSA, Seat Belts](https://www.nhtsa.gov/vehicle-safety/seat-belts).
- Ways into and out of a car: Ait El Menceur et al., [An automatic method to identify human alternative movements: application to the ingress movement](https://jamris.d.tomp.pl/index.php/JAMRIS/article/view/19), and [Senior Drivers' Body Movement Strategies for Getting in and out of Cars](https://doaj.org/article/af7399d4240c450a97cbb261af27dc7c), Vehicles 2023.
- The rider's part in keeping a scooter up: Garman et al., [Micro-Mobility Vehicle Dynamics and Rider Kinematics during Electric Scooter Riding](https://doi.org/10.4271/2020-01-0935), SAE 2020-01-0935.
- The lean in a steady turn: [Bicycle and motorcycle dynamics](https://en.wikipedia.org/wiki/Bicycle_and_motorcycle_dynamics).

The measures of the car and the scooter, the timing of the movements and the angles of the trunk are estimates for a middling car and rider.
