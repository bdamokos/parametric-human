# Arm sling

`arm_sling` is an envelope sling: a deep cloth pouch from behind the elbow to the knuckles, on a strap over the opposite shoulder. `slingArm` gives the pose that goes with it.

```js
import { assembleHuman } from 'parametric-human';
import { slingArm } from 'parametric-human/solvers';

const human = assembleHuman(base, {
  wardrobe: ['oxford_shirt', 'chinos'],
  accessories: [{ id: 'arm_sling', side: 'l', color: 'navy' }],
});
human.setPose(slingArm(human, { side: 'left' }, { surfaceY: 0 }));
```

## The accessory

Socket `chest`.

| Option | Values | Default |
| --- | --- | --- |
| `side` | `l`, `r`, `left`, `right`: the arm in the sling | `l` |
| `color` | `navy`, `black`, `white`, `grey` or any CSS colour | `navy` |
| `style` | `pouch` | `pouch` |

The binding, the strap and the pad take darker shades of `color`.

The pouch is cut to the arm, about 40 by 18 cm for an adult, like a medium sling in the shops. It settles round the posed forearm with whatever is on it: skin, a sleeve or another accessory such as a cast. Its folds come from the pull of the two rings and the shape of the arm. The strap lies on the clothes, passes beside the neck and runs down the back behind the arm.

The sling is fitted after the clothes have settled, and again when the arm, the spine or the neck has moved by more than 2 mm or half a degree against the chest. Until then it goes with the chest, so breathing and turning cost nothing extra. A fit takes about half a second, so hold the arm still in an animation that has to run live.

## The pose

`slingArm(figure, { side, height }, pose)` returns `pose` with one arm in the sling. `pose` is anything `setPose` takes, such as a seated figure.

| Option | Meaning | Default |
| --- | --- | --- |
| `side` | `left` or `right` | `left` |
| `height` | How much higher the wrist is than the elbow, 0 to 0.1 m | `0.035` |

The upper arm hangs a little forward, the elbow is bent by about 90 to 105 degrees and the forearm lies across the front with the thumb up and the fingers curled. It measures the figure in its clothes: on a large belly, a full bust or a thick jacket the elbow moves out and forward until there is room for the cloth between the forearm and the clothes. The figure is posed up to eight times on the way, which takes 0.5 to 2 s. Ask once and keep the result for as long as the clothes and the rest of the body stay the same. It holds plain joint angles, so it can be blended and stored.

Set `fingers` in `pose` to choose the hand yourself.

The sling follows an arm in other poses as far as cloth and strap reach, but only an arm bent across the body lies in it properly. Take the sling off before raising or stretching the arm.
