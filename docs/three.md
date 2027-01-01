# Releases of Three.js

Figures work with releases 187 and 188 of Three.js, on its `WebGLRenderer`, and look the same on both.

```sh
npm install three@^0.188.0 "$(npm pack -s ../parametric-human)"
```

## The first picture

A dressed adult has about 35 shaders. Three.js asks the graphics driver for each one when it first draws with it, and the page stands still until it is compiled. `shadersAhead` asks for them while the figure is being put together, and the driver compiles them in the meantime. It also paints the creases of the hands and sends the textures before the first picture:

```js
import { assembleHuman } from 'parametric-human';
import { shadersAhead } from 'parametric-human/shaders-ahead';

const human = assembleHuman(base, recipe, { plugins: [shadersAhead({ renderer, scene, camera })] });
```

The pictures are the same, and the page stands still for less time. With [`prepareHuman`](../CONTRACT.md#assembling-a-human), which works in short steps, drawing the first picture is the longest wait: about 1 second with the plugin and about 8 without. `assembleHuman` takes longer with it, because most of that work moves there, but the figure is still on the page a little earlier. In Chrome on an Intel Arc of a Core Ultra 9 185H that was busy with other work, means of two and three loads with `assembleHuman`:

| Adult | Putting together | Drawing the first picture | On the page after |
| --- | --- | --- | --- |
| Long hair, shirt, blazer, jeans, glasses | 16.2 s instead of 12.1 s | 1.1 s instead of 7.2 s | 18.1 s instead of 20.0 s |
| Bun, hoodie, chinos | 15.6 s instead of 10.6 s | 1.3 s instead of 7.5 s | 17.6 s instead of 18.9 s |

Loads differ by several seconds, and one of these five was slower with the plugin. It costs the memory of three to five shaders that no picture uses, until the figure is disposed.

- Set the scene up first: lights, fog, `environment`, shadows and tone mapping are part of every shader.
- If you draw into a render target, as for post-processing, pass it as `target`.
- It works with `prepareHuman` too, for adults. List it once for every figure. A second one in the same clothes finds its shaders there.

## With another release

Skin, eyes, hair, clothes and crowds change lines in the shaders of Three.js. If a release words such a line differently, the first picture stops with an error that names the part, the line and the release:

```
The shader for hair does not fit, it has no #include <lights_fragment_begin>
This page uses three.js r190. This version of parametric-human needs r187 or r188.
```

[A weekly check](../.github/workflows/three.yml) tries the newest release. To try one yourself:

```sh
npm install --no-save three-next@npm:three@0.189.0
node --test tests/shader-edits.test.mjs tests/three-releases.test.mjs
```

The first test also finds names that the release no longer has, which would stop the shader on the graphics card. The second compares where arms, clothes and moving hair lie with release 187.

## Light in release 188

Since release 188, rough and dark surfaces reflect hemisphere and ambient light, which turns black cloth and dark hair greyish under a bright fill. Figures, baked crowds and the floor of the [photo studio](photo-studio.md) leave that out and look as they do with 187. Props and your own materials follow Three.js.

## `WebGPURenderer`

Figures need `WebGLRenderer`. `WebGPURenderer` leaves their shaders out, also where it falls back to WebGL 2: skin, eyes, hair and clothes look plain, and baked crowds stand still. The console says so once for a page. `measureDevice` and `createPhotoStudio` throw a `TypeError`.

## Shaders of your own

A [plugin](../CONTRACT.md#plugins) that changes a shader in `onBeforeCompile` meets the same releases. `String.replace` says nothing when its line is gone, so look for the line first and throw if it is missing. In release 188, `iblIrradiance` is gone, `RE_IndirectSpecular` takes one value less, and light from the surroundings is part of `irradiance` after `lights_fragment_maps`. `Mesh.prototype.getVertexPosition` called on a skinned mesh now returns the posed point.
