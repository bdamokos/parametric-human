# Open footwear

Fit sandals, slippers, flip-flops, mules, Mary Janes and slingbacks to the feet of a clothed adult. The toes, skin and toenails stay in the model as the shoes come off.

```js
import { assembleHuman } from 'parametric-human';
import { createFootwear } from 'parametric-human/footwear';

const person = assembleHuman(base, {
  feet: {}, toenails: {}, wardrobe: ['basic_top', 'bermuda_shorts'],
  pose: { surfaceY: 0 },
});
scene.add(person.root);
const footwear = createFootwear(person, { parent: scene });
const leftShoe = footwear.makeShoe('slingback', 'left');
footwear.wear(leftShoe);
footwear.update();
```

Assemble the adult with bare feet and clothes. A wardrobe item in the feet slot can cover or reshape the skin before open shoes are fitted. Set the person's scale before creating the controller. Pass `floorY` for a horizontal floor above or below zero. Positions and heights are in world metres.

## Fit and movement

| Style ID | Shape |
| --- | --- |
| `sandal` | Open front and buckled ankle wrap |
| `slipper` | Soft, open-backed slip-on |
| `flip_flop` | Open front with a thong between the first two toes |
| `mule` | Open back with a structured front and raised heel |
| `mary_jane` | Closed front with a buckled instep strap |
| `slingback` | Heel strap and an open heel |

Pass `{ soleHeight, heelHeight, colors: { upper, sole, hardware }, upperOpacity }` to `makeShoe`. `soleHeight` is the thickness under the ball. `heelHeight` adds rise under the heel. `adjust(shoe, { soleHeight, heelHeight, fasten })` changes these values independently on each shoe. `fasten` ranges from 0, open, to 1, secured. `openShoes` lists the defaults. Set `upperOpacity` between .12 and 1 for a sheer upper with solid edge trim.

Call `update()` after the standing pose, or `update({ walk })` after evaluating a [walk](walking.md), passing the locomotion frame returned by `evaluateLocomotionPose`. The legs adapt to the height of each shoe, including a bare foot alongside a raised heel. The shoe follows the forefoot while the heel lifts away on push-off. The flip-flop sole flexes under the toes, and open backs lag farther during swing than buckled insteps. The optional `coupling` value scales this relative motion from 0 to 1. The returned `feet.left` and `feet.right` report ankle and knee positions, plantarflexion and toe bend in radians, heel gap in metres, and Achilles tension from 0 to 1.

## Put on or take off a shoe

`setDown(shoe, { position, yaw, rotation })` leaves the shoe on the floor, with its heel near the given world position. Use `yaw` in radians for the shoe's heading and a Three.js quaternion to tip a slipper, mule or flip-flop. Place a sandal, Mary Jane or slingback upright with its strap open. Start in a standing pose with the shoe just beyond the toes or beside the foot, within one short step.

```js
footwear.setDown(leftShoe, { position: [.13, 0, .24] });
const putOn = footwear.planTransfer(leftShoe, { action: 'don' });
footwear.update({ transfer: putOn, time: putOn.duration * .7 });
footwear.finishTransfer(putOn);

const takeOff = footwear.planTransfer(leftShoe, { action: 'doff' });
footwear.update({ transfer: takeOff, time: takeOff.duration * .3 });
footwear.finishTransfer(takeOff);
```

Sample a transfer in seconds, up to its duration, while keeping the same underlying standing pose. The foot nudges a tipped slip-on upright before stepping in. For a buckled shoe, the person plants the foot, bends down, steadies the buckle with one hand and threads the strap with the other. When taking it off, both hands undo the fastening and the loose strap drops before the foot slides out. A transfer defaults to 6.4 seconds for a buckled style and 2.8 seconds for a slip-on. An optional `duration` changes the playback time.

`finishTransfer` commits the final state. A buckled transfer requires both hands to reach the fastening. If they cannot reach, the controller restores the shoe and person to their standing setup and raises an error. The foot holds its landing position until you supply a new base pose or a walk frame. The shoe stays in the scene and may be worn again. Release one shoe with `remove(shoe)`. Call `footwear.dispose()` before disposing the person to release the geometry and restore the skin buffers.

The procedural shoe patterns and meshes are provided under [CC0](../LICENSE-CC0).
