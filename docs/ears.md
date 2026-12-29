# Ears

No two people have the same ears. `face.ear_size`, `face.ear_angle` and `face.ear_lobe` in a recipe cover the usual range. The ears plugin goes further: lobes that grow into the cheek, ears that stand out, a rim and a fold of another form, and lobes stretched round a jewel. It works on adults, with any `face`, `age` and build.

```js
import { assembleHuman } from 'parametric-human';
import { earShape } from 'parametric-human/ears';

const human = assembleHuman(base, { hair: { id: 'buzz', color: '#241a16' } }, {
  plugins: [earShape({
    prominence: .7,
    antihelix: .6,
    lobe: { l: -1, r: -.8 },
  })],
});
```

With any of these on, the ear also gets a soft knob before the canal, a smaller one across from it and a dark opening between them, and the fold inside its rim divides into two branches at the top.

Each number applies to both ears. Write `{ l, r }` for ears that differ.

| Option | Range | What it does |
|---|---|---|
| `lobe` | −1 to 1 | −1: attached, the lower edge runs straight into the cheek. 1: a full, round lobe that hangs free, with a soft notch at the cheek |
| `prominence` | 0 to 1 | Turns the ear out from the head, until its rim stands about 30 mm away, with a round back and a clear fold to the head |
| `size` | −1 to 1 | A smaller or larger ear, on top of `face.ear_size` |
| `helix` | −1 to 1 | A thin, flat rim, or a thick one that rolls inwards over a furrow |
| `point` | 0 to 1 | A slightly pointed ear with a knot on the rim (Darwin's tubercle) |
| `antihelix` | 0 to 1 | A sharper, higher fold inside the rim and a deeper hollow between its branches |

## Stretched lobes

```js
import { earShape } from 'parametric-human/ears';

const stretched = earShape({ stretched: { l: 12, r: 12, plug: 'tunnel', material: 'steel' } });
```

`l` and `r` are the size of the hole, 4 to 25 mm. `plug` is `'open'` (default), where the empty lobe sags into a long drop, thin at the bottom, `'tunnel'` for a flared ring that you can see through, or `'plug'` for a domed disc. `material` is `'steel'`, `'wood'` (with its grain) or `'silicone'`, and `color` takes `#rrggbb`. A stretched lobe takes the place of `lobe` on that side.

The hole goes all the way through, for light, shadows and exported files too. Each stretched ear adds a mesh for the band of skin and one for the jewel.

## Hair and accessories

Hair, glasses, earrings and hearing aids fit the ear in its new shape. Earrings are made for a lobe without a hole, so don’t combine them with a stretched one on the same side.
