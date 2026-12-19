# Building the bases

The tested setup is Blender 5.2.6 LTS on Linux with MPFB 2.0.18 enabled. For the default textured build, install the [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html). Set `MPFB_ASSETS_DIR` to the extracted folder containing `packs/makehuman_system_assets.json`, `skins/`, `eyes/`, `eyebrows/`, `eyelashes/`, `teeth/` and `tongue/`. Alternatively pass `npm run build:bases -- --assets-dir /path/to/assets`. Use `npm run build:bases -- --quality low` with MPFB alone.

```bash
npm run build:bases          # female and male into build/
npm run verify:bases         # checks in Blender
HUMAN_BASES=build npm test   # checks through the runtime
```

The npm scripts use the `blender` on your `PATH`. Set `BLENDER_USER_EXTENSIONS` and the related Blender variables if MPFB lives in a separate profile. Do not pass `--factory-startup`, because it disables the extension.

For a single figure, run the builder directly:

```bash
blender --background --python-exit-code 1 --python blender/build_base.py -- \
  --out build --family female
```

| Option | Meaning |
| --- | --- |
| `--quality` | `low` for geometry without images, `standard` for 2048 px skin maps (default), `studio` for 4096 px |
| `--assets-dir` | Root of the system pack. Overrides `MPFB_ASSETS_DIR` |
| `--family` | A family from `contract.json`, or `core` (default) for both adult bases |
| `--variant`, `--stature` | Choose a variant by name or by native height |
| `--extension` | A Python file with builder hooks. May be repeated. |

Both files contain both body LODs. A GLB occupies about 20 MiB at `low`, 31 MiB at `standard` and 43 MiB at `studio`. Git ignores these outputs. The [runtime quality settings](../CONTRACT.md#quality) choose what to display. Use different `--out` directories to keep several tiers.

## How it works

1. **Shapes.** MPFB creates the body from a few macro settings. [`proportions.py`](../blender/human/proportions.py) then gives the arms their [measured lengths](anthropometry.md). [`shapes.py`](../blender/human/shapes.py) mixes MakeHuman targets for identity and expression. The source indices stay stable through shaping. Export splits vertices on UV seams.
2. **Neutral surface.** The builder smooths the chest and pelvis across the rest shape and morphs. [`relief.py`](../blender/human/relief.py) rounds the back of each ankle without changing heel height. It then displaces the skin along vertex normals to shape the clavicles, upper arms, elbows, forearms, back, rib margins, knees and Achilles tendons. Muscle and softness controls adjust the relief.
3. **Eyes.** Each eye turns about its centre. The verifier measures lid triangles against the swept sphere at rest and at four weights on six individual lid-related keys. It requires positive clearance at both levels.
4. **Rig.** The builder corrects the joint centres, computes offsets for each identity, and records the earlobes as landmarks. Each shoulder, hip and knee shares skin weights with a helper joint. On the shoulder, the builder projects each vertex onto the line from shoulder to elbow. The shoulder cap follows the half rotation and the full rotation gains influence down the upper arm. Each vertex retains at most four influences.
5. **Levels of detail.** LOD1 is a decimated copy. The morph offsets ride along through the decimation.
6. **Appearance.** [The baker](../blender/human/skin.py) applies masked CC0 pigment to the face, upper neck and hands. The studio tier resamples 2K pigment and generates grain, tangent normals and roughness at 4K. [Facial surfaces](../blender/human/features.py) follow the same fitted head and expression targets. The lower teeth and gums follow the jaw as a rigid row. The throat flexes behind the tongue. The baker measures ear occlusion from the local rim and stores a small brightness sample from the CC0 `long01` hair image.

## Verification

| Feature | Implementation | Checks |
| --- | --- | --- |
| Forward and overhead reach | [Half-rotation shoulder joints](../CONTRACT.md#rig) | [Pose and area sweep](../tests/shoulder.test.mjs) |
| Muscle and joint surfaces | [Joint-relative contours](../blender/human/relief.py) | [Blender verification](building.md#verification) and [surface studies](media/builds.webp) |
| Adult identities | [Build, age and stature presets](../CONTRACT.md#families) | [Fit and scaling tests](../tests/presets.test.mjs) |
| Hair and clothing | [Six hairstyles](hair.md) and [six wardrobe pieces](wardrobe.md) | [Hair motion](../tests/hair.test.mjs) and [hem clearance](../tests/wardrobe.test.mjs) |
| Measured attachments | [Six accessories](accessories.md) for all 16 sockets | [Attachment and clearance tests](../tests/accessories.test.mjs) |

Run `npm ci` once in a checkout with Node 24 or newer. `npm test` alone uses a procedural figure. The test runner limits parallel files to three so independent suites can each load the maps without exhausting memory. Set `HUMAN_BASES` to test generated files as well. To repeat the extended sweeps, run

```bash
HUMAN_BASES=build HUMAN_SWEEP=1 npm test
```

Blender imports each GLB, checks skinning, loaded images, UVs and map resolution, and measures lid clearance. To verify the pigment mask independently against the source rig, run

```bash
blender -b --python-exit-code 1 --python blender/verify_skin.py -- "$MPFB_ASSETS_DIR"
```

The Blender verifier checks both ankle patches on the LOD0 rest mesh. It rejects a turn of 90° or more between the face normals on either side of a tendon edge.

The shoulder test checks both arms on both bases, with the standard identity and all five build presets. From a relaxed stance it raises the arms from 0° to 180° with no twist. Abduction starts at 13°, falls linearly from 65° to 90° of elevation, then stays at zero. The normal run checks every 15° and the extended run checks every degree. It tests triangles touching the helper patch, excluding shared vertices from intersection pairs. The fifth percentile of posed-to-rest triangle area ratios must exceed 0.35.

A separate continuity test steps through straight forward elevation at one-degree intervals on the standard identities with −90°, 0°, 50°, 60°, 75° and 90° of twist. It also checks 45° twist with −15° abduction. A jump of a degree or more in the helper fails the test. This measures rotation continuity only. Large twists can still produce local skin folds.

The extended wardrobe run adds all five builds across three outfits, both bases, both levels of detail, and standing, a right-angle seat, a deep seat and a deep seat with 10° forward lean. That gives 240 cases in addition to the basic and boundary checks. A further 48 cases test both arms raised to 90° and 170° in the short-sleeve outfit on the standard identities and all five builds. They include paused refinement when the selected quality and mesh level support it.

The collar sweep checks seven identities, three necklines and three head angles on each base and detail level. The intersection test looks for edges crossing faces in both directions. Coplanar contact and full enclosure can escape it.

See [the studio guide](studio.md) to render the generated bases.

## Extensions

An extension is a Python file with any of these functions. They run in this order and may edit `ctx` in place.

| Hook | When |
| --- | --- |
| `shape(ctx)` | After the neutral surface. `ctx.rest` holds the vertices in MPFB order. |
| `targets(ctx)` | Before the skeleton. Add offsets to `ctx.identity` or `ctx.expression`, and list signed ones in `ctx.signed`. |
| `surfaces(ctx)` | After the meshes are bound. Edit `ctx.objects` or append to it. |
| `metadata(ctx, meta)` | Before export |

Load the result with `verifyAsset(bytes, { extensions: true })` and claim new targets in a runtime plugin.

## Adding a family

Add an entry to `families` in `contract.json` with its stage, variants, identity targets and MPFB macros, then run `npm run contract`. An optional `proportions` entry sets measured arm lengths, in metres at the native height. The skeleton, expressions and runtime stay as they are. The builder accepts adult settings only.
