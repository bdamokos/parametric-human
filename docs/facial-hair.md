# Trimmed beard and moustache

The [facial hair plugin](../examples/plugins/facial-hair.mjs) fits a beard, sideburns and moustache to either base, independently of `hair`.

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

`color` takes a six-digit hex value (default `'#482f25'`). Vertex colours vary by strand and darken the roots. `human.dispose()` releases the material and both meshes.

## Fit and motion

Edit `groom()` to change the outline and edge falloff. It uses millimetres from the midpoint between the eyes. The plugin distributes roots by triangle area at the first pose, after studio subdivision.

`human.setPose()` rebuilds each strand in head space from its root’s coordinates on the posed skin triangle. After direct bone edits, update the world matrices and call `human.plugins.get('facial-hair').afterPose()`.

LOD0 uses two opaque triangles per strand. LOD1 uses fewer, wider strands with one triangle each. Strands can intersect high collars or fold into the skin during extreme expressions.

## Verification

`node --test tests/facial-hair.test.mjs` checks repeatability, resource ownership and LOD switching. Set `HUMAN_BASES=build` after [building both bases](building.md) to track roots through a head turn, jaw opening, asymmetric smile and lip pucker.
