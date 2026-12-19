# Cloth drape

## Dress a figure

At `studio` quality with woven cloth, `setPose` settles loose panels of `basic_top`, `long_sleeve` and `trousers` at both LODs.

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

Each pose starts from the skinned cut and runs five steps of extended position-based dynamics (XPBD). Edge constraints resist stretch and hinge constraints preserve folds. Gravity moves loose fabric up to 6 mm in figure space. The solver smooths neighbouring corrections and transfers them back through the skin weights, preserving seams and UVs.

Cuffs, belt and neckline stay fixed. Raised sleeves use a separate shoulder correction. Deep bends retain the original cut at the hip crease and behind the knee. A closed jacket skips the hidden shirt. Other garments, simple cloth and lower quality tiers keep their fitted shape.

The solve carries no velocity between poses, so seeking is repeatable. It ignores collisions with hands, props and other garments. Folds can overlap at the waist, hip and knee.

## Settle a separate mesh

`createClothSim` requires a static, indexed Three.js `Mesh` with its own geometry, consistent winding, non-degenerate triangles and shared indices across sewn edges. Keep the transform fixed. Skinning, instancing and active morph targets are unsupported.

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

`parametric-human/solvers` also exports these functions. Units are world metres and seconds. Vectors accept triples or Three.js `Vector3` values.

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

- `step()` and `settle(count)` update local positions, normals and bounds in place. Both return `{ frame, displacement }`, where `displacement` is the largest vertex movement in the last step before polishing.
- `measure()` reports maximum relative edge stretch and compression, minimum triangle area, faces opposed to their vertex normals, maximum sampled contact depth, vertices deeper than 0.5 mm and face intersections by collider type.
- `bakeCloth(mesh)` and `sim.bake()` clone the mesh and geometry and share the material. For a relative position and normal morph, pass a rest mesh with matching indices, vertex order and local coordinates, plus an optional morph name.

## Contact and verification

`extractClothColliders(figure, { floorY: 0 })` captures the current LOD0 skin triangles and coarse bone capsules. For coverage under clothing, use the unclothed figure or supply `surfaces`. Set `bones: false` to omit capsules. Rebuild the colliders and simulation when the support pose changes.

For independent obstacles, pass `null` as the first argument. Options include `boxes` (pairs of minimum and maximum corners), `planes` (`{ normal, constant }`), `capsules` (`{ a, b, radius }`) and `furniture` (meshes). The positive side of a plane is free space. Signed distances require outward-facing closed meshes.

Pins override contact. The solver projects vertices against static surfaces and checks explicit layer pairs at close range. It has no general self-collision solver. Sampling can miss fast motion, thin obstacles, coplanar faces and full enclosure.

`node --test tests/cloth-drape.test.mjs` checks numerical behaviour and pose repeatability. Set `HUMAN_BASES=build` to compare draped and standard cuts while standing, leaning forward in a seat and raising one arm to 170°. The tests cover skin and garment intersections, face orientation and local kinks.
