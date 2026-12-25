# parametric-human

Build, dress and pose adult figures in Three.js. Generate the `female` and `male` bases once in Blender, then reuse each GLB for different body shapes, outfits and animations in the browser or Node.

![A figure in a teal track jacket with a bun, glasses and studs, front and rear jacket views, and a second figure walking in sportswear](docs/media/studio.webp)

[Quickstart](#quickstart) · [API contract](CONTRACT.md) · [Solvers](docs/solvers.md) · [Rendering the gallery](docs/studio.md) · [Licences](#licences)

Both bases share a 106-joint rig, 12 body and face controls, 36 expression targets and 20 attachment sockets. The assembler fits clothes and accessories to each body shape.

## Quickstart

Use Node 24 or newer and Blender 5.2 with MPFB enabled. The [builder](docs/building.md) expects `blender` on your path. For the default textured build, set `MPFB_ASSETS_DIR` to the extracted [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) directory containing `packs`, `skins` and `hair`.

```bash
git clone https://github.com/bdamokos/parametric-human.git
cd parametric-human
npm ci
export MPFB_ASSETS_DIR=/path/to/system-assets
npm run build:bases
npm run verify:bases
```

The default quality has 2K skin maps. `npm run build:bases -- --quality studio` makes them 4K, and `--quality low` has vertex colours only and needs no asset download.

Save this as `demo.mjs` in the repository root and run `node demo.mjs`. It writes a dressed, rigged figure to `ada.glb`, which opens in Blender and in any other program that reads glTF.

```js
import { writeFile } from 'node:fs/promises';
import { assembleHuman } from 'parametric-human';
import { rigFigure, writeGLB } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';

const base = await loadHuman('build/female_base.glb');
const human = assembleHuman(base, {
  build: 'athletic', age: 48, stature: 'average',
  hair: { id: 'bun', color: '#382321' },
  wardrobe: [{ id: 'jacket', color: '#157e80', trim: '#133b49' }, 'trousers', 'shoes'],
  accessories: ['glasses', 'stud', { id: 'stud', socket: 'ear_r' }, 'watch'],
});
human.setPose({ surfaceY: 0, gaze: [0.4, 1.7, 2], morphs: { expr_smile_duchenne: 0.5 } });

await writeFile('ada.glb', await writeGLB(rigFigure(human)));
```

In a neighbouring project, install the checkout and its Three.js peer with `npm install ../parametric-human three@^0.187.0`. In a browser, import `GLTFLoader` from `three/addons/loaders/GLTFLoader.js`. Pass the result of `await new GLTFLoader().loadAsync(url)`, with the URL of a base, to `assembleHuman` and add `human.root` to the scene. Call `human.dispose()` to release the figure while keeping the base available for reuse. On a page that is already drawing, use `await prepareHuman(base, recipe)`: it makes the same figure between frames.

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

Offline, a figure can [stand in a real place](docs/offline.md#stand-in-a-real-place), lit by its panorama and dressed in clothes that fall as cloth.

![Three hundred different people on a square](docs/media/crowd.webp)

A bare figure has about 29,000 triangles at `crowd`, 121,000 at `live` and 223,000 from `preview` up. `human.setLOD(1)` switches to a [mesh of 16,000](docs/building.md) for the distance, and `human.refinePaused()` sharpens a WebGL still after the last pose or solver update.

![Wireframe comparison of the two face meshes, with close-ups of fingers, shoulder, knee and a single eye](docs/media/topology.webp)

## Clothing, hair and accessories

![Short, bob, ponytail, braid, bun and long hairstyles paired with six different outfits on the same base](docs/media/wardrobe.webp)

| Registry | Recipe IDs |
| --- | --- |
| [Wardrobe](docs/wardrobe.md) | Shirts, knits, outerwear, trousers, shorts, skirts, dresses, evening wear and footwear, such as `basic_top` · `oxford_shirt` · `hoodie` · `blazer` · `jeans` · `wrap_dress` · `dinner_jacket` · `derby` |
| [Hair](docs/hair.md) | Crops, bobs, long cuts, curls, coils, locs, updos and braids, such as `short` · `pixie` · `lob` · `long_waves` · `afro` · `locs` · `chignon` · `twin_braids` |
| [Accessories](docs/accessories.md) | Eyewear, hats, hair accessories, jewellery, watches that tell the time, headphones, scarves, belt, pins and bags, such as `glasses` · `fedora` · `pendant` · `gmt_watch` · `headphones_travel` · `knit_scarf` · `backpack` |

The guides list every ID, and `library.wardrobe.ids()`, `library.hair.ids()` and `library.accessories.ids()` return them in code. There are also four [phones](docs/phones.md) with scriptable displays, and hands that hold and use them.

![Close-ups of the glasses and ear stud, pendant collar, watch face, bracelet and ring](docs/media/sockets.webp)

### Optional plugins

![A clean-shaven head, the same head with a short beard, and a geometric forearm tattoo](docs/media/plugins.webp)

[Tattoos](docs/tattoo.md) and a coordinated [jewellery set](docs/accessories.md#jewellery-set) are plugins, as are [your own](CONTRACT.md#plugins). Pass them as the third argument: `assembleHuman(base, recipe, { plugins: [tattoo()] })`. [Facial hair](docs/facial-hair.md) is a field of the recipe: `facialHair: 'full_beard'`.

## Posing and motion

![A hand in a cylindrical grip, an overhead reach, a seated figure and a walking stride](docs/media/motion.webp)

Pose the joints in degrees, then let a solver finish the job. Here a hand closes on a cylinder with a radius of 26 mm:

```js
import { solveFingerGrasp } from 'parametric-human/solvers';

human.setPose({ surfaceY: 0, joints: { shoulder_l: { raise: 25, abduct: 23 }, elbow_l: { flex: 60 } } });
solveFingerGrasp(human.skeleton, 'left', { type: 'cylinder', radius: 0.026 });
```

- **Arms and hands.** [Shoulders](docs/shoulder.md) move as collarbone, blade and arm together, with shrugs, loads and long reaches. [Hands](docs/hands.md) fold and spread like measured adult hands. [`createTouch`](docs/touch.md) lays one on a face, a coat or the other hand. They [spell words](docs/signing.md) in British, German and French Sign Language.
- **Moving objects.** [`solveGrip`](docs/solvers.md#grips-and-loads) fits opposing fingers to panels, rails and corners. `assessLoad` checks the force and torque against adult grip strength.
- **Using objects.** [Manipulation](docs/manipulation.md) covers turning a key, opening a jar, pouring and writing. [Dining](docs/dining.md) covers drinking, cutting food and taking a bite.
- **Whole-body motion.** [`planFootsteps`](docs/walking.md) walks on floors, stairs, slopes and soft ground, with a hand on the rail if you like, `planSitToStand` handles chair transfers, and `solveWholeBodyReach` recruits the spine and legs when arms fall short.
- **People who talk.** [`planGroup`](docs/groups.md) has two to eight stand together, look at each other, make room for whoever comes and take leave.
- **Mobility aids.** Wheelchairs, scooters, sticks, crutches, walkers and rollators in use, pushed or on a bus: [walking aids](docs/walking-aids.md), [wheelchair](docs/wheelchair.md), [driving](docs/driving.md), [pushing](docs/pushing.md), [passengers](docs/passengers.md), [records and models](docs/aids.md).
- **Queues and corridors.** [People wait in line](docs/meeting.md), move up and pass each other without touching, with prams, wheelchairs, cases, sticks and children.
- **Clothes and hair.** Free arms clear the body and the clothes, trousers break over shoes, and sleeves crease at the elbow. [`createHairPhysics`](docs/hair-physics.md) and [`createGarmentMotion`](docs/drape.md) let hair and loose clothes swing.
- **Motion of your own.** After custom limb solvers, call `createHelperDriver(human)()`.

## Body proportions

![Athletic, muscular, lean, soft and broad builds in identical sportswear, above three joint studies](docs/media/builds.webp)

Set [`build`, `stature`](CONTRACT.md#families) and the [`age`](docs/ageing.md) in years independently. The five builds are artistic variations. Arm lengths and shoulders follow [de Leva and ANSUR II](docs/anthropometry.md), and `asymmetry` gives a figure an uneven face, a higher shoulder, a tilted head, a crooked smile and a favourite leg.

![Three dressed figures at a fixed camera scale showing nominal statures of 1.58, 1.745 and 1.91 metres](docs/media/stature.webp)

For a realistic group, [`samplePeople`](docs/anthropometry.md) draws adults whose stature, build, widths and reach go together as they do in measured populations, by country, age and percentile. `fitPerson` gives each of them a body with those dimensions.

```js
import { samplePeople } from 'parametric-human/population';
import { appearanceOf, fitPerson } from 'parametric-human/population/bodies';

const people = samplePeople({ count: 4, age: [65, 90], percentiles: { thumbTipReach: [5, 95] }, seed: 3 });
const recipes = people.map(person => fitPerson(bases[person.sex], person, { recipe: appearanceOf(person) }).recipe);
```

**[Children](docs/children.md)**, dressed, of about 2, 4, 7, 10 and 13 years, for street scenes and for studies of reach and sightlines. They have bases of their own and are off until you load one.

![Children and adults on a pavement: walking hand in hand, riding in a pushchair, waiting and pressing a button](docs/media/children.webp)

## Exports

Take a figure and its motion into Blender, a Three.js scene, a USD pipeline or an avatar app: [exports](docs/exports.md) as GLB, VRM 1.0, USDZ and BVH, with walking, sitting down, phone use and gestures baked in.

## Expression and gaze

![Neutral face, isolated morphs, a gaze target and five samples from the expression engine](docs/media/expressions.webp)

The [expression engine](docs/facial-expression.md) blends FACS-inspired channels with appraisal and social masking. The last two panels above show a transition from worry to a polite smile.

- **Speech.** [Mouth and tongue](docs/mouth.md) shape 15 speech sounds that blend with emotion, and lips close on the real teeth of each face. [Lip-sync](docs/speech.md) plays speech from common voices, aligners, text and recordings.
- **Conversation.** [Gestures, gaze and listening](docs/conversation.md) follow the stress and pauses of what people say, standing or seated, with one hand free or both.
- **Gaze.** [Eyes and head](docs/ocular-gaze.md) move together, track moving targets and stay steady while walking or reclining, with reading scans, gaze-evoked blinks and pupils that react to light. [`pupilSize`](docs/optics.md) sets how much of the visible iris the pupil fills.
- **Idle life.** [`createIdleLife`](docs/life.md) layers breathing, blinks, weight shifts and soft-tissue motion.
- **Skin.** [Living skin](docs/skin.md) folds with the expression, blushes and pales, and has freckles, moles and pores of its own.

![The same eye with the pupil at 22, 45 and 72 percent of the visible iris](docs/media/optics.webp)

## Limits

- Seated jackets and skirts can still clip or bunch, and stepping multiple garment layers is slow ([#52](https://github.com/bdamokos/parametric-human/issues/52)).
- Hands can touch clothing during chair transfers ([#52](https://github.com/bdamokos/parametric-human/issues/52), [#68](https://github.com/bdamokos/parametric-human/issues/68)).

## Extending the library

[Register custom parts](CONTRACT.md#library), [fit garments](CONTRACT.md#garments), [write plugins](CONTRACT.md#plugins) or [add morph targets](docs/building.md#extensions). [`contract.json`](contract.json) lists joint parents, target names, presets and sockets.

`npm test` takes under a minute and needs no generated models. `npm run test:changed -- --bases build` runs what your edit can break. [Testing](docs/testing.md) explains the full run.

## Licences

Source code uses the [MIT licence](LICENSE). Bence Damokos dedicates the generated models, procedural geometry and textures, and gallery renders to the public domain under [CC0 1.0 Universal](LICENSE-CC0). See [sources and licences](LICENSE-ASSETS.md) for the asset IDs, tools and measurement datasets.
