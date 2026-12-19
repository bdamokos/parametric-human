# Accessories

Each `accessories` entry takes a part ID or `{ id, socket, color }`. Omit `socket` to use the default. An unsupported [socket](../CONTRACT.md#sockets) throws.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  wardrobe: ['basic_top', 'trousers'],
  pose: {
    surfaceY: 0,
    joints: {
      shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 },
      elbow_l: { flex: 7 }, elbow_r: { flex: 7 },
    },
  },
  accessories: [
    'glasses', 'collar', 'stud', { id: 'stud', socket: 'ear_r' },
    { id: 'watch', color: '#563222' },
    { id: 'bracelet', socket: 'wrist_r' },
    { id: 'ring', socket: 'finger_index_r', color: '#cdd2d7' },
  ],
});
```

| Part | Default socket | Alternatives | `color` |
| --- | --- | --- | --- |
| `glasses` | `head` | | Frame and arms |
| `collar` | `neck` | | Ribbon behind the pendant |
| `stud` | `ear_l` | `ear_r` | Stone |
| `watch` | `wrist_l` | `wrist_r` | Strap |
| `bracelet` | `wrist_l` | `wrist_r` | Cuff |
| `ring` | `finger_ring_l` | `finger_<digit>_<side>` | Band |

For `finger_<digit>_<side>`, use `thumb`, `index`, `middle`, `ring` or `pinky` with `l` or `r`.

[Register custom accessories](../CONTRACT.md#library) in `library.accessories` and pass `addMesh` a mesh in socket coordinates.

## Fit and motion

Assembly fits each rigid mesh once for both LODs. Studs use the base’s earlobe landmarks. The glasses have open frames and the watch hands are fixed.

To fit a band, the assembler samples three cross-sections at both LODs. Each of 64 rays per section stops at the first skin crossing to exclude adjacent fingers. The band follows the outer envelope of the samples. The collar also accounts for the neckline and tilts the pendant away from the shirt.

Accessories follow their sockets without affecting floor or seat contact. The example uses 12° of shoulder abduction to clear the hips. Tight grips can bring neighbouring fingers into contact with a band. A watch and bracelet on the same socket overlap.

`HUMAN_BASES=build node --test tests/accessories.test.mjs` checks attachment, disposal, fit and intersections on both bases and LODs with two necklines.

## Jewellery set

`jewellery()` adds two studs, a ring and a bracelet. `side` (`'l'` or `'r'`) selects the ring and bracelet sockets. The plugin skips occupied sockets, so the watch below takes the bracelet’s place.

```js
import { jewellery } from 'parametric-human/examples/jewellery';

const set = jewellery({ side: 'r', metal: '#e0b478', stone: '#197e81' });
const dressed = assembleHuman(base, {
  wardrobe: ['basic_top', 'trousers', 'shoes'],
  accessories: [{ id: 'watch', socket: 'wrist_r' }],
}, { plugins: [set] });
```
