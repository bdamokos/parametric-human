# Medical wearables

Things people wear for their health, as accessories. None shows a brand.

## Glucose sensor

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  wardrobe: [{ id: 'basic_top', sleeve: .4 }, 'trousers'],
  accessories: [{ id: 'glucose_sensor', socket: 'shoulder_l', model: 'disc', patch: true }],
});
```

A continuous glucose sensor on the back of the upper arm, halfway between shoulder and elbow.

| Option | Values | Default |
|---|---|---|
| `socket` | `shoulder_l`, `shoulder_r` | `shoulder_l` |
| `model` | `disc` (35 mm wide, 5 mm high) or `capsule` (27 by 24 mm, 4.6 mm high) | `disc` |
| `patch` | `true` adds an overpatch of tape, 64 by 68 mm | `false` |
| `color` | colour of the overpatch | `#d9b594` |

The tape follows the skin in every pose; the housing stays rigid.

A short sleeve that ends near the site moves the sensor down by up to 40 mm, clear of the hem. Under a longer sleeve it is not drawn. The sleeve of `basic_top` covers it by default: set `sleeve` to `.4` to show the sensor.

## Cast

```js
import { assembleHuman, castHold } from 'parametric-human';

const human = assembleHuman(base, {
  wardrobe: ['oxford_shirt', 'trousers'],
  accessories: [{ id: 'cast', socket: 'wrist_l', material: 'fibreglass', color: '#c23a55' }],
});
human.setPose({ joints: { elbow_l: { flex: 80 } }, ...castHold({ side: 'l' }) });
```

A short arm cast from below the elbow to the knuckles. The fingers and the thumb stay free.

| Option | Values | Default |
|---|---|---|
| `socket` | `wrist_l`, `wrist_r` | `wrist_l` |
| `material` | `fibreglass` (knitted tape in spiral turns) or `plaster` (smooth and chalky) | `fibreglass` |
| `color` | colour of the tape or plaster | `#2f62ad`, for plaster `#e9e4d8` |
| `length` | `short` | `short` |
| `thumb` | `false` | `false` |

**The wrist is held.** The cast keeps it extended by 17° after every pose, whatever the pose asks of that wrist. The forearm still turns, up to 75° each way, and the elbow and fingers move freely. `castHold({ side })` returns the pose fields of the held hand, with the fingers slightly bent; start from it when you place the hand yourself.

**Sleeves make way.** Long sleeves of shirts and knitwear are rolled up above both elbows. `long_sleeve` and `jacket` are pushed up on the arm with the cast. Coats and tailored jackets go over the cast, with a wider sleeve on that arm. They suit lowered arms and forearms held in front; the cuff can touch the cast when the arm is raised high.
