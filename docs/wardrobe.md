# Dressing a figure

Choose one garment per slot. Each entry accepts a Three.js `color`. The two-tone pieces also take a `trim` colour for contrast bands or the laces and midsole.

| ID | Slot | Cut and options |
| --- | --- | --- |
| `basic_top` | `top` | Short sleeves. `sleeve` is the fraction of the upper arm covered, default 0.74 |
| `basic_shorts` | `bottom` | `leg` is the fraction of the thigh covered, default 0.6 |
| `long_sleeve` | `top` | Crew neck, contrast cuffs, collar and hem. Accepts `trim` |
| `trousers` | `bottom` | Tapered legs with ankle cuffs and waistband. Accepts `trim` |
| `jacket` | `outerwear` | Zipped front with projecting teeth, slider and pull. Raised collar. Accepts `trim` |
| `shoes` | `feet` | Trainers with tongues, crossed laces, shaped toe boxes and rubber soles. Accepts `trim` |

Both length fractions must exceed 0.2 and can go up to 1. The jacket closes over either built-in top, so the assembler skips the hidden shirt mesh. The outfit fits in either recipe order.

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

The tops and bottoms use [`cutGarment`](../CONTRACT.md#garments) on each fitted body mesh. They meet at the waist. The cut keeps the same edge weights on either side while giving the fabric room to bridge hollows between seams. The `ease` option sets that extra room in metres before smoothing and defaults to zero. The returned `depth` measures coverage at each body vertex and `inset` measures distance into the pattern at each garment vertex.

The shoes use the LOD0 foot and ankle bounds from `fittedPositions`. The pair shares one mesh across detail levels. `transferSkin` copies interpolated weights from the fitted feet. All pieces use `bindGarment` and take part in ground or seat contact. Set `surfaceY` when shoes should rest on the floor.

`hideCovered` removes fully covered triangles from a figure's own index. Near an opening, some triangles cross the hem. For those, the optional third argument `{ tuck: i => metres }` draws only covered vertices inward along their normals. The visible end stays put. `fittedPositions` still returns the untucked surface for the next garment. Disposing of the figure restores the original body geometry.

## Clearance and limits

Run `HUMAN_BASES=build node --test tests/wardrobe.test.mjs` after building the bases. The tests compare the visible skin triangles with the garment triangles on both detail levels while standing and seated. The seated case uses 100° hip flexion, 8° hip abduction and 110° knee flexion. They also check contact under both shoes.

The woven setting uses a seeded cotton texture, bump relief, seams and matte finishes. During a forward lift, `setPose` relaxes the underarm sleeve in posed space. The [studio drape](drape.md) then solves five XPBD steps on selected shirt and trouser panels. It starts afresh on each pose and caps displacement at 6 mm. For an independent cloth mesh use `createClothSim` and supply its contacts.

The built-in correction leaves the seams and cut edges in place. Compressed folds can overlap near the waistband, hip or back of the knee. The tests distinguish exposed skin from cloth self-contact. A hand posed through a hip can pass through trousers too. The example uses 13° of shoulder abduction to clear wider builds. Check contact again for custom lengths, extreme morph mixes and poses that press body parts together.
