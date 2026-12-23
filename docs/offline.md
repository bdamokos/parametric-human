# Offline rendering

Export a posed figure once and render it in Blender Cycles for four seconds, five minutes or an hour. The figure stays the same. The time goes into individual hairs, pores, woven yarns and light.

You need Node 24, Blender 5.2 and a pair of [bases](building.md).

## Export a figure

```js
import { assembleHuman } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { loadHuman, writeFigure } from 'parametric-human/node';

const human = assembleHuman(await loadHuman('build/female_base.glb'), {
  level: 'film',
  skinHex: '#8e6650',
  hair: { id: 'long_waves', color: '#2a1a14' },
  wardrobe: ['blazer', 'oxford_shirt', 'wide_leg_trousers', 'penny_loafer'],
});
human.setPose({ surfaceY: 0, joints: { head: { yaw: 9 } } });
writeFigure('figures/ada', describeFigure(human));
```

The `film` [level](levels.md) adds separate lashes and brow hairs. The skin goes out as it was modelled, and the renderer rounds it.

## Render it

```bash
blender -b --factory-startup --python-exit-code 1 --python scripts/studio/film.py -- \
  figures/ada --level still --view portrait --size 1200x1500 --out ada.png
```

Set `PLATE_DEVICE` to `OPTIX`, `ONEAPI`, `HIP` or `METAL` to render on a graphics card. The default is the CPU.

| Option | Meaning |
| --- | --- |
| `--level` | `preview`, `still` (default) or `film` |
| `--seconds 120` | Pick the level and the samples that fill 120 seconds on this machine |
| `--samples`, `--seed` | Set the samples of a level, or render one part of a long render |
| `--view` | `portrait`, `bust` or `full` |
| `--az`, `--el` | Degrees to the figure’s left and up |
| `--height`, `--target` | Height of the picture in metres and the point `x,y,z` it centres on (Y up), for close-ups |
| `--frame` | Frame of an animation |
| `--out` | `.png`, or `.exr` for linear light |

The picture uses the `Khronos PBR Neutral` view, which keeps the colours of lit skin and cloth. `NeutralToneMapping` in three.js gives live pictures the same one.

## What a level buys

| | `preview` | `still` | `film` |
| --- | --- | --- | --- |
| Hair | textured cards | up to 70,000 strands | up to 140,000 strands, down to 0.07 mm wide |
| Skin | light scatters below the surface, relief from the normal map | rounded surface with pores, fine folds and uneven colour | the pores and folds move the surface |
| Cloth | normal map and fuzz | rounded folds | yarns move the surface in close-ups |
| Eyes | refracting cornea, wet lid margin | the same, with separate lashes and brow hairs | the cornea also focuses light onto the iris |
| Outlines | edges within 0.3 pixel of the curve | 0.15 pixel | 0.08 pixel |
| Light | 5 bounces, denoised | 10 bounces, 30% of the picture kept as sampled | 24 bounces, no denoiser |

Detail follows the camera. Skin and clothes are divided for the size of a pixel, and hair outside the picture is not grown.

| Level | Samples | Portrait | Full length | Memory |
| --- | --- | --- | --- | --- |
| `preview` | 16 | 12 seconds | 8 seconds | 1.3 GB |
| `still` | 400 | 7 minutes | 1.5 minutes | 2.3 GB |
| `film` | 2,400 | 70 minutes | 6.5 minutes | 2.6 GB |

These are 1200 × 1500 pictures of a woman with long hair in a blazer, a shirt, trousers and loafers on an NVIDIA T4, including the time to build the figure. Memory is what Blender takes besides 2 GB on the graphics card. Long hair close to the camera takes most of the time: a portrait of a man with cropped hair and a beard is ready in one minute at `still`.

## Give it a time instead

`--seconds` counts from the moment the script starts, including the time to build the figure. The script renders the scene for a moment, sees how fast samples go by and works out how many fit. It prints the number and how close it came. A short budget leans more on the denoiser.

## Split a long render

Render parts with different seeds, on one machine or several, and average them:

```bash
for seed in 0 1 2 3; do
  blender -b --factory-startup --python scripts/studio/film.py -- \
    figures/ada --level film --samples 600 --seed $seed --out part-$seed.exr
done
blender -b --factory-startup --python scripts/studio/film.py -- part-*.exr --out ada-film.png
```

## Use your own scene

`load_figure` builds the figure and returns its objects. The scene, camera, lights and render settings stay yours.

```python
import sys
sys.path.append('scripts/studio')
import film

objects = film.load_figure('figures/ada', frame=0, level='still', camera=bpy.context.scene.camera)
```

The figure stands on the ground at the origin and faces −Y, with Z up. `place` takes a matrix that moves it elsewhere, so you can load several people into one scene. Pass the camera that will render them so that detail follows the picture. Without one, `pixel=.0003` gives the size of a pixel at the figure in metres.

## Animation

Pass a generator to `writeFigure`. Topology, textures and everything that stands still are stored once.

```js
writeFigure('figures/wave', function* () {
  for (let i = 0; i < 48; i++) {
    human.setPose({ surfaceY: 0, joints: { shoulder_r: { abduct: 12 + 2 * i } } });
    yield describeFigure(human);
  }
}());
```

`--frame 20` and `load_figure(folder, frame=20)` open any frame without reading the others.

## Show what your shader paints

A file can hold colours and pictures, but not your shader. When a plugin paints in `onBeforeCompile`, tell what other programs should show instead. `film: false` and the [exchange formats](exports.md) use it.

```js
import { MeshStandardMaterial } from 'three';

function showPainted(mesh, picture) {
  mesh.userData.plain = () => ({ material: new MeshStandardMaterial({ map: picture }) });
}
```

Return only what differs from the mesh: `material`, a standard one with the picture in `map`, `uv` with two texture coordinates per vertex, or `index` with the triangles to keep. Return `null` to leave the mesh out. The eyes use this for the iris.

## Add detail that WebGL can’t draw

Attach it to the mesh it belongs to, in a plugin or in your own code. The exporter knows nothing about the mesh and copies what you give it.

```js
function refine(mesh, { relief, points, counts, finer }) {
  mesh.userData.film = {
    // OpenPBR inputs that replace or add to the material.
    surface: { subsurface_weight: .4, subsurface_radius: .003, coat_weight: 1 },
    // Relief in metres along the normal, or a list of them to add up.
    displacement: { map: relief, scale: .0004, mid: .5 },
    // Curves in metres, drawn instead of the mesh, or on it where it is skin.
    strands: human => ({ space: 'world', points, counts, radius: [.00004, .00001], melanin: .8, roughness: .28 }),
    // Meshes that the live figure doesn't have, placed in the world.
    meshes: human => finer,
    // Leave the live mesh out.
    hidden: true,
  };
}
```

- `points` is a `Float32Array` of positions and `counts` holds the points per strand.
- With `space: 'world'` the points are final. With `space: 'bind'` they lie on the unposed mesh and follow it, by `skinIndex` and `skinWeight` per point or else with the triangle under the root.
- Colour strands with `melanin` from 0 to 1, or with `color`: one colour, one per strand or one per point.
- Each of the `meshes` can have a `userData.film` of its own. The function runs once per export, even if several live meshes share it.
- A `skinZone` attribute on the body, four numbers per vertex, varies the skin: the first scales the depth of the pores, the third makes the surface oilier, from −1 for dry.
- `material.userData.role` set to `skin`, `sclera`, `iris`, `cornea`, `tears`, `teeth` or `mucosa` gives any material the light scattering of that tissue.
- An unknown name in `surface` throws an error.

`describeFigure(human, { film: false })` leaves all of this out. `include: mesh => …` selects meshes.

## The folder

`figure.json` lists frames, meshes, materials and textures. `figure.bin` holds little-endian numbers. An entry such as `{ "type": "f4", "offset": 4096, "count": 300 }` points to 300 floats from byte 4096.

- `meshes` hold what never changes: `index`, `uv`, `rest` positions, extra `attributes` and a `material`.
- `frames[n].meshes` hold world-space `position` and `normal`, `color` and `strands`, and name their mesh. Units are metres, Y is up and the figure faces +Z.
- `materials[n].surface` uses [OpenPBR](https://academysoftwarefoundation.github.io/OpenPBR/) names. An input is a number, a colour or `{ value, texture, uv, channels }`, where `value` multiplies the texture.
- `textures` are PNG files that show v pointing up, or raw floats, with `color_space` and `wrap` per axis.
