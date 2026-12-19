# Contract v0.1.0

[`contract.json`](contract.json) lists the names, ranges and registry defaults.

## Asset schema

`loadHuman` and `assembleHuman` require schema 1. Each GLB contains 61 joints, the shoulder weights and the full set of identity and expression targets. Generate the GLBs with the builder from the same checkout as the runtime. Match joints by name and fit custom garments to the skeleton in the loaded GLB.

## Conventions

World metres, +Y up, figures face +Z and the anatomical left is +X. Joint controls are in degrees. `root.yaw` is in radians, and `root.pitch` and `root.roll` are in degrees. The kinematic solvers use radians. The facial solver emits angles in degrees.

## Package exports

| Subpath | Exports |
| --- | --- |
| `parametric-human` | `assembleHuman`, `createPoseBridge`, `groundPose`, `supportHeights`, `restingHeight`, `rebind`, `createHelperDriver`, `createGazeDriver`, `createStudioLights`, `definePlugin`, `fittedPositions`, `transferSkin`, `bindGarment`, `cutGarment`, `hideCovered`, `createLibrary`, `library`, `createFamilyRegistry`, `families`, `contract` |
| `parametric-human/solvers` | `solveGrip`, `gripTarget`, `motionPath`, `pointAt`, `directionAt`, `partVertices`, `movingGeometry`, `assessLoad`, `gripStrength`, `strengthReferences`, `frictionPresets`, `hardwarePresets`, `solveHandChain`, `solveTwoHandTargets`, `solveFingerGrasp`, `solveWholeBodyReach`, `planFootsteps`, `measureLegLength`, `evaluateLocomotionPose`, `scapulohumeralRhythm`, `rhythmFromDirection`, `clavicleDelta`, `scapulaDelta`, `BONE_PIN`, `walkDuration`, `plateauSpeed` |
| `parametric-human/solvers/facial-expression` | `planFacialExpression`, `sampleFacialExpression`, `createFacialExpressionEngine`, `FACIAL_EMOTIONS`, `FACIAL_EXPRESSION_KEYS`. All five are also exported by `parametric-human/solvers` |
| `parametric-human/solvers/cloth-drape` | `createClothSim`, `extractClothColliders`, `bakeCloth` |
| `parametric-human/solvers/breathing` | `sampleBreathing`, `stepBreathing` |
| `parametric-human/solvers/soft-tissue` | `SOFT_TISSUE_REGIONS`, `sampleSoftTissue`, `compressSoftTissue`, `pressureForIndentation`, `solveSoftTissue`, `createTissueMotion` |
| `parametric-human/solvers/idle-life` | `createIdleLife` |
| `parametric-human/solvers/portrait-attention` | `createPortraitAttention`, `sampleEyeLife` |
| `parametric-human/examples/tattoo`, `parametric-human/examples/facial-hair`, `parametric-human/examples/jewellery` | Optional `tattoo()`, `facialHair()` and `jewellery()` plugins |
| `parametric-human/solvers/scapulohumeral` | Shoulder rhythm with no imports, suitable for module workers |
| `parametric-human/node` | `parseGLB(bytes)`, `loadHuman(path, options)`, `verifyAsset(bytes, options)` (Node only). `{ extensions: true }` accepts a downstream base that adds to the contract |
| `parametric-human/contract.json` | This contract as data |

The `/solvers` entry point also exports all functions and constants from its subpaths. See the [solver guide](docs/solvers.md) for units and conventions.

`three` is a peer dependency. Everything except `./node` runs unchanged in Node and in browsers. Those modules import only each other and `three`, never JSON or Node built-ins.

## Rig

Every family has the same 61 joints with the same names and parents.

- **53 body joints.** `Root`, `pelvis`, `spine_01` to `spine_03`, `neck_01`, `head`, and on each side `clavicle`, `upperarm`, `lowerarm`, `hand`, `thigh`, `calf`, `foot`, `ball`, plus three phalanges for `thumb`, `index`, `middle`, `ring` and `pinky`.
- **2 shoulder helpers.** `upperarm_half_l/r` share the origin, rest orientation and clavicle parent of `upperarm_l/r`. Each turns through half of the upper arm's rotation relative to rest, including twist (`includeTwist: true`). Its influence is strongest at the shoulder cap and fades down the upper arm. The driver chooses the quaternion hemisphere centred on a 90° forward rotation about the clavicle axis. See the [tested twist and reach ranges](docs/building.md#verification). Other rotation paths can cross the hemisphere boundary and switch arcs. The helpers do not resolve collisions.
- **4 leg helpers.** `thigh_half_l/r` and `calf_half_l/r` carry the hip crease and knee through half the limb swing, excluding twist.
- **2 gaze pivots.** `eye_l` and `eye_r` sit under `head` at the centre of each eyeball. They are rotation pivots for aiming the eyes, not anatomical bones. At rest local +Y points out through the pupil.

Bone roll and the A-pose angle vary between families. Never write a solver's Euler angles straight into a bone. Capture the bind pose and apply rotations relative to it, as `createPoseBridge` does.

### Rules for external retargeting

1. **Rotate joints, never translate them.** Moving `head` or `neck_01` to match another rig's head position stretches the neck. Only `Root` or the figure's `root` object may move.
2. **Spread the trunk and neck.** `spine_01`, `spine_02` and `spine_03` reach 1/3, 2/3 and all of the trunk rotation. `neck_01` takes 40% of the head's rotation relative to the chest and `head` the remaining 60%.
3. **Drive the helpers after every pose change.** `createPoseBridge` does this. Other animation sources call the function returned by `createHelperDriver(figure)`.
4. **Lift the collarbones.** The initial lift is a third of the elevation above 60°, capped at 30°. It fades for an arm swung behind the chest. Above 120° the bridge gradually blends in 12% of the difference from the predicted scapular upward rotation and 28% of clavicular posterior roll. The clavicle represents the shoulder girdle. These high-angle gains are animation settings.

### Head aim and eye gaze

The head and eyes are separate controls.

- `joints.head` and `joints.neck` turn the head. The eyes then travel with it.
- `gaze: [x, y, z]` is a world-space point to look at. If the entry has no `joints.head` or `joints.neck`, the head turns towards the point first, within 75° sideways, 40° up and 50° down. Both eyes then cover what is left, each converging on the point.
- If the entry does pose the head, that pose is kept exactly and only the eyes aim at the point. A solved head pose is never applied twice.
- `gaze: { target, headShare }` lets the head cover only part of the way. `headShare` runs from 0 to 1 and defaults to 1.
- `eyes: { yaw, pitch }` sets the eyes directly, in degrees relative to the head. Positive yaw looks to the figure's left and positive pitch looks down, as for the head. It overrides `gaze` for the eyes.

- `pupilSize` specifies pupil radius as a fraction of iris radius, from 0.15 to 0.85. A pose overrides the recipe for one frame. The default is 0.45. Read the result in `human.state.pupilSize`.

Eye rotation is clamped to 35° sideways, 25° up and 30° down. The base eye sphere bounds the rotating surfaces around each pivot. At textured LOD0, [a clear cornea covers a recessed iris](docs/optics.md). The builder checks selected lid poses against that sphere.

On textured bases at `standard` or `studio` quality, the upper lids follow vertical gaze at **both** mesh levels. Looking down uses the remaining blink range on each side. Looking up raises the upper lids. With `low` quality, an untextured base or `detail.textures: false`, drive the lids manually by adding a little `blink` for a strong downward look.

Aiming happens after the contact fit, so a figure that has been moved onto a seat or floor still looks at the point.

Figures without gaze pivots still work. The head aims and the eye step is skipped.

## Figures

`createPoseBridge(figure, options)` accepts any object with these fields, so a placeholder mannequin or another rig can stand in for a parametric base.

| Field | Meaning |
| --- | --- |
| `root` | `Object3D` at the top of the figure |
| `bones` | Map from name to `Bone`. Required: `pelvis`, the spine, `neck_01`, `head`, and on each side `clavicle`, `upperarm`, `lowerarm`, `hand`, `middle_01`, `thigh`, `calf` and `foot`. Other joints are optional. |
| `lod` | `lod[0]` lists the skinned meshes measured for contact |
| `nativeHeight` | Unscaled stature in metres |
| `updateControls(entry, level)` | Optional. Runs once per pose, before contact is measured. Its return value is merged into the pose state. |

Options are `heightScale`, `fitSupports`, `floorY` and `seatBox`. `fitSupports` turns the hips by at most 24° to bring the heels of a seated figure to `floorY`. `gap` is the distance left in metres, which is not zero when that limit is reached. The bridge returns `apply(entry, level)`, which returns `{ height, pose, offset, gap?, gaze? }`. `gaze` gives each eye's `yaw` and `pitch` relative to the head in degrees, and `reached`, which is false when a limit stopped the eye short of the target.

### Pose entries

`{ root, scale, joints, surfaceY, seat, base, gaze, eyes, pupilSize, morphs, controls }`, all optional.

- `joints` uses `spine {lean, twist, side}`, `head` and `neck {pitch, yaw, tilt}`, `shoulder_l/r` and `hip_l/r {raise, abduct, twist}`, `elbow_l/r`, `knee_l/r` and `ankle_l/r {flex}`, and `wrist_l/r {flex, abduct, twist}`.
- `scale` defaults to `nativeHeight / 1.745`. The hip centre starts `0.9 * scale` above `root.y`. Not every body has its hips there, so give `surfaceY` whenever the figure must touch something.
- `surfaceY` is the support height. The figure is moved vertically until its lowest measured skin touches it. With `seat`, only pelvis and thigh skin is measured. `seatBox` limits that to a footprint.
- `morphs` drives expression targets for this frame. `controls` is free for plugins. The core ignores it.

## Assembling a human

```js
const human = assembleHuman(gltf, recipe, { plugins, fitSupports, floorY, seatBox });
human.setPose(entry);
human.setLOD(1);
human.dispose();
```

The options also take a `library` and a family `registry` in place of the default ones.

`gltf` is a decoded base (a GLTFLoader result or its scene). It stays untouched, and any number of figures can share it. The result is a figure as above with `skeleton`, `meta`, `recipe`, `state`, `plugins`, `setPose`, `setLOD`, `socket` and `dispose`.

| Recipe field | Meaning |
| --- | --- |
| `family`, `variant` | Must match the asset. Both default to it. |
| `build`, `age`, `stature` | Optional names from [the preset tables](#families). Omission preserves the base defaults. |
| `heightScale` | Positive uniform multiplier applied after the stature preset. Without a preset, use `metres / nativeHeight` for a nominal height in metres. |
| `morphs` | Identity and resting expression weights |
| `skinHex`, `irisHex` | `#rrggbb`. Textured bases retain the underlying variation |
| `pupilSize` | [Resting pupil to iris radius ratio](#head-aim-and-eye-gaze) |
| `quality`, `detail` | [Tier and optional overrides](#quality) |
| `wardrobe`, `hair`, `accessories` | Parts from the library. See [Library](#library). |
| `pose`, `name` | First pose entry and root name |

Identity is fixed at assembly, because the skeleton is fitted to it. `rebind` moves each joint by the base's offsets and recalculates the inverse binds. It runs before posing, garments and plugins. Unknown morph names and non-finite numbers throw.

### Morph targets

The core families have twelve identity targets. They are `weight`, `muscle`, `curvy`, `height_delta`, `face_narrow`, `face_soft`, `muscle_upper`, `muscle_lower`, `body_fat_soft`, `abdomen_tone`, `adult_age` and `shoulder_width`. The first four run from −1 to 1 and the rest from 0 to 1. `height_delta` is worth 60 mm at 1.745 m.

All families share the 28 expression targets listed under `targets.expression`. They run from 0 to 1, rest at 0 and may change every frame.

Families can define different sets of morphs. Read `targets` from the loaded asset.

## Quality

A recipe inherits `meta.appearance.quality` unless it supplies `quality`. `figure.quality` is the tier name. `figure.detail` is the resolved set of options in `contract.quality`. Override individual fields with `detail`, for example `{ quality: 'studio', detail: { subdivision: false, hair: 'solid' } }`.

| Field | `low` | `standard` | `studio` |
| --- | --- | --- | --- |
| `lod` on assembly | 1 | 0 | 0 |
| `textures` for body, eyes and facial features | false | true | true |
| `microSkin` for the physical skin material | false | false | true |
| `subdivision` of the visible LOD0 body triangles | false | false | true |
| `hair` | `solid` | `cards` | `cards` with extra strands |
| `cloth` | `simple` | `woven` | `woven` |

Only values shown for each field are valid. `setLOD` changes mesh visibility. It does not rebuild materials, recover maps absent from the source GLB or free a decoded texture. Turning off `textures` drops the optional facial meshes and base maps. Hair, fabric and plugin textures have independent controls. `microSkin` needs a normal map. Studio subdivision adds a curved midpoint to each visible edge and interpolates UVs, morphs and up to four skin influences. Original vertices keep their indices.

Call `human.refinePaused()` after posing or solving a still. For a subdivided LOD0 body it compensates for skinning drift at new edge midpoints and shades adjacent folds on physical skin. It returns `true` when enabled. Other levels and unsubdivided bodies return `false`. Repeated calls on the same pose are idempotent. The next `setPose` removes the corrections. Call it before solving again if editing bones directly.

`createStudioLights({ shadows: true })` returns a Three.js group with key, fill, rim and hemisphere lights. The shadow camera frames a standing adult near the origin. Enable shadow mapping on your renderer to receive the key shadow. Call `rig.dispose()` to detach it and release the shadow maps. Studio skin uses a thin-surface backlight approximation in the Three.js WebGL renderer.

## Base assets

Every GLB has one skin, `LOD0_body`, `LOD0_eyes`, `LOD1_body` and `LOD1_eyes` with `Human_skin` and `Human_eyes`. LOD1 has at most 15,000 triangles including the eyes. Textured builds add embedded PNGs, UVs, `LOD0_brows`, `LOD0_lashes`, `LOD0_teeth`, `LOD0_tongue` and `LOD0_throat`, with corresponding `Human_` materials. The eyes use iris pigment and a clear coat on the pivot sphere. The following metadata is available on `scene.userData.parametricHuman`.

| Key | Value |
| --- | --- |
| `appearance` | `{ quality, resolution, assetIds, albedoReference, hairSample? }`. Textured bases carry a 96 × 64 array of strand brightness samples in row order. Resolution is the skin map width in pixels, zero for the map-free build |
| `schema`, `kind` | `1`, `"body"` |
| `family`, `variant`, `stage` | Registry identity |
| `nativeHeight` | Metres |
| `targets` | `{ identity, signed, expression }` for this asset |
| `jointOffsets` | Per identity target, the bind-space shift of each joint in metres |
| `statureOffsets` | Per identity target, the change in stature in metres |
| `eyes` | `{ radius, irisAngle, l, r }`, with the centres in bind space |
| `landmarks` | `{ ear_l, ear_r }`, each with a bind-space `position` and its `offsets` per identity target |
| `sockets` | `{ head }`, a fingerprint of the head bind matrix for rigid attachments |
| `dataHash` | SHA-256 of the GLB binary chunk |

Both bases have smooth, anatomically neutral adult surfaces. The verifier checks the name list, surface curvature and material structure. The separate pigment test checks the source mask.

## Families

`families` is a registry. `createFamilyRegistry(definitions)` makes an independent one.

| Family | Stage | Variants | Status |
| --- | --- | --- | --- |
| `female`, `male` | adult | `standard` (1.745 m) | core |

Both standard bases support the same `contract.presets`. These are assembly settings, so a single GLB can serve multiple identities.

| Field | IDs | Effect |
| --- | --- | --- |
| `build` | `athletic`, `muscular`, `lean`, `soft`, `broad` | A mix of body and facial weights |
| `age` | `young_adult`, `middle_age`, `older_adult` | Facial shape at `adult_age` 0, 0.5 or 1. These labels carry no age in years. |
| `stature` | `short`, `average`, `tall` | 1.58, 1.745 or 1.91 metres respectively, before `heightScale` |

Plugin recipe hooks run first. Explicit `morphs` then override preset weights, including zero. The fitted `nativeHeight` incorporates the identity's stature offsets. A named stature applies a uniform factor of `contract.presets.stature[id] / nativeHeight`, preserving changes in proportion from `height_delta`. `state.height` reports the nominal scaled height. Pose, hair and footwear change the visible bounds. Unknown preset IDs throw.

The bases are unclothed, so every family is adult. The registry and the runtime accept only `stage: "adult"`, and the builder also checks the age macro.

## Extension points

A figure is put together from parts, like building bricks. Use the built-in ones or register your own. None of these needs a change to the core.

| To add | Use |
| --- | --- |
| Clothing | `library.wardrobe.register`, with the [garment tools](#garments) |
| Hairstyles | `library.hair.register` |
| Jewellery, glasses, hats, watches | `library.accessories.register`, on a [socket](#sockets) |
| Additional surface targets | A builder extension for new shapes or targets, and a plugin that claims them |
| Skin, make-up, facial and other visual features | A plugin that changes the materials of `figure.lod` or adds meshes |
| Animation | Any function of time that returns a pose entry. A plugin's `update` and `afterPose` can add to it. |
| Solvers | A plugin's `afterPose`, or your own code after `setPose` |
| Body families | `families.register`, with a base from the builder |

A solver that turns limbs must run the helpers again. Create the driver in `install`, while the figure is in its bind pose:

```js
install({ figure }) {
  const driveHelpers = createHelperDriver(figure);
  return { afterPose(state, entry) { mySolver(figure.skeleton, entry.controls); driveHelpers(); } };
}
```

## Library

`library` has three open registries, each with `register(id, part)`, `get`, `has` and `ids`. `createLibrary({ wardrobe, hair, accessories })` makes a separate library from your own parts only.

```js
library.hair.register('my_bob', {
  install({ addMesh }) { addMesh(bobMesh.clone()); },            // follows the head
});
library.accessories.register('my_stud', {
  sockets: ['ear_l', 'ear_r'],                           // the first is the default
  install({ addMesh, options }) { addMesh(makeStud(options.color)); },
});

assembleHuman(base, {
  wardrobe: ['basic_shorts', { id: 'basic_top', color: '#aa3344', sleeve: .5 }],
  hair: 'my_bob',
  accessories: ['my_stud', { id: 'my_stud', socket: 'ear_r', color: 'gold' }],
});
```

- A recipe names a part by its id, or as `{ id, ...options }`. An unknown id throws.
- A part is a small plugin. `install` gets the same arguments as a [plugin](#plugins), plus `options`, and may return the same hooks. `families` and `targets` also work as they do there.
- Parts go on after all plugins, in the order wardrobe, hair, accessories. A plugin's `recipe` hook can therefore choose an outfit.
- **Garments** list the `slots` they fill: `underlayer`, `top`, `bottom`, `outerwear`, `feet`, `hands` and `headwear`. A dress fills `top` and `bottom`. Two garments in one slot throw.
- **Hair** meshes follow `head` and its identity offset. Model them on the base without any morphs. Hair that should bend is a `SkinnedMesh`.
- **Accessories** list the `sockets` they fit. Their mesh is relative to the socket.

| Registry | Built-in IDs |
| --- | --- |
| [Wardrobe](docs/wardrobe.md) | `basic_top`, `basic_shorts`, `long_sleeve`, `trousers`, `jacket`, `shoes` |
| [Hair](docs/hair.md) | `short`, `bob`, `ponytail`, `braid`, `bun`, `long` |
| [Accessories](docs/accessories.md) | `glasses`, `collar`, `stud`, `watch`, `bracelet`, `ring` |

### Sockets

`human.socket(name)` returns an `Object3D` that follows the body, including its identity.

| Socket | Place | Axes at rest |
| --- | --- | --- |
| `head`, `neck` | The head joint, and the middle of the neck | As the figure |
| `ear_l/r` | The earlobe, on the skin | As the figure |
| `wrist_l/r` | Just above the wrist, at the centre of the forearm | +Y towards the hand |
| `finger_thumb_l/r`, `finger_index_l/r`, `finger_middle_l/r`, `finger_ring_l/r`, `finger_pinky_l/r` | The centre of the finger, where a ring sits | +Y towards the fingertip |

## Plugins

A plugin is the general building brick. Library parts are plugins with a place on the body.

```js
export const hat = definePlugin({
  id: 'hat',
  families: ['female', 'male'],               // optional, default all
  targets: { identity: [], signed: [], expression: [] }, // extra names this plugin owns
  recipe(recipe) { return recipe; },          // adjust before validation
  install({ figure, recipe, meta, addMesh, own }) {
    addMesh(hatMesh, { lod: [0, 1], bone: 'head' });
    return {
      update(entry) {},      // each pose, before contact is measured. May return state.
      afterPose(state, entry) {}, // each pose, after the skeleton is final
      setLOD(level) {},
      dispose() {},
    };
  },
});
```

- `install` runs after `rebind` and before the first pose, in declaration order. `update`, `afterPose` and `setLOD` use the same order and `dispose` the reverse.
- `addMesh(mesh, { lod, bone, space, socket })` attaches a rigid mesh to a joint. By default `space` is `'template'`: the mesh was authored against the base without any morphs, such as a hairstyle, and it moves by the joint's identity offset. Use `'fitted'` for a mesh placed on `fittedPositions`. With `socket` the mesh's own transform is relative to that socket. Without `bone` or `socket` the mesh must be a `SkinnedMesh`, and it is bound to the figure's skeleton. Skinned LOD0 meshes take part in contact measurement.
- `own(resource)` registers anything with `dispose()` for cleanup.
- A downstream base with additional morph targets lists them in its own `targets` metadata. A plugin claims them through `targets`, and only then can a recipe or pose drive them. Unclaimed extra targets throw.
- The Blender builder takes `--extension file.py`, which may define `shape(ctx)`, `targets(ctx)`, `surfaces(ctx)` and `metadata(ctx, meta)`.

## Garments

1. Call `fittedPositions(mesh)` for the body surface in bind space with the identity applied. Fit the garment to that.
2. `transferSkin(geometry, bodyMesh)` copies interpolated `skinIndex` and `skinWeight` from the nearest body surface. Independent weights drift away from the body in a deep bend.
3. `bindGarment(figure, geometry, material, { lod })` binds it to the same skeleton.
4. `hideCovered(bodyMesh, covered)` gives the body its own index without the triangles whose three vertices are all marked covered. It returns a function that restores the original. Keep a small overlap inside cuffs, hems and collars. The garment tools still see the whole body afterwards.

For close-fitting clothes, `cutGarment(bodyMesh, cover, { thickness, ease })` replaces the first two steps. `cover(point, vertex)` gives the distance inside the pattern in metres. The hem runs where this reaches zero. `thickness` defaults to 5 mm. `ease` adds room between seams and defaults to zero. The result holds `geometry`, the coverage `depth` per body vertex and the `inset` per garment vertex.

For triangles crossing the hem, `hideCovered(bodyMesh, covered, { tuck: i => metres })` can draw the covered end inward without moving the exposed end. The [wardrobe guide](docs/wardrobe.md) covers layering and fit checks.

Allow for garment thickness plus 6 to 8 mm when solving a hand onto a clothed body.

## Solvers

The generic solvers ship in the same package under a separate subpath. They depend only on `three`, a `Skeleton` and the joint names above. They never import the assembly code, and the assembly code never imports them. A consumer that only needs poses pays nothing for them, and other rigs with the same joint names can use them.

Apply them in this order: pose bridge, then `evaluateLocomotionPose` or `solveWholeBodyReach`, then `solveHandChain` and `solveFingerGrasp`, then the helper driver. The solvers rotate limbs directly, so the helpers must run again last.

Contact-specific, furniture-specific and scenario-specific solvers belong downstream.
