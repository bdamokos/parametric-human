# Zip hoodie and belted coat

Register the two pieces once before assembling an adult. Importing the module leaves the wardrobe registry unchanged.

```js
import { assembleHuman, library } from 'parametric-human';
const { wardrobeVariety } = await import('parametric-human/wardrobe/variety');

for (const [id, piece] of Object.entries(wardrobeVariety)) {
  library.wardrobe.register(id, piece);
}

export function outfit(base, cut) {
  return assembleHuman(base, {
    wardrobe: [{ id: 'zip_hoodie', cut, color: '#563f61' }, 'jeans', 'derby'],
  });
}
```

| Piece | Slot | Details |
| --- | --- | --- |
| `zip_hoodie` | `top` | A folded hood, drawcords, a brass zip through the front pocket and a ribbed hem |
| `belted_coat` | `outerwear` | A short canvas coat with a pointed collar, wrist straps, a buckled belt and slanted welts |

Choose a `fitted` or `straight` cut. Set `color` for the cloth and `trim` for the edging. The zip and buckle stay closed. The closed coat conceals any shirt underneath. For the coat, replace `zip_hoodie` with `belted_coat` in the example.

See [Wardrobe](wardrobe.md) for sizing and other clothes.

For a walk driven directly by the skeleton, apply the [garment controller](drape.md) after the pose. Use `cloth.settle()` for a still frame or `cloth.step(seconds)` during playback.
