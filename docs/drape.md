# Cloth drape

## Dress a figure

Choose `studio` with woven cloth to settle the loose panels of `basic_top`, `long_sleeve` and `trousers`. Both detail levels respond to the current pose.

```js
import { assembleHuman } from 'parametric-human';

const figure = assembleHuman(base, {
  quality: 'studio',
  wardrobe: ['long_sleeve', 'trousers', 'shoes'],
});
figure.setPose({
  surfaceY: 0,
  joints: { shoulder_l: { raise: 170 }, shoulder_r: { abduct: 13 } },
});
```

Each call starts from the tailored cut, skins it into the new pose and runs five fixed steps of extended position-based dynamics (XPBD). Edge lengths resist stretching. Signed hinge angles keep part of each pressed fold. Gravity pulls the loose fabric down, with up to 6 mm of travel in the figure's own coordinates. Averaging the correction over neighbouring vertices softens small kinks. The correction passes back through the skin weights so the same mesh, seams, colours and UVs remain in use.

The cut holds the cuffs, belt and neckline in place. The shoulder has its own raised-sleeve correction. In deep flexion the panel solver also defers to the cut at the hip crease and behind the knee. The closed jacket skips the hidden shirt. The jacket, shorts, shoes, simple cloth and other quality tiers retain their usual fit.

This short solve is repeatable when seeking between poses. It carries no velocity from an earlier pose. It adds CPU work to each pose and provides no general collision response to hands, props or other clothing. In particular, the two patterns meet at the waist, and tightly folded surfaces can overlap at the hip or behind the knee. Check extreme poses and custom outfits separately.

## Settle a separate mesh

For a free sheet, give the solver an indexed Three.js `Mesh` with its own geometry. Use non-degenerate triangles, consistent winding and shared indices across sewn edges. Keep the transform fixed while stepping. Use a static mesh without skinning, instancing or active morph targets.

```js
import { DoubleSide, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import { createClothSim, extractClothColliders } from 'parametric-human/solvers/cloth-drape';

const sheet = new Mesh(
  new PlaneGeometry(.4, .4, 6, 6).rotateX(-Math.PI / 2),
  new MeshStandardMaterial({ side: DoubleSide }),
);
sheet.position.y = .12;
const rest = sheet.clone();
rest.geometry = sheet.geometry.clone();

const sim = createClothSim(sheet, {
  pins: [0, 6],
  colliders: extractClothColliders(null, { floorY: 0 }),
  polish: 24,
});
sim.settle(40);
const report = sim.measure();
const snapshot = sim.bake();
const blend = sim.bake(rest, 'Fold');
blend.morphTargetInfluences[blend.morphTargetDictionary.Fold] = .5;
```

The same functions are available from `parametric-human/solvers`. The solver works in world metres and seconds. Supply vectors as triples or Three.js `Vector3` values.

| Setting | Default | Meaning |
| --- | --- | --- |
| `pins` | `[]` | Vertex indices or `{ index, position }` entries for fixed world points |
| `density` | 0.24 | Kilograms per square metre. Each face splits its mass between its corners |
| `stretchCompliance`, `bendCompliance` | 0.00001, 9000 | Larger values soften the edge and hinge constraints |
| `creaseMemory` | 0.4 | Fraction of the initial hinge angle to retain, from 0 to 1 |
| `gravity`, `wind`, `drag` | `[0, -9.81, 0]`, `[0, 0, 0]`, 6 | Acceleration, air velocity or a function of elapsed seconds returning velocity, and drag per second |
| `dt`, `iterations`, `frames` | 0.01, 8, 90 | Seconds per step, constraint sweeps per step and default step count for `settle()` |
| `colliders`, `margin`, `friction` | `[]`, 0.007, 0.4 | Static supports, target clearance in metres and sliding friction |
| `layers` | `[]` | Local one-sided contacts. Each `{ outer, inner, normal, gap }` uses two vertex indices, an outward direction and a gap in metres |
| `polish` | 0 | Optional passes after settling to reduce edge strain and check mid-edge contact. Polishing clears velocity |

- `step()` advances one fixed step. `settle(count)` runs a batch. Both update local positions, normals and bounds in place and return `{ frame, displacement }`. Displacement is the largest vertex movement in the last step, before polishing.
- `measure()` reads back the written geometry. It reports maximum relative edge stretch and compression, minimum triangle area, faces opposed to their vertex normals, maximum sampled contact depth, vertices deeper than 0.5 mm and face intersections by collider type.
- `bakeCloth(mesh)` or `sim.bake()` clones the mesh and geometry and shares the material. Pass a matching rest mesh and an optional name for a relative position and normal morph. Use identical indices, vertex order and local coordinates.

## Contact and verification

`extractClothColliders(figure, { floorY: 0 })` captures the current LOD0 skin triangles and coarse bone capsules. A dressed figure may already have hidden skin triangles. For full coverage take the snapshot on the corresponding unclothed figure or supply explicit `surfaces`. Use `bones: false` to skip the capsules. Rebuild the snapshots and simulation after changing the support pose.

For independent obstacles, pass `null` as the first argument. Options include `boxes` as pairs of minimum and maximum corners, `planes` as `{ normal, constant }`, `capsules` as `{ a, b, radius }` and `furniture` as a list of meshes. The positive side of a plane is free space. Use outward-facing closed meshes for signed distance.

Contact projects vertices against static surfaces. Fast motion, thin obstacles, coplanar faces or full enclosure can escape the sampled checks. Pins override contact. Explicit layer pairs only act at close range. There is no general self-collision solver.

Run `node --test tests/cloth-drape.test.mjs` for numerical checks and pose repeatability. With `HUMAN_BASES=build`, the tests also compare the final skinned panels with the standard cut while standing, seated with a forward lean and lifting one arm to 170°. They check visible skin against both garments and the moving faces against their own garment, the other layer and shoes. They also check face orientation and compare the squared distances to neighbouring vertex averages as a measure of local kinks.
