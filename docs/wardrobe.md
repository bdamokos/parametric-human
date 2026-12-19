# Dressing a figure

Use one garment per slot. Each takes a Three.js `color`. Two-tone pieces accept `trim` for the contrast bands or the laces and midsole.

| ID | Slot | Cut and options |
| --- | --- | --- |
| `basic_top` | `top` | Short sleeves. `sleeve` is the fraction of the upper arm covered, default 0.74 |
| `basic_shorts` | `bottom` | `leg` is the fraction of the thigh covered, default 0.6 |
| `long_sleeve` | `top` | Crew neck with contrast cuffs, collar and hem. Accepts `trim` |
| `trousers` | `bottom` | Tapered legs with ankle cuffs and waistband. Accepts `trim` |
| `jacket` | `outerwear` | Zipped front and raised collar. Accepts `trim` |
| `shoes` | `feet` | Lace-up trainers. Accepts `trim` |

`sleeve` and `leg` must be greater than 0.2 and at most 1. A closed jacket suppresses either built-in top regardless of recipe order.

```js
const figure = assembleHuman(base, {
  wardrobe: [
    { id: 'jacket', color: '#1d5052', trim: '#0e2931' },
    'trousers',
    { id: 'shoes', color: '#283651', trim: '#fff5e0' },
  ],
  pose: {
    surfaceY: 0,
    joints: { shoulder_l: { abduct: 13 }, shoulder_r: { abduct: 13 } },
  },
});
```

## How the fit works

[`cutGarment`](../CONTRACT.md#garments) fits tops and bottoms to each body LOD. At the waist the cuts share edge weights. `ease` adds room between seams before smoothing, in metres (default 0). The result includes `depth` per body vertex and `inset` per garment vertex.

Shoes share one mesh across LODs. `fittedPositions` supplies the LOD0 foot and ankle bounds and `transferSkin` copies interpolated foot weights. `bindGarment` includes each piece in support measurements. Set `surfaceY` to ground the soles.

`hideCovered` removes fully covered triangles from the figure’s index. At hems, pass `{ tuck: i => metres }` as the third argument to move only the covered vertices inward along their normals. Subsequent garments still fit to the original surface. Disposal restores the body geometry.

## Clearance and limits

The example uses 13° of shoulder abduction for hip clearance. Compressed folds can overlap at the waistband, hip or back of the knee.

Woven cloth uses a seeded cotton texture, bump relief and seams. During forward arm lifts, `setPose` relaxes the underarm sleeve. [Studio drape](drape.md) then runs five XPBD steps on loose shirt and trouser panels, with up to 6 mm of displacement per pose. Seams and cut edges stay fixed.

`HUMAN_BASES=build node --test tests/wardrobe.test.mjs` checks shoe contact and visible skin against garments at both LODs, standing and seated. The seated pose uses 100° hip flexion, 8° hip abduction and 110° knee flexion.
