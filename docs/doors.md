# Doors

Give the place of a door. The figure walks up, takes the handle, opens the leaf and goes through.

```js
import { createDoor } from 'parametric-human/props/doors';
import { evaluateDoor, planDoor } from 'parametric-human/solvers/doors';

const door = { width: .9, position: { x: 2, z: 5 }, yaw: 0, hingeSide: 'left', opens: 'push', handle: { type: 'lever' } };
const plan = planDoor(human, { door, start: { distance: 2.5 } });
const prop = createDoor(door);
scene.add(prop.root);

function draw(seconds) {
  prop.set(evaluateDoor(human, plan, seconds));
}
```

## The door

Everything is told from the side of the person who starts. They go through the opening along `yaw`: 0 is +Z, positive degrees turn left. Lengths are in metres.

| Field | Meaning | Default |
| --- | --- | --- |
| `width`, `height`, `thickness` | The leaf | .9, 2.05, .04 |
| `wall` | How thick the wall is. The leaf lies flush with the side it opens to. | .1 |
| `position`, `yaw` | Middle of the opening on the floor, halfway through the wall | 0, 0 |
| `hinge: { x, z, yaw }` | The hinged edge of the opening, in place of `position` and `yaw` | |
| `hingeSide` | Hinges on the `'left'` or `'right'` of that person | `'left'` |
| `opens` | `'push'` goes away from the person, `'pull'` comes towards them | `'push'` |
| `maxAngle` | Degrees, 60 to 180 | 90 |
| `handle.type` | `'lever'`, `'knob'`, or `'pull_bar'` with a push plate on the other face | `'lever'` |
| `handle.height`, `handle.backset`, `handle.turn` | Centre height, distance from the edge, degrees until the latch is free | Height 1 m for a lever or knob, 1.1 m for a pull bar. Backset .06 m. Lever 38°, knob 55°, pull bar 0°. |

`doorAt(door, { angle, handle })` returns where the leaf and the handle are, each as `{ position, quaternion }` in the world. `createDoor(door, { colors })` returns `{ root, leaf, handle, set, dispose }`.

## The person

Pass the door and any of these options to `planDoor(human, options)`.

- `door`, as above
- `start` sets `{ distance }` in metres before the place where the person stops, or `{ x, z, yaw }` in the world.
- `through` sets how far past the middle of the wall the walk ends, 1.4 m by default.
- `hand` takes `'auto'`, `'left'` or `'right'` and selects the hand on the hardware. With `'auto'`, a push starts with the latch-side hand. A pull starts with the hinge-side hand because the person approaches from beside the latch. The planner can try the other hand if the first route fails. On a push the hinge-side hand takes over on the leaf.
- On a narrow pull door, try the hinge-side hand if the latch-side hand cannot follow the leaf.
- `close: 'behind'` lets the leaf close by itself once the body clears its swing.
- `speed`, `walker` and `seed`, as in [walking](walking.md)

The plan has `duration`, `hand`, `leafHand`, `stance`, `door(t)` and `events` in seconds: `reach`, `arrive`, `grasp`, `unlatch`, `open`, `swap`, `onLeaf`, `release` and `pass`, then `close` and `shut` if the door closes. `leafHand` gives the side taking over at `onLeaf`. `evaluateDoor(human, plan, t)` poses any moment in any order and returns `{ angle, handle }` in degrees. When the planner finds too little clearance to pass or the handle is out of reach, it throws a `RangeError` that says what to change.

## How it moves

- The person looks at the handle before reaching and then looks through the opening. The hand closes on the hardware before the leaf moves and stays with the handle as it turns. On a lever the palm lies on top and the fingers reach round it from the far side. A knob sits at the roots of the fingers, with the fingertips and the thumb round its widest part. A hand on a push door comes straight on to the leaf and goes straight off it before it moves back to the body. When the palm presses the leaf, the fingers give against the surface and keep their spacing.
- On a push the person takes one step into the opening as the handle moves. The walk nearly stops while the other hand comes up to the panel at the height of the breastbone. Then the person walks on with the leaf, with the elbow bent and pointing down. On a pull they keep hold of the handle and take a step or two back with it, until the handle is straight in front of the shoulder and the free edge can swing past. The elbow stays bent beside the body. The hand lets go at 60 degrees, or from 45 degrees where the wrist can follow no further. The leaf swings on to about 80 degrees, slowing down, and the person walks through with both arms free. The planner checks clearance from the leaf and frame.
- The leaf pauses from `swap` to `onLeaf` while the hand changes holds. On a push the palm lands on the near face. On a pull the hand keeps the handle, and `swap` and `onLeaf` coincide with `release`. If you ask for the latch-side hand, it may have to move on to the free edge or press the far face beside it. After `release` the leaf slows to a stop within 14 more degrees on a push and 35 on a pull.

The leaf's angle is a minimum-jerk curve, the shape that [Flash and Hogan (1985)](https://doi.org/10.1523/JNEUROSCI.05-07-01688.1985) found for reaching. The timing, the lean of the trunk and the size of the hardware are choices.

For doors on an accessible route in the United States, the [2010 ADA Standards](https://www.ada.gov/law-and-regs/design-standards/2010-stds/) ask for a clear width of 815 mm with the door open 90 degrees, hardware 865 to 1220 mm above the floor that works without tight grasping, pinching or twisting of the wrist, and at most 22 N to push or pull an interior hinged door (sections 404.2.3, 404.2.7 and 404.2.9). `readDoor` does not check them.

## Heavy doors

`planDoorForce` works out what a door asks of the hand and sets the feet and the body against it. It lies over a plan of `planDoor`.

```js
import { evaluateDoorForce, planDoorForce } from 'parametric-human/solvers/door-force';

const fireDoor = { width: .95, opens: 'push', handle: { type: 'pull_bar' } }, heavy = createDoor(fireDoor);
const load = planDoorForce(human, planDoor(human, { door: fireDoor, lever: .42 }), { mass: 60, closer: 4 });

function drawHeavy(seconds) {   // from 0 to load.duration
  const { angle, handle, force } = evaluateDoorForce(human, load, seconds);
  heavy.set({ angle, handle });
  return force.vector;   // newtons, in the world
}
```

- `mass` of the leaf, 5 to 200 kg (default 40)
- `closer`: the power size of the door closer, 0 for none to 6 (default 3)
- `moment`, instead of `closer`: what the door asks in N·m, see [a door that you have measured](#a-door-that-you-have-measured)
- `person`: `{ mass, strength }`, as `pusher` in [pushing](pushing.md)
- `lever`, an option of `planDoor`, moves the second hand of a push away from the hinges, 0.26 to 0.6 m. Near them a hand needs far more force. Use about 0.42 m for a heavy door.

`load` has the `peak` force in newtons, the hardest `moment` about the hinges in N·m, its own `events` and `duration`. A heavy leaf takes longer: the person opens it up to half as fast until the force stays below a quarter of their weight. `sampleDoorForce(load, seconds)` gives the force without a figure: `vector`, the part `normal` to the leaf, the `moment` about the hinges and the `rise` of the force above level, in degrees.

The force in the hand is the moment over its distance from the hinges. The moment has three parts: the inertia of the leaf, the closer, and 1 N·m in the hinges. Closers follow EN 1154, with the middle of the range of the standard for the closing moment near the latch, the least moment on the way and the least efficiency:

| Size | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| Near the latch, N·m | 11 | 15.5 | 22 | 31.5 | 45.5 | 70.5 |
| On the way, N·m | 2 | 3 | 4 | 6 | 8 | 11 |
| Efficiency | 50% | 50% | 55% | 60% | 65% | 65% |

People do not push level. The force leans towards the line from the shoulder to the hand, with a slope of 0.84 between the two angles ([Hoffman, Reed and Chaffin 2007](https://doi.org/10.1177/154193120705101513)). A hand below the shoulder therefore pushes down as it pushes and pulls up as it pulls.

Up to about 40 N to free the door, people stand as `planDoor` has them, and only lean a little. Against more they set one foot behind the other on the way to the door, 0.16 m apart for 60 N and 0.4 m for 135 N. The hand closes, and the body takes about half a second to lean on the door before it moves. In a push the weight goes behind the ball of the rear foot and the trunk leans up to 24 degrees. In a pull the front foot stands near the door and the body hangs back from its heel at the end of the arm, with the trunk up to 10 degrees behind the vertical and the knees a little bent. The hips go where the moment of the force about that foot is balanced, as far as the arm reaches and the face stays off the leaf. As the door gives way the lean eases, and the next step starts from the foot that is behind. How far apart the feet are and how far the trunk leans are choices, made by eye.

On a push the first hand stays on the bar until the other one has the leaf. The forearm turns with the leaf because the hand keeps its hold.

### A door that you have measured

A door that sticks, a rubber seal, wind on the leaf or a garden gate is no closer. Give its moment about the hinges in N·m, as a number or as a function of the opening angle in degrees:

```js
// 80 N with a spring scale, square to the leaf and 0.75 m from the hinges, until the seal lets go. Then 16 N.
const sealed = angle => angle < 2 ? 80 * .75 : 16 * .75;
const stiff = planDoorForce(human, planDoor(human, { door: { ...fireDoor, opens: 'pull' } }), { mass: 35, moment: sealed });
stiff.peak;     // newtons in the hand
stiff.moment;   // N·m about the hinges, with the inertia of the leaf
```

To measure it, pull the leaf open slowly with a spring scale held square to it, and multiply the force by the distance of the scale from the hinges. That includes the friction of the hinges, so nothing is added for them. The inertia of the leaf comes on top, from its `mass`. A moment is from 0 to 1000 N·m. One that takes more than 60% of the weight of the person in the hand raises a `RangeError`, because their shoes would slip.

The force at the handle is the moment over the distance of the handle from the hinges, 0.89 m on a leaf of 0.95 m:

| Moment, N·m | At the handle, N | |
|---|---|---|
| 20 | 22 | most that the [ADA Standards](https://www.access-board.gov/ada/guides/chapter-4-entrances-doors-and-gates/) of the US allow for interior doors, fire doors aside (5 lbf) |
| 28.5 | 32 | most that [Approved Document M](https://www.gov.uk/government/publications/access-to-and-use-of-buildings-approved-document-m) allows in England for the first 30 degrees (30 N at the free edge), then 21 N·m |
| 41 | 46 | a closer of size 3 near the latch, as above, with its efficiency and the hinges |
| 109 | 123 | a closer of size 6 |

Closers put many people at a disadvantage who have little strength in the upper body, push a pram or carry something heavy (Approved Document M, volume 2, 2.14).

[Chang and Drury 2007](https://doi.org/10.1016/j.apergo.2006.04.023) watched 2400 uses of doors and advise a restoring torque below 30 N·m. That is what the closer gives back: 22 N·m for size 3 and 31.5 N·m for size 4.
