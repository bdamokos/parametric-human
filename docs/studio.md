# Rebuilding the gallery

To rebuild the 11 WebP sheets from 86 Cycles frames, follow the [builder setup](building.md) and set `MPFB_ASSETS_DIR`. Install ImageMagick 7 with WebP support, DejaVu Sans and DejaVu Sans Mono. Run the commands from the repository root.

```bash
npm ci
frames=$(mktemp -d)
for tier in low standard studio; do
  blender -b --disable-autoexec --python-exit-code 1 --python blender/build_base.py -- \
    --out "$frames/bases-$tier" --quality "$tier"
  blender -b --disable-autoexec --python-exit-code 1 --python blender/verify_base.py -- \
    "$frames/bases-$tier"
done
HUMAN_BASES="$frames/bases-studio" node scripts/studio/capture.mjs "$frames" \
  '^(?!(tier-low|tier-standard)$)'
for tier in low standard; do
  HUMAN_BASES="$frames/bases-$tier" node scripts/studio/capture.mjs "$frames" "^tier-$tier$"
done
PLATE_SAMPLES=72 blender -b --factory-startup --python-exit-code 1 \
  --python scripts/studio/render.py -- "$frames" '^(?!(face-|acting-|iris-))'
PLATE_SAMPLES=88 blender -b --factory-startup --python-exit-code 1 \
  --python scripts/studio/render.py -- "$frames" '^(face-|acting-|iris-)'
node scripts/studio/plates.mjs "$frames"
```

`plates.mjs` writes the selected WebP sheets to `docs/media/`, replacing files with the same names. Reuse `$frames` for partial renders. It contains the bases, posed meshes, textures, PNGs and layouts. Keep intermediate meshes local because they include geometry outside the crop and under clothing.

Pass a regular expression after the directory to select frames in `capture.mjs` and `render.py` (e.g. `^iris-` or `^(grasp|reach|seat|step)$`). `plates.mjs` selects sheets (e.g. `^motion$`) and requires every PNG for the selected sheets.

## From recipe to pixels

1. [Capture](../scripts/studio/capture.mjs) applies the recipe, LOD, pose and solvers, then calls `refinePaused` on subdivided bodies. It stores triangles, posed positions, colours, UVs and materials with Blender Z up. Identical textures share a file in `maps/`.
2. [Rendering](../scripts/studio/render.py) uses a curved backdrop, warm key, cool fill, rim and background lights. Close-ups use a 100 mm lens and an eyelight, full-length views 85 mm. Stature and wireframe panels use orthographic projection.
3. [Layout](../scripts/studio/plates.mjs) crops portraits, labels frames, scales rows to a common width and strips metadata.

Cycles defaults to CPU and 72 samples. Set `PLATE_DEVICE` to a backend such as `ONEAPI` or `OPTIX` and `PLATE_SAMPLES` to the sample limit. Use `PLATE_SCALE=0.5` to test framing and full size for final labels. The gallery uses Blender 5.2.6, AgX, adaptive sampling and OpenImageDenoise.

## Reading the comparisons

- **Motion.** The grip target is a hidden cylinder of radius 26 mm. Seated and walking poses align the lowest outsole with the floor. The seat moves with the figure.
- **Expression.** In panel 30, each eye’s local +Y axis must point within 0.005° of `[0.42, 1.77, 0.92]` metres. The label rounds to two decimals. The last five panels sample [expression scores](facial-expression.md).
- **Optics.** Only `pupilSize` changes across the three close-ups. The ratio is the one seen through the cornea.
- **Build.** Camera, clothing and pose stay fixed. Joint studies use the original triangles, neutral shading and raking light. Coincident skin vertices share normals across UV seams.
- **Stature.** Projection scale stays fixed while stature, age and hair tint vary together. The age key changes facial shape.
- **Quality.** Each portrait pairs its base build with the matching runtime preset. Other dressed scenes use studio quality.

## Style sheets

Four scripts render every hairstyle, facial hair style and accessory of the library as labelled contact sheets. They need the same tools as the gallery and a pair of studio bases.

| Script | Role |
| --- | --- |
| [`style-capture.mjs`](../scripts/studio/style-capture.mjs) | Freezes three views of each hairstyle, two of each facial hair style, one or more close-ups of each accessory and the portraits as JSON frames |
| [`style-render.py`](../scripts/studio/style-render.py) | Renders the frames with the gallery’s studio and lights. It adds finishes for lenses, gems, pearls, enamel, leather, metal and lit screens, and draws the hair as the [individual strands](hair.md#strands-for-film) that the capture stored. Beards are combed from their cards into fibres. |
| [`style-plates.mjs`](../scripts/studio/style-plates.mjs) | Lays the pictures out as one sheet per group, in WebP and PNG, and writes `catalog.json` with the sheet, number, ID, label and sockets of every tile |
| [`style-heroes.mjs`](../scripts/studio/style-heroes.mjs) | Defines the portraits that combine a hairstyle with several accessories. The capture and layout scripts import it. |

```bash
frames=$(mktemp -d)
HUMAN_BASES=build node scripts/studio/style-capture.mjs "$frames"
blender -b --factory-startup --python-exit-code 1 \
  --python scripts/studio/style-render.py -- "$frames"
node scripts/studio/style-plates.mjs "$frames" "$frames/sheets"
```

`HUMAN_BASES` names the folder with both bases and defaults to `build`. Write the sheets outside `docs/media/`, which holds only the images that the README embeds.

Each script takes a regular expression as its last argument. `style-capture.mjs` and `style-render.py` match frame names: `hair-<id>-<front|side|back>`, `beard-<id>-<front|side>`, `acc-<id>` with `-2`, `-3` and so on for further close-ups, and `hero-<id>`. `style-plates.mjs` matches sheet names.

```bash
HUMAN_BASES=build node scripts/studio/style-capture.mjs "$frames" '^hair-.*-front$'
node scripts/studio/style-plates.mjs "$frames" "$frames/sheets" '^(watches|eyewear)$'
```

The sheets are `portraits`, `hair-short`, `hair-medium`, `hair-long`, `hair-curly`, `hair-updos`, `facial-hair`, `eyewear`, `headwear`, `earrings`, `necklaces`, `watches`, `bracelets-rings`, `audio`, `scarves-belts-pins` and `bags`. An entry whose frames are not all rendered is reported and left out. `catalog.json` covers the sheets of the last run.

`PLATE_DEVICE`, `PLATE_SAMPLES` and `PLATE_SCALE` work [as for the gallery](#from-recipe-to-pixels). `PLATE_FIBRES` caps the fibres of one beard (default 140000), and 0 keeps the cards of the hair and the beard.
