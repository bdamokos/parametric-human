# Changelog

## Unreleased

**Rebuild the bases for this version.** The rig, the mouth and the eyes have changed, and the assembler stops with a clear message on bases from 0.1.0.

- Hands have adult proportions, a thumb that opposes from its base, a palm that folds and natural resting curls. Grips and typing press on the surface without sinking in
- Lips, cheeks, teeth, gums and a jointed tongue form speech sounds, blend with emotion and close on the teeth of each face
- Eyes have adult size, a refracting cornea, a fibrous iris, a tear film and single lashes, and take less GPU time in portraits
- Blinks close, and lids slide on the eye without clipping through any mix of blink, squint, smile and gaze, at every quality
- Brows sit level at rest, stay at LOD1 and move the forehead. The Duchenne smile lifts the cheeks and narrows the eyes
- Offline renderers get glass, iris and tear layers through `mesh.userData.film`
- Soft shadow edges in the studio lights
- Speech, gaze, gestures and ambient motion can share a figure through a channel mixer with smooth, seekable hand-over
- Raised brows and smiles read as intended, and a smile can last through speech
- Standing figures sway like people on a force plate, rest on one hip, breathe visibly and hang their arms loosely
- Walks can vary from step to step and end in a living stance, and hands holding a phone tremble slightly
- Bags at the hip follow a loose arm smoothly
- The same seed gives different idle motion and different varied walks than in 0.1.0
- Posing dressed figures is up to five times faster
- Skin no longer shadows itself in rings under shadow-casting lights

Breaking:

- The rig has 86 joints: metacarpals and half-rotation helpers in the hands, a jaw and four tongue joints
- `gaze` and `eyes` aim the line of sight instead of the pupil’s axis, which stands 4.5° further towards the temple. Figures no longer seem slightly cross-eyed when they look into the camera
- `pupilSize` is the pupil’s share of the iris as seen through the cornea. For the earlier look multiply by 1.12

## 0.1.0

Initial release with two adult bases for Three.js, a Blender and MPFB builder, a shared 61-joint rig, two mesh levels and three quality presets.

- Fitted clothing, hair, accessories, facial expressions and gaze
- Reach, walking, opposed grips and force or torque estimates for rigid objects
- Breathing, soft tissue, attention and cloth simulation
- Runtime plugins and Blender build hooks
