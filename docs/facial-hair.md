# Trimmed beard and moustache

The [facial hair example](../examples/plugins/facial-hair.mjs) adds a close beard, tapered sideburns and a parted moustache to either adult base. It works independently of the scalp hairstyle.

```js
import { assembleHuman } from 'parametric-human';
import { facialHair } from 'parametric-human/examples/facial-hair';

const human = assembleHuman(gltf, {
  skinHex: '#c28e72',
  hair: { id: 'short', color: '#382321' },
  wardrobe: ['long_sleeve', 'trousers'],
}, { plugins: [facialHair({ color: '#482f25' })] });

scene.add(human.root);
human.setPose({
  joints: { head: { yaw: -6, pitch: 2 } },
  morphs: { expr_smile_duchenne: .46 },
});
```

The example uses the default beard colour. Choose a six-digit hex colour to tint the whole trim. Vertex colours darken the roots and vary the tone from strand to strand. Each figure owns its material and two meshes. Call `human.dispose()` to release them.

## Fit and motion

The plugin distributes roots by surface area on the template skin. It waits until the first pose so it can also use the subdivided triangles in studio quality. To change the outline, edit `groom()`. Its measurements are in millimetres from the midpoint of the eyes. The falloff at each edge shortens the hairs and thins the coverage.

Each root keeps its coordinates within a single triangle. After every `human.setPose()`, the plugin reads the posed corners of that triangle and rebuilds the affected strands in the head frame. This keeps the upper lip, cheeks and chin free to move independently. If you animate the rig directly, update its world matrices and call `human.plugins.get('facial-hair').afterPose()` before rendering.

LOD0 uses two triangles per strand. `human.setLOD(1)` switches to fewer, wider strands with one triangle each. Both meshes use opaque strips and ordinary vertex colours. The roots touch the skin by design. There is no collision response, so check extreme expressions and high collars in the intended pose. Custom faces with different proportions may need a new outline.

## Verification

Run `node --test tests/facial-hair.test.mjs` to check opt-in behaviour, repeatability, resource ownership and LOD switching. After [building the bases](building.md), run `HUMAN_BASES=build node --test tests/facial-hair.test.mjs` to track sample roots on both faces through a head turn, jaw opening, asymmetric smile and lip pucker.
