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
- **Optics.** Only `pupilSize` changes across the three close-ups. The ratio applies before refraction.
- **Build.** Camera, clothing and pose stay fixed. Joint studies use the original triangles, neutral shading and raking light. Coincident skin vertices share normals across UV seams.
- **Stature.** Projection scale stays fixed while stature, age and hair tint vary together. The age key changes facial shape.
- **Quality.** Each portrait pairs its base build with the matching runtime preset. Other dressed scenes use studio quality.
