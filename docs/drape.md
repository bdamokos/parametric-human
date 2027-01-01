# Cloth drape

## Dress a figure

From the [`preview` level](levels.md) up (`cloth: 'draped'`), `setPose` settles loose panels of `basic_top`, `long_sleeve` and `trousers` at both LODs.

```js
import { assembleHuman } from 'parametric-human';

const figure = assembleHuman(base, {
  level: 'preview',
  wardrobe: ['long_sleeve', 'trousers', 'shoes'],
});
figure.setPose({
  surfaceY: 0,
  joints: { shoulder_l: { raise: 170 } },
});
```

Each pose starts from the skinned cut and runs five steps of extended position-based dynamics (XPBD). Edge constraints resist stretch and hinge constraints preserve folds. Gravity moves loose fabric up to 6 mm in figure space. The solver smooths neighbouring corrections and transfers them back through the skin weights, preserving seams and UVs.

Cuffs, belt and neckline stay fixed. Deep bends retain the original cut at the hip crease and behind the knee. A closed jacket skips the hidden shirt. Other garments and lower levels keep their fitted shape.

The solve carries no velocity between poses, so seeking is repeatable. It ignores collisions with hands, props and other garments. Folds can overlap at the waist, hip and knee.

## Fitted clothing in a pose

`setPose` also drapes the [wardrobe patterns](wardrobe.md) wherever `motion` is `settled`, which includes the `live` level. The result depends on the pose alone, so jumping to a frame gives the same folds as playing up to it.

- Long sleeves fold over a closing elbow according to their cloth. A shirt breaks into thin, sharp folds, a knit into a few soft rolls, a tailored jacket into two to four crisp ones and heavy wool into one or two. Leather creases at angles, denim stacks and quilting bulges between its seams. Under a raised arm the side of the garment and its hem rise, the armhole seam follows round the shoulder, and the cuff slides back: about 3 cm on a woven sleeve, 1 cm on a knit.
- A sleeve gives way under the other hand. Its cloth lies against the palm and the fingers, comes up beside them, and falls back when the hand lets go. Any pose that lays a hand on the other upper arm does this, on either level of detail.
- The body of a top or a coat is solved as a tube of cloth at a few bends and turns of the trunk and blended between them. Cloth keeps its length: it folds across the belly in a slouch, piles up on the short side of a weight shift and drags diagonally in a twist. Stiff cloth makes fewer and larger folds. Dresses follow the skin above the waist.
- Skirts, coat tails and long tops are solved over the wearer's own legs and seat at a grid of hip and knee angles. Each lies on the lap at its cut length, tucks in beside the hips, falls over the edge of the seat beside the knees and drops behind the calves. A garment that starts to rise with the thighs hands over from hanging to lying between 20° and 45°. An undone blazer hangs from two free edges.
- The trouser break is solved at a few leg and foot angles and blended between them.

Only the level of detail on display is folded. `figure.setLOD` folds the other one when it is shown, and so does reading `geometry.attributes.position` or `normal` of its garments. What you read is always the cloth of the current pose.

### Solve folds before they are needed

Each fold is solved the first time a movement comes near it, and that frame is late: by a few tenths of a second for a first bend of the trunk, up to a second when an arm first goes up in a shirt or jacket, about a second in the first strides and two or more on the way into a chair. `prepareClothes` solves folds ahead while the figure stays usable. Name the movements you need first:

```js
import { evaluateSitToStandPose, planSitToStand, prepareClothes } from 'parametric-human/solvers';

const controller = new AbortController();
const { signal } = controller;

const reach = { joints: { shoulder_l: { raise: 120 } } };
const chair = planSitToStand({ skeleton: figure.skeleton, direction: 'sit' });
const sit = Array.from({ length: 1 + Math.ceil(20 * chair.duration) }, (_, i) =>
  () => evaluateSitToStandPose(figure.skeleton, chair, Math.min(i / 20, chair.duration)));

await prepareClothes(figure, { poses: [reach, ...sit], signal });
await prepareClothes(figure, { signal }); // every other fold
```

`poses` takes what `setPose` takes, or functions that pose the figure. For a movement, pass about twenty samples a second in the order they are played. What comes up between two samples is covered too. Without `poses` every fold is solved, sleeves first and then the slightest bends of the trunk and the lap. Prepared clothes fold exactly as they would without preparation.

Up to eight workers solve the folds, in the browser as in Node, and leave two cores to the page. A pose that needs a fold before a worker has it solves that fold at once. There is no worker file to serve and nothing to set up in a bundler. Where workers can't start, the same work is done between frames and takes longer. Workers are made from the text of functions, so a bundler that adds helpers or coverage counters to this package breaks them. The console then says so once for each kind of cloth. A page with a content security policy lets them start with `worker-src blob:`. The longest loops are [compiled](kernels.md) and need `'wasm-unsafe-eval'` in `script-src`. Without it they run in JavaScript, with the same result.

The page itself poses the figure, hands out the work and lays the finished folds, in short slices between frames. `budget` is the time to spend in each slice, 5 milliseconds by default. `wait` replaces the pause between slices, which lasts until the browser is idle. Figures that get ready at the same time take turns, so five together take no more of a frame than one.

Time until the folds are ready on a laptop, and how much of it the page works:

| Folds | Hoodie and jeans | Suit | Peacoat over pleats |
| --- | --- | --- | --- |
| A walk | 1.0 s, page 0.5 s | 1.5 s, page 0.6 s | 2.3 s, page 1.0 s |
| Sitting down | 5.0 s, page 4.1 s | 5.8 s, page 4.6 s | 7.4 s, page 5.8 s |
| Everything | 5.9 s, page 3.1 s | 8.2 s, page 4.8 s | 13.5 s, page 9.4 s |

These are times without anything to draw. With one slice in every frame, the part of the page takes three to four times as long. Behind a loading screen, pass a `budget` of 50 or more. Some steps cannot be divided, such as cutting out the pattern when a joint first bends. Do the preparation while a hitch does not matter.

Only the level on display is prepared, so call it again after `setLOD`. Solved folds take up to 60 MB, belong to one figure and are released with it. Prepare one figure with one call at a time: a new call stops the one before, which then resolves to `false`, and goes on from what that has begun.

## Animate fitted clothing

Use a garment controller to animate [wardrobe patterns](wardrobe.md). The [foundation pieces](wardrobe.md#foundation-pieces) in the quickstart keep their own pose-based fit. For a still image, call `cloth.settle()` once after posing to drape skirts and trouser cuffs too.

```js
import { assembleHuman } from 'parametric-human';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';

const figure = assembleHuman(base, {
  level: 'live',
  wardrobe: ['hoodie', 'jeans', 'court_sneaker'],
});
const cloth = createGarmentMotion(figure);

function animate(pose, seconds) {
  figure.setPose(pose);
  cloth.step(seconds);
  // Render the scene here.
}
```

Pass elapsed seconds, for example `1 / 60`. Apply root motion and pose changes before the step. The controller reads the waist acceleration, root turn rate and stride, then displaces the visible panels. Soft hems trail a turn. A trouser cuff pulls up as the knee bends. Loose cords and lace loops swing from their attachments. A fitted skirt constrains the moving hem against the legs.

A figure that is about to appear needs a run-up, about a second in small steps, before its cloth swings as if it had always been there. Nobody sees those steps, so take all but the last with `cloth.step(seconds, { seen: false })`. The cloth then swings without being laid, in a few percent of the time.

The controller follows the posed skeleton. When using `evaluateLocomotionPose`, run the [helper driver](../CONTRACT.md#rig) after the walk solver and before stepping the cloth.

- On tailored long sleeves, bending the arm pulls the cuff back and tightens the cloth over the elbow point. The static fit already shortens the cuff on a wrist wearing a watch.
- A rolled lapel follows the shirt front underneath it. Reaching lifts the roll near the armhole. A hand beside the hip pulls on the lower part of the lapel.
- The [trouser break](wardrobe.md#fit-and-movement) follows the shoe upper and laces. Lifting a knee takes up slack. The fold returns as the foot lands.
- Skirts and dresses fall over the lifted thigh and hang plumb from its knee, in a walk, in a run and on one leg. Between the legs the cloth takes the shortest way, folds draw flat where it goes taut, and a short hem slips off a calf that swings up behind. A coat worn over a skirt follows the moving fabric underneath.

### Undo a jacket

Both hands of a figure in a [single-breasted blazer](wardrobe.md) undo its button. One holds the front edge beside the buttonhole, its thumb behind the cloth. The other takes the button by its rim, tips it and pushes it through the hole. Each then draws its own front aside before the arms go back to the pose.

```js
import { assembleHuman } from 'parametric-human';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';

const wearer = assembleHuman(base, { wardrobe: ['oxford_shirt', 'blazer', 'trousers', 'derby'] });
const jacket = createGarmentMotion(wearer);

function undo(pose, seconds) {
  wearer.setPose(pose);
  jacket.unbutton(Math.min(seconds / 3.4, 1)); // 0 is done up, 1 is open
}
```

Call it after each `setPose` while the hands work, instead of `step`. `jacket.fasten(t)` runs the same way back. About 3.4 seconds look unhurried. A jacket left at 1 stays open under `step` while the figure sits, walks or turns.

### Wind and rain

`createGarmentMotion(figure, { weather })` lets coat tails, skirts, cords and scarf ends blow in the [wind](weather.md) that hair and umbrella share. Rain makes the cloth heavier.

### Controlling motion

- `cloth.settle()` places the garment at equilibrium in the current pose. Use this after a cut or teleport.
- `cloth.reset()` restores the unanimated garment and forgets the previous velocity. The first step and steps after a gap longer than 250 ms settle automatically.
- `cloth.dispose()` restores the garment and detaches the controller. A figure accepts one controller at a time and disposes it when the figure is released.

A plugin may create the controller during installation. Call `step` after `figure.setPose` returns so the fitting hooks have finished and the chosen LOD is restored. Each call to `figure.setPose` starts with the static fit. For jumping to a specific frame, set the pose and settle. To reproduce a moving sequence, replay its time steps from a known pose. The controller only acts on registered panels. It does not resolve contacts with hands, chairs or other props.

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
| `density` | 0.24 | Kilograms per square metre. Each face splits its mass between its corners. The default lies between the T-shirt cloth (0.187) and the denim (0.324) that [Wang and others (2011)](http://graphics.berkeley.edu/papers/Wang-DDE-2011-08/) measured |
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
