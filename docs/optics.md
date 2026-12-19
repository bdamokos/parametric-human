# Eyes, lids and brows

`pupilSize` sets the pupil radius as a fraction of the iris radius before refraction. Both the recipe and pose accept 0.15–0.85 inclusive. A pose overrides the recipe (default 0.45) for one frame. Read `figure.state.pupilSize` for the current ratio.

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

Both eyes share `pupilSize` but aim independently. Dilation compresses the pigment inside a fixed iris boundary. For a light response, supply the ratio each frame.

## Detail levels

| Setting | Visible eye surfaces |
| --- | --- |
| Low, LOD1, or `detail.textures: false` | Moving painted rings on the original spherical meshes, without additional eye draws |
| Standard, LOD0 with textures | Sclera, recessed iris and pupil, clear corneal dome, curved wet margins on textured bases |
| Studio, LOD0 with textures | Finer optical surfaces plus individually curved and tapered lash and brow fibres on textured bases |

The aspheric cornea and recessed iris stay within the eye sphere through every gaze rotation. The corneal apex touches the sphere. The opening in the sclera changes only the assembled figure’s index, leaving the decoded base reusable.

Polar UVs follow the moving iris. Both eyes sample the same pigment map at different angles. A small environment map supplies corneal and lid highlights.

At `standard` or `studio` quality on textured bases, the upper lids follow vertical gaze at both LODs. Looking down uses each eye’s remaining blink range. Looking up raises both lids, fading as either eye closes.

At LOD0 the lid curves follow the skin through expressions and subdivision. Wet margins narrow during blinks. Studio lashes roll with the lids and brow roots follow the skin.

## Lid clearance

| Minimum sampled lid clearance | Female | Male |
| --- | ---: | ---: |
| LOD0 | 0.22 mm | 0.19 mm |
| LOD1 | 0.08 mm | 0.01 mm |

Blender measures the gap to the eye sphere on standard builds at rest and at four weights on each of six lid targets.

## Capture and rendering

For offline capture, call `setPose`, update world matrices and traverse visible meshes, including rigid meshes parented to bones. Use `getVertexPosition` followed by `matrixWorld` for both rigid and skinned surfaces. Geometry, vertex colours, UVs and image pixels are available before drawing.

| Material | Renderer treatment |
| --- | --- |
| `Human_eyes` | Imported sclera or complete painted globe at low detail |
| `Human_iris` | Multiply the linear colour map by the vertex colours. Keep specular reflection weak |
| `Human_cornea` | White, transmission 1, IOR 1.376, roughness 0.055. Let direct light reach the iris through the cap |
| `Human_waterline` | Tinted wet margin, IOR 1.336, clear coat with roughness 0.06 |
| `Human_lash_fibres`, `Human_brow_fibres` | Opaque tapered geometry with per-strand vertex colours |

Three.js approximates transmission in screen space with a 2 mm thickness. Offline renderers can refract through the gap between surfaces. A small, low frontal light puts a catchlight under the upper lid. `figure.dispose()` releases the generated geometry, materials and maps.

The [optics tests](../tests/optics.test.mjs) check control bounds, frame reset and resource ownership. Set `HUMAN_BASES=build` to include ray tracing, swept radius, gaze, blink, brow motion and LOD1 pupil rings.
