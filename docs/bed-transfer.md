# Getting into and out of bed

An adult bends one knee, rolls onto the shoulder and hip nearest the edge, braces on the mattress and swings both feet down. Stop on the edge or continue to standing. For someone already at rest, see [Lying down](lying.md).

Getting up over the hip and elbow is the way of older people more than of young ones. Older women turned and bent the trunk sideways more often, and leaned more on hip and elbow ([Alexander and others 1995](https://doi.org/10.1111/j.1532-5415.1995.tb05804.x), 17 older and 22 young women). The times of the motion are our own choice.

```js
import { planBedTransfer } from 'parametric-human/solvers/bed-transfer';

const bed = { height: .52, width: 1.4, length: 2.1, softness: .02, edgeSide: 'right' };
const exit = planBedTransfer(human, { motion: 'bed_exit', bed });
scene.add(human.root);

function show(seconds) {
  const frame = exit.evaluate(seconds);
  renderer.render(scene, camera);
  return frame.phase;
}

show(0);
show(exit.duration);
```

Pass an assembled adult as `human`. Planning fits the motion to this person and their clothes. Call `evaluate(seconds)` to pose the figure directly, in any order. Times outside the motion hold the nearest end. Replan after changing the person, scale or clothing.

| Motion | Options |
| --- | --- |
| `bed_exit` (default) | Start on the back. Use `posture: 'lateral'` to start on the side or `stand: false` to finish sitting. |
| `bed_entry` | Start standing. Use `stand: false` to start sitting or `posture: 'lateral'` to finish on the side. |
| `roll_over` | Turn from back to side. Use `from: 'lateral'` for side to back. |

```js
const entry = planBedTransfer(human, { motion: 'bed_entry', stand: false, bed });
entry.evaluate(entry.duration / 2);
const turn = planBedTransfer(human, { motion: 'roll_over', from: 'lateral', bed });
turn.evaluate(0);
```

## Place the bed

The floor is at Y = 0. Centre the bed at X = Z = 0 with the head towards −Z. Left and right belong to the person on their back. The left edge is at X = `width / 2` and the right edge at X = `-width / 2`. Leave room for the feet and the standing figure on that side.

All lengths are in metres. The defaults are 1 wide, 2.1 long and .5 high, with a firm mattress and the left edge. `softness` is the compression under load, from 0 to .12. Draw the flat supporting surface at `exit.surface` (height less compression). The plan includes the resolved `bed` dimensions.

The supported height after compression is 38–92% of the person's leg length, measured from hip to ankle. Above 76% the feet hang while the person sits on the edge, and reach the floor as the hips slide off. Use at least one leg length of width and two of length. An error names the heights or the size that suit this person. Allow extra room at the head and foot for a tall person. The bed is flat, without rails or a backrest.

## Add the pillow

The head lies on a pillow on the back and on the side, and during the roll. The plan picks one that suits the width of the shoulders. `exit.pillow` gives its untouched size and place: `{ x, z, height, length, width }`, lying on the supporting surface. `exit.pressed(x, z)` is the world height of its cover at the last evaluated moment, with a hollow under the head.

```js
exit.evaluate(0);
const { x, z, height } = exit.pillow;
console.log(exit.pressed(x, z) < exit.surface + height); // true under the head
```

## Find a moment

`duration` and the entries in `times` are seconds from the beginning of the chosen motion. `times.side` marks the side-lying pose. A transfer also has `times.seat` for the seated pose, and `times.chair` where the [standing or sitting motion](solvers.md#chair-transfers) meets it when enabled.

```js
const onEdge = exit.evaluate(exit.times.seat);
console.log(onEdge.time, onEdge.phase, onEdge.pelvis.toArray());
```

The returned frame gives the clamped time, phase and midpoint of the two hip joints in world metres. Phases are `prepare`, `roll`, `lateral`, `push` or `lower`, `seated` and the chair solver's own phases.
