# Forearm tattoo

The [tattoo example](../examples/plugins/tattoo.mjs) draws a sprig between a sun and a diamond on the outer forearm. It works on both adult bases and both levels of detail.

```js
import { assembleHuman } from 'parametric-human';
import { tattoo } from 'parametric-human/examples/tattoo';

const human = assembleHuman(gltf, {
  wardrobe: ['basic_top', 'trousers'],
  accessories: ['watch'],
}, { plugins: [tattoo({ side: 'left', color: '#18343e' })] });

scene.add(human.root);
human.setPose({ joints: { shoulder_l: { abduct: 23 }, elbow_l: { flex: 35 } } });
// Call human.dispose() when removing the figure.
```

The example shows the defaults. Choose `'left'` or `'right'` from the figure's perspective and a six-digit hex colour. Pass one plugin per arm for a matching pair. Long sleeves can cover the ink.

## How it fits

The plugin unwraps a patch of the fitted, indexed skin around the elbow-to-wrist axis. It clips the drawing to each skin triangle and saves the barycentric weights of the cut points. After each `setPose`, it reconstructs the strokes from the posed vertices and lifts them about 0.1 mm along the surface normals to avoid depth flicker.

Each level gets one indexed mesh. They share an opaque material unique to the tattoo. The base geometry and skin material stay untouched. If you drive the skeleton directly, refresh the plugin after updating the world matrices with `human.plugins.get('tattoo_l').afterPose()` or the corresponding `tattoo_r` hook.

The overlay has its own UVs, so it works even on the untextured base. By default the pigment is a solid colour. Pass a Three.js texture as `map` to vary it within the strokes. The texture multiplies `color` and spans a 64 by 160 mm rectangle centred on the drawing. The caller owns this texture and disposes it when no figures use it.

To change the artwork, edit `sprig()`. Its horizontal axis measures arc length around a reference cylinder of radius 32 mm. Its vertical axis runs from the wrist at −130 mm to the elbow at +130 mm. Keep the design centred on the exposed outer forearm.

## Verification

Run `node --test tests/tattoo.test.mjs` for the synthetic rig. With generated bases in `build/`, run `HUMAN_BASES=build node --test tests/tattoo.test.mjs` to check both adult meshes. Set `HUMAN_SWEEP=1` as well to exercise both arms on every build preset. The tests cast rays from the strokes towards the posed skin to detect detached or buried triangles.
