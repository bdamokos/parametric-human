# Smaller bases for an app

A base body [from the builder](building.md) has everything in it: 48 morph targets, images of 2048 pixels, a shirt cut and sewn for it. `parametric-human pack` writes copies with only what your app uses, checks each copy against its source and lists the files in a manifest. The bases that you built are only read.

The two adult bases together, as built and packed, with every morph target:

| | |
| --- | ---: |
| as built | 79.9 MB |
| sparse targets | 34.6 MB |
| and meshopt | 28.3 MB |
| and WebP | 16.7 MB |

## Pack

Install `parametric-human` in your project first, from a checkout as the [Quickstart](../README.md#quickstart) shows under “In another project”: `npx parametric-human` runs that copy. [Build the bases](building.md) into `build/`. Then put this into `parametric-human.config.json` beside your `package.json`, or let `npx parametric-human pack --init` write a first one:

```json
{
  "$schema": "./node_modules/parametric-human/config.schema.json",
  "input": "build",
  "output": "public/people",
  "bases": ["female", "male"],
  "targets": {
    "hero": {
      "morphs": "all",
      "textures": { "size": 2048, "format": "webp", "quality": 90 },
      "geometry": { "sparse": true, "compress": "meshopt" }
    },
    "background": {
      "morphs": "identity",
      "clothes": false,
      "textures": { "size": 1024, "format": "webp" },
      "geometry": { "sparse": true, "compress": "meshopt" }
    }
  },
  "budget": { "hero": "18MB", "total": "28MB" }
}
```

```bash
npm install --save-dev meshoptimizer sharp
npx parametric-human pack --dry-run
npx parametric-human pack
```

`meshoptimizer` is needed for `"compress": "meshopt"` and `sharp` for WebP. Without them pack still removes targets, clothes and images, stores targets sparsely and makes PNGs smaller.

The output has a folder for each target and a hash in each name, so a server can let browsers keep the files for good:

```
public/people/people.manifest.json
public/people/hero/female.3fa9c1d2.glb
public/people/hero/male.b07e55a1.glb
public/people/background/female.91c04e7f.glb
```

Look the names up in the manifest. For every file it has the target, the base, bytes, SHA-256, targets, the decoders it needs and what its figures can do.

## Load a packed base

In a browser, give the loader of three.js the decoder of meshoptimizer. Browsers read WebP themselves:

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { assembleHuman } from 'parametric-human';

const { files } = await (await fetch('/people/people.manifest.json')).json();
const { file } = files.find(({ target, base }) => target === 'hero' && base === 'female');
const packed = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/people/' + file);
const ada = assembleHuman(packed, { hair: 'bob' });
```

In Node, `loadHuman`, `loadChild` and `loadBaby` take the decoders. PNG images need none:

```js
import sharp from 'sharp';
import { MeshoptDecoder as meshopt } from 'meshoptimizer';
import { loadHuman } from 'parametric-human/node';

// Takes the bytes of an image and returns its pixels, four bytes each.
async function image(bytes) {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}
const small = await loadHuman('public/people/hero/female.3fa9c1d2.glb', { decoders: { meshopt, image } });
```

## What each preset of morphs loses

| `morphs` | Targets of an adult | What figures cannot do |
| --- | --- | --- |
| `all` | 48 | |
| `basic` | 16: all of body and face, `blink`, `blink_l`, `blink_r`, `smile`, `jaw_open` | speech, `facialExpression` scores, whole-face smiles, the faces of a conversation, the fold that tears follow, the raised brow over a drooping lid |
| `identity` | 11 | all of that, blinking and lip-sync |
| `none` | 0 | all of that, `build` presets, `fitPerson` and the bodies of `samplePeople`. Every figure has the body of the base, and the shoulder of a raised arm folds more sharply |

The two shapes of a raised arm are not counted here. They stay with every preset but `none`.

For other sets give lists: `"morphs": { "identity": ["weight", "muscle"], "expression": "none" }`. A recipe that asks for a missing target throws `Unknown morph …`, and a pose `Not an expression target: …`. `eyeConditions({ ptosis })` needs `blink_l` or `blink_r`. Age, face shape, chest, body fat, feet, pregnancy and proportions are computed on the figure and work with every preset.

## Fields

| Field | Values | Default |
| --- | --- | --- |
| `input`, `output` | folders, relative to the config. The output is replaced as a whole, and only if nothing but packed files is in it | `build`, `dist/people` |
| `bases` | names of files without `_base.glb` or `.glb`, the groups `adults`, `children`, `teenagers` and `babies`, or `{ "file": "elf_base.glb", "registry": "./families.mjs" }` for a [family of your own](building.md#adding-a-family) | `["adults"]` |
| `targets.*.morphs` | `all`, `basic`, `identity`, `none`, or lists | `all` |
| `targets.*.clothes` | `false` leaves out the shirt that was [sewn with the base](wardrobe.md) | `true` |
| `targets.*.outfits` | for children, teenagers and babies: a list of the outfits to keep | all |
| `targets.*.textures` | `false`, or `{ size, format, quality }` with `png`, `webp` or `ktx2`. `normal` and `data` inside it take other values for normal maps and for roughness | unchanged |
| `targets.*.geometry` | `sparse`, and `compress` as `none` or `meshopt` | `true`, `none` |
| `targets.*.makeup` | `false` if no figure wears [makeup](makeup.md), see [KTX2](#ktx2) | `true` |
| `targets.*.use` | what the figures are for: `runtime` to draw them, `bake` for [crowds](crowd.md), `export` for [files](exports.md) | `runtime` |
| `budget` | bytes, or text such as `"30MB"`, for each target and as `total` | none |

- Bases of children, teenagers and babies are packed only when `bases` names them.
- `sparse` stores only the vertices that a target moves by more than 2 µm.
- `meshopt` gives back every number and the order of all vertices and triangles exactly.
- `size` is the longest side. Images are halved until they fit, colours as light and normals as directions.
- `quality` is 1 to 100 or `lossless`. Colour starts at 90. Normal maps and roughness are lossless unless `normal` or `data` say otherwise.
- `"textures": false` makes a base like one of low build quality: no images, and no separate brows, lashes, teeth or tongue. Its skin stays plain at every level.

For distant figures there is a lighter way: [bake people](crowd.md) and play them with `parametric-human/crowd/play`, which loads no base. The detailed and the light mesh of the [levels](levels.md) both stay in a packed base, because a figure is assembled from both.

### KTX2

KTX2 images stay compressed on the GPU. pack brings no encoder, so name a module of yours whose default export is `({ name, width, height, channels, data, use }) => ({ mimeType: 'image/ktx2', bytes })`, with four bytes per pixel in `data` and `color`, `normal` or `data` as `use`:

```json
{ "textures": { "size": 2048, "format": "ktx2", "encoder": "./encode.mjs" }, "makeup": false }
```

Makeup reads the pixels of the colour map, which KTX2 does not give, so a KTX2 colour map needs `"makeup": false`. To keep makeup, use `"format": "webp"` and `"normal": { "format": "ktx2" }`. With `"use": "bake"` or `"use": "export"` pack refuses KTX2 altogether, because baking and [export](exports.md) read all images. In the browser the loader also needs `setKTX2Loader`.

## Sizes

Measured on both adult bases of `standard` quality together, 79.9 MB as built:

| `morphs` | As built | `sparse` | `sparse` and `meshopt` |
| --- | ---: | ---: | ---: |
| `all` | 79.9 MB | 34.6 MB | 28.3 MB |
| `basic` | 45.1 MB | 31.9 MB | 26.2 MB |
| `identity` | 39.5 MB | 31.5 MB | 25.8 MB |
| `none` | 25.9 MB | 25.9 MB | 22.5 MB |

Sparse targets lose nothing that can be seen and save the most. After them a smaller preset takes only 2 to 9 MB off the download. It still saves memory, because targets are dense again once they are loaded: 27 MB in each figure's base with `all`, 10 MB with `basic`, 7 MB with `identity`.

Images are 18.4 MB of what is left. With `sparse` and `meshopt`:

| `morphs` | `textures` | Size |
| --- | --- | ---: |
| `all` | `{ "size": 1024 }`, PNG | 19.4 MB |
| `all` | `{ "size": 2048, "format": "webp" }` | 16.7 MB |
| `all` | `{ "size": 1024, "format": "webp" }` | 13.5 MB |
| `all` | `{ "size": 2048, "format": "webp", "normal": { "quality": 95 }, "data": { "quality": 90 } }` | 12.3 MB |
| `identity`, no clothes | `{ "size": 1024, "format": "webp" }` | 9.5 MB |
| `identity`, no clothes | `false` | 4.6 MB |

## What is checked

pack reads each result back with the loader of the runtime and compares it with the source: joints, vertices, triangles, skin weights and normals must be identical, and targets may differ by 2 µm at most. Lossless images must be identical too. Then it assembles and poses a figure from it, or one for each outfit. If anything fails, the old output stays as it was.

## Commands and exit codes

| | |
| --- | --- |
| `pack --config file` | another config |
| `pack --target hero` | only this target. The others stay in the output |
| `pack --out folder` | another output |
| `pack --dry-run` | writes nothing and prints estimated sizes. Needs neither meshoptimizer nor sharp |
| `pack --check` | compares the output with its manifest, for CI |
| `pack --json` | the report as JSON |

| Code | Meaning |
| --- | --- |
| 0 | done |
| 1 | a base is damaged, or a result or `--check` failed |
| 2 | the config is wrong or a package is missing |
| 3 | over budget. Nothing was replaced |

`"compress": "draco"` is refused because Draco may change the order and number of vertices, which clothes, lips and folds rely on, and because it leaves morph targets uncompressed. Quantized geometry is refused because the runtime reads vertices as 32-bit floats.
