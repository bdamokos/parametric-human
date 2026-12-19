# Eyes, lids and brows

`pupilSize` is the pupil radius divided by the iris radius, measured in the plane of the iris before refraction. Both the assembly recipe and a pose accept a finite number from **0.15 to 0.85**, inclusive. The recipe defaults to **0.45**. A pose overrides the recipe for that frame only. The resolved ratio is available as `figure.state.pupilSize`.

```js
import { assembleHuman } from 'parametric-human';

const figure = assembleHuman(base, {
  quality: 'studio',
  irisHex: '#395644',
  pupilSize: 0.38,
  pose: { pupilSize: 0.52 },
});

figure.setPose({ gaze: [0.34, 1.56, 1.1], pupilSize: 0.67 });
figure.setPose({ eyes: { pitch: 16 } }); // returns to 0.38
```

The two eyes dilate together. Their gaze pivots still aim independently. Dilation moves the pupil boundary and compresses the surrounding pigment, keeping the outer iris fixed. Set the value on each animation frame to drive a light response. The runtime does not estimate illumination.

## Detail levels

| Setting | Visible eye surfaces |
| --- | --- |
| Low, LOD1, or `detail.textures: false` | Moving painted rings on the original spherical meshes, without additional eye draws |
| Standard, LOD0 with textures | Sclera, recessed iris and pupil, clear corneal dome, curved wet margins on textured bases |
| Studio, LOD0 with textures | Finer optical surfaces plus individually curved and tapered lash and brow fibres on textured bases |

The double dome combines the spherical sclera with a steeper aspheric cornea. The corneal apex reaches the original sphere. Both the clear cap and the recessed pigment fit inside its swept radius through every gaze rotation. The clear cap meets the polygon at the opening in the sclera. The cut affects only the assembled figure's triangle index. The decoded base and its identity targets remain reusable.

The iris map stores radial strands, a scalloped collarette, irregular dark pits, contraction folds and a dark limbal ring. Polar UVs follow the moving tissue. The two eyes sample the same pigment field at different angles. A small environment map on the cornea and wet margins supplies view-dependent studio highlights.

On textured bases at standard or studio quality, vertical gaze adjusts the upper lids on both body meshes. Switching to LOD1 keeps this motion. A downward look uses the remaining blink range on each side. An upward look uses the shared upper lid raise and fades out as either eye closes.

At LOD0 the lid curves follow weighted points on the skin through expressions and subdivision. The wet margins narrow during a blink. In studio, the lashes roll with the lids and brow roots follow the skin under the textured brows. Head turns move the whole assembly rigidly.

## Lid clearance

| Minimum sampled lid clearance | Female | Male |
| --- | ---: | ---: |
| LOD0 | 0.22 mm | 0.19 mm |
| LOD1 | 0.08 mm | 0.01 mm |

Blender measures the gap to the eye sphere at rest and at four weights on each of six lid-related targets. These measurements apply to the standard builds and sampled expressions.

## Capture and rendering

The optical geometry, vertex colours, UVs and image pixels are available before drawing. For an offline capture call `setPose`, update the root's world matrices and traverse the visible meshes. Include rigid meshes parented to bones. Use `getVertexPosition` followed by `matrixWorld` for both rigid and skinned surfaces.

| Material | Renderer treatment |
| --- | --- |
| `Human_eyes` | Imported sclera or complete painted globe at low detail |
| `Human_iris` | Multiply the linear colour map by the vertex colours. Keep specular reflection weak |
| `Human_cornea` | White, transmission 1, IOR 1.376, roughness 0.055. Let direct light reach the iris through the cap |
| `Human_waterline` | Tinted wet margin, IOR 1.336, clear coat with roughness 0.06 |
| `Human_lash_fibres`, `Human_brow_fibres` | Opaque tapered geometry with per-strand vertex colours |

Three.js uses the physical material's screen-space transmission approximation with a 2 mm thickness. Offline renderers can refract through the real gap between surfaces. Lighting, viewing angle and renderer determine the apparent pupil size and catchlights. Use a small low frontal light for a visible reflection under the upper lid. Call `figure.dispose()` to release the generated geometry, materials and maps.

The [optics tests](../tests/optics.test.mjs) check control bounds, frame reset, independent ownership and disposal. With `HUMAN_BASES` set to the folder containing generated bases they also trace rays through the optical surfaces, measure the swept radius and check gaze, blink, brow motion and the distant pupil rings.
