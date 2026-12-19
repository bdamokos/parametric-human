# Accessories

The six built-ins fit all 16 [sockets](../CONTRACT.md#sockets) on the two adult bases. Each entry in a recipe places one part. Use both ear sockets for a pair of studs.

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

| Part | Default socket | Also fits | What `color` changes |
| --- | --- | --- | --- |
| `glasses` | `head` | | Frame and arms |
| `collar` | `neck` | | Ribbon behind the pendant |
| `stud` | `ear_l` | `ear_r` | Stone |
| `watch` | `wrist_l` | `wrist_r` | Strap |
| `bracelet` | `wrist_l` | `wrist_r` | Cuff between the two metal edges |
| `ring` | `finger_ring_l` | Any finger or thumb | Band |

The slight shoulder lift in the example keeps the cuffs clear of the trousers. With both arms hanging vertically, the hands and wrist accessories can intersect the hips.

Finger names take the form `finger_<digit>_<side>`, with `thumb`, `index`, `middle`, `ring` or `pinky` and `l` or `r`. Sides are the wearer's. An unknown socket or a socket outside the part's list raises an error. For your own parts, register a new id in `library.accessories` and call `addMesh` with the mesh in socket coordinates.

## Fit and motion

The frame follows the eye line and clears the bridge and temples. The openings have no lens surfaces. Each stud sits on a measured earlobe landmark, with the post passing into the lobe. The watch has a fixed dial and hands.

Bands are measured on both levels of the fitted body. At three slices along a socket, rays find the first skin crossing in 64 directions. Taking the first crossing keeps a neighbouring finger out of the measurement. The envelope of the samples gives an off-centre outline for a rounded band. The collar also samples the built-in neckline and angles the pendant away from the shirt front.

The same rigid meshes follow the socket at either level of detail. They do not affect seat or floor contact. Fitting runs when the figure is assembled. Check tight grips, extreme head turns and layered outfits in your scene. A neighbouring finger can touch a ring during a grasp, long hair can cover jewellery, and a watch and bracelet on the same wrist will overlap.

Run `HUMAN_BASES=build node --test tests/accessories.test.mjs` to check attachment, disposal, band fit and triangle intersections against both adult bases and two necklines at both levels of detail.

## Jewellery set

The optional `jewellery` recipe plugin adds paired studs, a ring and a bracelet using the standard parts. Set `side` to `'l'` or `'r'` for the band and ring. Existing parts on the same sockets take precedence, so a watch can replace the bracelet.

```js
import { jewellery } from 'parametric-human/examples/jewellery';

const set = jewellery({ side: 'r', metal: '#e0b478', stone: '#197e81' });
const dressed = assembleHuman(base, {
  wardrobe: ['basic_top', 'trousers', 'shoes'],
  accessories: [{ id: 'watch', socket: 'wrist_r' }],
}, { plugins: [set] });
```
