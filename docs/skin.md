# Living skin

From the `live` [level](levels.md) up the skin folds with the expression, differs from region to region and changes colour with the blood in it. The shader and the film exporter read the same description, so a live figure and an offline render show the same person.

## Traits of a person

```js
const human = assembleHuman(base, {
  level: 'preview', skinHex: '#854f39',
  skin: { freckles: .5, oil: .6 },
});
```

| `recipe.skin` | Range | Default | Effect |
| --- | --- | --- | --- |
| `freckles` | 0–1 | 0 | How many freckles show, most on cheeks, nose and shoulders |
| `moles` | 0–1 | 0.3 | How many moles show |
| `pores` | 0–2 | 1 | Depth of the pores |
| `oil` | 0–1 | 0.4 | Shine, strongest on the forehead, nose and chin |
| `fuzz` | 0–1 | 0.5 | Down on the jaw, cheeks and forearms |
| `creases` | 0–2 | 1 | Depth of all folds |
| `lips` | 0–1 | 0.5 | Colour of the lips, from as pale as the skin around them to a deep red |
| `seed` | integer | from the person | Places the freckles, moles and broad patches of uneven tone. By default it follows from what makes the person: family, variant, skin colour, `face`, the seed of `asymmetry`, and the morphs for figure, height, shoulders and a narrow face. Age, weight, muscle and presets move nothing. Set it to keep the marks while you edit the rest |

`human.skin.traits` holds the completed traits.

`skinHex` is the average colour of the face, forehead and cheek, without the light that the surface reflects. Measured faces lie close together: people of one lightness differ by about 2 in a* and b*. Many swatches lie outside, because a photograph was exposed for a pale face or graded towards orange. They move towards the nearest colour that people have:

| `skinHex` | Drawn | Example |
| --- | --- | --- |
| L* from 18 to 60, a* and b* within 1 of the mean at that lightness | as given | `#5c3a2a` |
| Lighter | L* from 60 to 100 is squeezed into 60 to 72 | `#d9a588` becomes `#c59a84`, `#f1cdb8` becomes `#c7a591` |
| Darker | L* from 18 to 0 is squeezed into 18 to 15 | `#241510` becomes `#34231b` |
| Redder, yellower or greyer | within 3 of the mean | `#854f39` becomes `#805239` |

The means follow published averages for African, Chinese, European, Korean, Kurdish and Thai faces. A lighter swatch always gives a lighter person. The upper end follows the lightest of 100 people in NIST's reference spectra, whose forearm has an L* of 71.8. Averages for skin darker than an L* of 39 are missing, so there the hue of African skin continues and the colour fades towards black. 15 is the limit that this library sets.

`human.skinHex` is the colour that is drawn, at every [level](levels.md). To make the same person again, pass the `skinHex` you chose, not the drawn one.

## Folds

Folds need no controls. For every expression target the figure measures how far the surface is pressed together or stretched, along and across the face. The vertex shader adds these up with the weights of the current pose. Pressure opens the creases that lie across it, and tension flattens them. A solver that moves the lids or lips through expression weights therefore moves their folds too.

Creases lie where the facial muscles make them: forehead, frown, root and sides of the nose, crow's feet, lower lids, smile folds, mouth corners, lips and chin. A relaxed young adult shows almost none. With [age](ageing.md) lasting lines appear and new ones open sooner.

`human.skin.strain()` returns the same measure on the processor, one `Float32Array` for each LOD0 skin mesh. It holds three values for each vertex: pressure on lines across the face, pressure on lines that run down it, and the change of area.

## Blood

```js
import { stepBloodFlow } from 'parametric-human/solvers/blood-flow';

let blood;
function frame(dt) {
  blood = stepBloodFlow(blood, dt, { emotion: 'nervous_laughter', exertion: .2 });
  human.setPose({ surfaceY: 0, morphs, blood });
}
```

A pose accepts `blood: { blush, heat, pallor }`, each from 0 to 1. Without it the skin rests in its own colour.

| Signal | Where | Rises and settles in (63 %) |
| --- | --- | --- |
| `blush` | Cheeks, ears, nose tip, neck | 6 s, 22 s |
| `heat` | Face, neck and chest, with sweat on oily skin | 40 s, 110 s |
| `pallor` | Whole skin, most on the face | 2.5 s, 14 s |

`sampleBloodFlow` returns the state that the blood is heading for. It takes a named `emotion` or a `blend` with `intensity`, and `arousal`, `exertion`, `embarrassment` and `cold` from 0 to 1. `stepBloodFlow` ends in the same place however the time is divided.

## Skin tones

Each colour is taken apart into melanin and blood, and every local change adds or removes one of the two. The same blush is plain on fair skin and subtle on dark skin. Knuckles and elbows darken with the melanin of the person, palms, soles and nail beds keep little of it on any skin.

## Quality

The [level](levels.md) of a figure decides the step of its skin: `plain` at `crowd`, `mapped` at `live`, and `layered` from `preview` up. `level: { name: 'live', skin: 'layered' }` gives a live figure pores.

| | `plain` | `mapped` | `layered` | Film exporter |
| --- | --- | --- | --- | --- |
| Regional tone, palms, nails | – | yes | yes | yes |
| Folds | – | 0.27 mm map | 0.14 mm map | 0.07 mm height map that moves the surface |
| Freckles, moles, blood | – | one projection | two projections | painted into the colour map |
| Pores and furrows | – | – | 0.05 mm. They fade out as a pixel grows from 0.06 to 0.85 mm on the skin | [renderer's own](studio.md) |
| Down | – | – | sheen | hairs |
| Light in the skin | – | – | wrapped by region | path traced |

LOD1 carries only the regional tone. `mesh.userData.film` on the LOD0 body provides `displacement`, `surface` and `strands` for the posed face. They are made when an exporter reads them. [Files for other programs](exports.md) get a colour map with the tone, freckles, moles and blood painted in.

## Sources

The layout of the folds follows Lemperle et al. (2001). Regional pores follow Flament et al. (2015), oil Youn et al. (2002) and down Otberg et al. (2004). The range of colours starts from Coetzee and Perrett (2014), Xiao et al. (2017), Jung et al. (2017) and Wang et al. (2015), and from spectra of 100 forearms by the National Institute of Standards and Technology (Cooksey et al. 2017, [doi:10.18434/M38597](https://doi.org/10.18434/M38597)), converted to CIELAB here in December 2026. Differences between forehead, cheek, hand and arm follow the first two. Colour separation follows Tsumura et al. (2003), and light in the skin Penner (2011) and Jimenez et al. (2015). Full references are beside the values in [`src/skin/`](../src/skin).

`node --test tests/skin.test.mjs` checks traits, pigments and blood. With `HUMAN_BASES=build` it also checks folds, palms, nails and film data on a real figure.
