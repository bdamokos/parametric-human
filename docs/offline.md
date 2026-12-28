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
  figures/ada --place city --view waist --size 1200x1500 --out ada.png
```

Set `PLATE_DEVICE` to `OPTIX`, `ONEAPI`, `HIP` or `METAL` to render on a graphics card. The default is the CPU.

| Option | Meaning |
| --- | --- |
| `--level` | `preview`, `still` (default) or `film` |
| `--seconds 120` | Pick the level and the samples that fill 120 seconds on this machine |
| `--samples`, `--seed` | Set the samples of a level, or render one part of a long render |
| `--view` | `portrait`, `bust`, `waist`, `full` or `detail` |
| `--place` | A [real place](#stand-in-a-real-place) instead of the studio |
| `--turn` | What lies behind the figure, in degrees from the left edge of the panorama |
| `--grain` | Film grain, 1 by default. 0 leaves out what a lens and film do to a picture |
| `--az`, `--el` | Degrees of the camera to the figure’s left and up. By default 20 to the side that turns the figure to the light, and 2 |
| `--height`, `--target` | Height of the picture in metres and the point `x,y,z` it centres on (Y up), for close-ups. `--view detail` is sharp at that point, the other views at the eyes |
| `--frame` | Frame of an animation |
| `--out` | `.png`, or `.exr` for linear light, before film |

## Stand in a real place

`--place` puts the figure into a panorama of measured light. It lights the figure, fills the background and gives the ground its picture. The camera meters the light on the face, balances its colour and keeps the eyes in focus. The lens opens as far as it takes to hide the pixels of the panorama, so a sharper file shows more of the place: 4K does for a figure in full.

| Place | Light |
| --- | --- |
| `city` | Hazy sun between office buildings |
| `courtyard` | Open shade in front of a yellow wall |
| `park` | Under trees, with a sunlit path behind |
| `room` | Window light from the side |
| `dusk` | A square after sunset |
| `field` | Low morning sun and mist |

These six come with Blender. They are panoramas by Greg Zaal of [Poly Haven](https://polyhaven.com), CC0. For sharper backgrounds and harder sun, download one of 2K to 4K and pass the file:

```bash
blender -b --factory-startup --python-exit-code 1 --python scripts/studio/film.py -- \
  figures/ada --place urban_street_04_4k.hdr --view full --out ada-street.png
```

Without `--turn` the script looks for a direction with the main light from the side, a background about as bright as the face and clear ground.

Eyes at rest have the wide pupils of a dim room. Give the figure those of a bright day before you write it:

```js
import { pupilDiameter, pupilSizeFor } from 'parametric-human/solvers';

const pupilSize = pupilSizeFor(pupilDiameter(3000)); // cd/m²
human.setPose({ surfaceY: 0, joints: { head: { yaw: 9 } }, pupilSize });
```

## Folds in clothes

At `still` and `film` the clothes hang as cloth. Each sheet keeps the lengths it was cut with, so a bent elbow or knee pushes it into folds. They hang freely below waistband and collar. A garment with canvas or padding inside, such as a blazer or a puffer jacket, keeps its shape on the trunk and folds along the arms. Garments say so with `userData.structured` on their meshes. The strip of a top that shows between the fronts of a coat worn open, marked `userData.beneath`, stays as it was laid. Lapels, pockets, collars and plackets stay flat, and cloth stays put below straps, belts and bags.

This takes about five minutes per figure at `still` and a quarter of an hour at `film`, where the triangles of the cloth are finer. The result is kept as `hung-….npz` in the figure folder, and the next picture of the same figure starts without it.

Wear shows below the size of a fold. Shirts, trousers and coats get small dents and creases, knits softer ones, and pressed wool hardly any. Denim pales along its seams and wherever it stands out, and shows threads that were never dyed.

Where a pixel is finer than the weave, canvas and twill are drawn thread by thread. Each thread has its own thickness and depth of colour, and loose fibres stand off the cloth. Prints and checks keep their picture.

The clothes come to rest on the body, the shoes and everything else that is attached to `human.root` without following a joint, such as the seat:

```js
import { BoxGeometry, Mesh, MeshStandardMaterial } from 'three';

const bench = new Mesh(new BoxGeometry(1.2, .05, .4), new MeshStandardMaterial());
bench.position.set(0, .425, .05);
human.setPose({ seat: true, surfaceY: .45, joints: { hip_l: { raise: 85 }, hip_r: { raise: 85 }, knee_l: { flex: 85 }, knee_r: { flex: 85 } } });
human.root.attach(bench);
writeFigure('figures/ada-sitting', describeFigure(human));
```

The picture uses the `Khronos PBR Neutral` view, which keeps the colours of lit skin and cloth. `NeutralToneMapping` in three.js gives live pictures the same one.

## What a level buys

| | `preview` | `still` | `film` |
| --- | --- | --- | --- |
| Hair | textured cards | up to 70,000 strands, stubble hair by hair | up to 140,000 strands, down to 0.07 mm wide |
| Skin | light scatters below the surface, relief from the normal map | rounded surface with pores, fine folds and uneven colour | the pores and folds move the surface |
| Cloth | normal map and fuzz | hangs in folds of its own, creased and worn | the same, and yarns move the surface in close-ups |
| Eyes | refracting cornea, wet lid margin | the same, with separate lashes and brow hairs | the cornea also focuses light onto the iris |
| Outlines | edges within 0.3 pixel of the curve | 0.15 pixel | 0.08 pixel |
| Light | 5 bounces, denoised | 10 bounces, 30% of the picture kept as sampled | 24 bounces, 20% of the picture kept as sampled |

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
- With `space: 'world'` the points are final. With `space: 'bind'` they lie on the unposed mesh and follow it, by `skinIndex` and `skinWeight` per point or per strand, or else with the triangle under the root.
- Colour strands with `melanin` from 0 to 1, or with `color`: one colour, one per strand or one per point.
- `aspect` makes strands oval: the narrow side over the wide one, above 0 and up to 1, for all strands or a typed array with one for each. `radius` stays that of a round hair with the same area, so the half axes are `radius / √aspect` and `radius * √aspect`. `across` gives the direction of the wide side, three numbers per strand or per point, in the space of the points. Without it, every hair lies its own way round.
- Each of the `meshes` can have a `userData.film` of its own. The function runs once per export, even if several live meshes share it.
- A `skinZone` attribute on the body, four numbers per vertex, varies the skin: the first scales the depth of the pores, the third makes the surface oilier, from −1 for dry.
- `material.userData.role` set to `skin`, `sclera`, `iris`, `cornea`, `tears`, `teeth` or `mucosa` gives any material the light scattering of that tissue.
- An unknown name in `surface` throws an error.

Strands of the library are round. At portrait distance the shape does not show: a beard with an `aspect` of 0.58 only looks a little lighter and greyer. `film.py` draws strands with an `aspect` with the Huang hair model of Cycles, which is a little cooler in tone than the Chiang model of the others, so give it to all the hair of a person or to none. Measured shapes:

| Hair | `aspect` | Source |
| --- | --- | --- |
| Scalp | 0.57 to 0.83 between ten men, 0.7 on average | [Beard and scalp hair, 1983](https://library.scconline.org/v034n07/31) |
| Beard | 0.48 to 0.74 between the same men, 0.58 on average | the same |
| Leg and underarm | 0.39 to 0.45 | [Ellipticity of body hair, 2002](https://library.scconline.org/v054n02/103) |

The shape differs widely from person to person and [does not predict how a hair curls](https://doi.org/10.1038/s41598-021-90409-x), so draw it from a seed for each figure.

`describeFigure(human, { film: false })` leaves all of this out. `include: mesh => …` selects meshes.

## The folder

`figure.json` lists frames, meshes, materials and textures. `figure.bin` holds little-endian numbers. An entry such as `{ "type": "f4", "offset": 4096, "count": 300 }` points to 300 floats from byte 4096.

- `meshes` hold what never changes: `index`, `uv`, `rest` positions, extra `attributes` and a `material`. Clothes name their `garment` and say with `limb`, from 0 to 1, how far each vertex follows an arm or a leg. `covered` holds the faces of the body that clothes hide, and `stands` marks what no joint moves.
- `frames[n].meshes` hold world-space `position` and `normal`, `color` and `strands`, and name their mesh. Units are metres, Y is up and the figure faces +Z.
- `materials[n].surface` uses [OpenPBR](https://academysoftwarefoundation.github.io/OpenPBR/) names. An input is a number, a colour or `{ value, texture, uv, channels }`, where `value` multiplies the texture.
- `textures` are PNG files that show v pointing up, or raw floats, with `color_space` and `wrap` per axis.
