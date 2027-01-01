# Exporting people to other programs

Take a dressed, groomed and posed figure, with its motion, into Blender, a Three.js scene, a USD pipeline or an avatar app.

```js
import { writeFile } from 'node:fs/promises';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { bakeClip, chairTransfer, rigFigure, walking, writeGLB } from 'parametric-human/export/formats';

const human = assembleHuman(await loadHuman('build/female_base.glb'), { hair: 'chignon', wardrobe: ['oxford_shirt', 'pleated_trousers', 'penny_loafer'] });
const rig = rigFigure(human);
const clips = [walking(human), chairTransfer(human)].map(motion => bakeClip(human, rig, motion));
await writeFile('ada.glb', await writeGLB(rig, { clips }));
```

The same code runs in a browser. It needs only Three.js.

| Format | Function | Holds | Use it for |
| --- | --- | --- | --- |
| glTF 2.0 (`.glb`) | `writeGLB` | Figure, expressions, all clips | Blender, Three.js and whatever else reads glTF |
| VRM 1.0 (`.vrm`) | `writeVRM` | Figure as an avatar in T-pose, with named expressions, eye movement and your licence | Avatar apps, streaming, social worlds |
| VRM animation (`.vrma`) | `writeVRMA` | One clip | Playing a clip on any VRM avatar |
| OpenUSD (`.usdz`) | `writeUSDZ` | Figure, expressions, all clips. One of them plays | Film and visualization pipelines, AR viewers |
| BVH (`.bvh`) | `writeBVH` | One clip on a plain skeleton | Motion tools and retargeting |

All of them start from the same rig, so they agree on joints, surfaces and timing. For a still image in a renderer, or for your own file format, use [`describeFigure`](offline.md#export-a-figure) instead.

What the files leave out:

- Hair, skirts and coats don't swing. They follow the joints, and clothes take the shapes they settle into. VRM avatars have no spring bones.
- [Open shoes](open-footwear.md) of `createFootwear` aren't part of the figure, so in a file it is barefoot. Shoes of the wardrobe come along.
- Hair looks slightly darker than in the live figure, because its fine sheen has no counterpart in the formats.
- In an exported GLB at portrait distance, the hairline ends in a hard edge, and lashes and brows look coarser than in the live figure.
- The eyes are a picture of the live ones from the front, on the same bulging globe, with the pupil they had when you made the rig. They have no tears. `film: true` gives them a clear cornea over a real iris, for programs that trace light.
- Skin has its colour, freckles, moles and the blood of the pose painted into a map of its own. Pores, oil, down and the [folds of an expression](skin.md#folds) stay behind.
- In a VRM the lids don't follow the gaze up or down, so they cover more of the iris when the avatar looks far up.

## The rig

`rigFigure(human, options)` copies the figure as it stands: its body, clothes, hair, shoes and accessories, bound to every joint of its skeleton. The copy looks exactly like the figure in the pose it had, so pose the figure and let its clothes settle first if you want a particular default pose.

| Option | Default | Meaning |
| --- | --- | --- |
| `include` | visible meshes | `mesh => boolean` |
| `expressions` | all | Names of the expressions to keep. `true` for all, `false` for none. `raised_l` and `raised_r` stay either way |
| `film` | `false` | Keep the extra detail of the [film level](levels.md), such as a clear cornea |

The result is plain data: `joints`, `pose`, `parts`, `materials`, `textures` and in `morphs` the names of the expressions, with `raised_l` and `raised_r` for the skin round a raised arm. Units are metres, Y is up and the figure faces +Z. Every joint is rigid and has scale 1, because the stature is already in the geometry.

The detail comes from the [level](levels.md) of the figure. Choose it with `level` when you assemble. For distant people, set `human.setLOD(1)` before you copy, or use the [crowd](crowd.md) format.

## Motion

`bakeClip(human, rig, motion, { fps, cloth })` plays a motion on the figure and stores the joints, the expressions, and whatever moves on its joint, such as a phone in the hand. Solvers, helper joints and foot contact are all in the keys, so the program that opens the file needs none of them.

| Motion | Options |
| --- | --- |
| `walking(human, …)` | `speed`, [`walker`](walking.md#the-walker), by default of the figure's [age](ageing.md), `travel`. One even stride that loops. The figure walks in place with its root joint at the origin, and `extras.speed` in m/s tells how fast the floor passes. With `travel: true` the root joint carries it forward from the origin by `extras.stride` metres |
| `chairTransfer(human, …)` | `direction: 'rise'` or `'sit'`, `hold`, and the options of [`planSitToStand`](solvers.md#chair-transfers), with `walker` by default of the figure's age |
| `phoneUse(human, interaction, …)` | `mode`, `duration`. Attach the phone before you make the rig, see [phones](phones.md) |
| `gesture(human, kind, …)` | `'wave'`, `'point'`, `'explain'` or `'nod'`, with `side: 'left'` or `'right'` |
| `idling(human, …)` | `duration`, `seed`, `uses`. Breath, blinks and small shifts of weight, in a [way to stand](life.md#ordinary-ways-to-stand) that depends on the seed. `uses` gives the hands something to do |

Your own motion is an object. `pose` puts the figure where it should be at a moment:

```js
const turn = { name: 'turn', duration: 2, pose: seconds => human.setPose({ joints: { head: { yaw: 40 * Math.sin(Math.PI * seconds) } } }) };
bakeClip(human, rig, turn, { fps: 24 });
```

Shoes bend with the toes, in one to five shapes of each. Clothes and skin follow the joints. When a pose also makes clothes settle, as a jacket does under a raised arm, or folds the flesh of a deeply bent knee, the clip stores their exact shape at up to 24 moments as morph targets and blends between them. The moments go where they help most, until everything is within a millimetre. A figure that stands up in a jacket and trousers needs about fifty for that. With 24, one point in fifty is off by more than a millimetre. Each moment adds about 0.6 MB. `cloth` sets the highest number, and 0 leaves clothes, shoes and knees to the joints. The lids go along with the gaze and slide over the eye in a blink, for which the rig has the morph targets `gaze_down`, `gaze_up`, `blink_halfway`, `blink_l_halfway` and `blink_r_halfway`. Clips set them. Bake every clip before you write the file, because these shapes belong to the rig.

## GLB

```js
import { MeshoptEncoder } from 'meshoptimizer';

const bytes = await writeGLB(rig, { clips, meshopt: MeshoptEncoder, copyright: 'CC0' });
```

- `meshopt` compresses geometry and clips to about two thirds of the size, with the encoder of the `meshoptimizer` package. The viewer needs a meshopt decoder.
- `encodeImage({ name, width, height, channels, data, use })` returns `{ mimeType, bytes }` in PNG, JPEG, WebP or KTX2, or nothing for the built-in PNG. `use` is `'color'`, `'normal'` or `'data'` (roughness and metalness). Only `'color'` is in sRGB.
- `extend(gltf)` lets you add to the JSON before it is written.

Glass, sheen, clearcoat, anisotropy and other surface properties use the ratified `KHR_materials` extensions. A viewer without them shows the plain material.

### Open it in Blender

Tested with Blender 5.2.

1. Set the scene to 30 frames per second, or to the `fps` of your clips, before you import.
2. Choose *File > Import > glTF 2.0* and pick the file. The figure stands at the origin and faces −Y, Blender's front view.
3. Each clip is a track of the same name in the *Nonlinear Animation* editor, on the armature and on the face. Click the star of a track to play it alone.

Expressions are shape keys of the body mesh, under *Object Data*.

### Open it in Three.js

```js
import { AnimationMixer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder); // only for files written with `meshopt`
const { scene: ada, animations } = await loader.loadAsync('ada.glb');
scene.add(ada);
const mixer = new AnimationMixer(ada), walk = animations.find(clip => clip.name === 'walk');
mixer.clipAction(walk).play();

function frame(delta) { // seconds since the last frame
  mixer.update(delta);
}
```

`walk.userData.speed` is the pace. Move `ada` forward by `speed * delta` to walk through the scene. KTX2 images need a `KTX2Loader` on the loader as well.

## VRM

```js
import { writeVRM, writeVRMA } from 'parametric-human/export/formats';

await writeFile('ada.vrm', await writeVRM(rig, { meta: { name: 'Ada', authors: ['Your studio'], commercialUsage: 'personalProfit' }, expressions: { smirk: { expr_dimpler_smirk_l: .8 } } }));
await writeFile('walk.vrma', await writeVRMA(rig, clips[0]));
```

The avatar has all VRM presets for emotions, vowels and blinks, and each expression of the figure under its own name. `raised_l` and `raised_r` among them shape the shoulder of a raised arm. An animation from `writeVRMA` drives them. Shoulders, elbows and knees keep their shape through VRM node constraints.

`meta` is the licence that avatar apps show and enforce. `name` and `authors` are required. The file says what you say, and VRM forbids what you leave out:

| Field | Values, the default first |
| --- | --- |
| `avatarPermission` | Who may perform as the avatar: `'onlyAuthor'`, `'onlySeparatelyLicensedPerson'`, `'everyone'` |
| `commercialUsage` | `'personalNonProfit'`, `'personalProfit'`, `'corporation'` |
| `modification` | `'prohibited'`, `'allowModification'`, `'allowModificationRedistribution'` |
| `allowRedistribution` | `false`, `true` |
| `creditNotation` | `'required'`, `'unnecessary'` |
| `allowExcessivelyViolentUsage`, `allowExcessivelySexualUsage`, `allowPoliticalOrReligiousUsage`, `allowAntisocialOrHateUsage` | `false`, `true` |
| `version`, `copyrightInformation`, `contactInformation`, `references`, `thirdPartyLicenses`, `otherLicenseUrl` | Texts, `references` a list of them |

Unknown fields and values are errors. The bases, clothes and hair of this library are free to use ([licences](../LICENSE-ASSETS.md)), so the terms are yours to choose.

## USDZ

```js
import { writeUSDZ } from 'parametric-human/export/formats';

await writeFile('ada.usdz', await writeUSDZ(rig, { clips, play: 'walk' }));
```

The file is a `SkelRoot` with a skeleton, one `SkelAnimation` per clip and blend shapes. All clips need the same `fps`. `play` names the clip that viewers start. The others are next to it under `Skeleton`, ready to be bound. Materials are `UsdPreviewSurface`, which has no sheen, transmission or vertex colour. Hair and other parts with vertex colours are therefore split into `shades` tones, six by default, and keep the exact colours in `displayColor`.

In Blender 5.2, choose *File > Import > Universal Scene Description*. The clip named by `play` arrives as the animation of the armature.

Many garments are single layers that need both sides drawn. The file says so with `doubleSided`, which Blender and Hydra follow. The USD loader of Three.js does not, so there set `material.side = DoubleSide`. It also doubles the relief of cloth: halve `material.normalScale`.

## BVH

`writeBVH(rig, clip, { unit, helpers })` writes centimetres by default. `unit: 1` gives metres. The eyes and the helper joints that keep shoulders, elbows and knees in shape stay out unless `helpers` is true.
