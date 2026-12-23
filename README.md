# parametric-human

Build, dress and pose adult figures in Three.js. Generate the `female` and `male` bases once in Blender, then reuse each GLB for different body shapes, outfits and animations in the browser or Node.

![A figure in a teal track jacket with a bun, glasses and studs, front and rear jacket views, and a second figure walking in sportswear](docs/media/studio.webp)

[Quickstart](#quickstart) · [API contract](CONTRACT.md) · [Solvers](docs/solvers.md) · [Rendering the gallery](docs/studio.md) · [Licences](#licences)

Both bases share a 100-joint rig, 12 body and face controls, 36 expression targets and 20 attachment sockets. The assembler fits clothes and accessories to each body shape.

## Quickstart

Use Node 24 or newer and Blender 5.2 with MPFB enabled. The [builder](docs/building.md) expects `blender` on your path. For the default textured build, set `MPFB_ASSETS_DIR` to the extracted [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) directory containing `packs`, `skins` and `hair`.

```bash
git clone https://github.com/bdamokos/parametric-human.git
cd parametric-human
npm ci
export MPFB_ASSETS_DIR=/path/to/system-assets
npm run build:bases
npm run verify:bases
npm run test:all -- --bases build
```

For an untextured build, skip the asset download and use `npm run build:bases -- --quality low`.

Save this as `demo.mjs` in the repository root. Run `node demo.mjs` to print the figure’s height and gaze.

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
  gaze: [0.4, 1.7, 2],
  morphs: { expr_smile_duchenne: 0.5 },
});
console.log(human.state.height, human.state.gaze);
```

In a neighbouring project, install the checkout and its Three.js peer with `npm install ../parametric-human three@^0.187.0`.

In a browser, import `GLTFLoader` from `three/addons/loaders/GLTFLoader.js`. Pass the result of `await new GLTFLoader().loadAsync(url)` to `assembleHuman` and add `human.root` to the scene. Call `human.dispose()` to release the figure while keeping the base available for reuse.

## From a crowd to a film frame

![The same figure at every level, from crowd to film](docs/media/levels.webp)

```js
assembleHuman(base, { ...recipe, level: 'live' });    // the default
assembleHuman(base, { ...recipe, level: { ms: 8 } }); // the best that fits in 8 ms per frame
```

| [Level](docs/levels.md) | Drawn with |
| --- | --- |
| `crowd` | WebGL. [Bake](docs/crowd.md) people to draw 300 different ones in about 4 ms |
| `live` | WebGL, every frame |
| `preview` | WebGL stills, or Cycles in seconds |
| `still`, `film` | [Cycles](docs/offline.md), minutes to hours |

Bases come in three sizes. `--quality low` has geometry and vertex colours and needs no system pack, `standard` adds 2K skin maps and facial features, `studio` 4K skin maps.

![Three hundred different people on a square](docs/media/crowd.webp)

For stills in WebGL, call `human.refinePaused()` after the last pose or solver update.

## Clothing, hair and accessories

![Short, bob, ponytail, braid, bun and long hairstyles paired with six different outfits on the same base](docs/media/wardrobe.webp)

| Registry | Recipe IDs |
| --- | --- |
| [Wardrobe](docs/wardrobe.md) | Shirts, knits, outerwear, trousers, shorts, skirts, dresses, evening wear and footwear, such as `basic_top` · `oxford_shirt` · `hoodie` · `blazer` · `jeans` · `wrap_dress` · `dinner_jacket` · `derby` |
| [Hair](docs/hair.md) | Crops, bobs, long cuts, curls, coils, locs, updos and braids, such as `short` · `pixie` · `lob` · `long_waves` · `afro` · `locs` · `chignon` · `twin_braids` |
| [Accessories](docs/accessories.md) | Eyewear, hats, hair accessories, jewellery, watches that tell the time, headphones, scarves, belt, pins and bags, such as `glasses` · `fedora` · `pendant` · `gmt_watch` · `headphones_travel` · `knit_scarf` · `backpack` |

The wardrobe, hair and accessory guides list every ID. `library.wardrobe.ids()`, `library.hair.ids()` and `library.accessories.ids()` return them in code.

For handheld devices, `parametric-human/props/phones` and `parametric-human/props/phone-screen` build four procedural phones with scriptable displays, paired with `createPhoneInteraction` in the [phones guide](docs/phones.md).

![Close-ups of the glasses and ear stud, pendant collar, watch face, bracelet and ring](docs/media/sockets.webp)

### Optional plugins

![A clean-shaven head, the same head with a short beard, and a geometric forearm tattoo](docs/media/plugins.webp)

Pass [facial hair](docs/facial-hair.md), [tattoos](docs/tattoo.md) and the [jewellery](docs/accessories.md#jewellery-set) preset plugin (which equips a coordinated set across multiple sockets) to `assembleHuman`.

```js
import { facialHair } from 'parametric-human/examples/facial-hair';
import { tattoo } from 'parametric-human/examples/tattoo';
import { jewellery } from 'parametric-human/examples/jewellery';

const figure = assembleHuman(base, {}, { plugins: [facialHair(), tattoo(), jewellery()] });
```

## Posing and motion

![A hand in a cylindrical grip, an overhead reach, a seated figure and a walking stride](docs/media/motion.webp)

Call `solveFingerGrasp` after `setPose`. The cylinder radius is in metres.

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

[Shoulders](docs/shoulder.md) move as collarbone, blade and arm together, with shrugs, loads and long reaches. [Hands](docs/hands.md) fold and spread like measured adult hands. For [moving objects](docs/solvers.md#grips-and-loads), `solveGrip` fits opposing fingers to panels, rails and corners, while `assessLoad` checks required force and torque against adult grip strength. `planFootsteps` and `evaluateLocomotionPose` drive biomechanical walking; `planSitToStand` handles chair transfers; `solveWholeBodyReach` recruits the spine and legs when arms fall short.

When posing a dressed figure, free arms automatically clear the body and layered outerwear (explicit arm controls take precedence), trousers break over footwear, and bent sleeves crease at the elbow. For secondary motion each frame, step [hair physics](docs/hair-physics.md) (`createHairPhysics`, including body and worn-item collision) and [garment motion](docs/drape.md) (`createGarmentMotion`). After custom limb solvers, call `createHelperDriver(human)()`.

## Body proportions

![Athletic, muscular, lean, soft and broad builds in identical sportswear, above three joint studies](docs/media/builds.webp)

Arm lengths and shoulder placement use [de Leva and ANSUR II measurements](docs/anthropometry.md). The five build presets are artistic variations.

![Three dressed figures at a fixed camera scale showing nominal statures of 1.58, 1.745 and 1.91 metres](docs/media/stature.webp)

Set [`build`, `age` and `stature`](CONTRACT.md#families) independently. `human.state.height` excludes shoes and hair.

Need a realistic group rather than one figure? [`samplePeople`](docs/anthropometry.md) draws adults whose stature, build, widths and reach go together as they do in measured populations, by country, age and percentile. `fitPerson` gives each of them a body with those dimensions.

```js
import { samplePeople } from 'parametric-human/population';
import { appearanceOf, fitPerson } from 'parametric-human/population/bodies';

const people = samplePeople({ count: 40, age: [65, 90], percentiles: { thumbTipReach: [5, 95] }, seed: 3 });
const recipes = people.map(person => fitPerson(bases[person.sex], person, { recipe: appearanceOf(person) }).recipe);
```

Nobody is the same on both sides: `asymmetry` gives a figure its own uneven face, a higher shoulder, a tilted head, a crooked smile and a favourite leg.

**[Children](docs/children.md)**, dressed, of about 2, 4, 7, 10 and 13 years, for street scenes and for studies of reach and sightlines. They have bases of their own and are off until you load one.

![Children and adults on a pavement: walking hand in hand, riding in a pushchair, waiting and pressing a button](docs/media/children.webp)

## Exports

Take a figure and its motion into Blender, a Three.js scene, a USD pipeline or an avatar app: [exports](docs/exports.md) as GLB, VRM 1.0, USDZ and BVH, with walking, sitting down, phone use and gestures baked in.

## Mesh detail

![Wireframe comparison of the two face meshes, with close-ups of fingers, shoulder, knee and a single eye](docs/media/topology.webp)

| Base surfaces | Body | Both eye spheres | Combined triangles |
| --- | ---: | ---: | ---: |
| LOD0 | 26,756 | 1,664 | 28,420 |
| LOD1 | 14,448 | 512 | 14,960 |

Textured bases add 17,960 triangles at LOD0 for brows, lashes, teeth, gums, tongue and throat. From `preview` up, subdivision adds triangles where the body curves. Contact measurements always use LOD0.

## Expression and gaze

![Neutral face, isolated morphs, a gaze target and five samples from the expression engine](docs/media/expressions.webp)

The [expression engine](docs/facial-expression.md) blends 22 FACS-inspired channels with appraisal and social masking. The last two panels above show a transition from worry to a polite smile at 0.50 and 1.52 seconds; the snippet below reproduces the second.

```js
import { createIdleLife, measureLegs, planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';

const performancePlan = planFacialExpression({
  emotion: 'quiet_melancholy', masking: 1, discomfort: .79,
  politeness: .94, cause: 'worry', stiffness: .8,
}, 18);
const idle = createIdleLife({ seed: 12, legs: measureLegs(human.skeleton) });
idle.setViewer(0, { yaw: 16, pitch: -6, distance: 2 });
const seconds = 1.52;
const face = sampleFacialExpression(performancePlan, seconds);
const frame = idle.sample(seconds, { face, pose: {
  surfaceY: 0,
} });
human.setPose({ ...frame.pose, pupilSize: .45 });
```

[Mouth and tongue](docs/mouth.md) shape 15 speech sounds that blend with emotion, and lips close on the real teeth of each face. [Lip-sync](docs/speech.md) plays speech from common voices, aligners, text and recordings. [Ocular gaze](docs/ocular-gaze.md) coordinates eye and head movement, tracks moving targets, holds gaze steady while walking or reclining, and adds reading scans, gaze-evoked blinks and light-reactive pupils. [Idle life](docs/life.md) layers breathing, spontaneous blinks, weight shifts and soft-tissue motion.

![The same eye with the pupil at 22, 45 and 72 percent of the visible iris](docs/media/optics.webp)

[`pupilSize`](docs/optics.md) sets how much of the visible iris the pupil fills, as seen from the front.

## Verification

`npm test` takes under a minute and needs no generated models. `npm run test:changed -- --bases build` runs what your edit can break. [Testing](docs/testing.md) explains the full run.

## Limits

- Seated jackets and skirts can still clip or bunch, and stepping multiple garment layers is slow ([#52](https://github.com/bdamokos/parametric-human/issues/52)).
- Hair can crease on sharp turns or move as a stiff sheet over backpacks, and short-cut hairlines can look abrupt ([#50](https://github.com/bdamokos/parametric-human/issues/50), [#51](https://github.com/bdamokos/parametric-human/issues/51), [#60](https://github.com/bdamokos/parametric-human/issues/60)).
- Hands can touch clothing during chair transfers ([#63](https://github.com/bdamokos/parametric-human/issues/63), [#68](https://github.com/bdamokos/parametric-human/issues/68)).

## Extending the library

[Register custom parts](CONTRACT.md#library), [fit garments](CONTRACT.md#garments), [write plugins](CONTRACT.md#plugins) or [add morph targets](docs/building.md#extensions). [`contract.json`](contract.json) lists joint parents, target names, presets and sockets.

## Licences

Source code uses the [MIT licence](LICENSE). Bence Damokos dedicates the generated models, procedural geometry and textures, and gallery renders to the public domain under [CC0 1.0 Universal](LICENSE-CC0). See [sources and licences](LICENSE-ASSETS.md) for the asset IDs, tools and measurement datasets.
