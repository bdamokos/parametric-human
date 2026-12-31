# Gates and touchscreens

Adults tap their way through a ticket gate as they walk, and tap and swipe on the screen of a ticket or cash machine. For a reader on a wall, use the [kiosk solver](../CONTRACT.md).

## Ticket gates

```js
import { createGateProps } from 'parametric-human/props/gate';
import { createGateTap } from 'parametric-human/solvers/gate';

const props = createGateProps({ mode: 'card', side: 'right' });
const gate = createGateTap(human, { props, hand: 'right', position: [2, 0, 5], yaw: Math.PI / 2 });
for (const root of gate.props) scene.add(root);

function draw(seconds) {   // from 0 to gate.duration
  const { phase, open } = gate.sample(seconds);
  return { phase, open };
}
```

`position` is the floor in the middle of the lane, beside the reader, and `yaw` turns the lane about +Y. At 0 people walk through along +Z. The person starts 2.8 m `before` the reader and stops 2.8 m `after` it.

| Option of `createGateProps` | Values |
| --- | --- |
| `mode` | `card` (default), `phone` or `watch` |
| `side` | The cabinet with the reader, `right` (default) or `left` of whoever walks through |
| `lane`, `height` | Width of the lane, 0.62 m, and height of the reader, 1.03 m |
| `tilt` | Degrees by which the reader leans towards the person, 25 |

Without a `pause`, the walk goes on beneath the tap. The person slows by a fifth near the reader, the hand comes over the edge of the cabinet, lies on the reader and turns on it as the body goes by. The feet move as they do in the plain walk, which is in `gate.walk`. Before `events.reach` and after `events.swing` the rest of the body does too, apart from the head and eyes, which look for the reader, and the free arm, which stays close to the body between the cabinets. Broad people hold their forearms in front of the body until the way is wide again, and tall people bend down to a low reader. With a `pause` in seconds the person stops at the reader and then walks on.

`createGateTap` tries several ways to hold the device out and takes the easiest for the arm. It checks that way through the movement and raises a `RangeError` if the hand cannot reach the reader. A sample reports `contact`, the `gap` in metres between the device and the reader, whether the reader is lit (`active`) and how far the wings are `open`. Times of the parts are in `gate.events`: `reach`, `touch`, `leave`, `swing`, `open` and `pass`.

## Touchscreens

```js
import { createTerminalProps } from 'parametric-human/props/terminal';
import { createScreenTouch } from 'parametric-human/solvers/terminal';

const props = createTerminalProps({ kind: 'cash', stance: 'wheelchair', tilt: 32 });
const machine = createScreenTouch(human, { props, hand: 'right', gestures: [
  { type: 'swipe', from: [0.8, 0.45], to: [0.3, 0.45] },
  { type: 'tap', at: [0.75, 0.85] },
] });
for (const root of machine.props) scene.add(root);

function draw(seconds) {
  return machine.sample(seconds).touch;   // { down, type, index, u, v, key }
}
```

Points on the screen run from 0 to 1, from the left and from the top. The tip of the index finger rests on the glass in a tap and stays on it for the whole swipe. A row of cards on the screen follows the finger and coasts after it. `touch.key` names the key beneath the finger. The person looks at the next point, leans in as far as the reach asks for and rests the other hand. The finger points up, level or down as the height of the person asks for. A hand that hangs lower than a screen that lies back comes up beside it and takes a little longer.

| Option of `createTerminalProps` | Values |
| --- | --- |
| `kind` | `ticket` (default), an upright portrait screen, or `cash`, a tilted landscape screen |
| `stance` | `standing` (default) or `wheelchair`, with a lower screen, room for the knees and a chair |
| `tilt` | Degrees from upright, 0 to 75 |
| `height`, `size` | Middle of the screen above the floor and its width and height, in metres |
| `texture` | A texture for the screen in place of the drawn one |

Set the distance from the feet or the chair with `forward` and `lateral` in `createScreenTouch`. Taller people stand further back if you leave out `forward`. The machine stands at `origin` and `yaw` turns it with the person. A gesture out of reach raises a `RangeError`. The time between two touches grows with the distance and shrinks with the size of a key. Give a gesture `seconds` to set how long the finger stays down.
