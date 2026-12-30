# Opening a packet

An adult starts with the packet in both hands and finishes holding it open. Plan once per figure, then sample in seconds. The film and the hands share the same points on the wrapper, including when you scrub backwards through the tear.

```js
import { createHelperDriver } from 'parametric-human';
import { planPacketOpening } from 'parametric-human/solvers/packets';
import { createPacketProp } from 'parametric-human/props/packets';

const plan = planPacketOpening(human, {
  packet: 'snack_pouch', hand: 'left', difficulty: .9, tryHandsFirst: true,
});
const prop = createPacketProp(plan.packet);
const helpers = createHelperDriver(human);
scene.add(human.root, prop.root);

function draw(seconds) {
  const frame = plan.sample(seconds);
  prop.apply(frame);
  helpers();
  renderer.render(scene, camera);
}
```

The example shows the hands tugging once, then changing grip to bring a corner to the front teeth. The jaw clamps while the hands pull down. The torn strip stays attached at the far edge. To start with the lift to the mouth, use `method: 'teeth'` and omit `tryHandsFirst`.

| `packet` | Default `method` | Action |
| --- | --- | --- |
| `chips_bag` (default) | `peel` | Pinch the front and back lips and pull them apart until the seam gives. |
| `snack_pouch`, `sauce_sachet` | `tear` | Pull the strip above the notch away from the body. |
| `tray_lid` | `peel_lid` | Hold the cup steady and lift the tab back across the rim. |

Choose `peel`, `tear` or `teeth` for a flexible packet. The cup takes only `peel_lid`. The working `hand` defaults to `right`. Raise `difficulty` from 0 to 1 for a longer pull and more recoil. It defaults to 0.4. Above 0.65 the hands make a second attempt. With `tryHandsFirst: true` and no explicit method, a flexible packet switches to the teeth after the first tug at difficulty 0.75 or higher.

For a seated adult, pass a seat height in metres or the `pose` from [planSitting](sitting.md). With neither option the figure stands. The plan copies the starting pose, keeps the root and legs, and controls the arms, gaze and facial effort.

```js
const seated = planPacketOpening(human, { packet: 'tray_lid', seat: .45 });
const cup = createPacketProp(seated.packet);
cup.apply(seated.sample(seated.duration));
cup.dispose();
```

`plan.sample(t)` clamps time to the interval from 0 to `plan.duration`. It poses the figure, including arm and finger joints, and returns the underlying `pose`, the solved `arms` and the deformable `packet`. Use `plan.pop` for the instant the seal starts to yield. A failed pull has a `plan.reset`. A bite has `plan.bite` (arrival) and `plan.release` (jaw starts to open).

Put the prop under an untransformed scene root. Its position and contact points are in world metres and its rotation is an xyzw quaternion. `packet.contacts.left` and `.right` each give a `point` and a `held` flag. The point is the pinch centre, or the centre of the cup for its supporting hand. Call `prop.dispose()` to detach the prop and release its geometry and materials.
