# parametric-human

**Build, dress and pose adult figures in Three.js.** Generate two base models in Blender, then reuse them in the browser or Node. A recipe fits the body, skeleton, clothes and attachments together. Each animation frame can change the pose, expression and point of gaze.

![A figure in a teal track jacket with a bun, glasses and studs, front and rear jacket views, and a second figure walking in sportswear](docs/media/studio.webp)

The [gallery](docs/studio.md) shows figures posed in Three.js and rendered in Blender Cycles with studio lighting.

[Quickstart](#quickstart) · [API contract](CONTRACT.md) · [Solvers](docs/solvers.md) · [Assets and licences](LICENSE-ASSETS.md)

| Component | Features |
| --- | --- |
| Bases | `female` and `male`, adult and anatomically neutral, with two levels of detail |
| Identity | 12 morph controls, five builds, three adult age settings and three nominal statures |
| Skeleton | 53 body joints including 30 finger joints, six deformation helpers and two eye pivots |
| Face | 28 expression targets, 22 emotion scores, pupil dilation, eye convergence and gaze-driven lids |
| Parts | Six garments, six hairstyles and six accessories for 16 measured sockets |
| Motion | Floor and seat contact, hand placement, finger grasp, whole-body reach and walking |
| Simulation | Breathing, soft-tissue response, idle movement, viewer attention and XPBD cloth |
| Rendering | Three quality presets, two mesh levels, UV skin maps and opt-in studio lighting |

## Quickstart

Clone the repository and use Node 24 or newer. The [builder](docs/building.md) needs Blender 5.2 on your path and MPFB enabled in its profile. For the default build, extract the [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) and point `MPFB_ASSETS_DIR` at the folder containing `packs`, `skins` and `hair`. The builder generates the two GLBs locally in `build/`.

```bash
git clone https://github.com/bdamokos/parametric-human.git
cd parametric-human
npm ci
export MPFB_ASSETS_DIR=/path/to/system-assets
npm run build:bases
npm run verify:bases
HUMAN_BASES=build npm test
```

Save this example as `demo.mjs` in the checkout root and run `node demo.mjs`. It loads a base, dresses and poses the figure, then prints its height and gaze state.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';

const base = await loadHuman('build/female_base.glb');
const human = assembleHuman(base, {
  build: 'athletic',
  age: 'middle_age',
  stature: 'average',
  hair: { id: 'bun', color: '#382321' },
  wardrobe: [
    { id: 'jacket', color: '#157e80', trim: '#133b49' },
    'trousers', 'shoes',
  ],
  accessories: ['glasses', 'stud', { id: 'stud', socket: 'ear_r' }, 'watch'],
});

human.setPose({
  surfaceY: 0,
  joints: { shoulder_l: { abduct: 13 }, shoulder_r: { abduct: 13 } },
  gaze: [0.4, 1.7, 2],
  morphs: { expr_smile_duchenne: 0.5 },
});
console.log(human.state.height, human.state.gaze);
```

To use the library in a neighbouring project, run `npm install ../parametric-human three@^0.187.0` from that project. Three.js is a peer dependency. In a browser, load the GLB with `GLTFLoader` from `three/addons/loaders/GLTFLoader.js` and pass its result to the same `assembleHuman` call. Add `human.root` to your scene. Call `human.setLOD(1)` for the lighter mesh and `human.dispose()` when the figure leaves. The decoded base remains reusable.

## From a crowd to a close-up

![The same figure with a bun and jacket at low, standard and studio quality](docs/media/quality.webp)

| `quality` | Builder | Three.js defaults |
| --- | --- | --- |
| `low` | Geometry and vertex colours, no system pack needed | LOD1, solid hair, plain fabric, lightweight moving pupils |
| `standard` | 2K skin maps, UVs and facial features | LOD0, strand cards, woven cloth, cornea, iris and wet lid margins |
| `studio` | 4K skin maps and larger facial textures | LOD0 with curved subdivision, skin backlighting, lash and brow fibres, denser hair and [cloth drape](docs/drape.md) |

Use `--quality` in the builder. The recipe inherits the base tier unless you set `quality`. For example, `{ quality: 'studio', detail: { subdivision: false, hair: 'solid' } }` keeps the physical skin and cloth while reducing geometry. The [quality settings](CONTRACT.md#quality) cannot restore absent maps. The 4K baker resamples 2K source pigment and synthesises fine relief at output resolution.

For a still, call `human.refinePaused()` after the last solve. It corrects the new midpoint positions and adds subtle shading in tight folds. The next `setPose` clears that pass. For a WebGL scene, `createStudioLights()` supplies a movable key, fill, rim and hemisphere light.

## One base, six outfits

The columns use the same fitted body. Each close-up shows the hairstyle worn in the full-length view below it. The jacket closes over a shirt, so the assembler can omit the hidden layer.

![Short, bob, ponytail, braid, bun and long hairstyles paired with six different outfits on the same base](docs/media/wardrobe.webp)

| Registry | Recipe IDs |
| --- | --- |
| [Wardrobe](docs/wardrobe.md) | `basic_top` · `basic_shorts` · `long_sleeve` · `trousers` · `jacket` · `shoes` |
| [Hair](docs/hair.md) | `short` · `bob` · `ponytail` · `braid` · `bun` · `long` |
| [Accessories](docs/accessories.md) | `glasses` · `collar` · `stud` · `watch` · `bracelet` · `ring` |

![Close-ups of the glasses and ear stud, pendant collar, watch face, bracelet and ring](docs/media/sockets.webp)

A ring fits any finger or thumb. Left and right refer to the wearer. For example, `{ id: 'ring', socket: 'finger_index_r' }` fits the right index finger. Inspect the built-ins with `library.accessories.ids()` or register a [custom part](CONTRACT.md#library).

### Optional plugins

![A clean-shaven head, the same head with a short beard, and a geometric forearm tattoo](docs/media/plugins.webp)

Use `{ plugins: [facialHair(), tattoo(), jewellery()] }` as the third argument to `assembleHuman`. Import [`facialHair`](docs/facial-hair.md), [`tattoo`](docs/tattoo.md) and [`jewellery`](docs/accessories.md#jewellery-set) from `parametric-human/examples/facial-hair`, `parametric-human/examples/tattoo` and `parametric-human/examples/jewellery`. The jewellery set uses the same measured sockets shown above.

## Posing and motion

![A hand in a cylindrical grip, an overhead reach, a seated figure and a walking stride](docs/media/motion.webp)

Use `setPose` to position the body, then use a [solver](docs/solvers.md) for a task such as gripping a handle or reaching a shelf. For the grip shown here, set the elbow and shoulder first and give the finger solver the handle radius in metres.

```js
import { solveFingerGrasp } from 'parametric-human/solvers';

human.setPose({
  surfaceY: 0,
  joints: {
    shoulder_l: { raise: 25, abduct: 23 }, elbow_l: { flex: 60 },
    shoulder_r: { abduct: 12 }, elbow_r: { flex: 7 },
  },
});
solveFingerGrasp(human.skeleton, 'left', { type: 'cylinder', radius: 0.026 });
```

For a moving object, [fit an opposed grip](docs/solvers.md#grips-and-loads) with `solveGrip`. It places the thumb and fingers on a panel, lip, round rail or prism corner. Use `gripTarget` to guide the wrist and fingers along the path. `assessLoad` estimates the force or torque needed to move the object under gravity, friction and mechanical resistance.

To place a seated figure, bend the hips and knees, set `seat: true` and use the seat height for `surfaceY`. For walking, `planFootsteps` places the feet along a path and `evaluateLocomotionPose` samples the stride. After a solver rotates the arms or legs, [refresh the helper joints](CONTRACT.md#rig).

## From measurements to shape

The five build presets make subtle changes to the same base. Compare the shoulder width, waist and calves under identical clothing. The close-ups show how the contours of the arm, kneecap and Achilles tendon catch side light. The builder also shapes the clavicles, rib margins and back.

![Athletic, muscular, lean, soft and broad builds in identical sportswear, above three joint studies](docs/media/builds.webp)

The standard bases use [de Leva and ANSUR II measurements](docs/anthropometry.md) for arm lengths and shoulder placement. The tests compare eight proportions on each standard base with the documented survey sample. The presets are artistic variations.

![Three dressed figures at a fixed camera scale showing nominal statures of 1.58, 1.745 and 1.91 metres](docs/media/stature.webp)

`age` changes facial shape. `stature` sets nominal height before shoes and hair. The three examples pair these independent settings and vary the hair colour. [Preset values and overrides](CONTRACT.md#families) are part of the contract.

## Down to the triangle

![Wireframe comparison of the two face meshes, with close-ups of fingers, shoulder, knee and a single eye](docs/media/topology.webp)

The lines follow the triangle indices after posing. The close-ups isolate the finger chains, shoulder and knee regions, and the sphere that turns about an eye pivot.

| Base surfaces | Body | Both eye spheres | Combined triangles |
| --- | ---: | ---: | ---: |
| LOD0 | 26,756 | 1,664 | 28,420 |
| LOD1 | 14,448 | 512 | 14,960 |

The table counts the body and original eye spheres alone. A textured GLB adds 8,512 triangles at LOD0 for brows, lashes, teeth, tongue and throat. Runtime optics replace part of the spheres. Studio subdivision splits each visible LOD0 body triangle into four. The 15,000-triangle LOD1 budget covers the base. Clothing, [hair](docs/hair.md) and accessories add geometry. The pose bridge measures contact at LOD0 even when LOD1 is on screen.

## Expression and gaze

![Neutral face, 28 isolated morphs, a gaze target and five samples from the expression engine](docs/media/expressions.webp)

[Open the expression sheet at full size](docs/media/expressions.webp). Read left to right. Panels 02–29 isolate all 28 expression targets at full weight. Panel 30 aims both eyes at one point. **0.00°** is the rounded error between each optical axis and its own ray to the target. For a fixed head, supply `joints.head` alongside `gaze`. The [gaze driver](CONTRACT.md#head-aim-and-eye-gaze) reports when an eye reaches its rotation limit.

The [expression engine](docs/facial-expression.md) blends 22 FACS-inspired channels from named scores or from valence, arousal and dominance. Panels 31–33 show surprise, a smirk and focused attention. Panels 34 and 35 sample the same response as worry at 0.50 seconds gives way to a polite smile at 1.52 seconds.

```js
import { createIdleLife, planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';

const performancePlan = planFacialExpression({
  emotion: 'quiet_melancholy', masking: 1, discomfort: .79,
  politeness: .94, cause: 'worry', stiffness: .8,
}, 18);
const idle = createIdleLife({ seed: 12 });
idle.setViewer(0, { yaw: 16, pitch: -6, distance: 2 });
const seconds = 1.52;
const face = sampleFacialExpression(performancePlan, seconds);
const frame = idle.sample(seconds, { face, pose: {
  surfaceY: 0, joints: { shoulder_l: { abduct: 13 }, shoulder_r: { abduct: 13 } },
} });
human.setPose({ ...frame.pose, pupilSize: .45 });
```

The [idle and attention guide](docs/life.md) covers breathing cues, blinks, brief glances, shifts of weight and reversible soft-tissue motion.

![The same eye with pupil radius at 22, 45 and 72 percent of iris radius](docs/media/optics.webp)

[`pupilSize`](docs/optics.md) controls the ratio of pupil to iris radius before refraction. The cornea stays inside the same swept sphere when the iris changes. See the [lid clearance measurements](docs/optics.md#lid-clearance) for both mesh levels.

## Verification

`npm test` runs without generated models. With both bases, run the [extended checks](docs/building.md#verification) for body proportions, joint movement, clothing fit, attachments and gaze.

```bash
HUMAN_BASES=build HUMAN_SWEEP=1 npm test
```

## Limits

- Studio cloth settles selected panels for each pose. Waistbands and tight folds can overlap. Hair follows the head and spine without strand dynamics.
- Arms held tight to the sides can intersect the torso and hips. Give the elbows some room in a relaxed stance. Strong axial twist can cause folds, especially overhead.
- The lid and gaze checks sample specific expressions and standard builds. Extreme blends can still clip. The mouth interior and light transmission are approximations.
- The age settings describe adult appearances. The rig and solvers are animation tools with no clinical validation.

## Extending the library

Use [plugins](CONTRACT.md#plugins) for materials and pose logic, [garment tools](CONTRACT.md#garments) for fitted pieces, and [builder hooks](docs/building.md#extensions) for new targets. The [machine-readable contract](contract.json) lists joint parents, target names, presets and sockets.

## Licences

Source code uses the [MIT licence](LICENSE). Bence Damokos dedicates the generated models, procedural geometry and textures, and gallery renders to the public domain under [CC0 1.0 Universal](LICENSE-CC0). See [sources and licences](LICENSE-ASSETS.md) for the asset IDs, tools and measurement datasets.
