# Reading glasses, bow tie and claw clip

Import `variety` from `parametric-human/accessories/variety`. Register the pieces you want once in the library you use to assemble the figure.

Call `library.accessories.register('half_moon', variety.half_moon)` for the glasses. To use all three, import `library` from `parametric-human` and register each entry with `for (const [id, part] of Object.entries(variety)) library.accessories.register(id, part)`.

Choose `wardrobe: [{ id: 'oxford_shirt', buttoned: true }, 'pleated_trousers', 'derby']`, `hair: { id: 'ponytail' }` and `accessories: ['half_moon', 'knit_bow', { id: 'claw_clip', color: '#286b61' }]` in the recipe.

| Accessory | Fit | Colour |
| --- | --- | --- |
| `half_moon` | Low wire frames leave room to look over the lenses. The pads and temples fit the nose and ears. | `color` for the metal, optional `lens` for tinted glass |
| `knit_bow` | A clip-on bow for a buttoned `oxford_shirt` with a fitted or straight cut. | `color` for the yarn |
| `claw_clip` | Closes around the root of `ponytail` or `low_ponytail` hair. | `color` for the jaws |
