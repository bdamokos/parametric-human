# Forearm tattoo

The [tattoo plugin](../examples/plugins/tattoo.mjs) fits a geometric sprig to either forearm, including on untextured bases.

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

`side` accepts `'left'` (default) or `'right'`. `color` takes `#rrggbb` (default `'#18343e'`). Use one plugin instance per arm.

## How it fits

The plugin unwraps the fitted skin around the elbow-to-wrist axis and clips the artwork to each triangle. On `setPose` it uses the stored barycentric weights to reconstruct the strokes, then offsets them about 0.1 mm along the skin normals to avoid depth flicker.

Both LOD meshes share one opaque material per tattoo. After direct bone edits, update the world matrices and call `human.plugins.get('tattoo_l').afterPose()` or the `tattoo_r` equivalent.

An optional Three.js `map` multiplies `color` over a 64 × 160 mm rectangle centred on the drawing. The overlay supplies its own UVs. Dispose of the texture after its last use.

Edit `sprig()` to change the design. X measures arc length around a 32 mm radius cylinder. Y runs from −130 mm at the wrist to +130 mm at the elbow.

## Verification

`node --test tests/tattoo.test.mjs` uses a procedural rig. Set `HUMAN_BASES=build` to check for detached or buried strokes on both generated bases. Add `HUMAN_SWEEP=1` to cover both arms and every build preset.
