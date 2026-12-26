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
