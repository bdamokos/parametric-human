# Releases of Three.js

Figures work with releases 187 and 188 of Three.js, on its `WebGLRenderer`, and look the same on both.

```sh
npm install three@^0.188.0 "$(node ../parametric-human/scripts/pack.mjs)"
```

[`scripts/pack.mjs`](../scripts/pack.mjs) does what `npm pack` does. It also takes the comments out of the shader text, which saves a page up to 11 KB with gzip. Line numbers stay, so an error of a shader still points at the source.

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
