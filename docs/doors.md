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
| `handle.height`, `handle.backset`, `handle.turn` | Height, distance from the edge, degrees until the latch is free | 1, .06, 38 or 55 |

`doorAt(door, { angle, handle })` returns where the leaf and the handle are, each as `{ position, quaternion }` in the world. `createDoor(door, { colors })` returns `{ root, leaf, handle, set, dispose }`.

## The person

`planDoor(human, options)` takes:

- `door`, as above
- `start`: `{ distance }` in metres before the place where the person stops, or `{ x, z, yaw }` in the world
- `through`: how far past the middle of the wall the walk ends, 1.4 by default
- `hand`: `'auto'`, `'left'` or `'right'`. `'auto'` takes the hand beside the handle: on the latch side for a push, and for a pull on the hinge side, because the person then stands beside the latch. The other hand often works for a push, seldom for a pull.
- `close: 'behind'` lets the leaf fall shut by itself, as with a closer, once the body is out of its way
- `speed`, `walker` and `seed`, as in [walking](walking.md)

The plan has `duration`, `hand`, `stance`, `door(t)` and `events` in seconds: `reach`, `arrive`, `grasp`, `unlatch`, `open`, `swap`, `onLeaf`, `release` and `pass`, then `close` and `shut` if the door closes. `evaluateDoor(human, plan, t)` poses any moment in any order and returns `{ angle, handle }` in degrees. A door that this person cannot pass without touching it throws a `RangeError` that says what to change.

## How it moves

- The hand sets off before the last step lands. It opens on the way, closes round the handle, and is fixed to it until it lets go.
- For a push the person stands in front of the handle and follows the leaf. For a pull they stand beside the latch, clear of the swing, and go round the edge.
- The walk through begins while the leaf still turns. The planner tries times from the quickest on, until trunk, legs and the free arm stay 2 cm clear of the leaf and the frame, or 7 mm where a door is too narrow for that.
- Once the leaf is a little open the hand goes over from the handle to the leaf (`swap` to `onLeaf`): flat on its face for a push, round its edge to the back for a pull. It stays there until the leaf is 57 to 75 degrees open for a push, 47 to 75 for a pull, and less where the arm does not reach. The leaf slows down by itself.

The leaf's angle is a minimum-jerk curve, the shape that [Flash and Hogan (1985)](https://doi.org/10.1523/JNEUROSCI.05-07-01688.1985) found for reaching. The timing, the lean of the trunk and the size of the hardware are choices.

For doors on an accessible route in the United States, the [2010 ADA Standards](https://www.ada.gov/law-and-regs/design-standards/2010-stds/) ask for a clear width of 815 mm with the door open 90 degrees, hardware 865 to 1220 mm above the floor that works without tight grasping, pinching or twisting of the wrist, and at most 22 N to push or pull an interior hinged door (sections 404.2.3, 404.2.7 and 404.2.9). `readDoor` does not check them.
