# Rebuilding the gallery

The eleven WebP sheets contain 86 Cycles frames. Use the [builder setup](building.md), Node 24 or newer, Three.js, Blender, ImageMagick 7 with WebP support, and the DejaVu Sans and DejaVu Sans Mono fonts. Set `MPFB_ASSETS_DIR` before starting. Run from the repository root.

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

Keep the temporary directory for camera changes and partial rebuilds. It contains the bases, posed meshes, PNG textures, intermediate frames and row layouts. Frame files can include vertices outside the camera and under clothing. Keep them local.

Each script accepts an optional regular expression after the directory. The first two select frame names such as `^iris-` or `^(grasp|reach|seat|step)$`. The third selects sheet names such as `^motion$` and needs all the constituent PNGs.

## From recipe to pixels

1. [Capture](../scripts/studio/capture.mjs) fits the recipe, chooses the displayed detail level, applies the pose and runs any final solver. For subdivided bodies it calls `refinePaused`. Each frame stores triangle indices, posed positions, colours, UVs and material parameters. The vertical axis becomes Blender Z. Identical textures share a file in `maps/`.
2. [Rendering](../scripts/studio/render.py) uses a curved floor and sweep, a warm key, cool fill, rim and background lights. Closer views use a 100 mm lens and an eyelight. The full-length views use 85 mm. The stature comparison and wireframe panels use orthographic projection. Blender reads the surfaces directly. A wireframe shader traces triangle edges. The isolated pivot uses an eye from the same figure.
3. [Typesetting](../scripts/studio/plates.mjs) crops the expression grid above the base of the neck, adds labels, assembles rows, scales them to a common width when needed and strips image metadata.

The renderer defaults to CPU and 72 samples. Select a Cycles backend with `PLATE_DEVICE` (for example `ONEAPI` or `OPTIX`), set the sample limit with `PLATE_SAMPLES` or use `PLATE_SCALE=0.5` for framing tests. Render full size for the final labels. The included images used Blender 5.2.6, AgX, adaptive sampling and OpenImageDenoise.

## Reading the comparisons

- The finger solver receives a cylindrical grip of radius 26 mm. The target is invisible so the thumb and phalanges stay visible.
- The seated and walking scenes move the whole figure vertically to put the lowest outsole on the floor. The seat height moves with the figure.
- Expression panel 30 aims at `[0.42, 1.77, 0.92]` metres. Capture compares each pivot's transformed +Y direction with the ray from that pivot to the target. An error of 0.005° or more fails the capture. The label rounds to two decimals. The last five panels sample [expression scores](facial-expression.md).
- All three eye close-ups share a lens, pose, iris and lighting. `pupilSize` changes the physical aperture relative to the iris before refraction.
- Build images share camera, clothing and pose. The three joint studies use raking light. At UV seams the renderer shares shading normals across coincident skin vertices so the seam casts no false crease. It preserves the triangle indices and texture coordinates.
- The stature comparison holds projection scale fixed while changing age, stature and hair tint together. The age key alone changes facial shape.
- Each quality portrait uses its own base build and the matching runtime preset. The remaining dressed scenes use studio quality. The joint studies use neutral shading and the original body triangles.
