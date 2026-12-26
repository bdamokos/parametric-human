# Building the bases

Use Node 24 or newer and run `npm ci` in the checkout. The tested Linux setup uses Blender 5.2.6 LTS on `PATH` with MPFB 2.0.18 enabled.

For textured builds, point `MPFB_ASSETS_DIR` at the extracted [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) directory. It contains `packs/makehuman_system_assets.json`, `skins/`, `eyes/`, `eyebrows/`, `eyelashes/` and `hair/`. With MPFB alone, use `npm run build:bases -- --quality low`.

```bash
npm run build:bases                  # female and male into build/
npm run verify:bases                 # checks in Blender
npm run test:all -- --bases build    # all checks through the runtime, hours of computing
```

The stored [finger angles](hands.md#prepared-handshapes) are fitted to the skin of the hands. After an adult build that changes the hands or fingertips, run `npm run handshapes` (10 to 15 minutes) and commit the result. `tests/hands.test.mjs` fails until then.

For a separate MPFB profile, set `BLENDER_USER_EXTENSIONS` and the corresponding Blender profile variables. `--factory-startup` disables MPFB.

To build a single base, specify `--family`.

```bash
blender --background --python-exit-code 1 --python blender/build_base.py -- \
  --out build --family female
```

| Option | Meaning |
| --- | --- |
| `--quality` | `low` for geometry without images, `standard` for 2048 px skin maps (default), `studio` for 4096 px |
| `--assets-dir` | Root of the system pack. Overrides `MPFB_ASSETS_DIR` |
| `--family` | A family from `contract.json`, or `core` (default) for both adult bases |
| `--variant`, `--stature` | Select a variant by name or native height in metres. Requires a single `--family` |
| `--extension` | A Python file with builder hooks. May be repeated. |

Each GLB contains both body LODs and occupies about 28 MiB at `low`, 38 MiB at `standard` or 56 MiB at `studio`. Use separate `--out` directories to keep several tiers. The [level](levels.md) of a figure selects the displayed LOD and materials.

| Triangles in the file | Body | Both eyes | Together |
| --- | ---: | ---: | ---: |
| LOD0 | 26,756 | 1,664 | 28,420 |
| LOD1 | 14,448 | 512 | 14,960 |

Textured bases add 17,960 triangles at LOD0 (30,636 at `studio`) for brows, lashes, teeth, gums, tongue and throat. From `live` up, the figure divides the triangles further where the body curves. Contact measurements always use LOD0.

## Without Blender

GitHub builds the figures for free in a fork of this repository:

1. Fork the repository, open **Actions** in your fork and switch the workflows on.
2. Choose **Build figures**, then **Run workflow**. Pick adults, children or all, and the quality.
3. After a few minutes, open the finished run and download **figures** at the bottom of its page. GitHub deletes the file after a day.
4. Unpack it into `build/` in your checkout and run `npm ci`.

## How it works

- [`proportions.py`](../blender/human/proportions.py) sets [arm lengths and wrist girth](anthropometry.md#target-measures) on the MPFB body. [`shapes.py`](../blender/human/shapes.py) blends identity and expression targets. Vertex indices stay stable until export splits UV seams.
- The builder smooths the chest and pelvis across the rest shape and morphs. [`relief.py`](../blender/human/relief.py) rounds the ankles without changing heel height and displaces skin along its normals for muscle and joint contours.
- The rig stores joint offsets per identity and earlobe landmarks. Hip, knee and elbow weights blend with [half-rotation helpers](../CONTRACT.md#rig). [`hinge.py`](../blender/human/hinge.py) shares the skin round the elbow so that forearm and upper arm stay full until they touch and then close. Two fold joints per elbow carry that flesh, and [`hinge-fold.mjs`](../src/shared/hinge-fold.mjs) turns them. [`shoulder.py`](../blender/human/shoulder.py) places the collarbone, blade and twist joints and applies [weights fitted to a simulated shoulder](shoulder.md#skin). Each vertex has at most four influences. LOD1 decimation preserves morph offsets.
- [Skin baking](../blender/human/skin.py) masks CC0 pigment to the face, upper neck and hands. Studio combines resampled 2K pigment with 4K grain, tangent normals and roughness. The builder measures ear occlusion.
- [Brows and lashes](../blender/human/features.py) follow the fitted head and expression targets.
- The [mouth](mouth.md) is procedural: [`teeth.py`](../blender/human/teeth.py), [`tongue.py`](../blender/human/tongue.py) and [`oral.py`](../blender/human/oral.py) place it behind the lips, and [`oral_maps.py`](../blender/human/oral_maps.py) paints it. [`lips.py`](../blender/human/lips.py) lays a chart around the mouth, shapes the lips on it and stores it as the second UV set.
- [`sculpt.py`](../blender/human/sculpt.py) models the smiles and the laugh as finished faces: a table says where each part goes, the lips lie on the teeth, and the skin between bends as little as it can. [`whole.py`](../blender/human/whole.py) takes away what the runtime adds and stores the rest as targets.

## Verification

| Feature | Implementation | Checks |
| --- | --- | --- |
| Forward and overhead reach | [Collarbone, blade and twist joints](shoulder.md) with fitted weights | [Pose and area sweep](../tests/shoulder.test.mjs) |
| Muscle and joint surfaces | [Joint-relative contours](../blender/human/relief.py) | [Blender verifier](../blender/verify_base.py) and [surface studies](media/builds.webp) |
| Adult identities | [Build, age and stature presets](../CONTRACT.md#families) | [Fit and scaling tests](../tests/presets.test.mjs) |
| Hair and clothing | [Hairstyles](hair.md) and [wardrobe pieces](wardrobe.md) | [Hair motion](../tests/hair.test.mjs) and [hem clearance](../tests/wardrobe.test.mjs) |
| Measured attachments | [Accessories](accessories.md) across all 20 sockets | [Attachment and clearance tests](../tests/accessories.test.mjs) |

`npm test` uses a procedural figure and `npm run test:all` includes the generated GLBs. [Testing](testing.md) explains both. Set `HUMAN_SWEEP=1` for the extended pose and fit tests. `VRM_SCHEMAS` can name a folder with the JSON schemas of the [VRM specification](https://github.com/vrm-c/vrm-specification/tree/master/specification) to check exported avatars against them.

```bash
HUMAN_SWEEP=1 npm run test:all -- --bases build
```

`npm run verify:bases` imports both GLBs into Blender to check skinning, images, UVs and map resolution. It checks that the lids of the base [clear the eyes](optics.md#lids) at both LODs and rejects angles of 90° or more between adjacent LOD0 face normals across an Achilles tendon edge.

Run the pigment mask check against the source rig separately.

```bash
blender -b --python-exit-code 1 --python blender/verify_skin.py -- "$MPFB_ASSETS_DIR"
```

### Pose and fit checks

- **Shoulders.** The test raises each arm from 0° to 180° without twist on both bases, using the default identity and five builds. Abduction falls linearly from 13° to zero between 65° and 90° of elevation. Steps are 15° normally and 1° in the extended run. The test checks intersections in the skin that follows `upperarm_half`, excluding pairs that share vertices. The fifth percentile of posed-to-rest triangle area ratios must exceed 0.35.
- **Rotation continuity.** On the default identities, the test steps forward elevation by 1° at −90°, 0°, 50°, 60°, 75° and 90° of twist, plus 45° with −15° abduction. With 75° and 90° the lift ends at 150° and 120°. No joint of the shoulder may turn by 2° or more in a step. Large twists can still fold the skin under the arm.
- **Wardrobe.** The extended run covers five builds, three outfits, both bases and LODs, standing and three seated poses (right angle, deep and deep with 10° forward lean). The short-sleeve outfit also gets 90° and 170° arm lifts on all five builds and the default identities, with paused refinement where supported.
- **Collars.** The sweep covers seven identities, three necklines and three head angles per base and LOD. It tests edge–face crossings in both directions. Coplanar contact and full enclosure can escape detection.

See [the studio guide](studio.md) to render the generated bases.

## Models of aids

```bash
npm run build:aids                    # five models into build/aids/, in about two minutes
HUMAN_BASES=build npm test            # also compares them with their records
```

This needs Blender alone, without MPFB or its assets. To build a single one, add `-- --aid wheelchair`.

[`blender/aids/`](../blender/aids/__init__.py) draws the [wheelchair, the power chair and two scooters](aids.md#built-models). The drawing files work in millimetres with Z up and the front along −Y. [`workshop.py`](../blender/aids/workshop.py) has the tubes, plates, bolts and cushions that they share and [`finishes.py`](../blender/aids/finishes.py) the materials. The code is MIT and the models are CC0.

## Clothes

```bash
npm ci
python3 -m venv .venv && .venv/bin/pip install numpy scipy matplotlib warp-lang==1.20.1
.venv/bin/python blender/clothes/build.py --bases build --family female --out build/clothes
```

This writes `shirt_female.npz`, a buttoned shirt cut and sewn for the adult base in `build/`. It needs Node and Python but not Blender. One build takes a few minutes on one processor core. It repeats itself exactly on one machine, while another type of processor may lay some folds differently. The patterns and the code are our own, and the garment files are CC0.

1. [`poses.mjs`](../blender/clothes/poses.mjs) takes the bare skin, the joints and the trousers from the base through the runtime.
2. [`measures.py`](../blender/clothes/measures.py) takes the measures, [`shirt.py`](../blender/clothes/shirt.py) drafts the panels from them and [`pattern.py`](../blender/clothes/pattern.py) divides the panels into triangles and sews them.
3. [`hang.py`](../blender/clothes/hang.py) puts the shirt on the figure with its arms at 45°, turns the collar down and lowers the arms. [`cloth.py`](../blender/clothes/cloth.py) simulates the weave.
4. [`trims.py`](../blender/clothes/trims.py) closes the front from the collar to the hem and adds stitches, pocket and buttons. [`pack.py`](../blender/clothes/pack.py) binds everything to the joints and moves it into the bind pose.

| Array | Per | Content |
| --- | --- | --- |
| `position`, `normal` | point | Bind pose, in metres |
| `uv` | point | Place on the pattern. One unit is 64 mm of cloth. |
| `joints`, `weights` | point | Four joints, numbered as in `names`, and shares that add up to 65535 |
| `edge` | point | Tenths of a millimetre along the cloth from the neck, the end of the sleeve, the hem and the armhole seam. The last is negative on the body. |
| `lift` | point | Height above the cloth in metres |
| `index` | triangle | Three points |
| `parts` | file | JSON list of `name`, `start` and `count` in `index`, with a `dye` where the part has its own color |
| `names` | file | Joint names |
| `skin` | file | 600 points of the skin of the base, to recognise it by |

`blender/clothes/` keeps one file for each base. [`build_base.py`](../blender/build_base.py) puts them into the scene `clothes` of the GLB. To add them to finished bases, which needs numpy alone, run

```bash
python blender/add_clothes.py build/female_base.glb build/male_base.glb
```

Where the skin under a garment has moved by a millimetre or more, the garment is left out and the command says so. Build it again for the new base and copy the file into `blender/clothes/`. A base without the garment works: the figure wears the tailored one.

## Extensions

`--extension file.py` loads any of these hooks in order. Each may edit `ctx` in place.

| Hook | When |
| --- | --- |
| `shape(ctx)` | After the neutral surface. `ctx.rest` holds the vertices in MPFB order. |
| `targets(ctx)` | Before the skeleton. Add offsets to `ctx.identity` or `ctx.expression`, and list signed ones in `ctx.signed`. |
| `surfaces(ctx)` | After the meshes are bound. Edit `ctx.objects` or append to it. |
| `metadata(ctx, meta)` | Before export |

Verify the result with `verifyAsset(bytes, { extensions: true })` and claim new targets in a [runtime plugin](../CONTRACT.md#plugins).

## Adding a family

Add a `families` entry to `contract.json` with `stage: "adult"`, variants, identity targets and MPFB macros. Optional `proportions` set arm lengths, wrist girth and head size in metres at native height. Run `npm run contract`.
