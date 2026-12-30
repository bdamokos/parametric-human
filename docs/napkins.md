# Napkins and tissues

Give a dressed adult a folded napkin or a tissue. Plan once for that figure, then sample in seconds. Each call to `napkinAt` poses the person, including the fingers and joint helpers, and returns the sheet at that instant. You can scrub backwards or jump straight to a contact.

```js
import { planNapkin } from 'parametric-human/solvers/napkins';
import { createNapkin, updateNapkin } from 'parametric-human/props/napkins';

const plan = planNapkin(human, { action: 'nose_blow', pull: true, hand: 'left' });
const tissue = createNapkin(plan.kind);
const box = createNapkin('tissue_box');
scene.add(human.root, tissue.root, box.root);

function draw(seconds) {
  const state = plan.napkinAt(seconds);
  updateNapkin(tissue, state);
  updateNapkin(box, state);
  renderer.render(scene, camera);
}
draw(plan.contact);
```

The box origin is the centre of its slot. Put a tabletop 0.085 m below `state.box.position.y`. The table and chair belong to your scene. Keep the props under an untransformed scene root. Call `tissue.dispose()` and `box.dispose()` when you remove them.

## Choose a movement

| `action` | What happens |
| --- | --- |
| `lap_place` | Both hands start on a folded rectangle, shake it open, lay it over the seated thighs and let go. Use cloth or paper. |
| `mouth_dab` | Press the folded edge to one corner of the mouth. This is the default action. |
| `mouth_wipe` | Draw the edge from the opposite corner towards the working hand. |
| `hand_wipe` | Offer the other palm and wipe along its fingers and back. |
| `tissue_pull` | Lift a tissue out of the box and lower it in the same hand. |
| `nose_blow` | Draw breath, cover the nostrils, blow and wipe down. |
| `nose_wipe` | Wipe down from the nose without the effort of blowing. |
| `eye_dab` | Blink as a folded corner touches the cheek beneath the eye on the side of the working hand. |

Set `hand` to `'left'` or `'right'` (default). The sheet starts in that hand unless you request a pull. Use `pull: true` to start with a tissue at the box before another action. Nose and eye actions and pulls default to `'tissue'`. The others default to `'cloth_napkin'`. Choose `kind: 'paper_napkin'` for sharper creases. The optional second argument to `createNapkin` takes a Three.js colour in `color`.

```js
const lap = planNapkin(human, { action: 'lap_place', seatY: .46 });
const cloth = createNapkin(lap.kind, { color: 0x94b6ca });
scene.remove(tissue.root, box.root);
scene.add(cloth.root);
updateNapkin(cloth, lap.napkinAt(lap.duration));
```

Use `seat: true` for a chair (`seatY` defaults to 0.45 m). Lap placement seats the figure automatically. Pass an existing pose with `pose` to keep its placement and joint controls. Use a forward-facing seated pose with the knees in front for lap placement. Replan when changing the figure, its clothing or its seat.

The plan reports `duration`, `contact` and `release` in seconds. For a pull alone the contact interval is the extraction. For a combined action it is the time at the face or hand. Time clamps to the two endpoints. The returned `positions` are XYZ triples in world metres. `updateNapkin` copies them into the same geometry each frame. The folds follow the planned grips and contact surfaces. Other obstacles in your scene do not affect them.
