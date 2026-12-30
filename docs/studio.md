# Rebuilding the gallery

Follow the [builder setup](building.md) and set `MPFB_ASSETS_DIR`. Install ImageMagick 7 with WebP support, DejaVu Sans and DejaVu Sans Mono. Run all commands from the repository root.

The gallery uses two render routes:

1. **People and close-ups of things** (`studio`, `wardrobe`, `motion`, `sockets`, `stature`, `signing`): [`people.mjs`](../scripts/studio/people.mjs) and [`capture.mjs`](../scripts/studio/capture.mjs) `… film` write each figure as a folder for [`film.py`](../scripts/studio/film.py) ([offline rendering](offline.md)), which draws individual hairs, hanging cloth, woven yarn and glass. Each folder holds a `views.txt` with one picture per line: its name and camera arguments.
2. **Studies** (`expressions`, `eyes`, `builds`, `plugins`, `optics`, `topology`): `capture.mjs` freezes the triangles as JSON and [`render.py`](../scripts/studio/render.py) renders them.

[`plates.mjs`](../scripts/studio/plates.mjs) lays both kinds out as WebP sheets in `docs/media/`, labels the tiles and picks the finest quality under 400 kB.

```bash
npm ci
frames=$(mktemp -d)
blender -b --disable-autoexec --python-exit-code 1 --python blender/build_base.py -- \
  --out "$frames/bases" --quality studio
blender -b --disable-autoexec --python-exit-code 1 --python blender/verify_base.py -- "$frames/bases"
export HUMAN_BASES="$frames/bases"

# People and things, with film.py
node scripts/studio/people.mjs "$frames/film"
node scripts/studio/capture.mjs "$frames/film" \
  '^(grasp|reach|seat|step|frames|pendant|time|cuff|band|stature-.*|sign-.*)$' film
for figure in "$frames"/film/*/; do
  while read -r name view; do
    blender -b --factory-startup --python-exit-code 1 --python scripts/studio/film.py -- \
      "$figure" --level still --samples 128 $view --out "$frames/$name.png" < /dev/null
  done < "$figure/views.txt"
done

# Studies, with render.py
studies='^(face-|acting-|iris-|eyes-|build-|elbow$|knee$|heel$|clean$|trim$|ink$|flow-|knuckles$|patella$|deltoid$|pivot$)'
node scripts/studio/capture.mjs "$frames" "$studies"
PLATE_SAMPLES=88 blender -b --factory-startup --python-exit-code 1 \
  --python scripts/studio/render.py -- "$frames" "$studies"
node scripts/studio/plates.mjs "$frames"
```

Four other sheets (`crowd`, `levels`, `children` and `aids`) are drawn outside the commands above. `crowd` renders 300 people from `samplePeople` in WebGL after baking them with `bakePerson` ([crowds](crowd.md)), and `levels` compares one person across every level using WebGL for `crowd`, `live` and `preview` and `film.py` for `still` and `film`. `children` and `aids` are multi-figure scenes drawn with Cycles.

`plates.mjs` writes the selected sheets into `docs/media/`, replacing files with the same names. Reuse `$frames` for partial renders; it holds the bases, exported figure folders, posed meshes, textures, PNGs and layouts. Keep intermediate meshes local because they include geometry outside the crop and under clothing.

Pass a regular expression after the directory to select frames in `capture.mjs` and `render.py` (for example `^iris-` or `^(grasp|reach|seat|step)$`). `plates.mjs` selects sheets by name (for example `^motion$`) and requires every PNG for the selected sheets.

## From recipe to pixels

1. **Export and capture.** For people and close-ups, [`people.mjs`](../scripts/studio/people.mjs) and [`capture.mjs`](../scripts/studio/capture.mjs) `… film` assemble, pose and export each figure folder with its `views.txt`. For studies, `capture.mjs` freezes triangles, posed positions, colours, UVs and materials with Blender Z up, sharing identical textures in `maps/`.
2. **Rendering.** [`film.py`](../scripts/studio/film.py) renders figures at `still` with hanging cloth, single hairs, woven yarn and glass. The first picture of a figure takes about ten minutes while its clothes settle into folds; the folder keeps those folds, so each further picture of the same figure takes one to two minutes on a graphics card. [`render.py`](../scripts/studio/render.py) renders study frames on a curved backdrop with warm key, cool fill, rim and background lights, using a 100 mm lens for close-ups, 85 mm for full-length views and orthographic projection for wireframes.
3. **Layout.** [`plates.mjs`](../scripts/studio/plates.mjs) crops portraits, labels frames, scales rows to a common width, strips metadata and picks the highest WebP quality that fits under 400 kB.

Cycles defaults to CPU. Set `PLATE_DEVICE` to a backend such as `ONEAPI` or `OPTIX` for both renderers. `PLATE_SAMPLES` (default 72) and `PLATE_SCALE` (for example `0.5` for framing checks) apply to `render.py`; `--samples` and `--size` apply to `film.py`. Both renderers use Blender 5.2.6 and OpenImageDenoise.

## Reading the comparisons

- **Motion.** The hand closes on a visible rod of 26 mm radius. The seat is 45 cm high, and the figure sits on it in a posture of its own. Seated and walking figures place the lowest outsole on the floor.
- **Expression.** In the gaze panel, each eye’s line of sight points within 0.005° of `[0.42, 1.77, 0.92]` metres (label rounded to two decimals). The last five panels sample [expression scores](facial-expression.md).
- **Optics.** Only `pupilSize` changes across the three close-ups. The ratio is as seen through the cornea.
- **Build.** Camera, clothing and pose stay fixed. Joint studies use the original triangles, neutral shading and raking light. Coincident skin vertices share normals across UV seams.
- **Stature.** Drawn by `film.py` with one fixed camera while stature, age and hair tint vary together. Age changes the face, skin, hair and stance.
- **Signing.** Spells H, A, N, D in the German manual alphabet, each letter at the middle of its beat.
- **Level.** People and close-ups are drawn at `still`.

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
